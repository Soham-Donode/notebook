import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  ArrowLeft, BookOpen, Check, Download, Folder, FolderInput, FolderPlus, Import, Loader2, MoreHorizontal, Pencil,
  Plus, RotateCcw, Search, Settings, Star, Trash2,
} from '../Common/Icons';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import { SyncIndicator } from '../Sync/SyncSettings';
import { formatShortcut } from '../../store/useSettingsStore';
import { ConfirmDialog } from '../Common/ConfirmDialog';
import { PreferencesDialog } from '../Common/PreferencesDialog';
import { HoverBorderGradient } from '../ui/hover-border-gradient';
import { FolderIcon, FOLDER_COLOR_PALETTE, FOLDER_COLORS } from './FolderIcon';
import { isTauriEnvironment } from '../../services/storageService';
import type { FolderColor, Notebook } from '../../types';

const surface = 'border border-[var(--ui-line)] bg-[var(--ui-surface)] text-neutral-900 dark:text-neutral-100';
const secondary = `${surface} inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-xs font-medium transition hover:bg-[var(--ui-fill)] disabled:opacity-50`;
const subdued = 'text-[var(--ui-muted)]';
const menuItem = 'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs font-medium hover:bg-[var(--ui-fill)] disabled:opacity-40';

function showToast(detail: string) {
  window.dispatchEvent(new CustomEvent('notebook-toast', { detail }));
}

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const folderDayFormat = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
const folderTimeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false });

function formatFolderTimestamp(timestamp?: number): string {
  const value = timestamp || Date.now();
  const date = new Date(value);
  const now = new Date();
  const isToday =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate();
  const time = folderTimeFormat.format(date);
  return isToday ? `Today at ${time}` : `${folderDayFormat.format(date)} at ${time}`;
}
const libraryFilters = [
  { id: 'all', label: 'Notebooks', icon: BookOpen },
  { id: 'folders', label: 'Folders', icon: Folder },
  { id: 'favorites', label: 'Favorites', icon: Star },
  { id: 'trash', label: 'Trash', icon: Trash2 },
] as const;
type LibraryFilter = typeof libraryFilters[number]['id'];

