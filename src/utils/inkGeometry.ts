import type { InkBrush, InkElement, InkPoint, InkStyle, InkTool, ToolMode } from '../types.ts';

export interface Point { x: number; y: number }
export interface InkBounds extends Point { width: number; height: number }

export const MAX_INK_POINTS = 12_000;
export const MAX_BRUSH_SIZE = 64;
export const INK_BRUSHES: InkBrush[] = ['pen', 'fountain', 'ballpoint', 'pencil', 'highlighter'];

export function isInkTool(tool: ToolMode): tool is InkTool {
  return tool === 'ink' || tool === 'ink-eraser' || tool === 'ink-partial-eraser' || tool === 'ink-lasso';
}

export function inkColor(color: string, dark: boolean): string {
  return color === 'auto' ? (dark ? '#e5e7eb' : '#182233') : color;
}

export function inkClamp(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

export function readInkStyle(value: unknown): InkStyle | null {
  if (!value || typeof value !== 'object') return null;
  const { brush, color, thickness, opacity } = value as InkStyle;
  if (!INK_BRUSHES.includes(brush) || typeof color !== 'string' ||
      (color !== 'auto' && !/^#[\da-f]{6}$/i.test(color)) ||
      !Number.isFinite(thickness) || !Number.isFinite(opacity)) return null;
  return {
    brush, color, thickness: inkClamp(thickness, 0.5, MAX_BRUSH_SIZE),
    opacity: inkClamp(opacity, 0.05, brush === 'highlighter' ? 0.6 : 1),
  };
}

export function pointBounds(points: readonly Point[]): InkBounds {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const { x, y } of points) {
    minX = Math.min(x, minX);
    minY = Math.min(y, minY);
    maxX = Math.max(x, maxX);
    maxY = Math.max(y, maxY);
  }
  return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
}

export function boundsIntersect(a: InkBounds, b: InkBounds): boolean {
  return a.x <= b.x + b.width && b.x <= a.x + a.width &&
    a.y <= b.y + b.height && b.y <= a.y + a.height;
}

export function unionInkBounds(strokes: readonly InkBounds[]): InkBounds {
  return pointBounds(strokes.flatMap(({ x, y, width, height }) => [{ x, y }, { x: x + width, y: y + height }]));
}

export function interpolateInk(a: InkPoint, b: InkPoint, t: number): InkPoint {
  return {
    x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t,
    pressure: a.pressure + (b.pressure - a.pressure) * t,
    tiltX: (a.tiltX ?? 0) + ((b.tiltX ?? 0) - (a.tiltX ?? 0)) * t,
    tiltY: (a.tiltY ?? 0) + ((b.tiltY ?? 0) - (a.tiltY ?? 0)) * t,
  };
}

export function inkDistance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

export function pointSegmentDistance(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const lengthSquared = dx * dx + dy * dy;
  const t = lengthSquared ? inkClamp(((p.x - a.x) * dx + (p.y - a.y) * dy) / lengthSquared, 0, 1) : 0;
  return Math.hypot(p.x - a.x - dx * t, p.y - a.y - dy * t);
}

function samplePart(points: InkPoint[], straight: boolean): InkPoint[] {
  if (straight || points.length < 3) return points;

  const smoothed = [points[0]];
  for (let i = 1; i < points.length - 1; i++) {
    const before = interpolateInk(points[i - 1], points[i], 0.5);
    const after = interpolateInk(points[i], points[i + 1], 0.5);
    smoothed.push(before);
    if (inkDistance(before, after) > 0.9) {
      smoothed.push(interpolateInk(
        interpolateInk(before, points[i], 0.5), interpolateInk(points[i], after, 0.5), 0.5
      ));
    }
  }
  smoothed.push(interpolateInk(points[points.length - 2], points[points.length - 1], 0.5), points[points.length - 1]);
  return smoothed;
}

export function centerlines(points: readonly InkPoint[], straight = false): InkPoint[][] {
  const parts: InkPoint[][] = [];
  let part: InkPoint[] = [];
  for (const point of points) {
    if (point.move && part.length) {
      parts.push(samplePart(part, straight));
      part = [];
    }
    const previous = part[part.length - 1];
    if (!previous || inkDistance(previous, point) > 0.025) part.push(point);
    else part[part.length - 1] = point;
  }
  if (part.length) parts.push(samplePart(part, straight));
  return parts;
}

function tipRadius(style: InkStyle, point: InkPoint, angle: number): number {
  const pressure = inkClamp(point.pressure, 0, 1);
  const tiltX = point.tiltX ?? 0, tiltY = point.tiltY ?? 0;
  const tilt = Math.min(1, Math.hypot(tiltX, tiltY) / 75);
  const radius = style.thickness / 2;
  switch (style.brush) {
    case 'fountain': {
      const nib = tilt > 0.06 ? Math.atan2(tiltY, tiltX) : -Math.PI / 4;
      return radius * (0.35 + 0.65 * Math.abs(Math.sin(angle - nib))) * (0.4 + pressure * 1.1);
    }
    case 'ballpoint': return radius * (0.8 + pressure * 0.32);
    case 'pencil': return radius * (0.32 + pressure * 0.75 + tilt * 0.65);
    case 'highlighter': return radius * (0.68 + 0.32 * Math.abs(Math.sin(angle - Math.PI / 4)));
    case 'pen': return radius * (0.38 + pressure * 1.04);
  }
}

function tipPoint(point: InkPoint, style: InkStyle, angle: number): Point {
  const radius = tipRadius(style, point, angle);
  return { x: point.x + Math.cos(angle) * radius, y: point.y + Math.sin(angle) * radius };
}

function outlinePart(points: InkPoint[], style: InkStyle): Point[] {
  const first = points[0];
  if (points.length === 1) {
    return Array.from({ length: 20 }, (_, i) => tipPoint(first, style, -i * Math.PI / 10));
  }

  const left: Point[] = [], right: Point[] = [];
  let firstNormal = 0, lastNormal = 0;
  for (let i = 0; i < points.length; i++) {
    const before = points[Math.max(0, i - 1)];
    const after = points[Math.min(points.length - 1, i + 1)];
    const tangent = inkDistance(before, after) > 0.025
      ? Math.atan2(after.y - before.y, after.x - before.x)
      : lastNormal - Math.PI / 2;
    const normal = tangent + Math.PI / 2;
    if (i === 0) firstNormal = normal;
    lastNormal = normal;
    left.push(tipPoint(points[i], style, normal));
    right.push(tipPoint(points[i], style, normal + Math.PI));
  }

  // Follow the sides in opposite directions with rounded end caps.
  const last = points[points.length - 1];
  const cap = (point: InkPoint, begin: number) =>
    Array.from({ length: 7 }, (_, i) => tipPoint(point, style, begin - Math.PI * (i + 1) / 8));
  return [...left, ...cap(last, lastNormal), ...right.reverse(), ...cap(first, firstNormal - Math.PI)];
}

export function inkOutline(points: readonly InkPoint[], style: InkStyle, straight = false): Point[][] {
  return centerlines(points, straight).map((part) => outlinePart(part, style));
}

const pathCache = new WeakMap<InkPoint[], { style: InkStyle; straight?: boolean; path: string }>();

export function cachedInkPath(stroke: InkElement): string {
  const cached = pathCache.get(stroke.points);
  if (cached && cached.style === stroke.style && cached.straight === stroke.straight) return cached.path;
  const path = inkSvgPath(inkOutline(stroke.points, stroke.style, stroke.straight));
  pathCache.set(stroke.points, { style: stroke.style, straight: stroke.straight, path });
  return path;
}

export function inkSvgPath(rings: readonly Point[][]): string {
  return rings.map((points) =>
    `M${points.map(({ x, y }) => `${x.toFixed(2)},${y.toFixed(2)}`).join(' ')}Z`
  ).join('');
}

export function limitInkSamples(points: readonly InkPoint[], max = MAX_INK_POINTS): InkPoint[] {
  if (points.length <= max) return [...points];
  const sampled: InkPoint[] = [];
  let previous = -1;
  let nextGap = 0;
  for (let index = 0; index < max; index++) {
    const source = Math.round(index * (points.length - 1) / (max - 1));
    let gap = false;
    while (nextGap <= source) {
      if (nextGap > previous && points[nextGap].move) gap = true;
      nextGap++;
    }
    sampled.push(gap ? { ...points[source], move: true } : points[source]);
    previous = source;
  }
  return sampled;
}

export function createInkStroke(
  points: readonly InkPoint[], style: InkStyle, zIndex: number, straight = false, id: string = crypto.randomUUID()
): InkElement {
  const bounds = pointBounds(points);
  const padding = Math.ceil(style.thickness + 1);
  const x = bounds.x - padding, y = bounds.y - padding;
  const width = Math.max(1, bounds.width + 2 * padding);
  const height = Math.max(1, bounds.height + 2 * padding);
  return {
    id, type: 'ink', x, y, width, height, sourceWidth: width, sourceHeight: height, zIndex,
    points: limitInkSamples(points).map((point) => ({
      x: Math.round((point.x - x) * 100) / 100, y: Math.round((point.y - y) * 100) / 100,
      pressure: Math.round(point.pressure * 100) / 100,
      ...(point.tiltX && { tiltX: inkClamp(Math.round(point.tiltX), -90, 90) }),
      ...(point.tiltY && { tiltY: inkClamp(Math.round(point.tiltY), -90, 90) }),
      ...(point.move && { move: true }),
    })),
    style, ...(straight && { straight }),
  };
}

export function inkWorldPoints(stroke: InkElement): InkPoint[] {
  return stroke.points.map((point) => ({
    ...point,
    x: stroke.x + point.x * stroke.width / stroke.sourceWidth,
    y: stroke.y + point.y * stroke.height / stroke.sourceHeight,
  }));
}

export function rotateInkStroke(stroke: InkElement, origin: Point, angle: number): InkElement {
  const cos = Math.cos(angle), sin = Math.sin(angle);
  const points = inkWorldPoints(stroke).map((point) => {
    const x = point.x - origin.x, y = point.y - origin.y;
    const tiltX = point.tiltX ?? 0, tiltY = point.tiltY ?? 0;
    return { ...point, x: origin.x + x * cos - y * sin, y: origin.y + x * sin + y * cos,
      tiltX: tiltX * cos - tiltY * sin, tiltY: tiltX * sin + tiltY * cos };
  });
  return rebuildInkStroke(stroke, points);
}

export function rebuildInkStroke(stroke: InkElement, points: readonly InkPoint[], id = stroke.id): InkElement {
  const scale = Math.sqrt(stroke.width * stroke.height / (stroke.sourceWidth * stroke.sourceHeight));
  const origin = points[0];
  const normalized = points.map((point) => ({
    ...point, x: (point.x - origin.x) / scale, y: (point.y - origin.y) / scale,
  }));
  const rebuilt = createInkStroke(normalized, stroke.style, stroke.zIndex, stroke.straight, id);
  return {
    ...rebuilt,
    x: origin.x + rebuilt.x * scale, y: origin.y + rebuilt.y * scale,
    width: rebuilt.width * scale, height: rebuilt.height * scale, groupIds: stroke.groupIds,
  };
}

/** Clip a line segment against a rectangular A4 sheet. */
function clipSegment(a: Point, b: Point, bounds: InkBounds): [number, number] | undefined {
  let enter = 0, exit = 1;
  for (const axis of ['x', 'y'] as const) {
    const min = bounds[axis], max = min + (axis === 'x' ? bounds.width : bounds.height);
    const delta = b[axis] - a[axis];
    if (Math.abs(delta) < 1e-8) {
      if (a[axis] < min || a[axis] > max) return;
      continue;
    }
    const t1 = (min - a[axis]) / delta, t2 = (max - a[axis]) / delta;
    enter = Math.max(enter, Math.min(t1, t2));
    exit = Math.min(exit, Math.max(t1, t2));
    if (enter > exit) return;
  }
  return [enter, exit];
}

export function clipInkToPage(points: readonly InkPoint[], page: InkBounds): InkPoint[] {
  const result: InkPoint[] = [];
  let continued = false;
  for (let i = 0; i < points.length; i++) {
    const point = points[i];
    if (i === 0 || point.move) {
      continued = Boolean(clipSegment(point, point, page));
      if (continued) result.push({ ...point, move: result.length > 0 });
      continue;
    }
    const before = points[i - 1];
    const range = clipSegment(before, point, page);
    if (!range) { continued = false; continue; }
    if (!continued || range[0] > 0) {
      result.push({ ...interpolateInk(before, point, range[0]), move: result.length > 0 });
    }
    if (range[1] > range[0]) result.push(interpolateInk(before, point, range[1]));
    continued = range[1] === 1;
  }
  return result;
}
