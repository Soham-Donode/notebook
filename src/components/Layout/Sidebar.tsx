import {
  type FC,
  useState,
  useRef,
  useEffect,
} from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  PanelLeft,
  ChevronDown,
  ChevronsUpDown,
  Plus,
  Trash2,
  Notebook,
  Layers,
  FileText,
  Check,
  ArrowLeft,
  MoreHorizontal,
  Pencil,
  Search,
  Folder,
  FolderPlus,
  ChevronRight,
  Star,
  Pin,
} from 'lucide-react';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import { formatShortcut, useSettingsStore } from '../../store/useSettingsStore';
import { Section } from '../../types';
import { ConfirmDialog } from '../Common/ConfirmDialog';
import { PreferencesDialog } from '../Common/PreferencesDialog';
import { SidebarResizeHandle } from './SidebarResizeHandle';
import { groupSections, type SectionDropTarget } from '../../utils/sectionGroups';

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
  const expandedGroups = useNotesStore((state) => state.expandedGroups);

  const setActiveNotebook = useNotesStore((state) => state.setActiveNotebook);
  const deleteNotebook = useNotesStore((state) => state.deleteNotebook);
  const renameNotebook = useNotesStore((state) => state.renameNotebook);
  const addSection = useNotesStore((state) => state.addSection);
  const renameSection = useNotesStore((state) => state.renameSection);
  const moveSection = useNotesStore((state) => state.moveSection);
  const deleteSection = useNotesStore((state) => state.deleteSection);
  const setActiveSection = useNotesStore((state) => state.setActiveSection);
  const toggleSectionFavorite = useNotesStore((state) => state.toggleSectionFavorite);
  const setExpandedGroup = useNotesStore((state) => state.setExpandedGroup);

  const activeNotebook = notebooks.find((nb) => nb.id === activeNotebookId);

  // Notebook switcher dropdown state
  const [isDropdownOpen, setIsDropdownOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  // Rename & context menu inside dropdown
  const [menuNotebookId, setMenuNotebookId] = useState<string | null>(null);
  const [renamingNotebookId, setRenamingNotebookId] = useState<string | null>(null);
  const [renameNotebookInput, setRenameNotebookInput] = useState('');

  // Inline section renaming state
  const [editingSectionId, setEditingSectionId] = useState<string | null>(null);
  const [editingName, setEditingName] = useState('');
  const renameInputRef = useRef<HTMLInputElement>(null);
  const [sectionOptions, setSectionOptions] = useState<string | null>(null);
  const [groupEditor, setGroupEditor] = useState<{ id?: string; sectionId?: string; name: string } | null>(null);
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

  useEffect(() => () => cancelSectionDragRef.current?.(), [activeNotebookId, isSidebarOpen]);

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

  const notebookSections = activeNotebook?.sections ?? [];
  const jumpToNote = (notebookId: string, sectionId: string, elementId: string) => {
    useUiStore.getState().setEditingId(null);
    useNotesStore.getState().navigateToSection(notebookId, sectionId);
    useUiStore.getState().setSelectedId(elementId);
    window.setTimeout(() => useNotesStore.getState().resetViewport(), 0);
  };
  const draggedSection = sectionDrag
    ? notebookSections.find((sec) => sec.id === sectionDrag.sectionId) ?? null
    : null;
  const sectionGroups = activeNotebook?.sectionGroups ?? [];
  const { ungrouped, byGroup } = groupSections(notebookSections, sectionGroups);
  const dropTarget = sectionDrag?.target;
  const dropOnRoot = dropTarget && !dropTarget.rowId && !dropTarget.groupId;
  const optionsSection = notebookSections.find((section) => section.id === sectionOptions);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsDropdownOpen(false);
        setMenuNotebookId(null);
        setRenamingNotebookId(null);
      }
    };
    if (isDropdownOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [isDropdownOpen]);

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
            <div ref={dropdownRef} className="min-w-0 flex-1">
              <button
                type="button"
                aria-expanded={isDropdownOpen}
                aria-label={`Switch notebook: ${activeNotebook?.name ?? 'Notebook'}`}
                onClick={() => setIsDropdownOpen(!isDropdownOpen)}
                className="sidebar-notebook app-control"
              >
                <span className="truncate">{activeNotebook?.name ?? 'Notebook'}</span>
                <ChevronDown size={12} className="shrink-0 text-neutral-500 dark:text-neutral-400" />
              </button>

              {/* Apple-style Popover Menu for Notebook Switching & Management */}
              {isDropdownOpen && (
                <div className="app-material notebook-switcher-menu rounded-lg p-1">
                  <div className="px-2 py-1 text-[10px] font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-wider">
                    Notebooks
                  </div>
                  <div className="my-0.5 space-y-0.5">
                    {notebooks.map((nb) => {
                      const isActive = nb.id === activeNotebookId;
                      return (
                        <div
                          key={nb.id}
                          onClick={() => {
                            if (renamingNotebookId !== nb.id) {
                              setActiveNotebook(nb.id);
                              setIsDropdownOpen(false);
                            }
                          }}
                          className={`w-full h-11 px-2.5 rounded-lg text-left flex items-center justify-between group transition-colors cursor-pointer ${
                            isActive
                              ? 'bg-black/[0.05] dark:bg-white/[0.1] text-black dark:text-white font-semibold'
                              : 'text-gray-700 dark:text-gray-300 hover:bg-black/[0.03] dark:hover:bg-white/[0.05]'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0 flex-1 mr-1.5">
                            <Notebook
                              size={14}
                              strokeWidth={2}
                              className={isActive ? 'text-black dark:text-white shrink-0' : 'text-gray-400 dark:text-gray-500 shrink-0'}
                            />
                            {renamingNotebookId === nb.id ? (
                              <input
                                type="text"
                                autoFocus
                                value={renameNotebookInput}
                                onChange={(e) => setRenameNotebookInput(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') {
                                    const trimmed = renameNotebookInput.trim();
                                    if (trimmed) renameNotebook(nb.id, trimmed);
                                    setRenamingNotebookId(null);
                                  } else if (e.key === 'Escape') {
                                    setRenamingNotebookId(null);
                                  }
                                }}
                                onBlur={() => {
                                  const trimmed = renameNotebookInput.trim();
                                  if (trimmed) renameNotebook(nb.id, trimmed);
                                  setRenamingNotebookId(null);
                                }}
                                onClick={(e) => e.stopPropagation()}
                                className="w-full text-xs font-medium px-1.5 py-0.5 rounded bg-white dark:bg-[#1a1a1a] border border-[var(--ui-accent)] text-gray-900 dark:text-gray-100 focus:outline-none"
                              />
                            ) : (
                              <div className="flex flex-col min-w-0">
                                <span className="text-xs truncate font-medium text-gray-900 dark:text-gray-100 leading-tight">
                                  {nb.name}
                                </span>
                                <span className="text-[10px] text-gray-400 dark:text-gray-500 truncate">
                                  {nb.sections.length} {nb.sections.length === 1 ? 'section' : 'sections'}
                                </span>
                              </div>
                            )}
                          </div>

                          <div className="flex items-center gap-1 shrink-0 relative">
                            {/* 3 horizontal dots menu - always visible */}
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setMenuNotebookId(menuNotebookId === nb.id ? null : nb.id);
                              }}
                              title="Notebook options"
                              className="p-1 rounded-md text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition cursor-pointer"
                            >
                              <MoreHorizontal size={13} />
                            </button>

                            {menuNotebookId === nb.id && (
                              <div
                                onClick={(e) => e.stopPropagation()}
                                className="absolute right-0 top-full mt-1 w-36 rounded-xl bg-white/95 dark:bg-[#2A2A2A]/98 backdrop-blur-2xl shadow-xl border border-black/10 dark:border-white/10 p-1 z-50 animate-fade-in no-drag"
                              >
                                <button
                                  type="button"
                                  onClick={() => {
                                    setMenuNotebookId(null);
                                    setRenamingNotebookId(nb.id);
                                    setRenameNotebookInput(nb.name);
                                  }}
                                  className="w-full px-2 py-1.5 rounded-lg text-left text-xs text-gray-800 dark:text-gray-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition flex items-center gap-2 cursor-pointer font-medium"
                                >
                                  <Pencil size={12} className="text-gray-500 dark:text-gray-400" />
                                  <span>Rename</span>
                                </button>
                                {notebooks.length > 1 && (
                                  <>
                                    <div className="border-t border-black/[0.06] dark:border-white/[0.08] my-0.5" />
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
                                      className="w-full px-2 py-1.5 rounded-lg text-left text-xs text-red-600 dark:text-red-400 hover:bg-red-500/10 dark:hover:bg-red-500/20 transition flex items-center gap-2 cursor-pointer font-medium"
                                    >
                                      <Trash2 size={12} />
                                      <span>Delete</span>
                                    </button>
                                  </>
                                )}
                              </div>
                            )}

                            {/* Active checkmark */}
                            {isActive && (
                              <Check size={13} strokeWidth={2.5} className="text-black dark:text-white shrink-0" />
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  <div className="border-t border-black/[0.06] dark:border-white/[0.08] pt-1 mt-1 space-y-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setIsDropdownOpen(false);
                        onNewNotebookClick?.();
                      }}
                      className="w-full h-11 px-2.5 rounded-lg text-left text-xs text-gray-700 dark:text-gray-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06] flex items-center gap-2 cursor-pointer font-medium transition-colors"
                    >
                      <Plus size={14} className="text-gray-500 dark:text-gray-400 shrink-0" />
                      <span>New Notebook</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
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
              data-drop-active={Boolean(dropOnRoot)}>
              <span>{sectionDrag && draggedSection?.groupId ? 'Drop here to ungroup' : 'Sections'}</span>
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

            <div className="space-y-0.5">
              {sectionGroups.map((group) => {
                const members = byGroup.get(group.id) ?? [];
                const containsActive = members.some((section) => section.id === activeSectionId);
                return (
                  <section key={group.id} aria-label={group.name} className="sidebar-section-group"
                    data-section-destination={group.id} data-group-current={containsActive}>
                    <div className="sidebar-group-header sidebar-drop-area group"
                      data-drop-active={dropTarget?.groupId === group.id && !dropTarget.rowId}>
                      <button type="button" aria-expanded={!group.collapsed}
                        aria-description={group.collapsed && containsActive ? 'Contains the active section' : undefined}
                        className="sidebar-group-name"
                        onClick={() => activeNotebookId && useNotesStore.getState().updateSectionGroup(
                          activeNotebookId, group.id, { collapsed: !group.collapsed }
                        )}
                        onContextMenu={(event) => { event.preventDefault(); setGroupEditor(group); }}>
                        <span className="truncate">{group.name}</span>
                        <ChevronRight size={12} aria-hidden="true"
                          className={group.collapsed ? 'shrink-0' : 'shrink-0 rotate-90'} />
                      </button>
                      <button type="button" aria-label={`Edit folder ${group.name}`} title="Edit section folder"
                        onClick={() => setGroupEditor(group)}
                        className={`${iconButton} sidebar-group-options`}>
                        <MoreHorizontal size={13} />
                      </button>
                    </div>
                    {!group.collapsed && <div className="space-y-0.5 ps-1.5">
                      {members.length ? members.map(renderSection) :
                        <p className="sidebar-group-empty">Drop sections here</p>}
                    </div>}
                  </section>
                );
              })}
              <div className="space-y-0.5" data-section-destination="">
                {ungrouped.map(renderSection)}
              </div>
            </div>
            {(() => {
              const favoritesOpen = expandedGroups.favorites ?? true;
              const pinned = notebooks.flatMap((notebook) => notebook.sections.flatMap((section) =>
                section.elements.filter((element) => element.type === 'text' && element.pinned)
                  .map((element) => ({ notebook, section, element }))
              ));
              const favoriteSections = notebooks.flatMap((notebook) => notebook.sections
                .filter((section) => section.favorite).map((section) => ({ notebook, section })));
              const favoriteNotes = notebooks.flatMap((notebook) => notebook.sections.flatMap((section) =>
                section.elements.filter((element) => element.type === 'text' && element.favorite)
                  .map((element) => ({ notebook, section, element }))
              ));
              return (
                  <section className="mt-4 border-t border-[var(--ui-line)] pt-2">
                    <button type="button" aria-expanded={favoritesOpen}
                      onClick={() => setExpandedGroup('favorites', !favoritesOpen)}
                      className="sidebar-disclosure app-control w-full">
                      <ChevronRight size={11} className={favoritesOpen ? 'rotate-90' : ''} />
                      <Star size={12} /> Favorites
                    </button>
                    {favoritesOpen && <div className="space-y-0.5">
                      {notebooks.filter((notebook) => notebook.favorite).map((notebook) => (
                        <button key={`nb-${notebook.id}`} type="button" onClick={() => setActiveNotebook(notebook.id)}
                          className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-gray-600 hover:bg-black/[0.04] dark:text-gray-300 dark:hover:bg-white/[0.06]">
                          <Notebook size={12} /><span className="truncate">{notebook.name}</span>
                        </button>
                      ))}
                      {favoriteSections.map(({ notebook, section }) => (
                        <button key={`sec-${section.id}`} type="button" onClick={() => {
                          useNotesStore.getState().navigateToSection(notebook.id, section.id);
                        }} className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-gray-600 hover:bg-black/[0.04] dark:text-gray-300 dark:hover:bg-white/[0.06]">
                          <Layers size={12} /><span className="truncate">{section.name}</span>
                        </button>
                      ))}
                      {favoriteNotes.map(({ notebook, section, element }) => (
                        <button key={`note-${element.id}`} type="button" onClick={() => jumpToNote(notebook.id, section.id, element.id)}
                          className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-gray-600 hover:bg-black/[0.04] dark:text-gray-300 dark:hover:bg-white/[0.06]">
                          <Star size={12} /><span className="truncate">{notebook.name} · {section.name}</span>
                        </button>
                      ))}
                      {pinned.length > 0 && <div className="pt-1">
                        <div className="px-2 py-1 text-[10px] font-medium text-gray-400">Pinned notes</div>
                        {pinned.map(({ notebook, section, element }) => (
                          <button key={`pin-${element.id}`} type="button" onClick={() => jumpToNote(notebook.id, section.id, element.id)}
                            className="flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-xs text-gray-600 hover:bg-black/[0.04] dark:text-gray-300 dark:hover:bg-white/[0.06]">
                            <Pin size={12} /><span className="truncate">{notebook.name} · {section.name}</span>
                          </button>
                        ))}
                      </div>}
                    </div>}
                  </section>
              );
            })()}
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
                {sectionGroups.map((group) => <option key={group.id} value={group.id}>{group.name}</option>)}
              </select>
              <ChevronsUpDown size={13} aria-hidden="true" />
            </span>
          </label>
          <div className="section-option-group">
            <button type="button" className="section-option-row app-control" onClick={() => {
              setSectionOptions(null);
              handleStartRename(optionsSection.id, optionsSection.name);
            }}><Pencil size={16} /> Rename section</button>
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
        <PreferencesDialog title={groupEditor.id ? 'Edit folder' : 'New folder'}
          subtitle={groupEditor.id ? 'Rename it or ungroup its sections.' : 'Organize related sections in one place.'}
          compact className="folder-editor-dialog"
          initialFocusRef={folderNameInput} onClose={() => setGroupEditor(null)}>
          <form className="folder-editor-form" onSubmit={(event) => {
            event.preventDefault();
            const trimmed = groupEditor.name.trim();
            if (groupEditor.id && !trimmed) return;
            const store = useNotesStore.getState();
            if (groupEditor.id) store.updateSectionGroup(activeNotebookId, groupEditor.id, { name: trimmed });
            else store.createSectionGroup(activeNotebookId, trimmed || 'Untitled folder', groupEditor.sectionId);
            setGroupEditor(null);
          }}>
            <label className="block">
              <span className="folder-editor-label">Folder name</span>
              <input ref={folderNameInput} value={groupEditor.name} placeholder="Untitled folder"
                className="folder-editor-input"
                onChange={(event) => setGroupEditor({ ...groupEditor, name: event.target.value })} />
            </label>
            <div className="folder-editor-actions">
              {groupEditor.id && <button type="button"
                className="folder-editor-ungroup app-control"
                onClick={() => {
                  if (groupEditor.id) useNotesStore.getState().removeSectionGroup(activeNotebookId, groupEditor.id);
                  setGroupEditor(null);
                }}>Ungroup</button>}
              <button type="button" className="folder-editor-cancel app-control" onClick={() => setGroupEditor(null)}>
                Cancel
              </button>
              <button type="submit" className="folder-editor-save"
                disabled={Boolean(groupEditor.id) && !groupEditor.name.trim()}>
                {groupEditor.id ? 'Save changes' : 'Create folder'}
              </button>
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
