import type {
  ArrowElement,
  ArrowHeadPosition,
  CanvasElement,
  ConnectorBinding,
  ConnectorLineStyle,
  ConnectorRouting,
} from '../types';
import {
  type CanvasBox,
  measureElementBounds,
  readMountedElementHeight,
} from './canvasGrouping';

export const ARROW_HEAD_LEN = 11.5;
export const ARROW_HEAD_WIDTH = 4.2;
const ORTHOGONAL_CORNER_RADIUS = 8;
const ORTHOGONAL_STUB = 24;

export type ConnectorPortSide = 'top' | 'right' | 'bottom' | 'left';

export interface ConnectorPort {
  side: ConnectorPortSide;
  anchorX: number;
  anchorY: number;
  x: number;
  y: number;
}

export interface ConnectorTargetMatch {
  binding: ConnectorBinding;
  point: { x: number; y: number };
  elementBox: CanvasBox;
  ports: ConnectorPort[];
  activePort: ConnectorPort | null;
}

export type PathSegment =
  | { kind: 'move'; x: number; y: number }
  | { kind: 'line'; x: number; y: number }
  | { kind: 'quad'; cpx: number; cpy: number; x: number; y: number };

export interface ComputedArrowHead {
  tipX: number;
  tipY: number;
  leftX: number;
  leftY: number;
  rightX: number;
  rightY: number;
}

export interface ComputedConnectorGeometry {
  routing: ConnectorRouting;
  lineStyle: ConnectorLineStyle;
  strokeWidth: number;
  arrowHeadPosition: ArrowHeadPosition;
  startX: number;
  startY: number;
  endX: number;
  endY: number;
  svgHitPath: string;
  svgStrokePath: string;
  strokeSegments: PathSegment[];
  dashArray?: string;
  dashPattern?: number[];
  startHead: ComputedArrowHead;
  endHead: ComputedArrowHead;
  /** Handle position for adjusting curve arch (`curved`) or middle orthogonal leg (`orthogonal`). */
  handlePos: { x: number; y: number };
  /** Axis constrained when dragging orthogonal middle segment handle (`null` for curved / non-applicable). */
  handleAxis: 'x' | 'y' | 'normal' | null;
  /** Chord normal vector used for curved offset dragging. */
  normal: { nx: number; ny: number };
  /** Center position where optional connector label pill sits. */
  labelPos: { x: number; y: number };
  /** Effective curvature/control offset value. */
  controlOffset: number;
  /** Bounds in canvas space including curves, elbows, heads, and label area. */
  bounds: CanvasBox;
}

export function isConnectableElement(el: CanvasElement): boolean {
  return el.type !== 'arrow';
}

export function clampAnchor(value: number): number {
  if (!Number.isFinite(value)) return 0.5;
  return Math.max(0, Math.min(1, value));
}

export function inferSideFromAnchor(anchorX: number, anchorY: number): ConnectorPortSide {
  const ax = clampAnchor(anchorX);
  const ay = clampAnchor(anchorY);
  const dTop = ay;
  const dBottom = 1 - ay;
  const dLeft = ax;
  const dRight = 1 - ax;
  const min = Math.min(dTop, dBottom, dLeft, dRight);
  if (min === dTop) return 'top';
  if (min === dBottom) return 'bottom';
  if (min === dLeft) return 'left';
  return 'right';
}

export function getElementPorts(
  el: CanvasElement,
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): ConnectorPort[] {
  const b = measureElementBounds(el, readDomHeight);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  return [
    { side: 'top', anchorX: 0.5, anchorY: 0, x: b.minX + w * 0.5, y: b.minY },
    { side: 'right', anchorX: 1, anchorY: 0.5, x: b.maxX, y: b.minY + h * 0.5 },
    { side: 'bottom', anchorX: 0.5, anchorY: 1, x: b.minX + w * 0.5, y: b.maxY },
    { side: 'left', anchorX: 0, anchorY: 0.5, x: b.minX, y: b.minY + h * 0.5 },
  ];
}

export function resolveBindingPoint(
  binding: ConnectorBinding,
  target: CanvasElement,
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): { x: number; y: number; side: ConnectorPortSide } {
  const b = measureElementBounds(target, readDomHeight);
  const w = b.maxX - b.minX;
  const h = b.maxY - b.minY;
  const ax = clampAnchor(binding.anchorX);
  const ay = clampAnchor(binding.anchorY);
  return {
    x: b.minX + w * ax,
    y: b.minY + h * ay,
    side: inferSideFromAnchor(ax, ay),
  };
}

