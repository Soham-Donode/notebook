import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight, BookOpen, Clock3, Download, Import, Loader2, MoreHorizontal, Pencil,
  Plus, RotateCcw, Search, Settings, Star, Trash2,
} from 'lucide-react';
import { useNotesStore } from '../../store/useNotesStore';
import { formatShortcut } from '../../store/useSettingsStore';
import { CreateNotebookDialog } from './CreateNotebookDialog';
import { ConfirmDialog } from '../Common/ConfirmDialog';
import { PreferencesDialog, preferenceControl } from '../Common/PreferencesDialog';
import { isTauriEnvironment } from '../../services/storageService';
import type { Notebook } from '../../types';

const surface = 'border border-stone-200 bg-white text-stone-950 dark:border-neutral-800 dark:bg-[#202020] dark:text-neutral-100';
const secondary = `${surface} inline-flex h-9 items-center justify-center gap-2 rounded-lg px-3 text-xs font-medium transition hover:bg-stone-100 dark:hover:bg-neutral-800 disabled:opacity-50`;
const primary = 'inline-flex h-9 items-center justify-center gap-2 rounded-lg bg-[#25433b] px-3.5 text-xs font-semibold text-white transition hover:bg-[#32564b] dark:bg-[#bce0cc] dark:text-[#142e25] dark:hover:bg-[#d1efde]';
const headerButton = 'inline-flex size-10 shrink-0 items-center justify-center rounded-full border border-white/15 bg-white/10 text-white/85 transition hover:border-white/30 hover:bg-white/20 hover:text-white disabled:opacity-50';
const subdued = 'text-stone-600 dark:text-neutral-400';
const menuItem = 'flex w-full items-center gap-2.5 rounded-md px-2.5 py-2 text-left text-xs font-medium hover:bg-stone-100 dark:hover:bg-white/10 disabled:opacity-40';

const notebookCovers = [
  'bg-[#e3eee6] text-[#376250] dark:bg-[#263d34] dark:text-[#bbe0cb]',
  'bg-[#efe7dc] text-[#805b35] dark:bg-[#433629] dark:text-[#e6c9a7]',
  'bg-[#e4e9f2] text-[#48628a] dark:bg-[#2a3448] dark:text-[#becde9]',
  'bg-[#eee6ea] text-[#805369] dark:bg-[#422f3a] dark:text-[#dfbdcf]',
];

function showToast(detail: string) {
  window.dispatchEvent(new CustomEvent('notebook-toast', { detail }));
}

const dateFormat = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
const libraryFilters = [
  { id: 'all', label: 'All notebooks', icon: BookOpen },
  { id: 'favorites', label: 'Favorites', icon: Star },
  { id: 'trash', label: 'Trash', icon: Trash2 },
] as const;
type LibraryFilter = typeof libraryFilters[number]['id'];

