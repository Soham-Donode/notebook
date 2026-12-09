import type { CanvasElement } from '../types';
import { GRID_BASE_SPACING } from './canvasMath';
import {
  type CanvasBox,
  getSelectableGroupId,
  measureElementBounds,
  measureElementsBox,
  readMountedElementHeight,
} from './canvasGrouping';

export type ResizeHandle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw';
export type AlignmentKind = 'left' | 'centerX' | 'right' | 'top' | 'centerY' | 'bottom';
export type DistributeAxis = 'horizontal' | 'vertical';

export type AlignmentGuide =
  | {
      kind: 'line';
      axis: 'x' | 'y';
      /** Coordinate along `axis` where the guide sits. */
      pos: number;
      /** Extent along the perpendicular axis. */
      start: number;
      end: number;
      /** Key perpendicular coordinates (edges/centers/corners) for subtle tick markers. */
      points: number[];
    }
  | {
      kind: 'spacing';
      axis: 'x' | 'y';
      /** Gap start & end along `axis`. */
      start: number;
      end: number;
      /** Midpoint along the perpendicular axis where the spacing bar is drawn. */
      crossPos: number;
      gap: number;
    };

export interface SnapOptions {
  zoom: number;
  disableSnap?: boolean;
  snapToGrid?: boolean;
  gridSpacing?: number;
}

export interface SnapResult {
  dx: number;
  dy: number;
  guides: AlignmentGuide[];
}

export interface ResizeSnapResult {
  box: CanvasBox;
  guides: AlignmentGuide[];
}

export interface PointSnapResult {
  x: number;
  y: number;
  guides: AlignmentGuide[];
}

const SNAP_THRESHOLD_SCREEN_PX = 6;
const MATCH_EPSILON = 0.5;

export function getSnapThreshold(zoom: number): number {
  return Math.max(2, Math.min(24, SNAP_THRESHOLD_SCREEN_PX / Math.max(0.25, zoom)));
}

export function elementBoundsToBox(
  el: CanvasElement,
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): CanvasBox {
  const b = measureElementBounds(el, readDomHeight);
  return {
    x: b.minX,
    y: b.minY,
    width: Math.max(1, b.maxX - b.minX),
    height: Math.max(1, b.maxY - b.minY),
  };
}

/** Collects canvas-space boxes for all non-excluded elements in the section. */
export function collectNeighborBoxes(
  elements: CanvasElement[],
  excludedIds: ReadonlySet<string>,
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): CanvasBox[] {
  const boxes: CanvasBox[] = [];
  for (const el of elements) {
    if (excludedIds.has(el.id)) continue;
    boxes.push(elementBoundsToBox(el, readDomHeight));
  }
  return boxes;
}

interface AxisSnapCandidate {
  delta: number;
  pos: number;
  guides: AlignmentGuide[];
}

function findObjectAxisSnap(
  anchors: number[],
  boxMinCross: number,
  boxMaxCross: number,
  neighbors: CanvasBox[],
  axis: 'x' | 'y',
  threshold: number
): AxisSnapCandidate | null {
  let bestAbs = threshold + 1e-6;
  let bestDelta = 0;
  let bestTargetPos: number | null = null;

  for (const n of neighbors) {
    const nTargets =
      axis === 'x'
        ? [n.x, n.x + n.width / 2, n.x + n.width]
        : [n.y, n.y + n.height / 2, n.y + n.height];

    for (const anchor of anchors) {
      for (const target of nTargets) {
        const delta = target - anchor;
        const abs = Math.abs(delta);
        if (abs < bestAbs - 1e-4) {
          bestAbs = abs;
          bestDelta = delta;
          bestTargetPos = target;
        }
      }
    }
  }

  if (bestTargetPos === null || bestAbs > threshold) return null;

  // Gather every neighbor sharing this snapped coordinate so the guide spans all aligned items.
  let minCross = boxMinCross;
  let maxCross = boxMaxCross;
  const points = new Set<number>([boxMinCross, (boxMinCross + boxMaxCross) / 2, boxMaxCross]);

  for (const n of neighbors) {
    const nTargets =
      axis === 'x'
        ? [n.x, n.x + n.width / 2, n.x + n.width]
        : [n.y, n.y + n.height / 2, n.y + n.height];
    const matches = nTargets.some((t) => Math.abs(t - bestTargetPos!) <= MATCH_EPSILON);
    if (!matches) continue;

    const nCrossMin = axis === 'x' ? n.y : n.x;
    const nCrossMax = axis === 'x' ? n.y + n.height : n.x + n.width;
    minCross = Math.min(minCross, nCrossMin);
    maxCross = Math.max(maxCross, nCrossMax);
    points.add(nCrossMin);
    points.add(nCrossMax);
  }

  return {
    delta: bestDelta,
    pos: bestTargetPos,
    guides: [
      {
        kind: 'line',
        axis,
        pos: bestTargetPos,
        start: minCross,
        end: maxCross,
        points: [...points],
      },
    ],
  };
}