/**
 * Finds the best attachable target element and anchor point near `point`.
 * Prefers cardinal perimeter ports within `portSnapDist`, then nearest perimeter edge.
 */
export function findConnectorSnapTarget(
  point: { x: number; y: number },
  elements: CanvasElement[],
  options: {
    zoom: number;
    disableSnap?: boolean;
    excludeElementId?: string;
    readDomHeight?: (id: string) => number | null;
  }
): ConnectorTargetMatch | null {
  if (options.disableSnap) return null;

  const zoom = Math.max(0.25, options.zoom || 1);
  const portSnapDist = Math.max(10, Math.min(30, 18 / zoom));
  const hoverMargin = Math.max(8, Math.min(26, 14 / zoom));
  const readDomHeight = options.readDomHeight ?? readMountedElementHeight;

  const candidates: Array<{
    el: CanvasElement;
    box: CanvasBox;
    ports: ConnectorPort[];
    activePort: ConnectorPort | null;
    snapPoint: { x: number; y: number };
    binding: ConnectorBinding;
    distToPort: number;
    area: number;
  }> = [];

  for (const el of elements) {
    if (!isConnectableElement(el) || el.id === options.excludeElementId) continue;

    const bounds = measureElementBounds(el, readDomHeight);
    const boundsW = bounds.maxX - bounds.minX;
    const boundsH = bounds.maxY - bounds.minY;
    if (boundsW <= 0 || boundsH <= 0) continue;

    if (
      point.x < bounds.minX - hoverMargin ||
      point.x > bounds.maxX + hoverMargin ||
      point.y < bounds.minY - hoverMargin ||
      point.y > bounds.maxY + hoverMargin
    ) {
      continue;
    }

    const box: CanvasBox = {
      x: bounds.minX,
      y: bounds.minY,
      width: boundsW,
      height: boundsH,
    };
    const ports = getElementPorts(el, readDomHeight);

    let bestPort: ConnectorPort | null = null;
    let bestPortDist = Infinity;
    for (const port of ports) {
      const d = Math.hypot(point.x - port.x, point.y - port.y);
      if (d <= portSnapDist && d < bestPortDist) {
        bestPortDist = d;
        bestPort = port;
      }
    }

    let snapPoint: { x: number; y: number };
    let anchorX: number;
    let anchorY: number;

    if (bestPort) {
      snapPoint = { x: bestPort.x, y: bestPort.y };
      anchorX = bestPort.anchorX;
      anchorY = bestPort.anchorY;
    } else {
      // Snap to nearest point on the element perimeter so connectors attach cleanly to edges.
      const clampedX = Math.max(bounds.minX, Math.min(bounds.maxX, point.x));
      const clampedY = Math.max(bounds.minY, Math.min(bounds.maxY, point.y));
      const dLeft = Math.abs(clampedX - bounds.minX);
      const dRight = Math.abs(bounds.maxX - clampedX);
      const dTop = Math.abs(clampedY - bounds.minY);
      const dBottom = Math.abs(bounds.maxY - clampedY);
      const minEdge = Math.min(dLeft, dRight, dTop, dBottom);

      if (minEdge === dTop) {
        snapPoint = { x: clampedX, y: bounds.minY };
      } else if (minEdge === dBottom) {
        snapPoint = { x: clampedX, y: bounds.maxY };
      } else if (minEdge === dLeft) {
        snapPoint = { x: bounds.minX, y: clampedY };
      } else {
        snapPoint = { x: bounds.maxX, y: clampedY };
      }

      anchorX = clampAnchor((snapPoint.x - bounds.minX) / Math.max(1, boundsW));
      anchorY = clampAnchor((snapPoint.y - bounds.minY) / Math.max(1, boundsH));
    }

    candidates.push({
      el,
      box,
      ports,
      activePort: bestPort,
      snapPoint,
      binding: { elementId: el.id, anchorX, anchorY },
      distToPort: bestPort ? bestPortDist : Infinity,
      area: boundsW * boundsH,
    });
  }

  if (candidates.length === 0) return null;

  // Prefer higher zIndex topmost object; break ties by snapped port proximity or smaller nested box.
  candidates.sort((a, b) => {
    if ((a.activePort !== null) !== (b.activePort !== null)) {
      return a.activePort !== null ? -1 : 1;
    }
    if (a.el.zIndex !== b.el.zIndex) return b.el.zIndex - a.el.zIndex;
    return a.area - b.area;
  });

  const winner = candidates[0];
  return {
    binding: winner.binding,
    point: winner.snapPoint,
    elementBox: winner.box,
    ports: winner.ports,
    activePort: winner.activePort,
  };
}

