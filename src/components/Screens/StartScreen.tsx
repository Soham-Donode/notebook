import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen, Download, Import, Loader2, MoreHorizontal, Pencil,
  Plus, RotateCcw, Search, Settings, Star, Trash2,
} from 'lucide-react';
import { useNotesStore } from '../../store/useNotesStore';
import { formatShortcut } from '../../store/useSettingsStore';
import { ConfirmDialog } from '../Common/ConfirmDialog';
import { PreferencesDialog, preferenceControl } from '../Common/PreferencesDialog';
import { HoverBorderGradient } from '../ui/hover-border-gradient';
import { isTauriEnvironment } from '../../services/storageService';
import type { Notebook } from '../../types';

const surface = 'border border-[var(--ui-line)] bg-[var(--ui-surface)] text-neutral-900 dark:text-neutral-100';
const secondary = `${surface} inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-xs font-medium transition hover:bg-[var(--ui-fill)] disabled:opacity-50`;
const primary = 'app-action inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-2.5 text-xs font-semibold disabled:opacity-50';
const subdued = 'text-[var(--ui-muted)]';
const menuItem = 'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs font-medium hover:bg-[var(--ui-fill)] disabled:opacity-40';

function showToast(detail: string) {
  window.dispatchEvent(new CustomEvent('notebook-toast', { detail }));
}

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const libraryFilters = [
  { id: 'all', label: 'Notebooks', icon: BookOpen },
  { id: 'favorites', label: 'Favorites', icon: Star },
  { id: 'trash', label: 'Trash', icon: Trash2 },
] as const;
type LibraryFilter = typeof libraryFilters[number]['id'];

export function StartScreen({ onSettingsClick, onNewNotebookClick }: {
  onSettingsClick: () => void;
  onNewNotebookClick: () => void;
}) {
  const [confirmDelete, setConfirmDelete] = useState<{ notebook: Notebook; permanently: boolean } | null>(null);
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);
  const [renamingNotebook, setRenamingNotebook] = useState<Notebook | null>(null);
  const [renameInput, setRenameInput] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [exportingId, setExportingId] = useState<string | null>(null);
  const [isImporting, setIsImporting] = useState(false);
  const [filter, setFilter] = useState<LibraryFilter>('all');
  const [restoringId, setRestoringId] = useState<string | null>(null);
  const importFileRef = useRef<HTMLInputElement>(null);

  const notebooks = useNotesStore((state) => state.notebooks);
  const trashedNotebooks = useNotesStore((state) => state.trashedNotebooks);
  const { deleteNotebook, permanentlyDeleteNotebook, restoreNotebook, renameNotebook, toggleFavorite, setActiveNotebook, addNotebook } =
    useNotesStore.getState();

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
    return source.filter((notebook) =>
      (filter !== 'favorites' || notebook.favorite) && notebook.name.toLowerCase().includes(query)
    ).sort((a, b) => filter === 'trash'
      ? (b.trashedAt ?? 0) - (a.trashedAt ?? 0)
      : b.updatedAt - a.updatedAt);
  }, [filter, notebooks, trashedNotebooks, searchQuery]);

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
    if (isImporting) return;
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

  const activeFilter = libraryFilters.find(({ id }) => id === filter)!;
  const noResults = searchQuery.trim().length > 0;

  return (
    <div className={`library-shell ${isTauriEnvironment() ? 'native-window' : ''}`}>
      <div className="native-drag-strip drag-region library-drag-strip" />
      <aside className="library-rail" aria-label="Notebook library">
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
            onClick={onNewNotebookClick}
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
            <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}
              className="app-control library-row library-filter">
              <Icon size={16} aria-hidden="true" /><span>{label}</span>
              {id === 'trash' && trashedNotebooks.length > 0 && <span className="library-trash-count">{trashedNotebooks.length}</span>}
            </button>
          ))}
        </nav>
        <footer className="library-rail-footer">
          <button type="button" className="app-control library-row library-settings" onClick={onSettingsClick} aria-label="App Settings"
            title={`App Settings (${formatShortcut(',')})`}>
            <Settings size={16} aria-hidden="true" /><span>Settings</span>
          </button>
        </footer>
      </aside>

      <main className="library-layout">
        <section aria-label={filter === 'trash' ? 'Notebook Trash' : activeFilter.label}
          className="library-content">
          <div className="library-heading">
            <h1 className="library-title">{activeFilter.label}</h1>
            <p className={`mt-1 text-xs tabular-nums ${subdued}`}>{filtered.length} {filtered.length === 1 ? 'notebook' : 'notebooks'}</p>
          </div>
          {filtered.length === 0 ? (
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
                <button type="button" className="library-empty-action app-control" onClick={onNewNotebookClick}>
                  <Plus size={15} /> New notebook
                </button>
              )}
            </div>
          ) : filter === 'trash' ? (
            <ul className={`${surface} divide-y divide-[var(--ui-line)] rounded-xl`}>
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
              {filtered.map((notebook) => {
                const menuOpen = openMenuId === notebook.id;
                return (
                  <li key={notebook.id} className={`group relative min-w-0 py-0.5 ${menuOpen ? 'z-10' : ''}`}>
                    <button type="button" onClick={() => setActiveNotebook(notebook.id)} title={notebook.name}
                      className="app-control flex min-h-20 w-full items-center gap-3.5 rounded-lg p-3 pr-22 text-left hover:bg-[var(--ui-fill)] sm:pr-49">
                      <div className="notebook-cover">
                        <BookOpen size={21} aria-hidden="true" />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-[17px] font-semibold">{notebook.name}</h3>
                        <p className={`mt-1 truncate text-[13px] ${subdued}`}>
                          {notebook.sections.length} {notebook.sections.length === 1 ? 'section' : 'sections'}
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
                            setRenamingNotebook(notebook);
                            setRenameInput(notebook.name);
                          }}>
                            <Pencil size={13} /> Rename
                          </button>
                          <button type="button" className={menuItem} disabled={exportingId !== null}
                            onClick={() => void handleExport(notebook)}>
                            <Download size={13} /> Export archive
                          </button>
                          <button type="button" className={`${menuItem} text-red-700 dark:text-red-400`}
                            onClick={() => setConfirmDelete({ notebook, permanently: false })}>
                            <Trash2 size={13} /> Move to Trash
                          </button>
                        </div>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </main>

      <input ref={importFileRef} type="file" accept=".notebook" className="hidden" onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void runImport(file);
      }} />
      {renamingNotebook && (
        <PreferencesDialog title="Rename notebook" onClose={() => setRenamingNotebook(null)}>
          <form className="space-y-4" onSubmit={(event) => {
            event.preventDefault();
            if (!renameInput.trim()) return;
            renameNotebook(renamingNotebook.id, renameInput.trim());
            setRenamingNotebook(null);
          }}>
            <label className="block">
              <span className="mb-2 block text-xs font-medium">Notebook name</span>
              <input className={`${preferenceControl} w-full`} autoFocus value={renameInput}
                onChange={(event) => setRenameInput(event.target.value)} />
            </label>
            <button type="submit" className={`${primary} disabled:opacity-50`} disabled={!renameInput.trim()}>Save name</button>
          </form>
        </PreferencesDialog>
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
    </div>
  );
}
