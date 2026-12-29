import { useNotesStore } from '../store/useNotesStore';
import type { EmbedElement } from '../types';
import { containedPage, resolveEmbed, projectRegion, type ResolvedEmbed } from './embeds';
import { measureElementsBox } from './canvasGrouping';
import { formatAudioTime } from './audio';
import { save } from '@tauri-apps/plugin-dialog';
import { writeExportFile } from '../services/exportFile';
import katex from 'katex';
import { highlightCodeElementsInDom } from './codeHighlight';
import { sanitizedNoteContent } from './noteHtml';
import {
  ArrowElement,
  CanvasElement,
  ImageElement,
  PdfPageElement,
  RectElement,
  TextElement,
} from '../types';
import { acquirePageImageUrl } from '../store/imageStore';
import { resolveShapeColor } from './color';
import {
  buildShapeSvgPath,
  getShapeDashArray,
  resolveShapeFill,
} from './shapeGeometry';
import { drawVectorInk } from './exportInk';
import { boundsIntersect, cachedInkPath, inkColor } from './inkGeometry';
import { computeConnectorGeometry, type ComputedConnectorGeometry } from './connectorGeometry';
import { RESOURCE_CARD_HEIGHT } from './resourceCard';
import { formatResourceHost, parseExternalUrl, resourceDestination } from './resourceUrl';

/* -------------------------------------------------------------------------- */
/*  Public types                                                              */
/* -------------------------------------------------------------------------- */

export type PdfPaperSize = 'a4' | 'letter';
export type PdfOrientation = 'auto' | 'portrait' | 'landscape';

export interface PdfExportOptions {
  paper?: PdfPaperSize;
  orientation?: PdfOrientation;
  /** Page background colour. Default: '#ffffff'. */
  backgroundColor?: string;
  /** Footer with "Page 1 of 12". Default: true. */
  includePageNumbers?: boolean;
  /** Notebook + section name strip above each page. Default: true. */
  includeHeader?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: PdfExportProgress) => void;
}

export interface PdfExportProgress {
  phase: 'preparing' | 'rendering' | 'saving';
  done: number;
  total: number;
  message: string;
}

export interface PdfExportResult {
  /** False when the user dismissed the native "save as" dialog. */
  saved: boolean;
  pages: number;
}

export class PdfExportCancelled extends Error {
  constructor() {
    super('PDF export cancelled');
    this.name = 'PdfExportCancelled';
  }
}

/* -------------------------------------------------------------------------- */
/*  Print geometry                                                            */
/* -------------------------------------------------------------------------- */

const MM_PER_INCH = 25.4;
/** Canvas units are CSS pixels, so natural size on paper is 96 dpi. */
const UNITS_PER_MM = 96 / MM_PER_INCH;
/** Render resolution of each page raster. 200 dpi keeps text crisp without bloat. */
const OUTPUT_DPI = 200;

const MARGIN_MM = { top: 17, right: 15, bottom: 17, left: 15 };

const PAPER_MM: Record<PdfPaperSize, { width: number; height: number }> = {
  a4: { width: 210, height: 297 },
  letter: { width: 215.9, height: 279.4 },
};

const NOTE_FONT_FALLBACK = 'Comic Sans MS, Comic Neue, cursive, sans-serif';
const INK = '#1f2937';

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface PlacedBox extends Box {
  el: CanvasElement;
}

interface PageRegion {
  /** Canvas-space window this page shows. */
  left: number;
  top: number;
  width: number;
  height: number;
}

interface PageLayout {
  region: PageRegion;
  /** Canvas units -> page units. */
  scale: number;
  /** Elements visible inside this page's strip. */
  elements: CanvasElement[];
}

interface PdfLayout {
  pages: PageLayout[];
  paperWidthMm: number;
  paperHeightMm: number;
  paperUnitsW: number;
  paperUnitsH: number;
  marginUnits: { top: number; right: number; bottom: number; left: number };
  contentUnits: { width: number; height: number };
}

interface ExportPalette {
  isDark: boolean;
  background: string;
  mutedInk: string;
  rule: string;
  wordmark: string;
  placeholder: string;
}

/* -------------------------------------------------------------------------- */
/*  Small helpers                                                             */
/* -------------------------------------------------------------------------- */

function nextFrame(): Promise<void> {
  return new Promise((resolve) => {
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(() => setTimeout(resolve, 0));
    } else {
      setTimeout(resolve, 0);
    }
  });
}

function assertLive(signal?: AbortSignal) {
  if (signal?.aborted) throw new PdfExportCancelled();
}

/** Relative luminance of a CSS colour, used to keep light-on-dark text printable. */
function luminance(color: string): number {
  const value = color.trim().toLowerCase();
  if (value === 'white') return 1;
  if (value === 'black') return 0;
  const hex = value.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
  if (!hex) return 0.5;
  const raw = hex[1].length === 3 ? hex[1].split('').map((c) => c + c).join('') : hex[1];
  const r = parseInt(raw.slice(0, 2), 16) / 255;
  const g = parseInt(raw.slice(2, 4), 16) / 255;
  const b = parseInt(raw.slice(4, 6), 16) / 255;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Notes written for dark mode use light ink; flip it so paper stays readable. */
function resolveExportInk(color: string | undefined, darkPaper = false): string {
  if (!color) return darkPaper ? '#f3f4f6' : INK;
  const value = luminance(color);
  if (darkPaper) return value < 0.32 ? '#f3f4f6' : color;
  return value > 0.78 ? INK : color;
}

function createExportPalette(background: string): ExportPalette {
  const isDark = luminance(background) < 0.45;
  return {
    isDark,
    background,
    mutedInk: isDark ? 'rgba(255, 255, 255, 0.62)' : '#9ca3af',
    rule: isDark ? 'rgba(255, 255, 255, 0.14)' : '#e5e7eb',
    wordmark: isDark ? 'rgba(255, 255, 255, 0.24)' : '#c7cbd1',
    placeholder: isDark ? 'rgba(255, 255, 255, 0.08)' : '#f3f4f6',
  };
}

function sanitiseFilename(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]+/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 100);
  return `${cleaned || 'Notebook export'}.pdf`;
}

