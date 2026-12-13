import {
  type FC,
  useState,
  useRef,
  useEffect,
  useMemo,
} from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  PanelLeft,
  ChevronsUpDown,
  Plus,
  Trash2,
  Notebook,
  Layers,
  FileText,
  ArrowLeft,
  MoreHorizontal,
  Pencil,
  Search,
  Folder,
  FolderOpen,
  Copy,
  FolderPlus,
  ChevronRight,
  Star,
  Ungroup,
} from '../Common/Icons';
import { copyInternalLinkToClipboard } from '../../utils/linkNavigation';
import { LiquidGlassSelect } from '../Common/LiquidGlassSelect';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import { formatShortcut, useSettingsStore } from '../../store/useSettingsStore';
import { Section, type SectionGroup } from '../../types';
import { ConfirmDialog } from '../Common/ConfirmDialog';
import { PreferencesDialog } from '../Common/PreferencesDialog';
import { SidebarResizeHandle } from './SidebarResizeHandle';
import {
  groupSectionFolders,
  groupSections,
  normalizeSectionGroupParents,
  type GroupDropTarget,
  type SectionDropTarget,
} from '../../utils/sectionGroups';

const compactSidebar = '(max-width: 760px)';

const iconButton = 'flex h-8 w-7 shrink-0 items-center justify-center rounded-md text-neutral-500 hover:bg-black/[0.06] hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-white/[0.08] dark:hover:text-white';

interface SidebarProps {
  onNewNotebookClick?: () => void;
  onNewSectionClick?: () => void;
  onGoToStartScreen?: () => void;
  isExiting?: boolean;
}

