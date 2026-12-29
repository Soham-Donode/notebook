import { save } from '@tauri-apps/plugin-dialog';
import { writeExportFile } from '../services/exportFile';
import katex from 'katex';
import type { jsPDF as JsPdfType } from 'jspdf';
import { getPageBlob, getPageText } from '../store/imageStore';
import {
  ArrowElement,
  AudioElement,
  CanvasElement,
  ImageElement,
  PdfPageElement,
  PdfPageTextLayer,
  RectElement,
  ResourceElement,
  Section,
  TextElement,
} from '../types';
import {
  type A4PageRect,
  computeA4PageRects,
  getElementPageIndex,
  getResolvedA4Config,
  getResolvedA4Pages,
  MM_PER_PX,
  PT_PER_PX,
} from './a4Pages';
import { measureElementBounds } from './canvasGrouping';
import { isDarkColor, resolveShapeColor } from './color';
import { computeConnectorGeometry } from './connectorGeometry';
import { rasterizeEmbed, PdfExportCancelled, type PdfExportProgress, type PdfExportResult } from './exportPdf';
import { boundsIntersect } from './inkGeometry';
import { formatAudioTime } from './audio';
import { drawVectorInk } from './exportInk';
import { sanitizedNoteContent } from './noteHtml';
import { RESOURCE_CARD_HEIGHT } from './resourceCard';
import { formatResourceHost, parseExternalUrl, resourceDestination } from './resourceUrl';

export interface A4PdfExportOptions {
  /** 1-based page numbers to export in order. Defaults to all pages. */
  pageNumbers?: number[];
  /** Override page-number footer visibility (defaults to section a4Config.showPageNumbers). */
  includePageNumbers?: boolean;
  signal?: AbortSignal;
  onProgress?: (progress: PdfExportProgress) => void;
}

interface HexRgb {
  r: number;
  g: number;
  b: number;
}

