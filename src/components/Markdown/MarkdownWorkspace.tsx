import {
  type ChangeEvent,
  type FC,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { EditorContent, useEditor } from '@tiptap/react';
import { DragHandle } from '@tiptap/extension-drag-handle-react';
import type { Editor } from '@tiptap/core';
import type { Node as PmNode } from '@tiptap/pm/model';
import 'katex/dist/katex.min.css';
import {
  Check,
  Copy,
  Download,
  FileMarkdown,
  FolderOpen,
  GripVertical,
  Import,
  PanelRight,
  Plus,
  RotateCcw,
  Trash2,
} from '../Common/Icons';
import {
  DEFAULT_MARKDOWN_CONFIG,
  type MarkdownFontStyle,
  type MarkdownPageWidth,
  type MarkdownViewMode,
  type Section,
} from '../../types';
import { FLUSH_WORKSPACE_EDITS_EVENT, useNotesStore } from '../../store/useNotesStore';
import { getNotebookFolderName, isTauriEnvironment } from '../../services/storageService';
import {
  downloadMarkdownFile,
  getCachedMarkdownContent,
  getMarkdownDisplayPath,
  readMarkdownContent,
  revealMarkdownFile,
  subscribeMarkdownContent,
  writeMarkdownContent,
} from '../../services/markdownStorage';
import { buildInternalLinkHref, parseInternalLinkHref } from '../../utils/links';
import { navigateToInternalLink } from '../../utils/linkNavigation';
import { openExternalResourceUrl } from '../../utils/resourceUrl';
import { revealFileManagerLabel } from '../../utils/platform';
import {
  cleanRichPastedHtml,
  isCodeEditorClipboardHtml,
  looksLikeMarkdownOrLatex,
  normalizeLatexDelimiters,
} from '../../utils/markdownNote';
import { LinkAutocompleteMenu, type LinkAutocompletePick } from '../Canvas/LinkAutocompleteMenu';
import { LinkPreviewPopover, type ActiveLinkPopoverState } from '../Canvas/LinkPreviewPopover';
import { usePaneContext } from '../Workspace/PaneContext';
import { createMarkdownExtensions } from './markdownExtensions';
import { MarkdownBubbleMenu } from './MarkdownBubbleMenu';
import { MarkdownTableMenu } from './MarkdownTableMenu';
import { MarkdownOutline, type OutlineHeading } from './MarkdownOutline';
import {
  MarkdownSlashMenu,
  filterMarkdownSlashItems,
  type MarkdownSlashItem,
} from './MarkdownSlashMenu';

const SAVE_DEBOUNCE_MS = 350;

function computeStats(markdown: string) {
  const plain = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/[#>*_`~[\]()]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const words = plain ? plain.split(' ').length : 0;
  const chars = markdown.length;
  const readMinutes = Math.max(1, Math.ceil(words / 220));
  return { words, chars, readMinutes };
}

function extractHeadings(editor: Editor | null): OutlineHeading[] {
  if (!editor || editor.isDestroyed) return [];
  const headings: OutlineHeading[] = [];
  editor.state.doc.descendants((node, pos) => {
    if (node.type.name === 'heading') {
      headings.push({
        id: `h-${pos}-${node.attrs.level}`,
        level: Number(node.attrs.level) || 1,
        text: node.textContent.trim(),
        pos,
      });
    }
  });
  return headings;
}

interface MarkdownWorkspaceProps {
  section: Section;
}

export const MarkdownWorkspace: FC<MarkdownWorkspaceProps> = ({ section }) => {
  const { paneId, notebookId, sectionId } = usePaneContext();
  const sourceInstanceId = useRef(`md-${paneId}-${crypto.randomUUID().slice(0, 8)}`).current;

  const notebook = useNotesStore((s) => s.notebooks.find((n) => n.id === notebookId));
  const renameSection = useNotesStore((s) => s.renameSection);
  const updateMarkdownConfig = useNotesStore((s) => s.updateMarkdownConfig);

  const notebookFolder = notebook ? getNotebookFolderName(notebook) : '';
  const fileName = section.markdownConfig?.fileName || `${section.name || 'Untitled'}.md`;
  const viewMode: MarkdownViewMode = section.markdownConfig?.viewMode ?? DEFAULT_MARKDOWN_CONFIG.viewMode!;
  const pageWidth: MarkdownPageWidth = section.markdownConfig?.pageWidth ?? DEFAULT_MARKDOWN_CONFIG.pageWidth!;
  const fontStyle: MarkdownFontStyle = section.markdownConfig?.fontStyle ?? DEFAULT_MARKDOWN_CONFIG.fontStyle!;
  const showOutline = section.markdownConfig?.showOutline ?? DEFAULT_MARKDOWN_CONFIG.showOutline!;

  const [rawMarkdown, setRawMarkdown] = useState<string>(() => getCachedMarkdownContent(sectionId) ?? '');
  const [loaded, setLoaded] = useState<boolean>(() => getCachedMarkdownContent(sectionId) !== undefined);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [titleDraft, setTitleDraft] = useState(section.name);
  const [headings, setHeadings] = useState<OutlineHeading[]>([]);
  const [activeHeadingId, setActiveHeadingId] = useState<string | null>(null);
  const [isScrolled, setIsScrolled] = useState(false);
  const [scrollProgress, setScrollProgress] = useState(0);
  const [focusMode, setFocusMode] = useState(false);

  const [displayMenuOpen, setDisplayMenuOpen] = useState(false);
  const [fileMenuOpen, setFileMenuOpen] = useState(false);
  const [copiedMd, setCopiedMd] = useState(false);

  const [slashState, setSlashState] = useState<{
    from: number;
    to: number;
    query: string;
    coords: { left: number; top: number; bottom: number };
  } | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const slashStateRef = useRef(slashState);
  slashStateRef.current = slashState;
  const slashIndexRef = useRef(slashIndex);
  slashIndexRef.current = slashIndex;
  const slashItems = useMemo(
    () => (slashState ? filterMarkdownSlashItems(slashState.query) : []),
    [slashState]
  );
  const slashItemsRef = useRef(slashItems);
  slashItemsRef.current = slashItems;

  const [linkTrigger, setLinkTrigger] = useState<{
    from: number;
    to: number;
    query: string;
    coords: { left: number; top: number; bottom: number };
  } | null>(null);
  const linkTriggerRef = useRef(linkTrigger);
  linkTriggerRef.current = linkTrigger;

  const [hoveredLink, setHoveredLink] = useState<ActiveLinkPopoverState | null>(null);
  const hoveredAnchorRef = useRef<HTMLAnchorElement | null>(null);
  const hoverTimerRef = useRef<number | null>(null);

  const [hoveredBlock, setHoveredBlock] = useState<{ node: PmNode; pos: number } | null>(null);
  const [blockMenuOpen, setBlockMenuOpen] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement>(null);
  const sourceScrollRef = useRef<HTMLDivElement>(null);
  const syncScrollLockRef = useRef<'rich' | 'source' | null>(null);
  const titleRef = useRef<HTMLTextAreaElement>(null);
  const displayMenuRef = useRef<HTMLDivElement>(null);
  const fileMenuRef = useRef<HTMLDivElement>(null);
  const importInputRef = useRef<HTMLInputElement>(null);
  const pendingSaveRef = useRef<string | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const savedFlashTimerRef = useRef<number | null>(null);
  const copiedTimerRef = useRef<number | null>(null);
  const splitSyncTimerRef = useRef<number | null>(null);
  const syncScrollRafRef = useRef<number | null>(null);
  const headingsRef = useRef(headings);
  headingsRef.current = headings;
  const suppressEditorSyncRef = useRef(false);
  const lastCommittedRef = useRef<string>(getCachedMarkdownContent(sectionId) ?? '');

  useEffect(() => {
    setTitleDraft(section.name);
  }, [section.name]);

  // Auto-size title textarea so long titles wrap gracefully without horizontal clipping
  useLayoutEffect(() => {
    const el = titleRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [titleDraft, pageWidth, fontStyle, viewMode]);

  const extensions = useMemo(() => createMarkdownExtensions(), []);

  const flashSaved = useCallback(() => {
    setSaveState('saved');
    if (savedFlashTimerRef.current !== null) window.clearTimeout(savedFlashTimerRef.current);
    savedFlashTimerRef.current = window.setTimeout(() => {
      savedFlashTimerRef.current = null;
      setSaveState((prev) => (prev === 'saved' ? 'idle' : prev));
    }, 1800);
  }, []);

  const persistNow = useCallback(
    async (markdown: string, showSavedFeedback = false) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      pendingSaveRef.current = null;
      if (!notebookFolder || !fileName) return;
      if (markdown === lastCommittedRef.current) {
        if (showSavedFeedback) flashSaved();
        else setSaveState('idle');
        return;
      }
      setSaveState('saving');
      const ok = await writeMarkdownContent(
        notebookId,
        notebookFolder,
        sectionId,
        fileName,
        markdown,
        sourceInstanceId
      );
      if (ok) {
        lastCommittedRef.current = markdown;
        if (showSavedFeedback) flashSaved();
        else setSaveState('idle');
      } else {
        setSaveState('error');
      }
    },
    [fileName, flashSaved, notebookFolder, notebookId, sectionId, sourceInstanceId]
  );

  const scheduleSave = useCallback(
    (markdown: string) => {
      pendingSaveRef.current = markdown;
      setSaveState('saving');
      if (saveTimerRef.current !== null) window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = window.setTimeout(() => {
        saveTimerRef.current = null;
        const next = pendingSaveRef.current;
        if (next !== null) void persistNow(next, false);
      }, SAVE_DEBOUNCE_MS);
    },
    [persistNow]
  );

  const flushPending = useCallback(
    (showSavedFeedback = false) => {
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      const next = pendingSaveRef.current;
      pendingSaveRef.current = null;
      if (next !== null) void persistNow(next, showSavedFeedback);
      else if (showSavedFeedback) flashSaved();
    },
    [flashSaved, persistNow]
  );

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
    const match = /(?:^|\s)\/([a-zA-Z0-9_-]*)$/.exec(textBefore);
    if (!match) {
      if (slashStateRef.current) {
        slashStateRef.current = null;
        setSlashState(null);
      }
      return;
    }
    const query = match[1] ?? '';
    const token = `/${query}`;
    const from = $from.pos - token.length;
    const to = $from.pos;
    const coords = ed.view.coordsAtPos($from.pos);
    const prevQuery = slashStateRef.current?.query;
    const next = {
      from,
      to,
      query,
      coords: { left: coords.left, top: coords.top, bottom: coords.bottom },
    };
    slashStateRef.current = next;
    setSlashState(next);
    if (prevQuery !== query) {
      slashIndexRef.current = 0;
      setSlashIndex(0);
    }
  }, []);

  const syncLinkTrigger = useCallback((ed: Editor) => {
    if (!ed.isEditable || !ed.state.selection.empty || ed.isActive('codeBlock')) {
      if (linkTriggerRef.current) {
        linkTriggerRef.current = null;
        setLinkTrigger(null);
      }
      return;
    }
    const { $from } = ed.state.selection;
    const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, '\uFFFC');
    const match = /\[\[([^\]\n]*)$/.exec(textBefore);
    if (!match) {
      if (linkTriggerRef.current) {
        linkTriggerRef.current = null;
        setLinkTrigger(null);
      }
      return;
    }
    const query = match[1] ?? '';
    const from = $from.pos - match[0].length;
    const to = $from.pos;
    const coords = ed.view.coordsAtPos($from.pos);
    const next = {
      from,
      to,
      query,
      coords: { left: coords.left, top: coords.top, bottom: coords.bottom },
    };
    linkTriggerRef.current = next;
    setLinkTrigger(next);
  }, []);

  const executeSlashItemRef = useRef<(item: MarkdownSlashItem) => void>(() => undefined);
  const editorRef = useRef<Editor | null>(null);

  const editor = useEditor({
    extensions,
    content: loaded ? rawMarkdown : '',
    contentType: 'markdown',
    editorProps: {
      attributes: {
        class: 'md-prose',
        spellcheck: 'true',
      },
      handleKeyDown(_view, event) {
        if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 's') {
          event.preventDefault();
          flushPending(true);
          return true;
        }
        if (slashStateRef.current && slashItemsRef.current.length > 0) {
          const len = slashItemsRef.current.length;
          if (event.key === 'ArrowDown') {
            event.preventDefault();
            const next = (slashIndexRef.current + 1) % len;
            slashIndexRef.current = next;
            setSlashIndex(next);
            return true;
          }
          if (event.key === 'ArrowUp') {
            event.preventDefault();
            const prev = (slashIndexRef.current - 1 + len) % len;
            slashIndexRef.current = prev;
            setSlashIndex(prev);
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
        return false;
      },
      transformPastedHTML(html) {
        return cleanRichPastedHtml(html);
      },
      handlePaste(_view, event) {
        const current = editorRef.current;
        if (!current || !current.isEditable || current.isActive('codeBlock')) return false;

        const text = event.clipboardData?.getData('text/plain') ?? '';
        const html = event.clipboardData?.getData('text/html') ?? '';
        if (!text.trim()) return false;

        const hasChecklistSyntax = /^[ \t]*[-*+]\s+\[[ xX]\]/m.test(text);
        const hasCalloutSyntax = /^[ \t]*>[ \t]*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/im.test(text);
        const hasDetailsSyntax = /^<details\b/im.test(text);
        const looksLikeMd =
          hasChecklistSyntax ||
          hasCalloutSyntax ||
          hasDetailsSyntax ||
          looksLikeMarkdownOrLatex(text);

        const hasCheckboxHtml = /<input\b[^>]*type\s*=\s*["']?checkbox["']?/i.test(html);
        const hasSemanticRichHtml =
          Boolean(html) &&
          !isCodeEditorClipboardHtml(html) &&
          (hasCheckboxHtml ||
            (!hasChecklistSyntax &&
              !hasCalloutSyntax &&
              !hasDetailsSyntax &&
              /<(?:table|ul|ol|h[1-6]|blockquote|input|strong|em|b\b|i\b|a\b|details\b)/i.test(html)));

        if (!hasSemanticRichHtml && looksLikeMd) {
          event.preventDefault();
          const normalized = normalizeLatexDelimiters(text.replace(/\r\n/g, '\n'));
          current.commands.insertContent(normalized, { contentType: 'markdown' });
          return true;
        }
        return false;
      },
      handleClick(_view, _pos, event) {
        const target = event.target as HTMLElement | null;
        const anchor = target?.closest('a');
        if (!anchor) return false;
        const href = anchor.getAttribute('href') ?? '';
        if (href.startsWith('notebook://') || anchor.dataset.internalLink === 'true') {
          const parsed = parseInternalLinkHref(href);
          if (parsed) {
            event.preventDefault();
            navigateToInternalLink(parsed.sectionId, parsed.elementId);
            return true;
          }
        }
        if (/^(?:https?:|mailto:)/i.test(href) && (event.metaKey || event.ctrlKey)) {
          event.preventDefault();
          void openExternalResourceUrl(href);
          return true;
        }
        return false;
      },
    },
    onUpdate({ editor: ed }) {
      if (suppressEditorSyncRef.current) return;
      const md = ed.getMarkdown();
      setRawMarkdown(md);
      setHeadings(extractHeadings(ed));
      scheduleSave(md);
      syncSlashTrigger(ed);
      syncLinkTrigger(ed);
    },
    onSelectionUpdate({ editor: ed }) {
      syncSlashTrigger(ed);
      syncLinkTrigger(ed);
    },
  });
  editorRef.current = editor;

  executeSlashItemRef.current = (item: MarkdownSlashItem) => {
    if (!editor || !slashStateRef.current) return;
    const { from, to } = slashStateRef.current;
    slashStateRef.current = null;
    setSlashState(null);
    item.run(editor, { from, to });
  };

  // Load initial markdown content from single `.md` file
  useEffect(() => {
    let cancelled = false;
    if (!notebookFolder || !fileName) return;

    void readMarkdownContent(notebookFolder, sectionId, fileName).then((content) => {
      if (cancelled) return;
      lastCommittedRef.current = content;
      setRawMarkdown(content);
      setLoaded(true);
      if (editor && !editor.isDestroyed) {
        suppressEditorSyncRef.current = true;
        editor.commands.setContent(content, { contentType: 'markdown' });
        suppressEditorSyncRef.current = false;
        setHeadings(extractHeadings(editor));
      }
    });

    return () => {
      cancelled = true;
    };
  }, [editor, fileName, notebookFolder, sectionId]);

  // Keep multiple panes open to the same `.md` note in live sync
  useEffect(() => {
    return subscribeMarkdownContent(sectionId, (content, source) => {
      if (source === sourceInstanceId) return;
      lastCommittedRef.current = content;
      setRawMarkdown(content);
      if (editor && !editor.isDestroyed) {
        const currentMd = editor.getMarkdown();
        if (currentMd !== content) {
          suppressEditorSyncRef.current = true;
          editor.commands.setContent(content, { contentType: 'markdown' });
          suppressEditorSyncRef.current = false;
          setHeadings(extractHeadings(editor));
        }
      }
    });
  }, [editor, sectionId, sourceInstanceId]);

  // Scroll edge effect + reading progress + active heading tracking + Split scroll sync
  useEffect(() => {
    const rich = scrollContainerRef.current;
    const source = sourceScrollRef.current;
    const primary = viewMode === 'source' ? source : rich;
    if (!primary) return;

    const updateProgressAndHeadings = (scroller: HTMLDivElement) => {
      setIsScrolled(scroller.scrollTop > 10);
      const maxScroll = Math.max(0, scroller.scrollHeight - scroller.clientHeight);
      setScrollProgress(maxScroll > 120 ? Math.min(1, Math.max(0, scroller.scrollTop / maxScroll)) : 0);

      if (editor && !editor.isDestroyed && viewMode !== 'source' && headingsRef.current.length > 0) {
        const currentHeadings = headingsRef.current;
        const topEdge = scroller.getBoundingClientRect().top + 96;
        let current = currentHeadings[0]?.id ?? null;
        for (const h of currentHeadings) {
          const dom = editor.view.nodeDOM(h.pos);
          if (dom instanceof HTMLElement && dom.getBoundingClientRect().top <= topEdge) {
            current = h.id;
          }
        }
        setActiveHeadingId(current);
      }
    };

    const syncPane = (from: HTMLDivElement, to: HTMLDivElement | null, origin: 'rich' | 'source') => {
      if (viewMode !== 'split' || !to) return;
      if (syncScrollLockRef.current && syncScrollLockRef.current !== origin) return;
      syncScrollLockRef.current = origin;
      const fromMax = Math.max(1, from.scrollHeight - from.clientHeight);
      const ratio = from.scrollTop / fromMax;
      to.scrollTop = ratio * Math.max(0, to.scrollHeight - to.clientHeight);
      if (syncScrollRafRef.current !== null) window.cancelAnimationFrame(syncScrollRafRef.current);
      syncScrollRafRef.current = requestAnimationFrame(() => {
        syncScrollRafRef.current = null;
        if (syncScrollLockRef.current === origin) syncScrollLockRef.current = null;
      });
    };

    const onRichScroll = () => {
      if (!rich) return;
      updateProgressAndHeadings(rich);
      syncPane(rich, source, 'rich');
    };
    const onSourceScroll = () => {
      if (!source) return;
      if (viewMode === 'source') updateProgressAndHeadings(source);
      syncPane(source, rich, 'source');
    };

    updateProgressAndHeadings(primary);
    rich?.addEventListener('scroll', onRichScroll, { passive: true });
    source?.addEventListener('scroll', onSourceScroll, { passive: true });
    return () => {
      rich?.removeEventListener('scroll', onRichScroll);
      source?.removeEventListener('scroll', onSourceScroll);
      if (syncScrollRafRef.current !== null) {
        window.cancelAnimationFrame(syncScrollRafRef.current);
        syncScrollRafRef.current = null;
      }
    };
  }, [editor, viewMode]);

  // Flush unsaved edits on unmount, window unload, and global flush event
  useEffect(() => {
    const onFlush = () => flushPending(false);
    window.addEventListener(FLUSH_WORKSPACE_EDITS_EVENT, onFlush);
    window.addEventListener('beforeunload', onFlush);
    return () => {
      window.removeEventListener(FLUSH_WORKSPACE_EDITS_EVENT, onFlush);
      window.removeEventListener('beforeunload', onFlush);
      if (savedFlashTimerRef.current !== null) window.clearTimeout(savedFlashTimerRef.current);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      if (splitSyncTimerRef.current !== null) window.clearTimeout(splitSyncTimerRef.current);
      flushPending(false);
    };
  }, [flushPending]);

  // Close popovers on outside click / Escape
  useEffect(() => {
    if (!displayMenuOpen && !fileMenuOpen && !blockMenuOpen) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (displayMenuOpen && displayMenuRef.current && !displayMenuRef.current.contains(target)) {
        setDisplayMenuOpen(false);
      }
      if (fileMenuOpen && fileMenuRef.current && !fileMenuRef.current.contains(target)) {
        setFileMenuOpen(false);
      }
      if (blockMenuOpen && !(e.target as HTMLElement).closest?.('[data-md-block-menu]')) {
        setBlockMenuOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setDisplayMenuOpen(false);
        setFileMenuOpen(false);
        setBlockMenuOpen(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [blockMenuOpen, displayMenuOpen, fileMenuOpen]);

  // Internal link hover preview
  useEffect(() => {
    const container = scrollContainerRef.current;
    if (!container) return;
    const onOver = (e: MouseEvent) => {
      const anchor = (e.target as HTMLElement | null)?.closest('a[data-internal-link="true"]') as HTMLAnchorElement | null;
      if (!anchor || anchor === hoveredAnchorRef.current) return;
      hoveredAnchorRef.current = anchor;
      if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
      hoverTimerRef.current = window.setTimeout(() => {
        const href = anchor.getAttribute('href');
        const parsed = parseInternalLinkHref(href);
        if (!parsed) return;
        const rect = anchor.getBoundingClientRect();
        setHoveredLink({
          targetSectionId: parsed.sectionId,
          targetElementId: parsed.elementId,
          displayText: anchor.textContent ?? '',
          rect: { left: rect.left, top: rect.top, bottom: rect.bottom },
        });
      }, 280);
    };
    const onOut = (e: MouseEvent) => {
      const related = e.relatedTarget as HTMLElement | null;
      if (related?.closest?.('[data-link-preview]') || related?.closest?.('a[data-internal-link="true"]')) return;
      hoveredAnchorRef.current = null;
      if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
      setHoveredLink(null);
    };
    container.addEventListener('mouseover', onOver);
    container.addEventListener('mouseout', onOut);
    return () => {
      container.removeEventListener('mouseover', onOver);
      container.removeEventListener('mouseout', onOut);
      if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
    };
  }, []);

  const handleSelectInternalLink = useCallback(
    (pick: LinkAutocompletePick) => {
      if (!editor || !linkTriggerRef.current) return;
      const { from, to } = linkTriggerRef.current;
      linkTriggerRef.current = null;
      setLinkTrigger(null);
      const href = buildInternalLinkHref(pick.targetSectionId, pick.targetElementId);
      editor
        .chain()
        .focus()
        .deleteRange({ from, to })
        .insertContent({
          type: 'text',
          text: pick.displayText,
          marks: [
            {
              type: 'internalLink',
              attrs: {
                href,
                targetNotebookId: pick.targetNotebookId,
                targetSectionId: pick.targetSectionId,
                targetElementId: pick.targetElementId ?? null,
                linkLabelMode: pick.labelMode,
              },
            },
          ],
        })
        .run();
    },
    [editor]
  );

  const handleSourceChange = (e: ChangeEvent<HTMLTextAreaElement>) => {
    const next = e.target.value;
    setRawMarkdown(next);
    scheduleSave(next);
    if (editor && !editor.isDestroyed && viewMode === 'split') {
      if (splitSyncTimerRef.current !== null) window.clearTimeout(splitSyncTimerRef.current);
      splitSyncTimerRef.current = window.setTimeout(() => {
        splitSyncTimerRef.current = null;
        if (!editor.isDestroyed) {
          suppressEditorSyncRef.current = true;
          editor.commands.setContent(next, { contentType: 'markdown' });
          suppressEditorSyncRef.current = false;
          setHeadings(extractHeadings(editor));
        }
      }, 150);
    }
  };

  const handleViewModeChange = (nextMode: MarkdownViewMode) => {
    if (nextMode !== 'source' && editor && !editor.isDestroyed && viewMode === 'source') {
      suppressEditorSyncRef.current = true;
      editor.commands.setContent(rawMarkdown, { contentType: 'markdown' });
      suppressEditorSyncRef.current = false;
      setHeadings(extractHeadings(editor));
    }
    updateMarkdownConfig(notebookId, sectionId, { viewMode: nextMode });
  };

  const handleTitleCommit = () => {
    const trimmed = titleDraft.replace(/\n+/g, ' ').trim() || 'Untitled Note';
    setTitleDraft(trimmed);
    if (trimmed !== section.name) {
      renameSection(notebookId, sectionId, trimmed);
    }
  };

  const handleReloadFromDisk = async () => {
    setFileMenuOpen(false);
    if (!notebookFolder || !fileName) return;
    const content = await readMarkdownContent(notebookFolder, sectionId, fileName, { forceDisk: true });
    lastCommittedRef.current = content;
    setRawMarkdown(content);
    flashSaved();
    if (editor && !editor.isDestroyed) {
      suppressEditorSyncRef.current = true;
      editor.commands.setContent(content, { contentType: 'markdown' });
      suppressEditorSyncRef.current = false;
      setHeadings(extractHeadings(editor));
    }
    window.dispatchEvent(new CustomEvent('notebook-toast', { detail: 'Reloaded from disk' }));
  };

  const handleCopyMarkdown = async () => {
    try {
      await navigator.clipboard.writeText(rawMarkdown);
      setCopiedMd(true);
      if (copiedTimerRef.current !== null) window.clearTimeout(copiedTimerRef.current);
      copiedTimerRef.current = window.setTimeout(() => setCopiedMd(false), 1600);
      window.dispatchEvent(new CustomEvent('notebook-toast', { detail: 'Markdown copied' }));
    } catch {
      window.dispatchEvent(new CustomEvent('notebook-toast', { detail: 'Could not copy markdown' }));
    }
  };

  const handleImportMarkdownFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (file.size > 16 * 1024 * 1024) {
      window.dispatchEvent(
        new CustomEvent('notebook-toast', { detail: 'Markdown files are limited to 16 MB.' })
      );
      return;
    }
    const text = (await file.text()).replace(/\r\n?/g, '\n');
    setRawMarkdown(text);
    if (editor && !editor.isDestroyed) {
      suppressEditorSyncRef.current = true;
      editor.commands.setContent(text, { contentType: 'markdown' });
      suppressEditorSyncRef.current = false;
      setHeadings(extractHeadings(editor));
    }
    void persistNow(text, true);
    setFileMenuOpen(false);
    window.dispatchEvent(new CustomEvent('notebook-toast', { detail: `Imported ${file.name}` }));
  };

  const handleInsertBelowHovered = () => {
    if (!editor || !hoveredBlock) return;
    const insertPos = hoveredBlock.pos + hoveredBlock.node.nodeSize;
    editor
      .chain()
      .focus()
      .insertContentAt(insertPos, { type: 'paragraph', content: [{ type: 'text', text: '/' }] })
      .setTextSelection(insertPos + 2)
      .run();
    syncSlashTrigger(editor);
  };

  const handleDuplicateHoveredBlock = () => {
    if (!editor || !hoveredBlock) return;
    const insertPos = hoveredBlock.pos + hoveredBlock.node.nodeSize;
    editor.chain().focus().insertContentAt(insertPos, hoveredBlock.node.toJSON()).run();
    setBlockMenuOpen(false);
  };

  const handleDeleteHoveredBlock = () => {
    if (!editor || !hoveredBlock) return;
    editor
      .chain()
      .focus()
      .deleteRange({ from: hoveredBlock.pos, to: hoveredBlock.pos + hoveredBlock.node.nodeSize })
      .run();
    setBlockMenuOpen(false);
  };

  const handleJumpToHeading = (heading: OutlineHeading) => {
    if (!editor || editor.isDestroyed) return;
    setActiveHeadingId(heading.id);
    editor.chain().focus().setTextSelection(heading.pos + 1).run();
    const dom = editor.view.nodeDOM(heading.pos);
    if (dom instanceof HTMLElement) {
      dom.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  const stats = useMemo(() => computeStats(rawMarkdown), [rawMarkdown]);
  const lineCount = useMemo(() => Math.max(1, rawMarkdown.split('\n').length), [rawMarkdown]);
  const segmentedId = `md-view-thumb-${paneId}`;

  return (
    <div className="md-workspace relative flex h-full w-full min-h-0 flex-col">
      {/* Translucent floating chrome — content glides underneath; hairline appears on scroll */}
      <header className="md-topbar" data-scrolled={isScrolled ? 'true' : undefined}>
        <div className="flex items-center gap-2">
          <div role="tablist" aria-label="View mode" className="md-segmented">
            {(
              [
                { id: 'rich', label: 'Write' },
                { id: 'split', label: 'Split' },
                { id: 'source', label: 'Source' },
              ] as const
            ).map((opt) => {
              const active = viewMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => handleViewModeChange(opt.id)}
                  className="md-segmented-item"
                  data-active={active ? 'true' : undefined}
                >
                  {active && (
                    <motion.span
                      layoutId={segmentedId}
                      transition={{ type: 'spring', bounce: 0, duration: 0.28 }}
                      className="md-segmented-thumb"
                    />
                  )}
                  <span className="relative z-10">{opt.label}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex items-center gap-1">
          {/* Typography & page measure popover (Aa) */}
          <div ref={displayMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setDisplayMenuOpen((v) => !v);
                setFileMenuOpen(false);
              }}
              aria-label="Typography and page options"
              aria-expanded={displayMenuOpen}
              data-active={displayMenuOpen ? 'true' : undefined}
              className="md-icon-btn h-7 px-2 text-[12.5px] font-medium tracking-[-0.02em]"
            >
              Aa
            </button>

            <AnimatePresence>
              {displayMenuOpen && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: -4 }}
                  transition={{ type: 'spring', bounce: 0, duration: 0.2 }}
                  style={{ transformOrigin: 'top right' }}
                  className="md-popover absolute right-0 top-full z-50 mt-2 w-[236px] p-3"
                >
                  <div className="mb-3">
                    <div className="mb-1.5 text-[10.5px] font-medium text-[var(--md-ink-tertiary)]">
                      Typeface
                    </div>
                    <div className="md-popover-grid grid-cols-3">
                      {(
                        [
                          { id: 'sans', label: 'Sans', cls: 'font-sans' },
                          { id: 'serif', label: 'Serif', cls: 'font-serif' },
                          { id: 'mono', label: 'Mono', cls: 'font-mono' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateMarkdownConfig(notebookId, sectionId, { fontStyle: opt.id })}
                          data-active={fontStyle === opt.id ? 'true' : undefined}
                          className="md-popover-segment"
                        >
                          <span className={`block text-[14px] leading-none mb-0.5 ${opt.cls}`}>Aa</span>
                          <span className="text-[10px] opacity-80">{opt.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mb-3">
                    <div className="mb-1.5 text-[10.5px] font-medium text-[var(--md-ink-tertiary)]">
                      Line width
                    </div>
                    <div className="md-popover-grid grid-cols-2">
                      {(
                        [
                          { id: 'normal', label: 'Standard' },
                          { id: 'wide', label: 'Wide' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => updateMarkdownConfig(notebookId, sectionId, { pageWidth: opt.id })}
                          data-active={pageWidth === opt.id ? 'true' : undefined}
                          className="md-popover-segment py-1.5 text-[11.5px]"
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="mb-3">
                    <button
                      type="button"
                      role="switch"
                      aria-checked={focusMode}
                      onClick={() => setFocusMode((v) => !v)}
                      className="md-popover-switch-row"
                    >
                      <span>Focus mode</span>
                      <span className="md-ios-switch" data-checked={focusMode ? 'true' : undefined}>
                        <span className="md-ios-switch-thumb" />
                      </span>
                    </button>
                  </div>

                  <div className="border-t border-[var(--ui-line)] pt-2.5 flex items-center justify-between text-[11px] text-[var(--md-ink-tertiary)] tabular-nums">
                    <span>{stats.words.toLocaleString()} words</span>
                    <span>{stats.chars.toLocaleString()} chars</span>
                    <span>{stats.readMinutes} min</span>
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>

          {/* Single .md file actions menu */}
          <div ref={fileMenuRef} className="relative">
            <button
              type="button"
              onClick={() => {
                setFileMenuOpen((v) => !v);
                setDisplayMenuOpen(false);
              }}
              title={
                isTauriEnvironment()
                  ? getMarkdownDisplayPath(notebookFolder, fileName)
                  : `Stored as ${fileName}`
              }
              aria-label="Markdown file options"
              aria-expanded={fileMenuOpen}
              data-active={fileMenuOpen ? 'true' : undefined}
              className="md-icon-btn h-7 w-7"
            >
              <FileMarkdown size={14.5} />
            </button>

            <AnimatePresence>
              {fileMenuOpen && (
                <motion.div
                  initial={{ opacity: 0, scale: 0.96, y: -4 }}
                  animate={{ opacity: 1, scale: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.96, y: -4 }}
                  transition={{ type: 'spring', bounce: 0, duration: 0.2 }}
                  style={{ transformOrigin: 'top right' }}
                  className="md-popover absolute right-0 top-full z-50 mt-2 w-[236px] p-1.5"
                >
                  <div className="mb-1 border-b border-[var(--ui-line)] px-2.5 pb-2 pt-1.5">
                    <div className="truncate font-mono text-[11px] font-medium text-[var(--md-ink)]">
                      {fileName}
                    </div>
                    <div className="mt-0.5 text-[10.5px] text-[var(--md-ink-tertiary)]">
                      {isTauriEnvironment() ? 'Single Markdown file on disk' : 'Stored locally as Markdown'}
                    </div>
                  </div>
                  <button type="button" onClick={handleCopyMarkdown} className="md-menu-row">
                    {copiedMd ? <Check size={13} /> : <Copy size={13} />}
                    <span>{copiedMd ? 'Copied Markdown' : 'Copy Markdown'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      downloadMarkdownFile(fileName, rawMarkdown);
                      setFileMenuOpen(false);
                    }}
                    className="md-menu-row"
                  >
                    <Download size={13} />
                    <span>Export .md…</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => importInputRef.current?.click()}
                    className="md-menu-row"
                  >
                    <Import size={13} />
                    <span>Replace from .md…</span>
                  </button>
                  {isTauriEnvironment() && (
                    <>
                      <div className="my-1 border-t border-[var(--ui-line)]" />
                      <button
                        type="button"
                        onClick={() => {
                          setFileMenuOpen(false);
                          void revealMarkdownFile(notebookFolder, fileName).then((ok) => {
                            if (!ok) {
                              window.dispatchEvent(
                                new CustomEvent('notebook-toast', { detail: 'Could not reveal this file on disk.' })
                              );
                            }
                          });
                        }}
                        className="md-menu-row"
                      >
                        <FolderOpen size={13} />
                        <span>{revealFileManagerLabel()}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleReloadFromDisk()}
                        className="md-menu-row"
                      >
                        <RotateCcw size={13} />
                        <span>Reload from Disk</span>
                      </button>
                    </>
                  )}
                </motion.div>
              )}
            </AnimatePresence>
            <input
              ref={importInputRef}
              type="file"
              accept=".md,.markdown,text/markdown"
              onChange={handleImportMarkdownFile}
              className="hidden"
            />
          </div>

          <button
            type="button"
            onClick={() => updateMarkdownConfig(notebookId, sectionId, { showOutline: !showOutline })}
            title={showOutline ? 'Hide contents' : 'Show contents'}
            aria-label="Toggle contents"
            aria-pressed={showOutline}
            data-active={showOutline ? 'true' : undefined}
            className="md-icon-btn h-7 w-7"
          >
            <PanelRight size={14.5} />
          </button>
        </div>

        {/* Razor-thin reading progress hairline along bottom edge of translucent bar */}
        {scrollProgress > 0 && (
          <span
            aria-hidden="true"
            className="md-scroll-progress"
            style={{ transform: `scaleX(${scrollProgress})` }}
          />
        )}
      </header>

      {/* Main editor + optional contents rail */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {(viewMode === 'rich' || viewMode === 'split') && (
          <div
            ref={scrollContainerRef}
            className={`md-scroll-pane min-h-0 flex-1 overflow-y-auto ${
              viewMode === 'split' ? 'border-r border-[var(--ui-line)]' : ''
            }`}
          >
            <article
              className="md-page"
              data-width={pageWidth}
              data-font={fontStyle}
              data-focus={focusMode ? 'true' : undefined}
            >
              {/* Auto-growing display title */}
              <textarea
                ref={titleRef}
                rows={1}
                value={titleDraft}
                onChange={(e) => setTitleDraft(e.target.value.replace(/\n/g, ''))}
                onBlur={handleTitleCommit}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleTitleCommit();
                    editor?.commands.focus('start');
                  }
                }}
                placeholder="Untitled"
                aria-label="Document title"
                className="md-title-input"
              />

              {editor && <MarkdownTableMenu editor={editor} />}
              {editor && <MarkdownBubbleMenu editor={editor} />}

              {editor && (
                <DragHandle
                  editor={editor}
                  onNodeChange={({ node, pos }) => {
                    if (node && pos >= 0) setHoveredBlock({ node, pos });
                  }}
                >
                  <div className="md-drag-handle" data-md-block-menu>
                    <button
                      type="button"
                      title="Insert block below"
                      aria-label="Insert block below"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleInsertBelowHovered();
                      }}
                      className="md-drag-btn"
                    >
                      <Plus size={13} />
                    </button>
                    <button
                      type="button"
                      title="Drag to move · Click for actions"
                      aria-label="Block menu"
                      onClick={(e) => {
                        e.stopPropagation();
                        setBlockMenuOpen((v) => !v);
                      }}
                      className="md-drag-btn cursor-grab active:cursor-grabbing"
                    >
                      <GripVertical size={13} />
                    </button>
                    <AnimatePresence>
                      {blockMenuOpen && hoveredBlock && (
                        <motion.div
                          initial={{ opacity: 0, scale: 0.95, y: -3 }}
                          animate={{ opacity: 1, scale: 1, y: 0 }}
                          exit={{ opacity: 0, scale: 0.95, y: -3 }}
                          transition={{ type: 'spring', bounce: 0, duration: 0.18 }}
                          style={{ transformOrigin: 'top left' }}
                          className="md-popover absolute left-0 top-full z-50 mt-1 w-36 p-1"
                        >
                          <button
                            type="button"
                            onClick={handleDuplicateHoveredBlock}
                            className="md-menu-row"
                          >
                            <Copy size={12.5} />
                            <span>Duplicate</span>
                          </button>
                          <button
                            type="button"
                            onClick={handleDeleteHoveredBlock}
                            className="md-menu-row md-popover-danger"
                          >
                            <Trash2 size={12.5} />
                            <span>Delete</span>
                          </button>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                </DragHandle>
              )}

              <EditorContent editor={editor} />
            </article>
          </div>
        )}

        {(viewMode === 'source' || viewMode === 'split') && (
          <div ref={sourceScrollRef} className="md-source-pane min-h-0 flex-1 overflow-y-auto">
            <div className="md-source-inner">
              <div aria-hidden="true" className="md-source-gutter">
                {Array.from({ length: lineCount }, (_, i) => (
                  <div key={i}>{i + 1}</div>
                ))}
              </div>
              <textarea
                value={rawMarkdown}
                onChange={handleSourceChange}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    flushPending(true);
                    return;
                  }
                  if (e.key === 'Tab') {
                    e.preventDefault();
                    const el = e.currentTarget;
                    const start = el.selectionStart;
                    const end = el.selectionEnd;
                    const next = rawMarkdown.slice(0, start) + '  ' + rawMarkdown.slice(end);
                    setRawMarkdown(next);
                    scheduleSave(next);
                    requestAnimationFrame(() => {
                      el.selectionStart = el.selectionEnd = start + 2;
                    });
                  }
                }}
                placeholder="# Untitled"
                spellCheck={false}
                className="md-source-textarea"
              />
            </div>
          </div>
        )}

        <AnimatePresence initial={false}>
          {showOutline && viewMode !== 'source' && (
            <MarkdownOutline
              headings={headings}
              activeHeadingId={activeHeadingId}
              onJump={handleJumpToHeading}
              onClose={() => updateMarkdownConfig(notebookId, sectionId, { showOutline: false })}
            />
          )}
        </AnimatePresence>
      </div>

      {/* Whisper-quiet status indicator — only visible while saving, right after ⌘S, or on error */}
      <AnimatePresence>
        {saveState !== 'idle' && (
          <motion.div
            initial={{ opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={{ type: 'spring', bounce: 0, duration: 0.2 }}
            role="status"
            aria-live="polite"
            className="md-status-whisper"
            data-state={saveState}
          >
            {saveState === 'saving'
              ? 'Saving…'
              : saveState === 'saved'
              ? 'Saved'
              : 'Couldn’t save file'}
          </motion.div>
        )}
      </AnimatePresence>

      {/* Slash Command Menu */}
      {slashState && slashItems.length > 0 && (
        <MarkdownSlashMenu
          items={slashItems}
          selectedIndex={slashIndex}
          coords={slashState.coords}
          onSelectIndex={setSlashIndex}
          onExecute={(item) => executeSlashItemRef.current(item)}
        />
      )}

      {/* [[ Internal Link Autocomplete */}
      {linkTrigger && (
        <LinkAutocompleteMenu
          query={linkTrigger.query}
          currentNotebookId={notebookId}
          currentSectionId={sectionId}
          coords={linkTrigger.coords}
          onSelect={handleSelectInternalLink}
          onClose={() => {
            linkTriggerRef.current = null;
            setLinkTrigger(null);
          }}
        />
      )}

      {/* Hover preview for internal links */}
      {hoveredLink && (
        <LinkPreviewPopover
          state={hoveredLink}
          onClose={() => setHoveredLink(null)}
          onMouseEnter={() => {
            if (hoverTimerRef.current) window.clearTimeout(hoverTimerRef.current);
          }}
          onMouseLeave={() => setHoveredLink(null)}
        />
      )}
    </div>
  );
};
