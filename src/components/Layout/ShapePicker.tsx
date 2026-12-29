import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useThemeStore } from '../../store/useThemeStore';
import { useUiStore } from '../../store/useUiStore';
import type { ConnectorLineStyle, ShapeKind } from '../../types';
import { resolveShapeColor } from '../../utils/color';
import {
  buildShapeSvgPath,
  getShapeDashArray,
  resolveShapeFill,
  SHAPE_CATALOG,
} from '../../utils/shapeGeometry';
import { MousePointer2, X } from '../Common/Icons';

const SHAPE_COLORS = [
  { label: 'Red', value: '#EF4444' },
  { label: 'Amber', value: '#F59E0B' },
  { label: 'Green', value: '#16A34A' },
  { label: 'Blue', value: '#2563EB' },
  { label: 'Purple', value: '#7C3AED' },
];

const STROKE_WIDTHS = [0, 1.5, 2, 4, 6];
const LINE_STYLES: Array<{ value: ConnectorLineStyle; label: string }> = [
  { value: 'solid', label: 'Solid' },
  { value: 'dashed', label: 'Dash' },
  { value: 'dotted', label: 'Dot' },
];
const FILL_OPACITIES = [
  { label: 'Tint', value: 0.24 },
  { label: 'Solid', value: 0.88 },
];
const STYLE_TABS = ['Stroke', 'Fill'] as const;

const PREVIEW_SIZES: Record<ShapeKind, [width: number, height: number]> = {
  rectangle: [86, 48],
  ellipse: [75, 53],
  diamond: [62, 56],
  triangle: [68, 54],
  pill: [96, 37],
  parallelogram: [82, 47],
  hexagon: [72, 51],
  star: [65, 58],
  callout: [82, 57],
};