function buildArrowHead(tipX: number, tipY: number, ux: number, uy: number): ComputedArrowHead {
  const vx = -uy;
  const vy = ux;
  const baseX = tipX - ux * ARROW_HEAD_LEN;
  const baseY = tipY - uy * ARROW_HEAD_LEN;
  return {
    tipX,
    tipY,
    leftX: baseX + vx * ARROW_HEAD_WIDTH,
    leftY: baseY + vy * ARROW_HEAD_WIDTH,
    rightX: baseX - vx * ARROW_HEAD_WIDTH,
    rightY: baseY - vy * ARROW_HEAD_WIDTH,
  };
}

function defaultExitSide(dx: number, dy: number, isStart: boolean): ConnectorPortSide {
  const vx = isStart ? dx : -dx;
  const vy = isStart ? dy : -dy;
  if (Math.abs(vx) >= Math.abs(vy)) {
    return vx >= 0 ? 'right' : 'left';
  }
  return vy >= 0 ? 'bottom' : 'top';
}

function isHorizontalSide(side: ConnectorPortSide): boolean {
  return side === 'left' || side === 'right';
}

function simplifyOrthogonalPoints(pts: Array<{ x: number; y: number }>): Array<{ x: number; y: number }> {
  const deduped: Array<{ x: number; y: number }> = [];
  for (const pt of pts) {
    const last = deduped[deduped.length - 1];
    if (!last || Math.hypot(pt.x - last.x, pt.y - last.y) > 0.5) {
      deduped.push({ x: pt.x, y: pt.y });
    }
  }
  const clean: Array<{ x: number; y: number }> = [];
  for (const pt of deduped) {
    if (clean.length < 2) {
      clean.push(pt);
      continue;
    }
    const a = clean[clean.length - 2];
    const b = clean[clean.length - 1];
    const collinearX = Math.abs(a.x - b.x) < 0.5 && Math.abs(b.x - pt.x) < 0.5;
    const collinearY = Math.abs(a.y - b.y) < 0.5 && Math.abs(b.y - pt.y) < 0.5;
    if (collinearX || collinearY) {
      clean[clean.length - 1] = pt;
    } else {
      clean.push(pt);
    }
  }
  return clean;
}

