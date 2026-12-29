import { create } from 'zustand';
import {
  CanvasElement,
  DocumentFileFormat,
  PaneDropZone,
  SectionKind,
  ShapeDefaults,
  TextDefaults,
  ToolMode,
  UiState,
} from '../types';
import type { AlignmentGuide } from '../utils/canvasAlignment';
import type { ConnectorTargetMatch } from '../utils/connectorGeometry';

export interface LiveDragOffset {
  draggedIds: ReadonlySet<string>;
  dx: number;
  dy: number;
}

export interface PaneUiState {
  selectedId: string | null;
  selectedIds: string[];
  activeGroupId: string | null;
  editingId: string | null;
  alignmentGuides: AlignmentGuide[];
  connectorTargetPreview: ConnectorTargetMatch | null;
  liveDragOffset: LiveDragOffset | null;
}

export const DEFAULT_PANE_UI: PaneUiState = {
  selectedId: null,
  selectedIds: [],
  activeGroupId: null,
  editingId: null,
  alignmentGuides: [],
  connectorTargetPreview: null,
  liveDragOffset: null,
};

export interface EditorDragState {
  kind: 'tab' | 'pane';
  sourcePaneId: string;
  tabId?: string;
  label: string;
  sectionKind?: SectionKind;
  documentFormat?: DocumentFileFormat;
  notebookName?: string;
  pointerId: number;
  initialX: number;
  initialY: number;
  targetPaneId: string | null;
  dropZone: PaneDropZone | null;
  tabBarTargetPaneId: string | null;
  tabBarInsertIndex: number | null;
}

interface UiStore extends UiState {
  activePaneId: string | null;
  paneStates: Record<string, PaneUiState>;
  editorDrag: EditorDragState | null;
  resourceSidebarWidth: number;
  alignmentGuides: AlignmentGuide[];
  connectorTargetPreview: ConnectorTargetMatch | null;
  liveDragOffset: LiveDragOffset | null;

  getPaneUi: (paneId?: string | null) => PaneUiState;
  syncActivePane: (paneId: string | null) => void;
  cleanupPaneUi: (paneId: string) => void;
  setEditorDrag: (drag: EditorDragState | null) => void;

  setAlignmentGuides: (guides: AlignmentGuide[], paneId?: string | null) => void;
  clearAlignmentGuides: (paneId?: string | null) => void;
  setConnectorTargetPreview: (preview: ConnectorTargetMatch | null, paneId?: string | null) => void;
  clearConnectorTargetPreview: (paneId?: string | null) => void;
  setLiveDragOffset: (offset: LiveDragOffset | null, paneId?: string | null) => void;
  clearLiveDragOffset: (paneId?: string | null) => void;
  setResourceSidebarWidth: (width: number) => void;
  setSelectedId: (id: string | null, paneId?: string | null) => void;
  setSelectedIds: (ids: string[], paneId?: string | null) => void;
  toggleSelectedId: (id: string, paneId?: string | null) => void;
  clearSelection: (paneId?: string | null) => void;
  setActiveGroupId: (groupId: string | null, paneId?: string | null) => void;
  setEditingId: (id: string | null, paneId?: string | null) => void;
  setSidebarOpen: (isOpen: boolean) => void;
  toggleSidebar: () => void;
  setAiSidebarOpen: (isOpen: boolean) => void;
  toggleAiSidebar: () => void;
  setResourceSidebarOpen: (isOpen: boolean) => void;
  toggleResourceSidebar: () => void;
  backlinkElementId?: string;
  setBacklinksPanelOpen: (isOpen: boolean, elementId?: string) => void;
  toggleBacklinksPanel: () => void;
  setIsImporting: (isImporting: boolean) => void;
  setImportProgress: (progress: { done: number; total: number } | null) => void;
  setActiveTool: (tool: ToolMode) => void;
  setClipboardElements: (elements: CanvasElement[] | null) => void;
  incrementPasteCount: () => void;
  resetPasteCount: () => void;
  setTextDefaults: (patch: Partial<TextDefaults>) => void;
  setShapeDefaults: (patch: Partial<ShapeDefaults>) => void;
  resetUi: () => void;
}

const TEXT_DEFAULTS_STORAGE_KEY = 'notebook_text_defaults';
const RESOURCE_SIDEBAR_WIDTH_KEY = 'notebook_resource_sidebar_width';
const DEFAULT_PANE_KEY = '__default__';
export const MIN_RESOURCE_SIDEBAR_WIDTH = 320;
export const DEFAULT_RESOURCE_SIDEBAR_WIDTH = 400;