function findSpacingAxisSnap(
  rawBox: CanvasBox,
  neighbors: CanvasBox[],
  axis: 'x' | 'y',
  threshold: number
): AxisSnapCandidate | null {
  const boxStart = axis === 'x' ? rawBox.x : rawBox.y;
  const boxSize = axis === 'x' ? rawBox.width : rawBox.height;
  const boxEnd = boxStart + boxSize;
  const crossStart = axis === 'x' ? rawBox.y : rawBox.x;
  const crossEnd = crossStart + (axis === 'x' ? rawBox.height : rawBox.width);

  // Consider neighbors that overlap along the perpendicular axis.
  const overlapping = neighbors
    .map((n) => ({
      n,
      start: axis === 'x' ? n.x : n.y,
      end: axis === 'x' ? n.x + n.width : n.y + n.height,
      cStart: axis === 'x' ? n.y : n.x,
      cEnd: axis === 'x' ? n.y + n.height : n.x + n.width,
    }))
    .filter((item) => item.cStart < crossEnd && item.cEnd > crossStart)
    .sort((a, b) => a.start - b.start);

  if (overlapping.length < 2) return null;

  let bestAbs = threshold + 1e-6;
  let bestCandidate: AxisSnapCandidate | null = null;

  const overlapMid = (c1Start: number, c1End: number, c2Start: number, c2End: number) => {
    const lo = Math.max(c1Start, c2Start);
    const hi = Math.min(c1End, c2End);
    return lo < hi ? (lo + hi) / 2 : (c1Start + c1End + c2Start + c2End) / 4;
  };

  // 1. Centered between a left/top neighbor L and a right/bottom neighbor R.
  let nearestLeft: (typeof overlapping)[number] | null = null;
  let nearestRight: (typeof overlapping)[number] | null = null;
  for (const item of overlapping) {
    if (item.end <= boxStart + threshold) {
      if (!nearestLeft || item.end > nearestLeft.end) nearestLeft = item;
    } else if (item.start >= boxEnd - threshold) {
      if (!nearestRight || item.start < nearestRight.start) nearestRight = item;
    }
  }
  if (nearestLeft && nearestRight) {
    const gap = (nearestRight.start - nearestLeft.end - boxSize) / 2;
    if (gap > 2) {
      const targetStart = nearestLeft.end + gap;
      const delta = targetStart - boxStart;
      const abs = Math.abs(delta);
      if (abs <= bestAbs) {
        bestAbs = abs;
        const cPos1 = overlapMid(nearestLeft.cStart, nearestLeft.cEnd, crossStart, crossEnd);
        const cPos2 = overlapMid(crossStart, crossEnd, nearestRight.cStart, nearestRight.cEnd);
        const avgCross = (cPos1 + cPos2) / 2;
        bestCandidate = {
          delta,
          pos: targetStart,
          guides: [
            { kind: 'spacing', axis, start: nearestLeft.end, end: targetStart, crossPos: avgCross, gap },
            { kind: 'spacing', axis, start: targetStart + boxSize, end: nearestRight.start, crossPos: avgCross, gap },
          ],
        };
      }
    }
  }

  // 2. Extending an existing adjacent pair (A, B) to the right/bottom or left/top.
  for (let i = 0; i < overlapping.length - 1; i++) {
    const a = overlapping[i];
    const b = overlapping[i + 1];
    const gapAB = b.start - a.end;
    if (gapAB <= 2) continue;

    // Candidate placed after B: [B.end + gapAB]
    const afterB = b.end + gapAB;
    const deltaAfter = afterB - boxStart;
    if (Math.abs(deltaAfter) < bestAbs) {
      bestAbs = Math.abs(deltaAfter);
      const midAB = overlapMid(a.cStart, a.cEnd, b.cStart, b.cEnd);
      const midBBox = overlapMid(b.cStart, b.cEnd, crossStart, crossEnd);
      const avgCross = (midAB + midBBox) / 2;
      bestCandidate = {
        delta: deltaAfter,
        pos: afterB,
        guides: [
          { kind: 'spacing', axis, start: a.end, end: b.start, crossPos: avgCross, gap: gapAB },
          { kind: 'spacing', axis, start: b.end, end: afterB, crossPos: avgCross, gap: gapAB },
        ],
      };
    }

    // Candidate placed before A: [A.start - gapAB - boxSize]
    const beforeA = a.start - gapAB - boxSize;
    const deltaBefore = beforeA - boxStart;
    if (Math.abs(deltaBefore) < bestAbs) {
      bestAbs = Math.abs(deltaBefore);
      const midAB = overlapMid(a.cStart, a.cEnd, b.cStart, b.cEnd);
      const midBoxA = overlapMid(crossStart, crossEnd, a.cStart, a.cEnd);
      const avgCross = (midAB + midBoxA) / 2;
      bestCandidate = {
        delta: deltaBefore,
        pos: beforeA,
        guides: [
          { kind: 'spacing', axis, start: beforeA + boxSize, end: a.start, crossPos: avgCross, gap: gapAB },
          { kind: 'spacing', axis, start: a.end, end: b.start, crossPos: avgCross, gap: gapAB },
        ],
      };
    }
  }

  return bestCandidate;
}