export function ShapeGlyph({ kind, size = 16 }: { kind: ShapeKind; size?: number }) {
  const height = kind === 'pill' ? 9 : 15;
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d={buildShapeSvgPath(kind, 2.5, (20 - height) / 2, 15, height, 2.5)}
        stroke="currentColor"
        strokeWidth="1.55"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface ShapePickerProps {
  id: string;
  anchorRef: RefObject<HTMLButtonElement | null>;
  onDismiss: (restoreFocus: boolean) => void;
}

function placeShapePicker(panel: HTMLElement, anchor: HTMLElement, titlebarInset: number) {
  const viewport = window.visualViewport;
  const edge = 10;
  const gap = 9;
  const viewportLeft = viewport?.offsetLeft ?? 0;
  const viewportTop = viewport?.offsetTop ?? 0;
  const minX = viewportLeft + edge;
  const maxX = viewportLeft + (viewport?.width ?? document.documentElement.clientWidth) - edge;
  const minY = Math.max(viewportTop + edge, titlebarInset + edge);
  const maxY = viewportTop + (viewport?.height ?? window.innerHeight) - edge;
  panel.style.maxWidth = `${Math.max(1, maxX - minX)}px`;
  panel.style.maxHeight = `${Math.max(1, maxY - minY)}px`;

  const rect = anchor.getBoundingClientRect();
  const width = panel.offsetWidth;
  const height = panel.offsetHeight;
  const anchorX = rect.left + rect.width / 2;
  const anchorY = rect.top + rect.height / 2;
  const roomLeft = rect.left - minX - gap;
  const roomRight = maxX - rect.right - gap;
  let left = anchorX - width / 2;
  let top = anchorY - height / 2;

  const position = anchor.closest<HTMLElement>('[data-toolbar-position]')?.dataset.toolbarPosition;
  if (position === 'top') {
    top = rect.bottom + gap;
  } else if (position === 'bottom') {
    top = rect.top - height - gap;
  } else if (Math.max(roomLeft, roomRight) >= width) {
    left = roomRight > roomLeft ? rect.right + gap : rect.left - width - gap;
  } else if (maxY - rect.bottom - gap >= height) {
    top = rect.bottom + gap;
  } else if (rect.top - minY - gap >= height) {
    top = rect.top - height - gap;
  } else {
    top = maxY - height;
  }

  left = Math.max(minX, Math.min(left, maxX - width));
  top = Math.max(minY, Math.min(top, maxY - height));
  panel.style.left = `${left}px`;
  panel.style.top = `${top}px`;
  panel.style.transformOrigin = `${Math.max(0, Math.min(anchorX - left, width))}px ${Math.max(0, Math.min(anchorY - top, height))}px`;
  panel.removeAttribute('data-positioning');
}

const swatchStyle = (color: string): CSSProperties =>
  ({ '--shape-swatch': color }) as CSSProperties;

const matchColor = (first = '', second = '') => first.toLowerCase() === second.toLowerCase();

export function ShapePicker({ id, anchorRef, onDismiss }: ShapePickerProps) {
  const panelRef = useRef<HTMLDivElement>(null);
  const currentShapeRef = useRef<HTMLButtonElement>(null);
  const [styleTab, setStyleTab] = useState<(typeof STYLE_TABS)[number]>('Stroke');
  const defaults = useUiStore((state) => state.shapeDefaults);
  const setDefaults = useUiStore((state) => state.setShapeDefaults);
  const dark = useThemeStore((state) => state.theme === 'dark');
  const shape = defaults.shapeKind ?? 'rectangle';
  const shapeLabel = SHAPE_CATALOG.find(({ kind }) => kind === shape)?.label ?? 'Shape';
  const weight = defaults.rectStrokeWidth ?? 2;
  const lineStyle = defaults.lineStyle ?? 'solid';
  const stroke = resolveShapeColor(defaults.color, dark);
  const fill = resolveShapeFill(defaults, stroke, dark);
  const noInk = weight === 0 && fill === 'transparent';
  const [previewWidth, previewHeight] = PREVIEW_SIZES[shape];
  const customStroke = Boolean(defaults.color) &&
    !SHAPE_COLORS.some(({ value }) => matchColor(defaults.color, value));

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const anchor = anchorRef.current;
    if (!panel || !anchor) return;
    const rail = anchor.closest('.split-tools-rail, .board-tools');
    const shell = anchor.closest('.workspace-shell');
    const titlebarInset = shell ? parseFloat(getComputedStyle(shell).getPropertyValue('--titlebar-inset')) || 0 : 0;
    const viewport = window.visualViewport;
    let frame = 0;
    const place = () => placeShapePicker(panel, anchor, titlebarInset);
    const schedule = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        if (rail) {
          const bounds = rail.getBoundingClientRect();
          const rect = anchor.getBoundingClientRect();
          if (rect.bottom <= bounds.top || rect.top >= bounds.bottom ||
              rect.right <= bounds.left || rect.left >= bounds.right) {
            onDismiss(false);
            return;
          }
        }
        place();
      });
    };
    const onScroll = (event: Event) => {
      if (!(event.target instanceof Node) || !panel.contains(event.target)) schedule();
    };
    const dismissOutside = (event: Event) => {
      if (event.target instanceof Node && !panel.contains(event.target) && !anchor.contains(event.target)) {
        onDismiss(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || document.querySelector('dialog[open]')) return;
      event.preventDefault();
      event.stopPropagation();
      onDismiss(true);
    };

    place();
    currentShapeRef.current?.focus({ preventScroll: true });
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    observer?.observe(panel);
    if (rail) observer?.observe(rail);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('pointerdown', dismissOutside, true);
    window.addEventListener('focusin', dismissOutside);
    window.addEventListener('keydown', onKeyDown, true);
    viewport?.addEventListener('resize', schedule);
    viewport?.addEventListener('scroll', schedule);
    return () => {
      cancelAnimationFrame(frame);
      observer?.disconnect();
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', onScroll, true);
      window.removeEventListener('pointerdown', dismissOutside, true);
      window.removeEventListener('focusin', dismissOutside);
      window.removeEventListener('keydown', onKeyDown, true);
      viewport?.removeEventListener('resize', schedule);
      viewport?.removeEventListener('scroll', schedule);
    };
  }, [anchorRef, onDismiss]);

  function onShapeKeys(event: ReactKeyboardEvent<HTMLDivElement>) {
    const movement = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -3, ArrowDown: 3 };
    if (!Object.prototype.hasOwnProperty.call(movement, event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const current = SHAPE_CATALOG.findIndex(({ kind }) => kind === shape);
    const next = (current + movement[event.key as keyof typeof movement] + SHAPE_CATALOG.length) % SHAPE_CATALOG.length;
    const item = SHAPE_CATALOG[next];
    setDefaults({ shapeKind: item.kind });
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-shape-option="${item.kind}"]`)?.focus();
  }

  function onTabKeys(event: ReactKeyboardEvent<HTMLDivElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    event.stopPropagation();
    const next = event.key === 'Home' ? 'Stroke'
      : event.key === 'End' ? 'Fill'
        : styleTab === 'Stroke' ? 'Fill' : 'Stroke';
    setStyleTab(next);
    event.currentTarget.querySelector<HTMLButtonElement>(`[data-style-tab="${next}"]`)?.focus();
  }

  return createPortal(
    <div
      ref={panelRef}
      id={id}
      role="dialog"
      aria-labelledby={`${id}-title`}
      className="shape-picker no-drag"
      data-positioning
    >
      <header className="shape-picker-header">
        <span className="shape-picker-icon" aria-hidden="true"><ShapeGlyph kind={shape} size={19} /></span>
        <h2 id={`${id}-title`}>Shapes</h2>
        <button type="button" className="shape-picker-close" aria-label="Close shapes picker" onClick={() => onDismiss(true)}>
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      <div className="shape-picker-body">
        <div className="shape-picker-gallery" role="group" aria-label="Shape type" onKeyDown={onShapeKeys}>
          {SHAPE_CATALOG.map(({ kind, label }) => (
            <button
              ref={kind === shape ? currentShapeRef : undefined}
              key={kind}
              type="button"
              title={label}
              aria-label={label}
              aria-pressed={kind === shape}
              tabIndex={kind === shape ? 0 : -1}
              data-shape-option={kind}
              className="shape-picker-tile"
              onClick={() => setDefaults({ shapeKind: kind })}
            >
              <ShapeGlyph kind={kind} size={22} />
              <span>{kind === 'ellipse' ? 'Oval' : label}</span>
            </button>
          ))}
        </div>

        <div className="shape-picker-style">
          <div className="shape-picker-preview" role="img" aria-label={noInk ? `${shapeLabel} has no visible stroke or fill` : `${shapeLabel} preview`}>
            {noInk ? <span>No visible stroke or fill</span> : (
              <svg viewBox="0 0 160 80" aria-hidden="true">
                <path
                  d={buildShapeSvgPath(shape, (160 - previewWidth) / 2, (80 - previewHeight) / 2,
                    previewWidth, previewHeight, defaults.rectRadius ?? 12)}
                  fill={fill}
                  stroke={weight > 0 ? stroke : 'none'}
                  strokeWidth={weight}
                  strokeDasharray={getShapeDashArray(lineStyle, weight)}
                  strokeLinecap={lineStyle === 'dotted' ? 'round' : 'butt'}
                  strokeLinejoin="round"
                />
              </svg>
            )}
          </div>

          <div className="shape-picker-tabs" role="tablist" aria-label="Shape appearance" onKeyDown={onTabKeys}>
            {STYLE_TABS.map((tab) => (
              <button
                type="button"
                key={tab}
                id={`${id}-tab-${tab}`}
                role="tab"
                tabIndex={tab === styleTab ? 0 : -1}
                aria-selected={tab === styleTab}
                aria-controls={`${id}-panel-${tab}`}
                data-style-tab={tab}
                onClick={() => setStyleTab(tab)}
              >
                {tab}
              </button>
            ))}
          </div>

          <div id={`${id}-panel-Stroke`} role="tabpanel" aria-labelledby={`${id}-tab-Stroke`}
            className="shape-picker-settings" hidden={styleTab !== 'Stroke'}>
            <div className="shape-picker-segments" role="group" aria-label="Line style">
              {LINE_STYLES.map(({ value, label }) => (
                <button type="button" key={value} aria-pressed={lineStyle === value} onClick={() => setDefaults({ lineStyle: value })}>
                  <svg width="22" height="6" viewBox="0 0 22 6" aria-hidden="true">
                    <path d="M2 3H20" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round"
                      strokeDasharray={getShapeDashArray(value, 1.6)} />
                  </svg>
                  {label}
                </button>
              ))}
            </div>
            <div className="shape-picker-setting">
              <span className="shape-picker-label">Width</span>
              <div className="shape-picker-segments shape-picker-widths" role="group" aria-label="Stroke width">
                {STROKE_WIDTHS.map((value) => (
                  <button type="button" key={value} aria-label={value === 0 ? 'No stroke' : `${value} px`}
                    aria-pressed={weight === value} onClick={() => setDefaults({ rectStrokeWidth: value })}>
                    {value === 0 ? 'Off' : value}
                  </button>
                ))}
              </div>
            </div>
            <div className="shape-picker-swatches" role="group" aria-label="Stroke color">
              <button type="button" className="shape-picker-swatch" title="Automatic stroke color"
                aria-label="Automatic stroke color" aria-pressed={!defaults.color} onClick={() => setDefaults({ color: '' })}
                style={swatchStyle(resolveShapeColor('', dark))}>
                <span aria-hidden="true" />
              </button>
              {SHAPE_COLORS.map(({ label, value }) => (
                <button type="button" className="shape-picker-swatch" key={value} title={label} aria-label={label}
                  aria-pressed={matchColor(defaults.color, value)} onClick={() => setDefaults({ color: value })}
                  style={swatchStyle(value)}>
                  <span aria-hidden="true" />
                </button>
              ))}
              <label className="shape-picker-swatch shape-picker-custom" title="Custom stroke color"
                data-selected={customStroke || undefined} style={swatchStyle(stroke)}>
                <span aria-hidden="true" />
                <input type="color" aria-label="Custom stroke color"
                  value={/^#[\da-f]{6}$/i.test(defaults.color) ? defaults.color : '#2563eb'}
                  onChange={(event) => setDefaults({ color: event.target.value })} />
              </label>
            </div>
          </div>

          <div id={`${id}-panel-Fill`} role="tabpanel" aria-labelledby={`${id}-tab-Fill`}
            className="shape-picker-settings" hidden={styleTab !== 'Fill'}>
            <div className="shape-picker-segments" role="group" aria-label="Fill type">
              <button type="button" aria-pressed={defaults.fillColor === undefined} onClick={() => setDefaults({ fillColor: undefined })}>
                Auto tint
              </button>
              <button type="button" aria-pressed={defaults.fillColor === 'none'} onClick={() => setDefaults({ fillColor: 'none' })}>
                No fill
              </button>
            </div>
            <div className="shape-picker-swatches" role="group" aria-label="Fill color">
              {SHAPE_COLORS.map(({ label, value }) => (
                <button type="button" className="shape-picker-swatch" key={value} title={label} aria-label={label}
                  aria-pressed={matchColor(defaults.fillColor, value)} onClick={() => setDefaults({ fillColor: value })}
                  style={swatchStyle(value)}>
                  <span aria-hidden="true" />
                </button>
              ))}
            </div>
            <div className="shape-picker-setting">
              <span className="shape-picker-label">Opacity</span>
              <div className="shape-picker-segments" role="group" aria-label="Fill opacity">
                {FILL_OPACITIES.map(({ label, value }) => (
                  <button type="button" key={value} disabled={!defaults.fillColor || defaults.fillColor === 'none'}
                    aria-pressed={Math.abs((defaults.fillOpacity ?? 0.24) - value) < 0.15}
                    onClick={() => setDefaults({ fillOpacity: value })}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      <footer className="shape-picker-footer">
        <span><MousePointer2 size={13} aria-hidden="true" /> Drag on canvas</span>
        <span className="shape-picker-shortcut"><kbd>⇧ Shift</kbd> 1:1 ratio</span>
      </footer>
    </div>,
    document.body
  );
}