export function getMaxResourceSidebarWidth(): number {
  if (typeof window === 'undefined') return 680;
  return Math.max(MIN_RESOURCE_SIDEBAR_WIDTH, Math.round(window.innerWidth * 0.48));
}

function loadResourceSidebarWidth(): number {
  try {
    const raw = Number(localStorage.getItem(RESOURCE_SIDEBAR_WIDTH_KEY));
    if (Number.isFinite(raw) && raw >= MIN_RESOURCE_SIDEBAR_WIDTH) {
      return Math.min(getMaxResourceSidebarWidth(), Math.round(raw));
    }
  } catch {
    // Ignore storage errors.
  }
  return DEFAULT_RESOURCE_SIDEBAR_WIDTH;
}

const DEFAULT_TEXT_FONT_FAMILY = 'Comic Sans MS, Comic Neue, cursive, sans-serif';

const DEFAULT_TEXT_DEFAULTS: TextDefaults = {
  fontFamily: DEFAULT_TEXT_FONT_FAMILY,
  fontSize: 18,
  color: '',
  isBold: false,
};

const DEFAULT_SHAPE_DEFAULTS: ShapeDefaults = {
  color: '',
  shapeKind: 'rectangle',
  fillColor: undefined,
  fillOpacity: undefined,
  rectStrokeWidth: 2,
  rectRadius: 12,
  routing: 'straight',
  lineStyle: 'solid',
  strokeWidth: 1.8,
  arrowHeadPosition: 'end',
};

function loadTextDefaults(): TextDefaults {
  try {
    const raw = localStorage.getItem(TEXT_DEFAULTS_STORAGE_KEY);
    if (!raw) return DEFAULT_TEXT_DEFAULTS;

    const parsed = JSON.parse(raw) as Partial<TextDefaults>;
    const storedFont = typeof parsed.fontFamily === 'string' ? parsed.fontFamily.trim() : '';
    return {
      fontFamily:
        storedFont && storedFont !== 'var(--font-ui)'
          ? storedFont
          : DEFAULT_TEXT_DEFAULTS.fontFamily,
      fontSize:
        typeof parsed.fontSize === 'number' && parsed.fontSize > 0
          ? parsed.fontSize
          : DEFAULT_TEXT_DEFAULTS.fontSize,
      color: typeof parsed.color === 'string' ? parsed.color : DEFAULT_TEXT_DEFAULTS.color,
      isBold:
        typeof parsed.isBold === 'boolean' ? parsed.isBold : DEFAULT_TEXT_DEFAULTS.isBold,
    };
  } catch {
    return DEFAULT_TEXT_DEFAULTS;
  }
}

const initialState: UiState = {
  selectedId: null,
  selectedIds: [],
  activeGroupId: null,
  editingId: null,
  isSidebarOpen: true,
  isAiSidebarOpen: false,
  isResourceSidebarOpen: false,
  isBacklinksPanelOpen: false,
  isImporting: false,
  importProgress: null,
  activeTool: 'select',
  clipboardElements: null,
  pasteCount: 0,
  textDefaults: loadTextDefaults(),
  shapeDefaults: DEFAULT_SHAPE_DEFAULTS,
};

function resolvePaneKey(state: UiStore, paneId?: string | null): string {
  return paneId ?? state.activePaneId ?? DEFAULT_PANE_KEY;
}

function updatePaneState(
  state: UiStore,
  paneId: string | null | undefined,
  updater: (prev: PaneUiState) => PaneUiState
): Partial<UiStore> {
  const key = resolvePaneKey(state, paneId);
  const prev = state.paneStates[key] ?? DEFAULT_PANE_UI;
  const next = updater(prev);
  if (next === prev) return state;

  const nextPaneStates = { ...state.paneStates, [key]: next };
  const isActiveTarget =
    key === (state.activePaneId ?? DEFAULT_PANE_KEY) ||
    (!state.activePaneId && key === DEFAULT_PANE_KEY);

  if (!isActiveTarget) {
    return { paneStates: nextPaneStates };
  }

  return {
    paneStates: nextPaneStates,
    selectedId: next.selectedId,
    selectedIds: next.selectedIds,
    activeGroupId: next.activeGroupId,
    editingId: next.editingId,
    alignmentGuides: next.alignmentGuides,
    connectorTargetPreview: next.connectorTargetPreview,
    liveDragOffset: next.liveDragOffset,
  };
}

