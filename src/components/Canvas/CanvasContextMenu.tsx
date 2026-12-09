import {
  type FC,
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { writeText as writeNativeText } from '@tauri-apps/plugin-clipboard-manager';
import {
  ClipboardPaste,
  Copy,
  CopyPlus,
  CornerUpRight,
  CornerDownRight,
  FolderOpen,
  Group,
  Lock,
  LogOut,
  Pencil,
  RotateCcw,
  Scissors,
  Sparkles,
  Trash2,
  Ungroup,
  Unlock,
  MousePointer2,
  Star,
  Pin,
} from 'lucide-react';
import { CanvasElement } from '../../types';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import {
  bringElementsToFront,
  copyElements,
  duplicateElements,
  enterGroupFromElement,
  getSelectedElements,
  groupSelection,
  removeElements,
  sendElementsToBack,
  ungroupSelection,
} from '../../utils/elementActions';
import {
  canGroupSelection,
  canUngroupSelection,
  getElementGroupIds,
  getGroupMemberElements,
  getParentGroupId,
  getSelectedGroupId,
} from '../../utils/canvasGrouping';
import { hasClipboardContent, pasteFromClipboard } from '../../utils/clipboard';

interface CanvasContextMenuProps {
  x: number;
  y: number;
  element: CanvasElement | null;
  canvasX: number;
  canvasY: number;
  onClose: () => void;
  onCreateNote: (canvasX: number, canvasY: number) => void;
  onAskSelection?: () => void;
}

interface MenuItemProps {
  icon: ReactNode;
  label: string;
  shortcut?: string;
  disabled?: boolean;
  danger?: boolean;
  onClick: () => void;
}

const MenuItem: FC<MenuItemProps> = ({
  icon,
  label,
  shortcut,
  disabled = false,
  danger = false,
  onClick,
}) => (
  <button
    type="button"
    disabled={disabled}
    onClick={onClick}
    className={`w-full px-2.5 py-2 rounded-lg flex items-center gap-2.5 text-xs font-medium transition text-left cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-transparent ${
      danger
        ? 'text-red-600 dark:text-red-400 hover:bg-red-500/10 dark:hover:bg-red-500/15'
        : 'text-gray-800 dark:text-gray-200 hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
    }`}
  >
    <span className={danger ? 'text-red-500 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}>
      {icon}
    </span>
    <span className="flex-1 truncate">{label}</span>
    {shortcut && (
      <span className="text-[10px] font-mono text-gray-400 dark:text-gray-500">{shortcut}</span>
    )}
  </button>
);

const Separator: FC = () => (
  <div className="border-t border-black/[0.06] dark:border-white/[0.08] my-1 mx-1" />
);

export const CanvasContextMenu: FC<CanvasContextMenuProps> = ({
  x,
  y,
  element,
  canvasX,
  canvasY,
  onClose,
  onCreateNote,
  onAskSelection,
}) => {
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState({ left: x, top: y });

  const clipboardElements = useUiStore((state) => state.clipboardElements);
  const appHasClipboard = Boolean(clipboardElements && clipboardElements.length > 0);
  const [systemHasClipboard, setSystemHasClipboard] = useState(true);
  const hasClipboard = appHasClipboard || systemHasClipboard;

  const [selectedPdfText] = useState(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed) return '';
    const anchor = sel.anchorNode instanceof Element ? sel.anchorNode : sel.anchorNode?.parentElement;
    if (!anchor?.closest('.pdf-text-layer')) return '';
    return sel.toString();
  });

  // Ask the OS clipboard whether Paste should be enabled. If we can't read
  // it, keep the item enabled rather than falsely greying it out.
  useEffect(() => {
    let cancelled = false;
    hasClipboardContent().then((hasContent) => {
      if (!cancelled) setSystemHasClipboard(hasContent);
    });
    return () => {
      cancelled = true;
    };
  }, []);
  const activeSectionElements = useNotesStore((state) => {
    const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
    const sec = nb?.sections.find((s) => s.id === state.activeSectionId);
    return sec?.elements ?? [];
  });
  const activeElementCount = activeSectionElements.length;
  const activeGroupId = useUiStore((state) => state.activeGroupId);
  const selection = element ? getSelectedElements(element) : [];
  const selectionIds = selection.map((item) => item.id);
  const canGroup = canGroupSelection(activeSectionElements, selectionIds, activeGroupId);
  const canUngroup = canUngroupSelection(activeSectionElements, selectionIds, activeGroupId);
  const selectedGroupId = getSelectedGroupId(activeSectionElements, selectionIds, null);

  // Keep the menu inside the window.
  useLayoutEffect(() => {
    const el = menuRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const margin = 8;
    setPosition({
      left: Math.max(margin, Math.min(x, window.innerWidth - rect.width - margin)),
      top: Math.max(margin, Math.min(y, window.innerHeight - rect.height - margin)),
    });
  }, [x, y, element]);

  // Dismiss on outside click, Escape, scroll or resize.
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        onClose();
      }
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        // Consume the key: the canvas-global Escape chain must not also run.
        e.stopPropagation();
        onClose();
      }
    };
    const onScroll = () => onClose();

    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('wheel', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('wheel', onScroll);
      window.removeEventListener('resize', onScroll);
    };
  }, [onClose]);

  const run = (action: () => void) => () => {
    action();
    onClose();
  };

  const handleCut = () => {
    copyElements(selection);
    removeElements(selection);
  };

  const lockableSelection = selection.filter(
    (item): item is Extract<CanvasElement, { type: 'image' | 'pdf-page' }> =>
      item.type === 'image' || item.type === 'pdf-page'
  );
  const lockedCount = lockableSelection.filter((item) => item.isLocked).length;
  const unlockedCount = lockableSelection.length - lockedCount;

  const setSelectionLocked = (isLocked: boolean) => {
    if (lockableSelection.length === 0) return;
    useNotesStore.getState().setElementsLocked(
      lockableSelection.map((item) => item.id),
      isLocked
    );
  };

  const copySelectedPdfText = () => {
    if (!selectedPdfText) return;
    if (isTauri()) {
      void writeNativeText(selectedPdfText).catch(() => {
        void navigator.clipboard?.writeText(selectedPdfText).catch(() => {});
      });
    } else {
      void navigator.clipboard?.writeText(selectedPdfText).catch(() => {});
    }
    window.dispatchEvent(new CustomEvent('notebook-toast', { detail: 'Copied selected text' }));
  };

  const handleSelectAll = () => {
    const state = useNotesStore.getState();
    const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
    const sec = nb?.sections.find((s) => s.id === state.activeSectionId);
    if (!sec) return;
    useUiStore.getState().setSelectedIds(sec.elements.map((el) => el.id));
  };

  const handleEdit = () => {
    if (!element || element.type !== 'text') return;
    const gids = getElementGroupIds(element);
    if (gids.length > 0) {
      useUiStore.getState().setActiveGroupId(gids[gids.length - 1]);
    }
    useUiStore.getState().setSelectedId(element.id);
    useUiStore.getState().setEditingId(element.id);
  };

  const handleExitGroup = () => {
    if (!activeGroupId) return;
    const parent = getParentGroupId(activeSectionElements, activeGroupId);
    const members = getGroupMemberElements(activeSectionElements, activeGroupId);
    useUiStore.getState().setActiveGroupId(parent);
    if (members.length > 0) {
      useUiStore.getState().setSelectedIds(members.map((m) => m.id));
    }
  };

  const toggleNoteFlag = (flag: 'favorite' | 'pinned') => {
    const { activeNotebookId, activeSectionId, toggleNoteFlag } = useNotesStore.getState();
    if (element?.type !== 'text' || !activeNotebookId || !activeSectionId) return;
    toggleNoteFlag(activeNotebookId, activeSectionId, element.id, flag);
  };

  return (
    <div
      ref={menuRef}
      data-canvas-context-menu="true"
      onContextMenu={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      style={{ left: position.left, top: position.top }}
      className="app-material fixed z-[10000] w-56 origin-top-left rounded-lg p-1 no-drag"
    >
      {element ? (
        <>
          {selectedPdfText && (
            <>
              <MenuItem icon={<Copy size={14} />} label="Copy selected text" shortcut="⌘C" onClick={run(copySelectedPdfText)} />
              <Separator />
            </>
          )}
          {onAskSelection && (
            <>
              <MenuItem icon={<Sparkles size={14} />} label="Ask" shortcut="⌥A" onClick={run(onAskSelection)} />
              <Separator />
            </>
          )}

          {element.type === 'text' && (
            <>
              <MenuItem icon={<Pencil size={14} />} label="Edit note" onClick={run(handleEdit)} />
              <MenuItem icon={<Star size={14} />} label={element.favorite ? 'Remove favorite' : 'Add to favorites'} onClick={run(() => toggleNoteFlag('favorite'))} />
              <MenuItem icon={<Pin size={14} />} label={element.pinned ? 'Unpin note' : 'Pin note'} onClick={run(() => toggleNoteFlag('pinned'))} />
              <Separator />
            </>
          )}

          <MenuItem icon={<Scissors size={14} />} label="Cut" shortcut="⌘X" onClick={run(handleCut)} />
          <MenuItem
            icon={<Copy size={14} />}
            label="Copy"
            shortcut="⌘C"
            onClick={run(() => copyElements(selection))}
          />
          <MenuItem
            icon={<ClipboardPaste size={14} />}
            label="Paste here"
            disabled={!hasClipboard}
            onClick={run(() => void pasteFromClipboard({ anchor: element }))}
          />
          <MenuItem
            icon={<CopyPlus size={14} />}
            label="Duplicate"
            shortcut="⌘D"
            onClick={run(() => duplicateElements(selection))}
          />

          {(canGroup || canUngroup || selectedGroupId || activeGroupId) && (
            <>
              <Separator />
              {canGroup && (
                <MenuItem
                  icon={<Group size={14} />}
                  label="Group"
                  shortcut="⌘G"
                  onClick={run(() => groupSelection(selection))}
                />
              )}
              {canUngroup && (
                <MenuItem
                  icon={<Ungroup size={14} />}
                  label="Ungroup"
                  shortcut="⇧⌘G"
                  onClick={run(() => ungroupSelection(selection))}
                />
              )}
              {selectedGroupId && selectedGroupId !== activeGroupId && (
                <MenuItem
                  icon={<FolderOpen size={14} />}
                  label="Enter group"
                  shortcut="↵"
                  onClick={run(() => enterGroupFromElement(element))}
                />
              )}
              {activeGroupId && (
                <MenuItem
                  icon={<LogOut size={14} />}
                  label="Exit group"
                  shortcut="Esc"
                  onClick={run(handleExitGroup)}
                />
              )}
            </>
          )}

          <Separator />

          <MenuItem
            icon={<CornerUpRight size={14} />}
            label="Bring to front"
            onClick={run(() => bringElementsToFront(selection))}
          />
          <MenuItem
            icon={<CornerDownRight size={14} />}
            label="Send to back"
            onClick={run(() => sendElementsToBack(selection))}
          />

          {lockableSelection.length > 0 && (
            <>
              <Separator />
              {unlockedCount > 0 && (
                <MenuItem
                  icon={<Lock size={14} />}
                  label={lockableSelection.length > 1 ? `Lock ${lockableSelection.length} items` : 'Lock'}
                  onClick={run(() => setSelectionLocked(true))}
                />
              )}
              {lockedCount > 0 && (
                <MenuItem
                  icon={<Unlock size={14} />}
                  label={lockableSelection.length > 1 ? `Unlock ${lockableSelection.length} items` : 'Unlock'}
                  onClick={run(() => setSelectionLocked(false))}
                />
              )}
            </>
          )}

          <Separator />

          <MenuItem
            icon={<Trash2 size={14} />}
            label="Delete"
            shortcut="⌫"
            danger
            onClick={run(() => removeElements(selection))}
          />
        </>
      ) : (
        <>
          <MenuItem
            icon={<ClipboardPaste size={14} />}
            label="Paste"
            disabled={!hasClipboard}
            onClick={run(() => void pasteFromClipboard({ point: { x: canvasX, y: canvasY } }))}
          />
          <MenuItem
            icon={<MousePointer2 size={14} />}
            label="Select all"
            shortcut="⌘A"
            disabled={activeElementCount === 0}
            onClick={run(handleSelectAll)}
          />
          <MenuItem
            icon={<Pencil size={14} />}
            label="New note here"
            onClick={run(() => onCreateNote(canvasX, canvasY))}
          />

          <Separator />

          <MenuItem
            icon={<RotateCcw size={14} />}
            label="Reset view"
            shortcut="⌘0"
            onClick={run(() => useNotesStore.getState().resetViewport())}
          />
        </>
      )}
    </div>
  );
};