/**
 * Computes drag snap offsets (`dx`, `dy`) and temporary alignment/spacing guides
 * for a moving `rawBox` against neighboring boxes and optional grid lines.
 */
export function computeDragSnap(
  rawBox: CanvasBox,
  neighbors: CanvasBox[],
  options: SnapOptions
): SnapResult {
  if (options.disableSnap) {
    return { dx: 0, dy: 0, guides: [] };
  }

  const threshold = getSnapThreshold(options.zoom);
  const gridSpacing = options.gridSpacing ?? GRID_BASE_SPACING;

  const xAnchors = [rawBox.x, rawBox.x + rawBox.width / 2, rawBox.x + rawBox.width];
  const yAnchors = [rawBox.y, rawBox.y + rawBox.height / 2, rawBox.y + rawBox.height];

  const objX = findObjectAxisSnap(xAnchors, rawBox.y, rawBox.y + rawBox.height, neighbors, 'x', threshold);
  const spaceX = findSpacingAxisSnap(rawBox, neighbors, 'x', threshold);

  let chosenX: AxisSnapCandidate | null = objX;
  if (spaceX && (!objX || Math.abs(spaceX.delta) < Math.abs(objX.delta) - 0.1)) {
    chosenX = spaceX;
  }

  let dx = chosenX ? chosenX.delta : 0;
  if (!chosenX && options.snapToGrid) {
    dx = Math.round(rawBox.x / gridSpacing) * gridSpacing - rawBox.x;
  }

  // Evaluate Y using the snapped X position so vertical guide extents & spacing reflect final X.
  const snappedXMin = rawBox.x + dx;
  const snappedXMax = snappedXMin + rawBox.width;
  const boxWithSnappedX: CanvasBox = { ...rawBox, x: snappedXMin };

  const objY = findObjectAxisSnap(yAnchors, snappedXMin, snappedXMax, neighbors, 'y', threshold);
  const spaceY = findSpacingAxisSnap(boxWithSnappedX, neighbors, 'y', threshold);

  let chosenY: AxisSnapCandidate | null = objY;
  if (spaceY && (!objY || Math.abs(spaceY.delta) < Math.abs(objY.delta) - 0.1)) {
    chosenY = spaceY;
  }

  let dy = chosenY ? chosenY.delta : 0;
  if (!chosenY && options.snapToGrid) {
    dy = Math.round(rawBox.y / gridSpacing) * gridSpacing - rawBox.y;
  }

  const guides: AlignmentGuide[] = [];
  if (chosenX) {
    for (const g of chosenX.guides) {
      if (g.kind === 'line') {
        guides.push({
          ...g,
          start: Math.min(g.start, rawBox.y + dy),
          end: Math.max(g.end, rawBox.y + dy + rawBox.height),
          points: [
            ...new Set([...g.points, rawBox.y + dy, rawBox.y + dy + rawBox.height]),
          ],
        });
      } else {
        guides.push(g);
      }
    }
  }
  if (chosenY) {
    guides.push(...chosenY.guides);
  }

  return { dx, dy, guides };
}

/**
 * Computes snapped resize geometry and alignment guides for active moving edge(s).
 * When `aspectRatio` is provided, keeps aspect ratio exact while anchoring the opposite edge.
 */
