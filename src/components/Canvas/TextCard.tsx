import {
  type FC,
  memo,
  useRef,
  useState,
  useEffect,
  useCallback,
} from 'react';
import { useEditor, EditorContent } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { TableKit } from '@tiptap/extension-table';
import { TextStyleKit } from '@tiptap/extension-text-style';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import type { Editor } from '@tiptap/core';
import 'katex/dist/katex.min.css';
import { GripHorizontal } from '../Common/Icons';
import { TextElement } from '../../types';
import { FLUSH_WORKSPACE_EDITS_EVENT, useNotesStore } from '../../store/useNotesStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useUiStore } from '../../store/useUiStore';
import { useThemeStore } from '../../store/useThemeStore';
import { isDarkCanvasSurfaceForElement } from '../../utils/a4Pages';
import { getStickyNotePreset } from '../../utils/stickyNotes';
import { StickyNoteBackdrop } from './StickyNoteBackdrop';
import { detectCodeLanguage, looksLikeRawCode, lowlight } from '../../utils/codeHighlight';
import {
  cleanRichPastedHtml,
  clipboardTextToNoteHtml,
  isCodeEditorClipboardHtml,
  looksLikeMarkdownOrLatex,
  markdownToNoteHtml,
} from '../../utils/markdownNote';
import { BlockMath, InlineMath } from './MathExtension';
import { InternalLink } from './InternalLinkExtension';
import { makeEmbed, resolveEmbed } from '../../utils/embeds';
import { message, placeEmbed } from '../../utils/embedActions';
import { LinkAutocompleteMenu, type LinkAutocompletePick } from './LinkAutocompleteMenu';
import { LinkPreviewPopover, type ActiveLinkPopoverState } from './LinkPreviewPopover';
import { resolveLinkTarget } from '../../utils/backlinkIndex';
import { buildInternalLinkHtml, getElementLabelPreview, parseInternalLinkHref } from '../../utils/links';
import { navigateToInternalLink } from '../../utils/linkNavigation';
import { resourceLinkHtml, useResourceDrop } from '../../utils/resourceDrag';
import { openExternalResourceUrl, parseExternalUrl } from '../../utils/resourceUrl';
import {
  SlashCommandMenu,
  filterSlashCommands,
  type SlashCommandItem,
} from './SlashCommandMenu';
import { type CanvasBox, getElementGroupIds, getSelectableGroupId } from '../../utils/canvasGrouping';
import {
  type DragSnapSession,
  collectNeighborBoxes,
  computeResizeSnap,
  createDragSnapSession,
} from '../../utils/canvasAlignment';
import {
  getPaneSectionImperative,
  getPaneViewportImperative,
  usePaneContext,
  usePaneSection,
  usePaneUiSelector,
} from '../Workspace/PaneContext';
import {
  applyLiveDragTransforms,
  clearLiveDragTransforms,
  enterGroupFromElement,
  prepareDragSelectionForElement,
  toggleElementSelectionAtScope,
} from '../../utils/elementActions';

interface TextCardProps {
  element: TextElement;
}

/** How long typing stays local before it is written to the (persisted) store. */
const CONTENT_COMMIT_DELAY = 140;

interface SlashMenuState {
  from: number;
  to: number;
  query: string;
  coords: { left: number; top: number; bottom: number };
}