/* -------------------------------------------------------------------------- */
/*  Arrow geometry (shared by arrow bounds and raster pass)                   */
/* -------------------------------------------------------------------------- */

function arrowBox(el: ArrowElement): Box {
  const { bounds } = computeConnectorGeometry(el);
  return { x: bounds.x, y: bounds.y, w: bounds.width, h: bounds.height };
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  arrow: ArrowElement,
  originX: number,
  originY: number,
  scale: number,
  darkPaper = false,
  paperBg = '#ffffff'
) {
  const geo: ComputedConnectorGeometry = computeConnectorGeometry(arrow);
  const arrowColor = resolveExportInk(
    arrow.color || resolveShapeColor(arrow.color, false),
    darkPaper
  );

  ctx.save();
  ctx.scale(scale, scale);
  ctx.translate(-originX, -originY);

  ctx.beginPath();
  for (const seg of geo.strokeSegments) {
    if (seg.kind === 'move') ctx.moveTo(seg.x, seg.y);
    else if (seg.kind === 'line') ctx.lineTo(seg.x, seg.y);
    else ctx.quadraticCurveTo(seg.cpx, seg.cpy, seg.x, seg.y);
  }
  ctx.strokeStyle = arrowColor;
  ctx.lineWidth = geo.strokeWidth;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  if (geo.dashPattern) ctx.setLineDash(geo.dashPattern);
  ctx.stroke();
  ctx.setLineDash([]);

  const drawHead = (head: ComputedConnectorGeometry['startHead']) => {
    ctx.beginPath();
    ctx.moveTo(head.tipX, head.tipY);
    ctx.lineTo(head.leftX, head.leftY);
    ctx.lineTo(head.rightX, head.rightY);
    ctx.closePath();
    ctx.fillStyle = arrowColor;
    ctx.fill();
  };

  if (geo.arrowHeadPosition === 'start' || geo.arrowHeadPosition === 'both') drawHead(geo.startHead);
  if (geo.arrowHeadPosition === 'end' || geo.arrowHeadPosition === 'both') drawHead(geo.endHead);

  if (arrow.label) {
    ctx.font = '500 12px -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const textWidth = ctx.measureText(arrow.label).width;
    const pillW = textWidth + 14;
    const pillH = 20;
    const pillX = geo.labelPos.x - pillW / 2;
    const pillY = geo.labelPos.y - pillH / 2;
    ctx.fillStyle = paperBg;
    ctx.beginPath();
    ctx.roundRect(pillX, pillY, pillW, pillH, 5);
    ctx.fill();
    ctx.strokeStyle = darkPaper ? 'rgba(255,255,255,0.14)' : 'rgba(0,0,0,0.12)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.fillStyle = arrowColor;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(arrow.label, geo.labelPos.x, geo.labelPos.y);
  }

  ctx.restore();
}

/* -------------------------------------------------------------------------- */
/*  Text measurement + DOM construction                                       */
/* -------------------------------------------------------------------------- */

/** Builds the same note markup the canvas uses, so print typography matches. */
function createTextNote(el: TextElement, scale: number, darkPaper = false): HTMLDivElement {
  const width = Math.max(48, el.width || 340);

  const card = document.createElement('div');
  card.style.boxSizing = 'border-box';
  card.style.width = `${width * scale}px`;
  card.style.padding = `${8 * scale}px`;
  card.style.fontFamily = el.fontFamily || NOTE_FONT_FALLBACK;
  card.style.fontSize = `${(el.fontSize || 18) * scale}px`;
  card.style.fontWeight = el.isBold ? '700' : '400';
  card.style.color = resolveExportInk(el.color, darkPaper);
  card.style.overflowWrap = 'anywhere';
  card.style.wordBreak = 'break-word';

  const body = document.createElement('div');
  body.className = 'notebook-note';
  if (darkPaper) body.setAttribute('data-pdf-dark', 'true');
  body.style.lineHeight = '1.6';
  body.appendChild(sanitizedNoteContent(el.content));

  for (const mathEl of body.querySelectorAll<HTMLElement>('[data-type="inline-math"], [data-type="block-math"]')) {
    const latex = (mathEl.getAttribute('data-latex') ?? '').trim();
    const isBlock = mathEl.getAttribute('data-type') === 'block-math';
    mathEl.className = isBlock ? 'notebook-math-block' : 'notebook-math-inline';
    if (!latex) continue;
    try {
      katex.render(latex, mathEl, { displayMode: isBlock, throwOnError: false, strict: false });
    } catch {
      mathEl.textContent = latex;
    }
  }
  highlightCodeElementsInDom(body);

  card.appendChild(body);

  return card;
}

async function measureTextHeights(
  textElements: TextElement[],
  signal: AbortSignal | undefined,
  onProgress: PdfExportOptions['onProgress']
): Promise<Map<string, number>> {
  const heights = new Map<string, number>();
  if (textElements.length === 0) return heights;

  const host = document.createElement('div');
  host.setAttribute('aria-hidden', 'true');
  host.style.cssText =
    'position:fixed;left:-12000px;top:0;width:1600px;height:0;overflow:visible;pointer-events:none;opacity:0;contain:layout style;';
  document.body.appendChild(host);

  try {
    for (let i = 0; i < textElements.length; i++) {
      assertLive(signal);
      const el = textElements[i];
      const card = createTextNote(el, 1);
      host.appendChild(card);
      const height = Math.max(24, Math.ceil(card.getBoundingClientRect().height));
      heights.set(el.id, height);
      host.removeChild(card);

      if (i % 12 === 11) {
        onProgress?.({
          phase: 'preparing',
          done: i + 1,
          total: textElements.length,
          message: 'Measuring notes…',
        });
        await nextFrame();
      }
    }
  } finally {
    host.remove();
  }

  return heights;
}

