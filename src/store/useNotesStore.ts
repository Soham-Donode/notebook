import { create } from 'zustand';
import { persist, type PersistStorage, type StorageValue } from 'zustand/middleware';
import {
  type A4DocumentConfig,
  type A4Orientation,
  type A4PageMeta,
  type A4PageStyle,
  type CanvasElement,
  type FolderColor,
  type Notebook,
  type NotebookResource,
  type PageSettings,
  DEFAULT_A4_CONFIG,
  DEFAULT_PAGE_SETTINGS,
  SCHEMA_VERSION,
  type Section,
  type SectionGroup,
  type SectionKind,
  type Viewport,
  type WorkspaceFolder,
  type WorkspaceTag,
} from '../types.ts';
import { calculateTargetZoom, getCanvasWorkArea } from '../utils/canvasMath.ts';
import {
  saveNotebooksToDisk,
  saveNotebookToDisk,
  loadNotebooksFromDisk,
  deleteNotebookFromDisk,
  getNotebookFolderName,
  saveImageToDisk,
  setNotebookTrashed,
  isTauriEnvironment,
  setMetadataWritesEnabled,
  sanitizeFolderName,
  loadWorkspaceOrganization,
  saveWorkspaceOrganization,
} from '../services/storageService.ts';
import { useUiStore } from './useUiStore.ts';
import { deleteCachedPageImage, getPageBlob } from './imageStore';
import { moveSectionToGroup, type SectionDropTarget } from '../utils/sectionGroups.ts';
import {
  groupElementsInList,
  isElementInGroup,
  normalizeSectionGroups,
  ungroupElementsInList,
} from '../utils/canvasGrouping.ts';
import { reconcileSectionConnectors } from '../utils/connectorGeometry.ts';
import {
  deleteA4PageOp,
  duplicateA4PageOp,
  getResolvedA4Config,
  getResolvedA4Pages,
  insertA4PageOp,
  reorderA4PageOp,
  updateA4OrientationOp,
} from '../utils/a4Pages.ts';

const MAX_UNDO_STEPS = 50;
let trashOperationInProgress = false;

type SectionUndoSnapshot =
  | CanvasElement[]
  | {
      elements: CanvasElement[];
      a4Pages?: A4PageMeta[];
      a4Config?: A4DocumentConfig;
    };

function createUndoSnapshot(section: Section, elementsOverride?: CanvasElement[]): SectionUndoSnapshot {
  const els = elementsOverride ?? section.elements;
  if (section.kind === 'a4-pages') {
    return {
      elements: els,
      a4Pages: section.a4Pages,
      a4Config: section.a4Config,
    };
  }
  return els;
}

function snapshotElements(entry: SectionUndoSnapshot): CanvasElement[] {
  return Array.isArray(entry) ? entry : entry.elements;
}

function applyUndoSnapshot(section: Section, entry: SectionUndoSnapshot): Section {
  if (Array.isArray(entry)) {
    return { ...section, elements: entry };
  }
  return {
    ...section,
    elements: entry.elements,
    ...(entry.a4Pages !== undefined ? { a4Pages: entry.a4Pages } : {}),
    ...(entry.a4Config !== undefined ? { a4Config: entry.a4Config } : {}),
  };
}

interface NotesState {
  notebooks: Notebook[];
  trashedNotebooks: Notebook[];
  // Legacy organization metadata is retained when saving existing workspaces.
  folders: WorkspaceFolder[];
  tags: WorkspaceTag[];
  expandedGroups: Record<string, boolean>;
  activeNotebookId: string | null;
  activeSectionId: string | null;

  // In-memory undo/redo stacks (not persisted)
  undoStacks: Record<string, SectionUndoSnapshot[]>;
  redoStacks: Record<string, SectionUndoSnapshot[]>;

  // Actions
  createNotebook: (name: string, folderId?: string | null) => Notebook;
  deleteNotebook: (id: string) => Promise<void>;
  restoreNotebook: (id: string) => Promise<boolean>;
  permanentlyDeleteNotebook: (id: string) => Promise<boolean>;
  setActiveNotebook: (id: string | null) => void;
  renameNotebook: (id: string, name: string) => void;
  toggleFavorite: (id: string) => void;
  setNotebookFolder: (notebookId: string, folderId: string | null) => void;
  addResource: (notebookId: string, resource: Omit<NotebookResource, 'id' | 'createdAt'>) => NotebookResource | null;
  updateResource: (notebookId: string, resourceId: string, patch: Partial<Pick<NotebookResource, 'title' | 'url' | 'pinned'>>) => void;
  removeResource: (notebookId: string, resourceId: string) => void;
  createFolder: (name: string, color?: FolderColor) => WorkspaceFolder;
  updateFolder: (folderId: string, patch: Partial<Pick<WorkspaceFolder, 'name' | 'color' | 'favorite'>>) => void;
  deleteFolder: (folderId: string) => void;

  addSection: (
    notebookId: string,
    name?: string,
    options?: { kind?: SectionKind; orientation?: A4Orientation; pageStyle?: A4PageStyle }
  ) => Section;
  setSectionScrollState: (sectionId: string, scrollTop: number, activePageId?: string) => void;
  setSectionFitMode: (sectionId: string, fitMode: NonNullable<A4DocumentConfig['fitMode']>) => void;
  updateA4Config: (notebookId: string, sectionId: string, patch: Partial<A4DocumentConfig>) => void;
  updateA4PageMeta: (notebookId: string, sectionId: string, pageIndex: number, patch: Partial<A4PageMeta>) => void;
  insertA4Page: (sectionId: string, afterIndex: number, meta?: Partial<A4PageMeta>) => string | null;
  duplicateA4Page: (sectionId: string, pageIndex: number) => string | null;
  deleteA4Page: (sectionId: string, pageIndex: number) => void;
  reorderA4Page: (sectionId: string, fromIndex: number, toIndex: number) => void;
  importA4PagesWithElements: (
    target: { notebookId: string; sectionId: string },
    nextPages: A4PageMeta[],
    addedElements: CanvasElement[]
  ) => boolean;
  renameSection: (notebookId: string, sectionId: string, name: string) => void;
  moveSection: (notebookId: string, sectionId: string, target: SectionDropTarget) => void;
  createSectionGroup: (notebookId: string, name: string, sectionId?: string) => void;
  updateSectionGroup: (notebookId: string, groupId: string, patch: Partial<Pick<SectionGroup, 'name' | 'collapsed'>>) => void;
  removeSectionGroup: (notebookId: string, groupId: string) => void;
  setSectionGroup: (notebookId: string, sectionId: string, groupId?: string) => void;
  deleteSection: (notebookId: string, sectionId: string) => Promise<void>;
  setActiveSection: (sectionId: string | null) => void;
  setPageSettings: (notebookId: string, sectionId: string, settings: Partial<PageSettings>) => void;
  navigateToSection: (notebookId: string, sectionId: string) => void;

  setViewport: (viewport: Partial<Viewport>) => void;
  resetViewport: () => void;
  zoomIn: () => void;
  zoomOut: () => void;
  setZoomLevel: (zoom: number) => void;

