import { backlinkIndex } from '../utils/backlinkIndex';
import { create } from 'zustand';
import { persist, type PersistStorage, type StorageValue } from 'zustand/middleware';
import {
  type A4DocumentConfig,
  type A4Orientation,
  type A4PageMeta,
  type A4PageStyle,
  type CanvasElement,
  type DocumentConfig,
  type EditorWorkspaceLayout,
  type FolderColor,
  type InkElement,
  type MarkdownDocumentConfig,
  type Notebook,
  type NotebookResource,
  type PageSettings,
  type PaneDropZone,
  DEFAULT_A4_CONFIG,
  DEFAULT_MARKDOWN_CONFIG,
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
  EMPTY_EDITOR_LAYOUT,
  activateTabInLayout,
  closeOtherTabsInLayout,
  closePaneInLayout,
  closeTabInLayout,
  findLeaf,
  getActiveLeaf,
  getActiveTab,
  getAllLeaves,
  movePaneToSplitInLayout,
  moveTabToPaneInLayout,
  moveTabToSplitInLayout,
  openSectionInPane,
  reconcileEditorLayout,
  resolveActiveSelection,
  setSplitSizesInLayout,
  splitPaneWithSection,
  updateTabInLayout,
} from '../utils/editorLayout.ts';
import {
  saveNotebooksToDisk,
  saveNotebookToDisk,
  loadNotebooksFromDisk,
  syncNotebookFoldersFromDisk,
  deleteNotebookFromDisk,
  getNotebookFolderName,
  saveImageToDisk,
  saveMarkdownFileToDisk,
  deleteMarkdownFileFromDisk,
  renameMarkdownFileOnDisk,
  deleteDocumentFileFromDisk,
  setNotebookTrashed,
  allowNotebookWrites,
  isTauriEnvironment,
  setMetadataWritesEnabled,
  sanitizeFolderName,
  loadWorkspaceOrganization,
  saveWorkspaceOrganization,
} from '../services/storageService.ts';
import { useUiStore } from './useUiStore.ts';
import { deleteCachedPageImage, getPageBlob } from './imageStore';
import { buildMarkdownFileName } from '../utils/markdownFile.ts';
import {
  moveSectionGroup as moveSectionGroupInTree,
  moveSectionToGroup,
  removeSectionGroupFromList,
  type SectionDropTarget,
} from '../utils/sectionGroups.ts';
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
export const FLUSH_WORKSPACE_EDITS_EVENT = 'notebook-flush-workspace-edits';
const notebooksBeingTrashed = new Set<string>();
let trashOperationInProgress = false;

export function notebookFileOperationInProgress(): boolean {
  return trashOperationInProgress || notebooksBeingTrashed.size > 0;
}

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
    a4Pages: entry.a4Pages,
    a4Config: entry.a4Config,
  };
}

// Re-enter the operation after confirmation so it reads the latest section and undo stack.
let approvedRemoval = false;
function guardReferences(books: Notebook[], ids: Set<string>, proceed: () => unknown, sections: string[] = []) {
  if (approvedRemoval || (!ids.size && !sections.length)) return false;
  backlinkIndex.syncNotebooks(books);
  const affected = new Set<string>();
  const check = (sectionId: string, elementId?: string) => {
    for (const group of backlinkIndex.getIncomingBacklinks(sectionId, elementId)) {
      for (const ref of group.occurrences) if (!ids.has(ref.sourceElementId)) affected.add(ref.sourceElementId);
    }
  };
  ids.forEach(id => check('', id));
  sections.forEach(id => check(id));
  if (!affected.size) return false;
  window.dispatchEvent(new CustomEvent('notebook-confirm-references', { detail: {
    count:affected.size, proceed:() => {
      approvedRemoval = true;
      try { return proceed(); } finally { approvedRemoval = false; }
    },
  } }));
  return true;
}

export interface StoreSectionTarget {
  notebookId?: string;
  sectionId?: string;
  paneId?: string;
  tabId?: string;
}

function resolveSectionTarget(state: NotesState, target?: StoreSectionTarget): {
  notebookId: string | null;
  sectionId: string | null;
  paneId: string | null;
  tabId: string | null;
} {
  if (target?.paneId) {
    const leaf = findLeaf(state.editorLayout.root, target.paneId);
    const tab = target.tabId ? leaf?.tabs.find((t) => t.id === target.tabId) : getActiveTab(leaf);
    if (tab && (!target.sectionId || tab.sectionId === target.sectionId) &&
        (!target.notebookId || tab.notebookId === target.notebookId)) {
      return {
        notebookId: target.notebookId ?? tab.notebookId,
        sectionId: target.sectionId ?? tab.sectionId,
        paneId: leaf?.id ?? target.paneId,
        tabId: tab.id,
      };
    }
  }
  if (target?.notebookId && target?.sectionId) {
    const activeLeaf = getActiveLeaf(state.editorLayout);
    const activeTab = getActiveTab(activeLeaf);
    return {
      notebookId: target.notebookId,
      sectionId: target.sectionId,
      paneId: target.paneId ?? activeLeaf?.id ?? null,
      tabId:
        target.tabId ??
        (activeTab?.notebookId === target.notebookId && activeTab?.sectionId === target.sectionId
          ? activeTab.id
          : null),
    };
  }
  if (target?.sectionId) {
    const foundNb = state.notebooks.find((nb) =>
      nb.sections.some((sec) => sec.id === target.sectionId)
    );
    return {
      notebookId: target.notebookId ?? foundNb?.id ?? state.activeNotebookId,
      sectionId: target.sectionId,
      paneId: target.paneId ?? state.editorLayout.activePaneId,
      tabId: target.tabId ?? null,
    };
  }
  if (target?.paneId || target?.tabId || target?.notebookId) {
    return { notebookId: null, sectionId: null, paneId: null, tabId: null };
  }
  const active = resolveActiveSelection(state.editorLayout);
  if (active.activeNotebookId && active.activeSectionId) {
    return {
      notebookId: active.activeNotebookId,
      sectionId: active.activeSectionId,
      paneId: active.activePaneId,
      tabId: active.activeTab?.id ?? null,
    };
  }
  return {
    notebookId: state.activeNotebookId,
    sectionId: state.activeSectionId,
    paneId: state.editorLayout.activePaneId,
    tabId: null,
  };
}