/* -------------------------------------------------------------------------- */
/*  Layout planning                                                           */
/* -------------------------------------------------------------------------- */

function elementBox(el: CanvasElement, textHeights: Map<string, number>): Box {
  switch (el.type) {
    case 'arrow':
      return arrowBox(el);
    case 'text': {
      const width = Math.max(48, el.width || 340);
      const height = textHeights.get(el.id) ?? el.height ?? Math.max(80, (el.fontSize || 18) * 4);
      return { x: el.x, y: el.y, w: width, h: height };
    }
    case 'embed':
    case 'resource':
    case 'audio':
    case 'ink':
      return { x: el.x, y: el.y, w: el.width, h: el.height };
    case 'pdf-page':
    case 'image':
    case 'rect':
      return { x: el.x, y: el.y, w: Math.max(8, el.width), h: Math.max(8, el.height) };
    default:
      return { x: 0, y: 0, w: 1, h: 1 };
  }
}

function unionBounds(boxes: PlacedBox[]): { top: number; bottom: number; left: number; right: number } {
  let top = Infinity;
  let bottom = -Infinity;
  let left = Infinity;
  let right = -Infinity;
  for (const box of boxes) {
    top = Math.min(top, box.y);
    bottom = Math.max(bottom, box.y + box.h);
    left = Math.min(left, box.x);
    right = Math.max(right, box.x + box.w);
  }
  return { top, bottom, left, right };
}

/**
 * Divides the section's bounding rectangle into horizontal strips.
 *
 * The rectangle spans from the top-left of the top-left-most element to the
 * bottom-right of the bottom-right-most element. Its width is fitted to the
 * printable page width, then it is sliced top-to-bottom into page-sized bands.
 * Every page shows a vertical slice of the same rectangle, so content keeps its
 * position on the canvas instead of being re-flowed into columns.
 */
function planSheet(boxes: PlacedBox[], paper: PdfPaperSize, landscape: boolean): PdfLayout | null {
  const base = PAPER_MM[paper];
  const paperWidthMm = landscape ? base.height : base.width;
  const paperHeightMm = landscape ? base.width : base.height;
  const contentWidthMm = paperWidthMm - MARGIN_MM.left - MARGIN_MM.right;
  const contentHeightMm = paperHeightMm - MARGIN_MM.top - MARGIN_MM.bottom;

  const paperUnitsW = paperWidthMm * UNITS_PER_MM;
  const paperUnitsH = paperHeightMm * UNITS_PER_MM;
  const marginUnits = {
    top: MARGIN_MM.top * UNITS_PER_MM,
    right: MARGIN_MM.right * UNITS_PER_MM,
    bottom: MARGIN_MM.bottom * UNITS_PER_MM,
    left: MARGIN_MM.left * UNITS_PER_MM,
  };
  const contentUnits = {
    width: contentWidthMm * UNITS_PER_MM,
    height: contentHeightMm * UNITS_PER_MM,
  };

  const bounds = unionBounds(boxes);
  const boundsWidth = Math.max(1, bounds.right - bounds.left);
  const boundsHeight = Math.max(1, bounds.bottom - bounds.top);

  // Always fit the full width, but never enlarge content past its natural size.
  const scale = Math.min(1, contentUnits.width / boundsWidth);
  const windowW = contentUnits.width / scale;
  const windowH = contentUnits.height / scale;

  // Centre the rectangle horizontally. The first strip starts exactly at its
  // top edge, so nothing above the first page is lost.
  const regionLeft = bounds.left - (windowW - boundsWidth) / 2;
  const pageCount = Math.max(1, Math.ceil(boundsHeight / windowH - 1e-6));
  if (!Number.isFinite(pageCount) || pageCount > 1000) return null;

  const pages: PageLayout[] = [];
  for (let index = 0; index < pageCount; index++) {
    const region: PageRegion = {
      left: regionLeft,
      top: bounds.top + index * windowH,
      width: windowW,
      height: windowH,
    };
    pages.push({ region, scale, elements: [] });
  }
  // Visit only the vertical strips an element can intersect. Keep the existing
  // paint order within each page and the strict edge checks at each cut.
  for (const box of boxes) {
    if (box.x >= regionLeft + windowW || box.x + box.w <= regionLeft) continue;
    const first = Math.max(0, Math.floor((box.y - bounds.top) / windowH));
    const last = Math.min(pageCount - 1, Math.floor((box.y + box.h - bounds.top) / windowH));
    for (let index = first; index <= last; index++) {
      const page = pages[index];
      if (box.y < page.region.top + windowH && box.y + box.h > page.region.top) page.elements.push(box.el);
    }
  }

  return {
    pages,
    paperWidthMm,
    paperHeightMm,
    paperUnitsW,
    paperUnitsH,
    marginUnits,
    contentUnits,
  };
}

function planLayout(
  elements: CanvasElement[],
  textHeights: Map<string, number>,
  paper: PdfPaperSize,
  orientation: PdfOrientation
): PdfLayout {
  const boxes = elements.map((el) => ({ ...elementBox(el, textHeights), el }));

  if (orientation !== 'auto') {
    const layout = planSheet(boxes, paper, orientation === 'landscape');
    if (!layout) throw new Error('This canvas spans too many pages. Bring its content closer together to export it.');
    return layout;
  }

  // Auto: prefer fewer sheets, then the orientation that prints larger.
  const portrait = planSheet(boxes, paper, false);
  const landscape = planSheet(boxes, paper, true);
  if (!portrait) {
    if (landscape) return landscape;
    throw new Error('This canvas spans too many pages. Bring its content closer together to export it.');
  }
  if (!landscape) return portrait;

  if (portrait.pages.length !== landscape.pages.length) {
    return portrait.pages.length < landscape.pages.length ? portrait : landscape;
  }

  const portraitScale = portrait.pages[0]?.scale ?? 1;
  const landscapeScale = landscape.pages[0]?.scale ?? 1;
  return landscapeScale > portraitScale + 1e-4 ? landscape : portrait;
}