  addElement: (element: CanvasElement) => void;
  addElements: (elements: CanvasElement[], target?: { notebookId: string; sectionId: string }) => boolean;
  updateElement: (id: string, patch: Partial<CanvasElement>, commitUndo?: boolean) => void;
  updateElementsBatch: (updates: Array<{ id: string; patch: Partial<CanvasElement> }>, commitUndo?: boolean) => void;
  groupElements: (ids: string[], activeGroupId?: string | null) => string | null;
  ungroupElements: (ids: string[], activeGroupId?: string | null) => string[];
  setElementsLocked: (ids: string[], isLocked: boolean) => void;
  moveElement: (id: string, x: number, y: number, commitUndo?: boolean) => void;
  moveElements: (ids: string[], dx: number, dy: number, commitUndo?: boolean) => void;
  reconcileConnectors: () => void;
  deleteElement: (id: string) => Promise<void>;
  deleteElements: (ids: string[]) => Promise<void>;
  clearCanvas: () => Promise<void>;

  commitUndoSnapshot: (elementsSnapshot?: CanvasElement[]) => void;
  undo: () => void;
  redo: () => void;

  // Import / Export helper
  setNotebooks: (notebooks: Notebook[]) => void;
  addNotebook: (notebook: Notebook) => void;
  setExpandedGroup: (id: string, expanded: boolean) => void;
  toggleSectionFavorite: (notebookId: string, sectionId: string) => void;
  toggleNoteFlag: (notebookId: string, sectionId: string, elementId: string, flag: 'favorite' | 'pinned') => void;
  hydrateFromDisk: () => Promise<boolean>;
}

type PersistedNotebookState = Pick<NotesState, 'notebooks' | 'trashedNotebooks' | 'folders' | 'tags' |
  'expandedGroups' | 'activeNotebookId' | 'activeSectionId'>;

let pendingBackup: { key: string; value: StorageValue<PersistedNotebookState> } | undefined;
let backupTimer: ReturnType<typeof setTimeout> | undefined;
let backupErrorReported = false;

function flushNotebookBackup(): void {
  clearTimeout(backupTimer);
  backupTimer = undefined;
  if (!pendingBackup) return;
  const { key, value } = pendingBackup;
  try {
    localStorage.setItem(key, JSON.stringify(value));
    pendingBackup = undefined;
    backupErrorReported = false;
  } catch (error) {
    if (!backupErrorReported) {
      backupErrorReported = true;
      console.error('[STORAGE] Could not write browser storage:', error);
      if (!isTauriEnvironment()) {
        window.dispatchEvent(new CustomEvent('notebook-toast', { detail: 'Browser storage is full or unavailable. Export your notebook to save a copy.' }));
      }
    }
  }
}

const notebookBackup: PersistStorage<PersistedNotebookState> = {
  getItem: (key) => {
    const item = localStorage.getItem(key);
    return item ? JSON.parse(item) : null;
  },
  setItem: (key, value) => {
    pendingBackup = { key, value };
    backupTimer ??= setTimeout(flushNotebookBackup, 350);
  },
  removeItem: (key) => {
    clearTimeout(backupTimer);
    backupTimer = undefined;
    pendingBackup = undefined;
    localStorage.removeItem(key);
  },
};

if (typeof window !== 'undefined') window.addEventListener('pagehide', flushNotebookBackup);

function notebookImageKeys(notebook: Notebook, state: NotesState): Set<string> {
  const keys = new Set<string>();
  for (const section of notebook.sections) {
    const snapshots = [
      section.elements,
      ...(state.undoStacks[section.id] ?? []).map(snapshotElements),
      ...(state.redoStacks[section.id] ?? []).map(snapshotElements),
    ];
    for (const elements of snapshots) {
      for (const element of elements) {
        if ((element.type === 'image' || element.type === 'pdf-page') && element.imageKey) keys.add(element.imageKey);
      }
    }
  }
  return keys;
}