async function renderRoundedImageDataUrl(
  dataUrl: string,
  elementWidth: number,
  elementHeight: number,
  radiusPx: number
): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const safeW = Math.max(1, elementWidth);
      const safeH = Math.max(1, elementHeight);
      const scale = Math.max(2, Math.min(4, (img.naturalWidth || safeW * 2) / safeW));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(safeW * scale));
      canvas.height = Math.max(1, Math.round(safeH * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      const r = Math.max(0, Math.min(radiusPx * scale, canvas.width / 2, canvas.height / 2));
      ctx.beginPath();
      ctx.moveTo(r, 0);
      ctx.lineTo(canvas.width - r, 0);
      ctx.quadraticCurveTo(canvas.width, 0, canvas.width, r);
      ctx.lineTo(canvas.width, canvas.height - r);
      ctx.quadraticCurveTo(canvas.width, canvas.height, canvas.width - r, canvas.height);
      ctx.lineTo(r, canvas.height);
      ctx.quadraticCurveTo(0, canvas.height, 0, canvas.height - r);
      ctx.lineTo(0, r);
      ctx.quadraticCurveTo(0, 0, r, 0);
      ctx.closePath();
      ctx.clip();
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      resolve(canvas.toDataURL('image/png'));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

function parseColorRgb(color: string | undefined, fallback: HexRgb): HexRgb {
  if (!color) return fallback;
  const trimmed = color.trim();
  const hexMatch = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(trimmed);
  if (hexMatch) {
    const raw = hexMatch[1];
    const full =
      raw.length === 3 ? `${raw[0]}${raw[0]}${raw[1]}${raw[1]}${raw[2]}${raw[2]}` : raw;
    return {
      r: parseInt(full.slice(0, 2), 16),
      g: parseInt(full.slice(2, 4), 16),
      b: parseInt(full.slice(4, 6), 16),
    };
  }
  const rgbMatch = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i.exec(trimmed);
  if (rgbMatch) {
    return {
      r: Math.min(255, Number(rgbMatch[1])),
      g: Math.min(255, Number(rgbMatch[2])),
      b: Math.min(255, Number(rgbMatch[3])),
    };
  }
  return fallback;
}

function assertLive(signal?: AbortSignal) {
  if (signal?.aborted) throw new PdfExportCancelled();
}

function nextFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function sanitiseFilename(name: string): string {
  const cleaned = name
    .replace(/[\\/:*?"<>|]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^\.+/, '')
    .slice(0, 100);
  return `${cleaned || 'Notebook export'}.pdf`;
}

function resolvePdfFontFamily(fontFamily?: string): 'helvetica' | 'times' | 'courier' {
  const lower = (fontFamily ?? '').toLowerCase();
  if (lower.includes('mono') || lower.includes('courier') || lower.includes('code')) {
    return 'courier';
  }
  if (lower.includes('serif') && !lower.includes('sans')) {
    return 'times';
  }
  return 'helvetica';
}

function blobUrlToImageData(url: string, preserveAlpha: boolean): Promise<{ dataUrl: string; format: 'JPEG' | 'PNG' } | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const w = img.naturalWidth || 1;
        const h = img.naturalHeight || 1;
        const canvas = document.createElement('canvas');
        const scale = Math.min(1, 3072 / Math.max(w, h));
        canvas.width = Math.max(1, Math.round(w * scale));
        canvas.height = Math.max(1, Math.round(h * scale));
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL(preserveAlpha ? 'image/png' : 'image/jpeg', 0.94);
        canvas.width = 0;
        canvas.height = 0;
        resolve({ dataUrl, format: preserveAlpha ? 'PNG' : 'JPEG' });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

async function preloadPageAssets(elements: CanvasElement[], signal?: AbortSignal) {
  const imageData = new Map<string, { dataUrl: string; format: 'JPEG' | 'PNG' }>();
  const textLayers = new Map<string, PdfPageTextLayer>();

  for (const el of elements) {
    assertLive(signal);
    if ((el.type === 'image' || el.type === 'pdf-page') && el.imageKey && !imageData.has(el.imageKey)) {
      const blob = await getPageBlob(el.imageKey);
      if (blob) {
        // The disk and archive formats use .jpg filenames for all images.
        const signature = new Uint8Array(await blob.slice(0, 2).arrayBuffer());
        const isJpeg = signature[0] === 0xff && signature[1] === 0xd8;
        const url = URL.createObjectURL(blob);
        try {
          const encoded = await blobUrlToImageData(url, !isJpeg);
          if (encoded) imageData.set(el.imageKey, encoded);
        } finally {
          URL.revokeObjectURL(url);
        }
      }
    }
    if (el.type === 'pdf-page' && el.textKey && !textLayers.has(el.textKey)) {
      const layer = await getPageText(el.textKey);
      if (layer) textLayers.set(el.textKey, layer);
    }
  }

  return { imageData, textLayers };
}

function textLayerOffset(value: string, extent: number): number {
  const offset = parseFloat(value);
  if (!Number.isFinite(offset)) return 0;
  return value.trimEnd().endsWith('%') ? (offset / 100) * extent : offset;
}

function drawInvisiblePdfTextLayer(
  doc: JsPdfType,
  el: PdfPageElement,
  layer: PdfPageTextLayer,
  rect: A4PageRect
) {
  const scaleX = el.width / Math.max(1, layer.width);
  const scaleY = el.height / Math.max(1, layer.height);
  const elXMm = (el.x - rect.x) * MM_PER_PX;
  const elYMm = (el.y - rect.y) * MM_PER_PX;

  doc.setFont('helvetica', 'normal');
  for (const span of layer.spans) {
    if (!span.t) continue;
    const leftPx = textLayerOffset(span.l, layer.width);
    const topPx = textLayerOffset(span.top, layer.height);
    const fontHPx = textLayerOffset(span.h, layer.height) || 12;
    const fontSizePt = Math.max(4, fontHPx * scaleY * PT_PER_PX);
    const xMm = elXMm + leftPx * scaleX * MM_PER_PX;
    const yMm = elYMm + (topPx + fontHPx * 0.85) * scaleY * MM_PER_PX;

    doc.setFontSize(fontSizePt);
    doc.text(span.t, xMm, yMm, { renderingMode: 'invisible' });
  }
}

function drawVectorRect(
  doc: JsPdfType,
  el: RectElement,
  rect: A4PageRect,
  pageIsDark: boolean,
  GStateCtor: new (opts: { opacity: number }) => unknown
) {
  const strokeCss = resolveShapeColor(el.color, pageIsDark);
  const strokeRgb = parseColorRgb(strokeCss, { r: 17, g: 24, b: 39 });
  const hasExplicitFill = el.fillColor !== undefined;
  const isNoFill = el.fillColor === 'none';
  const fillCss = hasExplicitFill && !isNoFill ? resolveShapeColor(el.fillColor, pageIsDark) : strokeCss;
  const fillRgb = parseColorRgb(fillCss, strokeRgb);
  const fillAlpha = isNoFill
    ? 0
    : hasExplicitFill
    ? Math.max(0, Math.min(1, el.fillOpacity ?? 0.24))
    : pageIsDark
    ? 0.14
    : 0.08;

  const xMm = (el.x - rect.x) * MM_PER_PX;
  const yMm = (el.y - rect.y) * MM_PER_PX;
  const wMm = Math.max(0.5, el.width * MM_PER_PX);
  const hMm = Math.max(0.5, el.height * MM_PER_PX);
  const kind = el.shapeKind ?? 'rectangle';
  const rMm = Math.max(
    0,
    Math.min(kind === 'pill' ? Math.min(el.width, el.height) / 2 : el.radius, el.width / 2, el.height / 2) *
      MM_PER_PX
  );

  const getPolyPoints = (): Array<[number, number]> | null => {
    const cx = xMm + wMm / 2;
    const cy = yMm + hMm / 2;
    if (kind === 'diamond') {
      return [[cx, yMm], [xMm + wMm, cy], [cx, yMm + hMm], [xMm, cy]];
    }
    if (kind === 'triangle') {
      return [[cx, yMm], [xMm + wMm, yMm + hMm], [xMm, yMm + hMm]];
    }
    if (kind === 'parallelogram') {
      const skew = Math.min(wMm * 0.22, hMm * 0.45);
      return [[xMm + skew, yMm], [xMm + wMm, yMm], [xMm + wMm - skew, yMm + hMm], [xMm, yMm + hMm]];
    }
    if (kind === 'hexagon') {
      const dx = Math.min(wMm * 0.22, hMm * 0.45);
      return [
        [xMm + dx, yMm],
        [xMm + wMm - dx, yMm],
        [xMm + wMm, cy],
        [xMm + wMm - dx, yMm + hMm],
        [xMm + dx, yMm + hMm],
        [xMm, cy],
      ];
    }
    if (kind === 'star') {
      const rx = wMm / 2;
      const ry = hMm / 2;
      const pts: Array<[number, number]> = [];
      for (let i = 0; i < 10; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI) / 5;
        const factor = i % 2 === 0 ? 1 : 0.42;
        pts.push([cx + Math.cos(angle) * rx * factor, cy + Math.sin(angle) * ry * factor]);
      }
      return pts;
    }
    if (kind === 'callout') {
      const tailH = Math.min(Math.max(2, hMm * 0.18), hMm * 0.34);
      const bodyH = Math.max(2, hMm - tailH);
      const tailLeft = xMm + wMm * 0.24;
      const tailTipX = xMm + wMm * 0.18;
      const tailRight = tailLeft + Math.max(3, tailH * 1.1);
      const bottom = yMm + bodyH;
      return [
        [xMm, yMm],
        [xMm + wMm, yMm],
        [xMm + wMm, bottom],
        [tailRight, bottom],
        [tailTipX, yMm + hMm],
        [tailLeft, bottom],
        [xMm, bottom],
      ];
    }
    return null;
  };

  const poly = getPolyPoints();

  const drawPolygon = (style: 'F' | 'S') => {
    if (!poly || poly.length < 3) return;
    const vectors: Array<[number, number]> = [];
    for (let i = 1; i < poly.length; i++) {
      vectors.push([poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]]);
    }
    doc.lines(vectors, poly[0][0], poly[0][1], [1, 1], style, true);
  };

  const drawShape = (style: 'F' | 'S') => {
    if (kind === 'ellipse') {
      doc.ellipse(xMm + wMm / 2, yMm + hMm / 2, wMm / 2, hMm / 2, style);
    } else if (poly) {
      drawPolygon(style);
    } else {
      doc.roundedRect(xMm, yMm, wMm, hMm, rMm, rMm, style);
    }
  };

  if (fillAlpha > 0) {
    doc.saveGraphicsState();
    try {
      doc.setGState(new GStateCtor({ opacity: fillAlpha }) as never);
      doc.setFillColor(fillRgb.r, fillRgb.g, fillRgb.b);
      drawShape('F');
    } finally {
      doc.restoreGraphicsState();
    }
  }

  if (el.strokeWidth > 0) {
    doc.saveGraphicsState();
    try {
      doc.setDrawColor(strokeRgb.r, strokeRgb.g, strokeRgb.b);
      doc.setLineWidth(Math.max(0.2, el.strokeWidth * MM_PER_PX));
      if (el.lineStyle === 'dashed') {
        const dash = Math.max(0.6, el.strokeWidth * 3.5 * MM_PER_PX);
        const gap = Math.max(0.5, el.strokeWidth * 2.5 * MM_PER_PX);
        doc.setLineDashPattern([dash, gap], 0);
      } else if (el.lineStyle === 'dotted') {
        const dot = Math.max(0.15, 0.4 * MM_PER_PX);
        const gap = Math.max(0.5, el.strokeWidth * 2.3 * MM_PER_PX);
        doc.setLineDashPattern([dot, gap], 0);
      }
      drawShape('S');
    } finally {
      doc.setLineDashPattern([], 0);
      doc.restoreGraphicsState();
    }
  }

  if (el.label) {
    const textRgb = pageIsDark ? { r: 241, g: 245, b: 249 } : { r: 17, g: 24, b: 39 };
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13 * PT_PER_PX);
    doc.setTextColor(textRgb.r, textRgb.g, textRgb.b);
    const maxTextW = Math.max(6, wMm - 6);
    const lines = doc.splitTextToSize(el.label, maxTextW) as string[];
    const centerY = kind === 'callout' ? yMm + (hMm * 0.82) / 2 : yMm + hMm / 2;
    doc.text(lines, xMm + wMm / 2, centerY, { align: 'center', baseline: 'middle' });
  }
}

/** Prints audio notes as a quiet card so the page never has an unexplained gap. */
function drawResourceCard(doc: JsPdfType, el: ResourceElement, rect: A4PageRect, dark: boolean) {
  const x = (el.x - rect.x) * MM_PER_PX;
  const y = (el.y - rect.y) * MM_PER_PX;
  const width = el.width * MM_PER_PX;
  if (dark) {
    doc.setFillColor(40, 42, 49);
    doc.setTextColor(237, 238, 241);
  } else {
    doc.setFillColor(245, 245, 245);
    doc.setTextColor(32, 32, 32);
  }
  doc.roundedRect(x, y, width, el.height * MM_PER_PX, 2, 2, 'F');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(doc.splitTextToSize(el.title, width - 8)[0] ?? '', x + 4, y + 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.text(doc.splitTextToSize(formatResourceHost(el.url), width - 8)[0] ?? '', x + 4, y + 10);
  const url = parseExternalUrl(el.url);
  if (url) doc.link(x, y, width, RESOURCE_CARD_HEIGHT * MM_PER_PX, { url: resourceDestination(url, el.kind) });
}

function drawVectorAudioPlaceholder(
  doc: JsPdfType,
  el: AudioElement,
  rect: A4PageRect,
  pageIsDark: boolean
) {
  const xMm = (el.x - rect.x) * MM_PER_PX;
  const yMm = (el.y - rect.y) * MM_PER_PX;
  const wMm = Math.max(8, el.width * MM_PER_PX);
  const hMm = Math.max(4, el.height * MM_PER_PX);
  const radiusMm = Math.min(3, hMm / 2);

  if (pageIsDark) doc.setFillColor(40, 42, 49);
  else doc.setFillColor(249, 247, 243);
  doc.roundedRect(xMm, yMm, wMm, hMm, radiusMm, radiusMm, 'F');

  const border = pageIsDark ? { r: 78, g: 82, b: 92 } : { r: 228, g: 224, b: 216 };
  doc.setDrawColor(border.r, border.g, border.b);
  doc.setLineWidth(0.18);
  doc.roundedRect(xMm, yMm, wMm, hMm, radiusMm, radiusMm, 'S');

  const playX = xMm + 4.2;
  const playY = yMm + 4.2;
  const playR = 2.2;
  if (pageIsDark) doc.setFillColor(228, 231, 238);
  else doc.setFillColor(36, 34, 32);
  doc.circle(playX, playY, playR, 'F');
  if (pageIsDark) doc.setTextColor(40, 42, 49);
  else doc.setTextColor(249, 247, 243);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(4.4);
  doc.text('▶', playX, playY + 0.1, { align: 'center', baseline: 'middle' });

  const ink = pageIsDark ? { r: 240, g: 243, b: 248 } : { r: 36, g: 34, b: 32 };
  const muted = pageIsDark ? { r: 168, g: 175, b: 188 } : { r: 120, g: 116, b: 110 };
  const textX = playX + playR + 2;
  const availableMm = Math.max(6, wMm - (textX - xMm) - 3);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(3.6 * PT_PER_PX);
  doc.setTextColor(ink.r, ink.g, ink.b);
  const nameLines = doc.splitTextToSize(el.name || 'Audio note', availableMm) as string[];
  doc.text(nameLines[0] ?? 'Audio note', textX, yMm + 4.1, { baseline: 'middle' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(3 * PT_PER_PX);
  doc.setTextColor(muted.r, muted.g, muted.b);
  doc.text(`Audio note · ${formatAudioTime(el.duration)}`, textX, yMm + 7.4, {
    baseline: 'middle',
  });

  const waveTop = yMm + hMm - 3.5;
  const waveMax = Math.max(1.2, Math.min(3.4, hMm * 0.22));
  const barCount = 26;
  const barStep = 2.1;
  const startX = xMm + 4.2;
  doc.setDrawColor(muted.r, muted.g, muted.b);
  doc.setLineWidth(0.5);
  for (let index = 0; index < barCount; index += 1) {
    const px = startX + index * barStep;
    if (px > xMm + wMm - 3) break;
    const peak = el.peaks[index * 3] ?? 0.2;
    const heightMm = Math.max(0.35, peak * waveMax);
    doc.line(px, waveTop - heightMm, px, waveTop + heightMm);
  }
}

function drawVectorArrow(
  doc: JsPdfType,
  el: ArrowElement,
  rect: A4PageRect,
  pageIsDark: boolean
) {
  const geo = computeConnectorGeometry(el);
  const colorCss = resolveShapeColor(el.color, pageIsDark);
  const rgb = parseColorRgb(colorCss, { r: 17, g: 24, b: 39 });

  const toX = (px: number) => (px - rect.x) * MM_PER_PX;
  const toY = (px: number) => (px - rect.y) * MM_PER_PX;

  doc.saveGraphicsState();
  doc.setDrawColor(rgb.r, rgb.g, rgb.b);
  doc.setFillColor(rgb.r, rgb.g, rgb.b);
  doc.setLineWidth(Math.max(0.25, geo.strokeWidth * MM_PER_PX));
  doc.setLineCap('round');
  doc.setLineJoin('round');

  if (geo.dashPattern && geo.dashPattern.length >= 2) {
    doc.setLineDashPattern(
      geo.dashPattern.map((d) => Math.max(0.15, d * MM_PER_PX)),
      0
    );
  }

  let curX = 0;
  let curY = 0;
  for (const seg of geo.strokeSegments) {
    if (seg.kind === 'move') {
      curX = toX(seg.x);
      curY = toY(seg.y);
      doc.moveTo(curX, curY);
    } else if (seg.kind === 'line') {
      curX = toX(seg.x);
      curY = toY(seg.y);
      doc.lineTo(curX, curY);
    } else {
      // Exact quadratic Bézier -> cubic Bézier elevation for crisp PDF paths
      const cpx = toX(seg.cpx);
      const cpy = toY(seg.cpy);
      const nx = toX(seg.x);
      const ny = toY(seg.y);
      const c1x = curX + (2 / 3) * (cpx - curX);
      const c1y = curY + (2 / 3) * (cpy - curY);
      const c2x = nx + (2 / 3) * (cpx - nx);
      const c2y = ny + (2 / 3) * (cpy - ny);
      doc.curveTo(c1x, c1y, c2x, c2y, nx, ny);
      curX = nx;
      curY = ny;
    }
  }
  doc.stroke();
  doc.setLineDashPattern([], 0);

  const drawHead = (head: typeof geo.startHead) => {
    doc.triangle(
      toX(head.tipX),
      toY(head.tipY),
      toX(head.leftX),
      toY(head.leftY),
      toX(head.rightX),
      toY(head.rightY),
      'F'
    );
  };

  if (geo.arrowHeadPosition === 'start' || geo.arrowHeadPosition === 'both') drawHead(geo.startHead);
  if (geo.arrowHeadPosition === 'end' || geo.arrowHeadPosition === 'both') drawHead(geo.endHead);

  if (el.label) {
    const labelPt = 9;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(labelPt);
    const textW = doc.getTextWidth(el.label);
    const pillW = textW + 3.6;
    const pillH = 5.2;
    const lx = toX(geo.labelPos.x);
    const ly = toY(geo.labelPos.y);
    const bgRgb = parseColorRgb(rect.backgroundColor, { r: 255, g: 255, b: 255 });
    doc.setFillColor(bgRgb.r, bgRgb.g, bgRgb.b);
    doc.setDrawColor(
      pageIsDark ? 255 : 0,
      pageIsDark ? 255 : 0,
      pageIsDark ? 255 : 0
    );
    doc.setLineWidth(0.2);
    doc.roundedRect(lx - pillW / 2, ly - pillH / 2, pillW, pillH, 1.2, 1.2, 'FD');
    doc.setTextColor(rgb.r, rgb.g, rgb.b);
    doc.text(el.label, lx, ly + 1.0, { align: 'center' });
  }

  doc.restoreGraphicsState();
}

interface TextStyleCtx {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  fontSizePt: number;
  fontFamily: 'helvetica' | 'times' | 'courier';
  color: HexRgb;
}

interface InlineRun {
  text: string;
  style: TextStyleCtx;
  isMath?: boolean;
  mathLatex?: string;
  displayMath?: boolean;
}

function collectInlineRuns(node: Node, baseStyle: TextStyleCtx, out: InlineRun[]) {
  if (node.nodeType === Node.TEXT_NODE) {
    const val = node.textContent ?? '';
    if (val) out.push({ text: val, style: baseStyle });
    return;
  }
  if (!(node instanceof HTMLElement)) return;

  const dataType = node.getAttribute('data-type');
  if (dataType === 'inline-math' || dataType === 'block-math') {
    const latex = (node.getAttribute('data-latex') ?? '').trim();
    if (latex) {
      out.push({
        text: latex,
        style: baseStyle,
        isMath: true,
        mathLatex: latex,
        displayMath: dataType === 'block-math',
      });
    }
    return;
  }

  if (node.tagName === 'BR') {
    out.push({ text: '\n', style: baseStyle });
    return;
  }

  const nextStyle: TextStyleCtx = { ...baseStyle };
  const tag = node.tagName;
  if (tag === 'STRONG' || tag === 'B') nextStyle.bold = true;
  if (tag === 'EM' || tag === 'I') nextStyle.italic = true;
  if (tag === 'U') nextStyle.underline = true;
  if (tag === 'S' || tag === 'DEL') nextStyle.strike = true;
  if (tag === 'CODE') {
    nextStyle.code = true;
    nextStyle.fontFamily = 'courier';
  }
  if (node.style.color) {
    nextStyle.color = parseColorRgb(node.style.color, nextStyle.color);
  }
  if (node.style.fontWeight === '700' || node.style.fontWeight === 'bold') {
    nextStyle.bold = true;
  }

  for (const child of Array.from(node.childNodes)) {
    collectInlineRuns(child, nextStyle, out);
  }
}

function pdfFontVariant(bold: boolean, italic: boolean): string {
  if (bold && italic) return 'bolditalic';
  if (bold) return 'bold';
  if (italic) return 'italic';
  return 'normal';
}

function renderInlineRunsBlock(
  doc: JsPdfType,
  runs: InlineRun[],
  startX: number,
  startY: number,
  maxWidthMm: number,
  lineHeightFactor: number
): number {
  let cursorX = startX;
  let cursorY = startY;
  let currentLineHeight = 0;

  const advanceLine = (fontPt: number) => {
    const lhMm = (Math.max(currentLineHeight, fontPt) * 25.4) / 72 * lineHeightFactor;
    cursorX = startX;
    cursorY += lhMm;
    currentLineHeight = fontPt;
  };

  for (const run of runs) {
    const fontPt = run.style.code ? run.style.fontSizePt * 0.9 : run.style.fontSizePt;
    currentLineHeight = Math.max(currentLineHeight, fontPt);

    if (run.text === '\n') {
      advanceLine(fontPt);
      continue;
    }

    const displayText = run.isMath && run.mathLatex ? renderMathPlain(run.mathLatex) : run.text;

    doc.setFont(
      run.style.fontFamily,
      pdfFontVariant(run.style.bold, run.style.italic)
    );
    doc.setFontSize(fontPt);

    // Split text into word+space tokens so mixed inline styles wrap cleanly at boundaries
    const tokens = displayText.split(/(\s+)/).filter((t) => t.length > 0);
    for (const token of tokens) {
      if (token.includes('\n')) {
        advanceLine(fontPt);
        continue;
      }

      const tokenW = doc.getTextWidth(token);
      if (cursorX > startX && cursorX + tokenW > startX + maxWidthMm + 0.1 && token.trim()) {
        advanceLine(fontPt);
      }

      // Skip leading whitespace immediately after an automatic wrap
      if (cursorX === startX && !token.trim()) continue;

      // Hard-break single long unbreakable token if wider than column
      if (tokenW > maxWidthMm) {
        const chunks = doc.splitTextToSize(token, maxWidthMm) as string[];
        for (let ci = 0; ci < chunks.length; ci++) {
          if (ci > 0) advanceLine(fontPt);
          const ch = chunks[ci];
          const cw = doc.getTextWidth(ch);
          drawStyledTextToken(doc, ch, cursorX, cursorY, cw, fontPt, run.style);
          cursorX += cw;
        }
        continue;
      }

      drawStyledTextToken(doc, token, cursorX, cursorY, tokenW, fontPt, run.style);
      cursorX += tokenW;
    }
  }

  const finalLineH = (Math.max(currentLineHeight, 10) * 25.4) / 72 * lineHeightFactor;
  return cursorY + finalLineH;
}

function drawStyledTextToken(
  doc: JsPdfType,
  text: string,
  xMm: number,
  yMm: number,
  wMm: number,
  fontPt: number,
  style: TextStyleCtx
) {
  const fontMm = (fontPt * 25.4) / 72;
  if (style.code && text.trim()) {
    doc.setFillColor(235, 237, 240);
    doc.roundedRect(xMm - 0.3, yMm - fontMm * 0.78, wMm + 0.6, fontMm * 1.05, 0.5, 0.5, 'F');
  }
  doc.setTextColor(style.color.r, style.color.g, style.color.b);
  doc.text(text, xMm, yMm);

  if (style.underline && text.trim()) {
    doc.setDrawColor(style.color.r, style.color.g, style.color.b);
    doc.setLineWidth(Math.max(0.15, fontMm * 0.07));
    doc.line(xMm, yMm + fontMm * 0.12, xMm + wMm, yMm + fontMm * 0.12);
  }
  if (style.strike && text.trim()) {
    doc.setDrawColor(style.color.r, style.color.g, style.color.b);
    doc.setLineWidth(Math.max(0.15, fontMm * 0.07));
    doc.line(xMm, yMm - fontMm * 0.28, xMm + wMm, yMm - fontMm * 0.28);
  }
}

/** Converts simple LaTeX math into readable vector text when rendering inside pure vector text flow. */
function renderMathPlain(latex: string): string {
  try {
    const html = katex.renderToString(latex, { throwOnError: false, strict: false });
    const tmp = document.createElement('template');
    tmp.innerHTML = html;
    const mathml = tmp.content.querySelector('.katex-mathml');
    const txt = mathml?.textContent?.trim();
    if (txt) {
      // KaTeX appends raw latex annotation at the end; strip duplicate tail if present
      const idx = txt.lastIndexOf(latex);
      const clean = idx > 0 ? txt.slice(0, idx).trim() : txt;
      if (clean) return clean;
    }
  } catch {}
  return latex;
}

function drawVectorTextElement(
  doc: JsPdfType,
  el: TextElement,
  rect: A4PageRect,
  pageIsDark: boolean
) {
  const padMm = 8 * MM_PER_PX;
  const boxX = (el.x - rect.x) * MM_PER_PX + padMm;
  let cursorY = (el.y - rect.y) * MM_PER_PX + padMm;
  const maxW = Math.max(8, (el.width || 320) * MM_PER_PX - padMm * 2);

  const baseColorCss = resolveShapeColor(el.color, pageIsDark);
  const baseColor = parseColorRgb(baseColorCss, pageIsDark ? { r: 236, g: 236, b: 236 } : { r: 17, g: 24, b: 39 });
  const baseFontPt = Math.max(6, (el.fontSize || 18) * PT_PER_PX);
  const baseFontFamily = resolvePdfFontFamily(el.fontFamily);
  const lineHeightFactor = 1.48;

  const baseStyle: TextStyleCtx = {
    bold: el.isBold === true,
    italic: false,
    underline: false,
    strike: false,
    code: false,
    fontSizePt: baseFontPt,
    fontFamily: baseFontFamily,
    color: baseColor,
  };

  const frag = sanitizedNoteContent(el.content);
  const firstAscentMm = ((baseFontPt * 25.4) / 72) * 0.85;
  cursorY += firstAscentMm;

  const renderBlock = (node: Element, indentMm = 0, prefixLabel?: { text: string; checkbox?: boolean; checked?: boolean }) => {
    const tag = node.tagName;
    const blockX = boxX + indentMm;
    const blockW = Math.max(8, maxW - indentMm);

    if (tag === 'HR') {
      doc.setDrawColor(pageIsDark ? 90 : 210, pageIsDark ? 96 : 214, pageIsDark ? 104 : 220);
      doc.setLineWidth(0.25);
      doc.line(blockX, cursorY - 1, blockX + blockW, cursorY - 1);
      cursorY += 3.5;
      return;
    }

    if (tag === 'PRE') {
      const text = node.textContent ?? '';
      const codePt = Math.max(6.5, baseFontPt * 0.86);
      doc.setFont('courier', 'normal');
      doc.setFontSize(codePt);
      const lines = doc.splitTextToSize(text, blockW - 4) as string[];
      const lineH = ((codePt * 25.4) / 72) * 1.35;
      const boxH = Math.max(lineH + 3, lines.length * lineH + 3);
      doc.setFillColor(pageIsDark ? 42 : 244, pageIsDark ? 46 : 245, pageIsDark ? 52 : 247);
      doc.setDrawColor(pageIsDark ? 65 : 224, pageIsDark ? 70 : 228, pageIsDark ? 78 : 232);
      doc.setLineWidth(0.2);
      doc.roundedRect(blockX, cursorY - lineH * 0.85, blockW, boxH, 1.5, 1.5, 'FD');
      doc.setTextColor(baseColor.r, baseColor.g, baseColor.b);
      lines.forEach((line, li) => {
        doc.text(line, blockX + 2, cursorY + 1 + li * lineH);
      });
      cursorY += boxH + 2;
      return;
    }

    if (tag === 'BLOCKQUOTE') {
      const startQ = cursorY;
      for (const child of Array.from(node.children)) {
        renderBlock(child, indentMm + 4);
      }
      doc.setDrawColor(148, 163, 184);
      doc.setLineWidth(0.7);
      doc.line(blockX + 1, startQ - 3, blockX + 1, Math.max(startQ, cursorY - 2.5));
      return;
    }

    if (tag === 'UL' || tag === 'OL') {
      const isTask = node.getAttribute('data-type') === 'taskList';
      let itemNum = 1;
      for (const li of Array.from(node.children)) {
        if (li.tagName !== 'LI') continue;
        const checked = li.getAttribute('data-checked') === 'true';
        const marker = isTask
          ? { text: '', checkbox: true, checked }
          : tag === 'OL'
          ? { text: `${itemNum++}.` }
          : { text: '•' };

        const childBlocks = Array.from(li.children);
        if (childBlocks.length === 0) {
          const runs: InlineRun[] = [];
          collectInlineRuns(li, baseStyle, runs);
          if (runs.length > 0) {
            drawListMarker(doc, blockX, cursorY, baseFontPt, baseColor, marker);
            cursorY = renderInlineRunsBlock(doc, runs, blockX + 4.5, cursorY, blockW - 4.5, lineHeightFactor);
          }
        } else {
          childBlocks.forEach((cb, ci) => {
            if (ci === 0) {
              drawListMarker(doc, blockX, cursorY, baseFontPt, baseColor, marker);
            }
            renderBlock(cb, indentMm + 4.5);
          });
        }
      }
      cursorY += 1;
      return;
    }

    if (tag === 'TABLE') {
      const rows = Array.from(node.querySelectorAll('tr'));
      if (rows.length === 0) return;
      const colCount = Math.max(1, ...rows.map((r) => r.children.length));
      const colW = blockW / colCount;
      for (const row of rows) {
        const cells = Array.from(row.children);
        const startRowY = cursorY - firstAscentMm * 0.5;
        let maxRowBottom = cursorY;
        const cellLineH = ((baseFontPt * 0.85 * 25.4) / 72) * 1.35;
        cells.forEach((cell, ci) => {
          const isHeader = cell.tagName === 'TH';
          const cx = blockX + ci * colW;
          const cellRuns: InlineRun[] = [];
          collectInlineRuns(
            cell,
            { ...baseStyle, fontSizePt: baseFontPt * 0.88, bold: isHeader || baseStyle.bold },
            cellRuns
          );
          const endY = renderInlineRunsBlock(
            doc,
            cellRuns,
            cx + 1.5,
            cursorY,
            Math.max(4, colW - 3),
            1.32
          );
          maxRowBottom = Math.max(maxRowBottom, endY);
        });
        const rowH = Math.max(cellLineH + 2, maxRowBottom - startRowY);
        doc.setDrawColor(195, 200, 208);
        doc.setLineWidth(0.2);
        for (let ci = 0; ci < colCount; ci++) {
          doc.rect(blockX + ci * colW, startRowY, colW, rowH, 'S');
        }
        cursorY = startRowY + rowH + firstAscentMm * 0.6;
      }
      cursorY += 1.5;
      return;
    }

    // Standard text blocks: H1, H2, H3, P, DIV
    const scaleMult =
      tag === 'H1' ? 1.55 : tag === 'H2' ? 1.3 : tag === 'H3' ? 1.12 : 1;
    const headingBold = tag === 'H1' || tag === 'H2' || tag === 'H3';
    const blockStyle: TextStyleCtx = {
      ...baseStyle,
      fontSizePt: baseFontPt * scaleMult,
      bold: baseStyle.bold || headingBold,
    };

    if (prefixLabel) {
      drawListMarker(doc, blockX, cursorY, blockStyle.fontSizePt, blockStyle.color, prefixLabel);
    }

    const runs: InlineRun[] = [];
    collectInlineRuns(node, blockStyle, runs);
    if (runs.length === 0) {
      cursorY += ((blockStyle.fontSizePt * 25.4) / 72) * 0.9;
      return;
    }
    cursorY = renderInlineRunsBlock(doc, runs, blockX, cursorY, blockW, lineHeightFactor);
    if (headingBold) cursorY += 1.2;
  };

  for (const child of Array.from(frag.childNodes)) {
    if (child instanceof HTMLElement) {
      renderBlock(child);
    } else if (child.nodeType === Node.TEXT_NODE && child.textContent?.trim()) {
      cursorY = renderInlineRunsBlock(
        doc,
        [{ text: child.textContent, style: baseStyle }],
        boxX,
        cursorY,
        maxW,
        lineHeightFactor
      );
    }
  }
}

function drawListMarker(
  doc: JsPdfType,
  xMm: number,
  yMm: number,
  fontPt: number,
  color: HexRgb,
  marker: { text: string; checkbox?: boolean; checked?: boolean }
) {
  const fontMm = (fontPt * 25.4) / 72;
  if (marker.checkbox) {
    const s = Math.max(2.6, fontMm * 0.72);
    const bx = xMm;
    const by = yMm - s * 0.85;
    doc.setDrawColor(color.r, color.g, color.b);
    doc.setLineWidth(0.25);
    doc.roundedRect(bx, by, s, s, 0.5, 0.5, 'S');
    if (marker.checked) {
      doc.line(bx + s * 0.22, by + s * 0.52, bx + s * 0.44, by + s * 0.74);
      doc.line(bx + s * 0.44, by + s * 0.74, bx + s * 0.8, by + s * 0.26);
    }
    return;
  }
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(fontPt);
  doc.setTextColor(color.r, color.g, color.b);
  doc.text(marker.text, xMm + 0.5, yMm);
}

function mixHexRgb(bg: HexRgb, fg: HexRgb, alpha: number): HexRgb {
  return {
    r: Math.round(bg.r + (fg.r - bg.r) * alpha),
    g: Math.round(bg.g + (fg.g - bg.g) * alpha),
    b: Math.round(bg.b + (fg.b - bg.b) * alpha),
  };
}

function drawA4PagePatternVector(
  doc: JsPdfType,
  rect: A4PageRect,
  bgRgb: HexRgb,
  pageIsDark: boolean
): void {
  const style = rect.pageStyle;
  if (style === 'blank') return;

  if (style === 'ruled' || style === 'realistic') {
    const isRealistic = style === 'realistic';
    const ruleFg = isRealistic
      ? pageIsDark
        ? { r: 255, g: 255, b: 255 }
        : { r: 116, g: 94, b: 66 }
      : pageIsDark
      ? { r: 148, g: 163, b: 184 }
      : { r: 100, g: 116, b: 139 };
    const ruleRgb = mixHexRgb(bgRgb, ruleFg, isRealistic ? (pageIsDark ? 0.09 : 0.15) : pageIsDark ? 0.16 : 0.2);

    const marginFg = isRealistic
      ? pageIsDark
        ? { r: 248, g: 113, b: 113 }
        : { r: 180, g: 88, b: 76 }
      : pageIsDark
      ? { r: 248, g: 113, b: 113 }
      : { r: 220, g: 68, b: 68 };
    const marginRgb = mixHexRgb(bgRgb, marginFg, isRealistic ? (pageIsDark ? 0.2 : 0.22) : 0.24);

    if (isRealistic && !pageIsDark) {
      // Subtle warm spine shade on realistic paper edges
      const spineRgb = mixHexRgb(bgRgb, { r: 98, g: 70, b: 38 }, 0.055);
      doc.setFillColor(spineRgb.r, spineRgb.g, spineRgb.b);
      doc.rect(0, 0, 1.4, rect.heightMm, 'F');
    }

    const topStartMm = Math.max(58, Math.round(rect.marginPx.top + 18)) * MM_PER_PX;
    const bottomStopMm = rect.heightMm - Math.max(24, Math.round(rect.marginPx.bottom)) * MM_PER_PX;
    const marginRuleXMm = Math.max(52, Math.round(rect.marginPx.left + 22)) * MM_PER_PX;

    doc.setDrawColor(ruleRgb.r, ruleRgb.g, ruleRgb.b);
    doc.setLineWidth(0.24);
    for (let y = topStartMm; y <= bottomStopMm; y += 7) {
      doc.line(0, y, rect.widthMm, y);
    }

    doc.setDrawColor(marginRgb.r, marginRgb.g, marginRgb.b);
    doc.setLineWidth(0.26);
    doc.line(marginRuleXMm, 0, marginRuleXMm, rect.heightMm);
    return;
  }

  if (style === 'dotted') {
    const dotFg = pageIsDark ? { r: 255, g: 255, b: 255 } : { r: 15, g: 23, b: 42 };
    const dotRgb = mixHexRgb(bgRgb, dotFg, 0.22);
    const startX = (rect.marginPx.left * MM_PER_PX) % 5;
    const startY = (rect.marginPx.top * MM_PER_PX) % 5;
    doc.setFillColor(dotRgb.r, dotRgb.g, dotRgb.b);
    for (let x = startX; x <= rect.widthMm; x += 5) {
      for (let y = startY; y <= rect.heightMm; y += 5) {
        doc.circle(x, y, 0.22, 'F');
      }
    }
    return;
  }

  if (style === 'grid') {
    const fg = pageIsDark ? { r: 255, g: 255, b: 255 } : { r: 15, g: 23, b: 42 };
    const minorRgb = mixHexRgb(bgRgb, fg, 0.065);
    const majorRgb = mixHexRgb(bgRgb, fg, 0.13);
    const startX = (rect.marginPx.left * MM_PER_PX) % 5;
    const startY = (rect.marginPx.top * MM_PER_PX) % 5;
    const majorBaseX = (rect.marginPx.left * MM_PER_PX) % 25;
    const majorBaseY = (rect.marginPx.top * MM_PER_PX) % 25;

    doc.setDrawColor(minorRgb.r, minorRgb.g, minorRgb.b);
    doc.setLineWidth(0.2);
    for (let x = startX; x <= rect.widthMm; x += 5) {
      doc.line(x, 0, x, rect.heightMm);
    }
    for (let y = startY; y <= rect.heightMm; y += 5) {
      doc.line(0, y, rect.widthMm, y);
    }

    doc.setDrawColor(majorRgb.r, majorRgb.g, majorRgb.b);
    doc.setLineWidth(0.26);
    for (let x = majorBaseX; x <= rect.widthMm; x += 25) {
      doc.line(x, 0, x, rect.heightMm);
    }
    for (let y = majorBaseY; y <= rect.heightMm; y += 25) {
      doc.line(0, y, rect.widthMm, y);
    }
  }
}

/**
 * Exports a structured A4 Pages section as an exact physical-dimension,
 * vector-graphic and selectable-text PDF matching the editor 1:1.
 */
export async function exportA4SectionToPdf(
  section: Section,
  notebookName: string,
  options: A4PdfExportOptions = {}
): Promise<PdfExportResult> {
  const config = getResolvedA4Config(section);
  const pages = getResolvedA4Pages(section);
  const allRects = computeA4PageRects(pages, config);

  const requestedNums =
    options.pageNumbers && options.pageNumbers.length > 0
      ? options.pageNumbers.filter((n) => n >= 1 && n <= allRects.length)
      : allRects.map((_, i) => i + 1);

  if (requestedNums.length === 0) {
    throw new Error('No valid pages selected for export.');
  }

  const includePageNumbers =
    options.includePageNumbers !== undefined
      ? options.includePageNumbers
      : config.showPageNumbers;

  const filename = sanitiseFilename(`${notebookName || 'Notebook'} - ${section.name || 'Section'}`);
  let savePath: string | null = null;
  const isTauri =
    typeof window !== 'undefined' && Boolean((window as unknown as { __TAURI_INTERNALS__?: unknown }).__TAURI_INTERNALS__);

  if (isTauri) {
    savePath = await save({
      defaultPath: filename,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!savePath) return { saved: false, pages: 0 };
  }

  assertLive(options.signal);
  options.onProgress?.({
    phase: 'preparing',
    done: 0,
    total: requestedNums.length,
    message: 'Preparing A4 document export…',
  });
  await nextFrame();

  const { GState, jsPDF } = await import('jspdf');
  assertLive(options.signal);

  const selectedRects = requestedNums.map((n) => allRects[n - 1]);
  const selectedIndices = new Set(selectedRects.map((r) => r.index));

  // Bucket elements by page index once
  const elementsByPage = new Map<number, CanvasElement[]>();
  for (const el of section.elements) {
    const indices = el.type === 'ink'
      ? allRects.filter((rect) => selectedIndices.has(rect.index) && boundsIntersect(el, rect)).map((rect) => rect.index)
      : [getElementPageIndex(measureElementBounds(el), allRects)].filter((index) => selectedIndices.has(index));
    for (const index of indices) {
      const list = elementsByPage.get(index) ?? [];
      list.push(el);
      elementsByPage.set(index, list);
    }
  }

  const first = selectedRects[0];
  const doc = new jsPDF({
    unit: 'mm',
    format: 'a4',
    orientation: first.orientation,
    compress: true,
  });

  for (let i = 0; i < selectedRects.length; i++) {
    assertLive(options.signal);
    const rect = selectedRects[i];
    if (i > 0) doc.addPage('a4', rect.orientation);

    options.onProgress?.({
      phase: 'rendering',
      done: i + 1,
      total: selectedRects.length,
      message: `Generating page ${i + 1} of ${selectedRects.length}…`,
    });
    await nextFrame();

    const pageIsDark = isDarkColor(rect.backgroundColor);
    const bgRgb = parseColorRgb(rect.backgroundColor, { r: 255, g: 255, b: 255 });
    doc.setFillColor(bgRgb.r, bgRgb.g, bgRgb.b);
    doc.rect(0, 0, rect.widthMm, rect.heightMm, 'F');
    drawA4PagePatternVector(doc, rect, bgRgb, pageIsDark);

    const pageElements = [...(elementsByPage.get(rect.index) ?? [])].sort(
      (a, b) => a.zIndex - b.zIndex
    );

    const { imageData, textLayers } = await preloadPageAssets(pageElements, options.signal);
    assertLive(options.signal);
    for (const el of pageElements) {
      if (el.type === 'ink') {
        drawVectorInk(doc, el, rect, MM_PER_PX, pageIsDark, GState);
      } else if (el.type === 'rect') {
        drawVectorRect(doc, el, rect, pageIsDark, GState);
      } else if (el.type === 'arrow') {
        drawVectorArrow(doc, el, rect, pageIsDark);
      } else if (el.type === 'text') {
        drawVectorTextElement(doc, el, rect, pageIsDark);
      } else if (el.type === 'embed') {
        const canvas = await rasterizeEmbed(el, pageIsDark);
        doc.addImage(canvas.toDataURL('image/png'), 'PNG', (el.x-rect.x)*MM_PER_PX, (el.y-rect.y)*MM_PER_PX,
          el.width*MM_PER_PX, el.height*MM_PER_PX, undefined, 'FAST');
      } else if (el.type === 'audio') {
        drawVectorAudioPlaceholder(doc, el, rect, pageIsDark);
      } else if (el.type === 'resource') {
        drawResourceCard(doc, el, rect, pageIsDark);
      } else if (el.type === 'image' || el.type === 'pdf-page') {
        const asset = el.imageKey ? imageData.get(el.imageKey) : undefined;
        const xMm = (el.x - rect.x) * MM_PER_PX;
        const yMm = (el.y - rect.y) * MM_PER_PX;
        const elWidth = (el as ImageElement | PdfPageElement).width;
        const elHeight = (el as ImageElement | PdfPageElement).height;
        const wMm = Math.max(1, elWidth * MM_PER_PX);
        const hMm = Math.max(1, elHeight * MM_PER_PX);
        const maxRadiusPx = Math.max(0, Math.min(elWidth, elHeight) / 2);
        const radiusPx =
          el.type === 'image' ? Math.max(0, Math.min(el.borderRadius ?? 0, maxRadiusPx)) : 0;
        if (asset) {
          if (radiusPx > 0.5) {
            const roundedUrl = await renderRoundedImageDataUrl(
              asset.dataUrl,
              elWidth,
              elHeight,
              radiusPx
            );
            doc.addImage(roundedUrl, 'PNG', xMm, yMm, wMm, hMm, undefined, 'FAST');
          } else {
            doc.addImage(asset.dataUrl, asset.format, xMm, yMm, wMm, hMm, undefined, 'FAST');
          }
        }
        if (el.type === 'image' && (el.borderWidth ?? 0) > 0) {
          const borderMm = Math.max(0.2, (el.borderWidth ?? 0) * MM_PER_PX);
          const insetMm = borderMm / 2;
          const borderColorCss = resolveShapeColor(el.borderColor, pageIsDark);
          const rgb = parseColorRgb(
            borderColorCss,
            pageIsDark ? { r: 236, g: 236, b: 236 } : { r: 17, g: 24, b: 39 }
          );
          doc.setDrawColor(rgb.r, rgb.g, rgb.b);
          doc.setLineWidth(borderMm);
          const radiusMm = radiusPx * MM_PER_PX;
          const borderRadiusMm = Math.max(0, radiusMm - insetMm);
          const boxW = Math.max(0.5, wMm - borderMm);
          const boxH = Math.max(0.5, hMm - borderMm);
          if (borderRadiusMm > 0.05) {
            doc.roundedRect(
              xMm + insetMm,
              yMm + insetMm,
              boxW,
              boxH,
              borderRadiusMm,
              borderRadiusMm,
              'S'
            );
          } else {
            doc.rect(xMm + insetMm, yMm + insetMm, boxW, boxH, 'S');
          }
        }
        if (el.type === 'pdf-page' && el.textKey) {
          const layer = textLayers.get(el.textKey);
          if (layer) drawInvisiblePdfTextLayer(doc, el, layer, rect);
        }
      }
    }

    if (includePageNumbers) {
      const inkRgb = pageIsDark ? { r: 200, g: 205, b: 215 } : { r: 107, g: 114, b: 128 };
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8.25);
      doc.setTextColor(inkRgb.r, inkRgb.g, inkRgb.b);
      const rightX = rect.widthMm - Math.max(8, rect.marginPx.right * MM_PER_PX);
      const footerY = rect.heightMm - Math.max(5, rect.marginPx.bottom * MM_PER_PX * 0.42);
      doc.text(`${rect.index + 1} / ${allRects.length}`, rightX, footerY, { align: 'right' });
    }
  }

  assertLive(options.signal);
  options.onProgress?.({
    phase: 'saving',
    done: selectedRects.length,
    total: selectedRects.length,
    message: 'Saving PDF…',
  });
  await nextFrame();
  assertLive(options.signal);

  if (isTauri && savePath) {
    const buffer = doc.output('arraybuffer');
    await writeExportFile(savePath, new Uint8Array(buffer));
  } else {
    doc.save(filename);
  }

  return { saved: true, pages: selectedRects.length };
}
