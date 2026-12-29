import {
  DEFAULT_A4_CONFIG,
  type A4DocumentConfig,
  type A4Orientation,
  type A4PageMeta,
  type A4PageStyle,
  type CanvasElement,
  type Section,
  type SectionKind,
} from '../types';
import {
  type CanvasBounds,
  measureElementBounds,
  readMountedElementHeight,
  remapClonedGroupIds,
} from './canvasGrouping';
import { clamp, MIN_ZOOM, MAX_ZOOM } from './canvasMath';
import { isDarkColor } from './color';
import { reconcileSectionConnectors } from './connectorGeometry';

export const A4_WIDTH_MM = 210;
export const A4_HEIGHT_MM = 297;
export const PX_PER_MM = 96 / 25.4;
export const MM_PER_PX = 25.4 / 96;
export const PT_PER_PX = 72 / 96;

export const A4_PORTRAIT_WIDTH = Math.round(A4_WIDTH_MM * PX_PER_MM); // 794
export const A4_PORTRAIT_HEIGHT = Math.round(A4_HEIGHT_MM * PX_PER_MM); // 1123
export const A4_LANDSCAPE_WIDTH = A4_PORTRAIT_HEIGHT; // 1123
export const A4_LANDSCAPE_HEIGHT = A4_PORTRAIT_WIDTH; // 794

export const A4_PAGE_GAP = 36;
export const A4_DOC_TOP_PADDING = 64;
export const A4_DOC_SIDE_PADDING = 48;

export const A4_PAGE_STYLE_OPTIONS: Array<{
  id: A4PageStyle;
  label: string;
  description: string;
}> = [
  { id: 'blank', label: 'Blank', description: 'Clean printable sheet' },
  { id: 'ruled', label: 'Ruled', description: 'Lined loose-leaf sheet' },
  { id: 'dotted', label: 'Dotted', description: '5 mm dot matrix' },
  { id: 'grid', label: 'Grid', description: '5 mm graph sheet' },
  { id: 'realistic', label: 'Realistic', description: 'Warm cotton paper & lines' },
];

export function normalizeA4PageStyle(value: unknown): A4PageStyle {
  if (
    value === 'blank' ||
    value === 'ruled' ||
    value === 'dotted' ||
    value === 'grid' ||
    value === 'realistic'
  ) {
    return value;
  }
  return 'blank';
}

export interface A4PageRect {
  index: number;
  page: A4PageMeta;
  orientation: A4Orientation;
  pageStyle: A4PageStyle;
  widthMm: number;
  heightMm: number;
  x: number;
  y: number;
  width: number;
  height: number;
  backgroundColor: string;
  marginPx: { top: number; right: number; bottom: number; left: number };
  contentX: number;
  contentY: number;
  contentWidth: number;
  contentHeight: number;
}

export function getSectionKind(section?: Pick<Section, 'kind'> | null): SectionKind {
  if (section?.kind === 'a4-pages') return 'a4-pages';
  if (section?.kind === 'markdown') return 'markdown';
  if (section?.kind === 'document') return 'document';
  return 'canvas';
}

export function getResolvedA4Config(
  section?: Pick<Section, 'a4Config'> | null
): A4DocumentConfig {
  const raw = section?.a4Config;
  if (!raw) {
    return {
      ...DEFAULT_A4_CONFIG,
      marginMm: { top: 0, right: 0, bottom: 0, left: 0 },
    };
  }
  return {
    orientation: raw.orientation === 'landscape' ? 'landscape' : 'portrait',
    pageStyle: normalizeA4PageStyle(raw.pageStyle),
    marginMm: { top: 0, right: 0, bottom: 0, left: 0 },
    showPageNumbers: raw.showPageNumbers !== false,
    showMargins: false,
    fitMode:
      raw.fitMode === 'manual' || raw.fitMode === 'fit-page' || raw.fitMode === 'fit-width'
        ? raw.fitMode
        : DEFAULT_A4_CONFIG.fitMode,
  };
}

export function getResolvedA4Pages(
  section?: Pick<Section, 'a4Pages'> | null
): A4PageMeta[] {
  const pages = section?.a4Pages;
  if (Array.isArray(pages) && pages.length > 0) return pages;
  return [{ id: 'default-page-1' }];
}

