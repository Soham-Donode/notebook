import type { InkElement, InkPoint } from '../types.ts';
import {
  boundsIntersect, centerlines, inkClamp, inkDistance, inkWorldPoints, interpolateInk,
  pointBounds, pointSegmentDistance, rebuildInkStroke, type InkBounds, type Point,
} from './inkGeometry.ts';

const INK_CELL_SIZE = 384;
const MAX_QUERY_CELLS = 64;

function gridRange({ x, y, width, height }: InkBounds) {
  const minX = Math.floor(x / INK_CELL_SIZE), minY = Math.floor(y / INK_CELL_SIZE);
  const maxX = Math.floor((x + width) / INK_CELL_SIZE), maxY = Math.floor((y + height) / INK_CELL_SIZE);
  const count = (maxX - minX + 1) * (maxY - minY + 1);
  if (![minX, minY, maxX, maxY].every(Number.isSafeInteger) || count < 1 || count > MAX_QUERY_CELLS) return;
  return { minX, minY, maxX, maxY };
}

export function createInkIndex(strokes: InkElement[]) {
  const cells = new Map<string, InkElement[]>();
  const longStrokes: InkElement[] = [];
  for (const stroke of strokes) {
    const range = gridRange(stroke);
    if (!range) {
      longStrokes.push(stroke);
      continue;
    }
    for (let x = range.minX; x <= range.maxX; x++) {
      for (let y = range.minY; y <= range.maxY; y++) {
        const key = `${x}:${y}`;
        const bucket = cells.get(key);
        if (bucket) bucket.push(stroke);
        else cells.set(key, [stroke]);
      }
    }
  }
  return {
    strokes,
    query(bounds: InkBounds): InkElement[] {
      const range = gridRange(bounds);
      if (!range) {
        return strokes.filter((stroke) => boundsIntersect(bounds, stroke));
      }
      const result = new Set(longStrokes);
      for (let x = range.minX; x <= range.maxX; x++) {
        for (let y = range.minY; y <= range.maxY; y++) {
          for (const stroke of cells.get(`${x}:${y}`) ?? []) result.add(stroke);
        }
      }
      return [...result].filter((stroke) => boundsIntersect(bounds, stroke));
    },
  };
}

type Interval = [number, number];

function circleInterval(a: Point, b: Point, center: Point, radius: number): Interval | undefined {
  const vx = b.x - a.x, vy = b.y - a.y;
  const ax = a.x - center.x, ay = a.y - center.y;
  const speed = vx * vx + vy * vy;
  const c = ax * ax + ay * ay - radius * radius;
  if (speed < 1e-12) return c <= 0 ? [0, 1] : undefined;
  const d = ax * vx + ay * vy;
  const discriminant = d * d - speed * c;
  if (discriminant < 0) return;
  const root = Math.sqrt(discriminant);
  const start = Math.max(0, (-d - root) / speed), end = Math.min(1, (-d + root) / speed);
  if (start <= end) return [start, end];
}

function limitAxis(value: number, delta: number, min: number, max: number): Interval | undefined {
  if (Math.abs(delta) < 1e-8) return min <= value && value <= max ? [0, 1] : undefined;
  const a = (min - value) / delta, b = (max - value) / delta;
  const start = Math.max(0, Math.min(a, b)), end = Math.min(1, Math.max(a, b));
  if (start <= end) return [start, end];
}

/** Times at which an ink segment intersects the capsule from one eraser sample to the next. */
function collectCuts(out: Interval[], a: Point, b: Point, from: Point, to: Point, radius: number) {
  if (Math.max(a.x, b.x) + radius < Math.min(from.x, to.x) ||
      Math.min(a.x, b.x) - radius > Math.max(from.x, to.x) ||
      Math.max(a.y, b.y) + radius < Math.min(from.y, to.y) ||
      Math.min(a.y, b.y) - radius > Math.max(from.y, to.y)) return;

  const start = circleInterval(a, b, from, radius);
  if (start) out.push(start);
  const distance = inkDistance(from, to);
  if (distance < 1e-8) return;
  const end = circleInterval(a, b, to, radius);
  if (end) out.push(end);

  const tx = (to.x - from.x) / distance, ty = (to.y - from.y) / distance;
  const x = a.x - from.x, y = a.y - from.y;
  const dx = b.x - a.x, dy = b.y - a.y;
  const along = limitAxis(x * tx + y * ty, dx * tx + dy * ty, 0, distance);
  const across = limitAxis(y * tx - x * ty, dy * tx - dx * ty, -radius, radius);
  if (along && across) {
    const enter = Math.max(along[0], across[0]), exit = Math.min(along[1], across[1]);
    if (enter <= exit) out.push([enter, exit]);
  }
}

