export const SCHEMA_VERSION = 17;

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
  resources?: NotebookResource[];
}

export interface NotebookResource {
  id: string;
  kind: 'link' | 'embed';
  title: string;
  url: string;
  pinned?: boolean;
  createdAt: number;
}

export interface SectionGroup {
  id: string;
  name: string;
  collapsed?: boolean;
  /** Parent folder id, or `null`/`undefined` for a top-level folder. */
  parentId?: string | null;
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

export type SectionKind = 'canvas' | 'a4-pages' | 'markdown' | 'document';
export type DocumentFileFormat = 'pdf' | 'docx' | 'pptx';

export interface DocumentConfig {
  /** Original unmodified filename stored inside `<notebookFolder>/documents/`. */
  fileName: string;
  format: DocumentFileFormat;
  fileSize?: number;
  zoom?: number;
}
export type MarkdownFontStyle = 'sans' | 'serif' | 'mono';
export type MarkdownPageWidth = 'normal' | 'wide';
export type MarkdownViewMode = 'rich' | 'source' | 'split';

export interface MarkdownDocumentConfig {
  /** Single `.md` filename stored inside `<notebookFolder>/notes/`. */
  fileName: string;
  pageWidth?: MarkdownPageWidth;
  fontStyle?: MarkdownFontStyle;
  showOutline?: boolean;
  viewMode?: MarkdownViewMode;
}

export const DEFAULT_MARKDOWN_CONFIG: Omit<MarkdownDocumentConfig, 'fileName'> = {
  pageWidth: 'normal',
  fontStyle: 'sans',
  showOutline: false,
  viewMode: 'rich',
};
export type A4Orientation = 'portrait' | 'landscape';
export type A4PageStyle =
  | 'blank'
  | 'ruled'
  | 'dotted'
  | 'grid'
  | 'realistic';

export interface A4MarginMm {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface A4DocumentConfig {
  orientation: A4Orientation;
  pageStyle?: A4PageStyle;
  marginMm: A4MarginMm;
  showPageNumbers: boolean;
  showMargins: boolean;
  fitMode?: 'manual' | 'fit-width' | 'fit-page';
}

export interface A4PageMeta {
  id: string;
  backgroundColor?: string;
  orientation?: A4Orientation;
  pageStyle?: A4PageStyle;
}

export const DEFAULT_A4_CONFIG: A4DocumentConfig = {
  orientation: 'portrait',
  pageStyle: 'blank',
  marginMm: { top: 0, right: 0, bottom: 0, left: 0 },
  showPageNumbers: true,
  showMargins: false,
  fitMode: 'fit-width',
};

export interface Section {
  id: string;
  kind?: SectionKind;
  groupId?: string;
  name: string;
  viewport: Viewport;
  elements: CanvasElement[];
  a4Pages?: A4PageMeta[];
  a4Config?: A4DocumentConfig;
  markdownConfig?: MarkdownDocumentConfig;
  documentConfig?: DocumentConfig;
  scrollTop?: number;
  activePageId?: string;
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
  /** Group hierarchy from outermost to innermost group ID. */
  groupIds?: string[];
}

export type StickyNotePresetId =
  | 'kraft-pad'
  | 'spiral-top'
  | 'spiral-side'
  | 'terracotta-ruled'
  | 'kraft-ruled'
  | 'grid-sheet'
  | 'blush-grid'
  | 'espresso-dots'
  | 'folded-corner'
  | 'polaroid-frame'
  | 'terracotta-stack'
  | 'rounded-kraft';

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
  stickyStyle?: StickyNotePresetId;
}

export interface PdfTextSpan {
  t: string;
  l: string;
  top: string;
  h: string;
  ff: string;
  sx?: string;
  rot?: string;
  eol?: boolean;
}

export interface PdfPageTextLayer {
  width: number;
  height: number;
  spans: PdfTextSpan[];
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
  textKey?: string;        // IndexedDB/disk sidecar JSON key (`pdftext:<pdfId>:<n>`)
  isLocked: boolean;
}

export interface ImageElement extends BaseElement {
  type: 'image';
  name: string;
  width: number;
  height: number;
  imageKey: string;        // IndexedDB key — NOT a data URL. See §7.
  isLocked: boolean;
  borderRadius?: number;
  borderWidth?: number;
  borderColor?: string;
}

export interface PageRegion {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface EmbedSource {
  notebookId: string;
  sectionId: string;
  elementIds: string[];
  region?: PageRegion;
  /** Natural width / height, used to exclude page letterboxing from crops. */
  pageAspect?: number;
  quote?: string;
  seconds?: number;
}

export interface EmbedElement extends BaseElement {
  type: 'embed';
  source: EmbedSource;
  width: number;
  height: number;
}

export interface ResourceElement extends BaseElement, Pick<NotebookResource, 'kind' | 'title' | 'url'> {
  type: 'resource';
  width: number;
  height: number;
  expanded?: boolean;
}

export type AudioFormat = 'webm' | 'm4a';

/**
 * A voice memo recorded in the app. The audio bytes live in IndexedDB/disk
 * under `audioKey`; only the name, duration and waveform peaks are persisted
 * with the notebook.
 */
export interface AudioElement extends BaseElement {
  type: 'audio';
  name: string;
  width: number;
  height: number;
  viewMode?: 'full' | 'compact';
  /** `audio:webm:<uuid>` or `audio:m4a:<uuid>` — NOT a data URL. */
  audioKey: string;
  duration: number;
  /** Normalised 0..1 waveform bars, rendered without decoding the audio. */
  peaks: number[];
  createdAt: number;
}

export type ConnectorRouting = 'curved' | 'straight' | 'orthogonal';
export type ConnectorLineStyle = 'solid' | 'dashed' | 'dotted';
export type ArrowHeadPosition = 'none' | 'start' | 'end' | 'both';

export interface ConnectorBinding {
  elementId: string;
  /** Normalized X coordinate within the target element's bounds (0..1). */
  anchorX: number;
  /** Normalized Y coordinate within the target element's bounds (0..1). */
  anchorY: number;
}

export interface ArrowElement extends BaseElement {
  type: 'arrow';
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  controlOffset?: number; // perpendicular curvature (curved) or mid-segment offset (orthogonal)
  routing?: ConnectorRouting;
  lineStyle?: ConnectorLineStyle;
  label?: string;
  startBinding?: ConnectorBinding | null;
  endBinding?: ConnectorBinding | null;
  color?: string;
  strokeWidth?: number;
  arrowHeadPosition?: ArrowHeadPosition;
}

export type ShapeKind =
  | 'rectangle'
  | 'ellipse'
  | 'diamond'
  | 'triangle'
  | 'pill'
  | 'parallelogram'
  | 'hexagon'
  | 'star'
  | 'callout';

export interface RectElement extends BaseElement {
  type: 'rect';
  shapeKind?: ShapeKind;   // defaults to 'rectangle' when omitted
  width: number;
  height: number;
  radius: number;          // corner radius in canvas units (rounded by default)
  color?: string;          // stroke colour; empty = theme default
  fillColor?: string;      // 'none' = transparent, undefined = auto-tinted, hex = custom fill
  fillOpacity?: number;    // 0..1 when fillColor is set
  lineStyle?: ConnectorLineStyle;
  strokeWidth: number;
  label?: string;
}

export type InkBrush = 'pen' | 'fountain' | 'ballpoint' | 'pencil' | 'highlighter';

export interface InkStyle {
  brush: InkBrush;
  color: string;
  thickness: number;
  opacity: number;
}

export interface InkPoint {
  x: number;
  y: number;
  pressure: number;
  tiltX?: number;
  tiltY?: number;
  /** Starts a separate subpath within a single editable stroke. */
  move?: boolean;
}

export interface InkElement extends BaseElement {
  type: 'ink';
  width: number;
  height: number;
  sourceWidth: number;
  sourceHeight: number;
  points: InkPoint[];
  style: InkStyle;
  straight?: boolean;
}

export type CanvasElement =
  | TextElement
  | PdfPageElement
  | ImageElement
  | ArrowElement
  | RectElement
  | InkElement
  | AudioElement
  | EmbedElement
  | ResourceElement;

export type InkTool = 'ink' | 'ink-eraser' | 'ink-partial-eraser' | 'ink-lasso';
export type ToolMode = 'select' | 'hand' | 'arrow' | 'rect' | 'ai-capture' | InkTool;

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
  shapeKind?: ShapeKind;
  fillColor?: string;
  fillOpacity?: number;
  rectStrokeWidth?: number;
  rectRadius?: number;
  routing?: ConnectorRouting;
  lineStyle?: ConnectorLineStyle;
  strokeWidth?: number;
  arrowHeadPosition?: ArrowHeadPosition;
}

/** Answer-tone presets for the "Ask AI" sidebar. */
export type AiTone = 'formal' | 'friendly' | 'genz' | 'hinglish';

/** Connection settings for Ask AI. The API key is held in memory for the session. */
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

/** Split orientation in the editor tree: horizontal = side-by-side panes, vertical = stacked top/bottom panes. */
export type SplitDirection = 'horizontal' | 'vertical';
export type PaneDropZone = 'left' | 'right' | 'top' | 'bottom' | 'center';

export interface SectionTab {
  id: string;
  notebookId: string;
  sectionId: string;
  viewport: Viewport;
  scrollTop?: number;
  activePageId?: string;
  fitMode?: A4DocumentConfig['fitMode'];
}

export interface EditorLeafNode {
  type: 'leaf';
  id: string;
  tabs: SectionTab[];
  activeTabId: string | null;
}

export interface EditorSplitNode {
  type: 'split';
  id: string;
  direction: SplitDirection;
  /** Normalized percentages summing to 100, aligned 1:1 with `children`. */
  sizes: number[];
  children: EditorNode[];
}

export type EditorNode = EditorLeafNode | EditorSplitNode;

export interface EditorWorkspaceLayout {
  root: EditorNode | null;
  activePaneId: string | null;
  maximizedPaneId: string | null;
}

/** Transient — never persisted */
export interface UiState {
  selectedId: string | null;
  selectedIds: string[];
  /** Group ID currently entered for sub-selection/editing, or null for root canvas. */
  activeGroupId: string | null;
  editingId: string | null;
  isSidebarOpen: boolean;
  isAiSidebarOpen: boolean;
  isResourceSidebarOpen: boolean;
  isBacklinksPanelOpen?: boolean;
  isImporting: boolean;
  importProgress: { done: number; total: number } | null;
  activeTool: ToolMode;
  clipboardElements?: CanvasElement[] | null;
  pasteCount?: number;
  textDefaults: TextDefaults;
  shapeDefaults: ShapeDefaults;
}