const TextCardInner: FC<TextCardProps> = ({ element }) => {
  const { paneId, tabId, notebookId, sectionId, isActivePane } = usePaneContext();
  const paneTarget = { paneId, tabId, notebookId, sectionId };
  const cardRef = useRef<HTMLDivElement>(null);
  const selectedId = usePaneUiSelector((state) => state.selectedId);
  const selectedIds = usePaneUiSelector((state) => state.selectedIds);
  const activeGroupId = usePaneUiSelector((state) => state.activeGroupId);
  const editingId = usePaneUiSelector((state) => state.editingId);
  const setSelectedId = useUiStore((state) => state.setSelectedId);
  const setActiveGroupId = useUiStore((state) => state.setActiveGroupId);
  const setEditingId = useUiStore((state) => state.setEditingId);
  const activeTool = useUiStore((state) => state.activeTool);

  const updateElement = useNotesStore((state) => state.updateElement);
  const moveElement = useNotesStore((state) => state.moveElement);
  const moveElements = useNotesStore((state) => state.moveElements);

  const blurTimerRef = useRef<number | null>(null);
  const reconcileRafRef = useRef<number | null>(null);

  useEffect(() => () => {
    if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
    if (reconcileRafRef.current !== null) window.cancelAnimationFrame(reconcileRafRef.current);
  }, []);

  const isSelected = selectedId === element.id || selectedIds.includes(element.id);
  const isMultiSelected = selectedIds.length > 1;
  const isEditing = isActivePane && editingId === element.id;
  const isGroupedAtScope = getSelectableGroupId(element, activeGroupId) !== null;

  // Track position using refs for 120fps hardware-accelerated drag without React re-render lag
  const isDraggingRef = useRef(false);
  const posRef = useRef({ x: element.x, y: element.y });
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    startX: number;
    startY: number;
    draggedIds: string[];
    startPositions: Record<string, { type: string; x: number; y: number }>;
    snapSession: DragSnapSession | null;
  } | null>(null);

  // Resize handling
  const textBodyRef = useRef<HTMLDivElement>(null);
  const isResizingRef = useRef(false);
  const resizeModeRef = useRef<'width' | 'scale'>('width');
  const resizeStartRef = useRef<{
    clientX: number;
    clientY: number;
    startX: number;
    startY: number;
    startWidth: number;
    startHeight: number;
    startFontSize: number;
    neighbors: CanvasBox[];
  } | null>(null);
  const currentWidthRef = useRef(element.width || 340);
  const currentFontSizeRef = useRef(element.fontSize || 18);

  // Editor bookkeeping
  const editorRef = useRef<Editor | null>(null);
  const hasTypedRef = useRef(false);
  const pendingHtmlRef = useRef<string | null>(null);
  const lastCommittedHtmlRef = useRef(element.content);
  const flushTimerRef = useRef<number | null>(null);
  const pendingCaretRef = useRef<{ x: number; y: number } | null>(null);
  const wasEditingRef = useRef(false);
  // One undo entry per editing session, taken lazily on the first real change.
  const snapshotTakenRef = useRef(false);
  const [slashState, setSlashState] = useState<SlashMenuState | null>(null);
  const [slashSelectedIndex, setSlashSelectedIndex] = useState(0);
  const slashStateRef = useRef<SlashMenuState | null>(null);
  slashStateRef.current = slashState;
  const slashItemsRef = useRef<SlashCommandItem[]>([]);
  const slashIndexRef = useRef(0);
  slashIndexRef.current = slashSelectedIndex;

  const filteredSlashItems = slashState ? filterSlashCommands(slashState.query) : [];
  slashItemsRef.current = filteredSlashItems;

  const [linkTrigger, setLinkTrigger] = useState<{
    embed: boolean;
    from: number;
    to: number;
    query: string;
    coords: { left: number; top: number; bottom: number };
  } | null>(null);
  const linkTriggerRef = useRef(linkTrigger);
  linkTriggerRef.current = linkTrigger;

  const [hoveredLink, setHoveredLink] = useState<ActiveLinkPopoverState | null>(null);
  const hoveredAnchorRef = useRef<HTMLAnchorElement | null>(null);
  const hoverShowTimerRef = useRef<number | null>(null);
  const hoverHideTimerRef = useRef<number | null>(null);

  const embedPick = useRef<(pick: LinkAutocompletePick) => void>(undefined);
  const syncLinkTrigger = useCallback((ed: Editor, typed = false) => {
    if (!ed.isEditable || !ed.state.selection.empty || ed.isActive('codeBlock')) {
      if (linkTriggerRef.current) {
        linkTriggerRef.current = null;
        setLinkTrigger(null);
      }
      return;
    }
    const { $from } = ed.state.selection;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\uFFFC');
    const closed = typed && /!\[\[([^\]\n]+)\]\]$/.exec(textBefore);
    const match = closed || /!?\[\[([^\]\n]*)$/.exec(textBefore);
    if (!match) {
      if (linkTriggerRef.current) {
        linkTriggerRef.current = null;
        setLinkTrigger(null);
      }
      return;
    }
    const fullToken = match[0];
    const query = match[1] ?? '';
    const from = $from.pos - fullToken.length;
    const to = $from.pos;
    const coords = ed.view.coordsAtPos($from.pos);
    const next = {
      embed: fullToken.startsWith('!'),
      from,
      to,
      query,
      coords: { left: coords.left, top: coords.top, bottom: coords.bottom },
    };
    if (closed) {
      const reference = query.trim().toLowerCase();
      const choices: LinkAutocompletePick[] = [];
      for (const book of useNotesStore.getState().notebooks) {
        if (book.trashedAt) continue;
        for (const section of book.sections) {
          if (section.trashedAt) continue;
          const sectionName = section.name.toLowerCase();
          for (const item of section.elements) {
            if (item.id === element.id) continue;
            const label = getElementLabelPreview(item);
            if (reference === item.id || reference === label.toLowerCase() ||
                reference === sectionName + '#' + label.toLowerCase() || reference === sectionName) {
              choices.push({ targetNotebookId:book.id, targetSectionId:section.id,
                targetElementId:item.id, displayText:label, labelMode:'auto' });
            }
          }
        }
      }
      // Wait for TipTap to finish its transaction. Never guess between duplicates.
      if (choices.length === 1) queueMicrotask(() => {
        if (linkTriggerRef.current === next && !ed.isDestroyed) embedPick.current?.(choices[0]);
      });
    }
    linkTriggerRef.current = next;
    setLinkTrigger(next);
  }, [element.id]);

  const handleSelectLinkPick = useCallback((pick: LinkAutocompletePick) => {
    const ed = editorRef.current;
    const current = linkTriggerRef.current;
    if (!ed || !current) return;
    linkTriggerRef.current = null;
    setLinkTrigger(null);
    if (current.embed && pick.targetElementId) {
      const original = getPaneSectionImperative(pick.targetNotebookId,pick.targetSectionId)?.elements.find(el => el.id === pick.targetElementId);
      if (!original || original.id === element.id) return;
      const card = makeEmbed(pick.targetNotebookId,pick.targetSectionId,[original]);
      const replacing = ed.state.doc.content.size === current.to-current.from+2;
      if (replacing) card.id = element.id;
      const view = resolveEmbed(useNotesStore.getState().notebooks, card);
      if (view.error) return message(view.error);
      ed.chain().focus().deleteRange({from:current.from,to:current.to}).run();
      window.dispatchEvent(new Event(FLUSH_WORKSPACE_EDITS_EVENT));
      const note = getPaneSectionImperative(notebookId,sectionId)?.elements.find(el => el.id === element.id);
      if (ed.isEmpty) useUiStore.getState().setEditingId(null,paneId);
      placeEmbed(card,{notebookId,sectionId,paneId,tabId},
        {x:element.x,y:element.y+(ed.isEmpty?0:(cardRef.current?.offsetHeight ?? 70)+10)},ed.isEmpty?note:undefined);
      return;
    }
    const linkHtml = buildInternalLinkHtml(pick);
    ed.chain()
      .focus()
      .deleteRange({ from: current.from, to: current.to })
      .insertContent(`${linkHtml} `)
      .run();
  }, [element.id,element.x,element.y,notebookId,sectionId,paneId,tabId]);

  embedPick.current = handleSelectLinkPick;

  const executeSlashItem = useCallback((item: SlashCommandItem) => {
    const ed = editorRef.current;
    const currentSlash = slashStateRef.current;
    if (!ed || !currentSlash) return;
    slashStateRef.current = null;
    setSlashState(null);
    item.run(ed, { from: currentSlash.from, to: currentSlash.to });
  }, []);
  const executeSlashItemRef = useRef(executeSlashItem);
  executeSlashItemRef.current = executeSlashItem;

  const syncSlashTrigger = useCallback((ed: Editor) => {
    if (!ed.isEditable || !ed.state.selection.empty || ed.isActive('codeBlock')) {
      if (slashStateRef.current) {
        slashStateRef.current = null;
        setSlashState(null);
      }
      return;
    }

    const { $from } = ed.state.selection;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\uFFFC');
    const match = /(?:^|\s)(\/([^\s/]*))$/.exec(textBefore);
    if (!match) {
      if (slashStateRef.current) {
        slashStateRef.current = null;
        setSlashState(null);
      }
      return;
    }

    const token = match[1];
    const query = match[2] ?? '';
    const from = $from.pos - token.length;
    const to = $from.pos;
    const prevQuery = slashStateRef.current?.query;
    const coords = ed.view.coordsAtPos($from.pos);

    const nextState: SlashMenuState = {
      from,
      to,
      query,
      coords: { left: coords.left, top: coords.top, bottom: coords.bottom },
    };
    slashStateRef.current = nextState;
    setSlashState(nextState);
    if (prevQuery !== query) {
      slashIndexRef.current = 0;
      setSlashSelectedIndex(0);
    }
  }, []);

  /**
   * Writes the editor HTML to the store. Content changes never push an undo
   * snapshot: the snapshot for the whole editing session is taken once, when
   * editing starts, so a note edit is a single undo step.
   */
  const commitContent = useCallback(
    (html: string) => {
      if (html === lastCommittedHtmlRef.current) return;

      const store = useNotesStore.getState();
      const section = getPaneSectionImperative(notebookId, sectionId);
      // Never write into a different section than the one this note lives in.
      if (!section?.elements.some((el) => el.id === element.id)) return;

      lastCommittedHtmlRef.current = html;
      const target = { paneId, tabId, notebookId, sectionId };
      store.updateElement(element.id, { content: html }, false, target);
      if (element.height === null) {
        if (reconcileRafRef.current !== null) window.cancelAnimationFrame(reconcileRafRef.current);
        reconcileRafRef.current = requestAnimationFrame(() => {
          reconcileRafRef.current = null;
          useNotesStore.getState().reconcileConnectors(target);
        });
      }
    },
    [element.id, element.height, paneId, tabId, notebookId, sectionId]
  );

  const flushPending = useCallback(() => {
    if (flushTimerRef.current !== null) {
      window.clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    const html = pendingHtmlRef.current;
    pendingHtmlRef.current = null;
    if (html !== null) commitContent(html);
  }, [commitContent]);

  const exitEditing = useCallback(() => {
    flushPending();
    useUiStore.getState().setEditingId(null, paneId);
    editorRef.current?.commands.blur();
  }, [flushPending, paneId]);

  const exitEditingRef = useRef(exitEditing);
  exitEditingRef.current = exitEditing;

  const editor = useEditor({
    extensions: [
      StarterKit.configure({
        codeBlock: false,
        heading: { levels: [1, 2, 3] },
        link: { openOnClick: false, autolink: true },
      }),
      CodeBlockLowlight.configure({
        lowlight,
        defaultLanguage: null,
      }),
      TableKit,
      InlineMath,
      BlockMath,
      InternalLink,
      TextStyleKit,
      TaskList,
      TaskItem.configure({ nested: true }),
      Placeholder.configure({
        placeholder: 'Write something…',
        showOnlyWhenEditable: true,
      }),
    ],
    content: element.content,
    editable: isEditing,
    editorProps: {
      attributes: {
        class: 'notebook-note',
        spellcheck: 'true',
        autocorrect: 'on',
        autocapitalize: 'sentences',
      },
      handleKeyDown(_view, event) {
        if (slashStateRef.current && slashItemsRef.current.length > 0) {
          const len = slashItemsRef.current.length;
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            const next = (slashIndexRef.current + 1) % len;
            slashIndexRef.current = next;
            setSlashSelectedIndex(next);
            return true;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            const prev = (slashIndexRef.current - 1 + len) % len;
            slashIndexRef.current = prev;
            setSlashSelectedIndex(prev);
            return true;
          }
          if (event.key === 'Enter' || event.key === 'Tab') {
            event.preventDefault();
            const chosen = slashItemsRef.current[slashIndexRef.current] ?? slashItemsRef.current[0];
            if (chosen) executeSlashItemRef.current(chosen);
            return true;
          }
          if (event.key === 'Escape') {
            event.preventDefault();
            slashStateRef.current = null;
            setSlashState(null);
            return true;
          }
        }
        if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          exitEditingRef.current();
          return true;
        }
        if (event.key === 'Escape') {
          event.preventDefault();
          exitEditingRef.current();
          return true;
        }
        // Tab indents list items (ListKeymap); everywhere else keep focus in
        // the note instead of tabbing to app chrome.
        if (event.key === 'Tab' && !event.shiftKey) {
          const current = editorRef.current;
          if (current?.isActive('listItem') || current?.isActive('taskItem')) return false;
          event.preventDefault();
          return true;
        }
        return false;
      },
      transformPastedHTML(html) {
        return cleanRichPastedHtml(html);
      },
      handlePaste(_view, event) {
        const items = event.clipboardData?.items;
        if (items) {
          for (const item of items) {
            if (item.type.startsWith('image/')) {
              event.preventDefault();
              window.dispatchEvent(
                new CustomEvent('notebook-toast', {
                  detail: 'Images go on the canvas — a note can only hold text',
                })
              );
              return true;
            }
          }
        }

        const current = editorRef.current;
        if (!current || current.isActive('codeBlock')) return false;

        const plainText = event.clipboardData?.getData('text/plain') ?? '';
        const htmlText = event.clipboardData?.getData('text/html') ?? '';
        if (!plainText.trim()) return false;

        const internalRef = parseInternalLinkHref(plainText);
        if (internalRef) {
          event.preventDefault();
          const resolved = resolveLinkTarget(
            useNotesStore.getState().notebooks,
            internalRef.sectionId,
            internalRef.elementId
          );
          const displayText = resolved.section
            ? resolved.element
              ? `${resolved.section.name} › Block`
              : resolved.section.name
            : 'Missing link';
          current
            .chain()
            .focus()
            .insertContent(
              `${buildInternalLinkHtml({
                targetNotebookId: resolved.notebook?.id,
                targetSectionId: internalRef.sectionId,
                targetElementId: internalRef.elementId,
                displayText,
                labelMode: 'auto',
              })} `
            )
            .run();
          return true;
        }

        // Preserve TipTap internal slices cleanly.
        if (htmlText && htmlText.includes('data-pm-slice')) return false;

        const hasMarkdown = looksLikeMarkdownOrLatex(plainText);
        const rawCode = !hasMarkdown ? looksLikeRawCode(plainText) : { isCode: false, language: null };
        const fromCodeEditor = isCodeEditorClipboardHtml(htmlText);

        if (hasMarkdown) {
          event.preventDefault();
          current.chain().focus().insertContent(markdownToNoteHtml(plainText)).run();
          return true;
        }

        if (rawCode.isCode || (fromCodeEditor && plainText.includes('\n'))) {
          event.preventDefault();
          const { html: codeHtml } = clipboardTextToNoteHtml(plainText);
          if (codeHtml.startsWith('<pre>')) {
            current.chain().focus().insertContent(codeHtml).run();
          } else {
            const lang = detectCodeLanguage(plainText);
            const escaped = plainText
              .replace(/\r\n/g, '\n')
              .replace(/\n+$/, '')
              .replace(/&/g, '&amp;')
              .replace(/</g, '&lt;')
              .replace(/>/g, '&gt;');
            const cls = lang ? ` class="language-${lang}"` : '';
            current.chain().focus().insertContent(`<pre><code${cls}>${escaped}</code></pre>`).run();
          }
          return true;
        }

        return false;
      },
    },
    onSelectionUpdate: ({ editor: ed }) => {
      syncSlashTrigger(ed);
      syncLinkTrigger(ed);
    },
    onUpdate: ({ editor: ed, transaction }) => {
      syncSlashTrigger(ed);
      syncLinkTrigger(ed, transaction.docChanged);
      if (!transaction.docChanged || !ed.isEditable) return;
      hasTypedRef.current = true;

      // The store still holds the pre-edit HTML here (content is committed on a
      // debounce), so this is the correct point to snapshot one undo step.
      if (!snapshotTakenRef.current) {
        snapshotTakenRef.current = true;
        useNotesStore.getState().commitUndoSnapshot(undefined, { paneId, tabId, notebookId, sectionId });
      }

      pendingHtmlRef.current = ed.getHTML();
      if (flushTimerRef.current !== null) return;
      flushTimerRef.current = window.setTimeout(() => {
        flushTimerRef.current = null;
        flushPending();
      }, CONTENT_COMMIT_DELAY);
    },
  });

  useEffect(() => {
    editorRef.current = editor;
  }, [editor]);

  // Entering/leaving edit mode: snapshot undo once, place the caret, flush.
  useEffect(() => {
    if (!editor) return;
    editor.setEditable(isEditing);

    if (isEditing && !wasEditingRef.current) {
      wasEditingRef.current = true;
      snapshotTakenRef.current = false;

      const caret = pendingCaretRef.current;
      pendingCaretRef.current = null;

      requestAnimationFrame(() => {
        const ui = useUiStore.getState();
        if (editor.isDestroyed || ui.activePaneId !== paneId ||
            ui.getPaneUi(paneId).editingId !== element.id) return;
        if (caret) {
          const pos = editor.view.posAtCoords({ left: caret.x, top: caret.y })?.pos;
          editor.commands.focus(pos ?? 'end', { scrollIntoView: false });
        } else {
          editor.commands.focus('end', { scrollIntoView: false });
        }
      });
    } else if (!isEditing && wasEditingRef.current) {
      wasEditingRef.current = false;
      slashStateRef.current = null;
      setSlashState(null);
      linkTriggerRef.current = null;
      setLinkTrigger(null);
      flushPending();
      if (editor.isFocused) editor.commands.blur();
      const ui = useUiStore.getState();
      if (ui.getPaneUi(paneId).editingId === element.id) ui.setEditingId(null, paneId);
    }
  }, [editor, isEditing, flushPending, paneId, element.id]);

  // Keep the editor in sync with external changes (undo/redo, imports, style).
  useEffect(() => {
    if (!editor || editor.isDestroyed) return;
    if (editor.isFocused || pendingHtmlRef.current !== null) return;
    if (editor.getHTML() === element.content) return;

    lastCommittedHtmlRef.current = element.content;
    editor.commands.setContent(element.content, { emitUpdate: false });
  }, [editor, element.content]);

  // Flush anything still buffered when the card unmounts (e.g. culled).
  useEffect(() => {
    window.addEventListener(FLUSH_WORKSPACE_EDITS_EVENT, flushPending);
    return () => {
      window.removeEventListener(FLUSH_WORKSPACE_EDITS_EVENT, flushPending);
      flushPending();
    };
  }, [flushPending]);

  // Sync external position, width, and font size updates
  useEffect(() => {
    if (!isDraggingRef.current) {
      posRef.current = { x: element.x, y: element.y };
      if (cardRef.current) {
        cardRef.current.style.transform = `translate(${element.x}px, ${element.y}px)`;
      }
    }
  }, [element.x, element.y]);

  useEffect(() => {
    if (!isResizingRef.current) {
      const w = element.width || 340;
      currentWidthRef.current = w;
      if (cardRef.current) {
        cardRef.current.style.width = `${w}px`;
      }
    }
  }, [element.width]);

  useEffect(() => {
    if (!isResizingRef.current) {
      const fs = element.fontSize || 18;
      currentFontSizeRef.current = fs;
      if (textBodyRef.current) {
        textBodyRef.current.style.fontSize = `${fs}px`;
      }
    }
  }, [element.fontSize]);

  // Inline colour for the current selection while typing. The whole-note colour
  // is applied by the floating toolbar through element.color.
  useEffect(() => {
    const onSetColor = (e: Event) => {
      if (!editor || !isEditing || !isActivePane) return;
      const customEv = e as CustomEvent<{ id?: string; color?: string }>;
      if (customEv.detail?.id && customEv.detail.id !== element.id) return;

      const col = customEv.detail?.color;
      if (col) {
        editor.chain().focus().setColor(col).run();
      } else {
        editor.chain().focus().unsetColor().run();
      }
    };

    window.addEventListener('notebook-text-color', onSetColor);
    return () => window.removeEventListener('notebook-text-color', onSetColor);
  }, [editor, element.id, isEditing, isActivePane]);

  const handleBlur = useCallback(
    (e: React.FocusEvent<HTMLDivElement>) => {
      const related = e.relatedTarget as HTMLElement | null;
      if (related && (cardRef.current?.contains(related) || related.closest('[data-link-picker]'))) return;

      // Persist immediately so a Cmd+Z right after clicking away sees the text.
      flushPending();

      if (blurTimerRef.current !== null) window.clearTimeout(blurTimerRef.current);
      blurTimerRef.current = window.setTimeout(() => {
        blurTimerRef.current = null;
        // Another note took over editing (or this one was explicitly exited).
        const paneUi = useUiStore.getState().getPaneUi(paneId);
        const currentEditing = paneUi.editingId;
        if (currentEditing !== null && currentEditing !== element.id) return;
        if (isDraggingRef.current || isResizingRef.current) {
          useUiStore.getState().setEditingId(null, paneId);
          return;
        }

        const active = document.activeElement as HTMLElement | null;
        if (active && cardRef.current?.contains(active)) return;

        const movedToControl = Boolean(
          active?.closest(
            'button, select, input, textarea, [contenteditable="true"], [role="menu"], [data-quick-actions], [data-ai-panel], [data-slash-menu]'
          )
        );

        useUiStore.getState().setEditingId(null, paneId);
        if (movedToControl) return;

        // An untouched empty note just disappears, like a cancelled draft.
        const ed = editorRef.current;
        if (ed && ed.isEmpty && !hasTypedRef.current) {
          const target = { paneId, tabId, notebookId, sectionId };
          useNotesStore.getState().deleteElement(element.id, target);
          if (useUiStore.getState().getPaneUi(paneId).selectedId === element.id) {
            useUiStore.getState().setSelectedId(null, paneId);
          }
        }
      }, 0);
    },
    [element.id, flushPending, paneId, tabId, notebookId, sectionId]
  );

  // Smooth drag handling (supports dragging single or multiple selected elements)
  const handlePointerDown = (e: React.PointerEvent, deepLeaf = false) => {
    if (activeTool !== 'select') return;
    e.stopPropagation();

    if (e.shiftKey) {
      toggleElementSelectionAtScope(element, paneTarget);
      return;
    }

    if (e.button !== 0) return;

    let draggedIds: string[];
    if (deepLeaf) {
      const gids = getElementGroupIds(element);
      setActiveGroupId(gids.length > 0 ? gids[gids.length - 1] : null, paneId);
      setSelectedId(element.id, paneId);
      draggedIds = [element.id];
    } else {
      draggedIds = prepareDragSelectionForElement(element, paneTarget);
    }

    e.currentTarget.setPointerCapture(e.pointerId);
    isDraggingRef.current = true;

    const activeSec = getPaneSectionImperative(notebookId, sectionId);

    const startPositions: Record<string, { type: string; x: number; y: number }> = {};

    for (const id of draggedIds) {
      const el = activeSec?.elements.find((item) => item.id === id);
      if (el && !('isLocked' in el && el.isLocked)) {
        startPositions[id] = { type: el.type, x: el.x, y: el.y };
      }
    }

    dragStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startX: posRef.current.x,
      startY: posRef.current.y,
      draggedIds,
      startPositions,
      snapSession: activeSec ? createDragSnapSession(activeSec.elements, draggedIds) : null,
    };
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDraggingRef.current || !dragStartRef.current) return;

    const activeSec = getPaneSectionImperative(notebookId, sectionId);
    const zoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;

    const rawDx = (e.clientX - dragStartRef.current.clientX) / zoom;
    const rawDy = (e.clientY - dragStartRef.current.clientY) / zoom;
    const snap = dragStartRef.current.snapSession?.resolve(rawDx, rawDy, {
      zoom,
      disableSnap: e.altKey,
      snapToGrid: useSettingsStore.getState().snapToGrid,
    });
    const dxCanvas = snap ? snap.dx : rawDx;
    const dyCanvas = snap ? snap.dy : rawDy;
    useUiStore.getState().setAlignmentGuides(snap ? snap.guides : [], paneId);

    const draggedIds = dragStartRef.current.draggedIds;
    const offsets = draggedIds
      .map((id) => {
        const orig = dragStartRef.current?.startPositions[id];
        return orig ? { id, type: orig.type as any, x: orig.x, y: orig.y } : null;
      })
      .filter((item): item is { id: string; type: any; x: number; y: number } => item !== null);
    applyLiveDragTransforms(offsets, activeSec?.elements ?? [], dxCanvas, dyCanvas, paneId);
    const selfOrig = dragStartRef.current.startPositions[element.id];
    if (selfOrig) {
      posRef.current = { x: selfOrig.x + dxCanvas, y: selfOrig.y + dyCanvas };
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    useUiStore.getState().clearAlignmentGuides(paneId);
    if (isDraggingRef.current && dragStartRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignored
      }
      isDraggingRef.current = false;

      const zoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;

      const rawDx = (e.clientX - dragStartRef.current.clientX) / zoom;
      const rawDy = (e.clientY - dragStartRef.current.clientY) / zoom;
      const snap = dragStartRef.current.snapSession?.resolve(rawDx, rawDy, {
        zoom,
        disableSnap: e.altKey,
        snapToGrid: useSettingsStore.getState().snapToGrid,
      });
      const dxCanvas = snap ? snap.dx : rawDx;
      const dyCanvas = snap ? snap.dy : rawDy;
      const draggedIds = dragStartRef.current.draggedIds;
      const startPositions = dragStartRef.current.startPositions;
      dragStartRef.current = null;

      clearLiveDragTransforms(
        draggedIds.map((id) => ({ id, type: startPositions[id]?.type ?? '' })),
        paneId
      );

      if (draggedIds.length > 1) {
        moveElements(draggedIds, dxCanvas, dyCanvas, true, paneTarget);
      } else {
        const startSelf = startPositions[element.id];
        moveElement(
          element.id,
          (startSelf ? startSelf.x : element.x) + dxCanvas,
          (startSelf ? startSelf.y : element.y) + dyCanvas,
          true,
          paneTarget
        );
      }
    }
  };

  // Resize pointer event handlers (supporting width wrapping and corner font scaling)
  const handleResizePointerDown = (e: React.PointerEvent, mode: 'width' | 'scale' = 'width') => {
    if (activeTool !== 'select') return;
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0) return;

    e.currentTarget.setPointerCapture(e.pointerId);
    isResizingRef.current = true;
    resizeModeRef.current = mode;

    const activeSec = getPaneSectionImperative(notebookId, sectionId);

    const currentHeight = cardRef.current?.offsetHeight ?? 60;

    resizeStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startX: element.x,
      startY: element.y,
      startWidth: currentWidthRef.current,
      startHeight: currentHeight,
      startFontSize: currentFontSizeRef.current,
      neighbors: activeSec ? collectNeighborBoxes(activeSec.elements, new Set([element.id])) : [],
    };
  };

  const handleResizePointerMove = (e: React.PointerEvent) => {
    if (!isResizingRef.current || !resizeStartRef.current) return;
    e.stopPropagation();

    const zoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;

    const start = resizeStartRef.current;
    const dxCanvas = (e.clientX - start.clientX) / zoom;
    const dyCanvas = (e.clientY - start.clientY) / zoom;
    const snapToGrid = useSettingsStore.getState().snapToGrid;

    if (resizeModeRef.current === 'scale') {
      const startW = start.startWidth;
      const startH = Math.max(start.startHeight, 40);
      const startSize = start.startFontSize;

      // Diagonal drag progress smoothly scales text font size and card width together
      const progress = (dxCanvas / startW + dyCanvas / startH) / 1.4;
      const scaleFactor = Math.max(0.25, 1 + progress);
      const rawWidth = Math.max(100, Math.round(startW * scaleFactor));
      const aspect = startW / startH;
      const snapped = computeResizeSnap(
        { x: start.startX, y: start.startY, width: rawWidth, height: rawWidth / aspect },
        'se',
        start.neighbors,
        { zoom, disableSnap: e.altKey, snapToGrid, aspectRatio: aspect, minWidth: 100, minHeight: 24 }
      );
      useUiStore.getState().setAlignmentGuides(snapped.guides, paneId);

      const nextWidth = Math.max(100, Math.round(snapped.box.width));
      const nextFontSize = Math.max(10, Math.min(160, Math.round(startSize * (nextWidth / startW))));

      currentWidthRef.current = nextWidth;
      currentFontSizeRef.current = nextFontSize;

      if (cardRef.current) {
        cardRef.current.style.width = `${nextWidth}px`;
      }
      if (textBodyRef.current) {
        textBodyRef.current.style.fontSize = `${nextFontSize}px`;
      }
    } else {
      // Width-only adjustment (word wrapping)
      const rawWidth = Math.max(140, Math.round(start.startWidth + dxCanvas));
      const snapped = computeResizeSnap(
        { x: start.startX, y: start.startY, width: rawWidth, height: start.startHeight },
        'e',
        start.neighbors,
        { zoom, disableSnap: e.altKey, snapToGrid, minWidth: 140, minHeight: 24 }
      );
      useUiStore.getState().setAlignmentGuides(snapped.guides, paneId);
      const nextWidth = Math.max(140, Math.round(snapped.box.width));
      currentWidthRef.current = nextWidth;
      if (cardRef.current) {
        cardRef.current.style.width = `${nextWidth}px`;
      }
    }
  };

  const handleResizePointerUp = (e: React.PointerEvent) => {
    useUiStore.getState().clearAlignmentGuides(paneId);
    if (isResizingRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignored
      }
      isResizingRef.current = false;
      const mode = resizeModeRef.current;
      resizeStartRef.current = null;

      if (mode === 'scale') {
        updateElement(
          element.id,
          { width: currentWidthRef.current, fontSize: currentFontSizeRef.current },
          true,
          paneTarget
        );
      } else {
        updateElement(element.id, { width: currentWidthRef.current }, true, paneTarget);
      }
    }
  };

  /** Starts editing and remembers where the pointer landed so the caret follows it. */
  const beginEditingAt = (clientX: number, clientY: number) => {
    pendingCaretRef.current = { x: clientX, y: clientY };
    setSelectedId(element.id, paneId);
    setEditingId(element.id, paneId);
  };

  const handleCardPointerDown = (e: React.PointerEvent) => {
    if (activeTool !== 'select') return;

    // Always keep note clicks away from the canvas: otherwise a marquee starts
    // underneath and drag-selecting text inside a note becomes impossible.
    e.stopPropagation();
    if (e.button !== 0) return;

    const ui = useUiStore.getState();
    const paneUi = ui.getPaneUi(paneId);
    if (e.shiftKey) {
      toggleElementSelectionAtScope(element, paneTarget);
      return;
    }

    if (paneUi.editingId === element.id) return;
    if (!isGroupedAtScope && (e.target as HTMLElement).closest('a[href^="http://"], a[href^="https://"]')) return;

    if (e.metaKey || e.ctrlKey) {
      const gids = getElementGroupIds(element);
      ui.setActiveGroupId(gids.length > 0 ? gids[gids.length - 1] : null, paneId);
      beginEditingAt(e.clientX, e.clientY);
      return;
    }

    if (isGroupedAtScope) {
      handlePointerDown(e);
      return;
    }

    const isPartOfMultiSelect = paneUi.selectedIds.includes(element.id) && paneUi.selectedIds.length > 1;
    if (isPartOfMultiSelect) {
      // Collapse a multi-selection to this note; the next click starts editing.
      setSelectedId(element.id, paneId);
      return;
    }

    // Clicking a note body starts editing immediately at the clicked point.
    beginEditingAt(e.clientX, e.clientY);
  };

  const handleCardDoubleClick = (e: React.MouseEvent) => {
    if (activeTool !== 'select') return;
    e.stopPropagation();
    if (useUiStore.getState().getPaneUi(paneId).editingId === element.id) return;
    if (isGroupedAtScope) {
      const result = enterGroupFromElement(element, paneTarget);
      if (result === 'leaf') {
        beginEditingAt(e.clientX, e.clientY);
      }
      return;
    }
    beginEditingAt(e.clientX, e.clientY);
  };

  const activeSection = usePaneSection();
  const appIsDark = useThemeStore((state) => state.theme === 'dark');
  const notebooks = useNotesStore((state) => state.notebooks);

  useEffect(() => {
    const onInsertLink = (event: Event) => {
      const detail = (event as CustomEvent<{ elementId?: string; paneId?: string }>).detail;
      if (detail?.elementId && detail.elementId !== element.id) return;
      if (detail?.paneId && detail.paneId !== paneId) return;
      if (!isEditing && detail?.elementId !== element.id) return;
      setSelectedId(element.id, paneId);
      setEditingId(element.id, paneId);
      requestAnimationFrame(() => {
        const ed = editorRef.current;
        if (ed && !ed.isDestroyed) {
          ed.chain().focus().insertContent('[[').run();
        }
      });
    };
    window.addEventListener('notebook-insert-link', onInsertLink);
    return () => window.removeEventListener('notebook-insert-link', onInsertLink);
  }, [element.id, paneId, isEditing, setSelectedId, setEditingId]);

  useEffect(() => {
    const body = textBodyRef.current;
    if (!body) return;
    const anchors = body.querySelectorAll<HTMLAnchorElement>(
      'a[data-internal-link="true"], a[href^="notebook://"]'
    );
    anchors.forEach((anchor) => {
      const hrefRef = parseInternalLinkHref(anchor.getAttribute('href'));
      const targetSectionId = anchor.dataset.targetSectionId || hrefRef?.sectionId;
      if (!targetSectionId) return;
      const targetElementId = anchor.dataset.targetElementId || hrefRef?.elementId;
      const resolved = resolveLinkTarget(notebooks, targetSectionId, targetElementId);
      anchor.dataset.broken = resolved.isBroken ? 'true' : 'false';
      if (
        !resolved.isBroken &&
        anchor.dataset.linkLabel !== 'custom' &&
        !targetElementId &&
        resolved.section &&
        !isEditing
      ) {
        anchor.textContent = resolved.section.name;
      }
    });
  }, [notebooks, element.content, isEditing]);

  useEffect(() => {
    return () => {
      if (hoverShowTimerRef.current) window.clearTimeout(hoverShowTimerRef.current);
      if (hoverHideTimerRef.current) window.clearTimeout(hoverHideTimerRef.current);
    };
  }, []);
  const stickyPreset = getStickyNotePreset(element.stickyStyle);
  const isA4LightPaper =
    !stickyPreset &&
    activeSection?.kind === 'a4-pages' &&
    !isDarkCanvasSurfaceForElement(element, activeSection, appIsDark);

  const stickyPaddingStyle = stickyPreset
    ? {
        paddingTop:
          stickyPreset.decoration === 'spiral-top' || stickyPreset.decoration === 'fold'
            ? 28
            : stickyPreset.decoration === 'polaroid'
            ? 22
            : 16,
        paddingRight: stickyPreset.decoration === 'polaroid' ? 24 : 18,
        paddingBottom:
          stickyPreset.decoration === 'polaroid'
            ? 42
            : stickyPreset.decoration === 'fold'
            ? 26
            : 16,
        paddingLeft:
          stickyPreset.decoration === 'spiral-side' || stickyPreset.decoration === 'holes-left'
            ? 30
            : stickyPreset.decoration === 'polaroid'
            ? 24
            : 18,
      }
    : undefined;

  useResourceDrop(cardRef, ({ resource, clientX, clientY }) => {
    if (!editor || editor.isDestroyed) return;
    const link = resourceLinkHtml(resource);
    if (!link) return;
    const { doc } = editor.state;
    const at = editor.view.posAtCoords({ left: clientX, top: clientY })?.pos ?? doc.content.size;
    const position = doc.resolve(at);
    const inParagraph = position.parent.inlineContent && !position.parent.type.spec.code;
    const before = /\S$/.test(position.nodeBefore?.text ?? '');
    const after = /^\S/.test(position.nodeAfter?.text ?? '');
    const content = inParagraph ? `${before ? ' ' : ''}${link}${after ? ' ' : ''}` : `<p>${link}</p>`;
    const insertAt = position.parent.type.spec.code ? position.after() : at;
    if (!editor.commands.insertContentAt(insertAt, content, { parseOptions: { preserveWhitespace: true } })) return;
    if (editor.isEditable) {
      flushPending();
    } else {
      const html = editor.getHTML();
      lastCommittedHtmlRef.current = html;
      updateElement(element.id, { content: html }, true, paneTarget);
    }
  });

  return (
    <div
      ref={cardRef}
      id={`card-${element.id}`}
      data-element-id={element.id}
      data-resource-drop="note"
      data-a4-paper={isA4LightPaper || stickyPreset ? 'light' : undefined}
      data-sticky={stickyPreset ? 'true' : undefined}
      onPointerDown={handleCardPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      onDoubleClick={handleCardDoubleClick}
      className="note-card group absolute select-none"
      data-selected={isSelected || isEditing}
      data-editing={isEditing}
      style={{
        transform: `translate(${element.x}px, ${element.y}px)`,
        width: element.width || stickyPreset?.defaultWidth || 340,
        minHeight: stickyPreset ? stickyPreset.minHeight : undefined,
        zIndex: element.zIndex,
      }}
    >
      {stickyPreset && <StickyNoteBackdrop preset={stickyPreset} />}
      {isEditing && !isMultiSelected && slashState && filteredSlashItems.length > 0 && (
        <SlashCommandMenu
          items={filteredSlashItems}
          selectedIndex={slashSelectedIndex}
          coords={slashState.coords}
          onSelectIndex={setSlashSelectedIndex}
          onExecute={executeSlashItem}
        />
      )}

      {isEditing && !isMultiSelected && linkTrigger && (
        <LinkAutocompleteMenu
          embedFrom={linkTrigger.embed ? element.id : undefined}
          query={linkTrigger.query}
          currentNotebookId={notebookId}
          currentSectionId={sectionId}
          coords={linkTrigger.coords}
          onSelect={handleSelectLinkPick}
          onClose={() => {
            linkTriggerRef.current = null;
            setLinkTrigger(null);
          }}
        />
      )}

      {hoveredLink && (
        <LinkPreviewPopover
          state={hoveredLink}
          onMouseEnter={() => {
            if (hoverHideTimerRef.current) {
              window.clearTimeout(hoverHideTimerRef.current);
              hoverHideTimerRef.current = null;
            }
          }}
          onMouseLeave={() => {
            hoverHideTimerRef.current = window.setTimeout(() => {
              setHoveredLink(null);
              hoveredAnchorRef.current = null;
            }, 180);
          }}
          onRename={(newText) => {
            const anchor = hoveredAnchorRef.current;
            const ed = editorRef.current;
            if (!anchor || !ed || !textBodyRef.current) return;
            try {
              const pos = ed.view.posAtDOM(anchor, 0);
              const from = Math.max(0, pos);
              const to = Math.min(ed.state.doc.content.size, pos + anchor.textContent!.length);
              const hrefRef = parseInternalLinkHref(anchor.getAttribute('href'));
              const targetSectionId = anchor.dataset.targetSectionId || hrefRef?.sectionId || '';
              const targetElementId = anchor.dataset.targetElementId || hrefRef?.elementId;
              const linkHtml = buildInternalLinkHtml({
                targetNotebookId: anchor.dataset.targetNotebookId,
                targetSectionId,
                targetElementId,
                displayText: newText,
                labelMode: 'custom',
              });
              useNotesStore.getState().commitUndoSnapshot(undefined, paneTarget);
              ed.chain().focus().deleteRange({ from, to }).insertContent(linkHtml).run();
              commitContent(ed.getHTML());
            } catch {
              // Ignore DOM-pos mismatch.
            }
          }}
          onUnlink={() => {
            const anchor = hoveredAnchorRef.current;
            const ed = editorRef.current;
            if (!anchor || !ed) return;
            try {
              const pos = ed.view.posAtDOM(anchor, 0);
              const from = Math.max(0, pos);
              const to = Math.min(ed.state.doc.content.size, pos + (anchor.textContent?.length ?? 0));
              useNotesStore.getState().commitUndoSnapshot(undefined, paneTarget);
              ed.chain().focus().setTextSelection({ from, to }).unsetMark('internalLink').run();
              commitContent(ed.getHTML());
            } catch {
              // Ignore DOM-pos mismatch.
            }
          }}
          onClose={() => {
            setHoveredLink(null);
            hoveredAnchorRef.current = null;
          }}
        />
      )}

      {/* Subtle drag grip above the note */}
      {!isMultiSelected && (
        <div
          onPointerDown={(e) => handlePointerDown(e, isGroupedAtScope ? false : true)}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          className={`absolute -top-8 left-0 h-7 w-fit flex items-center px-1.5 cursor-grab active:cursor-grabbing transition-opacity rounded-t-lg ${
            isSelected || isEditing ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
          style={{ pointerEvents: 'auto' }}
        >
          <GripHorizontal size={16} aria-hidden="true" className="shrink-0 text-[var(--ui-muted)]" />
        </div>
      )}

      <div
        ref={textBodyRef}
        className={`relative z-10 p-2 ${isGroupedAtScope ? 'cursor-grab active:cursor-grabbing' : 'cursor-text'} ${
          isA4LightPaper || stickyPreset ? 'text-gray-900' : 'text-gray-900 dark:text-[#ECECEC]'
        } leading-relaxed outline-none`}
        onBlur={handleBlur}
        onClick={(e) => {
          const anchor = (e.target as HTMLElement).closest<HTMLAnchorElement>('a[href]');
          if (!anchor) return;
          const external = parseExternalUrl(anchor.getAttribute('href') ?? '');
          if (external) {
            e.preventDefault();
            e.stopPropagation();
            if (!isGroupedAtScope && (!isEditing || e.metaKey || e.ctrlKey)) {
              void openExternalResourceUrl(external.href);
            }
            return;
          }
          if (!anchor.matches('a[data-internal-link="true"], a[href^="notebook://"]')) return;
          e.preventDefault();
          e.stopPropagation();
          const hrefRef = parseInternalLinkHref(anchor.getAttribute('href'));
          const targetSectionId = anchor.dataset.targetSectionId || hrefRef?.sectionId;
          const targetElementId = anchor.dataset.targetElementId || hrefRef?.elementId;
          if (!targetSectionId) return;
          if (!isEditing || e.metaKey || e.ctrlKey) {
            setHoveredLink(null);
            navigateToInternalLink(targetSectionId, targetElementId, {
              openInSplit: e.altKey ? 'right' : 'current',
            });
          }
        }}
        onMouseOver={(e) => {
          const anchor = (e.target as HTMLElement).closest<HTMLAnchorElement>(
            'a[data-internal-link="true"], a[href^="notebook://"]'
          );
          if (!anchor) return;
          if (hoverHideTimerRef.current) {
            window.clearTimeout(hoverHideTimerRef.current);
            hoverHideTimerRef.current = null;
          }
          if (hoveredAnchorRef.current === anchor) return;
          if (hoverShowTimerRef.current) window.clearTimeout(hoverShowTimerRef.current);
          hoverShowTimerRef.current = window.setTimeout(() => {
            const hrefRef = parseInternalLinkHref(anchor.getAttribute('href'));
            const targetSectionId = anchor.dataset.targetSectionId || hrefRef?.sectionId;
            if (!targetSectionId) return;
            const targetElementId = anchor.dataset.targetElementId || hrefRef?.elementId;
            const rect = anchor.getBoundingClientRect();
            hoveredAnchorRef.current = anchor;
            setHoveredLink({
              targetSectionId,
              targetElementId,
              displayText: anchor.textContent ?? '',
              rect: { left: rect.left, top: rect.top, bottom: rect.bottom },
            });
          }, 160);
        }}
        onMouseOut={(e) => {
          const anchor = (e.target as HTMLElement).closest<HTMLAnchorElement>(
            'a[data-internal-link="true"], a[href^="notebook://"]'
          );
          if (!anchor) return;
          if (hoverShowTimerRef.current) {
            window.clearTimeout(hoverShowTimerRef.current);
            hoverShowTimerRef.current = null;
          }
          hoverHideTimerRef.current = window.setTimeout(() => {
            setHoveredLink(null);
            hoveredAnchorRef.current = null;
          }, 220);
        }}
        style={{
          fontFamily: element.fontFamily || 'Comic Sans MS, Comic Neue, cursive, sans-serif',
          fontSize: `${element.fontSize || 18}px`,
          color: element.color || stickyPreset?.ink || undefined,
          fontWeight: element.isBold ? 'bold' : 'normal',
          ...stickyPaddingStyle,
        }}
      >
        <EditorContent editor={editor} />
      </div>

      {/* Resize Handles (Right Edge + Bottom-Right Corner) */}
      {(isSelected || isEditing) && !isMultiSelected && (
        <>
          {/* Right edge resize bar (Width wrapping) */}
          <div
            onPointerDown={(e) => handleResizePointerDown(e, 'width')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            title="Drag to resize width"
            className="absolute top-2 bottom-2 -right-1.5 w-3 cursor-ew-resize flex items-center justify-center group/resize z-20"
            style={{ pointerEvents: 'auto' }}
          >
            <div className="w-1 h-6 rounded-full bg-gray-400/40 dark:bg-gray-500/40 group-hover/resize:bg-black dark:group-hover/resize:bg-white group-hover/resize:scale-y-125 transition-all" />
          </div>

          {/* Bottom-right corner handle (Right lower dot: Scales text font size & card smoothly) */}
          <div
            onPointerDown={(e) => handleResizePointerDown(e, 'scale')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            title="Drag corner to smoothly scale text & font size"
            className="absolute -bottom-1.5 -right-1.5 w-4 h-4 cursor-nwse-resize flex items-center justify-center group/corner z-20"
            style={{ pointerEvents: 'auto' }}
          >
            <div className="w-2.5 h-2.5 rounded-full bg-white dark:bg-[#262626] border-[1.5px] border-gray-600 dark:border-gray-300 group-hover/corner:border-black dark:group-hover/corner:border-white group-hover/corner:scale-125 transition-all shadow-xs" />
          </div>
        </>
      )}
    </div>
  );
};

export const TextCard = memo(TextCardInner, (prev, next) => {
  const pe = prev.element;
  const ne = next.element;
  return (
    pe.id === ne.id &&
    pe.x === ne.x &&
    pe.y === ne.y &&
    pe.width === ne.width &&
    pe.height === ne.height &&
    pe.content === ne.content &&
    pe.fontFamily === ne.fontFamily &&
    pe.fontSize === ne.fontSize &&
    pe.color === ne.color &&
    pe.isBold === ne.isBold &&
    pe.stickyStyle === ne.stickyStyle &&
    pe.zIndex === ne.zIndex &&
    pe.groupIds === ne.groupIds
  );
});