function buildOrthogonalWaypoints(
  sx: number,
  sy: number,
  ex: number,
  ey: number,
  startSide: ConnectorPortSide,
  endSide: ConnectorPortSide,
  offset: number
): { points: Array<{ x: number; y: number }>; handleAxis: 'x' | 'y' | null } {
  const dx = ex - sx;
  const dy = ey - sy;
  const dist = Math.hypot(dx, dy);
  const stub = Math.min(ORTHOGONAL_STUB, Math.max(12, dist * 0.3));

  const sHoriz = isHorizontalSide(startSide);
  const eHoriz = isHorizontalSide(endSide);

  if (sHoriz && eHoriz) {
    const sDir = startSide === 'right' ? 1 : -1;
    const eDir = endSide === 'right' ? 1 : -1;

    if (sDir !== eDir && dx * sDir >= 8) {
      const midX = (sx + ex) / 2 + offset;
      return {
        points: simplifyOrthogonalPoints([
          { x: sx, y: sy },
          { x: midX, y: sy },
          { x: midX, y: ey },
          { x: ex, y: ey },
        ]),
        handleAxis: 'x',
      };
    }

    if (sDir === eDir) {
      const channelX =
        sDir > 0
          ? Math.max(sx, ex) + stub + offset
          : Math.min(sx, ex) - stub + offset;
      return {
        points: simplifyOrthogonalPoints([
          { x: sx, y: sy },
          { x: channelX, y: sy },
          { x: channelX, y: ey },
          { x: ex, y: ey },
        ]),
        handleAxis: 'x',
      };
    }

    // Opposite exits facing away from each other: wrap smoothly via midY
    const sOutX = sx + sDir * stub;
    const eOutX = ex + eDir * stub;
    const midY = (sy + ey) / 2 + offset;
    return {
      points: simplifyOrthogonalPoints([
        { x: sx, y: sy },
        { x: sOutX, y: sy },
        { x: sOutX, y: midY },
        { x: eOutX, y: midY },
        { x: eOutX, y: ey },
        { x: ex, y: ey },
      ]),
      handleAxis: 'y',
    };
  }

  if (!sHoriz && !eHoriz) {
    const sDir = startSide === 'bottom' ? 1 : -1;
    const eDir = endSide === 'bottom' ? 1 : -1;

    if (sDir !== eDir && dy * sDir >= 8) {
      const midY = (sy + ey) / 2 + offset;
      return {
        points: simplifyOrthogonalPoints([
          { x: sx, y: sy },
          { x: sx, y: midY },
          { x: ex, y: midY },
          { x: ex, y: ey },
        ]),
        handleAxis: 'y',
      };
    }

    if (sDir === eDir) {
      const channelY =
        sDir > 0
          ? Math.max(sy, ey) + stub + offset
          : Math.min(sy, ey) - stub + offset;
      return {
        points: simplifyOrthogonalPoints([
          { x: sx, y: sy },
          { x: sx, y: channelY },
          { x: ex, y: channelY },
          { x: ex, y: ey },
        ]),
        handleAxis: 'y',
      };
    }

    const sOutY = sy + sDir * stub;
    const eOutY = ey + eDir * stub;
    const midX = (sx + ex) / 2 + offset;
    return {
      points: simplifyOrthogonalPoints([
        { x: sx, y: sy },
        { x: sx, y: sOutY },
        { x: midX, y: sOutY },
        { x: midX, y: eOutY },
        { x: ex, y: eOutY },
        { x: ex, y: ey },
      ]),
      handleAxis: 'x',
    };
  }

  // Orthogonal L-route (Horizontal -> Vertical or Vertical -> Horizontal)
  if (sHoriz && !eHoriz) {
    const sDir = startSide === 'right' ? 1 : -1;
    const eDir = endSide === 'bottom' ? 1 : -1;
    if ((ex - sx) * sDir >= 0 && (sy - ey) * eDir >= 0 && Math.abs(offset) < 1) {
      return {
        points: simplifyOrthogonalPoints([
          { x: sx, y: sy },
          { x: ex, y: sy },
          { x: ex, y: ey },
        ]),
        handleAxis: 'x',
      };
    }
    const midX = (ex - sx) * sDir >= stub ? ex + offset : sx + sDir * stub + offset;
    const approachY = (sy - ey) * eDir >= 0 ? sy : ey + eDir * stub;
    return {
      points: simplifyOrthogonalPoints([
        { x: sx, y: sy },
        { x: midX, y: sy },
        { x: midX, y: approachY },
        { x: ex, y: approachY },
        { x: ex, y: ey },
      ]),
      handleAxis: 'x',
    };
  }

  // Vertical -> Horizontal
  const sDir = startSide === 'bottom' ? 1 : -1;
  const eDir = endSide === 'right' ? 1 : -1;
  if ((ey - sy) * sDir >= 0 && (sx - ex) * eDir >= 0 && Math.abs(offset) < 1) {
    return {
      points: simplifyOrthogonalPoints([
        { x: sx, y: sy },
        { x: sx, y: ey },
        { x: ex, y: ey },
      ]),
      handleAxis: 'y',
    };
  }
  const midY = (ey - sy) * sDir >= stub ? ey + offset : sy + sDir * stub + offset;
  const approachX = (sx - ex) * eDir >= 0 ? sx : ex + eDir * stub;
  return {
    points: simplifyOrthogonalPoints([
      { x: sx, y: sy },
      { x: sx, y: midY },
      { x: approachX, y: midY },
      { x: approachX, y: ey },
      { x: ex, y: ey },
    ]),
    handleAxis: 'y',
  };
}

function polylineMidpoint(pts: Array<{ x: number; y: number }>): { x: number; y: number } {
  if (pts.length === 0) return { x: 0, y: 0 };
  if (pts.length === 1) return pts[0];
  let total = 0;
  const lengths: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const len = Math.hypot(pts[i + 1].x - pts[i].x, pts[i + 1].y - pts[i].y);
    lengths.push(len);
    total += len;
  }
  if (total <= 0) return pts[0];
  let target = total / 2;
  for (let i = 0; i < lengths.length; i++) {
    const len = lengths[i];
    if (target <= len || i === lengths.length - 1) {
      const t = len > 0 ? target / len : 0;
      return {
        x: pts[i].x + (pts[i + 1].x - pts[i].x) * t,
        y: pts[i].y + (pts[i + 1].y - pts[i].y) * t,
      };
    }
    target -= len;
  }
  return pts[pts.length - 1];
}