export const Sidebar: FC<SidebarProps> = ({
  onNewNotebookClick,
  onNewSectionClick,
  onGoToStartScreen,
  isExiting = false,
}) => {
  const isSidebarOpen = useUiStore((state) => state.isSidebarOpen);
  const toggleSidebar = useUiStore((state) => state.toggleSidebar);
  const reduceMotion = useReducedMotion();
  const closeSidebarRef = useRef<HTMLButtonElement>(null);
  const wasCompactOpen = useRef(false);

  useEffect(() => {
    const layout = window.matchMedia(compactSidebar);
    // Keep the initial canvas visible on compact screens.
    if (layout.matches) useUiStore.getState().setSidebarOpen(false);
    const closeOnCompact = () => {
      if (layout.matches) useUiStore.getState().setSidebarOpen(false);
    };
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && layout.matches && !event.defaultPrevented &&
          !document.querySelector('dialog[open]')) useUiStore.getState().setSidebarOpen(false);
    };
    layout.addEventListener('change', closeOnCompact);
    window.addEventListener('keydown', handleEscape);
    return () => {
      layout.removeEventListener('change', closeOnCompact);
      window.removeEventListener('keydown', handleEscape);
    };
  }, []);
  useEffect(() => {
    if (!window.matchMedia(compactSidebar).matches) {
      wasCompactOpen.current = false;
      return;
    }
    if (isSidebarOpen && useUiStore.getState().isSidebarOpen) {
      wasCompactOpen.current = true;
      closeSidebarRef.current?.focus({ preventScroll: true });
    } else if (wasCompactOpen.current) {
      wasCompactOpen.current = false;
      document.getElementById('open-notebook-sidebar')?.focus({ preventScroll: true });
    }
  }, [isSidebarOpen]);

  const searchShortcut = useSettingsStore((state) => state.shortcuts.search);

  const notebooks = useNotesStore((state) => state.notebooks);
  const activeNotebookId = useNotesStore((state) => state.activeNotebookId);
  const activeSectionId = useNotesStore((state) => state.activeSectionId);

  const setActiveNotebook = useNotesStore((state) => state.setActiveNotebook);
  const deleteNotebook = useNotesStore((state) => state.deleteNotebook);
  const renameNotebook = useNotesStore((state) => state.renameNotebook);
  const addSection = useNotesStore((state) => state.addSection);
  const renameSection = useNotesStore((state) => state.renameSection);
  const moveSection = useNotesStore((state) => state.moveSection);
  const deleteSection = useNotesStore((state) => state.deleteSection);
  const setActiveSection = useNotesStore((state) => state.setActiveSection);
  const toggleSectionFavorite = useNotesStore((state) => state.toggleSectionFavorite);

  const activeNotebook = notebooks.find((nb) => nb.id === activeNotebookId);

  // Notebook switcher dropdown state
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);

  // Rename & context menu inside dropdown
  const [menuNotebookId, setMenuNotebookId] = useState<string | null>(null);
  const [renamingNotebookId, setRenamingNotebookId] = useState<string | null>(null);
  const [renameNotebookInput, setRenameNotebookInput] = useState('');

  // Inline section renaming state
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);
  const [sectionOptions, setSectionOptions] = useState<string | null>(null);
  const [groupEditor, setGroupEditor] = useState<{
    id?: string;
    sectionId?: string;
    parentId?: string | null;
    name: string;
  } | null>(null);
  const folderNameInput = useRef<HTMLInputElement>(null);

  // Confirmation dialog state for deleting sections or notebooks
  const [confirmDelete, setConfirmDelete] = useState<{
    type: 'section' | 'notebook';
    id: string;
    name: string;
  } | null>(null);

  const [sectionDrag, setSectionDrag] = useState<{
    sectionId: string;
    pointerY: number;
    grabOffsetY: number;
    ghostLeft: number;
    ghostWidth: number;
    ghostHeight: number;
    target: SectionDropTarget | null;
  } | null>(null);
  const cancelSectionDragRef = useRef<(() => void) | null>(null);
  const suppressSectionClickRef = useRef(false);
  const sectionListRef = useRef<HTMLDivElement>(null);

  const [groupDrag, setGroupDrag] = useState<{
    groupId: string;
    name: string;
    pointerY: number;
    grabOffsetY: number;
    ghostLeft: number;
    ghostWidth: number;
    ghostHeight: number;
    target: GroupDropTarget | null;
  } | null>(null);
  const cancelGroupDragRef = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    cancelSectionDragRef.current?.();
    cancelGroupDragRef.current?.();
  }, [activeNotebookId, isSidebarOpen]);

  const handleSectionPointerDown = (event: React.PointerEvent<HTMLDivElement>, section: Section) => {
    if (event.button !== 0 || !event.isPrimary || editingSectionId === section.id) return;

    const source = event.target as Element;
    if (source.closest('[data-section-options], input, textarea') ||
        (event.pointerType === 'touch' && !source.closest('[data-section-grip]'))) return;

    const list = sectionListRef.current;
    if (!list) return;

    const { pointerId, clientX: startX, clientY: startY } = event;
    const rect = event.currentTarget.getBoundingClientRect();
    let started = false;

    const findTarget = (x: number, y: number): SectionDropTarget | null => {
      const hit = document.elementFromPoint(x, y);
      const destination = hit?.closest<HTMLElement>('[data-section-destination]');
      if (!destination || !list.contains(destination)) return null;

      const groupId = destination.dataset.sectionDestination || undefined;
      const row = hit?.closest<HTMLElement>('[data-section-id]');
      if (!row) return { groupId };
      if (!row.dataset.sectionId || row.dataset.sectionId === section.id) return null;

      const bounds = row.getBoundingClientRect();
      return { groupId, rowId: row.dataset.sectionId, after: y > bounds.top + bounds.height / 2 };
    };

    const onMove = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      const { clientX, clientY } = pointer;
      if (!started && Math.hypot(clientX - startX, clientY - startY) < 4) return;
      started = true;
      suppressSectionClickRef.current = true;
      pointer.preventDefault();

      const bounds = list.getBoundingClientRect();
      const edge = 36;
      if (clientY < bounds.top + edge) list.scrollTop -= 12;
      else if (clientY > bounds.bottom - edge) list.scrollTop += 12;

      setSectionDrag({
        sectionId: section.id,
        pointerY: clientY,
        grabOffsetY: startY - rect.top,
        ghostLeft: rect.left + clientX - startX,
        ghostWidth: rect.width,
        ghostHeight: rect.height,
        target: findTarget(clientX, clientY),
      });
    };

    const finish = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      const target = started && pointer.type === 'pointerup' && findTarget(pointer.clientX, pointer.clientY);
      cancel();
      if (target && activeNotebookId && useNotesStore.getState().activeNotebookId === activeNotebookId) {
        moveSection(activeNotebookId, section.id, target);
      }
    };

    const escape = (key: KeyboardEvent) => {
      if (started && key.key === 'Escape') {
        key.stopPropagation();
        cancel();
      }
    };

    const cancel = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('keydown', escape, true);
      cancelSectionDragRef.current = null;
      setSectionDrag(null);
      // Suppress the click dispatched after pointerup.
      window.setTimeout(() => { suppressSectionClickRef.current = false; }, 0);
    };

    cancelSectionDragRef.current?.();
    cancelSectionDragRef.current = cancel;
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('keydown', escape, true);
  };

  /**
   * Folder drag: dropping on a folder (its header or its children area) nests
   * the folder inside it; dropping on the root area moves it back to the top.
   */
  const handleGroupPointerDown = (event: React.PointerEvent<HTMLDivElement>, group: SectionGroup) => {
    if (event.button !== 0 || !event.isPrimary) return;

    const source = event.target as Element;
    if (source.closest('[data-section-options], input, textarea')) return;

    const list = sectionListRef.current;
    if (!list) return;

    const { pointerId, clientX: startX, clientY: startY } = event;
    const rect = event.currentTarget.getBoundingClientRect();
    let started = false;

    const findTarget = (x: number, y: number): GroupDropTarget | null => {
      const hit = document.elementFromPoint(x, y);
      const destination = hit?.closest<HTMLElement>('[data-section-destination]');
      if (!destination || !list.contains(destination)) return null;
      return { parentId: destination.dataset.sectionDestination || undefined };
    };

    const onMove = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      const { clientX, clientY } = pointer;
      if (!started && Math.hypot(clientX - startX, clientY - startY) < 4) return;
      started = true;
      suppressSectionClickRef.current = true;
      pointer.preventDefault();

      const bounds = list.getBoundingClientRect();
      const edge = 36;
      if (clientY < bounds.top + edge) list.scrollTop -= 12;
      else if (clientY > bounds.bottom - edge) list.scrollTop += 12;

      setGroupDrag({
        groupId: group.id,
        name: group.name,
        pointerY: clientY,
        grabOffsetY: startY - rect.top,
        ghostLeft: rect.left + clientX - startX,
        ghostWidth: rect.width,
        ghostHeight: rect.height,
        target: findTarget(clientX, clientY),
      });
    };

    const finish = (pointer: PointerEvent) => {
      if (pointer.pointerId !== pointerId) return;
      const target = started && pointer.type === 'pointerup' ? findTarget(pointer.clientX, pointer.clientY) : null;
      cancel();
      if (target && activeNotebookId && useNotesStore.getState().activeNotebookId === activeNotebookId) {
        useNotesStore.getState().moveSectionGroup(activeNotebookId, group.id, target.parentId);
      }
    };

    const escape = (key: KeyboardEvent) => {
      if (started && key.key === 'Escape') {
        key.stopPropagation();
        cancel();
      }
    };

    const cancel = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      window.removeEventListener('keydown', escape, true);
      cancelGroupDragRef.current = null;
      setGroupDrag(null);
      window.setTimeout(() => { suppressSectionClickRef.current = false; }, 0);
    };

    cancelGroupDragRef.current?.();
    cancelGroupDragRef.current = cancel;
    window.addEventListener('pointermove', onMove, { passive: false });
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
    window.addEventListener('keydown', escape, true);
  };

  const notebookSections = activeNotebook?.sections ?? [];
  const draggedSection = sectionDrag
    ? notebookSections.find((sec) => sec.id === sectionDrag.sectionId) ?? null
    : null;
  const sectionGroups = useMemo(
    () => normalizeSectionGroupParents(activeNotebook?.sectionGroups ?? []),
    [activeNotebook?.sectionGroups]
  );
  const { ungrouped, byGroup } = groupSections(notebookSections, sectionGroups);
  const groupsByParent = useMemo(() => groupSectionFolders(sectionGroups), [sectionGroups]);
  const groupDepth = (groupId: string): number => {
    const byId = new Map(sectionGroups.map((group) => [group.id, group]));
    const seen = new Set<string>();
    let depth = 0;
    let current = byId.get(groupId)?.parentId ?? undefined;
    while (current && !seen.has(current) && depth < 32) {
      seen.add(current);
      depth += 1;
      current = byId.get(current)?.parentId ?? undefined;
    }
    return depth;
  };
  const dropTarget = sectionDrag?.target;
  const dropOnRoot = Boolean(
    (dropTarget && !dropTarget.rowId && !dropTarget.groupId) ||
    (groupDrag?.target && !groupDrag.target.parentId)
  );
  const optionsSection = notebookSections.find((section) => section.id === sectionOptions);

  const editorParentId = groupEditor
    ? groupEditor.id
      ? groupEditor.parentId ?? undefined
      : groupEditor.parentId ?? (groupEditor.sectionId
        ? notebookSections.find((section) => section.id === groupEditor.sectionId)?.groupId
        : undefined)
    : undefined;
  const editorParentName = editorParentId
    ? sectionGroups.find((group) => group.id === editorParentId)?.name
    : undefined;

  useEffect(() => {
    if (editingSectionId && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [editingSectionId]);

  const handleStartRename = (secId: string, currentName: string) => {
    setEditingSectionId(secId);
    setEditingName(currentName);
  };

  const handleFinishRename = (secId: string) => {
    const trimmed = editingName.trim();
    if (!activeNotebookId) return;
    renameSection(activeNotebookId, secId, trimmed || 'Untitled Section');
    setEditingSectionId(null);
  };

  const handleAddSection = () => {
    if (!activeNotebookId) return;
    if (onNewSectionClick) {
      onNewSectionClick();
    } else {
      addSection(activeNotebookId);
    }
  };

  const handleConfirmDelete = async () => {
    if (!confirmDelete) return;

    if (confirmDelete.type === 'section') {
      if (activeNotebookId) {
        await deleteSection(activeNotebookId, confirmDelete.id);
      }
    } else if (confirmDelete.type === 'notebook') {
      await deleteNotebook(confirmDelete.id);
    }
    setConfirmDelete(null);
  };

  const renderSection = (sec: Section) => {
    const isActive = sec.id === activeSectionId;
    const isRenaming = editingSectionId === sec.id;
    const isDragging = sectionDrag?.sectionId === sec.id;

    const dropPosition = dropTarget?.rowId === sec.id
      ? (dropTarget.after ? 'after' : 'before')
      : undefined;

    return (
      <div
        key={sec.id}
        data-section-id={sec.id}
        data-dragging={isDragging}
        data-drop-position={dropPosition}
        onPointerDown={(e) => handleSectionPointerDown(e, sec)}
        onContextMenu={(event) => {
          event.preventDefault();
          setSectionOptions(sec.id);
        }}
        className={`sidebar-section group ${isActive ? 'sidebar-selection' : ''}`}
      >
        <span data-section-grip className="sidebar-section-icon" aria-hidden="true">
          {sec.kind === 'a4-pages' ? <FileText size={15} /> : <Layers size={15} />}
        </span>
        {isRenaming ? (
          <input
            ref={renameInputRef}
            type="text"
            aria-label="Section name"
            value={editingName}
            onChange={(e) => setEditingName(e.target.value)}
            onBlur={() => handleFinishRename(sec.id)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleFinishRename(sec.id);
              if (e.key === 'Escape') {
                e.stopPropagation();
                setEditingSectionId(null);
              }
            }}
            onClick={(e) => e.stopPropagation()}
            className="w-full h-5 bg-transparent text-gray-900 dark:text-gray-100 text-xs font-medium border-b border-black dark:border-white focus:outline-none"
          />
        ) : (
          <button type="button" className="sidebar-section-name" aria-current={isActive ? 'page' : undefined}
            onClick={() => {
              if (suppressSectionClickRef.current) return;
              setActiveSection(sec.id);
              if (window.matchMedia(`${compactSidebar} and (pointer: coarse)`).matches) {
                useUiStore.getState().setSidebarOpen(false);
              }
            }}
            onDoubleClick={() => handleStartRename(sec.id, sec.name)}>
            <span className="truncate">{sec.name}</span>
          </button>
        )}

        {!isRenaming && sec.favorite && <Star size={11} aria-label="Favorite" className="shrink-0 text-neutral-500 dark:text-neutral-400" fill="currentColor" />}
        {!isRenaming && <button data-section-options type="button" title="Section options" aria-label={`Options for ${sec.name}`}
          onClick={(event) => { event.stopPropagation(); setSectionOptions(sec.id); }}
          className={`${iconButton} sidebar-row-options`}>
          <MoreHorizontal size={15} />
        </button>}
      </div>
    );
  };

  const groupContainsActive = (group: SectionGroup): boolean => {
    if ((byGroup.get(group.id) ?? []).some((section) => section.id === activeSectionId)) return true;
    return (groupsByParent.get(group.id) ?? []).some(groupContainsActive);
  };

  const renderGroup = (group: SectionGroup) => {
    const members = byGroup.get(group.id) ?? [];
    const childGroups = groupsByParent.get(group.id) ?? [];
    const containsActive = groupContainsActive(group);
    const sectionDropActive = !group.collapsed &&
      ((dropTarget?.groupId === group.id && !dropTarget.rowId) ||
        (groupDrag?.target?.parentId === group.id));
    const toggleCollapsed = () => {
      if (!activeNotebookId) return;
      useNotesStore.getState().updateSectionGroup(activeNotebookId, group.id, {
        collapsed: !group.collapsed,
      });
    };

    return (
      <section
        key={group.id}
        aria-label={group.name}
        className="sidebar-section-group"
        data-group-id={group.id}
        data-group-current={containsActive}
      >
        <div
          className="sidebar-group-header sidebar-drop-area group"
          data-section-destination={group.id}
          data-drop-active={sectionDropActive}
          onPointerDown={(event) => handleGroupPointerDown(event, group)}
        >
          <button
            type="button"
            className="sidebar-group-toggle"
            aria-label={group.collapsed ? `Expand ${group.name}` : `Collapse ${group.name}`}
            aria-expanded={!group.collapsed}
            onClick={toggleCollapsed}
          >
            <ChevronRight
              size={12}
              aria-hidden="true"
              className={`shrink-0 transition-transform duration-150 ${group.collapsed ? '' : 'rotate-90'}`}
            />
          </button>
          <button
            type="button"
            aria-expanded={!group.collapsed}
            aria-description={group.collapsed && containsActive ? 'Contains the active section' : undefined}
            className="sidebar-group-name"
            onClick={toggleCollapsed}
          >
            <span className="sidebar-group-icon" aria-hidden="true">
              {group.collapsed ? <Folder size={15} /> : <FolderOpen size={15} />}
            </span>
            <span className="truncate">{group.name}</span>
          </button>
          <button
            type="button"
            aria-label={`Edit folder ${group.name}`}
            title="Folder options"
            onClick={(event) => { event.stopPropagation(); setGroupEditor(group); }}
            className={`${iconButton} sidebar-group-options`}
          >
            <MoreHorizontal size={13} />
          </button>
        </div>

        {!group.collapsed && (
          <div className="sidebar-group-children" data-section-destination={group.id}>
            {childGroups.map(renderGroup)}
            {members.map(renderSection)}
            {members.length === 0 && childGroups.length === 0 && (
              <p className="sidebar-group-empty">Drop sections or folders here</p>
            )}
          </div>
        )}
      </section>
    );
  };

  return (
    <>
      <button type="button" tabIndex={-1} className="sidebar-scrim" data-open={isSidebarOpen}
        aria-hidden={!isSidebarOpen} disabled={!isSidebarOpen} aria-label="Dismiss sidebar" onClick={toggleSidebar} />
      <aside
        id="notebook-sidebar"
        aria-label="Notebook navigation"
        aria-hidden={!isSidebarOpen}
        inert={!isSidebarOpen}
        className="workspace-sidebar app-material"
        data-open={isSidebarOpen}
      >
        <motion.div
          className="sidebar-inner"
          initial={reduceMotion ? false : { opacity: 0, x: -22, scale: 0.98, filter: 'blur(5px)' }}
          animate={
            isExiting
              ? reduceMotion
                ? { opacity: 0 }
                : { opacity: 0, x: -20, scale: 0.975, filter: 'blur(5px)' }
              : {
                  opacity: 1,
                  x: 0,
                  scale: 1,
                  filter: 'blur(0px)',
                  transitionEnd: { filter: 'none', transform: 'none' },
                }
          }
          transition={
            isExiting
              ? { duration: reduceMotion ? 0.14 : 0.18, ease: [0.32, 0, 0.67, 0] }
              : reduceMotion
                ? { duration: 0.16 }
                : { type: 'spring', bounce: 0, duration: 0.44, delay: 0.15 }
          }
        >
          <div className="sidebar-header">
            <button
              type="button"
              onClick={() => onGoToStartScreen?.()}
              title="Back to Library" aria-label="Back to Library"
              className="sidebar-header-button app-control"
            >
              <ArrowLeft size={17} />
            </button>
            <LiquidGlassSelect
              ariaLabel={`Switch notebook: ${activeNotebook?.name ?? 'Notebook'}`}
              placeholder="Notebook"
              value={activeNotebookId}
              isOpen={isDropdownOpen}
              onOpenChange={(open) => {
                setIsDropdownOpen(open);
                if (!open) {
                  setMenuNotebookId(null);
                  setRenamingNotebookId(null);
                }
              }}
              onChange={(id) => setActiveNotebook(id)}
              menuClassName="-left-8 -right-8 max-h-[calc(100vh-140px)]"
              options={notebooks.map((nb) => ({
                id: nb.id,
                label: nb.name,
                subtitle: `${nb.sections.length} ${nb.sections.length === 1 ? 'section' : 'sections'}`,
                icon: <Notebook size={14} strokeWidth={2} />,
              }))}
              editingId={renamingNotebookId}
              renderEditingLabel={(opt) => (
                <input
                  type="text"
                  autoFocus
                  value={renameNotebookInput}
                  onChange={(e) => setRenameNotebookInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      const trimmed = renameNotebookInput.trim();
                      if (trimmed) renameNotebook(opt.id, trimmed);
                      setRenamingNotebookId(null);
                    } else if (e.key === 'Escape') {
                      setRenamingNotebookId(null);
                    }
                  }}
                  onBlur={() => {
                    const trimmed = renameNotebookInput.trim();
                    if (trimmed) renameNotebook(opt.id, trimmed);
                    setRenamingNotebookId(null);
                  }}
                  onClick={(e) => e.stopPropagation()}
                  className="w-full rounded bg-white px-1.5 py-0.5 text-xs font-medium text-gray-900 border border-[var(--ui-accent)] focus:outline-none dark:bg-[#1a1a1a] dark:text-gray-100"
                />
              )}
              renderOptionAccessory={(opt) => {
                const nb = notebooks.find((n) => n.id === opt.id);
                if (!nb) return null;
                return (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMenuNotebookId(menuNotebookId === nb.id ? null : nb.id);
                      }}
                      title="Notebook options"
                      className="rounded-lg p-1 text-neutral-400 opacity-0 transition group-hover/opt:opacity-100 focus-visible:opacity-100 hover:bg-black/[0.06] hover:text-neutral-700 dark:hover:bg-white/[0.12] dark:hover:text-neutral-200 cursor-pointer"
                    >
                      <MoreHorizontal size={13} />
                    </button>

                    {menuNotebookId === nb.id && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className={`absolute right-0 z-50 w-36 rounded-xl border border-black/10 bg-white/95 p-1 shadow-xl backdrop-blur-2xl animate-fade-in no-drag dark:border-white/10 dark:bg-[#2A2A2A]/98 ${
                          notebooks.length > 1 && notebooks[notebooks.length - 1]?.id === nb.id
                            ? 'bottom-full mb-1'
                            : 'top-full mt-1'
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setMenuNotebookId(null);
                            setRenamingNotebookId(nb.id);
                            setRenameNotebookInput(nb.name);
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-gray-800 transition hover:bg-black/[0.04] dark:text-gray-200 dark:hover:bg-white/[0.08] cursor-pointer"
                        >
                          <Pencil size={12} className="text-gray-500 dark:text-gray-400" />
                          <span>Rename</span>
                        </button>
                        {notebooks.length > 1 && (
                          <>
                            <div className="my-0.5 border-t border-black/[0.06] dark:border-white/[0.08]" />
                            <button
                              type="button"
                              onClick={() => {
                                setMenuNotebookId(null);
                                setConfirmDelete({
                                  type: 'notebook',
                                  id: nb.id,
                                  name: nb.name,
                                });
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20 cursor-pointer"
                            >
                              <Trash2 size={12} />
                              <span>Delete</span>
                            </button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                );
              }}
              footer={
                <button
                  type="button"
                  onClick={() => {
                    setIsDropdownOpen(false);
                    onNewNotebookClick?.();
                  }}
                  className="flex h-10 w-full items-center gap-2 rounded-xl px-3 text-left text-[13px] font-medium text-neutral-600 transition-colors hover:bg-black/[0.05] dark:text-neutral-300 dark:hover:bg-white/[0.1] cursor-pointer"
                >
                  <Plus size={14} className="shrink-0 text-gray-500 dark:text-gray-400" />
                  <span>New Notebook</span>
                </button>
              }
            />
            <button ref={closeSidebarRef} type="button" onClick={toggleSidebar} title="Close sidebar" aria-label="Close sidebar" className="sidebar-header-button app-control">
              <PanelLeft size={16} />
            </button>
          </div>

          {/* Quick Switcher / Search bar trigger button */}
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent('notebook-open-command-palette'))}
            title={`Search sections and notebooks (${formatShortcut(searchShortcut)})`}
            className="sidebar-search app-control"
          >
            <span className="flex items-center gap-2">
              <Search size={14} />
              <span>Search</span>
            </span>
            <kbd>
              {formatShortcut(searchShortcut)}
            </kbd>
          </button>

          {/* Section list label */}
          <div ref={sectionListRef} className="sidebar-content">
            <div className="sidebar-label sidebar-drop-area" data-section-destination=""
              data-drop-active={dropOnRoot}>
              <span>{groupDrag ? 'Drop here for top level' : sectionDrag && draggedSection?.groupId ? 'Drop here to ungroup' : 'Sections'}</span>
              <div className="flex items-center gap-0.5">
                <button type="button" title="New section folder" aria-label="New section folder"
                  onClick={() => setGroupEditor({ name: '' })} className={iconButton}>
                  <FolderPlus size={15} />
                </button>
                <button type="button" title={`Add Section (${formatShortcut('n')})`} aria-label="Add Section"
                  onClick={handleAddSection} className={iconButton}>
                  <Plus size={17} />
                </button>
              </div>
            </div>

            <div className="sidebar-tree">
              {(groupsByParent.get('') ?? []).map(renderGroup)}
              <div className="space-y-0.5" data-section-destination="">
                {ungrouped.map(renderSection)}
              </div>
            </div>
          </div>
        </motion.div>
        <SidebarResizeHandle />
      </aside>

      {optionsSection && activeNotebookId && (
        <PreferencesDialog title={optionsSection.name} subtitle="Section options" compact onClose={() => setSectionOptions(null)}>
          <label className="section-option-row">
            <Folder size={16} aria-hidden="true" />
            <span>Folder</span>
            <span className="section-option-select">
              <select value={optionsSection.groupId ?? ''}
                onChange={(event) => useNotesStore.getState().setSectionGroup(
                  activeNotebookId, optionsSection.id, event.target.value || undefined
                )}>
                <option value="">Ungrouped</option>
                {sectionGroups.map((group) => (
                  <option key={group.id} value={group.id}>
                    {`${'— '.repeat(groupDepth(group.id))}${group.name}`}
                  </option>
                ))}
              </select>
              <ChevronsUpDown size={13} aria-hidden="true" />
            </span>
          </label>
          <div className="section-option-group">
            <button type="button" className="section-option-row app-control" onClick={() => {
              useNotesStore.getState().openSectionInSplit(activeNotebookId, optionsSection.id, 'right');
              setSectionOptions(null);
            }}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2" y="2.5" width="12" height="11" rx="2" />
                <line x1="8.5" y1="2.5" x2="8.5" y2="13.5" />
              </svg>
              Open to the Right
            </button>
            <button type="button" className="section-option-row app-control" onClick={() => {
              useNotesStore.getState().openSectionInSplit(activeNotebookId, optionsSection.id, 'bottom');
              setSectionOptions(null);
            }}>
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <rect x="2" y="2.5" width="12" height="11" rx="2" />
                <line x1="2" y1="8.5" x2="14" y2="8.5" />
              </svg>
              Open Below
            </button>
          </div>
          <div className="section-option-group">
            <button type="button" className="section-option-row app-control" onClick={() => {
              setSectionOptions(null);
              handleStartRename(optionsSection.id, optionsSection.name);
            }}><Pencil size={16} /> Rename section</button>
            <button type="button" className="section-option-row app-control" onClick={() => {
              setSectionOptions(null);
              void copyInternalLinkToClipboard(optionsSection.id, undefined, optionsSection.name);
            }}><Copy size={16} /> Copy link</button>
            <button type="button" className="section-option-row app-control" onClick={() => {
              setSectionOptions(null);
              setGroupEditor({ name: '', sectionId: optionsSection.id });
            }}><FolderPlus size={16} /> New folder from section</button>
            <button type="button" className="section-option-row app-control"
              onClick={() => toggleSectionFavorite(activeNotebookId, optionsSection.id)}>
              <Star size={16} fill={optionsSection.favorite ? 'currentColor' : 'none'} />
              {optionsSection.favorite ? 'Remove from favorites' : 'Add to favorites'}
            </button>
          </div>
          {notebookSections.length > 1 && (
            <div className="section-option-group">
              <button type="button" className="section-option-row section-option-delete app-control" onClick={() => {
                setSectionOptions(null);
                setConfirmDelete({ type: 'section', id: optionsSection.id, name: optionsSection.name });
              }}><Trash2 size={16} /> Delete section</button>
            </div>
          )}
        </PreferencesDialog>
      )}
      {groupEditor && activeNotebookId && (
        <PreferencesDialog title={groupEditor.id ? 'Edit folder' : editorParentName ? 'New subfolder' : 'New folder'}
          subtitle={groupEditor.id
            ? 'Rename it, add a subfolder, or move its contents up a level.'
            : editorParentName
              ? `Create a folder inside “${editorParentName}”.`
              : 'Organize related sections and folders into a collapsible folder.'}
          icon={<FolderOpen size={17} />}
          compact className="folder-editor-dialog"
          initialFocusRef={folderNameInput} onClose={() => setGroupEditor(null)}>
          <form className="folder-editor-form" onSubmit={(event) => {
            event.preventDefault();
            const trimmed = groupEditor.name.trim();
            if (groupEditor.id && !trimmed) return;
            const store = useNotesStore.getState();
            if (groupEditor.id) {
              store.updateSectionGroup(activeNotebookId, groupEditor.id, { name: trimmed });
            } else {
              const sectionParent = groupEditor.sectionId
                ? notebookSections.find((section) => section.id === groupEditor.sectionId)?.groupId
                : undefined;
              store.createSectionGroup(
                activeNotebookId,
                trimmed || 'Untitled folder',
                groupEditor.sectionId,
                groupEditor.parentId ?? sectionParent
              );
            }
            setGroupEditor(null);
          }}>
            <label className="folder-editor-field">
              <span className="folder-editor-field-head">
                <span className="folder-editor-label">Folder name</span>
                <span className="folder-editor-location">
                  <Folder size={12} aria-hidden="true" />
                  <span className="truncate">
                    {editorParentName ? `Inside ${editorParentName}` : 'Top level'}
                  </span>
                </span>
              </span>
              <input ref={folderNameInput} value={groupEditor.name} placeholder="Untitled folder"
                className="folder-editor-input" spellCheck={false} autoComplete="off"
                aria-label="Folder name"
                onChange={(event) => setGroupEditor({ ...groupEditor, name: event.target.value })} />
            </label>
            <div className="folder-editor-actions">
              {groupEditor.id && (
                <div className="folder-editor-actions-start">
                  <button type="button" className="folder-editor-secondary app-control"
                    onClick={() => {
                      const folderId = groupEditor.id;
                      if (!folderId) return;
                      const trimmed = groupEditor.name.trim();
                      if (trimmed) {
                        useNotesStore.getState().updateSectionGroup(activeNotebookId, folderId, { name: trimmed });
                      }
                      setGroupEditor({ name: '', parentId: folderId });
                    }}>
                    <FolderPlus size={14} aria-hidden="true" />
                    New subfolder
                  </button>
                  <button type="button"
                    className="folder-editor-secondary folder-editor-secondary-danger app-control"
                    onClick={() => {
                      if (groupEditor.id) useNotesStore.getState().removeSectionGroup(activeNotebookId, groupEditor.id);
                      setGroupEditor(null);
                    }}>
                    <Ungroup size={14} aria-hidden="true" />
                    Ungroup
                  </button>
                </div>
              )}
              <div className="folder-editor-actions-end">
                <button type="button" className="folder-editor-cancel app-control" onClick={() => setGroupEditor(null)}>
                  Cancel
                </button>
                <button type="submit" className="folder-editor-save"
                  disabled={Boolean(groupEditor.id) && !groupEditor.name.trim()}>
                  {groupEditor.id ? 'Save' : 'Create folder'}
                </button>
              </div>
            </div>
          </form>
        </PreferencesDialog>
      )}

      {/* Dragged section ghost that follows the pointer */}
      {sectionDrag && draggedSection && (
        <div
          className="fixed z-[9999] pointer-events-none rounded-xl px-3 flex items-center gap-2.5 text-xs font-medium bg-white dark:bg-[#2F2F2F] text-gray-900 dark:text-gray-100 shadow-[0_10px_28px_rgba(0,0,0,0.18)] dark:shadow-[0_10px_28px_rgba(0,0,0,0.5)] border border-black/[0.06] dark:border-white/[0.1] scale-[1.02]"
          style={{
            left: sectionDrag.ghostLeft,
            top: sectionDrag.pointerY - sectionDrag.grabOffsetY,
            width: sectionDrag.ghostWidth,
            height: sectionDrag.ghostHeight,
          }}
        >
          <Layers size={14} className="text-gray-400 dark:text-gray-500 shrink-0" />
          <span className="truncate text-xs font-medium">{draggedSection.name}</span>
        </div>
      )}

      {/* Dragged folder ghost */}
      {groupDrag && (
        <div
          className="fixed z-[9999] pointer-events-none rounded-xl px-3 flex items-center gap-2.5 text-xs font-medium bg-white dark:bg-[#2F2F2F] text-gray-900 dark:text-gray-100 shadow-[0_10px_28px_rgba(0,0,0,0.18)] dark:shadow-[0_10px_28px_rgba(0,0,0,0.5)] border border-black/[0.06] dark:border-white/[0.1] scale-[1.02]"
          style={{
            left: groupDrag.ghostLeft,
            top: groupDrag.pointerY - groupDrag.grabOffsetY,
            width: groupDrag.ghostWidth,
            height: groupDrag.ghostHeight,
          }}
        >
          <FolderOpen size={14} className="shrink-0 text-[var(--ui-accent)]" />
          <span className="truncate text-xs font-medium">{groupDrag.name}</span>
        </div>
      )}

      {/* Confirmation Dialog for Deleting Section or Notebook */}
      <ConfirmDialog
        isOpen={confirmDelete !== null}
        title={confirmDelete?.type === 'section' ? 'Delete section?' : 'Move notebook to Trash?'}
        message={
          confirmDelete?.type === 'section'
            ? <><strong className="font-semibold text-[var(--ui-ink)]">{confirmDelete.name}</strong> and its contents will be permanently deleted.</>
            : <>You can restore <strong className="font-semibold text-[var(--ui-ink)]">{confirmDelete?.name}</strong> from the library’s Trash.</>
        }
        confirmLabel={confirmDelete?.type === 'section' ? 'Delete section' : 'Move to Trash'}
        isDestructive={confirmDelete?.type === 'section'}
        onConfirm={handleConfirmDelete}
        onCancel={() => setConfirmDelete(null)}
      />
    </>
  );
};