export function getA4PageDimensions(orientation: A4Orientation) {
  if (orientation === 'landscape') {
    return {
      width: A4_LANDSCAPE_WIDTH,
      height: A4_LANDSCAPE_HEIGHT,
      widthMm: A4_HEIGHT_MM,
      heightMm: A4_WIDTH_MM,
    };
  }
  return {
    width: A4_PORTRAIT_WIDTH,
    height: A4_PORTRAIT_HEIGHT,
    widthMm: A4_WIDTH_MM,
    heightMm: A4_HEIGHT_MM,
  };
}

export function computeA4PageRects(
  pages: A4PageMeta[],
  config: A4DocumentConfig
): A4PageRect[] {
  const safePages = pages.length > 0 ? pages : [{ id: 'default-page-1' }];
  const marginPx = { top: 0, right: 0, bottom: 0, left: 0 };

  const rects: A4PageRect[] = [];
  let cursorY = 0;

  for (let i = 0; i < safePages.length; i++) {
    const page = safePages[i];
    const orientation: A4Orientation = page.orientation ?? config.orientation ?? 'portrait';
    const pageStyle: A4PageStyle = normalizeA4PageStyle(page.pageStyle ?? config.pageStyle);
    const { width, height, widthMm, heightMm } = getA4PageDimensions(orientation);
    const x = -Math.round(width / 2);
    const y = cursorY;

    const defaultBg = pageStyle === 'realistic' ? '#faf6ed' : '#ffffff';

    rects.push({
      index: i,
      page,
      orientation,
      pageStyle,
      widthMm,
      heightMm,
      x,
      y,
      width,
      height,
      backgroundColor: page.backgroundColor || defaultBg,
      marginPx,
      contentX: x,
      contentY: y,
      contentWidth: width,
      contentHeight: height,
    });

    cursorY += height + A4_PAGE_GAP;
  }

  return rects;
}

export function getA4DocumentBounds(rects: A4PageRect[]) {
  if (rects.length === 0) {
    return {
      minX: -A4_PORTRAIT_WIDTH / 2,
      minY: 0,
      maxX: A4_PORTRAIT_WIDTH / 2,
      maxY: A4_PORTRAIT_HEIGHT,
      width: A4_PORTRAIT_WIDTH,
      height: A4_PORTRAIT_HEIGHT,
      maxPageWidth: A4_PORTRAIT_WIDTH,
    };
  }
  let minX = Infinity;
  let maxX = -Infinity;
  let maxPageWidth = 0;
  for (const r of rects) {
    minX = Math.min(minX, r.x);
    maxX = Math.max(maxX, r.x + r.width);
    maxPageWidth = Math.max(maxPageWidth, r.width);
  }
  const minY = rects[0].y;
  const last = rects[rects.length - 1];
  const maxY = last.y + last.height;
  return {
    minX,
    minY,
    maxX,
    maxY,
    width: maxX - minX,
    height: maxY - minY,
    maxPageWidth,
  };
}

/** Finds the 0-based page index that contains or best overlaps an element's bounds. */
export function getElementPageIndex(bounds: CanvasBounds, rects: A4PageRect[]): number {
  if (rects.length === 0) return 0;

  let bestIndex = -1;
  let bestOverlap = 0;

  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    const overlapY = Math.max(0, Math.min(bounds.maxY, r.y + r.height) - Math.max(bounds.minY, r.y));
    if (overlapY > bestOverlap) {
      bestOverlap = overlapY;
      bestIndex = i;
    }
  }
  if (bestIndex !== -1) return bestIndex;

  const centerY = (bounds.minY + bounds.maxY) / 2;
  let closestIdx = 0;
  let closestDist = Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    const pageCenterY = r.y + r.height / 2;
    const dist = Math.abs(centerY - pageCenterY);
    if (dist < closestDist) {
      closestDist = dist;
      closestIdx = i;
    }
  }
  return closestIdx;
}

/** Checks whether an element extends outside printable margins or the physical page edge. */
export function checkElementBoundaries(
  bounds: CanvasBounds,
  pageRect: A4PageRect,
  tolerance = 1.5
): { outsideMargins: boolean; outsidePage: boolean } {
  const outsidePage =
    bounds.minX < pageRect.x - tolerance ||
    bounds.maxX > pageRect.x + pageRect.width + tolerance ||
    bounds.minY < pageRect.y - tolerance ||
    bounds.maxY > pageRect.y + pageRect.height + tolerance;

  const outsideMargins =
    bounds.minX < pageRect.contentX - tolerance ||
    bounds.maxX > pageRect.contentX + pageRect.contentWidth + tolerance ||
    bounds.minY < pageRect.contentY - tolerance ||
    bounds.maxY > pageRect.contentY + pageRect.contentHeight + tolerance;

  return { outsideMargins, outsidePage };
}