export const useNotesStore = create<NotesState>()(
  persist(
    (set, get) => ({
      notebooks: [],
      trashedNotebooks: [],
      folders: [],
      tags: [],
      expandedGroups: { favorites: true },
      activeNotebookId: null,
      activeSectionId: null,
      undoStacks: {},
      redoStacks: {},

      createNotebook: (name: string, folderId?: string | null) => {
        const notebookId = crypto.randomUUID();
        const initialSection: Section = {
          id: crypto.randomUUID(),
          name: 'New section',
          viewport: { x: 0, y: 0, zoom: 1 },
          elements: [],
        };

        const newNotebook: Notebook = {
          id: notebookId,
          name: name.trim(),
          // A stable unique folder also keeps renames from changing the disk path.
          folderName: `${sanitizeFolderName(name)}-${notebookId}`,
          createdAt: Date.now(),
          updatedAt: Date.now(),
          ...(folderId ? { folderId } : {}),
          sections: [initialSection],
        };

        const nextNbs = [newNotebook, ...get().notebooks];
        set({
          notebooks: nextNbs,
          activeNotebookId: newNotebook.id,
          activeSectionId: initialSection.id,
        });

        saveNotebookToDisk(newNotebook).catch(console.error);

        return newNotebook;
      },

      deleteNotebook: async (id: string) => {
        const notebook = get().notebooks.find((nb) => nb.id === id);
        if (!notebook) return;
        const trashed = { ...notebook, trashedAt: Date.now() };
        if (!(await setNotebookTrashed(trashed))) return;

        set((state) => {
          if (!state.notebooks.some((nb) => nb.id === id)) return state;
          const nextNotebooks = state.notebooks.filter((nb) => nb.id !== id);
          let nextActiveNotebookId = state.activeNotebookId;
          let nextActiveSectionId = state.activeSectionId;

          if (state.activeNotebookId === id) {
            if (nextNotebooks.length > 0) {
              nextActiveNotebookId = nextNotebooks[0].id;
              nextActiveSectionId = nextNotebooks[0].sections[0]?.id ?? null;
            } else {
              nextActiveNotebookId = null;
              nextActiveSectionId = null;
            }
          }

          return {
            notebooks: nextNotebooks,
            trashedNotebooks: [trashed, ...state.trashedNotebooks],
            activeNotebookId: nextActiveNotebookId,
            activeSectionId: nextActiveSectionId,
          };
        });
        window.dispatchEvent(new CustomEvent('notebook-toast', {
          detail: `Moved “${notebook.name}” to Trash`,
        }));
      },

      restoreNotebook: async (id) => {
        const notebook = get().trashedNotebooks.find((nb) => nb.id === id);
        if (!notebook || trashOperationInProgress) return false;
        trashOperationInProgress = true;
        try {
          const restored = { ...notebook, trashedAt: undefined, updatedAt: Date.now() };
          if (!(await setNotebookTrashed(restored))) return false;
          set((state) => ({
            notebooks: [restored, ...state.notebooks.filter((nb) => nb.id !== id)],
            trashedNotebooks: state.trashedNotebooks.filter((nb) => nb.id !== id),
          }));
          return true;
        } finally {
          trashOperationInProgress = false;
        }
      },

      permanentlyDeleteNotebook: async (id) => {
        const notebook = get().trashedNotebooks.find((nb) => nb.id === id);
        if (!notebook || trashOperationInProgress) return false;
        trashOperationInProgress = true;
        try {
          const state = get();
          const orphanedKeys = notebookImageKeys(notebook, state);
          for (const other of [...state.notebooks, ...state.trashedNotebooks]) {
            if (other.id === id) continue;
            for (const key of notebookImageKeys(other, state)) {
              if (!orphanedKeys.delete(key) || !isTauriEnvironment()) continue;
              // A pasted image may still have its only disk copy in the folder being removed.
              const blob = await getPageBlob(key);
              if (blob && !(await saveImageToDisk(key, blob, getNotebookFolderName(other)))) return false;
            }
          }
          if (!(await deleteNotebookFromDisk(notebook, { onlyIfTrashed: true }))) return false;

          set((current) => {
            const undoStacks = { ...current.undoStacks };
            const redoStacks = { ...current.redoStacks };
            for (const section of notebook.sections) {
              delete undoStacks[section.id];
              delete redoStacks[section.id];
            }
            return {
              trashedNotebooks: current.trashedNotebooks.filter((nb) => nb.id !== id),
              undoStacks,
              redoStacks,
            };
          });
          const cleanup = await Promise.allSettled([...orphanedKeys].map(deleteCachedPageImage));
          for (const result of cleanup) {
            if (result.status === 'rejected') console.warn('[Notebook] Image cache cleanup will retry on startup:', result.reason);
          }
          return true;
        } finally {
          trashOperationInProgress = false;
        }
      },

      setActiveNotebook: (id: string | null) => {
        useUiStore.getState().setActiveGroupId(null);
        useUiStore.getState().clearSelection();
        useUiStore.getState().setEditingId(null);
        if (!id) {
          set({ activeNotebookId: null, activeSectionId: null });
          return;
        }
        try {
          localStorage.setItem('notebook_last_opened_notebook', id);
        } catch (_) {}
        const notebook = get().notebooks.find((nb) => nb.id === id);
        set({
          activeNotebookId: id,
          activeSectionId: notebook?.sections[0]?.id ?? null,
        });
      },

      renameNotebook: (id: string, name: string) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id === id ? { ...nb, name: trimmed, updatedAt: Date.now() } : nb
          ),
        }));
        const updated = get().notebooks.find((nb) => nb.id === id);
        if (updated) {
          saveNotebookToDisk(updated).catch(console.error);
        }
      },

      toggleFavorite: (id) => set((state) => ({
        notebooks: state.notebooks.map((notebook) => notebook.id === id
          ? { ...notebook, favorite: !notebook.favorite }
          : notebook),
      })),

      setNotebookFolder: (notebookId, folderId) => {
        const now = Date.now();
        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id === notebookId ? { ...nb, folderId, updatedAt: now } : nb
          ),
          folders: state.folders.map((folder) =>
            folder.id === folderId ? { ...folder, updatedAt: now } : folder
          ),
        }));
        const updated = get().notebooks.find((nb) => nb.id === notebookId);
        if (updated) {
          saveNotebookToDisk(updated).catch(console.error);
        }
      },

      addResource: (notebookId, resource) => {
        const title = resource.title.trim();
        const url = resource.url.trim();
        if (!url) return null;
        const entry: NotebookResource = {
          id: crypto.randomUUID(),
          kind: resource.kind,
          title: title || url,
          url,
          pinned: Boolean(resource.pinned),
          createdAt: Date.now(),
        };
        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id === notebookId
              ? { ...nb, resources: [entry, ...(nb.resources ?? [])], updatedAt: Date.now() }
              : nb
          ),
        }));
        const updated = get().notebooks.find((nb) => nb.id === notebookId);
        if (updated) saveNotebookToDisk(updated).catch(console.error);
        return entry;
      },

      updateResource: (notebookId, resourceId, patch) => {
        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id !== notebookId
              ? nb
              : {
                  ...nb,
                  resources: (nb.resources ?? []).map((item) =>
                    item.id !== resourceId
                      ? item
                      : {
                          ...item,
                          ...patch,
                          title: patch.title !== undefined ? patch.title.trim() || item.title : item.title,
                          url: patch.url !== undefined ? patch.url.trim() || item.url : item.url,
                        }
                  ),
                }
          ),
        }));
        const updated = get().notebooks.find((nb) => nb.id === notebookId);
        if (updated) saveNotebookToDisk(updated).catch(console.error);
      },

      removeResource: (notebookId, resourceId) => {
        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id !== notebookId
              ? nb
              : { ...nb, resources: (nb.resources ?? []).filter((item) => item.id !== resourceId) }
          ),
        }));
        const updated = get().notebooks.find((nb) => nb.id === notebookId);
        if (updated) saveNotebookToDisk(updated).catch(console.error);
      },

      createFolder: (name: string, color?: FolderColor) => {
        const trimmed = name.trim() || 'Untitled folder';
        const existing = get().folders;
        const maxOrder = existing.reduce((max, folder) => Math.max(max, folder.order), -1);
        const palette: FolderColor[] = ['blue', 'purple', 'green', 'pink', 'amber'];
        const chosenColor = color ?? palette[existing.length % palette.length];
        const folder: WorkspaceFolder = {
          id: crypto.randomUUID(),
          name: trimmed,
          parentId: null,
          order: maxOrder + 1,
          color: chosenColor,
          updatedAt: Date.now(),
        };
        set((state) => ({ folders: [...state.folders, folder] }));
        return folder;
      },

      updateFolder: (folderId, patch) => {
        set((state) => ({
          folders: state.folders.map((folder) => {
            if (folder.id !== folderId) return folder;
            const nextName = patch.name !== undefined ? patch.name.trim() || folder.name : folder.name;
            return {
              ...folder,
              ...patch,
              name: nextName,
              updatedAt: Date.now(),
            };
          }),
        }));
      },

      deleteFolder: (folderId: string) => {
        set((state) => ({
          folders: state.folders.filter((folder) => folder.id !== folderId),
          notebooks: state.notebooks.map((nb) =>
            nb.folderId === folderId ? { ...nb, folderId: null } : nb
          ),
          trashedNotebooks: state.trashedNotebooks.map((nb) =>
            nb.folderId === folderId ? { ...nb, folderId: null } : nb
          ),
        }));
      },

      setExpandedGroup: (id, expanded) => set((state) => ({ expandedGroups: { ...state.expandedGroups, [id]: expanded } })),
      toggleSectionFavorite: (notebookId, sectionId) => set((state) => ({ notebooks: state.notebooks.map((notebook) => notebook.id === notebookId
        ? { ...notebook, sections: notebook.sections.map((section) => section.id === sectionId ? { ...section, favorite: !section.favorite } : section) }
        : notebook) })),
      toggleNoteFlag: (notebookId, sectionId, elementId, flag) => set((state) => ({ notebooks: state.notebooks.map((notebook) => notebook.id === notebookId
        ? { ...notebook, sections: notebook.sections.map((section) => section.id === sectionId
          ? { ...section, elements: section.elements.map((element) => element.id === elementId && element.type === 'text'
            ? { ...element, [flag]: !element[flag] } : element) }
          : section) }
        : notebook) })),
      addSection: (
        notebookId: string,
        name?: string,
        options?: { kind?: SectionKind; orientation?: A4Orientation; pageStyle?: A4PageStyle }
      ) => {
        const kind: SectionKind = options?.kind === 'a4-pages' ? 'a4-pages' : 'canvas';
        const firstPageId = kind === 'a4-pages' ? crypto.randomUUID() : undefined;
        const newSection: Section = {
          id: crypto.randomUUID(),
          ...(kind === 'a4-pages'
            ? {
                kind: 'a4-pages' as const,
                a4Pages: [{ id: firstPageId! }],
                a4Config: {
                  ...DEFAULT_A4_CONFIG,
                  orientation: options?.orientation ?? DEFAULT_A4_CONFIG.orientation,
                  pageStyle: options?.pageStyle ?? DEFAULT_A4_CONFIG.pageStyle,
                  marginMm: { ...DEFAULT_A4_CONFIG.marginMm },
                },
                scrollTop: 0,
                activePageId: firstPageId,
              }
            : {}),
          name: name?.trim() || 'New section',
          viewport: { x: 0, y: 0, zoom: 1 },
          elements: [],
        };

        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id === notebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: [...nb.sections, newSection],
                }
              : nb
          ),
          activeSectionId: newSection.id,
        }));

        return newSection;
      },

      setSectionScrollState: (sectionId, scrollTop, activePageId) => {
        const { activeNotebookId } = get();
        if (!activeNotebookId) return;
        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id !== activeNotebookId
              ? nb
              : {
                  ...nb,
                  sections: nb.sections.map((sec) =>
                    sec.id !== sectionId
                      ? sec
                      : {
                          ...sec,
                          scrollTop,
                          ...(activePageId !== undefined ? { activePageId } : {}),
                        }
                  ),
                }
          ),
        }));
      },

      setSectionFitMode: (sectionId, fitMode) => {
        const { activeNotebookId } = get();
        if (!activeNotebookId) return;
        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id !== activeNotebookId
              ? nb
              : {
                  ...nb,
                  sections: nb.sections.map((sec) =>
                    sec.id !== sectionId
                      ? sec
                      : {
                          ...sec,
                          a4Config: {
                            ...getResolvedA4Config(sec),
                            fitMode,
                          },
                        }
                  ),
                }
          ),
        }));
      },

      updateA4Config: (notebookId, sectionId, patch) => {
        const { notebooks, undoStacks } = get();
        const section = notebooks.find((n) => n.id === notebookId)?.sections.find((s) => s.id === sectionId);
        if (!section || section.kind !== 'a4-pages') return;

        const prevConfig = getResolvedA4Config(section);
        const nextConfig: A4DocumentConfig = {
          ...prevConfig,
          ...patch,
          marginMm: patch.marginMm ? { ...patch.marginMm } : prevConfig.marginMm,
        };
        const pages = getResolvedA4Pages(section);
        const nextElements =
          patch.orientation && patch.orientation !== prevConfig.orientation
            ? updateA4OrientationOp(pages, section.elements, prevConfig, nextConfig, pages)
            : section.elements;

        const currentStack = undoStacks[sectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(section)].slice(-MAX_UNDO_STEPS);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [sectionId]: nextStack },
          redoStacks: { ...state.redoStacks, [sectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id !== notebookId
              ? nb
              : {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id !== sectionId
                      ? sec
                      : { ...sec, a4Config: nextConfig, elements: nextElements }
                  ),
                }
          ),
        }));
      },

      updateA4PageMeta: (notebookId, sectionId, pageIndex, patch) => {
        const { notebooks, undoStacks } = get();
        const section = notebooks.find((n) => n.id === notebookId)?.sections.find((s) => s.id === sectionId);
        if (!section || section.kind !== 'a4-pages') return;

        const config = getResolvedA4Config(section);
        const pages = getResolvedA4Pages(section);
        if (pageIndex < 0 || pageIndex >= pages.length) return;

        const nextPages = pages.map((p, i) => (i === pageIndex ? { ...p, ...patch } : p));
        const nextElements =
          patch.orientation !== undefined
            ? updateA4OrientationOp(pages, section.elements, config, config, nextPages)
            : section.elements;

        const currentStack = undoStacks[sectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(section)].slice(-MAX_UNDO_STEPS);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [sectionId]: nextStack },
          redoStacks: { ...state.redoStacks, [sectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id !== notebookId
              ? nb
              : {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id !== sectionId
                      ? sec
                      : { ...sec, a4Pages: nextPages, elements: nextElements }
                  ),
                }
          ),
        }));
      },

      insertA4Page: (sectionId, afterIndex, meta) => {
        const { activeNotebookId, notebooks, undoStacks } = get();
        if (!activeNotebookId) return null;
        const section = notebooks.find((n) => n.id === activeNotebookId)?.sections.find((s) => s.id === sectionId);
        if (!section || section.kind !== 'a4-pages') return null;

        const config = getResolvedA4Config(section);
        const pages = getResolvedA4Pages(section);
        const { pages: nextPages, elements: nextElements, insertedPage } = insertA4PageOp(
          pages,
          section.elements,
          config,
          afterIndex,
          meta
        );

        const currentStack = undoStacks[sectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(section)].slice(-MAX_UNDO_STEPS);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [sectionId]: nextStack },
          redoStacks: { ...state.redoStacks, [sectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id !== activeNotebookId
              ? nb
              : {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id !== sectionId
                      ? sec
                      : { ...sec, a4Pages: nextPages, elements: nextElements, activePageId: insertedPage.id }
                  ),
                }
          ),
        }));
        return insertedPage.id;
      },

      duplicateA4Page: (sectionId, pageIndex) => {
        const { activeNotebookId, notebooks, undoStacks } = get();
        if (!activeNotebookId) return null;
        const section = notebooks.find((n) => n.id === activeNotebookId)?.sections.find((s) => s.id === sectionId);
        if (!section || section.kind !== 'a4-pages') return null;

        const config = getResolvedA4Config(section);
        const pages = getResolvedA4Pages(section);
        const { pages: nextPages, elements: nextElements, duplicatedPage } = duplicateA4PageOp(
          pages,
          section.elements,
          config,
          pageIndex
        );

        const currentStack = undoStacks[sectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(section)].slice(-MAX_UNDO_STEPS);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [sectionId]: nextStack },
          redoStacks: { ...state.redoStacks, [sectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id !== activeNotebookId
              ? nb
              : {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id !== sectionId
                      ? sec
                      : { ...sec, a4Pages: nextPages, elements: nextElements, activePageId: duplicatedPage.id }
                  ),
                }
          ),
        }));
        return duplicatedPage.id;
      },

      deleteA4Page: (sectionId, pageIndex) => {
        const { activeNotebookId, notebooks, undoStacks } = get();
        if (!activeNotebookId) return;
        const section = notebooks.find((n) => n.id === activeNotebookId)?.sections.find((s) => s.id === sectionId);
        if (!section || section.kind !== 'a4-pages') return;

        const config = getResolvedA4Config(section);
        const pages = getResolvedA4Pages(section);
        const { pages: nextPages, elements: nextElements } = deleteA4PageOp(
          pages,
          section.elements,
          config,
          pageIndex
        );

        const nextActivePage = nextPages[Math.max(0, Math.min(pageIndex, nextPages.length - 1))]?.id;
        const currentStack = undoStacks[sectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(section)].slice(-MAX_UNDO_STEPS);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [sectionId]: nextStack },
          redoStacks: { ...state.redoStacks, [sectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id !== activeNotebookId
              ? nb
              : {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id !== sectionId
                      ? sec
                      : {
                          ...sec,
                          a4Pages: nextPages,
                          elements: nextElements,
                          activePageId: nextActivePage,
                        }
                  ),
                }
          ),
        }));
        useUiStore.getState().clearSelection();
      },

      reorderA4Page: (sectionId, fromIndex, toIndex) => {
        const { activeNotebookId, notebooks, undoStacks } = get();
        if (!activeNotebookId) return;
        const section = notebooks.find((n) => n.id === activeNotebookId)?.sections.find((s) => s.id === sectionId);
        if (!section || section.kind !== 'a4-pages') return;

        const config = getResolvedA4Config(section);
        const pages = getResolvedA4Pages(section);
        const { pages: nextPages, elements: nextElements } = reorderA4PageOp(
          pages,
          section.elements,
          config,
          fromIndex,
          toIndex
        );

        if (nextPages === pages) return;
        const currentStack = undoStacks[sectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(section)].slice(-MAX_UNDO_STEPS);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [sectionId]: nextStack },
          redoStacks: { ...state.redoStacks, [sectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id !== activeNotebookId
              ? nb
              : {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id !== sectionId ? sec : { ...sec, a4Pages: nextPages, elements: nextElements }
                  ),
                }
          ),
        }));
      },

      importA4PagesWithElements: (target, nextPages, addedElements) => {
        const { notebooks, undoStacks } = get();
        const section = notebooks
          .find((n) => n.id === target.notebookId)
          ?.sections.find((s) => s.id === target.sectionId);
        if (!section) return false;

        const currentStack = undoStacks[target.sectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(section)].slice(-MAX_UNDO_STEPS);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [target.sectionId]: nextStack },
          redoStacks: { ...state.redoStacks, [target.sectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id !== target.notebookId
              ? nb
              : {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id !== target.sectionId
                      ? sec
                      : {
                          ...sec,
                          a4Pages: nextPages,
                          elements: [...sec.elements, ...addedElements],
                        }
                  ),
                }
          ),
        }));
        return true;
      },

      renameSection: (notebookId: string, sectionId: string, name: string) => {
        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id === notebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === sectionId ? { ...sec, name } : sec
                  ),
                }
              : nb
          ),
        }));
      },

      moveSection: (notebookId, sectionId, target) => {
        set((state) => ({
          notebooks: state.notebooks.map((nb) => {
            if (nb.id !== notebookId) return nb;

            const sections = moveSectionToGroup(nb.sections, nb.sectionGroups ?? [], sectionId, target);
            if (sections === nb.sections) return nb;

            return {
              ...nb,
              updatedAt: Date.now(),
              sections,
              sectionGroups: nb.sectionGroups?.map((group) =>
                group.id === target.groupId && group.collapsed ? { ...group, collapsed: false } : group
              ),
            };
          }),
        }));
      },

      createSectionGroup: (notebookId, name, sectionId) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        const group = { id: crypto.randomUUID(), name: trimmed };
        set((state) => ({
          notebooks: state.notebooks.map((notebook) => notebook.id !== notebookId ? notebook : {
            ...notebook,
            // The saved array is the creation order, including for older notebooks.
            sectionGroups: [...(notebook.sectionGroups ?? []), group],
            sections: sectionId ? notebook.sections.map((section) =>
              section.id === sectionId ? { ...section, groupId: group.id } : section
            ) : notebook.sections,
          }),
        }));
      },

      updateSectionGroup: (notebookId, groupId, patch) => set((state) => ({
        notebooks: state.notebooks.map((notebook) => notebook.id !== notebookId ? notebook : {
          ...notebook,
          sectionGroups: notebook.sectionGroups?.map((group) => group.id !== groupId ? group : {
            ...group,
            name: patch.name?.trim() || group.name,
            collapsed: patch.collapsed ?? group.collapsed,
          }),
        }),
      })),

      removeSectionGroup: (notebookId, groupId) => set((state) => ({
        notebooks: state.notebooks.map((notebook) => notebook.id !== notebookId ? notebook : {
          ...notebook,
          sectionGroups: notebook.sectionGroups?.filter((group) => group.id !== groupId),
          sections: notebook.sections.map((section) =>
            section.groupId === groupId ? { ...section, groupId: undefined } : section
          ),
        }),
      })),

      setSectionGroup: (notebookId, sectionId, groupId) => set((state) => ({
        notebooks: state.notebooks.map((notebook) => {
          if (notebook.id !== notebookId ||
              (groupId && !notebook.sectionGroups?.some((group) => group.id === groupId))) return notebook;
          return {
            ...notebook,
            sections: notebook.sections.map((section) =>
              section.id === sectionId ? { ...section, groupId } : section
            ),
          };
        }),
      })),

      deleteSection: async (notebookId: string, sectionId: string) => {
        // Do not eagerly delete assets; a copied page can share its key with
        // another section, and the metadata removal has not been saved yet.
        set((state) => {
          const nextNotebooks = state.notebooks.map((nb) => {
            if (nb.id !== notebookId) return nb;
            return {
              ...nb,
              updatedAt: Date.now(),
              sections: nb.sections.filter((s) => s.id !== sectionId),
            };
          });

          let nextActiveSectionId = state.activeSectionId;
          if (state.activeSectionId === sectionId) {
            const currentNb = nextNotebooks.find((nb) => nb.id === notebookId);
            nextActiveSectionId = currentNb?.sections[0]?.id ?? null;
          }

          return {
            notebooks: nextNotebooks,
            activeSectionId: nextActiveSectionId,
          };
        });
      },

      setActiveSection: (sectionId: string | null) => {
        useUiStore.getState().setActiveGroupId(null);
        useUiStore.getState().clearSelection();
        useUiStore.getState().setEditingId(null);
        set({ activeSectionId: sectionId });
      },

      setPageSettings: (notebookId, sectionId, settings) => set((state) => ({
        notebooks: state.notebooks.map((notebook) => notebook.id === notebookId ? {
          ...notebook,
          sections: notebook.sections.map((section) => section.id === sectionId ? {
            ...section,
            settings: { ...DEFAULT_PAGE_SETTINGS, ...section.settings, ...settings },
          } : section),
        } : notebook),
      })),

      navigateToSection: (notebookId: string, sectionId: string) => {
        useUiStore.getState().setActiveGroupId(null);
        try {
          localStorage.setItem('notebook_last_opened_notebook', notebookId);
        } catch (_) {}
        set({
          activeNotebookId: notebookId,
          activeSectionId: sectionId,
        });
      },

      setViewport: (viewport: Partial<Viewport>) => {
        const { activeNotebookId, activeSectionId } = get();
        if (!activeNotebookId || !activeSectionId) return;

        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId
                      ? { ...sec, viewport: { ...sec.viewport, ...viewport } }
                      : sec
                  ),
                }
              : nb
          ),
        }));
      },

      resetViewport: () => {
        const { activeNotebookId, activeSectionId, notebooks } = get();
        const section = notebooks
          .find((n) => n.id === activeNotebookId)
          ?.sections.find((s) => s.id === activeSectionId);

        const SIDE_PADDING = getCanvasWorkArea().left + 60;
        const toolbarHeight = document.getElementById('board-toolbar')?.offsetHeight ?? 0;
        const TOP_PADDING = Math.max(90, toolbarHeight + 16);

        if (!section || section.elements.length === 0) {
          get().setViewport({ x: SIDE_PADDING, y: TOP_PADDING, zoom: 1 });
          return;
        }

        // Check if an item is currently selected in useUiStore
        const { selectedId, selectedIds } = useUiStore.getState();
        const activeSelectedId = selectedId || selectedIds[0];
        let targetElement: CanvasElement | undefined;
        if (activeSelectedId) {
          targetElement = section.elements.find((el) => el.id === activeSelectedId);
        }

        let targetX = Infinity;
        let targetY = Infinity;

        if (targetElement) {
          if (targetElement.type === 'arrow') {
            targetX = Math.min(targetElement.startX, targetElement.endX);
            targetY = Math.min(targetElement.startY, targetElement.endY);
          } else {
            targetX = targetElement.x;
            targetY = targetElement.y;
          }
        } else {
          for (const el of section.elements) {
            if (el.type === 'arrow') {
              targetX = Math.min(targetX, el.startX, el.endX);
              targetY = Math.min(targetY, el.startY, el.endY);
            } else {
              targetX = Math.min(targetX, el.x);
              targetY = Math.min(targetY, el.y);
            }
          }
        }

        if (!isFinite(targetX) || !isFinite(targetY)) {
          targetX = 0;
          targetY = 0;
        }

        // Align viewport so the top-left corner of the item matches the top-left corner of the viewport with padding
        const targetViewportX = Math.round(SIDE_PADDING - targetX);
        const targetViewportY = Math.round(TOP_PADDING - targetY);

        get().setViewport({ x: targetViewportX, y: targetViewportY, zoom: 1 });
      },

      zoomIn: () => {
        const { activeNotebookId, activeSectionId, notebooks } = get();
        if (!activeNotebookId || !activeSectionId) return;
        const section = notebooks
          .find((n) => n.id === activeNotebookId)
          ?.sections.find((s) => s.id === activeSectionId);
        if (!section) return;

        const { left, width, height } = getCanvasWorkArea();
        const next = calculateTargetZoom(
          left + width / 2,
          height / 2,
          section.viewport.zoom * 1.2,
          section.viewport
        );
        get().setViewport(next);
      },

      zoomOut: () => {
        const { activeNotebookId, activeSectionId, notebooks } = get();
        if (!activeNotebookId || !activeSectionId) return;
        const section = notebooks
          .find((n) => n.id === activeNotebookId)
          ?.sections.find((s) => s.id === activeSectionId);
        if (!section) return;

        const { left, width, height } = getCanvasWorkArea();
        const next = calculateTargetZoom(
          left + width / 2,
          height / 2,
          section.viewport.zoom / 1.2,
          section.viewport
        );
        get().setViewport(next);
      },

      setZoomLevel: (targetZoom: number) => {
        const { activeNotebookId, activeSectionId, notebooks } = get();
        if (!activeNotebookId || !activeSectionId) return;
        const section = notebooks
          .find((n) => n.id === activeNotebookId)
          ?.sections.find((s) => s.id === activeSectionId);
        if (!section) return;

        const { left, width, height } = getCanvasWorkArea();
        const next = calculateTargetZoom(
          left + width / 2,
          height / 2,
          targetZoom,
          section.viewport
        );
        get().setViewport(next);
      },

      addElement: (element: CanvasElement) => {
        const { activeNotebookId, activeSectionId, notebooks, undoStacks } = get();
        if (!activeNotebookId || !activeSectionId) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        const currentStack = undoStacks[activeSectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [activeSectionId]: nextStack },
          redoStacks: { ...state.redoStacks, [activeSectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId ? { ...sec, elements: [...sec.elements, element] } : sec
                  ),
                }
              : nb
          ),
        }));
      },

      addElements: (elements, target) => {
        const { notebooks, undoStacks } = get();
        const activeNotebookId = target?.notebookId ?? get().activeNotebookId;
        const activeSectionId = target?.sectionId ?? get().activeSectionId;
        if (!activeNotebookId || !activeSectionId || elements.length === 0) return false;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return false;

        const currentStack = undoStacks[activeSectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [activeSectionId]: nextStack },
          redoStacks: { ...state.redoStacks, [activeSectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId
                      ? { ...sec, elements: [...sec.elements, ...elements] }
                      : sec
                  ),
                }
              : nb
          ),
        }));
        return true;
      },

      updateElement: (id: string, patch: Partial<CanvasElement>, commitUndo = true) => {
        const { activeNotebookId, activeSectionId, notebooks, undoStacks } = get();
        if (!activeNotebookId || !activeSectionId) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        let nextUndoStacks = undoStacks;
        let nextRedoStacks = get().redoStacks;

        if (commitUndo) {
          const currentStack = undoStacks[activeSectionId] || [];
          nextUndoStacks = {
            ...undoStacks,
            [activeSectionId]: [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS),
          };
          nextRedoStacks = { ...nextRedoStacks, [activeSectionId]: [] };
        }

        set((state) => ({
          undoStacks: nextUndoStacks,
          redoStacks: nextRedoStacks,
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId
                      ? {
                          ...sec,
                          elements: reconcileSectionConnectors(
                            sec.elements.map((el) =>
                              el.id === id ? ({ ...el, ...patch } as CanvasElement) : el
                            )
                          ),
                        }
                      : sec
                  ),
                }
              : nb
          ),
        }));
      },

      updateElementsBatch: (updates, commitUndo = false) => {
        const { activeNotebookId, activeSectionId, notebooks, undoStacks } = get();
        if (!activeNotebookId || !activeSectionId || updates.length === 0) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);
        if (!currentSection) return;

        const patchMap = new Map(updates.map((u) => [u.id, u.patch]));
        let nextUndoStacks = undoStacks;
        let nextRedoStacks = get().redoStacks;

        if (commitUndo) {
          const currentStack = undoStacks[activeSectionId] || [];
          nextUndoStacks = {
            ...undoStacks,
            [activeSectionId]: [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS),
          };
          nextRedoStacks = { ...nextRedoStacks, [activeSectionId]: [] };
        }

        set((state) => ({
          undoStacks: nextUndoStacks,
          redoStacks: nextRedoStacks,
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId
                      ? {
                          ...sec,
                          elements: reconcileSectionConnectors(
                            sec.elements.map((el) => {
                              const patch = patchMap.get(el.id);
                              return patch ? ({ ...el, ...patch } as CanvasElement) : el;
                            })
                          ),
                        }
                      : sec
                  ),
                }
              : nb
          ),
        }));
      },

      groupElements: (ids, activeGroupId = null) => {
        const { activeNotebookId, activeSectionId, notebooks, undoStacks } = get();
        if (!activeNotebookId || !activeSectionId || ids.length < 2) return null;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);
        if (!currentSection) return null;

        const { elements: nextElements, groupId } = groupElementsInList(
          currentSection.elements,
          ids,
          activeGroupId
        );
        if (!groupId) return null;

        const currentStack = undoStacks[activeSectionId] || [];
        const nextUndoStacks = {
          ...undoStacks,
          [activeSectionId]: [...currentStack, currentSection.elements].slice(-MAX_UNDO_STEPS),
        };

        set((state) => ({
          undoStacks: nextUndoStacks,
          redoStacks: { ...state.redoStacks, [activeSectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId ? { ...sec, elements: nextElements } : sec
                  ),
                }
              : nb
          ),
        }));
        return groupId;
      },

      ungroupElements: (ids, activeGroupId = null) => {
        const { activeNotebookId, activeSectionId, notebooks, undoStacks } = get();
        if (!activeNotebookId || !activeSectionId || ids.length === 0) return [];

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);
        if (!currentSection) return [];

        const { elements: nextElements, ungroupedGroupIds } = ungroupElementsInList(
          currentSection.elements,
          ids,
          activeGroupId
        );
        if (ungroupedGroupIds.length === 0) return [];

        const currentStack = undoStacks[activeSectionId] || [];
        const nextUndoStacks = {
          ...undoStacks,
          [activeSectionId]: [...currentStack, currentSection.elements].slice(-MAX_UNDO_STEPS),
        };

        set((state) => ({
          undoStacks: nextUndoStacks,
          redoStacks: { ...state.redoStacks, [activeSectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId ? { ...sec, elements: nextElements } : sec
                  ),
                }
              : nb
          ),
        }));
        return ungroupedGroupIds;
      },

      setElementsLocked: (ids: string[], isLocked: boolean) => {
        const { activeNotebookId, activeSectionId, notebooks, undoStacks } = get();
        if (!activeNotebookId || !activeSectionId || ids.length === 0) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        const idSet = new Set(ids);
        const hasChange = currentSection.elements.some(
          (el) => idSet.has(el.id) && (el.type === 'image' || el.type === 'pdf-page') && el.isLocked !== isLocked
        );
        if (!hasChange) return;

        const currentStack = undoStacks[activeSectionId] || [];
        const nextUndoStacks = {
          ...undoStacks,
          [activeSectionId]: [...currentStack, currentSection.elements].slice(-MAX_UNDO_STEPS),
        };

        set((state) => ({
          undoStacks: nextUndoStacks,
          redoStacks: { ...state.redoStacks, [activeSectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId
                      ? {
                          ...sec,
                          elements: sec.elements.map((el) =>
                            idSet.has(el.id) && (el.type === 'image' || el.type === 'pdf-page')
                              ? { ...el, isLocked }
                              : el
                          ),
                        }
                      : sec
                  ),
                }
              : nb
          ),
        }));
      },

      moveElement: (id: string, x: number, y: number, commitUndo = false) => {
        const { activeNotebookId, activeSectionId, notebooks } = get();
        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);
        const el = currentSection?.elements.find((item) => item.id === id);
        if (el?.type === 'arrow') {
          const dx = x - el.x;
          const dy = y - el.y;
          get().moveElements([id], dx, dy, commitUndo);
          return;
        }
        get().updateElement(id, { x, y } as Partial<CanvasElement>, commitUndo);
      },

      moveElements: (ids: string[], dx: number, dy: number, commitUndo = false) => {
        const { activeNotebookId, activeSectionId, notebooks, undoStacks } = get();
        if (!activeNotebookId || !activeSectionId || ids.length === 0 || (dx === 0 && dy === 0)) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        const idSet = new Set(ids);
        let nextUndoStacks = undoStacks;
        let nextRedoStacks = get().redoStacks;

        if (commitUndo) {
          const currentStack = undoStacks[activeSectionId] || [];
          nextUndoStacks = {
            ...undoStacks,
            [activeSectionId]: [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS),
          };
          nextRedoStacks = { ...nextRedoStacks, [activeSectionId]: [] };
        }

        set((state) => ({
          undoStacks: nextUndoStacks,
          redoStacks: nextRedoStacks,
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId
                      ? {
                          ...sec,
                          elements: reconcileSectionConnectors(
                            sec.elements.map((el) => {
                              if (!idSet.has(el.id) || ('isLocked' in el && el.isLocked)) return el;
                              if (el.type === 'arrow') {
                                const nextStartX = el.startX + dx;
                                const nextStartY = el.startY + dy;
                                const nextEndX = el.endX + dx;
                                const nextEndY = el.endY + dy;
                                const startTargetInMove = Boolean(
                                  el.startBinding && idSet.has(el.startBinding.elementId)
                                );
                                const endTargetInMove = Boolean(
                                  el.endBinding && idSet.has(el.endBinding.elementId)
                                );
                                // If the user dragged the arrow itself without moving any connected object,
                                // detach bindings so the arrow relocates freely to its dragged position.
                                const detachBoth =
                                  (el.startBinding || el.endBinding) &&
                                  !startTargetInMove &&
                                  !endTargetInMove;
                                return {
                                  ...el,
                                  startX: nextStartX,
                                  startY: nextStartY,
                                  endX: nextEndX,
                                  endY: nextEndY,
                                  x: Math.min(nextStartX, nextEndX),
                                  y: Math.min(nextStartY, nextEndY),
                                  ...(detachBoth ? { startBinding: null, endBinding: null } : {}),
                                };
                              }
                              return {
                                ...el,
                                x: el.x + dx,
                                y: el.y + dy,
                              };
                            })
                          ),
                        }
                      : sec
                  ),
                }
              : nb
          ),
        }));
      },

      reconcileConnectors: () => {
        const { activeNotebookId, activeSectionId, notebooks } = get();
        if (!activeNotebookId || !activeSectionId) return;
        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);
        if (!currentSection) return;
        const reconciled = reconcileSectionConnectors(currentSection.elements);
        if (reconciled === currentSection.elements) return;

        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId ? { ...sec, elements: reconciled } : sec
                  ),
                }
              : nb
          ),
        }));
      },

      deleteElements: async (ids: string[]) => {
        const { activeNotebookId, activeSectionId, notebooks, undoStacks } = get();
        if (!activeNotebookId || !activeSectionId || ids.length === 0) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        const idSet = new Set(ids);
        // NOTE: We intentionally do NOT delete image blobs from IDB here.
        // Undo may restore these elements, and blobs must still be available.
        // Orphaned blobs are cleaned up by collectGarbage() on next app start.

        const currentStack = undoStacks[activeSectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS);
        const remaining = reconcileSectionConnectors(
          normalizeSectionGroups(
            currentSection.elements.filter((el) => !idSet.has(el.id))
          )
        );

        set((state) => ({
          undoStacks: { ...state.undoStacks, [activeSectionId]: nextStack },
          redoStacks: { ...state.redoStacks, [activeSectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId
                      ? {
                          ...sec,
                          elements: remaining,
                        }
                      : sec
                  ),
                }
              : nb
          ),
        }));

        const { activeGroupId, setActiveGroupId } = useUiStore.getState();
        if (activeGroupId && !remaining.some((el) => isElementInGroup(el, activeGroupId))) {
          setActiveGroupId(null);
        }
      },

      deleteElement: async (id: string) => {
        await get().deleteElements([id]);
      },

      clearCanvas: async () => {
        const { activeNotebookId, activeSectionId, notebooks, undoStacks } = get();
        if (!activeNotebookId || !activeSectionId) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        // NOTE: We intentionally do NOT delete image blobs from IDB here.
        // Undo may restore these elements, and blobs must still be available.
        // Orphaned blobs are cleaned up by collectGarbage() on next app start.

        const currentStack = undoStacks[activeSectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [activeSectionId]: nextStack },
          redoStacks: { ...state.redoStacks, [activeSectionId]: [] },
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId
                      ? {
                          ...sec,
                          elements: [],
                          ...(sec.kind === 'a4-pages'
                            ? { a4Pages: [getResolvedA4Pages(sec)[0]] }
                            : {}),
                        }
                      : sec
                  ),
                }
              : nb
          ),
        }));
        useUiStore.getState().setActiveGroupId(null);
        useUiStore.getState().clearSelection();
      },

      commitUndoSnapshot: (elementsSnapshot?: CanvasElement[]) => {
        const { activeNotebookId, activeSectionId, notebooks, undoStacks } = get();
        if (!activeNotebookId || !activeSectionId) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        const currentStack = undoStacks[activeSectionId] || [];
        const nextStack = [
          ...currentStack,
          createUndoSnapshot(currentSection, elementsSnapshot),
        ].slice(-MAX_UNDO_STEPS);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [activeSectionId]: nextStack },
          redoStacks: { ...state.redoStacks, [activeSectionId]: [] },
        }));
      },

      undo: () => {
        const { activeNotebookId, activeSectionId, notebooks, undoStacks, redoStacks } = get();
        if (!activeNotebookId || !activeSectionId) return;

        const stack = undoStacks[activeSectionId];
        if (!stack || stack.length === 0) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        const previousEntry = stack[stack.length - 1];
        const nextUndoStack = stack.slice(0, -1);

        const currentRedoStack = redoStacks[activeSectionId] || [];
        const nextRedoStack = [...currentRedoStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS);
        const restoredElements = snapshotElements(previousEntry);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [activeSectionId]: nextUndoStack },
          redoStacks: { ...state.redoStacks, [activeSectionId]: nextRedoStack },
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId ? applyUndoSnapshot(sec, previousEntry) : sec
                  ),
                }
              : nb
          ),
        }));
        const { activeGroupId, setActiveGroupId } = useUiStore.getState();
        if (activeGroupId && !restoredElements.some((el) => isElementInGroup(el, activeGroupId))) {
          setActiveGroupId(null);
        }
      },

      redo: () => {
        const { activeNotebookId, activeSectionId, notebooks, undoStacks, redoStacks } = get();
        if (!activeNotebookId || !activeSectionId) return;

        const stack = redoStacks[activeSectionId];
        if (!stack || stack.length === 0) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        const nextEntry = stack[stack.length - 1];
        const nextRedoStack = stack.slice(0, -1);

        const currentUndoStack = undoStacks[activeSectionId] || [];
        const nextUndoStack = [...currentUndoStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS);
        const restoredElements = snapshotElements(nextEntry);

        set((state) => ({
          undoStacks: { ...state.undoStacks, [activeSectionId]: nextUndoStack },
          redoStacks: { ...state.redoStacks, [activeSectionId]: nextRedoStack },
          notebooks: state.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId ? applyUndoSnapshot(sec, nextEntry) : sec
                  ),
                }
              : nb
          ),
        }));
        const { activeGroupId, setActiveGroupId } = useUiStore.getState();
        if (activeGroupId && !restoredElements.some((el) => isElementInGroup(el, activeGroupId))) {
          setActiveGroupId(null);
        }
      },

      setNotebooks: (notebooks: Notebook[]) => {
        set({
          notebooks,
          activeNotebookId: notebooks[0]?.id ?? null,
          activeSectionId: notebooks[0]?.sections[0]?.id ?? null,
        });
      },

      /** Adds an imported notebook, opens it immediately, and persists it. */
      addNotebook: (notebook: Notebook) => {
        const nextNotebooks = [notebook, ...get().notebooks.filter((nb) => nb.id !== notebook.id)];
        try {
          localStorage.setItem('notebook_last_opened_notebook', notebook.id);
        } catch (_) {}
        set({
          notebooks: nextNotebooks,
          activeNotebookId: notebook.id,
          activeSectionId: notebook.sections[0]?.id ?? null,
        });
        saveNotebookToDisk(notebook).catch(console.error);
      },

      hydrateFromDisk: async () => {
        // Browser mode has no Documents directory; localStorage is its only
        // notebook metadata store and must not be replaced by an empty scan.
        if (!isTauriEnvironment()) return true;
        try {
          const diskNotebooks = await loadNotebooksFromDisk();
          const organization = await loadWorkspaceOrganization();

          // Disk is the source of truth — use exactly what is on disk.
          // This ensures deleted notebooks (whose folders were removed) never reappear.
          const notebooksToLoad = diskNotebooks.filter((notebook) => !notebook.trashedAt);

          // Restore the last active notebook/section selection
          let nextActiveId = get().activeNotebookId;
          if (!nextActiveId && typeof localStorage !== 'undefined') {
            nextActiveId = localStorage.getItem('notebook_last_opened_notebook');
          }
          let activeNb = notebooksToLoad.find((n) => n.id === nextActiveId);

          if (!activeNb && notebooksToLoad.length > 0) {
            const sorted = [...notebooksToLoad].sort(
              (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
            );
            activeNb = sorted[0];
            nextActiveId = activeNb?.id ?? null;
          } else if (!activeNb) {
            nextActiveId = null;
          }

          if (nextActiveId) {
            try {
              localStorage.setItem('notebook_last_opened_notebook', nextActiveId);
            } catch (_) {}
          }

          const activeSecId =
            activeNb && get().activeSectionId && activeNb.sections.some((s) => s.id === get().activeSectionId)
              ? get().activeSectionId
              : (activeNb?.sections[0]?.id ?? null);

          setMetadataWritesEnabled(true);
          set({
            notebooks: notebooksToLoad,
            trashedNotebooks: diskNotebooks.filter((notebook) => notebook.trashedAt),
            folders: organization?.folders ?? [],
            tags: organization?.tags ?? [],
            expandedGroups: organization?.expandedGroups ?? get().expandedGroups,
            activeNotebookId: nextActiveId,
            activeSectionId: activeSecId,
          });
          return true;
        } catch (err) {
          setMetadataWritesEnabled(false);
          console.warn('[STORAGE] hydrateFromDisk failed:', err);
          return false;
        }
      },
    }),
    {
      name: 'notebook-v1',
      storage: notebookBackup,
      version: SCHEMA_VERSION,
      partialize: (s) => ({
        notebooks: s.notebooks,
        trashedNotebooks: s.trashedNotebooks,
        folders: s.folders,
        tags: s.tags,
        expandedGroups: s.expandedGroups,
        activeNotebookId: s.activeNotebookId,
        activeSectionId: s.activeSectionId,
      }),
      migrate: (persisted) => {
        const state = persisted as Partial<Pick<NotesState, 'notebooks' | 'trashedNotebooks' | 'folders' |
          'tags' | 'expandedGroups' | 'activeNotebookId' | 'activeSectionId'>> | undefined;
        return {
          notebooks: [],
          activeNotebookId: null,
          activeSectionId: null,
          trashedNotebooks: [],
          folders: [],
          tags: [],
          expandedGroups: { favorites: true },
          ...state,
        };
      },
      onRehydrateStorage: () => (state, error) => {
        if (error) {
          console.error('[STORAGE] Persist rehydration error:', error);
          return;
        }

        if (state) {
          // Ensure active notebook is restored on startup
          let targetId = state.activeNotebookId;
          if (!targetId && typeof localStorage !== 'undefined') {
            targetId = localStorage.getItem('notebook_last_opened_notebook');
          }
          let currentNb = state.notebooks.find((nb) => nb.id === targetId);
          if (!currentNb && state.notebooks.length > 0) {
            const sorted = [...state.notebooks].sort(
              (a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0)
            );
            currentNb = sorted[0];
            state.activeNotebookId = currentNb.id;
            state.activeSectionId = currentNb.sections[0]?.id ?? null;
          } else if (currentNb) {
            state.activeNotebookId = currentNb.id;
            const hasSec = currentNb.sections.some((s) => s.id === state.activeSectionId);
            if (!hasSec && currentNb.sections.length > 0) {
              state.activeSectionId = currentNb.sections[0].id;
            }
          }
        }
      },
    }
  )
);