export function StartScreen({ onSettingsClick }: { onSettingsClick: () => void }) {
  const [isCreateOpen, setIsCreateOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<Notebook | null>(null);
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
  const { createNotebook, deleteNotebook, restoreNotebook, renameNotebook, toggleFavorite, setActiveNotebook, addNotebook } =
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
    <div className="h-full w-full overflow-y-auto bg-[#141210] bg-[url(/bg.webp)] bg-cover bg-center text-white">
      <header className="relative z-20">
          <div className="drag-region h-9 w-full" />
          <div className="mx-auto flex max-w-6xl items-center gap-2 px-5 pb-4 sm:gap-4 sm:px-9">
            <div className="no-drag flex shrink-0 items-center gap-2">
              <img src="/logo.png" alt="" className="size-8 rounded-lg sm:size-9" />
              <span className="hidden text-lg font-black uppercase tracking-[0.09em] sm:inline">Notebook</span>
            </div>
            <div className="no-drag flex min-w-0 flex-1 justify-center">
              <label className="flex h-10 w-full max-w-xl items-center gap-2 rounded-full border border-white/15 bg-white/10 px-3 text-white/70 transition focus-within:border-white/40 focus-within:bg-white/15">
                <Search size={15} className="shrink-0" />
                <input type="search" aria-label="Filter notebooks" value={searchQuery} placeholder="Search notebooks…"
                  onChange={(event) => setSearchQuery(event.target.value)}
                  className="w-full min-w-0 bg-transparent text-xs text-white outline-none placeholder:text-white/60 sm:text-sm" />
              </label>
            </div>
            <div className="no-drag flex shrink-0 items-center gap-1.5 sm:gap-2">
              <button type="button" className={headerButton} onClick={onSettingsClick} aria-label="App Settings"
                title={`App Settings (${formatShortcut(',')})`}>
                <Settings size={16} />
              </button>
              <button type="button" className={headerButton} disabled={isImporting}
                aria-label="Import a .notebook file" title="Import a .notebook file"
                onClick={() => isTauriEnvironment() ? void runImport() : importFileRef.current?.click()}>
                {isImporting ? <Loader2 size={16} className="animate-spin" /> : <Import size={16} />}
              </button>
              <button type="button" className={`${headerButton} gap-1.5 sm:w-auto sm:px-4`}
                aria-label="New notebook" onClick={() => setIsCreateOpen(true)}>
                <Plus size={16} /><span className="hidden text-xs font-semibold sm:inline">New notebook</span>
              </button>
            </div>
          </div>
      </header>

      <main className="mx-auto max-w-6xl px-5 pb-16 pt-6 sm:px-9 sm:pt-8">
        <h1 className="sr-only">Library</h1>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/15 pb-3">
          <nav aria-label="Library filters" className="flex flex-wrap gap-1">
            {libraryFilters.map(({ id, label, icon: Icon }) => (
              <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}
                className="inline-flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-medium text-white/80 transition hover:bg-white/10 hover:text-white aria-pressed:bg-white/20 aria-pressed:text-white">
                <Icon size={14} />{label}
                {id === 'trash' && trashedNotebooks.length > 0 && <span className="tabular-nums">({trashedNotebooks.length})</span>}
              </button>
            ))}
          </nav>
        </div>

        {(filtered.length > 0 || filter === 'all') && (
        <section aria-label={filter === 'trash' ? 'Notebook Trash' : activeFilter.label} className="pt-5">
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 className="text-sm font-semibold">{activeFilter.label}</h2>
            <span className="text-xs tabular-nums text-white/75">{filtered.length} {filtered.length === 1 ? 'notebook' : 'notebooks'}</span>
          </div>
          {filtered.length === 0 ? (
            <div className={`${surface} flex min-h-56 flex-col items-center justify-center rounded-2xl px-5 py-8 text-center`}>
              <div className="mb-3 flex size-10 items-center justify-center rounded-xl bg-stone-100 dark:bg-white/10">
                <activeFilter.icon size={18} className={subdued} />
              </div>
              <h3 className="text-sm font-semibold">{noResults ? 'No matching notebooks' : 'Create your first notebook'}</h3>
              <p className={`mt-1 max-w-xs text-xs leading-relaxed ${subdued}`}>
                {noResults ? 'Try a different name or clear the filter.' : 'Start with a blank canvas or import a notebook archive.'}
              </p>
              {noResults ? (
                <button type="button" className={`${secondary} mt-4`} onClick={() => setSearchQuery('')}>Clear filter</button>
              ) : (
                <button type="button" className={`${primary} mt-4`} onClick={() => setIsCreateOpen(true)}>
                  <Plus size={15} /> New notebook
                </button>
              )}
            </div>
          ) : filter === 'trash' ? (
            <ul className={`${surface} divide-y divide-stone-100 rounded-xl dark:divide-neutral-800`}>
              {filtered.map((notebook) => (
                <li key={notebook.id} className="flex items-center gap-3 px-4 py-3">
                  <Trash2 size={15} className={`shrink-0 ${subdued}`} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{notebook.name}</p>
                    {notebook.trashedAt && <p className={`mt-0.5 text-xs ${subdued}`}>{dateFormat.format(notebook.trashedAt)}</p>}
                  </div>
                  <button type="button" disabled={restoringId !== null} className={secondary} onClick={() => void handleRestore(notebook.id)}>
                    <RotateCcw size={14} />{restoringId === notebook.id ? 'Restoring…' : 'Restore'}
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {filtered.map((notebook) => {
                const cover = notebookCovers[(notebook.id.charCodeAt(0) || 0) % notebookCovers.length];
                const menuOpen = openMenuId === notebook.id;
                return (
                  <li key={notebook.id} className={`relative min-w-0 rounded-xl ${surface} ${menuOpen ? 'z-10' : ''}`}>
                    <button type="button" onClick={() => setActiveNotebook(notebook.id)} title={notebook.name}
                      className="group flex min-h-28 w-full items-center gap-4 rounded-xl p-4 pr-20 text-left transition hover:bg-stone-100/60 dark:hover:bg-white/5">
                      <div className={`relative flex h-17 w-13 shrink-0 items-center justify-center rounded-lg border border-black/5 ${cover}`}>
                        <span className="absolute inset-y-0 left-1 w-px bg-current opacity-20" />
                        <BookOpen size={19} />
                      </div>
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-[15px] font-semibold">{notebook.name}</h3>
                        <p className={`mt-1 truncate text-xs ${subdued}`}>
                          {notebook.sections.length} {notebook.sections.length === 1 ? 'section' : 'sections'}
                        </p>
                        <p className={`mt-1.5 flex items-center gap-1.5 text-[11px] ${subdued}`}>
                          <Clock3 size={11} className="shrink-0" />
                          <span className="truncate">{dateFormat.format(notebook.updatedAt || notebook.createdAt || 0)}</span>
                        </p>
                      </div>
                      <ArrowUpRight size={13} className="absolute right-4 bottom-3 text-stone-400 opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100" />
                    </button>
                    <div className="absolute right-2 top-2.5 flex items-center">
                      <button type="button" aria-pressed={Boolean(notebook.favorite)}
                        aria-label={`Favorite ${notebook.name}`}
                        title={notebook.favorite ? 'Remove from favorites' : 'Add to favorites'}
                        onClick={() => toggleFavorite(notebook.id)}
                        className={`rounded-md p-2 hover:bg-stone-100 dark:hover:bg-white/10 ${notebook.favorite ? 'text-amber-600 dark:text-amber-400' : subdued}`}>
                        <Star size={15} fill={notebook.favorite ? 'currentColor' : 'none'} />
                      </button>
                      <button type="button" aria-expanded={menuOpen} aria-label={`Options for ${notebook.name}`}
                        onClick={(event) => { event.stopPropagation(); setOpenMenuId(menuOpen ? null : notebook.id); }}
                        className={`rounded-md p-2 hover:bg-stone-100 dark:hover:bg-white/10 ${subdued}`}>
                        <MoreHorizontal size={15} />
                      </button>
                      {menuOpen && (
                        <div className={`${surface} absolute right-0 top-full mt-1 w-44 rounded-lg p-1 shadow-xl`}>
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
                            onClick={() => setConfirmDelete(notebook)}>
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
        )}
      </main>

      <input ref={importFileRef} type="file" accept=".notebook" className="hidden" onChange={(event) => {
        const file = event.target.files?.[0];
        event.target.value = '';
        if (file) void runImport(file);
      }} />
      <CreateNotebookDialog isOpen={isCreateOpen} onClose={() => setIsCreateOpen(false)} onCreate={createNotebook} />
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
      <ConfirmDialog isOpen={confirmDelete !== null} title="Move notebook to Trash"
        message={`Move “${confirmDelete?.name}” to Trash? You can restore it from the library.`}
        confirmLabel="Move to Trash" isDestructive
        onConfirm={async () => {
          if (confirmDelete) await deleteNotebook(confirmDelete.id);
          setConfirmDelete(null);
        }}
        onCancel={() => setConfirmDelete(null)} />
    </div>
  );
}