export function computeResizeSnap(
  rawBox: CanvasBox,
  handle: ResizeHandle,
  neighbors: CanvasBox[],
  options: SnapOptions & {
    aspectRatio?: number;
    minWidth?: number;
    minHeight?: number;
  }
): ResizeSnapResult {
  if (options.disableSnap) {
    return { box: rawBox, guides: [] };
  }

  const threshold = getSnapThreshold(options.zoom);
  const gridSpacing = options.gridSpacing ?? GRID_BASE_SPACING;
  const minWidth = options.minWidth ?? 24;
  const minHeight = options.minHeight ?? 24;

  const hasW = handle.includes('w');
  const hasE = handle.includes('e');
  const hasN = handle.includes('n');
  const hasS = handle.includes('s');

  const xAnchor = hasW ? [rawBox.x] : hasE ? [rawBox.x + rawBox.width] : [];
  const yAnchor = hasN ? [rawBox.y] : hasS ? [rawBox.y + rawBox.height] : [];

  const snapX =
    xAnchor.length > 0
      ? findObjectAxisSnap(xAnchor, rawBox.y, rawBox.y + rawBox.height, neighbors, 'x', threshold)
      : null;
  const snapY =
    yAnchor.length > 0
      ? findObjectAxisSnap(yAnchor, rawBox.x, rawBox.x + rawBox.width, neighbors, 'y', threshold)
      : null;

  let { x, y, width, height } = rawBox;
  const guides: AlignmentGuide[] = [];

  if (options.aspectRatio && (hasW || hasE) && (hasN || hasS)) {
    const aspect = Math.max(0.05, options.aspectRatio);
    const useX =
      snapX && (!snapY || Math.abs(snapX.delta) <= Math.abs(snapY.delta));
    const useY = !useX && snapY;

    if (useX && snapX) {
      if (hasW) {
        const right = x + width;
        const nextX = Math.min(right - minWidth, x + snapX.delta);
        width = right - nextX;
        x = nextX;
      } else if (hasE) {
        width = Math.max(minWidth, width + snapX.delta);
      }
      const nextHeight = Math.max(minHeight, width / aspect);
      if (hasN) y = y + height - nextHeight;
      height = nextHeight;
      guides.push(...snapX.guides);
    } else if (useY && snapY) {
      if (hasN) {
        const bottom = y + height;
        const nextY = Math.min(bottom - minHeight, y + snapY.delta);
        height = bottom - nextY;
        y = nextY;
      } else if (hasS) {
        height = Math.max(minHeight, height + snapY.delta);
      }
      const nextWidth = Math.max(minWidth, height * aspect);
      if (hasW) x = x + width - nextWidth;
      width = nextWidth;
      guides.push(...snapY.guides);
    } else if (options.snapToGrid) {
      if (hasE) {
        const right = Math.round((x + width) / gridSpacing) * gridSpacing;
        width = Math.max(minWidth, right - x);
      } else if (hasW) {
        const right = x + width;
        const nextX = Math.min(right - minWidth, Math.round(x / gridSpacing) * gridSpacing);
        width = right - nextX;
        x = nextX;
      }
      const nextHeight = Math.max(minHeight, width / aspect);
      if (hasN) y = y + height - nextHeight;
      height = nextHeight;
    }

    return { box: { x, y, width, height }, guides };
  }

  if (hasW) {
    const right = x + width;
    const edgeDelta = snapX
      ? snapX.delta
      : options.snapToGrid
      ? Math.round(x / gridSpacing) * gridSpacing - x
      : 0;
    const nextX = Math.min(right - minWidth, x + edgeDelta);
    width = right - nextX;
    x = nextX;
    if (snapX) guides.push(...snapX.guides);
  } else if (hasE) {
    const right = x + width;
    const edgeDelta = snapX
      ? snapX.delta
      : options.snapToGrid
      ? Math.round(right / gridSpacing) * gridSpacing - right
      : 0;
    width = Math.max(minWidth, width + edgeDelta);
    if (snapX) guides.push(...snapX.guides);
  }

  if (hasN) {
    const bottom = y + height;
    const edgeDelta = snapY
      ? snapY.delta
      : options.snapToGrid
      ? Math.round(y / gridSpacing) * gridSpacing - y
      : 0;
    const nextY = Math.min(bottom - minHeight, y + edgeDelta);
    height = bottom - nextY;
    y = nextY;
    if (snapY) guides.push(...snapY.guides);
  } else if (hasS) {
    const bottom = y + height;
    const edgeDelta = snapY
      ? snapY.delta
      : options.snapToGrid
      ? Math.round(bottom / gridSpacing) * gridSpacing - bottom
      : 0;
    height = Math.max(minHeight, height + edgeDelta);
    if (snapY) guides.push(...snapY.guides);
  }

  return { box: { x, y, width, height }, guides };
}