export const useUiStore = create<UiStore>((set, get) => ({
  ...initialState,
  activePaneId: null,
  paneStates: {},
  editorDrag: null,
  resourceSidebarWidth: loadResourceSidebarWidth(),
  alignmentGuides: [],
  connectorTargetPreview: null,
  liveDragOffset: null,

  getPaneUi: (paneId) => {
    const state = get();
    const key = resolvePaneKey(state, paneId);
    return state.paneStates[key] ?? DEFAULT_PANE_UI;
  },

  syncActivePane: (paneId) =>
    set((state) => {
      if (state.activePaneId === paneId) return state;
      const prevKey = state.activePaneId;
      let nextPaneStates = state.paneStates;
      // Migrate initial __default__ state if transitioning into the first real pane ID
      if (!prevKey && paneId && state.paneStates[DEFAULT_PANE_KEY] && !state.paneStates[paneId]) {
        nextPaneStates = {
          ...state.paneStates,
          [paneId]: state.paneStates[DEFAULT_PANE_KEY],
        };
      }
      const nextActive = (paneId ? nextPaneStates[paneId] : undefined) ?? DEFAULT_PANE_UI;
      return {
        activePaneId: paneId,
        paneStates: nextPaneStates,
        selectedId: nextActive.selectedId,
        selectedIds: nextActive.selectedIds,
        activeGroupId: nextActive.activeGroupId,
        editingId: nextActive.editingId,
        alignmentGuides: nextActive.alignmentGuides,
        connectorTargetPreview: nextActive.connectorTargetPreview,
        liveDragOffset: nextActive.liveDragOffset,
      };
    }),

  cleanupPaneUi: (paneId) =>
    set((state) => {
      if (!(paneId in state.paneStates)) return state;
      const nextPaneStates = { ...state.paneStates };
      delete nextPaneStates[paneId];
      return { paneStates: nextPaneStates };
    }),

  setEditorDrag: (editorDrag) => set({ editorDrag }),

  setAlignmentGuides: (alignmentGuides, paneId) =>
    set((state) => updatePaneState(state, paneId, (prev) => ({ ...prev, alignmentGuides }))),
  clearAlignmentGuides: (paneId) =>
    set((state) =>
      updatePaneState(state, paneId, (prev) =>
        prev.alignmentGuides.length === 0 ? prev : { ...prev, alignmentGuides: [] }
      )
    ),
  setConnectorTargetPreview: (connectorTargetPreview, paneId) =>
    set((state) =>
      updatePaneState(state, paneId, (prev) => ({ ...prev, connectorTargetPreview }))
    ),
  clearConnectorTargetPreview: (paneId) =>
    set((state) =>
      updatePaneState(state, paneId, (prev) =>
        prev.connectorTargetPreview === null ? prev : { ...prev, connectorTargetPreview: null }
      )
    ),
  setLiveDragOffset: (liveDragOffset, paneId) =>
    set((state) => updatePaneState(state, paneId, (prev) => ({ ...prev, liveDragOffset }))),
  clearLiveDragOffset: (paneId) =>
    set((state) =>
      updatePaneState(state, paneId, (prev) =>
        prev.liveDragOffset === null ? prev : { ...prev, liveDragOffset: null }
      )
    ),
  setResourceSidebarWidth: (width) => {
    const clamped = Math.min(getMaxResourceSidebarWidth(), Math.max(MIN_RESOURCE_SIDEBAR_WIDTH, Math.round(width)));
    try {
      localStorage.setItem(RESOURCE_SIDEBAR_WIDTH_KEY, String(clamped));
    } catch {
      // Ignore storage errors.
    }
    set({ resourceSidebarWidth: clamped });
  },
  setSelectedId: (id, paneId) =>
    set((state) =>
      updatePaneState(state, paneId, (prev) => ({
        ...prev,
        selectedId: id,
        selectedIds: id ? [id] : [],
      }))
    ),
  setSelectedIds: (ids, paneId) =>
    set((state) =>
      updatePaneState(state, paneId, (prev) => ({
        ...prev,
        selectedIds: ids,
        selectedId: null,
      }))
    ),
  toggleSelectedId: (id, paneId) =>
    set((state) =>
      updatePaneState(state, paneId, (prev) => {
        const exists = prev.selectedIds.includes(id);
        const nextIds = exists
          ? prev.selectedIds.filter((item) => item !== id)
          : [...prev.selectedIds, id];
        return {
          ...prev,
          selectedIds: nextIds,
          selectedId: nextIds.length > 0 ? nextIds[nextIds.length - 1] : null,
        };
      })
    ),
  clearSelection: (paneId) =>
    set((state) =>
      updatePaneState(state, paneId, (prev) =>
        prev.selectedId === null && prev.selectedIds.length === 0
          ? prev
          : { ...prev, selectedId: null, selectedIds: [] }
      )
    ),
  setActiveGroupId: (activeGroupId, paneId) =>
    set((state) => updatePaneState(state, paneId, (prev) => ({ ...prev, activeGroupId }))),
  setEditingId: (editingId, paneId) =>
    set((state) => updatePaneState(state, paneId, (prev) => ({ ...prev, editingId }))),
  setSidebarOpen: (isOpen) => set({ isSidebarOpen: isOpen }),
  toggleSidebar: () => set((state) => ({ isSidebarOpen: !state.isSidebarOpen })),
  setAiSidebarOpen: (isOpen) =>
    set((state) => ({
      isAiSidebarOpen: isOpen,
      isResourceSidebarOpen: isOpen ? false : state.isResourceSidebarOpen,
    })),
  toggleAiSidebar: () =>
    set((state) => {
      const next = !state.isAiSidebarOpen;
      return {
        isAiSidebarOpen: next,
        isResourceSidebarOpen: next ? false : state.isResourceSidebarOpen,
      };
    }),
  setResourceSidebarOpen: (isOpen) =>
    set((state) => ({
      isResourceSidebarOpen: isOpen,
      isAiSidebarOpen: isOpen ? false : state.isAiSidebarOpen,
    })),
  toggleResourceSidebar: () =>
    set((state) => {
      const next = !state.isResourceSidebarOpen;
      return {
        isResourceSidebarOpen: next,
        isAiSidebarOpen: next ? false : state.isAiSidebarOpen,
      };
    }),
  setBacklinksPanelOpen: (isOpen, elementId) =>
    set((state) => ({
      isBacklinksPanelOpen: isOpen,
      backlinkElementId: elementId,
      isAiSidebarOpen: isOpen ? false : state.isAiSidebarOpen,
      isResourceSidebarOpen: isOpen ? false : state.isResourceSidebarOpen,
    })),
  toggleBacklinksPanel: () =>
    set((state) => {
      const next = !state.isBacklinksPanelOpen;
      return {
        isBacklinksPanelOpen: next,
        backlinkElementId: undefined,
        isAiSidebarOpen: next ? false : state.isAiSidebarOpen,
        isResourceSidebarOpen: next ? false : state.isResourceSidebarOpen,
      };
    }),
  setIsImporting: (isImporting) => set({ isImporting }),
  setImportProgress: (importProgress) => set({ importProgress }),
  setActiveTool: (activeTool) =>
    set((state) => {
      if (activeTool === 'arrow') return { activeTool };
      const nextPaneStates = { ...state.paneStates };
      let changed = false;
      for (const [k, v] of Object.entries(nextPaneStates)) {
        if (v.connectorTargetPreview !== null) {
          nextPaneStates[k] = { ...v, connectorTargetPreview: null };
          changed = true;
        }
      }
      return {
        activeTool,
        connectorTargetPreview: null,
        ...(changed ? { paneStates: nextPaneStates } : {}),
      };
    }),
  setClipboardElements: (clipboardElements) => set({ clipboardElements, pasteCount: 0 }),
  incrementPasteCount: () => set((state) => ({ pasteCount: (state.pasteCount || 0) + 1 })),
  resetPasteCount: () => set({ pasteCount: 0 }),
  setTextDefaults: (patch) =>
    set((state) => {
      const textDefaults = { ...state.textDefaults, ...patch };
      try {
        localStorage.setItem(TEXT_DEFAULTS_STORAGE_KEY, JSON.stringify(textDefaults));
      } catch {
        // Storage may be unavailable — defaults still apply for this session.
      }
      return { textDefaults };
    }),
  setShapeDefaults: (patch) =>
    set((state) => ({ shapeDefaults: { ...state.shapeDefaults, ...patch } })),
  resetUi: () =>
    set({
      ...initialState,
      activePaneId: null,
      paneStates: {},
      editorDrag: null,
      alignmentGuides: [],
      connectorTargetPreview: null,
      liveDragOffset: null,
      backlinkElementId: undefined,
    }),
}));
