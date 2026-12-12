import type { ConnectorLineStyle, RectElement, ShapeKind } from '../types';
import { resolveShapeColor, withAlpha } from './color';

export const SHAPE_CATALOG: Array<{ kind: ShapeKind; label: string }> = [
  { kind: 'rectangle', label: 'Rectangle' },
  { kind: 'ellipse', label: 'Circle / Oval' },
  { kind: 'diamond', label: 'Diamond' },
  { kind: 'triangle', label: 'Triangle' },
  { kind: 'pill', label: 'Pill' },
  { kind: 'parallelogram', label: 'Parallelogram' },
  { kind: 'hexagon', label: 'Hexagon' },
  { kind: 'star', label: 'Star' },
  { kind: 'callout', label: 'Callout' },
];

export function isShapeKind(value: unknown): value is ShapeKind {
  return (
    value === 'rectangle' ||
    value === 'ellipse' ||
    value === 'diamond' ||
    value === 'triangle' ||
    value === 'pill' ||
    value === 'parallelogram' ||
    value === 'hexagon' ||
    value === 'star' ||
    value === 'callout'
  );
}

/** Builds a crisp SVG path string for any `ShapeKind` within `(x, y, width, height)`. */
export function buildShapeSvgPath(
  kind: ShapeKind,
  x: number,
  y: number,
  width: number,
  height: number,
  radius = 12
): string {
  const w = Math.max(1, width);
  const h = Math.max(1, height);
  const cx = x + w / 2;
  const cy = y + h / 2;

  switch (kind) {
    case 'ellipse': {
      const rx = w / 2;
      const ry = h / 2;
      return `M ${cx} ${y} A ${rx} ${ry} 0 1 1 ${cx} ${y + h} A ${rx} ${ry} 0 1 1 ${cx} ${y} Z`;
    }
    case 'diamond':
      return `M ${cx} ${y} L ${x + w} ${cy} L ${cx} ${y + h} L ${x} ${cy} Z`;
    case 'triangle':
      return `M ${cx} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`;
    case 'pill': {
      const r = Math.min(w, h) / 2;
      return roundedRectPath(x, y, w, h, r);
    }
    case 'parallelogram': {
      const skew = Math.min(w * 0.22, h * 0.45);
      return `M ${x + skew} ${y} L ${x + w} ${y} L ${x + w - skew} ${y + h} L ${x} ${y + h} Z`;
    }
    case 'hexagon': {
      const dx = Math.min(w * 0.22, h * 0.45);
      return `M ${x + dx} ${y} L ${x + w - dx} ${y} L ${x + w} ${cy} L ${x + w - dx} ${y + h} L ${x + dx} ${y + h} L ${x} ${cy} Z`;
    }
    case 'star': {
      const rx = w / 2;
      const ry = h / 2;
      const innerScale = 0.42;
      const pts: string[] = [];
      for (let i = 0; i < 10; i++) {
        const angle = -Math.PI / 2 + (i * Math.PI) / 5;
        const factor = i % 2 === 0 ? 1 : innerScale;
        const px = cx + Math.cos(angle) * rx * factor;
        const py = cy + Math.sin(angle) * ry * factor;
        pts.push(`${i === 0 ? 'M' : 'L'} ${px.toFixed(2)} ${py.toFixed(2)}`);
      }
      return `${pts.join(' ')} Z`;
    }
    case 'callout': {
      const tailH = Math.min(Math.max(8, h * 0.18), h * 0.34);
      const bodyH = Math.max(8, h - tailH);
      const r = Math.max(0, Math.min(radius, w / 2, bodyH / 2));
      const tailLeft = x + Math.min(w * 0.24, Math.max(r + 6, 18));
      const tailTipX = x + Math.min(w * 0.18, Math.max(r + 2, 12));
      const tailRight = tailLeft + Math.min(w * 0.18, Math.max(12, tailH * 1.1));
      const bottom = y + bodyH;
      return [
        `M ${x + r} ${y}`,
        `L ${x + w - r} ${y}`,
        `Q ${x + w} ${y} ${x + w} ${y + r}`,
        `L ${x + w} ${bottom - r}`,
        `Q ${x + w} ${bottom} ${x + w - r} ${bottom}`,
        `L ${tailRight} ${bottom}`,
        `L ${tailTipX} ${y + h}`,
        `L ${tailLeft} ${bottom}`,
        `L ${x + r} ${bottom}`,
        `Q ${x} ${bottom} ${x} ${bottom - r}`,
        `L ${x} ${y + r}`,
        `Q ${x} ${y} ${x + r} ${y}`,
        'Z',
      ].join(' ');
    }
    case 'rectangle':
    default: {
      const r = Math.max(0, Math.min(radius, w / 2, h / 2));
      return roundedRectPath(x, y, w, h, r);
    }
  }
}

function roundedRectPath(x: number, y: number, w: number, h: number, r: number): string {
  if (r <= 0.01) {
    return `M ${x} ${y} L ${x + w} ${y} L ${x + w} ${y + h} L ${x} ${y + h} Z`;
  }
  return [
    `M ${x + r} ${y}`,
    `L ${x + w - r} ${y}`,
    `Q ${x + w} ${y} ${x + w} ${y + r}`,
    `L ${x + w} ${y + h - r}`,
    `Q ${x + w} ${y + h} ${x + w - r} ${y + h}`,
    `L ${x + r} ${y + h}`,
    `Q ${x} ${y + h} ${x} ${y + h - r}`,
    `L ${x} ${y + r}`,
    `Q ${x} ${y} ${x + r} ${y}`,
    'Z',
  ].join(' ');
}

export function getShapeDashArray(
  lineStyle: ConnectorLineStyle | undefined,
  strokeWidth: number
): string | undefined {
  const sw = Math.max(1, strokeWidth);
  if (lineStyle === 'dashed') return `${sw * 3.5} ${sw * 2.5}`;
  if (lineStyle === 'dotted') return `0.1 ${sw * 2.3}`;
  return undefined;
}

export function resolveShapeFill(
  shape: Pick<RectElement, 'fillColor' | 'fillOpacity'>,
  resolvedStroke: string,
  isDark: boolean
): string {
  if (shape.fillColor === 'none') return 'transparent';
  if (shape.fillColor) {
    const base = resolveShapeColor(shape.fillColor, isDark);
    const alpha =
      typeof shape.fillOpacity === 'number' && Number.isFinite(shape.fillOpacity)
        ? Math.max(0, Math.min(1, shape.fillOpacity))
        : 0.24;
    return alpha <= 0 ? 'transparent' : withAlpha(base, alpha);
  }
  return withAlpha(resolvedStroke, isDark ? 0.14 : 0.08);
}

/** Constrains a drag box `(startX, startY) -> (endX, endY)` to a 1:1 square when `preserveAspect` is true. */
export function resolveShapeDrawBox(
  startX: number,
  startY: number,
  endX: number,
  endY: number,
  preserveAspect: boolean
): { x: number; y: number; width: number; height: number } {
  let dx = endX - startX;
  let dy = endY - startY;
  if (preserveAspect) {
    const side = Math.max(Math.abs(dx), Math.abs(dy));
    dx = (dx >= 0 ? 1 : -1) * side;
    dy = (dy >= 0 ? 1 : -1) * side;
  }
  return {
    x: dx >= 0 ? startX : startX + dx,
    y: dy >= 0 ? startY : startY + dy,
    width: Math.abs(dx),
    height: Math.abs(dy),
  };
}