function roundedOrthogonalSegments(pts: Array<{ x: number; y: number }>): PathSegment[] {
  if (pts.length < 2) return [];
  const segs: PathSegment[] = [{ kind: 'move', x: pts[0].x, y: pts[0].y }];
  for (let i = 1; i < pts.length - 1; i++) {
    const prev = pts[i - 1];
    const curr = pts[i];
    const next = pts[i + 1];
    const v1x = curr.x - prev.x;
    const v1y = curr.y - prev.y;
    const v2x = next.x - curr.x;
    const v2y = next.y - curr.y;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    const radius = Math.min(ORTHOGONAL_CORNER_RADIUS, len1 * 0.45, len2 * 0.45);
    if (radius < 0.8) {
      segs.push({ kind: 'line', x: curr.x, y: curr.y });
      continue;
    }
    const pInX = curr.x - (v1x / len1) * radius;
    const pInY = curr.y - (v1y / len1) * radius;
    const pOutX = curr.x + (v2x / len2) * radius;
    const pOutY = curr.y + (v2y / len2) * radius;
    segs.push({ kind: 'line', x: pInX, y: pInY });
    segs.push({ kind: 'quad', cpx: curr.x, cpy: curr.y, x: pOutX, y: pOutY });
  }
  const last = pts[pts.length - 1];
  segs.push({ kind: 'line', x: last.x, y: last.y });
  return segs;
}

function segmentsToSvgPath(segments: PathSegment[]): string {
  return segments
    .map((seg) => {
      if (seg.kind === 'move') return `M ${seg.x} ${seg.y}`;
      if (seg.kind === 'line') return `L ${seg.x} ${seg.y}`;
      return `Q ${seg.cpx} ${seg.cpy} ${seg.x} ${seg.y}`;
    })
    .join(' ');
}

export function getStrokeDashStyle(
  lineStyle: ConnectorLineStyle,
  strokeWidth: number
): { dashArray?: string; dashPattern?: number[] } {
  if (lineStyle === 'dashed') {
    const pattern = [strokeWidth * 4, strokeWidth * 3];
    return { dashArray: `${pattern[0]} ${pattern[1]}`, dashPattern: pattern };
  }
  if (lineStyle === 'dotted') {
    const pattern = [0.1, strokeWidth * 2.7];
    return { dashArray: `${pattern[0]} ${pattern[1]}`, dashPattern: pattern };
  }
  return {};
}

/**
 * Shared single source of truth for connector rendering, bounds, PDF export, and draft preview.
 */