/** Shifts a single element by `(dx, dy)` cleanly. */
function shiftElement(el: CanvasElement, dx: number, dy: number): CanvasElement {
  if (dx === 0 && dy === 0) return el;
  if (el.type === 'arrow') {
    const startX = el.startX + dx;
    const startY = el.startY + dy;
    const endX = el.endX + dx;
    const endY = el.endY + dy;
    return {
      ...el,
      startX,
      startY,
      endX,
      endY,
      x: Math.min(startX, endX),
      y: Math.min(startY, endY),
    };
  }
  return {
    ...el,
    x: el.x + dx,
    y: el.y + dy,
  };
}

function getElementsPageIndexMap(
  elements: CanvasElement[],
  rects: A4PageRect[],
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): Map<string, number> {
  const map = new Map<string, number>();
  for (const el of elements) {
    const bounds = measureElementBounds(el, readDomHeight);
    map.set(el.id, getElementPageIndex(bounds, rects));
  }
  return map;
}

/** Inserts a blank A4 page after `afterIndex` (-1 inserts at beginning) and shifts subsequent elements down. */
export function insertA4PageOp(
  pages: A4PageMeta[],
  elements: CanvasElement[],
  config: A4DocumentConfig,
  afterIndex: number,
  meta?: Partial<A4PageMeta>,
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): { pages: A4PageMeta[]; elements: CanvasElement[]; insertedPage: A4PageMeta } {
  const oldRects = computeA4PageRects(pages, config);
  const pageIndexMap = getElementsPageIndexMap(elements, oldRects, readDomHeight);
  const insertPos = Math.max(0, Math.min(pages.length, afterIndex + 1));

  const insertedPage: A4PageMeta = {
    id: meta?.id || crypto.randomUUID(),
    ...(meta?.orientation ? { orientation: meta.orientation } : {}),
    ...(meta?.backgroundColor ? { backgroundColor: meta.backgroundColor } : {}),
  };

  const nextPages = [...pages.slice(0, insertPos), insertedPage, ...pages.slice(insertPos)];
  const newRects = computeA4PageRects(nextPages, config);

  const nextElements = reconcileSectionConnectors(
    elements.map((el) => {
      const oldIdx = pageIndexMap.get(el.id) ?? 0;
      const newIdx = oldIdx >= insertPos ? oldIdx + 1 : oldIdx;
      const oldRect = oldRects[oldIdx];
      const newRect = newRects[newIdx];
      if (!oldRect || !newRect) return el;
      return shiftElement(el, newRect.x - oldRect.x, newRect.y - oldRect.y);
    }),
    readDomHeight
  );

  return { pages: nextPages, elements: nextElements, insertedPage };
}