// Debounce writes while editing or moving the canvas.
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;

export async function flushNotebookStorage(): Promise<boolean> {
  if (autoSaveTimer) clearTimeout(autoSaveTimer);
  autoSaveTimer = null;
  flushNotebookBackup();
  if (!isTauriEnvironment()) return true;
  const { notebooks, folders, tags, expandedGroups } = useNotesStore.getState();
  const results = await Promise.all([
    saveNotebooksToDisk(notebooks),
    saveWorkspaceOrganization({ folders, tags, expandedGroups }),
  ]);
  return results.every(Boolean);
}

useNotesStore.subscribe((state, previous) => {
  if (!isTauriEnvironment()) return;
  if (state.folders === previous.folders && state.tags === previous.tags &&
      state.expandedGroups === previous.expandedGroups && state.notebooks === previous.notebooks) return;
  if (autoSaveTimer) clearTimeout(autoSaveTimer);
  autoSaveTimer = setTimeout(() => {
    void flushNotebookStorage().catch((error) => console.warn('[STORAGE] Autosave failed:', error));
  }, 350);
});

// Selector helpers
export const useActiveNotebook = () =>
  useNotesStore((state) =>
    state.notebooks.find((nb) => nb.id === state.activeNotebookId)
  );

export const useActiveSection = () =>
  useNotesStore((state) => {
    const activeNb = state.notebooks.find((nb) => nb.id === state.activeNotebookId);
    return activeNb?.sections.find((sec) => sec.id === state.activeSectionId);
  });