/** Returns the unchanged stroke or editable fragments, in the stroke's original stack position. */
export function eraseInk(
  stroke: InkElement, sweep: readonly Point[], radius: number, wholeStroke: boolean
): InkElement[] {
  if (!sweep.length) return [stroke];
  const bounds = pointBounds(sweep);
  if (!boundsIntersect(stroke, {
    x: bounds.x - radius, y: bounds.y - radius,
    width: bounds.width + 2 * radius, height: bounds.height + 2 * radius,
  })) return [stroke];

  const pad = stroke.style.thickness * 0.85 *
    Math.max(stroke.width / stroke.sourceWidth, stroke.height / stroke.sourceHeight);
  const effectiveRadius = radius + pad;
  let hit = false;
  const fragments: InkPoint[][] = [];
  for (const part of centerlines(inkWorldPoints(stroke), stroke.straight)) {
    const cutsFor = (a: Point, b: Point) => {
      const cuts: Interval[] = [];
      for (let j = 0; j < sweep.length; j++) {
        collectCuts(cuts, a, b, sweep[Math.max(0, j - 1)], sweep[j], effectiveRadius);
        if (wholeStroke && cuts.length) break;
      }
      return cuts;
    };

    if (part.length === 1) {
      if (cutsFor(part[0], part[0]).length) hit = true;
      else fragments.push(part);
      if (wholeStroke && hit) return [];
      continue;
    }

    let fragment: InkPoint[] = [];
    const flush = () => {
      if (fragment.length) fragments.push(fragment);
      fragment = [];
    };
    const keep = (point: InkPoint) => {
      if (!fragment.length || inkDistance(fragment[fragment.length - 1], point) > 0.025) {
        fragment.push({ ...point, move: undefined });
      }
    };

    for (let i = 1; i < part.length; i++) {
      const a = part[i - 1], b = part[i];
      const cuts = cutsFor(a, b);
      if (cuts.length) {
        if (wholeStroke) return [];
        hit = true;
        cuts.sort((left, right) => left[0] - right[0]);
      }

      let start = 0;
      for (const [enter, exit] of cuts) {
        if (enter > start + 1e-5) {
          keep(interpolateInk(a, b, start));
          keep(interpolateInk(a, b, enter));
        }
        flush();
        start = Math.max(start, exit);
      }
      if (start < 1 - 1e-5) {
        keep(start === 0 ? a : interpolateInk(a, b, start));
        keep(b);
      }
    }
    flush();
  }

  if (!hit) return [stroke];
  return fragments.map((points, index) => rebuildInkStroke(
    { ...stroke, straight: true }, points, index === 0 ? stroke.id : crypto.randomUUID()
  ));
}