export function computeConnectorGeometry(
  el: Pick<
    ArrowElement,
    | 'startX'
    | 'startY'
    | 'endX'
    | 'endY'
    | 'controlOffset'
    | 'routing'
    | 'lineStyle'
    | 'strokeWidth'
    | 'arrowHeadPosition'
    | 'startBinding'
    | 'endBinding'
    | 'label'
  >,
  overrides?: {
    startX?: number;
    startY?: number;
    endX?: number;
    endY?: number;
    startSide?: ConnectorPortSide;
    endSide?: ConnectorPortSide;
  }
): ComputedConnectorGeometry {
  const startX = overrides?.startX ?? el.startX;
  const startY = overrides?.startY ?? el.startY;
  const endX = overrides?.endX ?? el.endX;
  const endY = overrides?.endY ?? el.endY;

  const routing: ConnectorRouting = el.routing ?? 'curved';
  const lineStyle: ConnectorLineStyle = el.lineStyle ?? 'solid';
  const strokeWidth = el.strokeWidth || 1.8;
  const arrowHeadPosition: ArrowHeadPosition = el.arrowHeadPosition ?? 'start';

  const hasStartHead = arrowHeadPosition === 'start' || arrowHeadPosition === 'both';
  const hasEndHead = arrowHeadPosition === 'end' || arrowHeadPosition === 'both';

  const dx = endX - startX;
  const dy = endY - startY;
  const dist = Math.hypot(dx, dy);
  const safeDist = Math.max(dist, 1);
  const nx = -dy / safeDist;
  const ny = dx / safeDist;

  const { dashArray, dashPattern } = getStrokeDashStyle(lineStyle, strokeWidth);

  if (routing === 'straight') {
    const uxEnd = dx / safeDist;
    const uyEnd = dy / safeDist;
    const uxStart = -uxEnd;
    const uyStart = -uyEnd;
    const startHead = buildArrowHead(startX, startY, uxStart, uyStart);
    const endHead = buildArrowHead(endX, endY, uxEnd, uyEnd);

    const trim = ARROW_HEAD_LEN - 2.0;
    const pStartX = hasStartHead ? startX - uxStart * trim : startX;
    const pStartY = hasStartHead ? startY - uyStart * trim : startY;
    const pEndX = hasEndHead ? endX - uxEnd * trim : endX;
    const pEndY = hasEndHead ? endY - uyEnd * trim : endY;

    const hitSegments: PathSegment[] = [
      { kind: 'move', x: startX, y: startY },
      { kind: 'line', x: endX, y: endY },
    ];
    const strokeSegments: PathSegment[] = [
      { kind: 'move', x: pStartX, y: pStartY },
      { kind: 'line', x: pEndX, y: pEndY },
    ];
    const mid = { x: (startX + endX) / 2, y: (startY + endY) / 2 };

    const pad = Math.max(8, strokeWidth * 2);
    const labelPad = el.label ? 16 : 0;
    const minX = Math.min(startX, endX, startHead.leftX, startHead.rightX, endHead.leftX, endHead.rightX) - pad;
    const minY = Math.min(startY, endY, startHead.leftY, startHead.rightY, endHead.leftY, endHead.rightY) - pad - labelPad;
    const maxX = Math.max(startX, endX, startHead.leftX, startHead.rightX, endHead.leftX, endHead.rightX) + pad;
    const maxY = Math.max(startY, endY, startHead.leftY, startHead.rightY, endHead.leftY, endHead.rightY) + pad + labelPad;

    return {
      routing,
      lineStyle,
      strokeWidth,
      arrowHeadPosition,
      startX,
      startY,
      endX,
      endY,
      svgHitPath: segmentsToSvgPath(hitSegments),
      svgStrokePath: segmentsToSvgPath(strokeSegments),
      strokeSegments,
      dashArray,
      dashPattern,
      startHead,
      endHead,
      handlePos: mid,
      handleAxis: null,
      normal: { nx, ny },
      labelPos: mid,
      controlOffset: el.controlOffset ?? 0,
      bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
    };
  }

  if (routing === 'orthogonal') {
    const startSide =
      overrides?.startSide ??
      (el.startBinding ? inferSideFromAnchor(el.startBinding.anchorX, el.startBinding.anchorY) : defaultExitSide(dx, dy, true));
    const endSide =
      overrides?.endSide ??
      (el.endBinding ? inferSideFromAnchor(el.endBinding.anchorX, el.endBinding.anchorY) : defaultExitSide(dx, dy, false));
    const offset = el.controlOffset ?? 0;

    const { points: rawPoints, handleAxis } = buildOrthogonalWaypoints(
      startX,
      startY,
      endX,
      endY,
      startSide,
      endSide,
      offset
    );

    const pts = rawPoints.length >= 2 ? rawPoints : [{ x: startX, y: startY }, { x: endX, y: endY }];
    const p0 = pts[0];
    const p1 = pts[1];
    const pPrev = pts[pts.length - 2];
    const pLast = pts[pts.length - 1];

    const startSegLen = Math.max(1, Math.hypot(p0.x - p1.x, p0.y - p1.y));
    const uxStart = (p0.x - p1.x) / startSegLen;
    const uyStart = (p0.y - p1.y) / startSegLen;
    const endSegLen = Math.max(1, Math.hypot(pLast.x - pPrev.x, pLast.y - pPrev.y));
    const uxEnd = (pLast.x - pPrev.x) / endSegLen;
    const uyEnd = (pLast.y - pPrev.y) / endSegLen;

    const startHead = buildArrowHead(startX, startY, uxStart, uyStart);
    const endHead = buildArrowHead(endX, endY, uxEnd, uyEnd);

    const strokePts = pts.map((p) => ({ ...p }));
    const trimStart = Math.min(ARROW_HEAD_LEN - 2.0, startSegLen * 0.6);
    if (hasStartHead) {
      strokePts[0] = {
        x: p0.x - uxStart * trimStart,
        y: p0.y - uyStart * trimStart,
      };
    }
    const trimEnd = Math.min(ARROW_HEAD_LEN - 2.0, endSegLen * 0.6);
    if (hasEndHead) {
      strokePts[strokePts.length - 1] = {
        x: pLast.x - uxEnd * trimEnd,
        y: pLast.y - uyEnd * trimEnd,
      };
    }

    const hitSegments = roundedOrthogonalSegments(pts);
    const strokeSegments = roundedOrthogonalSegments(strokePts);
    const mid = polylineMidpoint(pts);

    // Handle sits on the middle segment when >= 4 points, otherwise at path midpoint.
    const handlePos =
      pts.length >= 4
        ? {
            x: (pts[1].x + pts[2].x) / 2,
            y: (pts[1].y + pts[2].y) / 2,
          }
        : mid;

    const xs = [
      ...pts.map((p) => p.x),
      startHead.leftX,
      startHead.rightX,
      endHead.leftX,
      endHead.rightX,
    ];
    const ys = [
      ...pts.map((p) => p.y),
      startHead.leftY,
      startHead.rightY,
      endHead.leftY,
      endHead.rightY,
    ];
    const pad = Math.max(8, strokeWidth * 2);
    const labelPad = el.label ? 16 : 0;
    const minX = Math.min(...xs) - pad;
    const minY = Math.min(...ys) - pad - labelPad;
    const maxX = Math.max(...xs) + pad;
    const maxY = Math.max(...ys) + pad + labelPad;

    return {
      routing,
      lineStyle,
      strokeWidth,
      arrowHeadPosition,
      startX,
      startY,
      endX,
      endY,
      svgHitPath: segmentsToSvgPath(hitSegments),
      svgStrokePath: segmentsToSvgPath(strokeSegments),
      strokeSegments,
      dashArray,
      dashPattern,
      startHead,
      endHead,
      handlePos,
      handleAxis: pts.length >= 4 ? handleAxis : null,
      normal: { nx, ny },
      labelPos: mid,
      controlOffset: offset,
      bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
    };
  }

  // Curved (Quadratic Bézier)
  const h =
    el.controlOffset !== undefined
      ? el.controlOffset
      : Math.max(28, Math.min(260, safeDist * 0.28));
  const mx = (startX + endX) / 2;
  const my = (startY + endY) / 2;
  const cx = mx + nx * h;
  const cy = my + ny * h;

  const vStartX = startX - cx;
  const vStartY = startY - cy;
  const lenStart = Math.hypot(vStartX, vStartY) || 1;
  const uxStart = vStartX / lenStart;
  const uyStart = vStartY / lenStart;

  const vEndX = endX - cx;
  const vEndY = endY - cy;
  const lenEnd = Math.hypot(vEndX, vEndY) || 1;
  const uxEnd = vEndX / lenEnd;
  const uyEnd = vEndY / lenEnd;

  const startHead = buildArrowHead(startX, startY, uxStart, uyStart);
  const endHead = buildArrowHead(endX, endY, uxEnd, uyEnd);

  const trim = ARROW_HEAD_LEN - 2.0;
  const pathStartX = hasStartHead ? startX - uxStart * trim : startX;
  const pathStartY = hasStartHead ? startY - uyStart * trim : startY;
  const pathEndX = hasEndHead ? endX - uxEnd * trim : endX;
  const pathEndY = hasEndHead ? endY - uyEnd * trim : endY;

  const hitSegments: PathSegment[] = [
    { kind: 'move', x: startX, y: startY },
    { kind: 'quad', cpx: cx, cpy: cy, x: endX, y: endY },
  ];
  const strokeSegments: PathSegment[] = [
    { kind: 'move', x: pathStartX, y: pathStartY },
    { kind: 'quad', cpx: cx, cpy: cy, x: pathEndX, y: pathEndY },
  ];

  // Exact midpoint on quadratic Bézier at t=0.5: (start + 2*control + end) / 4
  const curveMid = {
    x: (startX + 2 * cx + endX) / 4,
    y: (startY + 2 * cy + endY) / 4,
  };

  const xs = [startX, endX, cx, startHead.leftX, startHead.rightX, endHead.leftX, endHead.rightX];
  const ys = [startY, endY, cy, startHead.leftY, startHead.rightY, endHead.leftY, endHead.rightY];
  const pad = Math.max(6, strokeWidth * 2);
  const labelPad = el.label ? 16 : 0;
  const minX = Math.min(...xs) - pad;
  const minY = Math.min(...ys) - pad - labelPad;
  const maxX = Math.max(...xs) + pad;
  const maxY = Math.max(...ys) + pad + labelPad;

  return {
    routing,
    lineStyle,
    strokeWidth,
    arrowHeadPosition,
    startX,
    startY,
    endX,
    endY,
    svgHitPath: segmentsToSvgPath(hitSegments),
    svgStrokePath: segmentsToSvgPath(strokeSegments),
    strokeSegments,
    dashArray,
    dashPattern,
    startHead,
    endHead,
    handlePos: { x: cx, y: cy },
    handleAxis: 'normal',
    normal: { nx, ny },
    labelPos: curveMid,
    controlOffset: h,
    bounds: { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
  };
}

/**
 * Recomputes connected arrow endpoints from their bound objects and strips dangling bindings.
 * Returns the original array reference if nothing changed.
 */
export function reconcileSectionConnectors(
  elements: CanvasElement[],
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): CanvasElement[] {
  let hasArrowWithBinding = false;
  for (const el of elements) {
    if (el.type === 'arrow' && (el.startBinding || el.endBinding)) {
      hasArrowWithBinding = true;
      break;
    }
  }
  if (!hasArrowWithBinding) return elements;

  const byId = new Map<string, CanvasElement>();
  for (const el of elements) {
    byId.set(el.id, el);
  }

  let changed = false;
  const nextElements = elements.map((el) => {
    if (el.type !== 'arrow' || (!el.startBinding && !el.endBinding)) return el;

    let nextStartBinding = el.startBinding ?? null;
    let nextEndBinding = el.endBinding ?? null;
    let nextStartX = el.startX;
    let nextStartY = el.startY;
    let nextEndX = el.endX;
    let nextEndY = el.endY;
    let arrowChanged = false;

    if (nextStartBinding) {
      const target = byId.get(nextStartBinding.elementId);
      if (!target || !isConnectableElement(target)) {
        nextStartBinding = null;
        arrowChanged = true;
      } else {
        const resolved = resolveBindingPoint(nextStartBinding, target, readDomHeight);
        if (Math.abs(resolved.x - nextStartX) > 0.01 || Math.abs(resolved.y - nextStartY) > 0.01) {
          nextStartX = resolved.x;
          nextStartY = resolved.y;
          arrowChanged = true;
        }
      }
    }

    if (nextEndBinding) {
      const target = byId.get(nextEndBinding.elementId);
      if (!target || !isConnectableElement(target)) {
        nextEndBinding = null;
        arrowChanged = true;
      } else {
        const resolved = resolveBindingPoint(nextEndBinding, target, readDomHeight);
        if (Math.abs(resolved.x - nextEndX) > 0.01 || Math.abs(resolved.y - nextEndY) > 0.01) {
          nextEndX = resolved.x;
          nextEndY = resolved.y;
          arrowChanged = true;
        }
      }
    }

    if (!arrowChanged) return el;
    changed = true;
    return {
      ...el,
      startX: nextStartX,
      startY: nextStartY,
      endX: nextEndX,
      endY: nextEndY,
      x: Math.min(nextStartX, nextEndX),
      y: Math.min(nextStartY, nextEndY),
      startBinding: nextStartBinding,
      endBinding: nextEndBinding,
    };
  });

  return changed ? nextElements : elements;
}

/**
 * Returns true if dragging `draggedIds` can smoothly CSS-translate `arrow` rigidly,
 * without needing per-frame endpoint stretching.
 */
export function shouldArrowRigidTranslate(
  arrow: ArrowElement,
  draggedIds: ReadonlySet<string>
): boolean {
  if (!draggedIds.has(arrow.id)) return false;
  const startTarget = arrow.startBinding?.elementId;
  const endTarget = arrow.endBinding?.elementId;
  const startDragged = startTarget ? draggedIds.has(startTarget) : false;
  const endDragged = endTarget ? draggedIds.has(endTarget) : false;
  // Rigid translate when both targets move with the arrow OR neither target is dragged (detach drag).
  if (!startTarget && !endTarget) return true;
  if ((!startTarget || startDragged) && (!endTarget || endDragged)) return true;
  if (!startDragged && !endDragged) return true;
  return false;
}