/* -------------------------------------------------------------------------- */
/*  Page rendering                                                            */
/* -------------------------------------------------------------------------- */

interface PageMeta {
  notebookName: string;
  sectionName: string;
  includeHeader: boolean;
  includePageNumbers: boolean;
  pageNumber: number;
  totalPages: number;
}

function addHeaderFooter(
  root: HTMLDivElement,
  layout: PdfLayout,
  meta: PageMeta,
  palette: ExportPalette
) {
  const { paperUnitsW, marginUnits } = layout;
  const smallUnit = Math.max(8, marginUnits.top * 0.22);
  const ink = palette.mutedInk;
  const innerLeft = marginUnits.left;
  const innerRight = paperUnitsW - marginUnits.right;
  const headerBaseline = marginUnits.top * 0.42;

  if (meta.includeHeader) {
    const left = document.createElement('span');
    left.textContent = meta.notebookName.toUpperCase();
    left.style.cssText = `position:absolute;left:${innerLeft}px;top:${headerBaseline}px;max-width:${
      (innerRight - innerLeft) * 0.5
    }px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-size:${smallUnit}px;letter-spacing:${
      smallUnit * 0.1
    }px;color:${ink};font-weight:600;`;

    const right = document.createElement('span');
    right.textContent = meta.sectionName;
    right.style.cssText = `position:absolute;right:${
      paperUnitsW - innerRight
    }px;top:${headerBaseline}px;max-width:${
      (innerRight - innerLeft) * 0.5
    }px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:right;font-size:${smallUnit}px;color:${ink};`;

    const rule = document.createElement('div');
    rule.style.cssText = `position:absolute;left:${innerLeft}px;right:${
      paperUnitsW - innerRight
    }px;top:${headerBaseline + smallUnit * 1.6}px;height:${Math.max(
      0.6,
      smallUnit * 0.08
    )}px;background:${palette.rule};`;

    root.append(left, right, rule);
  }

  if (meta.includePageNumbers) {
    const footer = document.createElement('span');
    footer.textContent = `${meta.pageNumber} / ${meta.totalPages}`;
    footer.style.cssText = `position:absolute;right:${
      paperUnitsW - innerRight
    }px;bottom:${marginUnits.bottom * 0.4}px;font-size:${smallUnit}px;letter-spacing:${
      smallUnit * 0.08
    }px;color:${ink};`;

    const wordmark = document.createElement('span');
    wordmark.textContent = 'NOTEBOOK';
    wordmark.style.cssText = `position:absolute;left:${innerLeft}px;bottom:${
      marginUnits.bottom * 0.4
    }px;font-size:${smallUnit * 0.9}px;letter-spacing:${smallUnit * 0.16}px;color:${
      palette.wordmark
    };font-weight:600;`;

    root.append(footer, wordmark);
  }
}

function buildPageElement(
  page: PageLayout,
  layout: PdfLayout,
  meta: PageMeta,
  imageUrls: Map<string, string>,
  palette: ExportPalette,
  vectorIds: ReadonlySet<string>
): HTMLDivElement {
  const root = document.createElement('div');
  root.style.cssText = `position:absolute;left:-12000px;top:0;width:${layout.paperUnitsW}px;height:${layout.paperUnitsH}px;background:${palette.background};overflow:hidden;pointer-events:none;z-index:-1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;`;
  root.setAttribute('data-pdf-export-page', 'true');

  addHeaderFooter(root, layout, meta, palette);

  // Decoration may stick out of the content box; keep it out of the header and
  // footer by clipping everything to the printable area.
  const content = document.createElement('div');
  content.style.position = 'absolute';
  content.style.left = `${layout.marginUnits.left}px`;
  content.style.top = `${layout.marginUnits.top}px`;
  content.style.width = `${layout.contentUnits.width}px`;
  content.style.height = `${layout.contentUnits.height}px`;
  content.style.overflow = 'hidden';
  root.appendChild(content);

  const { scale, region } = page;
  const sorted = [...page.elements]
    .filter((el) => el.type !== 'arrow' && !vectorIds.has(el.id))
    .sort((a, b) => a.zIndex - b.zIndex);

  appendStaticElements(content, sorted, region, scale, imageUrls, palette);
  return root;
}

// Cache only detached templates. Repeated views of math or code can clone
// the sanitized DOM without sharing nodes or keeping mounted cards alive.
const noteTemplates = new WeakMap<TextElement, {dark:boolean;node:HTMLDivElement}>();
function previewNote(note:TextElement,dark:boolean) {
  let cached = noteTemplates.get(note);
  if (!cached || cached.dark !== dark) {
    cached = {dark,node:createTextNote(note,1,dark)};
    noteTemplates.set(note,cached);
  }
  return cached.node.cloneNode(true) as HTMLDivElement;
}