function syncLayoutUpdate(
  nextLayout: EditorWorkspaceLayout,
  keepWorkspaceClosed = false
): {
  editorLayout: EditorWorkspaceLayout;
  activeNotebookId?: string | null;
  activeSectionId?: string | null;
} {
  const resolved = resolveActiveSelection(nextLayout);
  useUiStore.getState().syncActivePane(resolved.activePaneId);
  if (keepWorkspaceClosed) {
    return { editorLayout: nextLayout };
  }
  return {
    editorLayout: nextLayout,
    activeNotebookId: resolved.activeNotebookId,
    activeSectionId: resolved.activeSectionId,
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
  editorLayout: EditorWorkspaceLayout;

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
  setSectionScrollState: (sectionId: string, scrollTop: number, activePageId?: string, target?: StoreSectionTarget) => void;
  setSectionFitMode: (sectionId: string, fitMode: NonNullable<A4DocumentConfig['fitMode']>, target?: StoreSectionTarget) => void;
  updateA4Config: (notebookId: string, sectionId: string, patch: Partial<A4DocumentConfig>) => void;
  updateMarkdownConfig: (
    notebookId: string,
    sectionId: string,
    patch: Partial<MarkdownDocumentConfig>
  ) => void;
  updateDocumentConfig: (
    notebookId: string,
    sectionId: string,
    patch: Partial<DocumentConfig>
  ) => void;
  updateA4PageMeta: (notebookId: string, sectionId: string, pageIndex: number, patch: Partial<A4PageMeta>) => void;
  insertA4Page: (sectionId: string, afterIndex: number, meta?: Partial<A4PageMeta>, target?: StoreSectionTarget) => string | null;
  duplicateA4Page: (sectionId: string, pageIndex: number, target?: StoreSectionTarget) => string | null;
  deleteA4Page: (sectionId: string, pageIndex: number, target?: StoreSectionTarget) => void;
  reorderA4Page: (sectionId: string, fromIndex: number, toIndex: number, target?: StoreSectionTarget) => void;
  importA4PagesWithElements: (
    target: { notebookId: string; sectionId: string },
    nextPages: A4PageMeta[],
    addedElements: CanvasElement[]
  ) => boolean;
  renameSection: (notebookId: string, sectionId: string, name: string) => void;
  moveSection: (notebookId: string, sectionId: string, target: SectionDropTarget) => void;
  createSectionGroup: (notebookId: string, name: string, sectionId?: string, parentId?: string) => void;
  updateSectionGroup: (notebookId: string, groupId: string, patch: Partial<Pick<SectionGroup, 'name' | 'collapsed' | 'parentId'>>) => void;
  moveSectionGroup: (notebookId: string, groupId: string, parentId?: string) => void;
  removeSectionGroup: (notebookId: string, groupId: string) => void;
  setSectionGroup: (notebookId: string, sectionId: string, groupId?: string) => void;
  deleteSection: (notebookId: string, sectionId: string) => Promise<void>;
  setActiveSection: (sectionId: string | null) => void;
  setPageSettings: (notebookId: string, sectionId: string, settings: Partial<PageSettings>) => void;
  navigateToSection: (notebookId: string, sectionId: string) => void;

  // Split-view workspace layout actions
  setActivePane: (paneId: string) => void;
  activateTabInPane: (paneId: string, tabId: string) => void;
  openSectionInActivePane: (notebookId: string, sectionId: string) => void;
  openSectionInSplit: (
    notebookId: string,
    sectionId: string,
    direction: 'left' | 'right' | 'top' | 'bottom',
    targetPaneId?: string | null
  ) => void;
  closeTab: (paneId: string, tabId: string) => void;
  closeOtherTabs: (paneId: string, tabId: string) => void;
  closePane: (paneId: string) => void;
  toggleMaximizePane: (paneId?: string | null) => void;
  focusRelativePane: (delta: 1 | -1) => void;
  moveTabToPane: (sourcePaneId: string, tabId: string, targetPaneId: string, targetIndex?: number) => void;
  moveTabToSplit: (sourcePaneId: string, tabId: string, targetPaneId: string, zone: PaneDropZone) => void;
  movePaneToSplit: (sourcePaneId: string, targetPaneId: string, zone: PaneDropZone) => void;
  setSplitSizes: (splitId: string, sizes: number[]) => void;
  setPaneTabViewport: (paneId: string, tabId: string, viewport: Partial<Viewport>) => void;
  setPaneTabScrollState: (paneId: string, tabId: string, scrollTop: number, activePageId?: string) => void;
  setPaneTabFitMode: (paneId: string, tabId: string, fitMode: NonNullable<A4DocumentConfig['fitMode']>) => void;

  setViewport: (viewport: Partial<Viewport>, target?: StoreSectionTarget) => void;
  resetViewport: (target?: StoreSectionTarget) => void;
  zoomIn: (target?: StoreSectionTarget) => void;
  zoomOut: (target?: StoreSectionTarget) => void;
  setZoomLevel: (zoom: number, target?: StoreSectionTarget) => void;

  addElement: (element: CanvasElement, target?: StoreSectionTarget) => void;
  addElements: (elements: CanvasElement[], target?: StoreSectionTarget, replace?: CanvasElement) => boolean;
  replaceInkStrokes: (changes: ReadonlyMap<InkElement, readonly InkElement[]>, target: StoreSectionTarget) => boolean;
  updateElement: (id: string, patch: Partial<CanvasElement>, commitUndo?: boolean, target?: StoreSectionTarget) => void;
  updateElementsBatch: (updates: Array<{ id: string; patch: Partial<CanvasElement> }>, commitUndo?: boolean, target?: StoreSectionTarget) => void;
  groupElements: (ids: string[], activeGroupId?: string | null, target?: StoreSectionTarget) => string | null;
  ungroupElements: (ids: string[], activeGroupId?: string | null, target?: StoreSectionTarget) => string[];
  setElementsLocked: (ids: string[], isLocked: boolean, target?: StoreSectionTarget) => void;
  moveElement: (id: string, x: number, y: number, commitUndo?: boolean, target?: StoreSectionTarget) => void;
  moveElements: (ids: string[], dx: number, dy: number, commitUndo?: boolean, target?: StoreSectionTarget) => void;
  reconcileConnectors: (target?: StoreSectionTarget) => void;
  deleteElement: (id: string, target?: StoreSectionTarget) => Promise<void>;
  deleteElements: (ids: string[], target?: StoreSectionTarget) => Promise<void>;
  clearCanvas: (target?: StoreSectionTarget) => Promise<void>;

  commitUndoSnapshot: (elementsSnapshot?: CanvasElement[], target?: StoreSectionTarget) => void;
  undo: (target?: StoreSectionTarget) => void;
  redo: (target?: StoreSectionTarget) => void;

  // Import / Export helper
  setNotebooks: (notebooks: Notebook[]) => void;
  addNotebook: (notebook: Notebook) => void;
  setExpandedGroup: (id: string, expanded: boolean) => void;
  toggleSectionFavorite: (notebookId: string, sectionId: string) => void;
  toggleNoteFlag: (notebookId: string, sectionId: string, elementId: string, flag: 'favorite' | 'pinned') => void;
  hydrateFromDisk: (changedNotebook?: string) => Promise<boolean>;
  syncDiskFolders: () => Promise<void>;
}

type PersistedNotebookState = Pick<NotesState, 'notebooks' | 'trashedNotebooks' | 'folders' | 'tags' |
  'expandedGroups' | 'activeNotebookId' | 'activeSectionId' | 'editorLayout'>;

let pendingBackup: { key: string; value: StorageValue<PersistedNotebookState> } | undefined;
let backupTimer: ReturnType<typeof setTimeout> | undefined;
let backupErrorReported = false;
let backupReadFailed = false;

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
    if (!item) return null;
    const parsed = JSON.parse(item) as StorageValue<PersistedNotebookState> | null;
    if (!parsed?.state || !Array.isArray(parsed.state.notebooks) ||
        (parsed.version !== undefined && parsed.version > SCHEMA_VERSION)) {
      throw new Error('Invalid or unsupported browser notebook storage');
    }
    return parsed;
  },
  setItem: (key, value) => {
    // Desktop Tauri persists authoritatively to ~/Documents/Notebook; skip expensive
    // main-thread JSON.stringify backups to localStorage during every pan/zoom/edit.
    if (backupReadFailed || isTauriEnvironment()) return;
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

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    window.dispatchEvent(new Event(FLUSH_WORKSPACE_EDITS_EVENT));
    flushNotebookBackup();
  });
}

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
        if (element.type === 'pdf-page' && element.textKey) keys.add(element.textKey);
        if (element.type === 'audio') keys.add(element.audioKey);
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
      editorLayout: EMPTY_EDITOR_LAYOUT,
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
        const nextLayout = openSectionInPane(
          get().editorLayout,
          get().editorLayout.activePaneId,
          newNotebook.id,
          initialSection
        );
        set({
          notebooks: nextNbs,
          ...syncLayoutUpdate(nextLayout),
        });

        saveNotebookToDisk(newNotebook).catch(console.error);

        return newNotebook;
      },

      deleteNotebook: async (id: string) => {
        if (notebooksBeingTrashed.has(id)) return;
        window.dispatchEvent(new Event(FLUSH_WORKSPACE_EDITS_EVENT));
        let notebook = get().notebooks.find((nb) => nb.id === id);
        if (!notebook) return;
        if (guardReferences(get().notebooks, new Set(notebook.sections.flatMap(s => s.elements.map(el => el.id))),
          () => get().deleteNotebook(id), notebook.sections.map(s => s.id))) return;
        const trashedAt = Date.now();
        notebooksBeingTrashed.add(id);
        try {
          let trashed: Notebook;
          // Edits and imports can finish while the disk write is pending.
          // Commit the state change only after the latest snapshot is on disk.
          for (;;) {
            trashed = { ...notebook, trashedAt };
            if (!(await setNotebookTrashed(trashed))) {
              allowNotebookWrites(id);
              scheduleAutosave();
              return;
            }
            window.dispatchEvent(new Event(FLUSH_WORKSPACE_EDITS_EVENT));
            const latest = get().notebooks.find((nb) => nb.id === id);
            if (!latest) return;
            if (notebook === latest) break;
            notebook = latest;
          }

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

            const nextLayout = reconcileEditorLayout(
              state.editorLayout,
              nextNotebooks,
              nextActiveNotebookId,
              nextActiveSectionId
            );

            return {
              notebooks: nextNotebooks,
              trashedNotebooks: [trashed, ...state.trashedNotebooks],
              ...syncLayoutUpdate(nextLayout, state.activeNotebookId === null && nextActiveNotebookId === null),
            };
          });
          window.dispatchEvent(new CustomEvent('notebook-toast', {
            detail: `Moved “${notebook.name}” to Trash`,
          }));
        } finally {
          notebooksBeingTrashed.delete(id);
        }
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
          const sourceKeys = notebookImageKeys(notebook, state);
          const orphanedKeys = new Set(sourceKeys);
          for (const other of [...state.notebooks, ...state.trashedNotebooks]) {
            if (other.id === id) continue;
            for (const key of notebookImageKeys(other, state)) {
              if (!sourceKeys.has(key)) continue;
              orphanedKeys.delete(key);
              if (!isTauriEnvironment()) continue;
              // A pasted image may still have its only disk copy in the folder being removed.
              const blob = await getPageBlob(key);
              if (!blob || !(await saveImageToDisk(key, blob, getNotebookFolderName(other), other.id))) return false;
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
          const cleanup = await Promise.allSettled([
            ...[...orphanedKeys].map(deleteCachedPageImage),
            ...notebook.sections.flatMap((sec) => {
              const jobs: Promise<unknown>[] = [];
              if (sec.kind === 'markdown') {
                jobs.push(
                  import('../services/markdownStorage')
                    .then((mod) => {
                      mod.invalidateMarkdownCache(sec.id);
                      if (!isTauriEnvironment()) {
                        return mod.deleteMarkdownContent(
                          getNotebookFolderName(notebook),
                          sec.id,
                          sec.markdownConfig?.fileName ?? '',
                          notebook.id
                        );
                      }
                    })
                    .catch(() => undefined)
                );
              }
              if (sec.kind === 'document' && !isTauriEnvironment()) {
                jobs.push(
                  import('../services/documentStorage')
                    .then((mod) =>
                      mod.deleteOriginalDocument(
                        getNotebookFolderName(notebook),
                        sec.id,
                        sec.documentConfig?.fileName ?? '',
                        notebook.id
                      )
                    )
                    .catch(() => undefined)
                );
              }
              return jobs;
            }),
          ]);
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
        const state = get();
        const notebook = state.notebooks.find((nb) => nb.id === id);
        if (!notebook) return;

        const reconciled = reconcileEditorLayout(
          state.editorLayout,
          state.notebooks,
          id,
          notebook.sections[0]?.id ?? null
        );
        const activeLeaf = getActiveLeaf(reconciled);
        const activeTab = getActiveTab(activeLeaf);
        if (activeTab && activeTab.notebookId === id) {
          set(syncLayoutUpdate(reconciled));
          return;
        }
        // Check if any pane already has a tab for this notebook
        const leaves = getAllLeaves(reconciled.root);
        for (const leaf of leaves) {
          const match = leaf.tabs.find((t) => t.notebookId === id);
          if (match) {
            const focused = activateTabInLayout(reconciled, leaf.id, match.id);
            set(syncLayoutUpdate(focused));
            return;
          }
        }
        const firstSection = notebook.sections[0];
        if (!firstSection) {
          set({ activeNotebookId: id, activeSectionId: null });
          return;
        }
        const nextLayout = openSectionInPane(
          reconciled,
          reconciled.activePaneId,
          id,
          firstSection
        );
        set(syncLayoutUpdate(nextLayout));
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
          ? { ...notebook, favorite: !notebook.favorite, updatedAt: Date.now() }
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
                  updatedAt: Date.now(),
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
              : {
                  ...nb,
                  updatedAt: Date.now(),
                  resources: (nb.resources ?? []).filter((item) => item.id !== resourceId),
                }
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
        const kind: SectionKind =
          options?.kind === 'a4-pages'
            ? 'a4-pages'
            : options?.kind === 'markdown'
            ? 'markdown'
            : options?.kind === 'document'
            ? 'document'
            : 'canvas';
        const sectionName =
          name?.trim() ||
          (kind === 'markdown' ? 'Untitled Note' : kind === 'document' ? 'Document' : 'New section');
        const firstPageId = kind === 'a4-pages' ? crypto.randomUUID() : undefined;
        const targetNotebook = get().notebooks.find((nb) => nb.id === notebookId);
        const existingMdFiles = new Set(
          (targetNotebook?.sections ?? [])
            .map((s) => s.markdownConfig?.fileName)
            .filter((f): f is string => Boolean(f))
        );
        const markdownFileName =
          kind === 'markdown' ? buildMarkdownFileName(sectionName, existingMdFiles) : undefined;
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
            : kind === 'markdown'
            ? {
                kind: 'markdown' as const,
                markdownConfig: {
                  ...DEFAULT_MARKDOWN_CONFIG,
                  fileName: markdownFileName!,
                },
              }
            : kind === 'document'
            ? {
                kind: 'document' as const,
              }
            : {}),
          name: sectionName,
          viewport: { x: 0, y: 0, zoom: 1 },
          elements: [],
        };

        if (kind === 'markdown' && targetNotebook && markdownFileName) {
          void saveMarkdownFileToDisk?.(
            getNotebookFolderName(targetNotebook),
            markdownFileName,
            '',
            targetNotebook.id
          );
        }

        set((state) => {
          const nextNotebooks = state.notebooks.map((nb) =>
            nb.id === notebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: [...nb.sections, newSection],
                }
              : nb
          );
          const nextLayout = openSectionInPane(
            state.editorLayout,
            state.editorLayout.activePaneId,
            notebookId,
            newSection
          );
          return {
            notebooks: nextNotebooks,
            ...syncLayoutUpdate(nextLayout),
          };
        });

        return newSection;
      },

      setSectionScrollState: (sectionId, scrollTop, activePageId, target) => {
        const resolved = resolveSectionTarget(get(), { ...target, sectionId });
        const notebookId = resolved.notebookId;
        if (!notebookId) return;
        set((state) => ({
          ...(resolved.paneId && resolved.tabId
            ? {
                editorLayout: updateTabInLayout(state.editorLayout, resolved.paneId, resolved.tabId, (tab) => ({
                  ...tab,
                  scrollTop,
                  ...(activePageId !== undefined ? { activePageId } : {}),
                })),
              }
            : {}),
          notebooks: state.notebooks.map((nb) =>
            nb.id !== notebookId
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

      setSectionFitMode: (sectionId, fitMode, target) => {
        const resolved = resolveSectionTarget(get(), { ...target, sectionId });
        const notebookId = resolved.notebookId;
        if (!notebookId) return;
        set((state) => ({
          ...(resolved.paneId && resolved.tabId
            ? {
                editorLayout: updateTabInLayout(state.editorLayout, resolved.paneId, resolved.tabId, (tab) => ({
                  ...tab,
                  fitMode,
                })),
              }
            : {}),
          notebooks: state.notebooks.map((nb) =>
            nb.id !== notebookId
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

      insertA4Page: (sectionId, afterIndex, meta, target) => {
        const state = get();
        const resolved = resolveSectionTarget(state, { ...target, sectionId });
        const notebookId = resolved.notebookId;
        if (!notebookId) return null;
        const { notebooks, undoStacks } = state;
        const section = notebooks.find((n) => n.id === notebookId)?.sections.find((s) => s.id === sectionId);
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

        set((cur) => ({
          undoStacks: { ...cur.undoStacks, [sectionId]: nextStack },
          redoStacks: { ...cur.redoStacks, [sectionId]: [] },
          notebooks: cur.notebooks.map((nb) =>
            nb.id !== notebookId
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

      duplicateA4Page: (sectionId, pageIndex, target) => {
        const state = get();
        const resolved = resolveSectionTarget(state, { ...target, sectionId });
        const notebookId = resolved.notebookId;
        if (!notebookId) return null;
        const { notebooks, undoStacks } = state;
        const section = notebooks.find((n) => n.id === notebookId)?.sections.find((s) => s.id === sectionId);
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

        set((cur) => ({
          undoStacks: { ...cur.undoStacks, [sectionId]: nextStack },
          redoStacks: { ...cur.redoStacks, [sectionId]: [] },
          notebooks: cur.notebooks.map((nb) =>
            nb.id !== notebookId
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

      deleteA4Page: (sectionId, pageIndex, target) => {
        const state = get();
        const resolved = resolveSectionTarget(state, { ...target, sectionId });
        const notebookId = resolved.notebookId;
        if (!notebookId) return;
        const { notebooks, undoStacks } = state;
        const section = notebooks.find((n) => n.id === notebookId)?.sections.find((s) => s.id === sectionId);
        if (!section || section.kind !== 'a4-pages') return;

        const config = getResolvedA4Config(section);
        const pages = getResolvedA4Pages(section);
        const { pages: nextPages, elements: nextElements } = deleteA4PageOp(
          pages,
          section.elements,
          config,
          pageIndex
        );

        const kept = new Set(nextElements.map(el => el.id));
        if (guardReferences(notebooks, new Set(section.elements.filter(el => !kept.has(el.id)).map(el => el.id)),
          () => {
            const latest = get().notebooks.find(n => n.id === notebookId)?.sections.find(s => s.id === sectionId);
            const index = latest && getResolvedA4Pages(latest).findIndex(p => p.id === pages[pageIndex]?.id);
            if (index !== undefined && index >= 0) get().deleteA4Page(sectionId, index, { ...target, notebookId });
          })) return;
        const nextActivePage = nextPages[Math.max(0, Math.min(pageIndex, nextPages.length - 1))]?.id;
        const currentStack = undoStacks[sectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(section)].slice(-MAX_UNDO_STEPS);

        set((cur) => ({
          undoStacks: { ...cur.undoStacks, [sectionId]: nextStack },
          redoStacks: { ...cur.redoStacks, [sectionId]: [] },
          notebooks: cur.notebooks.map((nb) =>
            nb.id !== notebookId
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
        useUiStore.getState().clearSelection(resolved.paneId);
      },

      reorderA4Page: (sectionId, fromIndex, toIndex, target) => {
        const state = get();
        const resolved = resolveSectionTarget(state, { ...target, sectionId });
        const notebookId = resolved.notebookId;
        if (!notebookId) return;
        const { notebooks, undoStacks } = state;
        const section = notebooks.find((n) => n.id === notebookId)?.sections.find((s) => s.id === sectionId);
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

        set((cur) => ({
          undoStacks: { ...cur.undoStacks, [sectionId]: nextStack },
          redoStacks: { ...cur.redoStacks, [sectionId]: [] },
          notebooks: cur.notebooks.map((nb) =>
            nb.id !== notebookId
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
        if (section?.kind !== 'a4-pages') return false;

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

      updateMarkdownConfig: (notebookId, sectionId, patch) => {
        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id === notebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) => {
                    if (sec.id !== sectionId || sec.kind !== 'markdown') return sec;
                    const current = sec.markdownConfig ?? {
                      ...DEFAULT_MARKDOWN_CONFIG,
                      fileName: buildMarkdownFileName(sec.name, new Set()),
                    };
                    return {
                      ...sec,
                      markdownConfig: {
                        ...current,
                        ...patch,
                        fileName: patch.fileName ?? current.fileName,
                      },
                    };
                  }),
                }
              : nb
          ),
        }));
      },

      updateDocumentConfig: (notebookId, sectionId, patch) => {
        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id === notebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) => {
                    if (sec.id !== sectionId || sec.kind !== 'document') return sec;
                    const current = sec.documentConfig;
                    const fileName = patch.fileName ?? current?.fileName;
                    const format = patch.format ?? current?.format;
                    if (!fileName || !format) return sec;
                    return {
                      ...sec,
                      documentConfig: {
                        ...current,
                        ...patch,
                        fileName,
                        format,
                      },
                    };
                  }),
                }
              : nb
          ),
        }));
      },

      renameSection: (notebookId: string, sectionId: string, name: string) => {
        const nb = get().notebooks.find((n) => n.id === notebookId);
        const targetSec = nb?.sections.find((s) => s.id === sectionId);
        const oldFileName = targetSec?.markdownConfig?.fileName;
        let syncBrowserFileName: string | undefined;
        if (nb && targetSec?.kind === 'markdown' && oldFileName) {
          const otherFiles = new Set(
            nb.sections
              .filter((s) => s.id !== sectionId)
              .map((s) => s.markdownConfig?.fileName)
              .filter((f): f is string => Boolean(f))
          );
          const candidate = buildMarkdownFileName(name, otherFiles);
          if (candidate !== oldFileName) {
            if (isTauriEnvironment()) {
              // Update markdownConfig.fileName only after the disk rename actually succeeds.
              void renameMarkdownFileOnDisk?.(
                getNotebookFolderName(nb),
                oldFileName,
                candidate,
                nb.id
              )?.then((ok) => {
                if (!ok) {
                  window.dispatchEvent(
                    new CustomEvent('notebook-toast', {
                      detail: `Renamed section, but kept "${oldFileName}" on disk due to a conflict.`,
                    })
                  );
                  return;
                }
                set((state) => ({
                  notebooks: state.notebooks.map((item) =>
                    item.id === notebookId
                      ? {
                          ...item,
                          updatedAt: Date.now(),
                          sections: item.sections.map((sec) =>
                            sec.id === sectionId &&
                            sec.markdownConfig?.fileName === oldFileName
                              ? {
                                  ...sec,
                                  markdownConfig: { ...sec.markdownConfig, fileName: candidate },
                                }
                              : sec
                          ),
                        }
                      : item
                  ),
                }));
              });
            } else {
              syncBrowserFileName = candidate;
            }
          }
        }
        set((state) => ({
          notebooks: state.notebooks.map((item) =>
            item.id === notebookId
              ? {
                  ...item,
                  updatedAt: Date.now(),
                  sections: item.sections.map((sec) =>
                    sec.id === sectionId
                      ? {
                          ...sec,
                          name,
                          ...(syncBrowserFileName && sec.markdownConfig
                            ? { markdownConfig: { ...sec.markdownConfig, fileName: syncBrowserFileName } }
                            : {}),
                        }
                      : sec
                  ),
                }
              : item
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

      createSectionGroup: (notebookId, name, sectionId, parentId) => {
        const trimmed = name.trim();
        if (!trimmed) return;
        const group = { id: crypto.randomUUID(), name: trimmed, parentId };
        set((state) => ({
          notebooks: state.notebooks.map((notebook) => notebook.id !== notebookId ? notebook : {
            ...notebook,
            updatedAt: Date.now(),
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
          updatedAt: Date.now(),
          sectionGroups: notebook.sectionGroups?.map((group) => group.id !== groupId ? group : {
            ...group,
            name: patch.name?.trim() || group.name,
            collapsed: patch.collapsed ?? group.collapsed,
            parentId: patch.parentId !== undefined ? patch.parentId ?? undefined : group.parentId,
          }),
        }),
      })),

      moveSectionGroup: (notebookId, groupId, parentId) => set((state) => ({
        notebooks: state.notebooks.map((notebook) => {
          if (notebook.id !== notebookId) return notebook;
          const sectionGroups = notebook.sectionGroups ?? [];
          const nextGroups = moveSectionGroupInTree(sectionGroups, groupId, parentId);
          if (nextGroups === sectionGroups) return notebook;
          return { ...notebook, updatedAt: Date.now(), sectionGroups: nextGroups };
        }),
      })),

      removeSectionGroup: (notebookId, groupId) => set((state) => ({
        notebooks: state.notebooks.map((notebook) => {
          if (notebook.id !== notebookId) return notebook;
          const { sections, groups } = removeSectionGroupFromList(
            notebook.sections,
            notebook.sectionGroups ?? [],
            groupId
          );
          return {
            ...notebook,
            updatedAt: Date.now(),
            sectionGroups: groups,
            sections,
          };
        }),
      })),

      setSectionGroup: (notebookId, sectionId, groupId) => set((state) => ({
        notebooks: state.notebooks.map((notebook) => {
          if (notebook.id !== notebookId ||
              (groupId && !notebook.sectionGroups?.some((group) => group.id === groupId))) return notebook;
          return {
            ...notebook,
            updatedAt: Date.now(),
            sections: notebook.sections.map((section) =>
              section.id === sectionId ? { ...section, groupId } : section
            ),
          };
        }),
      })),

      deleteSection: async (notebookId: string, sectionId: string) => {
        const nb = get().notebooks.find(n => n.id === notebookId);
        const section = nb?.sections.find(s => s.id === sectionId);
        if (guardReferences(get().notebooks, new Set(section?.elements.map(el => el.id)),
          () => get().deleteSection(notebookId, sectionId), [sectionId])) return;
        if (nb && section?.kind === 'markdown' && section.markdownConfig?.fileName) {
          void deleteMarkdownFileFromDisk?.(
            getNotebookFolderName(nb),
            section.markdownConfig.fileName,
            nb.id
          );
          if (typeof window !== 'undefined') {
            void import('../services/markdownStorage')
              .then((mod) => {
                mod.invalidateMarkdownCache(sectionId);
                if (!isTauriEnvironment()) {
                  return mod.deleteMarkdownContent(
                    getNotebookFolderName(nb),
                    sectionId,
                    section.markdownConfig?.fileName ?? '',
                    nb.id
                  );
                }
              })
              .catch(() => undefined);
          }
        }
        if (nb && section?.kind === 'document' && section.documentConfig?.fileName) {
          void deleteDocumentFileFromDisk?.(
            getNotebookFolderName(nb),
            section.documentConfig.fileName,
            nb.id
          );
          if (typeof window !== 'undefined' && !isTauriEnvironment()) {
            void import('../services/documentStorage')
              .then((mod) =>
                mod.deleteOriginalDocument(
                  getNotebookFolderName(nb),
                  sectionId,
                  section.documentConfig?.fileName ?? '',
                  nb.id
                )
              )
              .catch(() => undefined);
          }
        }
        // Do not eagerly delete image assets; a copied page can share its key with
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

          const nextLayout = reconcileEditorLayout(
            state.editorLayout,
            nextNotebooks,
            state.activeNotebookId,
            nextActiveSectionId
          );
          const undoStacks = { ...state.undoStacks };
          const redoStacks = { ...state.redoStacks };
          delete undoStacks[sectionId];
          delete redoStacks[sectionId];

          return {
            notebooks: nextNotebooks,
            undoStacks,
            redoStacks,
            ...syncLayoutUpdate(nextLayout, state.activeNotebookId === null),
          };
        });
      },

      setActiveSection: (sectionId: string | null) => {
        const state = get();
        useUiStore.getState().setActiveGroupId(null, state.editorLayout.activePaneId);
        useUiStore.getState().clearSelection(state.editorLayout.activePaneId);
        useUiStore.getState().setEditingId(null, state.editorLayout.activePaneId);
        if (!sectionId || !state.activeNotebookId) {
          set({ activeSectionId: sectionId });
          return;
        }
        const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
        const sec = nb?.sections.find((s) => s.id === sectionId);
        if (!sec) {
          set({ activeSectionId: sectionId });
          return;
        }
        const nextLayout = openSectionInPane(
          state.editorLayout,
          state.editorLayout.activePaneId,
          state.activeNotebookId,
          sec
        );
        set(syncLayoutUpdate(nextLayout));
      },

      setPageSettings: (notebookId, sectionId, settings) => set((state) => ({
        notebooks: state.notebooks.map((notebook) => notebook.id === notebookId ? {
          ...notebook,
          updatedAt: Date.now(),
          sections: notebook.sections.map((section) => section.id === sectionId ? {
            ...section,
            settings: { ...DEFAULT_PAGE_SETTINGS, ...section.settings, ...settings },
          } : section),
        } : notebook),
      })),

      navigateToSection: (notebookId: string, sectionId: string) => {
        const state = get();
        useUiStore.getState().setActiveGroupId(null, state.editorLayout.activePaneId);
        try {
          localStorage.setItem('notebook_last_opened_notebook', notebookId);
        } catch (_) {}
        const nb = state.notebooks.find((n) => n.id === notebookId);
        const sec = nb?.sections.find((s) => s.id === sectionId);
        if (!sec) {
          set({
            activeNotebookId: notebookId,
            activeSectionId: sectionId,
          });
          return;
        }
        const nextLayout = openSectionInPane(
          state.editorLayout,
          state.editorLayout.activePaneId,
          notebookId,
          sec
        );
        set(syncLayoutUpdate(nextLayout));
      },

      setActivePane: (paneId) => {
        const state = get();
        if (state.editorLayout.activePaneId === paneId) return;
        const leaf = findLeaf(state.editorLayout.root, paneId);
        if (!leaf) return;
        const nextLayout = { ...state.editorLayout, activePaneId: paneId };
        set(syncLayoutUpdate(nextLayout, state.activeNotebookId === null));
      },

      activateTabInPane: (paneId, tabId) => {
        const state = get();
        const nextLayout = activateTabInLayout(state.editorLayout, paneId, tabId);
        set(syncLayoutUpdate(nextLayout, state.activeNotebookId === null));
      },

      openSectionInActivePane: (notebookId, sectionId) => {
        const state = get();
        const sec = state.notebooks
          .find((n) => n.id === notebookId)
          ?.sections.find((s) => s.id === sectionId);
        if (!sec) return;
        try {
          localStorage.setItem('notebook_last_opened_notebook', notebookId);
        } catch (_) {}
        const nextLayout = openSectionInPane(
          state.editorLayout,
          state.editorLayout.activePaneId,
          notebookId,
          sec
        );
        set(syncLayoutUpdate(nextLayout));
      },

      openSectionInSplit: (notebookId, sectionId, direction, targetPaneId) => {
        const state = get();
        const sec = state.notebooks
          .find((n) => n.id === notebookId)
          ?.sections.find((s) => s.id === sectionId);
        if (!sec) return;
        const paneId = targetPaneId ?? state.editorLayout.activePaneId;
        const targetLeaf = findLeaf(state.editorLayout.root, paneId);
        const sourceTab = targetLeaf?.tabs.find(
          (t) => t.notebookId === notebookId && t.sectionId === sectionId
        );
        const { layout: nextLayout } = splitPaneWithSection(
          state.editorLayout,
          paneId,
          direction,
          notebookId,
          sec,
          sourceTab
            ? {
                viewport: sourceTab.viewport,
                scrollTop: sourceTab.scrollTop,
                activePageId: sourceTab.activePageId,
                fitMode: sourceTab.fitMode,
              }
            : undefined
        );
        try {
          localStorage.setItem('notebook_last_opened_notebook', notebookId);
        } catch (_) {}
        set(syncLayoutUpdate(nextLayout));
      },

      closeTab: (paneId, tabId) => {
        const state = get();
        const prevLeaf = findLeaf(state.editorLayout.root, paneId);
        const nextLayout = closeTabInLayout(state.editorLayout, paneId, tabId);
        if (nextLayout === state.editorLayout) return;
        if (prevLeaf && prevLeaf.tabs.length <= 1 && !findLeaf(nextLayout.root, paneId)) {
          useUiStore.getState().cleanupPaneUi(paneId);
        }
        set(syncLayoutUpdate(nextLayout, state.activeNotebookId === null));
      },

      closeOtherTabs: (paneId, tabId) => {
        const state = get();
        const nextLayout = closeOtherTabsInLayout(state.editorLayout, paneId, tabId);
        if (nextLayout === state.editorLayout) return;
        set(syncLayoutUpdate(nextLayout, state.activeNotebookId === null));
      },

      closePane: (paneId) => {
        const state = get();
        const nextLayout = closePaneInLayout(state.editorLayout, paneId);
        if (nextLayout === state.editorLayout) return;
        useUiStore.getState().cleanupPaneUi(paneId);
        set(syncLayoutUpdate(nextLayout, state.activeNotebookId === null));
      },

      toggleMaximizePane: (paneId) => {
        const state = get();
        const leaves = getAllLeaves(state.editorLayout.root);
        if (leaves.length <= 1) return;
        const targetId = paneId ?? state.editorLayout.activePaneId;
        if (!targetId || !leaves.some((l) => l.id === targetId)) return;
        const nextMaximized =
          state.editorLayout.maximizedPaneId === targetId ? null : targetId;
        const nextLayout = {
          ...state.editorLayout,
          activePaneId: targetId,
          maximizedPaneId: nextMaximized,
        };
        set(syncLayoutUpdate(nextLayout, state.activeNotebookId === null));
      },

      focusRelativePane: (delta) => {
        const state = get();
        const leaves = getAllLeaves(state.editorLayout.root);
        if (leaves.length <= 1) return;
        const idx = leaves.findIndex((l) => l.id === state.editorLayout.activePaneId);
        const nextIdx = ((idx === -1 ? 0 : idx) + delta + leaves.length) % leaves.length;
        const nextPane = leaves[nextIdx];
        if (!nextPane) return;
        const nextLayout = {
          ...state.editorLayout,
          activePaneId: nextPane.id,
          ...(state.editorLayout.maximizedPaneId ? { maximizedPaneId: nextPane.id } : {}),
        };
        set(syncLayoutUpdate(nextLayout, state.activeNotebookId === null));
      },

      moveTabToPane: (sourcePaneId, tabId, targetPaneId, targetIndex) => {
        const state = get();
        const nextLayout = moveTabToPaneInLayout(
          state.editorLayout,
          sourcePaneId,
          tabId,
          targetPaneId,
          targetIndex
        );
        if (nextLayout === state.editorLayout) return;
        if (!findLeaf(nextLayout.root, sourcePaneId)) {
          useUiStore.getState().cleanupPaneUi(sourcePaneId);
        }
        set(syncLayoutUpdate(nextLayout, state.activeNotebookId === null));
      },

      moveTabToSplit: (sourcePaneId, tabId, targetPaneId, zone) => {
        const state = get();
        const nextLayout = moveTabToSplitInLayout(
          state.editorLayout,
          sourcePaneId,
          tabId,
          targetPaneId,
          zone
        );
        if (nextLayout === state.editorLayout) return;
        if (!findLeaf(nextLayout.root, sourcePaneId)) {
          useUiStore.getState().cleanupPaneUi(sourcePaneId);
        }
        set(syncLayoutUpdate(nextLayout, state.activeNotebookId === null));
      },

      movePaneToSplit: (sourcePaneId, targetPaneId, zone) => {
        const state = get();
        const nextLayout = movePaneToSplitInLayout(
          state.editorLayout,
          sourcePaneId,
          targetPaneId,
          zone
        );
        if (nextLayout === state.editorLayout) return;
        set(syncLayoutUpdate(nextLayout, state.activeNotebookId === null));
      },

      setSplitSizes: (splitId, sizes) => {
        const state = get();
        const nextLayout = setSplitSizesInLayout(state.editorLayout, splitId, sizes);
        if (nextLayout !== state.editorLayout) {
          set({ editorLayout: nextLayout });
        }
      },

      setPaneTabViewport: (paneId, tabId, viewport) => {
        set((state) => {
          const leaf = findLeaf(state.editorLayout.root, paneId);
          const tab = leaf?.tabs.find((t) => t.id === tabId);
          if (!tab) return state;

          const nextVp = { ...tab.viewport, ...viewport };
          if (tab.viewport.x === nextVp.x && tab.viewport.y === nextVp.y && tab.viewport.zoom === nextVp.zoom) return state;
          const nextLayout = updateTabInLayout(state.editorLayout, paneId, tabId, (cur) => ({
            ...cur,
            viewport: nextVp,
          }));
          const isActivePaneTab =
            state.editorLayout.activePaneId === paneId && leaf?.activeTabId === tabId;

          if (!isActivePaneTab) {
            return { editorLayout: nextLayout };
          }
          return {
            editorLayout: nextLayout,
            notebooks: state.notebooks.map((nb) =>
              nb.id === tab.notebookId
                ? {
                    ...nb,
                    sections: nb.sections.map((sec) =>
                      sec.id === tab.sectionId ? { ...sec, viewport: nextVp } : sec
                    ),
                  }
                : nb
            ),
          };
        });
      },

      setPaneTabScrollState: (paneId, tabId, scrollTop, activePageId) => {
        set((state) => {
          const leaf = findLeaf(state.editorLayout.root, paneId);
          const tab = leaf?.tabs.find((t) => t.id === tabId);
          if (!tab || (tab.scrollTop === scrollTop &&
              (activePageId === undefined || tab.activePageId === activePageId))) return state;
          const nextLayout = updateTabInLayout(state.editorLayout, paneId, tabId, (cur) => ({
            ...cur,
            scrollTop,
            ...(activePageId !== undefined ? { activePageId } : {}),
          }));
          const isActivePaneTab =
            state.editorLayout.activePaneId === paneId && leaf?.activeTabId === tabId;
          if (!isActivePaneTab) return { editorLayout: nextLayout };
          return {
            editorLayout: nextLayout,
            notebooks: state.notebooks.map((nb) =>
              nb.id === tab.notebookId
                ? {
                    ...nb,
                    sections: nb.sections.map((sec) =>
                      sec.id === tab.sectionId
                        ? {
                            ...sec,
                            scrollTop,
                            ...(activePageId !== undefined ? { activePageId } : {}),
                          }
                        : sec
                    ),
                  }
                : nb
            ),
          };
        });
      },

      setPaneTabFitMode: (paneId, tabId, fitMode) => {
        set((state) => {
          const leaf = findLeaf(state.editorLayout.root, paneId);
          const tab = leaf?.tabs.find((t) => t.id === tabId);
          if (!tab) return state;
          const nextLayout = updateTabInLayout(state.editorLayout, paneId, tabId, (cur) => ({
            ...cur,
            fitMode,
          }));
          const isActivePaneTab =
            state.editorLayout.activePaneId === paneId && leaf?.activeTabId === tabId;
          if (!isActivePaneTab) return { editorLayout: nextLayout };
          return {
            editorLayout: nextLayout,
            notebooks: state.notebooks.map((nb) =>
              nb.id === tab.notebookId
                ? {
                    ...nb,
                    sections: nb.sections.map((sec) =>
                      sec.id === tab.sectionId
                        ? {
                            ...sec,
                            a4Config: {
                              ...getResolvedA4Config(sec),
                              fitMode,
                            },
                          }
                        : sec
                    ),
                  }
                : nb
            ),
          };
        });
      },

      setViewport: (viewport: Partial<Viewport>, target) => {
        const resolved = resolveSectionTarget(get(), target);
        if (resolved.paneId && resolved.tabId) {
          get().setPaneTabViewport(resolved.paneId, resolved.tabId, viewport);
          return;
        }
        const { notebookId, sectionId } = resolved;
        if (!notebookId || !sectionId) return;

        set((state) => ({
          notebooks: state.notebooks.map((nb) =>
            nb.id === notebookId
              ? {
                  ...nb,
                  sections: nb.sections.map((sec) =>
                    sec.id === sectionId
                      ? { ...sec, viewport: { ...sec.viewport, ...viewport } }
                      : sec
                  ),
                }
              : nb
          ),
        }));
      },

      resetViewport: (target) => {
        const state = get();
        const resolved = resolveSectionTarget(state, target);
        const { notebookId, sectionId, paneId, tabId } = resolved;
        const section = state.notebooks
          .find((n) => n.id === notebookId)
          ?.sections.find((s) => s.id === sectionId);

        const SIDE_PADDING = 60;
        const TOP_PADDING = 60;

        if (!section || section.elements.length === 0) {
          get().setViewport(
            { x: SIDE_PADDING, y: TOP_PADDING, zoom: 1 },
            {
              notebookId: notebookId ?? undefined,
              sectionId: sectionId ?? undefined,
              paneId: paneId ?? undefined,
              tabId: tabId ?? undefined,
            }
          );
          return;
        }

        const { selectedId, selectedIds } = useUiStore.getState().getPaneUi(paneId);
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

        const targetViewportX = Math.round(SIDE_PADDING - targetX);
        const targetViewportY = Math.round(TOP_PADDING - targetY);

        get().setViewport({ x: targetViewportX, y: targetViewportY, zoom: 1 }, { notebookId: notebookId ?? undefined, sectionId: sectionId ?? undefined, paneId: paneId ?? undefined, tabId: tabId ?? undefined });
      },

      zoomIn: (target) => {
        const state = get();
        const resolved = resolveSectionTarget(state, target);
        const { notebookId, sectionId, paneId, tabId } = resolved;
        if (!notebookId || !sectionId) return;
        const section = state.notebooks
          .find((n) => n.id === notebookId)
          ?.sections.find((s) => s.id === sectionId);
        if (!section) return;
        const tabVp =
          paneId && tabId
            ? findLeaf(state.editorLayout.root, paneId)?.tabs.find((t) => t.id === tabId)?.viewport
            : undefined;
        const currentVp = tabVp ?? section.viewport;

        const { left, width, height } = getCanvasWorkArea(paneId);
        const next = calculateTargetZoom(
          left + width / 2,
          height / 2,
          currentVp.zoom * 1.2,
          currentVp
        );
        get().setViewport(next, { notebookId, sectionId, paneId: paneId ?? undefined, tabId: tabId ?? undefined });
      },

      zoomOut: (target) => {
        const state = get();
        const resolved = resolveSectionTarget(state, target);
        const { notebookId, sectionId, paneId, tabId } = resolved;
        if (!notebookId || !sectionId) return;
        const section = state.notebooks
          .find((n) => n.id === notebookId)
          ?.sections.find((s) => s.id === sectionId);
        if (!section) return;
        const tabVp =
          paneId && tabId
            ? findLeaf(state.editorLayout.root, paneId)?.tabs.find((t) => t.id === tabId)?.viewport
            : undefined;
        const currentVp = tabVp ?? section.viewport;

        const { left, width, height } = getCanvasWorkArea(paneId);
        const next = calculateTargetZoom(
          left + width / 2,
          height / 2,
          currentVp.zoom / 1.2,
          currentVp
        );
        get().setViewport(next, { notebookId, sectionId, paneId: paneId ?? undefined, tabId: tabId ?? undefined });
      },

      setZoomLevel: (targetZoom: number, target) => {
        const state = get();
        const resolved = resolveSectionTarget(state, target);
        const { notebookId, sectionId, paneId, tabId } = resolved;
        if (!notebookId || !sectionId) return;
        const section = state.notebooks
          .find((n) => n.id === notebookId)
          ?.sections.find((s) => s.id === sectionId);
        if (!section) return;
        const tabVp =
          paneId && tabId
            ? findLeaf(state.editorLayout.root, paneId)?.tabs.find((t) => t.id === tabId)?.viewport
            : undefined;
        const currentVp = tabVp ?? section.viewport;

        const { left, width, height } = getCanvasWorkArea(paneId);
        const next = calculateTargetZoom(
          left + width / 2,
          height / 2,
          targetZoom,
          currentVp
        );
        get().setViewport(next, { notebookId, sectionId, paneId: paneId ?? undefined, tabId: tabId ?? undefined });
      },

      addElement: (element: CanvasElement, target) => {
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId } = resolveSectionTarget(state, target);
        const { notebooks, undoStacks } = state;
        if (!activeNotebookId || !activeSectionId) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        const currentStack = undoStacks[activeSectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS);

        set((cur) => ({
          undoStacks: { ...cur.undoStacks, [activeSectionId]: nextStack },
          redoStacks: { ...cur.redoStacks, [activeSectionId]: [] },
          notebooks: cur.notebooks.map((nb) =>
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

      addElements: (elements, target, replace) => {
        const state = get();
        const { notebooks, undoStacks } = state;
        const resolved = resolveSectionTarget(state, target);
        const activeNotebookId = resolved.notebookId;
        const activeSectionId = resolved.sectionId;
        if (!activeNotebookId || !activeSectionId || elements.length === 0) return false;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection || (replace && !currentSection.elements.includes(replace))) return false;

        const currentStack = undoStacks[activeSectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS);

        set((cur) => ({
          undoStacks: { ...cur.undoStacks, [activeSectionId]: nextStack },
          redoStacks: { ...cur.redoStacks, [activeSectionId]: [] },
          notebooks: cur.notebooks.map((nb) =>
            nb.id === activeNotebookId
              ? {
                  ...nb,
                  updatedAt: Date.now(),
                  sections: nb.sections.map((sec) =>
                    sec.id === activeSectionId
                      ? { ...sec, elements: replace ? reconcileSectionConnectors(normalizeSectionGroups(sec.elements.flatMap((item) => item === replace ? elements : [item]))) : [...sec.elements, ...elements] }
                      : sec
                  ),
                }
              : nb
          ),
        }));
        return true;
      },

      replaceInkStrokes: (changes, target) => {
        if (!changes.size) return false;
        const state = get();
        const { notebookId, sectionId } = resolveSectionTarget(state, target);
        const notebook = state.notebooks.find((item) => item.id === notebookId);
        const section = notebook?.sections.find((item) => item.id === sectionId);
        if (!notebook || !section) return false;

        // Match the original objects so a gesture cannot overwrite changes from another pane.
        let applied = false;
        const elements = section.elements.flatMap((element) => {
          const replacements = element.type === 'ink' ? changes.get(element) : undefined;
          if (!replacements) return [element];
          applied = true;
          return [...replacements];
        });
        if (!applied) return false;
        const removed = new Set(Array.from(changes).filter(([old,items]) => !items.some(el => el.id === old.id)).map(([old]) => old.id));
        if (guardReferences(state.notebooks,removed,() => get().replaceInkStrokes(changes,target))) return false;

        const nextElements = normalizeSectionGroups(elements);
        const stack = state.undoStacks[section.id] ?? [];
        set({
          undoStacks: { ...state.undoStacks, [section.id]: [...stack, createUndoSnapshot(section)].slice(-MAX_UNDO_STEPS) },
          redoStacks: { ...state.redoStacks, [section.id]: [] },
          notebooks: state.notebooks.map((item) => item === notebook ? {
            ...item,
            updatedAt: Date.now(),
            sections: item.sections.map((part) => part === section ? { ...part, elements: nextElements } : part),
          } : item),
        });
        return true;
      },

      updateElement: (id: string, patch: Partial<CanvasElement>, commitUndo = true, target) => {
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId } = resolveSectionTarget(state, target);
        const { notebooks, undoStacks } = state;
        if (!activeNotebookId || !activeSectionId) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        let nextUndoStacks = undoStacks;
        let nextRedoStacks = state.redoStacks;

        if (commitUndo) {
          const currentStack = undoStacks[activeSectionId] || [];
          nextUndoStacks = {
            ...undoStacks,
            [activeSectionId]: [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS),
          };
          nextRedoStacks = { ...nextRedoStacks, [activeSectionId]: [] };
        }

        set((cur) => ({
          undoStacks: nextUndoStacks,
          redoStacks: nextRedoStacks,
          notebooks: cur.notebooks.map((nb) =>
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

      updateElementsBatch: (updates, commitUndo = false, target) => {
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId } = resolveSectionTarget(state, target);
        const { notebooks, undoStacks } = state;
        if (!activeNotebookId || !activeSectionId || updates.length === 0) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);
        if (!currentSection) return;

        const patchMap = new Map(updates.map((u) => [u.id, u.patch]));
        let nextUndoStacks = undoStacks;
        let nextRedoStacks = state.redoStacks;

        if (commitUndo) {
          const currentStack = undoStacks[activeSectionId] || [];
          nextUndoStacks = {
            ...undoStacks,
            [activeSectionId]: [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS),
          };
          nextRedoStacks = { ...nextRedoStacks, [activeSectionId]: [] };
        }

        set((cur) => ({
          undoStacks: nextUndoStacks,
          redoStacks: nextRedoStacks,
          notebooks: cur.notebooks.map((nb) =>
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

      groupElements: (ids, activeGroupId = null, target) => {
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId } = resolveSectionTarget(state, target);
        const { notebooks, undoStacks } = state;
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

        set((cur) => ({
          undoStacks: nextUndoStacks,
          redoStacks: { ...cur.redoStacks, [activeSectionId]: [] },
          notebooks: cur.notebooks.map((nb) =>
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

      ungroupElements: (ids, activeGroupId = null, target) => {
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId } = resolveSectionTarget(state, target);
        const { notebooks, undoStacks } = state;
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

        set((cur) => ({
          undoStacks: nextUndoStacks,
          redoStacks: { ...cur.redoStacks, [activeSectionId]: [] },
          notebooks: cur.notebooks.map((nb) =>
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

      setElementsLocked: (ids: string[], isLocked: boolean, target) => {
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId } = resolveSectionTarget(state, target);
        const { notebooks, undoStacks } = state;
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

        set((cur) => ({
          undoStacks: nextUndoStacks,
          redoStacks: { ...cur.redoStacks, [activeSectionId]: [] },
          notebooks: cur.notebooks.map((nb) =>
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

      moveElement: (id: string, x: number, y: number, commitUndo = false, target) => {
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId } = resolveSectionTarget(state, target);
        const currentSection = state.notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);
        const el = currentSection?.elements.find((item) => item.id === id);
        if (el?.type === 'arrow') {
          const dx = x - el.x;
          const dy = y - el.y;
          get().moveElements([id], dx, dy, commitUndo, target);
          return;
        }
        get().updateElement(id, { x, y } as Partial<CanvasElement>, commitUndo, target);
      },

      moveElements: (ids: string[], dx: number, dy: number, commitUndo = false, target) => {
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId } = resolveSectionTarget(state, target);
        const { notebooks, undoStacks } = state;
        if (!activeNotebookId || !activeSectionId || ids.length === 0 || (dx === 0 && dy === 0)) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        const idSet = new Set(ids);
        let nextUndoStacks = undoStacks;
        let nextRedoStacks = state.redoStacks;

        if (commitUndo) {
          const currentStack = undoStacks[activeSectionId] || [];
          nextUndoStacks = {
            ...undoStacks,
            [activeSectionId]: [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS),
          };
          nextRedoStacks = { ...nextRedoStacks, [activeSectionId]: [] };
        }

        set((cur) => ({
          undoStacks: nextUndoStacks,
          redoStacks: nextRedoStacks,
          notebooks: cur.notebooks.map((nb) =>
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

      reconcileConnectors: (target) => {
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId } = resolveSectionTarget(state, target);
        const { notebooks } = state;
        if (!activeNotebookId || !activeSectionId) return;
        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);
        if (!currentSection) return;
        const reconciled = reconcileSectionConnectors(currentSection.elements);
        if (reconciled === currentSection.elements) return;

        set((cur) => ({
          notebooks: cur.notebooks.map((nb) =>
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

      deleteElements: async (ids: string[], target) => {
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId, paneId } = resolveSectionTarget(state, target);
        const { notebooks, undoStacks } = state;
        if (!activeNotebookId || !activeSectionId || ids.length === 0) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;

        const idSet = new Set(ids);
        if (guardReferences(notebooks,idSet,() => get().deleteElements(ids,{notebookId:activeNotebookId,sectionId:activeSectionId,paneId:paneId ?? undefined}))) return;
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

        set((cur) => ({
          undoStacks: { ...cur.undoStacks, [activeSectionId]: nextStack },
          redoStacks: { ...cur.redoStacks, [activeSectionId]: [] },
          notebooks: cur.notebooks.map((nb) =>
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

        const { activeGroupId } = useUiStore.getState().getPaneUi(paneId);
        if (activeGroupId && !remaining.some((el) => isElementInGroup(el, activeGroupId))) {
          useUiStore.getState().setActiveGroupId(null, paneId);
        }
      },

      deleteElement: async (id: string, target) => {
        await get().deleteElements([id], target);
      },

      clearCanvas: async (target) => {
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId, paneId } = resolveSectionTarget(state, target);
        const { notebooks, undoStacks } = state;
        if (!activeNotebookId || !activeSectionId) return;

        const currentSection = notebooks
          .find((nb) => nb.id === activeNotebookId)
          ?.sections.find((sec) => sec.id === activeSectionId);

        if (!currentSection) return;
        if (guardReferences(notebooks,new Set(currentSection.elements.map(el => el.id)),
          () => get().clearCanvas({notebookId:activeNotebookId,sectionId:activeSectionId,paneId:paneId ?? undefined}))) return;

        // NOTE: We intentionally do NOT delete image blobs from IDB here.
        // Undo may restore these elements, and blobs must still be available.
        // Orphaned blobs are cleaned up by collectGarbage() on next app start.

        const currentStack = undoStacks[activeSectionId] || [];
        const nextStack = [...currentStack, createUndoSnapshot(currentSection)].slice(-MAX_UNDO_STEPS);

        set((cur) => ({
          undoStacks: { ...cur.undoStacks, [activeSectionId]: nextStack },
          redoStacks: { ...cur.redoStacks, [activeSectionId]: [] },
          notebooks: cur.notebooks.map((nb) =>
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
        useUiStore.getState().setActiveGroupId(null, paneId);
        useUiStore.getState().clearSelection(paneId);
      },

      commitUndoSnapshot: (elementsSnapshot?: CanvasElement[], target?: StoreSectionTarget) => {
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId } = resolveSectionTarget(state, target);
        const { notebooks, undoStacks } = state;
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

        set((cur) => ({
          undoStacks: { ...cur.undoStacks, [activeSectionId]: nextStack },
          redoStacks: { ...cur.redoStacks, [activeSectionId]: [] },
        }));
      },

      undo: (target) => {
        window.dispatchEvent(new Event(FLUSH_WORKSPACE_EDITS_EVENT));
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId, paneId } = resolveSectionTarget(state, target);
        const { notebooks, undoStacks, redoStacks } = state;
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

        set((cur) => ({
          undoStacks: { ...cur.undoStacks, [activeSectionId]: nextUndoStack },
          redoStacks: { ...cur.redoStacks, [activeSectionId]: nextRedoStack },
          notebooks: cur.notebooks.map((nb) =>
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
        const { activeGroupId } = useUiStore.getState().getPaneUi(paneId);
        if (activeGroupId && !restoredElements.some((el) => isElementInGroup(el, activeGroupId))) {
          useUiStore.getState().setActiveGroupId(null, paneId);
        }
      },

      redo: (target) => {
        window.dispatchEvent(new Event(FLUSH_WORKSPACE_EDITS_EVENT));
        const state = get();
        const { notebookId: activeNotebookId, sectionId: activeSectionId, paneId } = resolveSectionTarget(state, target);
        const { notebooks, undoStacks, redoStacks } = state;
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

        set((cur) => ({
          undoStacks: { ...cur.undoStacks, [activeSectionId]: nextUndoStack },
          redoStacks: { ...cur.redoStacks, [activeSectionId]: nextRedoStack },
          notebooks: cur.notebooks.map((nb) =>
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
        const { activeGroupId } = useUiStore.getState().getPaneUi(paneId);
        if (activeGroupId && !restoredElements.some((el) => isElementInGroup(el, activeGroupId))) {
          useUiStore.getState().setActiveGroupId(null, paneId);
        }
      },

      setNotebooks: (notebooks: Notebook[]) => {
        const nextLayout = reconcileEditorLayout(
          EMPTY_EDITOR_LAYOUT,
          notebooks,
          notebooks[0]?.id ?? null,
          notebooks[0]?.sections[0]?.id ?? null
        );
        set({
          notebooks,
          ...syncLayoutUpdate(nextLayout),
        });
      },

      /** Adds an imported notebook, opens it immediately, and persists it. */
      addNotebook: (notebook: Notebook) => {
        const nextNotebooks = [notebook, ...get().notebooks.filter((nb) => nb.id !== notebook.id)];
        try {
          localStorage.setItem('notebook_last_opened_notebook', notebook.id);
        } catch (_) {}
        const firstSection = notebook.sections[0];
        const nextLayout = firstSection
          ? openSectionInPane(get().editorLayout, get().editorLayout.activePaneId, notebook.id, firstSection)
          : get().editorLayout;
        set({
          notebooks: nextNotebooks,
          ...(firstSection
            ? syncLayoutUpdate(nextLayout)
            : { activeNotebookId: notebook.id, activeSectionId: null }),
        });
        saveNotebookToDisk(notebook).catch(console.error);
      },

      hydrateFromDisk: async (changedNotebook) => {
        const preserveWorkspace = changedNotebook !== undefined;
        // Browser mode has no Documents directory; localStorage is its only
        // notebook metadata store and must not be replaced by an empty scan.
        if (!isTauriEnvironment()) {
          if (backupReadFailed) await useNotesStore.persist.rehydrate();
          return !backupReadFailed;
        }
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

          if (!activeNb && notebooksToLoad.length > 0 && !(preserveWorkspace && !nextActiveId)) {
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

          const rawLayout = preserveWorkspace ? get().editorLayout : organization?.editorLayout ?? get().editorLayout;
          const reconciledLayout = reconcileEditorLayout(
            rawLayout,
            notebooksToLoad,
            nextActiveId,
            activeSecId
          );
          const resolved = resolveActiveSelection(reconciledLayout);
          useUiStore.getState().syncActivePane(resolved.activePaneId);

          backupReadFailed = false;
          setMetadataWritesEnabled(true);
          const history = changedNotebook && changedNotebook !== '@workspace' ? (() => {
            const state = get();
            const replaced = new Set(state.notebooks.find(nb => nb.id === changedNotebook)?.sections.map(s => s.id));
            const retain = (stack: typeof state.undoStacks) =>
              Object.fromEntries(Object.entries(stack).filter(([id]) => !replaced.has(id)));
            return { undoStacks: retain(state.undoStacks), redoStacks: retain(state.redoStacks) };
          })() : undefined;
          set({
            ...history,
            notebooks: notebooksToLoad,
            trashedNotebooks: diskNotebooks.filter((notebook) => notebook.trashedAt),
            folders: organization?.folders ?? [],
            tags: organization?.tags ?? [],
            expandedGroups: organization?.expandedGroups ?? get().expandedGroups,
            editorLayout: reconciledLayout,
            activeNotebookId: resolved.activeNotebookId ?? nextActiveId,
            activeSectionId: resolved.activeSectionId ?? activeSecId,
          });
          if (typeof window !== 'undefined') {
            void import('../services/markdownStorage')
              .then((mod) => {
                if (changedNotebook && changedNotebook !== '@workspace') {
                  const nb = notebooksToLoad.find((n) => n.id === changedNotebook);
                  nb?.sections.forEach((sec) => {
                    if (sec.kind === 'markdown') mod.invalidateMarkdownCache(sec.id);
                  });
                } else if (!changedNotebook) {
                  mod.invalidateMarkdownCache();
                }
              })
              .catch(() => undefined);
          }
          return true;
        } catch (err) {
          setMetadataWritesEnabled(false);
          console.warn('[STORAGE] hydrateFromDisk failed:', err);
          return false;
        }
      },

      syncDiskFolders: async () => {
        if (!isTauriEnvironment()) return;
        const { notebooks, trashedNotebooks } = get();
        const delta = await syncNotebookFoldersFromDisk([...notebooks, ...trashedNotebooks]);
        if (!delta || (delta.removedIds.length === 0 && delta.added.length === 0)) return;

        const removedSet = new Set(delta.removedIds);
        const activeBefore = get().activeNotebookId;
        let clearedActive = false;

        set((state) => {
          const survivingNotebooks = state.notebooks.filter((nb) => !removedSet.has(nb.id));
          const survivingTrashed = state.trashedNotebooks.filter((nb) => !removedSet.has(nb.id));
          const existingIds = new Set([...survivingNotebooks, ...survivingTrashed].map((nb) => nb.id));

          const addedActive: Notebook[] = [];
          const addedTrashed: Notebook[] = [];
          for (const nb of delta.added) {
            if (existingIds.has(nb.id)) continue;
            existingIds.add(nb.id);
            if (nb.trashedAt) addedTrashed.push(nb);
            else addedActive.push(nb);
          }

          const nextNotebooks = addedActive.length > 0
            ? [...addedActive, ...survivingNotebooks]
            : survivingNotebooks;
          const nextTrashed = addedTrashed.length > 0
            ? [...addedTrashed, ...survivingTrashed]
            : survivingTrashed;

          const removedSectionIds = new Set<string>();
          for (const nb of [...state.notebooks, ...state.trashedNotebooks]) {
            if (!removedSet.has(nb.id)) continue;
            for (const sec of nb.sections) removedSectionIds.add(sec.id);
          }
          const undoStacks = removedSectionIds.size > 0
            ? Object.fromEntries(Object.entries(state.undoStacks).filter(([id]) => !removedSectionIds.has(id)))
            : state.undoStacks;
          const redoStacks = removedSectionIds.size > 0
            ? Object.fromEntries(Object.entries(state.redoStacks).filter(([id]) => !removedSectionIds.has(id)))
            : state.redoStacks;

          if (state.activeNotebookId === null) {
            const nextLayout = removedSet.size > 0
              ? reconcileEditorLayout(state.editorLayout, nextNotebooks, null, null)
              : state.editorLayout;
            return {
              notebooks: nextNotebooks,
              trashedNotebooks: nextTrashed,
              undoStacks,
              redoStacks,
              ...syncLayoutUpdate(nextLayout, true),
            };
          }

          if (removedSet.size > 0) {
            const currentActiveRemoved = Boolean(
              state.activeNotebookId && removedSet.has(state.activeNotebookId)
            );
            const fallbackNb = currentActiveRemoved
              ? null
              : nextNotebooks.find((n) => n.id === state.activeNotebookId) ?? null;
            const fallbackSec =
              fallbackNb?.sections.find((s) => s.id === state.activeSectionId) ??
              fallbackNb?.sections[0] ??
              null;
            const nextLayout = reconcileEditorLayout(
              state.editorLayout,
              nextNotebooks,
              fallbackNb?.id ?? null,
              fallbackSec?.id ?? null
            );
            const layoutUpdate = syncLayoutUpdate(nextLayout);
            if (activeBefore && layoutUpdate.activeNotebookId !== activeBefore) {
              clearedActive = true;
            }
            return {
              notebooks: nextNotebooks,
              trashedNotebooks: nextTrashed,
              undoStacks,
              redoStacks,
              ...layoutUpdate,
            };
          }

          return {
            notebooks: nextNotebooks,
            trashedNotebooks: nextTrashed,
            undoStacks,
            redoStacks,
          };
        });

        if (clearedActive) {
          useUiStore.getState().setActiveGroupId(null);
          useUiStore.getState().clearSelection();
          useUiStore.getState().setEditingId(null);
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
        editorLayout: s.editorLayout,
      }),
      // Version 15 adds resource cards. Existing elements need no conversion.
      migrate: (persisted) => {
        const state = persisted as Partial<Pick<NotesState, 'notebooks' | 'trashedNotebooks' | 'folders' |
          'tags' | 'expandedGroups' | 'activeNotebookId' | 'activeSectionId' | 'editorLayout'>> | undefined;
        return {
          notebooks: [],
          activeNotebookId: null,
          activeSectionId: null,
          trashedNotebooks: [],
          folders: [],
          tags: [],
          expandedGroups: { favorites: true },
          editorLayout: EMPTY_EDITOR_LAYOUT,
          ...state,
        };
      },
      onRehydrateStorage: () => (state, error) => {
        backupReadFailed = Boolean(error);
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
          const reconciled = reconcileEditorLayout(
            state.editorLayout,
            state.notebooks,
            state.activeNotebookId,
            state.activeSectionId
          );
          state.editorLayout = reconciled;
          const resolved = resolveActiveSelection(reconciled);
          if (state.activeNotebookId !== null && resolved.activeNotebookId && resolved.activeSectionId) {
            state.activeNotebookId = resolved.activeNotebookId;
            state.activeSectionId = resolved.activeSectionId;
          }
          useUiStore.getState().syncActivePane(resolved.activePaneId);
        }
      },
    }
  )
);

// Coalesce edits while writes are in flight, with a bounded wait during
// continuous input. A close request drains the latest snapshot.
let autoSaveTimer: ReturnType<typeof setTimeout> | null = null;
let savingSnapshot: Promise<{ state: NotesState; saved: boolean }> | undefined;

function sameDiskSnapshot(a: NotesState, b: NotesState): boolean {
  return a.notebooks === b.notebooks && a.folders === b.folders && a.tags === b.tags &&
    a.expandedGroups === b.expandedGroups && a.editorLayout === b.editorLayout;
}

export async function flushNotebookStorage(): Promise<boolean> {
  while (true) {
    window.dispatchEvent(new Event(FLUSH_WORKSPACE_EDITS_EVENT));
    const result = await saveNotebookSnapshot();
    if (!result.saved) return false;
    // Flush changes buffered by editors while the previous IPC writes finished.
    window.dispatchEvent(new Event(FLUSH_WORKSPACE_EDITS_EVENT));
    if (sameDiskSnapshot(result.state, useNotesStore.getState())) return true;
  }
}

function saveNotebookSnapshot(): Promise<{ state: NotesState; saved: boolean }> {
  if (savingSnapshot) return savingSnapshot;
  if (autoSaveTimer !== null) clearTimeout(autoSaveTimer);
  autoSaveTimer = null;
  flushNotebookBackup();
  const state = useNotesStore.getState();
  const { notebooks, folders, tags, expandedGroups, editorLayout } = state;
  if (!isTauriEnvironment()) return Promise.resolve({ state, saved: !pendingBackup });

  savingSnapshot = Promise.all([
    saveNotebooksToDisk(notebooks),
    saveWorkspaceOrganization({ folders, tags, expandedGroups, editorLayout }),
  ]).then((results) => ({ state, saved: results.every(Boolean) })).finally(() => {
    savingSnapshot = undefined;
    if (!sameDiskSnapshot(state, useNotesStore.getState())) scheduleAutosave();
  });
  return savingSnapshot;
}

function scheduleAutosave() {
  if (autoSaveTimer !== null || savingSnapshot) return;
  autoSaveTimer = setTimeout(() => {
    void saveNotebookSnapshot().catch((error) => console.warn('[STORAGE] Autosave failed:', error));
  }, 350);
}

useNotesStore.subscribe((state, previous) => {
  if (isTauriEnvironment() && !sameDiskSnapshot(state, previous)) scheduleAutosave();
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