function pointInsidePolygon(point: Point, polygon: readonly Point[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const a = polygon[j], b = polygon[i];
    if ((a.y > point.y) !== (b.y > point.y) &&
        point.x < (b.x - a.x) * (point.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

function segmentsIntersect(a: Point, b: Point, c: Point, d: Point): boolean {
  const direction = (p: Point, q: Point, r: Point) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  return direction(a, b, c) * direction(a, b, d) < 0 && direction(c, d, a) * direction(c, d, b) < 0;
}

export function inkInLasso(strokes: readonly InkElement[], polygon: readonly Point[]): InkElement[] {
  if (polygon.length < 3) return [];
  const bounds = pointBounds(polygon);
  return strokes.filter((stroke) => {
    if (!boundsIntersect(stroke, bounds)) return false;
    for (const part of centerlines(inkWorldPoints(stroke), stroke.straight)) {
      if (part.some((point) => pointInsidePolygon(point, polygon))) return true;
      for (let i = 1; i < part.length; i++) {
        for (let j = 0; j < polygon.length; j++) {
          if (segmentsIntersect(part[i - 1], part[i], polygon[j], polygon[(j + 1) % polygon.length])) return true;
        }
      }
    }
    return false;
  });
}

function simplify(points: readonly InkPoint[], tolerance: number): InkPoint[] {
  const keep = new Set([0, points.length - 1]);
  const pending: Interval[] = [[0, points.length - 1]];
  while (pending.length) {
    const [start, end] = pending.pop()!;
    let furthest = -1, distance = tolerance;
    for (let i = start + 1; i < end; i++) {
      const candidate = pointSegmentDistance(points[i], points[start], points[end]);
      if (candidate > distance) { distance = candidate; furthest = i; }
    }
    if (furthest >= 0) {
      keep.add(furthest);
      pending.push([start, furthest], [furthest, end]);
    }
  }
  return points.filter((_, index) => keep.has(index));
}

export function simplifyLasso(points: readonly InkPoint[], zoom: number): InkPoint[] {
  return simplify(points, Math.max(0.25, 1 / zoom));
}

export type InkShape = 'line' | 'rectangle' | 'circle' | 'arrow';
export function recognizeInkShape(points: readonly InkPoint[], minimum = 20): { shape: InkShape; points: InkPoint[] } | null {
  if (points.length < 5) return null;
  const bounds = pointBounds(points);
  const diameter = Math.hypot(bounds.width, bounds.height);
  if (diameter < minimum) return null;
  const start = points[0], end = points[points.length - 1];
  const span = inkDistance(start, end);
  let travel = 0;
  for (let i = 1; i < points.length; i++) travel += inkDistance(points[i - 1], points[i]);
  const withPressure = (point: Point): InkPoint => ({ ...point, pressure: 0.5 });
  const limit = Math.max(1.6, diameter * 0.047);
  const corners = simplify(points, limit);

  if (span > diameter * 0.86 && travel < span * 1.16 && corners.length === 2) {
    return { shape: 'line', points: [withPressure(start), withPressure(end)] };
  }

  if (corners.length === 5 && span > diameter * 0.55) {
    const [tail, tip, wingA, back, wingB] = corners;
    const length = inkDistance(tail, tip);
    const side = (p: Point) => ((p.x - tip.x) * (tip.y - tail.y) - (p.y - tip.y) * (tip.x - tail.x)) / length;
    const behind = (p: Point) => ((tip.x - p.x) * (tip.x - tail.x) + (tip.y - p.y) * (tip.y - tail.y)) / length;
    const maxWing = length * 0.6;
    if (length > diameter * 0.72 && inkDistance(tip, back) < limit * 1.8 &&
        side(wingA) * side(wingB) < 0 && Math.min(Math.abs(side(wingA)), Math.abs(side(wingB))) > minimum / 8 &&
        [wingA, wingB].every((wing) => behind(wing) > 0 && inkDistance(wing, tip) < maxWing)) {
      const direction = Math.atan2(tip.y - tail.y, tip.x - tail.x);
      const size = inkClamp((inkDistance(tip, wingA) + inkDistance(tip, wingB)) / 2, minimum / 4, length * 0.33);
      const wing = (sign: number) => withPressure({
        x: tip.x - Math.cos(direction + sign * 0.5) * size,
        y: tip.y - Math.sin(direction + sign * 0.5) * size,
      });
      return { shape: 'arrow', points: [withPressure(tail), withPressure(tip), wing(1), { ...withPressure(tip), move: true }, wing(-1)] };
    }
  }

  if (span > diameter * 0.18 || Math.min(bounds.width, bounds.height) < minimum * 0.48) return null;
  const closed = simplify([...points.slice(0, -1), start], limit);
  if (closed.length === 5) {
    const vertices = closed.slice(0, -1);
    const edges = vertices.map((point, i) => {
      const other = vertices[(i + 1) % 4];
      return { x: other.x - point.x, y: other.y - point.y, length: inkDistance(other, point) };
    });
    const rectangular = edges.every((edge, i) => {
      const next = edges[(i + 1) % 4];
      return edge.length > diameter * 0.17 &&
        Math.abs((edge.x * next.x + edge.y * next.y) / (edge.length * next.length)) < 0.34;
    });
    if (rectangular) {
      const [a, b, c, d] = vertices;
      const origin = { x: (a.x + b.x + c.x + d.x) / 4, y: (a.y + b.y + c.y + d.y) / 4 };
      const angle = Math.atan2(b.y - a.y - c.y + d.y, b.x - a.x - c.x + d.x);
      const width = (edges[0].length + edges[2].length) / 4;
      const height = (edges[1].length + edges[3].length) / 4;
      const winding = edges[0].x * edges[1].y - edges[0].y * edges[1].x >= 0 ? 1 : -1;
      return { shape: 'rectangle', points: [[-width, -height], [width, -height], [width, height], [-width, height], [-width, -height]]
        .map(([x, y]) => withPressure({
          x: origin.x + x * Math.cos(angle) - y * winding * Math.sin(angle),
          y: origin.y + x * Math.sin(angle) + y * winding * Math.cos(angle),
        })) };
    }
  }

  const rx = bounds.width / 2, ry = bounds.height / 2;
  const cx = bounds.x + rx, cy = bounds.y + ry;
  const radialError = points.reduce((total, point) =>
    total + Math.abs(Math.hypot((point.x - cx) / rx, (point.y - cy) / ry) - 1), 0) / points.length;
  const circumference = Math.PI * (3 * (rx + ry) - Math.sqrt((3 * rx + ry) * (rx + 3 * ry)));
  const quadrants = new Set(points.map(({ x, y }) => (x > cx ? 1 : 0) + (y > cy ? 2 : 0)));
  if (quadrants.size === 4 && radialError < 0.14 && travel > circumference * 0.75 && travel < circumference * 1.25) {
    return {
      shape: 'circle',
      points: Array.from({ length: 65 }, (_, i) => {
        const angle = i * Math.PI / 32;
        return withPressure({ x: cx + rx * Math.cos(angle), y: cy + ry * Math.sin(angle) });
      }),
    };
  }
  return null;
}