/** Snaps a single 2D point (e.g. an arrow endpoint handle) to neighbor edges/centers/corners or grid. */
export function computePointSnap(
  point: { x: number; y: number },
  neighbors: CanvasBox[],
  options: SnapOptions
): PointSnapResult {
  if (options.disableSnap) {
    return { x: point.x, y: point.y, guides: [] };
  }

  const threshold = getSnapThreshold(options.zoom);
  const gridSpacing = options.gridSpacing ?? GRID_BASE_SPACING;

  const snapX = findObjectAxisSnap([point.x], point.y, point.y, neighbors, 'x', threshold);
  const nextX = snapX
    ? point.x + snapX.delta
    : options.snapToGrid
    ? Math.round(point.x / gridSpacing) * gridSpacing
    : point.x;

  const snapY = findObjectAxisSnap([point.y], nextX, nextX, neighbors, 'y', threshold);
  const nextY = snapY
    ? point.y + snapY.delta
    : options.snapToGrid
    ? Math.round(point.y / gridSpacing) * gridSpacing
    : point.y;

  const guides: AlignmentGuide[] = [];
  if (snapX) guides.push(...snapX.guides);
  if (snapY) guides.push(...snapY.guides);
  return { x: nextX, y: nextY, guides };
}

/** Live drag snap session caching neighbor boxes once on pointerdown for 120fps drag frames. */
export interface DragSnapSession {
  initialBox: CanvasBox;
  neighbors: CanvasBox[];
  resolve: (
    rawDx: number,
    rawDy: number,
    options: SnapOptions
  ) => SnapResult;
}

export function createDragSnapSession(
  elements: CanvasElement[],
  draggedIds: string[],
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): DragSnapSession | null {
  const draggedSet = new Set(draggedIds);
  const draggedElements = elements.filter((el) => draggedSet.has(el.id));
  const initialBox = measureElementsBox(draggedElements, readDomHeight);
  if (!initialBox) return null;

  const neighbors = collectNeighborBoxes(elements, draggedSet, readDomHeight);

  return {
    initialBox,
    neighbors,
    resolve: (rawDx, rawDy, options) => {
      const rawBox: CanvasBox = {
        ...initialBox,
        x: initialBox.x + rawDx,
        y: initialBox.y + rawDy,
      };
      const snap = computeDragSnap(rawBox, neighbors, options);
      return {
        dx: rawDx + snap.dx,
        dy: rawDy + snap.dy,
        guides: snap.guides,
      };
    },
  };
}

export interface AlignmentUnit {
  key: string;
  members: CanvasElement[];
  box: CanvasBox;
  hasUnlocked: boolean;
}

/** Groups selected elements into top-level alignment units at `activeGroupId` scope. */
export function buildSelectionUnits(
  elements: CanvasElement[],
  selectedIds: string[],
  activeGroupId: string | null = null,
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): AlignmentUnit[] {
  const idSet = new Set(selectedIds);
  const selected = elements.filter((el) => idSet.has(el.id));
  const groupedMap = new Map<string, CanvasElement[]>();

  for (const el of selected) {
    const subGroup = getSelectableGroupId(el, activeGroupId);
    const key = subGroup ? `g:${subGroup}` : `e:${el.id}`;
    const list = groupedMap.get(key);
    if (list) list.push(el);
    else groupedMap.set(key, [el]);
  }

  const units: AlignmentUnit[] = [];
  for (const [key, members] of groupedMap) {
    const box = measureElementsBox(members, readDomHeight);
    if (!box) continue;
    units.push({
      key,
      members,
      box,
      hasUnlocked: members.some((el) => !('isLocked' in el && el.isLocked)),
    });
  }
  return units;
}

function shiftElementPatch(el: CanvasElement, dx: number, dy: number): Partial<CanvasElement> {
  if (el.type === 'arrow') {
    const nextStartX = el.startX + dx;
    const nextStartY = el.startY + dy;
    const nextEndX = el.endX + dx;
    const nextEndY = el.endY + dy;
    return {
      startX: nextStartX,
      startY: nextStartY,
      endX: nextEndX,
      endY: nextEndY,
      x: Math.min(nextStartX, nextEndX),
      y: Math.min(nextStartY, nextEndY),
    };
  }
  return {
    x: Math.round(el.x + dx),
    y: Math.round(el.y + dy),
  };
}