function appendStaticElements(content: HTMLElement, sorted: CanvasElement[],
  region: { left: number; top: number }, scale: number, imageUrls: Map<string,string>, palette: ExportPalette) {
  for (const el of sorted) {
    const left = (el.x - region.left) * scale;
    const top = (el.y - region.top) * scale;
    if (el.type === 'embed' || el.type === 'audio' || el.type === 'resource') {
      const node = document.createElement('div');
      Object.assign(node.style, { position: 'absolute', left: left+'px', top: top+'px',
        width: el.width+'px', height: el.height+'px', transformOrigin: '0 0',
        transform: 'scale('+scale+')', zIndex: String(el.zIndex), overflow: 'hidden' });
      if (el.type === 'embed') node.dataset.printEmbed = el.id;
      else if (el.type === 'audio') {
        node.textContent = '♫  ' + el.name + '  ·  ' + formatAudioTime(el.duration);
        node.style.cssText += ';display:flex;align-items:center;padding:12px;font:500 14px system-ui;background:' +
          palette.placeholder + ';color:' + resolveExportInk(undefined, palette.isDark);
      } else {
        node.style.cssText += ';padding:8px 12px;border-radius:8px;box-sizing:border-box;font:14px system-ui;background:' +
          palette.placeholder + ';color:' + resolveExportInk(undefined, palette.isDark);
        const title = document.createElement('div');
        title.textContent = el.title;
        title.style.cssText = 'font-weight:600;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;';
        const host = document.createElement('div');
        host.textContent = formatResourceHost(el.url);
        host.style.fontSize = '11px';
        node.append(title, host);
      }
      content.appendChild(node);
      continue;
    }
    if (el.type === 'arrow') {
      const box = arrowBox(el);
      const surface = document.createElement('canvas');
      const ratio = Math.min(2, 4096 / Math.max(1, box.w, box.h));
      surface.width = Math.ceil((box.w + 8) * ratio);
      surface.height = Math.ceil((box.h + 8) * ratio);
      Object.assign(surface.style, { position: 'absolute', left: (box.x-region.left-4)+'px',
        top: (box.y-region.top-4)+'px', width: (box.w+8)+'px', height: (box.h+8)+'px', zIndex: String(el.zIndex) });
      const ctx = surface.getContext('2d');
      if (ctx) drawArrow(ctx, el, box.x-4, box.y-4, ratio, palette.isDark, palette.background);
      content.appendChild(surface);
      continue;
    }

    if (el.type === 'text') {
      const note = scale === 1 ? previewNote(el,palette.isDark) : createTextNote(el, scale, palette.isDark);
      note.style.position = 'absolute';
      note.style.left = `${left}px`;
      note.style.top = `${top}px`;
      note.style.zIndex = String(el.zIndex);
      content.appendChild(note);
      continue;
    }

    if (el.type === 'pdf-page' || el.type === 'image') {
      const image = el as PdfPageElement | ImageElement;
      const wrapper = document.createElement('div');
      const isPdf = el.type === 'pdf-page';
      const maxRadius = Math.max(0, Math.min(image.width, image.height) / 2);
      const rawRadius = isPdf
        ? 16
        : Math.max(0, Math.min((el as ImageElement).borderRadius ?? 0, maxRadius));
      const radius = rawRadius * scale;
      wrapper.style.position = 'absolute';
      wrapper.style.left = `${left}px`;
      wrapper.style.top = `${top}px`;
      wrapper.style.width = `${image.width * scale}px`;
      wrapper.style.height = `${image.height * scale}px`;
      wrapper.style.borderRadius = `${radius}px`;
      wrapper.style.overflow = 'hidden';
      wrapper.style.boxSizing = 'border-box';
      wrapper.style.zIndex = String(el.zIndex);
      if (!isPdf) {
        const imgEl = el as ImageElement;
        const borderW = Math.max(0, imgEl.borderWidth ?? 0);
        if (borderW > 0) {
          const borderInk = resolveExportInk(
            resolveShapeColor(imgEl.borderColor, false),
            palette.isDark
          );
          wrapper.style.border = `${Math.max(1, borderW * scale)}px solid ${borderInk}`;
        }
      }
      if (isPdf) {
        wrapper.style.background = palette.placeholder;
        wrapper.style.boxShadow = `0 ${Math.max(1, scale)}px ${Math.max(
          2,
          10 * scale
        )}px ${palette.isDark ? 'rgba(0, 0, 0, 0.45)' : 'rgba(17, 24, 39, 0.10)'}`;
      }

      const url = imageUrls.get(image.imageKey);
      if (url) {
        const img = document.createElement('img');
        img.src = url;
        img.alt = '';
        img.style.width = '100%';
        img.style.height = '100%';
        img.style.objectFit = 'fill';
        img.style.display = 'block';
        wrapper.appendChild(img);
      } else {
        const missing = document.createElement('div');
        missing.textContent = 'Image unavailable';
        missing.style.cssText = `width:100%;height:100%;display:flex;align-items:center;justify-content:center;color:${palette.mutedInk};font-family:sans-serif;font-size:11px;`;
        wrapper.appendChild(missing);
      }

      content.appendChild(wrapper);
      continue;
    }

    if (el.type === 'rect') {
      const rect = el as RectElement;
      const stroke = resolveExportInk(resolveShapeColor(rect.color, false), palette.isDark);
      const fillBase = resolveShapeFill(rect, stroke, palette.isDark);
      const shapeKind = rect.shapeKind ?? 'rectangle';
      const sw = Math.max(0, rect.strokeWidth) * scale;
      const radius = Math.min(rect.radius, rect.width / 2, rect.height / 2);
      const pathD = buildShapeSvgPath(shapeKind, 0, 0, rect.width, rect.height, radius);
      const dashArray = getShapeDashArray(rect.lineStyle, rect.strokeWidth);

      const container = document.createElement('div');
      container.style.position = 'absolute';
      container.style.left = `${left}px`;
      container.style.top = `${top}px`;
      container.style.width = `${rect.width * scale}px`;
      container.style.height = `${rect.height * scale}px`;
      container.style.zIndex = String(el.zIndex);

      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', `0 0 ${Math.max(1, rect.width)} ${Math.max(1, rect.height)}`);
      svg.setAttribute('width', String(rect.width * scale));
      svg.setAttribute('height', String(rect.height * scale));
      svg.style.overflow = 'visible';
      svg.style.display = 'block';
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', pathD);
      path.setAttribute('fill', fillBase);
      path.setAttribute('stroke', rect.strokeWidth > 0 ? stroke : 'none');
      path.setAttribute('stroke-width', String(rect.strokeWidth));
      if (dashArray) path.setAttribute('stroke-dasharray', dashArray);
      path.setAttribute('stroke-linecap', rect.lineStyle === 'dotted' ? 'round' : 'butt');
      path.setAttribute('stroke-linejoin', 'round');
      svg.appendChild(path);
      container.appendChild(svg);

      if (rect.label) {
        const labelEl = document.createElement('div');
        labelEl.textContent = rect.label;
        labelEl.style.position = 'absolute';
        labelEl.style.inset = '0';
        labelEl.style.display = 'flex';
        labelEl.style.alignItems = 'center';
        labelEl.style.justifyContent = 'center';
        labelEl.style.padding = `${4 * scale}px ${10 * scale}px`;
        if (shapeKind === 'callout') {
          labelEl.style.paddingBottom = `${rect.height * 0.18 * scale}px`;
        }
        labelEl.style.textAlign = 'center';
        labelEl.style.fontSize = `${13 * scale}px`;
        labelEl.style.fontWeight = '600';
        labelEl.style.lineHeight = '1.3';
        labelEl.style.color = palette.isDark ? '#f1f5f9' : '#111827';
        labelEl.style.whiteSpace = 'pre-wrap';
        labelEl.style.wordBreak = 'break-word';
        container.appendChild(labelEl);
      }

      void sw;
      content.appendChild(container);
      continue;
    }

    if (el.type === 'ink') {
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', `0 0 ${el.sourceWidth} ${el.sourceHeight}`);
      svg.setAttribute('width', String(el.width * scale));
      svg.setAttribute('height', String(el.height * scale));
      svg.setAttribute('preserveAspectRatio', 'none');
      svg.style.cssText = `position:absolute;left:${left}px;top:${top}px;z-index:${el.zIndex};`;
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', cachedInkPath(el));
      path.setAttribute('fill', inkColor(el.style.color, palette.isDark));
      path.setAttribute('opacity', String(el.style.opacity));
      svg.appendChild(path);
      content.appendChild(svg);
    }
  }
}

