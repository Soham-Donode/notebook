import { create } from 'zustand';
import { CanvasElement, ShapeDefaults, TextDefaults, ToolMode, UiState } from '../types';
import type { AlignmentGuide } from '../utils/canvasAlignment';
import type { ConnectorTargetMatch } from '../utils/connectorGeometry';

export interface LiveDragOffset {
  draggedIds: ReadonlySet<string>;
  dx: number;
  dy: number;
}

interface UiStore extends UiState {
  resourceSidebarWidth: number;
  alignmentGuides: AlignmentGuide[];
  setAlignmentGuides: (guides: AlignmentGuide[]) => void;
  clearAlignmentGuides: () => void;
  connectorTargetPreview: ConnectorTargetMatch | null;
  setConnectorTargetPreview: (preview: ConnectorTargetMatch | null) => void;
  clearConnectorTargetPreview: () => void;
  liveDragOffset: LiveDragOffset | null;
  setLiveDragOffset: (offset: LiveDragOffset | null) => void;
  clearLiveDragOffset: () => void;
  setResourceSidebarWidth: (width: number) => void;
  setSelectedId: (id: string | null) => void;
  setSelectedIds: (ids: string[]) => void;
  toggleSelectedId: (id: string) => void;
  clearSelection: () => void;
  setActiveGroupId: (groupId: string | null) => void;
  setEditingId: (id: string | null) => void;
  setSidebarOpen: (isOpen: boolean) => void;
  toggleSidebar: () => void;
  setAiSidebarOpen: (isOpen: boolean) => void;
  toggleAiSidebar: () => void;
  setResourceSidebarOpen: (isOpen: boolean) => void;
  toggleResourceSidebar: () => void;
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
  routing: 'curved',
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
  isImporting: false,
  importProgress: null,
  activeTool: 'select',
  clipboardElements: null,
  pasteCount: 0,
  textDefaults: loadTextDefaults(),
  shapeDefaults: DEFAULT_SHAPE_DEFAULTS,
};

export const useUiStore = create<UiStore>((set) => ({
  ...initialState,
  resourceSidebarWidth: loadResourceSidebarWidth(),
  alignmentGuides: [],
  setAlignmentGuides: (alignmentGuides) => set({ alignmentGuides }),
  clearAlignmentGuides: () =>
    set((state) => (state.alignmentGuides.length === 0 ? state : { alignmentGuides: [] })),
  connectorTargetPreview: null,
  setConnectorTargetPreview: (connectorTargetPreview) => set({ connectorTargetPreview }),
  clearConnectorTargetPreview: () =>
    set((state) => (state.connectorTargetPreview === null ? state : { connectorTargetPreview: null })),
  liveDragOffset: null,
  setLiveDragOffset: (liveDragOffset) => set({ liveDragOffset }),
  clearLiveDragOffset: () =>
    set((state) => (state.liveDragOffset === null ? state : { liveDragOffset: null })),
  setResourceSidebarWidth: (width) => {
    const clamped = Math.min(getMaxResourceSidebarWidth(), Math.max(MIN_RESOURCE_SIDEBAR_WIDTH, Math.round(width)));
    try {
      localStorage.setItem(RESOURCE_SIDEBAR_WIDTH_KEY, String(clamped));
    } catch {
      // Ignore storage errors.
    }
    set({ resourceSidebarWidth: clamped });
  },
  setSelectedId: (id) =>
    set({
      selectedId: id,
      selectedIds: id ? [id] : [],
    }),
  setSelectedIds: (ids) =>
    set({
      selectedIds: ids,
      selectedId: null,
    }),
  toggleSelectedId: (id) =>
    set((state) => {
      const exists = state.selectedIds.includes(id);
      const nextIds = exists
        ? state.selectedIds.filter((item) => item !== id)
        : [...state.selectedIds, id];
      return {
        selectedIds: nextIds,
        selectedId: nextIds.length > 0 ? nextIds[nextIds.length - 1] : null,
      };
    }),
  clearSelection: () =>
    set({
      selectedId: null,
      selectedIds: [],
    }),
  setActiveGroupId: (activeGroupId) => set({ activeGroupId }),
  setEditingId: (id) => set({ editingId: id }),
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
  setIsImporting: (isImporting) => set({ isImporting }),
  setImportProgress: (importProgress) => set({ importProgress }),
  setActiveTool: (activeTool) =>
    set((state) => ({
      activeTool,
      connectorTargetPreview: activeTool === 'arrow' ? state.connectorTargetPreview : null,
    })),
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
      alignmentGuides: [],
      connectorTargetPreview: null,
      liveDragOffset: null,
    }),
}));