export function StartScreen({ onSettingsClick, onNewNotebookClick }: {
  onSettingsClick: () => void;
  onNewNotebookClick: (folderId?: string | null) => void;
}) {
  const syncDescriptionId = useId();
  const [confirmDelete, setConfirmDelete] = useState<{ notebook: Notebook; permanently: boolean } | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [renamingNotebook, setRenamingNotebook] = useState<Notebook | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const [movingNotebook, setMovingNotebook] = useState<Notebook | null>(null);
  const [addingToFolderId, setAddingToFolderId] = useState<string | null>(null);
  const [selectedAddIds, setSelectedAddIds] = useState<string[]>([]);
  const [folderEditor, setFolderEditor] = useState<{
    id?: string;
    name: string;
    color: FolderColor;
    assignNotebookId?: string;
  } | null>(null);
  const [openedFolderId, setOpenedFolderId] = useState<string | null>(null);
  const [notebookDrag, setNotebookDrag] = useState<{
    notebookId: string;
    notebookName: string;
    hasFolder: boolean;
    pointerX: number;
    pointerY: number;
  } | null>(null);
  const [dropTargetFolderId, setDropTargetFolderId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const importFileRef = useRef<HTMLInputElement>(null);
  const folderNameInput = useRef<HTMLInputElement>(null);
  const renameInputRef = useRef<HTMLInputElement>(null);
  const suppressClickRef = useRef(false);

  const notebooks = useNotesStore((state) => state.notebooks);
  const trashedNotebooks = useNotesStore((state) => state.trashedNotebooks);
  const folders = useNotesStore((state) => state.folders);
  const activeNotebookId = useNotesStore((state) => state.activeNotebookId);
  const reduceMotion = useReducedMotion();
  const {
    deleteNotebook, permanentlyDeleteNotebook, restoreNotebook, renameNotebook,
    toggleFavorite, setActiveNotebook, addNotebook,
    setNotebookFolder, createFolder, updateFolder, deleteFolder,
  } = useNotesStore.getState();

  const sortedFolders = useMemo(
    () => [...folders].sort((a, b) => a.order - b.order),
    [folders]
  );
  const folderById = useMemo(
    () => new Map(sortedFolders.map((folder) => [folder.id, folder])),
    [sortedFolders]
  );
  const openedFolder = openedFolderId ? folderById.get(openedFolderId) ?? null : null;

  useEffect(() => {
    if (openedFolderId && !folderById.has(openedFolderId)) {
      setOpenedFolderId(null);
    }
  }, [openedFolderId, folderById]);

  useEffect(() => {
    if (!openMenuId) return;
    const close = () => setOpenMenuId(null);
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') close();
    };
    window.addEventListener('click', close);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('click', close);
      window.removeEventListener('keydown', onKey);
    };
  }, [openMenuId]);

  const filtered = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const source = filter === 'trash' ? trashedNotebooks : notebooks;
    return source.filter((notebook) => {
      if (filter === 'favorites' && !notebook.favorite) return false;
      if (filter === 'folders') {
        if (!openedFolderId || notebook.folderId !== openedFolderId) return false;
      }
      return notebook.name.toLowerCase().includes(query);
    }).sort((a, b) => filter === 'trash'
      ? (b.trashedAt ?? 0) - (a.trashedAt ?? 0)
      : b.updatedAt - a.updatedAt);
  }, [filter, openedFolderId, notebooks, trashedNotebooks, searchQuery]);

  const folderCards = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    const counts = new Map<string, number>();
    const latestUpdated = new Map<string, number>();
    for (const notebook of notebooks) {
      if (!notebook.folderId || !folderById.has(notebook.folderId)) continue;
      counts.set(notebook.folderId, (counts.get(notebook.folderId) ?? 0) + 1);
      const prev = latestUpdated.get(notebook.folderId) ?? 0;
      const ts = notebook.updatedAt || notebook.createdAt || 0;
      if (ts > prev) latestUpdated.set(notebook.folderId, ts);
    }
    return sortedFolders
      .filter((folder) => !query || folder.name.toLowerCase().includes(query))
      .map((folder) => ({
        folder,
        count: counts.get(folder.id) ?? 0,
        updatedAt: Math.max(folder.updatedAt ?? 0, latestUpdated.get(folder.id) ?? 0) || undefined,
      }));
  }, [sortedFolders, notebooks, folderById, searchQuery]);

  const dragCleanupRef = useRef<(() => void) | null>(null);
  useEffect(() => () => {
    dragCleanupRef.current?.();
    dragCleanupRef.current = null;
  }, []);

  const startNotebookDrag = (event: React.PointerEvent<HTMLButtonElement>, notebook: Notebook) => {
    if (event.button !== 0) return;
    dragCleanupRef.current?.();
    suppressClickRef.current = false;
    const startX = event.clientX;
    const startY = event.clientY;
    const hasFolder = Boolean(notebook.folderId && folderById.has(notebook.folderId));
    let active = false;
    let currentTarget: string | null = null;

    const cleanup = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      window.removeEventListener('blur', onCancel);
      if (dragCleanupRef.current === cleanup) dragCleanupRef.current = null;
    };

    const onMove = (moveEvent: PointerEvent) => {
      if (!active) {
        if (Math.hypot(moveEvent.clientX - startX, moveEvent.clientY - startY) < 8) return;
        active = true;
        suppressClickRef.current = true;
        setOpenMenuId(null);
      }
      setNotebookDrag({
        notebookId: notebook.id,
        notebookName: notebook.name,
        hasFolder,
        pointerX: moveEvent.clientX,
        pointerY: moveEvent.clientY,
      });
      const hit = document.elementFromPoint(moveEvent.clientX, moveEvent.clientY)
        ?.closest<HTMLElement>('[data-folder-drop-id]');
      const rawId = hit?.getAttribute('data-folder-drop-id') ?? null;
      const nextTarget = rawId === '' && !hasFolder ? null : rawId;
      currentTarget = nextTarget;
      setDropTargetFolderId(nextTarget);
    };

    const onUp = () => {
      cleanup();
      if (active && currentTarget !== null) {
        const nextFolderId = currentTarget || null;
        if ((notebook.folderId ?? null) !== nextFolderId) {
          setNotebookFolder(notebook.id, nextFolderId);
          if (nextFolderId) {
            const targetName = folderById.get(nextFolderId)?.name ?? 'folder';
            showToast(`Moved “${notebook.name}” to “${targetName}”`);
          } else {
            showToast(`Removed “${notebook.name}” from folder`);
          }
        }
      }
      setNotebookDrag(null);
      setDropTargetFolderId(null);
    };

    const onCancel = () => {
      cleanup();
      setNotebookDrag(null);
      setDropTargetFolderId(null);
    };

    dragCleanupRef.current = cleanup;
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
    window.addEventListener('blur', onCancel);
  };

  async function handleExport(notebook: Notebook) {
    if (exportingId) return;
    setOpenMenuId(null);
    setExportingId(notebook.id);
    try {
      const { exportNotebookArchive } = await import('../../utils/notebookArchive');
      const result = await exportNotebookArchive(notebook);
      if (result.saved) {
        const missing = result.missingImages > 0 ? ` · ${result.missingImages} missing images` : '';
        showToast(`Exported “${notebook.name}”${missing}`);
      }
    } catch (error) {
      showToast(`Export failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      setExportingId(null);
    }
  }

  async function runImport(file?: File) {
    if (useUiStore.getState().isImporting) return;
    useUiStore.getState().setIsImporting(true);
    setIsImporting(true);
    try {
      const { importNotebookArchive } = await import('../../utils/notebookArchive');
      const result = await importNotebookArchive(file);
      if (result) {
        addNotebook(result.notebook);
        const missing = result.missingImages > 0 ? ` · ${result.missingImages} missing images` : '';
        showToast(`Imported “${result.notebook.name}”${missing}`);
      }
    } catch (error) {
      showToast(`Import failed: ${error instanceof Error ? error.message : String(error)}`);
    } finally {
      useUiStore.getState().setIsImporting(false);
      setIsImporting(false);
    }
  }

  async function handleRestore(id: string) {
    setRestoringId(id);
    try {
      if (await restoreNotebook(id)) showToast('Notebook restored');
    } finally {
      setRestoringId(null);
    }
  }

  const activeFilter = libraryFilters.find(({ id }) => id === filter) ?? libraryFilters[0];
  const noResults = searchQuery.trim().length > 0;

  const renderNotebookRow = (notebook: Notebook, showFolderTag: boolean) => {
    const menuOpen = openMenuId === notebook.id;
    const isOpening = activeNotebookId === notebook.id;
    return (
      <li
        key={notebook.id}
        className={`group relative min-w-0 py-0.5 transition-transform duration-150 ${
          isOpening ? 'z-10 scale-[1.012]' : ''
        } ${menuOpen ? 'z-10' : ''}`}
      >
        <button type="button"
          onPointerDown={(event) => startNotebookDrag(event, notebook)}
          onClick={() => {
            if (suppressClickRef.current) {
              suppressClickRef.current = false;
              return;
            }
            setActiveNotebook(notebook.id);
          }}
          title={notebook.name}
          className={`app-control flex min-h-20 w-full items-center gap-3.5 rounded-lg p-3 pr-22 text-left transition-[background-color,transform] duration-100 ease-out active:scale-[0.988] sm:pr-49 ${
            isOpening ? 'bg-[var(--ui-selection)]' : 'hover:bg-[var(--ui-fill)]'
          }`}>
          <div className="notebook-cover">
            <BookOpen size={21} aria-hidden="true" />
          </div>
          <div className="min-w-0 flex-1">
            <h3 className="truncate text-[17px] font-semibold">{notebook.name}</h3>
            <p className={`mt-1 flex items-center gap-1.5 truncate text-[13px] ${subdued}`}>
              <span>{notebook.sections.length} {notebook.sections.length === 1 ? 'section' : 'sections'}</span>
              {showFolderTag && notebook.folderId && folderById.has(notebook.folderId) && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="inline-flex min-w-0 items-center gap-1 truncate">
                    <Folder size={12} className="shrink-0" aria-hidden="true" />
                    <span className="truncate">{folderById.get(notebook.folderId)?.name}</span>
                  </span>
                </>
              )}
            </p>
            <p className={`mt-0.5 truncate text-[11px] sm:hidden ${subdued}`}>{dateFormat.format(notebook.updatedAt || notebook.createdAt || 0)}</p>
          </div>
        </button>
        <div className="absolute right-2 top-1/2 flex -translate-y-1/2 items-center gap-0.5">
          <span className={`pointer-events-none mr-3 hidden whitespace-nowrap text-[13px] sm:block ${subdued}`}>
            {dateFormat.format(notebook.updatedAt || notebook.createdAt || 0)}
          </span>
          <button type="button" aria-pressed={Boolean(notebook.favorite)}
            aria-label={`Favorite ${notebook.name}`}
            title={notebook.favorite ? 'Remove from favorites' : 'Add to favorites'}
            onClick={() => toggleFavorite(notebook.id)}
            className={`rounded-md p-2 hover:bg-[var(--ui-fill)] ${notebook.favorite ? 'text-[var(--ui-ink)]' : subdued}`}>
            <Star size={17} fill={notebook.favorite ? 'currentColor' : 'none'} />
          </button>
          <button type="button" aria-expanded={menuOpen} aria-label={`Options for ${notebook.name}`}
            onClick={(event) => { event.stopPropagation(); setOpenMenuId(menuOpen ? null : notebook.id); }}
            className={`rounded-md p-2 hover:bg-[var(--ui-fill)] ${subdued}`}>
            <MoreHorizontal size={17} />
          </button>
          {menuOpen && (
             <div className="app-material absolute right-0 top-full mt-1 w-44 origin-top-right rounded-lg p-1">
              <button type="button" className={menuItem} onClick={() => {
                setOpenMenuId(null);
                setRenamingNotebook(notebook);
                setRenameInput(notebook.name);
              }}>
                <Pencil size={13} /> Rename
              </button>
              <button type="button" className={menuItem} onClick={() => {
                setOpenMenuId(null);
                setMovingNotebook(notebook);
              }}>
                <FolderInput size={13} /> Move to folder…
              </button>
              <button type="button" className={menuItem} disabled={exportingId !== null}
                onClick={() => void handleExport(notebook)}>
                <Download size={13} /> Export archive
              </button>
              <button type="button" className={`${menuItem} text-red-700 dark:text-red-400`}
                onClick={() => {
                  setOpenMenuId(null);
                  setConfirmDelete({ notebook, permanently: false });
                }}>
                <Trash2 size={13} /> Move to Trash
              </button>
            </div>
          )}
        </div>
      </li>
    );
  };

  return (
    <motion.div
      className={`library-shell ${isTauriEnvironment() ? 'native-window' : ''}`}
      style={{ position: 'absolute', inset: 0 }}
      initial={{ opacity: 0 }}
      animate={{
        opacity: 1,
        zIndex: 20,
        transition: { duration: reduceMotion ? 0.16 : 0.26, delay: reduceMotion ? 0 : 0.08, ease: [0.22, 1, 0.36, 1] },
      }}
      exit={{
        opacity: 0,
        zIndex: 10,
        pointerEvents: 'none',
        transition: { duration: reduceMotion ? 0.16 : 0.24, delay: reduceMotion ? 0 : 0.04, ease: [0.32, 0, 0.67, 0] },
      }}
    >
      <div className="native-drag-strip drag-region library-drag-strip" data-tauri-drag-region />
      <motion.aside
        className="library-rail"
        aria-label="Notebook library"
        initial={reduceMotion ? false : { opacity: 0, x: -20, scale: 0.98, filter: 'blur(5px)' }}
        animate={{
          opacity: 1,
          x: 0,
          scale: 1,
          filter: 'blur(0px)',
          transitionEnd: { filter: 'none', transform: 'none' },
          transition: reduceMotion
            ? { duration: 0.16 }
            : { type: 'spring', bounce: 0, duration: 0.44, delay: 0.09 },
        }}
        exit={
          reduceMotion
            ? { opacity: 0, transition: { duration: 0.16 } }
            : {
                opacity: 0,
                x: -24,
                scale: 0.97,
                filter: 'blur(6px)',
                transition: { duration: 0.22, ease: [0.32, 0, 0.67, 0] },
              }
        }
      >
        <div className="library-commands">
          <label className="library-search">
            <Search size={16} aria-hidden="true" />
            <input type="search" aria-label="Filter notebooks" value={searchQuery} placeholder="Search notebooks…"
              onChange={(event) => setSearchQuery(event.target.value)} />
          </label>
          <HoverBorderGradient
            as="button"
            type="button"
            containerClassName="w-full rounded-[var(--library-control-radius)] border-black/15 dark:border-white/15"
            className="flex min-h-[36px] w-full items-center justify-center gap-2 bg-white px-3 py-2 text-[13px] font-semibold text-black dark:bg-black dark:text-white"
            aria-label="New notebook"
            title={`New notebook (${formatShortcut('n')})`}
            onClick={() => onNewNotebookClick()}
          >
            <Plus size={16} strokeWidth={1.7} />
            <span>New notebook</span>
          </HoverBorderGradient>
          <button type="button" className="app-control library-row library-import" disabled={isImporting}
            aria-label="Import a .notebook file" title="Import a .notebook file"
            onClick={() => isTauriEnvironment() ? void runImport() : importFileRef.current?.click()}>
            {isImporting ? <Loader2 size={16} className="animate-spin" /> : <Import size={16} />}
            <span>Import notebook</span>
          </button>
        </div>
        <nav aria-label="Library filters" className="library-filters">
          {libraryFilters.map(({ id, label, icon: Icon }) => (
            <button key={id} type="button" aria-pressed={filter === id}
              onClick={() => {
                setFilter(id);
                if (id !== 'folders' || openedFolderId) setOpenedFolderId(null);
              }}
              className="app-control library-row library-filter">
              <Icon size={16} aria-hidden="true" /><span>{label}</span>
              {id === 'folders' && sortedFolders.length > 0 && <span className="library-trash-count">{sortedFolders.length}</span>}
              {id === 'trash' && trashedNotebooks.length > 0 && <span className="library-trash-count">{trashedNotebooks.length}</span>}
            </button>
          ))}
        </nav>
        <footer className="library-rail-footer">
          <button type="button" className="app-control library-row library-settings" onClick={onSettingsClick} aria-label="App Settings"
            aria-describedby={syncDescriptionId}
            title={`App Settings (${formatShortcut(',')})`}>
            <Settings size={16} aria-hidden="true" /><span>Settings</span><SyncIndicator descriptionId={syncDescriptionId} />
          </button>
        </footer>
      </motion.aside>

      <motion.main
        className="library-layout"
        initial={reduceMotion ? false : { opacity: 0, scale: 0.975, y: 10, filter: 'blur(6px)' }}
        animate={{
          opacity: 1,
          scale: 1,
          y: 0,
          filter: 'blur(0px)',
          transitionEnd: { filter: 'none', transform: 'none' },
          transition: reduceMotion
            ? { duration: 0.16 }
            : { type: 'spring', bounce: 0, duration: 0.46, delay: 0.07 },
        }}
        exit={
          reduceMotion
            ? { opacity: 0, transition: { duration: 0.16 } }
            : {
                opacity: 0,
                scale: 0.96,
                y: 12,
                filter: 'blur(6px)',
                transition: { duration: 0.24, ease: [0.32, 0, 0.67, 0] },
              }
        }
      >
        <section aria-label={filter === 'trash' ? 'Notebook Trash' : openedFolder ? openedFolder.name : activeFilter.label}
          className="library-content">
          {filter === 'folders' && openedFolder ? (
            <>
              <button type="button"
                className="mb-3 inline-flex items-center gap-1.5 rounded-md px-1.5 py-1 text-xs font-medium text-[var(--ui-muted)] hover:bg-[var(--ui-fill)] hover:text-[var(--ui-ink)]"
                onClick={() => setOpenedFolderId(null)}>
                <ArrowLeft size={14} aria-hidden="true" /> Folders
              </button>
              <div className="library-heading flex flex-wrap items-center justify-between gap-3">
                <div className="flex min-w-0 items-center gap-3">
                  <FolderIcon color={openedFolder.color} className="h-[26px] w-[34px] shrink-0" />
                  <div className="min-w-0">
                    <h1 className="library-title truncate">{openedFolder.name}</h1>
                    <p className={`mt-1 text-xs tabular-nums ${subdued}`}>
                      {filtered.length} {filtered.length === 1 ? 'notebook' : 'notebooks'}
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button type="button" className={secondary}
                    onClick={() => setFolderEditor({ id: openedFolder.id, name: openedFolder.name, color: openedFolder.color ?? 'blue' })}>
                    <Pencil size={13} aria-hidden="true" /> Edit folder
                  </button>
                  <button type="button" className={secondary} onClick={() => {
                    setSelectedAddIds([]);
                    setAddingToFolderId(openedFolder.id);
                  }}>
                    <Plus size={14} aria-hidden="true" /> Add notebook
                  </button>
                </div>
              </div>
              {filtered.length === 0 ? (
                <div className="library-empty">
                  <div className="library-empty-icon">
                    <FolderIcon color={openedFolder.color} className="h-[24px] w-[30px]" />
                  </div>
                  <h3 className="text-base font-semibold tracking-tight">{noResults ? 'No matching notebooks' : 'No notebooks in this folder'}</h3>
                  <p className={`mt-1 max-w-xs text-xs leading-relaxed ${subdued}`}>
                    {noResults ? 'Try a different name or clear the filter.' : 'Add existing notebooks to organize them into this folder.'}
                  </p>
                  {noResults ? (
                    <button type="button" className={`${secondary} mt-4`} onClick={() => setSearchQuery('')}>Clear filter</button>
                  ) : (
                    <button type="button" className="library-empty-action app-control" onClick={() => {
                      setSelectedAddIds([]);
                      setAddingToFolderId(openedFolder.id);
                    }}>
                      <Plus size={15} /> Add notebook
                    </button>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-[var(--ui-line)]">
                  {filtered.map((notebook) => renderNotebookRow(notebook, false))}
                </ul>
              )}
            </>
          ) : (
            <>
          <div className="library-heading flex flex-wrap items-end justify-between gap-3">
            <div>
              <h1 className="library-title">{activeFilter.label}</h1>
              <p className={`mt-1 text-xs tabular-nums ${subdued}`}>
                {filter === 'folders'
                  ? `${folderCards.length} ${folderCards.length === 1 ? 'folder' : 'folders'}`
                  : `${filtered.length} ${filtered.length === 1 ? 'notebook' : 'notebooks'}`}
              </p>
            </div>
            {filter === 'folders' && (
              <button
                type="button"
                className="app-action inline-flex h-9 shrink-0 items-center justify-center gap-2 rounded-lg px-3.5 text-xs font-semibold cursor-pointer"
                onClick={() => setFolderEditor({ name: '', color: FOLDER_COLORS[sortedFolders.length % FOLDER_COLORS.length] })}
              >
                <FolderPlus size={15} aria-hidden="true" /> New folder
              </button>
            )}
          </div>
          {filter === 'folders' ? (
            folderCards.length === 0 ? (
              <div className="library-empty">
                <div className="library-empty-icon">
                  <Folder size={30} strokeWidth={1.45} />
                </div>
                <h3 className="text-base font-semibold tracking-tight">{noResults ? 'No matching folders' : 'No folders yet'}</h3>
                <p className={`mt-1 max-w-xs text-xs leading-relaxed ${subdued}`}>
                  {noResults ? 'Try a different name or clear the filter.' : 'Create a folder to group related notebooks together.'}
                </p>
                {noResults ? (
                  <button type="button" className={`${secondary} mt-4 cursor-pointer`} onClick={() => setSearchQuery('')}>Clear filter</button>
                ) : (
                  <button
                    type="button"
                    className="app-action mt-4 inline-flex h-9 items-center justify-center gap-2 rounded-lg px-4 text-xs font-semibold cursor-pointer"
                    onClick={() => setFolderEditor({ name: '', color: FOLDER_COLORS[sortedFolders.length % FOLDER_COLORS.length] })}
                  >
                    <FolderPlus size={15} /> New folder
                  </button>
                )}
              </div>
            ) : (
              <div className="library-folder-grid">
                {folderCards.map(({ folder, count, updatedAt }) => (
                  <div
                    key={folder.id}
                    className="library-folder-tile group"
                    data-folder-drop-id={folder.id}
                    data-drop-active={dropTargetFolderId === folder.id ? 'true' : undefined}
                    onContextMenu={(event) => {
                      event.preventDefault();
                      setFolderEditor({ id: folder.id, name: folder.name, color: folder.color ?? 'blue' });
                    }}
                  >
                    <button
                      type="button"
                      className="library-folder-tile-menu"
                      aria-label={`Edit folder ${folder.name}`}
                      title="Edit folder"
                      onClick={(event) => {
                        event.stopPropagation();
                        setFolderEditor({ id: folder.id, name: folder.name, color: folder.color ?? 'blue' });
                      }}
                    >
                      <MoreHorizontal size={14} aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      className="library-folder-tile-trigger"
                      title={`${folder.name} · ${count} ${count === 1 ? 'notebook' : 'notebooks'}`}
                      onClick={() => setOpenedFolderId(folder.id)}
                    >
                      <div className="library-folder-tile-art">
                        <FolderIcon color={folder.color} />
                      </div>
                      <span className="library-folder-tile-name">{folder.name}</span>
                      <span className="library-folder-tile-meta">
                        {formatFolderTimestamp(updatedAt)}
                      </span>
                    </button>
                  </div>
                ))}
                {!searchQuery.trim() && (
                  <div className="library-folder-tile group">
                    <button
                      type="button"
                      className="library-folder-tile-trigger"
                      onClick={() =>
                        setFolderEditor({
                          name: '',
                          color: FOLDER_COLORS[sortedFolders.length % FOLDER_COLORS.length],
                        })
                      }
                    >
                      <div className="flex h-[95px] w-[122px] items-center justify-center rounded-xl border border-dashed border-[var(--ui-line)] bg-[var(--ui-fill)] text-[var(--ui-muted)] transition group-hover:border-neutral-400 dark:group-hover:border-neutral-500 group-hover:text-[var(--ui-ink)]">
                        <FolderPlus size={26} strokeWidth={1.6} aria-hidden="true" />
                      </div>
                      <span className="library-folder-tile-name">New folder</span>
                      <span className="library-folder-tile-meta">Organize notebooks</span>
                    </button>
                  </div>
                )}
              </div>
            )
          ) : filtered.length === 0 ? (
            <div className="library-empty">
              <div className="library-empty-icon">
                <activeFilter.icon size={30} strokeWidth={1.45} />
              </div>
              <h3 className="text-base font-semibold tracking-tight">{noResults ? 'No matching notebooks' :
                filter === 'favorites' ? 'No favorites yet' : filter === 'trash' ? 'Trash is empty' : 'No notebooks yet'}</h3>
              <p className={`mt-1 max-w-xs text-xs leading-relaxed ${subdued}`}>
                {noResults ? 'Try a different name or clear the filter.' :
                  filter === 'favorites' ? 'Star a notebook to find it here.' :
                  filter === 'trash' ? 'Deleted notebooks appear here.' : 'Create a notebook or import a notebook archive.'}
              </p>
              {noResults ? (
                <button type="button" className={`${secondary} mt-4`} onClick={() => setSearchQuery('')}>Clear filter</button>
              ) : filter === 'all' && (
                <button type="button" className="library-empty-action app-control" onClick={() => onNewNotebookClick()}>
                  <Plus size={15} /> New notebook
                </button>
              )}
            </div>
          ) : filter === 'trash' ? (
            <ul className={`${surface} divide-y divide-[var(--ui-line)] rounded-xl dark:bg-transparent`}>
              {filtered.map((notebook) => (
                <li key={notebook.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                  <div className="flex min-w-0 flex-[1_1_8rem] items-center gap-3">
                    <Trash2 size={15} className={`shrink-0 ${subdued}`} />
                    <div className="min-w-0">
                      <p className="truncate text-sm font-medium">{notebook.name}</p>
                      {notebook.trashedAt && <p className={`mt-0.5 text-xs ${subdued}`}>{dateFormat.format(notebook.trashedAt)}</p>}
                    </div>
                  </div>
                  <div className="ml-auto flex flex-wrap justify-end gap-2">
                    <button type="button" disabled={restoringId !== null} className={secondary} onClick={() => void handleRestore(notebook.id)}>
                      <RotateCcw size={14} />{restoringId === notebook.id ? 'Restoring…' : 'Restore'}
                    </button>
                    <button type="button" disabled={restoringId !== null}
                      className="app-control min-h-9 rounded-lg px-3 text-xs font-medium text-red-700 hover:bg-red-500/10 disabled:opacity-50 dark:text-red-300"
                      onClick={() => setConfirmDelete({ notebook, permanently: true })}>
                      Delete permanently
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="divide-y divide-[var(--ui-line)]">
              {filtered.map((notebook) => renderNotebookRow(notebook, true))}
            </ul>
          )}
            </>
          )}
        </section>
      </motion.main>

      <input ref={importFileRef} type="file" accept=".notebook" className="hidden" onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void runImport(file);
      }} />
      {renamingNotebook && (
        <PreferencesDialog
          title="Rename notebook"
          subtitle={`Enter a new name for “${renamingNotebook.name}”.`}
          compact
          className="folder-editor-dialog"
          initialFocusRef={renameInputRef}
          onClose={() => setRenamingNotebook(null)}
        >
          <form className="folder-editor-form" onSubmit={(event) => {
            event.preventDefault();
            if (!renameInput.trim()) return;
            renameNotebook(renamingNotebook.id, renameInput.trim());
            setRenamingNotebook(null);
          }}>
            <label className="block">
              <span className="folder-editor-label">Notebook name</span>
              <input
                ref={renameInputRef}
                className="folder-editor-input"
                placeholder="Untitled notebook"
                value={renameInput}
                onChange={(event) => setRenameInput(event.target.value)}
              />
            </label>
            <div className="folder-editor-actions">
              <button type="button" className="folder-editor-cancel app-control" onClick={() => setRenamingNotebook(null)}>
                Cancel
              </button>
              <button type="submit" className="folder-editor-save" disabled={!renameInput.trim()}>
                Save name
              </button>
            </div>
          </form>
        </PreferencesDialog>
      )}
      {folderEditor && (
        <PreferencesDialog title={folderEditor.id ? 'Edit folder' : 'New folder'}
          subtitle={folderEditor.id ? 'Rename it, pick a color, or remove it.' : 'Organize related notebooks in one place.'}
          compact className="folder-editor-dialog"
          initialFocusRef={folderNameInput} onClose={() => setFolderEditor(null)}>
          <form className="folder-editor-form" onSubmit={(event) => {
            event.preventDefault();
            const trimmed = folderEditor.name.trim();
            if (folderEditor.id && !trimmed) return;
            if (folderEditor.id) {
              updateFolder(folderEditor.id, { name: trimmed, color: folderEditor.color });
            } else {
              const created = createFolder(trimmed || 'Untitled folder', folderEditor.color);
              if (folderEditor.assignNotebookId) {
                setNotebookFolder(folderEditor.assignNotebookId, created.id);
                showToast(`Moved notebook to “${created.name}”`);
              }
            }
            setFolderEditor(null);
          }}>
            <label className="block">
              <span className="folder-editor-label">Folder name</span>
              <input ref={folderNameInput} value={folderEditor.name} placeholder="Untitled folder"
                className="folder-editor-input"
                onChange={(event) => setFolderEditor({ ...folderEditor, name: event.target.value })} />
            </label>
            <div>
              <span className="folder-editor-label">Color</span>
              <div className="folder-color-swatches" role="radiogroup" aria-label="Folder color">
                {FOLDER_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    role="radio"
                    aria-checked={folderEditor.color === color}
                    aria-label={FOLDER_COLOR_PALETTE[color].label}
                    className="folder-color-swatch"
                    style={{ background: FOLDER_COLOR_PALETTE[color].front }}
                    onClick={() => setFolderEditor({ ...folderEditor, color })}
                  />
                ))}
              </div>
            </div>
            <div className="folder-editor-actions">
              {folderEditor.id && <button type="button"
                className="folder-editor-ungroup app-control text-red-700 dark:text-red-300"
                onClick={() => {
                  if (folderEditor.id) deleteFolder(folderEditor.id);
                  setFolderEditor(null);
                }}>Delete folder</button>}
              <button type="button" className="folder-editor-cancel app-control" onClick={() => setFolderEditor(null)}>
                Cancel
              </button>
              <button type="submit" className="folder-editor-save"
                disabled={Boolean(folderEditor.id) && !folderEditor.name.trim()}>
                {folderEditor.id ? 'Save changes' : 'Create folder'}
              </button>
            </div>
          </form>
        </PreferencesDialog>
      )}
      {addingToFolderId && folderById.has(addingToFolderId) && (() => {
        const targetFolder = folderById.get(addingToFolderId)!;
        const availableNotebooks = [...notebooks]
          .filter((nb) => nb.folderId !== targetFolder.id)
          .sort((a, b) => b.updatedAt - a.updatedAt);
        const selectedSet = new Set(selectedAddIds);
        const toggleNotebook = (id: string) => {
          setSelectedAddIds((prev) =>
            prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
          );
        };
        return (
          <PreferencesDialog
            title="Add notebooks"
            subtitle={`Select existing notebooks to add to “${targetFolder.name}”.`}
            compact
            className="folder-editor-dialog"
            onClose={() => setAddingToFolderId(null)}
          >
            <div className="folder-editor-form">
              <div className="folder-picker-list">
                {availableNotebooks.length === 0 ? (
                  <p className={`px-1 py-3 text-xs ${subdued}`}>
                    All notebooks are already in this folder.
                  </p>
                ) : (
                  availableNotebooks.map((nb) => {
                    const checked = selectedSet.has(nb.id);
                    const currentFolderName = nb.folderId ? folderById.get(nb.folderId)?.name : undefined;
                    return (
                      <button
                        key={nb.id}
                        type="button"
                        role="checkbox"
                        aria-checked={checked}
                        className="folder-picker-row app-control"
                        data-selected={checked}
                        onClick={() => toggleNotebook(nb.id)}
                      >
                        <span
                          className={`flex size-4 shrink-0 items-center justify-center rounded border transition-colors ${
                            checked
                              ? 'border-[var(--primary-fill)] bg-[var(--primary-fill)] text-[var(--primary-ink)]'
                              : 'border-[var(--ui-line)] bg-transparent'
                          }`}
                          aria-hidden="true"
                        >
                          {checked && <Check size={11} strokeWidth={2.5} />}
                        </span>
                        <BookOpen size={15} className="shrink-0 text-[var(--ui-muted)]" aria-hidden="true" />
                        <span className="min-w-0 flex-1 truncate">{nb.name}</span>
                        {currentFolderName && (
                          <span className={`shrink-0 text-[11px] ${subdued}`}>{currentFolderName}</span>
                        )}
                      </button>
                    );
                  })
                )}
                <button
                  type="button"
                  className="folder-picker-row app-control text-[var(--ui-muted)]"
                  onClick={() => {
                    const folderId = targetFolder.id;
                    setAddingToFolderId(null);
                    onNewNotebookClick(folderId);
                  }}
                >
                  <Plus size={15} className="shrink-0" aria-hidden="true" />
                  <span>Create new notebook…</span>
                </button>
              </div>
              <div className="folder-editor-actions">
                <button type="button" className="folder-editor-cancel app-control" onClick={() => setAddingToFolderId(null)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="folder-editor-save"
                  disabled={selectedAddIds.length === 0}
                  onClick={() => {
                    for (const id of selectedAddIds) {
                      setNotebookFolder(id, targetFolder.id);
                    }
                    const count = selectedAddIds.length;
                    showToast(`Added ${count} ${count === 1 ? 'notebook' : 'notebooks'} to “${targetFolder.name}”`);
                    setAddingToFolderId(null);
                  }}
                >
                  {selectedAddIds.length > 0 ? `Add (${selectedAddIds.length})` : 'Add'}
                </button>
              </div>
            </div>
          </PreferencesDialog>
        );
      })()}
      {movingNotebook && (
        <PreferencesDialog title="Move to folder"
          subtitle={`Choose a folder for “${movingNotebook.name}”.`}
          compact className="folder-editor-dialog" onClose={() => setMovingNotebook(null)}>
          <div className="folder-editor-form">
            <div className="folder-picker-list">
              {sortedFolders.map((folder) => {
                const isCurrent = movingNotebook.folderId === folder.id;
                return (
                  <button key={folder.id} type="button" className="folder-picker-row app-control"
                    data-selected={isCurrent}
                    onClick={() => {
                      setNotebookFolder(movingNotebook.id, folder.id);
                      showToast(`Moved “${movingNotebook.name}” to “${folder.name}”`);
                      setMovingNotebook(null);
                    }}>
                    <Folder size={16} className="shrink-0 text-[var(--ui-muted)]" aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate">{folder.name}</span>
                    {isCurrent && <Check size={15} className="shrink-0" aria-hidden="true" />}
                  </button>
                );
              })}
              {movingNotebook.folderId && folderById.has(movingNotebook.folderId) && (
                <button type="button" className="folder-picker-row app-control text-[var(--ui-muted)]"
                  onClick={() => {
                    setNotebookFolder(movingNotebook.id, null);
                    showToast(`Removed “${movingNotebook.name}” from folder`);
                    setMovingNotebook(null);
                  }}>
                  <BookOpen size={16} className="shrink-0" aria-hidden="true" />
                  <span className="min-w-0 flex-1 truncate">No folder (ungrouped)</span>
                </button>
              )}
              <button type="button" className="folder-picker-row app-control text-[var(--ui-muted)]"
                onClick={() => {
                  const targetId = movingNotebook.id;
                  setMovingNotebook(null);
                  setFolderEditor({
                    name: '',
                    color: FOLDER_COLORS[sortedFolders.length % FOLDER_COLORS.length],
                    assignNotebookId: targetId,
                  });
                }}>
                <FolderPlus size={16} className="shrink-0" aria-hidden="true" />
                <span>New folder…</span>
              </button>
            </div>
            <div className="folder-editor-actions">
              <button type="button" className="folder-editor-cancel app-control" onClick={() => setMovingNotebook(null)}>
                Cancel
              </button>
            </div>
          </div>
        </PreferencesDialog>
      )}
      {notebookDrag && (
        <div
          className="app-material fixed z-[9999] pointer-events-none flex items-center gap-2 rounded-xl px-3 py-2 text-xs font-medium text-[var(--ui-ink)]"
          style={{ left: notebookDrag.pointerX + 12, top: notebookDrag.pointerY + 12 }}
        >
          <BookOpen size={14} className="shrink-0 text-[var(--ui-muted)]" />
          <span className="max-w-[180px] truncate">{notebookDrag.notebookName}</span>
        </div>
      )}
      <ConfirmDialog isOpen={confirmDelete !== null}
        title={confirmDelete?.permanently ? 'Permanently delete notebook?' : 'Move notebook to Trash?'}
        message={confirmDelete?.permanently
          ? <><strong className="font-semibold text-[var(--ui-ink)]">{confirmDelete.notebook.name}</strong> and its contents will be permanently deleted.</>
          : <>You can restore <strong className="font-semibold text-[var(--ui-ink)]">{confirmDelete?.notebook.name}</strong> from the library’s Trash.</>}
        confirmLabel={confirmDelete?.permanently ? 'Delete permanently' : 'Move to Trash'}
        isDestructive={confirmDelete?.permanently ?? false}
        onConfirm={async () => {
          if (!confirmDelete) return;
          if (confirmDelete.permanently) {
            if (!(await permanentlyDeleteNotebook(confirmDelete.notebook.id))) {
              throw new Error('Could not permanently delete the notebook');
            }
            showToast('Notebook permanently deleted');
          } else {
            await deleteNotebook(confirmDelete.notebook.id);
          }
          setConfirmDelete(null);
        }}
        onCancel={() => setConfirmDelete(null)} />
    </motion.div>
  );
}