/** Duplicates page at `pageIndex`, placing cloned content immediately below the source page. */
export function duplicateA4PageOp(
  pages: A4PageMeta[],
  elements: CanvasElement[],
  config: A4DocumentConfig,
  pageIndex: number,
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): { pages: A4PageMeta[]; elements: CanvasElement[]; duplicatedPage: A4PageMeta } {
  const safeIdx = Math.max(0, Math.min(pages.length - 1, pageIndex));
  const sourcePage = pages[safeIdx];
  const oldRects = computeA4PageRects(pages, config);
  const pageIndexMap = getElementsPageIndexMap(elements, oldRects, readDomHeight);

  const duplicatedPage: A4PageMeta = {
    ...sourcePage,
    id: crypto.randomUUID(),
  };

  const insertPos = safeIdx + 1;
  const nextPages = [...pages.slice(0, insertPos), duplicatedPage, ...pages.slice(insertPos)];
  const newRects = computeA4PageRects(nextPages, config);

  const shiftedOriginals = elements.map((el) => {
    const oldIdx = pageIndexMap.get(el.id) ?? 0;
    const newIdx = oldIdx >= insertPos ? oldIdx + 1 : oldIdx;
    const oldRect = oldRects[oldIdx];
    const newRect = newRects[newIdx];
    if (!oldRect || !newRect) return el;
    return shiftElement(el, newRect.x - oldRect.x, newRect.y - oldRect.y);
  });

  const sourceElements = elements.filter((el) => pageIndexMap.get(el.id) === safeIdx);
  let clones: CanvasElement[] = [];
  if (sourceElements.length > 0) {
    const oldRect = oldRects[safeIdx];
    const dupRect = newRects[insertPos];
    const dx = dupRect.x - oldRect.x;
    const dy = dupRect.y - oldRect.y;

    const remapped = remapClonedGroupIds(sourceElements, { stripOrphanGroups: false });
    const idMap = new Map<string, string>();
    for (const el of remapped) idMap.set(el.id, crypto.randomUUID());

    clones = remapped.map((el) => {
      const shifted = shiftElement(el, dx, dy);
      const nextId = idMap.get(el.id) ?? crypto.randomUUID();
      if (shifted.type === 'arrow') {
        const startTarget = shifted.startBinding?.elementId
          ? idMap.get(shifted.startBinding.elementId)
          : undefined;
        const endTarget = shifted.endBinding?.elementId
          ? idMap.get(shifted.endBinding.elementId)
          : undefined;
        return {
          ...shifted,
          id: nextId,
          startBinding:
            startTarget && shifted.startBinding
              ? { ...shifted.startBinding, elementId: startTarget }
              : null,
          endBinding:
            endTarget && shifted.endBinding
              ? { ...shifted.endBinding, elementId: endTarget }
              : null,
        };
      }
      return { ...shifted, id: nextId };
    });
  }

  const combined = reconcileSectionConnectors([...shiftedOriginals, ...clones], readDomHeight);
  return { pages: nextPages, elements: combined, duplicatedPage };
}

/** Deletes page at `pageIndex` and shifts following pages up; retains at least 1 page. */
export function deleteA4PageOp(
  pages: A4PageMeta[],
  elements: CanvasElement[],
  config: A4DocumentConfig,
  pageIndex: number,
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): { pages: A4PageMeta[]; elements: CanvasElement[] } {
  if (pages.length <= 1) {
    return {
      pages: pages.length === 1 ? pages : [{ id: crypto.randomUUID() }],
      elements: [],
    };
  }
  const safeIdx = Math.max(0, Math.min(pages.length - 1, pageIndex));
  const oldRects = computeA4PageRects(pages, config);
  const pageIndexMap = getElementsPageIndexMap(elements, oldRects, readDomHeight);

  const nextPages = pages.filter((_, i) => i !== safeIdx);
  const newRects = computeA4PageRects(nextPages, config);

  const surviving: CanvasElement[] = [];
  for (const el of elements) {
    const oldIdx = pageIndexMap.get(el.id) ?? 0;
    if (oldIdx === safeIdx) continue;
    const newIdx = oldIdx > safeIdx ? oldIdx - 1 : oldIdx;
    const oldRect = oldRects[oldIdx];
    const newRect = newRects[newIdx];
    surviving.push(
      oldRect && newRect ? shiftElement(el, newRect.x - oldRect.x, newRect.y - oldRect.y) : el
    );
  }

  return {
    pages: nextPages,
    elements: reconcileSectionConnectors(surviving, readDomHeight),
  };
}

/** Reorders page from `fromIndex` to `toIndex`, moving all elements anchored on moved pages accordingly. */
export function reorderA4PageOp(
  pages: A4PageMeta[],
  elements: CanvasElement[],
  config: A4DocumentConfig,
  fromIndex: number,
  toIndex: number,
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): { pages: A4PageMeta[]; elements: CanvasElement[] } {
  if (
    fromIndex === toIndex ||
    fromIndex < 0 ||
    toIndex < 0 ||
    fromIndex >= pages.length ||
    toIndex >= pages.length
  ) {
    return { pages, elements };
  }

  const oldRects = computeA4PageRects(pages, config);
  const pageIndexMap = getElementsPageIndexMap(elements, oldRects, readDomHeight);

  const nextPages = [...pages];
  const [movedPage] = nextPages.splice(fromIndex, 1);
  nextPages.splice(toIndex, 0, movedPage);
  const newRects = computeA4PageRects(nextPages, config);

  const newIdxByPageId = new Map<string, number>();
  nextPages.forEach((p, i) => newIdxByPageId.set(p.id, i));

  const nextElements = reconcileSectionConnectors(
    elements.map((el) => {
      const oldIdx = pageIndexMap.get(el.id) ?? 0;
      const oldPage = pages[oldIdx];
      const newIdx = oldPage ? (newIdxByPageId.get(oldPage.id) ?? oldIdx) : oldIdx;
      const oldRect = oldRects[oldIdx];
      const newRect = newRects[newIdx];
      if (!oldRect || !newRect) return el;
      return shiftElement(el, newRect.x - oldRect.x, newRect.y - oldRect.y);
    }),
    readDomHeight
  );

  return { pages: nextPages, elements: nextElements };
}

