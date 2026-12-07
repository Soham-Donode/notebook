export const SCHEMA_VERSION = 3;

export interface Notebook {
  id: string;
  name: string;
  folderName?: string;
  folderPath?: string;
  createdAt: number;
  updatedAt: number;
  trashedAt?: number;
  favorite?: boolean;
  folderId?: string | null;
  order?: number;
  sections: Section[];
  sectionGroups?: SectionGroup[];
}

export interface SectionGroup {
  id: string;
  name: string;
  collapsed?: boolean;
}

export type FolderColor = 'blue' | 'purple' | 'green' | 'pink' | 'amber';

export interface WorkspaceFolder {
  id: string;
  name: string;
  parentId: string | null;
  order: number;
  color?: FolderColor;
  updatedAt?: number;
  favorite?: boolean;
  trashedAt?: number;
}

export interface WorkspaceTag {
  id: string;
  name: string;
  color: string;
}

export interface Section {
  id: string;
  groupId?: string;
  name: string;
  viewport: Viewport;
  elements: CanvasElement[];
  settings?: PageSettings;
  favorite?: boolean;
  tags?: string[];
  trashedAt?: number;
}

export interface PageSettings {
  grid: 'default' | 'show' | 'hide';
  paper: 'neutral' | 'warm' | 'cool';
}

export const DEFAULT_PAGE_SETTINGS: PageSettings = { grid: 'default', paper: 'neutral' };

export interface Viewport {
  x: number;
  y: number;
  zoom: number;
}

export interface BaseElement {
  id: string;
  x: number;          // canvas-space, NOT screen-space
  y: number;
  zIndex: number;
}

export interface TextElement extends BaseElement {
  type: 'text';
  width: number;
  height: number | null;   // null = auto-grow
  content: string;         // TipTap HTML
  fontFamily: string;
  fontSize: number;
  color?: string;
  isBold?: boolean;
  favorite?: boolean;
  pinned?: boolean;
  tags?: string[];
}

export interface PdfPageElement extends BaseElement {
  type: 'pdf-page';
  pdfId: string;           // groups pages from one import
  pdfName: string;
  pageNumber: number;
  totalPages: number;
  width: number;           // canvas-space CSS px at zoom 1
  height: number;
  imageKey: string;        // IndexedDB key — NOT a data URL. See §7.
  isLocked: boolean;
}

export interface ImageElement extends BaseElement {
  type: 'image';
  name: string;
  width: number;
  height: number;
  imageKey: string;        // IndexedDB key — NOT a data URL. See §7.
  isLocked: boolean;
}

export interface ArrowElement extends BaseElement {
  type: 'arrow';
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  controlOffset?: number; // perpendicular curvature offset
  color?: string;
  strokeWidth?: number;
  arrowHeadPosition?: 'start' | 'end' | 'both';
}

export interface RectElement extends BaseElement {
  type: 'rect';
  width: number;
  height: number;
  radius: number;          // corner radius in canvas units (rounded by default)
  color?: string;          // stroke colour; empty = theme default
  strokeWidth: number;
}

export type CanvasElement = TextElement | PdfPageElement | ImageElement | ArrowElement | RectElement;

export type ToolMode = 'select' | 'hand' | 'arrow' | 'rect' | 'ai-capture';

/** Last-used text styling, applied to newly created notes. */
export interface TextDefaults {
  fontFamily: string;
  fontSize: number;
  color: string;
  isBold: boolean;
}

/** Last-used shape styling, applied to newly drawn arrows and rectangles. */
export interface ShapeDefaults {
  color: string;
}

/** Answer-tone presets for the "Ask AI" sidebar. */
export type AiTone = 'formal' | 'friendly' | 'genz' | 'hinglish';

/** Connection settings for the right-hand "Ask AI" sidebar (persisted to its own localStorage key). */
export interface AiSettings {
  apiKey: string;
  model: string;
  tone?: AiTone;
}

export interface AiMessage {
  id: string;
  role: 'user' | 'model';
  text: string;
  createdAt: number;
  /** Transient — 'streaming' while tokens arrive, 'error' after a failed request. Stripped on persist. */
  status?: 'streaming' | 'error' | 'done';
}

/** One screenshot-capture conversation in the AI sidebar. */
export interface AiThread {
  id: string;
  createdAt: number;
  imageKey: string;      // IndexedDB key (prefix `ai:`) — NOT a data URL. See §7.
  imageWidth: number;
  imageHeight: number;
  messages: AiMessage[];
}

/** Transient — never persisted */
export interface UiState {
  selectedId: string | null;
  selectedIds: string[];
  editingId: string | null;
  isSidebarOpen: boolean;
  isAiSidebarOpen: boolean;
  isImporting: boolean;
  importProgress: { done: number; total: number } | null;
  activeTool: ToolMode;
  clipboardElements?: CanvasElement[] | null;
  pasteCount?: number;
  textDefaults: TextDefaults;
  shapeDefaults: ShapeDefaults;
}