/** Aligns 2+ selected units (groups stay intact) and returns batched store updates. */
export function computeAlignUpdates(
  elements: CanvasElement[],
  selectedIds: string[],
  alignment: AlignmentKind,
  activeGroupId: string | null = null,
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): Array<{ id: string; patch: Partial<CanvasElement> }> {
  const units = buildSelectionUnits(elements, selectedIds, activeGroupId, readDomHeight);
  if (units.length < 2) return [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const unit of units) {
    minX = Math.min(minX, unit.box.x);
    minY = Math.min(minY, unit.box.y);
    maxX = Math.max(maxX, unit.box.x + unit.box.width);
    maxY = Math.max(maxY, unit.box.y + unit.box.height);
  }
  const midX = (minX + maxX) / 2;
  const midY = (minY + maxY) / 2;

  const updates: Array<{ id: string; patch: Partial<CanvasElement> }> = [];

  for (const unit of units) {
    if (!unit.hasUnlocked) continue;
    let dx = 0;
    let dy = 0;

    switch (alignment) {
      case 'left':
        dx = minX - unit.box.x;
        break;
      case 'centerX':
        dx = midX - (unit.box.x + unit.box.width / 2);
        break;
      case 'right':
        dx = maxX - (unit.box.x + unit.box.width);
        break;
      case 'top':
        dy = minY - unit.box.y;
        break;
      case 'centerY':
        dy = midY - (unit.box.y + unit.box.height / 2);
        break;
      case 'bottom':
        dy = maxY - (unit.box.y + unit.box.height);
        break;
    }

    if (Math.abs(dx) < 0.01 && Math.abs(dy) < 0.01) continue;
    for (const el of unit.members) {
      if ('isLocked' in el && el.isLocked) continue;
      updates.push({ id: el.id, patch: shiftElementPatch(el, dx, dy) });
    }
  }

  return updates;
}

/** Equally distributes 3+ selected units along `axis` (keeping first and last anchored). */
export function computeDistributeUpdates(
  elements: CanvasElement[],
  selectedIds: string[],
  axis: DistributeAxis,
  activeGroupId: string | null = null,
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): Array<{ id: string; patch: Partial<CanvasElement> }> {
  const units = buildSelectionUnits(elements, selectedIds, activeGroupId, readDomHeight);
  if (units.length < 3) return [];

  const sorted = [...units].sort((a, b) => {
    const aStart = axis === 'horizontal' ? a.box.x : a.box.y;
    const bStart = axis === 'horizontal' ? b.box.x : b.box.y;
    if (aStart !== bStart) return aStart - bStart;
    const aCenter =
      axis === 'horizontal'
        ? a.box.x + a.box.width / 2
        : a.box.y + a.box.height / 2;
    const bCenter =
      axis === 'horizontal'
        ? b.box.x + b.box.width / 2
        : b.box.y + b.box.height / 2;
    return aCenter - bCenter;
  });

  const first = sorted[0];
  const last = sorted[sorted.length - 1];
  const firstStart = axis === 'horizontal' ? first.box.x : first.box.y;
  const lastEnd =
    axis === 'horizontal'
      ? last.box.x + last.box.width
      : last.box.y + last.box.height;
  const totalUnitSize = sorted.reduce(
    (sum, u) => sum + (axis === 'horizontal' ? u.box.width : u.box.height),
    0
  );
  const gap = (lastEnd - firstStart - totalUnitSize) / (sorted.length - 1);

  const updates: Array<{ id: string; patch: Partial<CanvasElement> }> = [];
  let cursor =
    firstStart + (axis === 'horizontal' ? first.box.width : first.box.height) + gap;

  for (let i = 1; i < sorted.length - 1; i++) {
    const unit = sorted[i];
    const currentStart = axis === 'horizontal' ? unit.box.x : unit.box.y;
    const size = axis === 'horizontal' ? unit.box.width : unit.box.height;
    const delta = cursor - currentStart;

    if (unit.hasUnlocked && Math.abs(delta) >= 0.01) {
      const dx = axis === 'horizontal' ? delta : 0;
      const dy = axis === 'vertical' ? delta : 0;
      for (const el of unit.members) {
        if ('isLocked' in el && el.isLocked) continue;
        updates.push({ id: el.id, patch: shiftElementPatch(el, dx, dy) });
      }
    }

    cursor += size + gap;
  }

  return updates;
}