/** Updates one page or the document default orientation while keeping page-relative object layout aligned. */
export function updateA4OrientationOp(
  pages: A4PageMeta[],
  elements: CanvasElement[],
  prevConfig: A4DocumentConfig,
  nextConfig: A4DocumentConfig,
  nextPages: A4PageMeta[],
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): CanvasElement[] {
  const oldRects = computeA4PageRects(pages, prevConfig);
  const newRects = computeA4PageRects(nextPages, nextConfig);
  const pageIndexMap = getElementsPageIndexMap(elements, oldRects, readDomHeight);

  return reconcileSectionConnectors(
    elements.map((el) => {
      const idx = pageIndexMap.get(el.id) ?? 0;
      const oldRect = oldRects[idx];
      const newRect = newRects[idx];
      if (!oldRect || !newRect) return el;
      return shiftElement(el, newRect.x - oldRect.x, newRect.y - oldRect.y);
    }),
    readDomHeight
  );
}

/** Parses human page range strings like "1, 3-5, 7" into sorted 1-based page indices. */
export function parsePageRangeInput(input: string, totalPages: number): number[] | null {
  const trimmed = input.trim();
  if (!trimmed || totalPages < 1) return null;

  const selected = new Set<number>();
  const parts = trimmed.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.length === 0) return null;

  for (const part of parts) {
    const dashMatch = /^(\d+)\s*-\s*(\d+)$/.exec(part);
    if (dashMatch) {
      const start = Number(dashMatch[1]);
      const end = Number(dashMatch[2]);
      if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < start || end > totalPages) {
        return null;
      }
      for (let p = start; p <= end; p++) selected.add(p);
      continue;
    }
    const singleMatch = /^(\d+)$/.exec(part);
    if (singleMatch) {
      const pageNum = Number(singleMatch[1]);
      if (!Number.isInteger(pageNum) || pageNum < 1 || pageNum > totalPages) {
        return null;
      }
      selected.add(pageNum);
      continue;
    }
    return null;
  }

  return Array.from(selected).sort((a, b) => a - b);
}

/** Computes a zoom factor that cleanly fits `pageWidth` / `pageHeight` within `(containerW, containerH)`. */
export function computeA4FitZoom(
  containerWidth: number,
  containerHeight: number,
  pageWidth: number,
  pageHeight: number,
  mode: 'fit-width' | 'fit-page'
): number {
  const usableW = Math.max(240, containerWidth - 96);
  const usableH = Math.max(240, containerHeight - 120);
  const zW = usableW / Math.max(1, pageWidth);
  const zH = usableH / Math.max(1, pageHeight);
  const raw = mode === 'fit-width' ? zW : Math.min(zW, zH);
  return clamp(Math.round(raw * 100) / 100, MIN_ZOOM, MAX_ZOOM);
}

/**
 * Determines whether dark-ink inversion is needed for an element based on its
 * section type and underlying A4 page background color.
 */
export function isDarkCanvasSurfaceForElement(
  el: CanvasElement,
  section: Pick<Section, 'kind' | 'a4Pages' | 'a4Config'> | undefined,
  appIsDark: boolean
): boolean {
  if (!section || section.kind !== 'a4-pages') return appIsDark;
  const config = getResolvedA4Config(section);
  const pages = getResolvedA4Pages(section);
  const rects = computeA4PageRects(pages, config);
  const idx = getElementPageIndex(measureElementBounds(el), rects);
  const pageBg = rects[idx]?.backgroundColor ?? '#ffffff';
  return isDarkColor(pageBg);
}
