import { isShapeKind } from './shapeGeometry';
import { isStickyNotePresetId } from './stickyNotes';
import type {
  ArrowHeadPosition,
  CanvasElement,
  ConnectorBinding,
  ConnectorLineStyle,
  ConnectorRouting,
} from '../types';
import { sanitizedNoteContent } from './noteHtml';
import { inkClamp, MAX_INK_POINTS, readInkStyle } from './inkGeometry';
import { clampAudioPeaks, isAudioKey } from './audio';
import { readResourceCard, RESOURCE_CARD_WIDTH } from './resourceCard';

function clampUnit(value: unknown, fallback = 0.5): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.max(0, Math.min(1, value));
}

function readConnectorBinding(value: unknown): ConnectorBinding | undefined {
  if (!isRecord(value)) return undefined;
  const elementId = string(value.elementId).trim();
  if (!elementId || elementId.length > 128) return undefined;
  return {
    elementId,
    anchorX: clampUnit(value.anchorX, 0.5),
    anchorY: clampUnit(value.anchorY, 0.5),
  };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function finite(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function positive(value: unknown, fallback: number): number {
  return Math.max(1, finite(value, fallback));
}

function string(value: unknown, fallback = ''): string {
  return typeof value === 'string' ? value : fallback;
}

export function readCanvasElement(value: unknown): CanvasElement | null {
  if (!isRecord(value) || typeof value.x !== 'number' || typeof value.y !== 'number' ||
      !Number.isFinite(value.x) || !Number.isFinite(value.y)) return null;

  const groupIds = Array.isArray(value.groupIds)
    ? Array.from(
        new Set(
          value.groupIds.filter(
            (gid): gid is string => typeof gid === 'string' && gid.length > 0 && gid.length <= 128
          )
        )
      )
    : [];
  const base = {
    id: string(value.id),
    x: value.x,
    y: value.y,
    zIndex: finite(value.zIndex),
    ...(groupIds.length > 0 ? { groupIds } : {}),
  };
  const dimensions = { width: positive(value.width, 320), height: positive(value.height, 240) };
  const color = string(value.color) || undefined;
  switch (value.type) {
    case 'text': {
      if (typeof value.content !== 'string') return null;
      const template = document.createElement('template');
      template.content.appendChild(sanitizedNoteContent(value.content));
      return {
        ...base, type: 'text', width: dimensions.width,
        height: value.height == null ? null : dimensions.height,
        content: template.innerHTML, fontSize: positive(value.fontSize, 18),
        fontFamily: string(value.fontFamily, 'Comic Sans MS, Comic Neue, cursive, sans-serif'), color, isBold: value.isBold === true,
        favorite: value.favorite === true, pinned: value.pinned === true,
        tags: Array.isArray(value.tags) ? value.tags.filter((tag): tag is string => typeof tag === 'string') : undefined,
        ...(isStickyNotePresetId(value.stickyStyle) ? { stickyStyle: value.stickyStyle } : {}),
      };
    }
    case 'rect': {
      const shapeKind = isShapeKind(value.shapeKind) ? value.shapeKind : undefined;
      const fillColor = typeof value.fillColor === 'string' ? value.fillColor.slice(0, 64) : undefined;
      const fillOpacity =
        typeof value.fillOpacity === 'number' && Number.isFinite(value.fillOpacity)
          ? Math.max(0, Math.min(1, value.fillOpacity))
          : undefined;
      const lineStyle: ConnectorLineStyle | undefined =
        value.lineStyle === 'solid' || value.lineStyle === 'dashed' || value.lineStyle === 'dotted'
          ? value.lineStyle
          : undefined;
      const rawLabel = typeof value.label === 'string' ? value.label.slice(0, 400) : '';
      const rawSw = typeof value.strokeWidth === 'number' && Number.isFinite(value.strokeWidth)
        ? Math.max(0, value.strokeWidth)
        : 2;
      return {
        ...base,
        ...dimensions,
        type: 'rect',
        ...(shapeKind ? { shapeKind } : {}),
        radius: Math.max(0, finite(value.radius)),
        color,
        ...(fillColor !== undefined ? { fillColor } : {}),
        ...(fillOpacity !== undefined ? { fillOpacity } : {}),
        ...(lineStyle ? { lineStyle } : {}),
        strokeWidth: rawSw,
        ...(rawLabel ? { label: rawLabel } : {}),
      };
    }
    case 'ink': {
      const style = readInkStyle(value.style);
      if (!style || !Array.isArray(value.points) || !value.points.length || value.points.length > MAX_INK_POINTS) return null;
      const sourceWidth = finite(value.sourceWidth), sourceHeight = finite(value.sourceHeight);
      const width = finite(value.width), height = finite(value.height);
      if ([sourceWidth, sourceHeight, width, height].some((size) => size <= 0 || size > 10_000_000) ||
          Math.abs(base.x) > 1_000_000_000 || Math.abs(base.y) > 1_000_000_000) return null;
      const points = [];
      for (const point of value.points) {
        if (!isRecord(point)) return null;
        const x = finite(point.x, -1), y = finite(point.y, -1), pressure = finite(point.pressure, -1);
        if (x < 0 || x > sourceWidth || y < 0 || y > sourceHeight || pressure < 0 || pressure > 1) return null;
        const tiltX = inkClamp(finite(point.tiltX), -90, 90);
        const tiltY = inkClamp(finite(point.tiltY), -90, 90);
        points.push({ x, y, pressure, ...(tiltX && { tiltX }), ...(tiltY && { tiltY }), ...(point.move === true && { move: true }) });
      }
      return { ...base, width, height, type: 'ink', sourceWidth, sourceHeight, points, style, ...(value.straight === true && { straight: true }) };
    }
    case 'embed': {
      const s = value.source;
      const valid = (id: unknown): id is string => typeof id === 'string' && id.length > 0 && id.length <= 128;
      if (!isRecord(s) || !valid(s.notebookId) || !valid(s.sectionId) ||
          !Array.isArray(s.elementIds) || !s.elementIds.length || s.elementIds.length > 10000 ||
          !s.elementIds.every(valid)) return null;
      const source: import('../types').EmbedSource = {
        notebookId: s.notebookId, sectionId: s.sectionId, elementIds: [...new Set(s.elementIds)],
      };
      if (s.region !== undefined) {
        if (!isRecord(s.region) || source.elementIds.length !== 1) return null;
        const { x, y, width, height } = s.region;
        if (![x,y,width,height].every(Number.isFinite) || finite(x) < 0 || finite(y) < 0 ||
            finite(width) <= 0 || finite(height) <= 0 || finite(x) + finite(width) > 1.000001 ||
            finite(y) + finite(height) > 1.000001) return null;
        source.region = { x: finite(x), y: finite(y), width: finite(width), height: finite(height) };
        if (typeof s.pageAspect === 'number' && Number.isFinite(s.pageAspect) && s.pageAspect > 0) {
          source.pageAspect = s.pageAspect;
        }
        if (typeof s.quote === 'string') source.quote = s.quote.slice(0, 100000);
      }
      if (typeof s.seconds === 'number') source.seconds = Math.max(0, finite(s.seconds));
      return { ...base, ...dimensions, type: 'embed', source };
    }
    case 'audio': {
      const audioKey = string(value.audioKey);
      if (!isAudioKey(audioKey)) return null;
      const rawName = typeof value.name === 'string' ? value.name.trim().slice(0, 200) : '';
      const duration = finite(value.duration);
      return {
        ...base,
        type: 'audio',
        width: positive(value.width, 328),
        height: positive(value.height, 124),
        viewMode: value.viewMode === 'compact' ? 'compact' : 'full',
        name: rawName || 'Audio note',
        audioKey,
        duration: Math.max(0, Math.min(duration, 24 * 60 * 60)),
        peaks: clampAudioPeaks(value.peaks),
        createdAt: finite(value.createdAt, Date.now()),
      };
    }
    case 'resource': {
      const width = Math.max(220, Math.min(1600, finite(value.width, RESOURCE_CARD_WIDTH)));
      const card = readResourceCard(value, width);
      return card ? { ...base, ...card, type: 'resource' } : null;
    }
    case 'arrow': {
      const { startX, startY, endX, endY } = value;
      if (typeof startX !== 'number' || typeof startY !== 'number' ||
          typeof endX !== 'number' || typeof endY !== 'number' ||
          ![startX, startY, endX, endY].every(Number.isFinite)) return null;
      const position = value.arrowHeadPosition;
      const arrowHeadPosition: ArrowHeadPosition =
        position === 'none' || position === 'start' || position === 'end' || position === 'both'
          ? position
          : 'start';
      const routing: ConnectorRouting | undefined =
        value.routing === 'curved' || value.routing === 'straight' || value.routing === 'orthogonal'
          ? value.routing
          : undefined;
      const lineStyle: ConnectorLineStyle | undefined =
        value.lineStyle === 'solid' || value.lineStyle === 'dashed' || value.lineStyle === 'dotted'
          ? value.lineStyle
          : undefined;
      const rawLabel = typeof value.label === 'string' ? value.label.slice(0, 200) : '';
      const startBinding = readConnectorBinding(value.startBinding);
      const endBinding = readConnectorBinding(value.endBinding);
      return {
        ...base,
        type: 'arrow',
        startX,
        startY,
        endX,
        endY,
        color,
        controlOffset:
          typeof value.controlOffset === 'number' && Number.isFinite(value.controlOffset)
            ? value.controlOffset
            : undefined,
        ...(routing ? { routing } : {}),
        ...(lineStyle ? { lineStyle } : {}),
        ...(rawLabel ? { label: rawLabel } : {}),
        ...(startBinding ? { startBinding } : {}),
        ...(endBinding ? { endBinding } : {}),
        strokeWidth: positive(value.strokeWidth, 1.8),
        arrowHeadPosition,
      };
    }
    case 'image':
    case 'pdf-page': {
      const imageKey = string(value.imageKey);
      if (!/^(?:img|page):[\w:-]{1,200}$/.test(imageKey)) return null;
      const image = { ...base, ...dimensions, imageKey, isLocked: value.isLocked === true };
      const rawTextKey = string(value.textKey);
      const textKey = /^pdftext:[\w:-]{1,200}$/.test(rawTextKey) ? rawTextKey : undefined;
      if (value.type === 'image') {
        const borderRadius =
          typeof value.borderRadius === 'number' && Number.isFinite(value.borderRadius)
            ? Math.max(0, value.borderRadius)
            : undefined;
        const borderWidth =
          typeof value.borderWidth === 'number' && Number.isFinite(value.borderWidth)
            ? Math.max(0, value.borderWidth)
            : undefined;
        const borderColor = typeof value.borderColor === 'string' ? value.borderColor.slice(0, 64) : undefined;
        return {
          ...image,
          type: 'image',
          name: string(value.name, 'Image'),
          ...(borderRadius !== undefined ? { borderRadius } : {}),
          ...(borderWidth !== undefined ? { borderWidth } : {}),
          ...(borderColor !== undefined ? { borderColor } : {}),
        };
      }
      return { ...image, type: 'pdf-page', pdfId: string(value.pdfId), pdfName: string(value.pdfName, 'Document'),
          pageNumber: positive(value.pageNumber, 1), totalPages: positive(value.totalPages, 1),
          ...(textKey ? { textKey } : {}) };
    }
    default:
      return null;
  }
}

export function parseClipboardElements(raw: string): CanvasElement[] | null {
  if (raw.length > 8 * 1024 * 1024) return null;
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data) || !data.length || data.length > 10_000) return null;
    const ids = new Set<string>();
    const elements: CanvasElement[] = [];
    for (const entry of data) {
      const element = readCanvasElement(entry);
      if (!element?.id || ids.has(element.id)) return null;
      ids.add(element.id);
      elements.push(element);
    }
    return elements;
  } catch {
    return null;
  }
}