/* -------------------------------------------------------------------------- */
/*  Image preloading                                                          */
/* -------------------------------------------------------------------------- */

async function loadImageUrls(
  elements: CanvasElement[],
  releases: Array<() => void>,
  signal?: AbortSignal
): Promise<Map<string, string>> {
  const keys = new Set<string>();
  for (const el of elements) {
    if ((el.type === 'pdf-page' || el.type === 'image') && el.imageKey) keys.add(el.imageKey);
  }

  const map = new Map<string, string>();
  const list = Array.from(keys);

  for (let i = 0; i < list.length; i++) {
    assertLive(signal);
    const image = acquirePageImageUrl(list[i]);
    releases.push(image.release);
    const url = await image.url;
    if (url) {
      map.set(list[i], url);
      try {
        const img = new Image();
        img.src = url;
        if (typeof img.decode === 'function') await img.decode();
      } catch {
        // A broken image should not abort the whole export.
      }
    }
    if (i % 4 === 3) await nextFrame();
  }

  return map;
}

/* -------------------------------------------------------------------------- */
/*  Public entry point                                                        */
/* -------------------------------------------------------------------------- */

export async function exportSectionToPdf(
  elements: CanvasElement[],
  notebookName: string,
  sectionName: string,
  options: PdfExportOptions = {}
): Promise<PdfExportResult> {
  const {
    paper = 'a4',
    orientation = 'auto',
    backgroundColor = '#ffffff',
    includePageNumbers = true,
    includeHeader = true,
    signal,
    onProgress,
  } = options;

  if (elements.length === 0) {
    throw new Error('This section is empty — add a note or import a page first.');
  }

  const palette = createExportPalette(backgroundColor);

  const filename = sanitiseFilename(`${notebookName || 'Notebook'} - ${sectionName || 'Section'}`);

  // Ask where to save before doing any heavy work so cancelling is instant.
  let savePath: string | null = null;
  const isTauri = typeof window !== 'undefined' && Boolean((window as any).__TAURI_INTERNALS__);

  if (isTauri) {
    savePath = await save({
      defaultPath: filename,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!savePath) return { saved: false, pages: 0 };
  }

  assertLive(signal);
  const [{ default: html2canvas }, { jsPDF, GState }] = await Promise.all([
    import('html2canvas-pro'),
    import('jspdf'),
  ]);
  assertLive(signal);
  onProgress?.({ phase: 'preparing', done: 0, total: 1, message: 'Preparing export…' });
  await nextFrame();

  try {
    await document.fonts?.ready;
  } catch {
    // Older WebViews can reject here; rendering still works with fallbacks.
  }

  const textElements = elements.filter((el): el is TextElement => el.type === 'text');
  const textHeights = await measureTextHeights(textElements, signal, onProgress);

  assertLive(signal);
  const layout = planLayout(elements, textHeights, paper, orientation);

  if (layout.pages.length === 0) {
    throw new Error('Nothing on this canvas could be laid out.');
  }

  onProgress?.({
    phase: 'preparing',
    done: 0,
    total: layout.pages.length,
    message: `Laying out ${layout.pages.length} page${layout.pages.length === 1 ? '' : 's'}…`,
  });
  await nextFrame();

  const releases: Array<() => void> = [];
  try {
    const imageUrls = await loadImageUrls(elements, releases, signal);

    const doc = new jsPDF({
      orientation: layout.paperWidthMm >= layout.paperHeightMm ? 'landscape' : 'portrait',
      unit: 'mm',
      format: [layout.paperWidthMm, layout.paperHeightMm],
      compress: true,
    });

    doc.setProperties({
      title: `${notebookName} — ${sectionName}`,
      subject: `${layout.pages.length}-page export from Notebook`,
      author: 'Notebook',
      creator: 'Notebook',
    });

    const outputWidth = Math.round((layout.paperWidthMm / MM_PER_INCH) * OUTPUT_DPI);
    const outputScale = outputWidth / layout.paperUnitsW;
    const pageWidthMm = doc.internal.pageSize.getWidth();
    const pageHeightMm = doc.internal.pageSize.getHeight();

    for (let index = 0; index < layout.pages.length; index++) {
      assertLive(signal);

      const page = layout.pages[index];
      onProgress?.({
        phase: 'rendering',
        done: index,
        total: layout.pages.length,
        message: `Rendering page ${index + 1} of ${layout.pages.length}…`,
      });
      await nextFrame();
      assertLive(signal);

      // Keep consecutive top layers as ink vectors. An ink stroke covered by a
      // raster layer needs to be painted into that same raster to preserve z order.
      const ordered = [...page.elements].reverse().sort((a, b) => b.zIndex - a.zIndex);
      const blockers: Array<{ x: number; y: number; width: number; height: number }> = [];
      const vectorInk = [];
      for (const element of ordered) {
        const { x, y, w, h } = elementBox(element, textHeights);
        const bounds = { x, y, width: w, height: h };
        if (element.type === 'ink' && !blockers.some((other) => boundsIntersect(bounds, other))) {
          vectorInk.push(element);
        } else blockers.push(bounds);
      }
      vectorInk.reverse();
      const pageElement = buildPageElement(
        page,
        layout,
        {
          notebookName,
          sectionName,
          includeHeader,
          includePageNumbers,
          pageNumber: index + 1,
          totalPages: layout.pages.length,
        },
        imageUrls,
        palette,
        new Set(vectorInk.map((ink) => ink.id))
      );

      document.body.appendChild(pageElement);
      const pageReleases: Array<() => void> = [];

      try {
        for (const host of pageElement.querySelectorAll<HTMLElement>('[data-print-embed]')) {
          const embed = page.elements.find(item => item.id === host.dataset.printEmbed);
          if (embed?.type === 'embed') {
            const render = mountEmbed(host, embed, resolveEmbed(useNotesStore.getState().notebooks, embed), palette.isDark, true);
            pageReleases.push(render.release);
            await render.ready;
          }
        }
        // Make sure every <img> has decoded before html2canvas snapshots the page.
        const pending = Array.from(pageElement.querySelectorAll('img')).map((img) =>
          img.complete
            ? Promise.resolve()
            : new Promise<void>((resolve) => {
                img.onload = () => resolve();
                img.onerror = () => resolve();
              })
        );
        await Promise.all(pending);

        const canvas = await html2canvas(pageElement, {
          backgroundColor: palette.background,
          scale: outputScale,
          logging: false,
          useCORS: true,
          imageTimeout: 15_000,
          onclone: (cloned) => {
            // The export palette replaces the app theme, including in dark mode.
            cloned.documentElement.classList.remove('dark');
          },
        });

        const context = canvas.getContext('2d');
        if (context) {
          const ratio = canvas.width / layout.paperUnitsW;
          context.save();
          context.setTransform(ratio, 0, 0, ratio, 0, 0);
          context.beginPath();
          context.rect(
            layout.marginUnits.left,
            layout.marginUnits.top,
            layout.contentUnits.width,
            layout.contentUnits.height
          );
          context.clip();
          const arrows = new Map<string, ArrowElement>();
          for (const el of page.elements) {
            if (el.type === 'arrow') arrows.set(el.id, el);
          }
          for (const arrow of arrows.values()) {
            drawArrow(
              context,
              arrow,
              page.region.left,
              page.region.top,
              page.scale,
              palette.isDark,
              palette.background
            );
          }
          context.restore();
        }

        if (index > 0) doc.addPage();
        const dataUrl = canvas.toDataURL('image/png');
        doc.addImage(dataUrl, 'PNG', 0, 0, pageWidthMm, pageHeightMm, undefined, 'FAST');

        for (const el of page.elements) {
          if (el.type !== 'resource') continue;
          const url = parseExternalUrl(el.url);
          if (!url) continue;
          const { region, scale } = page;
          const top = Math.max(el.y, region.top);
          const bottom = Math.min(el.y + RESOURCE_CARD_HEIGHT, region.top + region.height);
          if (bottom <= top) continue;
          doc.link(
            (layout.marginUnits.left + (el.x - region.left) * scale) / UNITS_PER_MM,
            (layout.marginUnits.top + (top - region.top) * scale) / UNITS_PER_MM,
            el.width * scale / UNITS_PER_MM,
            (bottom - top) * scale / UNITS_PER_MM,
            { url: resourceDestination(url, el.kind) },
          );
        }

        if (vectorInk.length > 0) {
          const unitsPerMm = layout.paperUnitsW / pageWidthMm;
          const origin = {
            x: page.region.left - layout.marginUnits.left / page.scale,
            y: page.region.top - layout.marginUnits.top / page.scale,
          };
          doc.saveGraphicsState();
          try {
            doc.rect(layout.marginUnits.left / unitsPerMm, layout.marginUnits.top / unitsPerMm,
              layout.contentUnits.width / unitsPerMm, layout.contentUnits.height / unitsPerMm, null);
            doc.clip().discardPath();
            for (const stroke of vectorInk) {
              drawVectorInk(doc, stroke, origin, page.scale / unitsPerMm, palette.isDark, GState);
            }
          } finally {
            doc.restoreGraphicsState();
          }
        }

        // Release the large backing store as soon as the page is embedded.
        canvas.width = 0;
        canvas.height = 0;
      } finally {
        pageReleases.forEach(release => release());
        pageElement.remove();
      }
    }

    assertLive(signal);
    onProgress?.({
      phase: 'saving',
      done: layout.pages.length,
      total: layout.pages.length,
      message: 'Saving PDF…',
    });
    await nextFrame();
    assertLive(signal);

    if (isTauri && savePath) {
      const buffer = doc.output('arraybuffer');
      await writeExportFile(savePath, new Uint8Array(buffer));
    } else {
      doc.save(filename);
    }

    return { saved: true, pages: layout.pages.length };
  } finally {
    releases.forEach((release) => release());
  }
}

// Both the culled canvas card and print paths use this non-interactive view.
// The caller owns the image handles, even when unmounted during a disk read.
export function mountEmbed(
  host: HTMLElement,
  card: EmbedElement,
  resolved: ResolvedEmbed,
  dark: boolean,
  print = false
) {
  const palette = createExportPalette(dark ? '#24272e' : '#ffffff');
  const handles = new Map<string, ReturnType<typeof acquirePageImageUrl>>();
  let disposed = false;
  function collect(view: ResolvedEmbed, source: EmbedElement) {
    if (view.error || source.source.quote) return;
    for (const { element, notebook } of view.items) {
      if ((element.type === 'image' || element.type === 'pdf-page') && !handles.has(element.imageKey)) {
        handles.set(element.imageKey, acquirePageImageUrl(element.imageKey, notebook.id));
      }
      if (element.type === 'embed') collect(view.children.get(element.id)!, element);
    }
  }
  collect(resolved, card);
  const urls = new Map<string, string>();
  const render = (root: HTMLElement, el: EmbedElement, view: ResolvedEmbed, caption: boolean) => {
    root.replaceChildren();
    if (view.error) {
      root.textContent = view.error;
      return;
    }
    const h = Math.max(1, el.height - 26);
    const frame = document.createElement('div');
    frame.style.cssText = 'position:relative;overflow:hidden;width:100%;height:' + h + 'px';
    root.appendChild(frame);
    const body = document.createElement('div');
    body.style.cssText = 'position:absolute;transform-origin:0 0;overflow:hidden';
    frame.appendChild(body);
    const items = view.items.map((item) => item.element).sort((a, b) => a.zIndex - b.zIndex);
    const first = items[0];
    const region = el.source.region;
    if (region && first.type === 'pdf-page' && el.source.quote) {
      body.textContent = el.source.quote;
      body.style.cssText +=
        ';padding:8px;font:15px/1.5 system-ui;white-space:pre-wrap;overflow-wrap:anywhere;width:' +
        el.width +
        'px;color:' +
        resolveExportInk(undefined, dark);
    } else {
      if (region && first.type === 'pdf-page') {
        items[0] = { ...first, ...containedPage(first, el.source.pageAspect) };
      }
      const box = measureElementsBox(items, () => null);
      if (!box) return;
      const area = region ? projectRegion(box, region) : box;
      appendStaticElements(body, items, { left: area.x, top: area.y }, 1, urls, palette);
      const nodes = Array.from(body.children) as HTMLElement[];
      let height = area.height;
      for (const [i, item] of items.entries()) {
        const node = nodes[i];
        if (item.type === 'text' && node) height = Math.max(height, item.y - area.y + node.offsetHeight);
        if (item.type === 'embed' && node) render(node, item, view.children.get(item.id)!, true);
        if (region && first.type === 'pdf-page' && node) {
          node.style.borderRadius = '0';
          node.style.boxShadow = 'none';
        }
      }
      body.style.width = Math.max(1, area.width) + 'px';
      body.style.height = Math.max(1, height) + 'px';
    }
    const w = Math.max(1, body.offsetWidth),
      bh = Math.max(1, body.offsetHeight);
    const factor = Math.min(el.width / w, h / bh);
    body.style.transform =
      'translate(' +
      (el.width - w * factor) / 2 +
      'px,' +
      (h - bh * factor) / 2 +
      'px) scale(' +
      factor +
      ')';
    if (caption) {
      const footer = document.createElement('div');
      footer.textContent = view.label;
      footer.style.cssText =
        'font:11px/24px system-ui;padding:0 6px;white-space:nowrap;text-overflow:ellipsis;overflow:hidden;color:' +
        (dark ? '#cbd5e1' : '#64748b');
      root.appendChild(footer);
    }
  };
  const ready = Promise.all(
    Array.from(handles, async ([key, handle]) => {
      const url = await handle.url;
      if (url) urls.set(key, url);
    })
  ).then(async () => {
    if (disposed) return;
    render(host, card, resolved, print);
    if (print)
      await Promise.all(
        Array.from(host.querySelectorAll('img'), (img) => img.decode().catch(() => undefined))
      );
  });
  return {
    ready,
    release() {
      disposed = true;
      handles.forEach((handle) => handle.release());
      host.replaceChildren();
    },
  };
}

export async function rasterizeEmbed(card: EmbedElement, dark: boolean) {
  const host = document.createElement('div');
  host.style.cssText =
    'position:absolute;left:-12000px;top:0;overflow:hidden;width:' +
    card.width +
    'px;height:' +
    card.height +
    'px';
  document.body.appendChild(host);
  const view = mountEmbed(host, card, resolveEmbed(useNotesStore.getState().notebooks, card), dark, true);
  try {
    const [{ default: capture }] = await Promise.all([import('html2canvas-pro'), view.ready]);
    return await capture(host, {
      backgroundColor: null,
      logging: false,
      scale: Math.min(2, 4096 / Math.max(card.width, card.height)),
      onclone: (doc) => {
        doc.documentElement.classList.remove('dark');
      },
    });
  } finally {
    view.release();
    host.remove();
  }
}
