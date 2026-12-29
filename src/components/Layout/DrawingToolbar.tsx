import { useEffect, useMemo, useState, type CSSProperties } from 'react';
import type { InkBrush, InkTool, ToolMode } from '../../types';
import { useInkStore } from '../../store/useInkStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useUiStore } from '../../store/useUiStore';
import { inkColor, inkOutline, inkSvgPath, isInkTool } from '../../utils/inkGeometry';
import { CopyPlus, Hand, MousePointer2, Plus, Trash2 } from '../Common/Icons';
import { duplicateElements, getSelectedElements, removeElements } from '../../utils/elementActions';
import { FLUSH_WORKSPACE_EDITS_EVENT } from '../../store/useNotesStore';

const BRUSH_NAMES: Record<InkBrush, string> = {
  pen: 'Pen', fountain: 'Fountain pen', ballpoint: 'Ballpoint pen', pencil: 'Pencil', highlighter: 'Highlighter',
};
const colors = [
  ['Automatic ink', 'auto'], ['Blue', '#2563eb'], ['Rose', '#db2777'], ['Green', '#16a34a'], ['Yellow', '#facc15'],
];

export function InkIcon({ tool, size = 20 }: { tool: InkBrush | InkTool | 'settings'; size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {tool === 'ink-eraser' || tool === 'ink-partial-eraser'
        ? <><path d="m10 19-6-6a2 2 0 0 1 0-3l7-7a2 2 0 0 1 3 0l6 6a2 2 0 0 1 0 3l-7 7zM7 8l10 9M10 19h10" />
          {tool === 'ink-partial-eraser' && <path d="M12 21h4m2 0h2" />}</>
        : tool === 'ink-lasso'
        ? <><path d="M8 16C1 13 4 5 12 4c8-1 12 4 8 9-2 3-6 4-9 4" strokeDasharray="2.3 2.8" />
          <path d="M11 17c1 2-2 4-4 3-3-1 0-5 3-4l3 3" /></>
        : tool === 'settings'
        ? <><path d="M4 7h5m4 0h7M4 17h9m4 0h3" /><circle cx="11" cy="7" r="2" /><circle cx="15" cy="17" r="2" /></>
        : tool === 'fountain'
        ? <><path d="m4 20 3-9 8-4 2-4 4 4-4 2-4 8zM4 20l7-7" /><circle cx="11" cy="13" r="1" /></>
        : tool === 'highlighter'
        ? <><path d="m4 16 1-4 9-9a2 2 0 0 1 3 0l4 4a2 2 0 0 1 0 3l-9 9-4 1zM5 12l7 7M3 21h6" /></>
        : tool === 'pencil'
        ? <><path d="m4 20 2-6L17 3l4 4-11 11zM6 14l4 4m3-11 4 4" /></>
        : <><path d="m4 20 2-6L16 4a2.8 2.8 0 0 1 4 4L10 18zM6 14l4 4m3-11 4 4" />
          {tool === 'ballpoint' && <path d="M3 21h5" />}</>}
    </svg>
  );
}

function chooseTool(tool: ToolMode): void {
  const ui = useUiStore.getState();
  if (isInkTool(tool)) {
    window.dispatchEvent(new Event(FLUSH_WORKSPACE_EDITS_EVENT));
    ui.setEditingId(null);
  }
  ui.setActiveTool(tool);
}

export function toggleDrawingTool(): void {
  chooseTool(isInkTool(useUiStore.getState().activeTool) ? 'select' : 'ink');
}

const toolButton = 'ink-toolbar-button app-control';
const otherTools: Array<{ tool: InkTool; label: string }> = [
  { tool: 'ink-eraser', label: 'Stroke eraser' },
  { tool: 'ink-partial-eraser', label: 'Partial eraser' },
  { tool: 'ink-lasso', label: 'Ink lasso' },
];

export function DrawingToolbar({ docked = false }: { docked?: boolean }) {
  const drawingHidden = useSettingsStore(state => state.hiddenToolbarTools.includes('drawing'));
  return drawingHidden ? null : <DrawingControls docked={docked} />;
}

function DrawingControls({ docked }: { docked: boolean }) {
  const activeTool = useUiStore((state) => state.activeTool);
  const settings = useInkStore();
  const hasSelection = useUiStore((state) => Boolean(state.selectedId || state.selectedIds.length));
  const [optionsOpen, setOptionsOpen] = useState(false);

  useEffect(() => {
    if (!optionsOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        event.stopPropagation();
        setOptionsOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [optionsOpen]);
  const { brush, styles, presets } = settings;
  const style = styles[brush];
  const preview = useMemo(() => {
    if (!optionsOpen) return '';
    const points = Array.from({ length: 36 }, (_, index) => {
      const t = index / 35;
      return { x: 13 + 154 * t, y: 20 - 9 * Math.sin(t * 2 * Math.PI), pressure: 0.24 + 0.66 * Math.sin(t * Math.PI) };
    });
    return inkSvgPath(inkOutline(points, { ...style, thickness: Math.min(25, style.thickness) }));
  }, [optionsOpen, style]);
  const erasing = activeTool === 'ink-eraser' || activeTool === 'ink-partial-eraser';

  function selectBrush(next: InkBrush) {
    settings.chooseBrush(next);
    chooseTool('ink');
  }

  if (!docked && !isInkTool(activeTool)) return null;

  const optionsPopover = optionsOpen && (
    <div
      className={`ink-options app-material ${docked ? 'ink-options-docked' : ''}`}
      aria-label="Brush settings"
    >
      <div className="ink-options-preview" aria-label={`${BRUSH_NAMES[brush]} preview`}>
        <svg viewBox="0 0 180 40" aria-hidden="true">
          <path d={preview} fill={style.color === 'auto' ? 'var(--ui-ink)' : inkColor(style.color, false)} opacity={style.opacity} />
        </svg>
      </div>
      <label className="ink-option-row">
        {erasing ? 'Eraser size' : 'Thickness'}
        <input type="range" min={erasing ? 4 : 0.5} max={erasing ? 80 : 64} step={0.5}
          value={erasing ? settings.eraserSize : style.thickness}
          onChange={(event) => erasing ? settings.setEraserSize(+event.target.value) : settings.setStyle({ thickness: +event.target.value })} />
        <output>{erasing ? settings.eraserSize : style.thickness} px</output>
      </label>
      <label className="ink-option-row">
        Opacity
        <input type="range" min={5} max={brush === 'highlighter' ? 60 : 100} step={1}
          value={Math.round(style.opacity * 100)}
          onChange={(event) => settings.setStyle({ opacity: +event.target.value / 100 })} />
        <output>{Math.round(style.opacity * 100)}%</output>
      </label>
      <div className="ink-option-row">
        <span>Color</span>
        <div role="group" aria-label="Ink colors" className="ink-options-colors">
          {colors.map(([name, value]) => (
            <button key={value} className="ink-swatch" title={name} aria-label={name}
              style={{ '--ink-color': value === 'auto' ? 'var(--ui-ink)' : value } as CSSProperties}
              aria-pressed={style.color === value} onClick={() => settings.setStyle({ color: value })} />
          ))}
          <input type="color" aria-label="Custom ink color" value={inkColor(style.color, false)}
            onChange={(event) => settings.setStyle({ color: event.target.value })} />
        </div>
      </div>
      <label className="ink-option-row">
        Recognize shapes
        <input type="checkbox" checked={settings.recognizeShapes} onChange={(event) => settings.setRecognizeShapes(event.target.checked)} />
      </label>
      <label className="ink-option-row" title="With a detected pen, fingers navigate the canvas">
        Draw with touch
        <input type="checkbox" checked={settings.fingerDrawing} onChange={(event) => settings.setFingerDrawing(event.target.checked)} />
      </label>
      <div className="ink-preset-heading">
        <strong>Presets</strong>
        <button className={toolButton} title="Save brush preset" aria-label="Save brush preset" disabled={presets.length >= 12}
          onClick={settings.savePreset}><Plus size={16} /></button>
      </div>
      {presets.length > 0 && <ul className="ink-presets">
        {presets.map((preset) => (
          <li key={preset.id}>
            <button className="ink-preset" onClick={() => { settings.applyPreset(preset); chooseTool('ink'); }}>
              <span className="ink-preset-dot" style={{ backgroundColor: preset.color === 'auto' ? 'var(--ui-ink)' : preset.color }} />
              {BRUSH_NAMES[preset.brush]} · {preset.thickness} px
            </button>
            <button className={toolButton} aria-label={`Remove ${BRUSH_NAMES[preset.brush]} preset`} onClick={() => settings.removePreset(preset.id)}>
              <Trash2 size={14} />
            </button>
          </li>
        ))}
      </ul>}
    </div>
  );

  if (docked) {
    const dockedBtn =
      'app-control split-tool-button flex size-[30px] shrink-0 items-center justify-center rounded-lg transition-colors';
    return (
      <div
        className="split-tool-group"
        role="group"
        aria-label="Drawing tools"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && optionsOpen) {
            event.stopPropagation();
            setOptionsOpen(false);
          }
        }}
      >
        <span className="split-tool-divider" aria-hidden="true" />
        {(Object.keys(BRUSH_NAMES) as InkBrush[]).map((item) => (
          <button
            key={item}
            type="button"
            className={dockedBtn}
            title={BRUSH_NAMES[item]}
            aria-label={BRUSH_NAMES[item]}
            aria-pressed={activeTool === 'ink' && brush === item}
            onClick={() => selectBrush(item)}
          >
            <InkIcon tool={item} size={16} />
          </button>
        ))}
        {otherTools.map(({ tool, label }) => (
          <button
            key={tool}
            type="button"
            className={dockedBtn}
            title={label}
            aria-label={label}
            aria-pressed={activeTool === tool}
            onClick={() => chooseTool(tool)}
          >
            <InkIcon tool={tool} size={16} />
          </button>
        ))}
        {activeTool === 'ink-lasso' && hasSelection && (
          <>
            <button
              type="button"
              className={dockedBtn}
              title="Duplicate selected ink"
              aria-label="Duplicate selected ink"
              onClick={() => duplicateElements(getSelectedElements().filter((item) => item.type === 'ink'))}
            >
              <CopyPlus size={15} />
            </button>
            <button
              type="button"
              className={dockedBtn}
              title="Delete selected ink"
              aria-label="Delete selected ink"
              onClick={() => removeElements(getSelectedElements().filter((item) => item.type === 'ink'))}
            >
              <Trash2 size={15} />
            </button>
          </>
        )}
        <span className="split-tool-divider" aria-hidden="true" />
        <div className="split-tool-group" role="group" aria-label="Quick ink colors">
          {colors.map(([name, value]) => (
            <button
              key={value}
              type="button"
              className="ink-swatch ink-swatch-docked"
              title={name}
              aria-label={name}
              style={{ '--ink-color': value === 'auto' ? 'var(--ui-ink)' : value } as CSSProperties}
              aria-pressed={style.color === value}
              onClick={() => {
                settings.setStyle({ color: value });
                chooseTool('ink');
              }}
            />
          ))}
        </div>
        <button
          type="button"
          className={dockedBtn}
          title="Brush settings"
          aria-label="Brush settings"
          aria-expanded={optionsOpen}
          onClick={() => setOptionsOpen(!optionsOpen)}
        >
          <InkIcon tool="settings" size={16} />
        </button>
        {optionsPopover}
      </div>
    );
  }

  return (
    <div className="ink-toolbar-dock" onKeyDown={(event) => {
      if (event.key === 'Escape' && optionsOpen) { event.stopPropagation(); setOptionsOpen(false); }
    }}>
      <div role="group" aria-label="Drawing tools" className="ink-toolbar app-material">
        <button className={toolButton} title="Select (V)" aria-label="Select" onClick={() => { setOptionsOpen(false); chooseTool('select'); }}>
          <MousePointer2 size={18} />
        </button>
        <button className={toolButton} title="Pan (H)" aria-label="Pan" onClick={() => { setOptionsOpen(false); chooseTool('hand'); }}>
          <Hand size={18} />
        </button>
        <span className="ink-tool-divider" aria-hidden="true" />
        {(Object.keys(BRUSH_NAMES) as InkBrush[]).map((item) => (
          <button key={item} className={toolButton} title={BRUSH_NAMES[item]} aria-label={BRUSH_NAMES[item]}
            aria-pressed={activeTool === 'ink' && brush === item} onClick={() => selectBrush(item)}>
            <InkIcon tool={item} />
          </button>
        ))}
        <span className="ink-tool-divider" aria-hidden="true" />
        {otherTools.map(({ tool, label }) => (
          <button key={tool} className={toolButton} title={label} aria-label={label}
            aria-pressed={activeTool === tool} onClick={() => chooseTool(tool)}>
            <InkIcon tool={tool} />
          </button>
        ))}
        <span className="ink-tool-divider ink-quick-colors" aria-hidden="true" />
        <div className="ink-quick-colors" role="group" aria-label="Quick ink colors">
          {colors.map(([name, value]) => (
            <button key={value} className="ink-swatch" title={name} aria-label={name} style={{ '--ink-color': value === 'auto' ? 'var(--ui-ink)' : value } as CSSProperties}
              aria-pressed={style.color === value} onClick={() => { settings.setStyle({ color: value }); chooseTool('ink'); }} />
          ))}
        </div>
        <button className={toolButton} title="Brush settings" aria-label="Brush settings" aria-expanded={optionsOpen}
          onClick={() => setOptionsOpen(!optionsOpen)}>
          <InkIcon tool="settings" />
        </button>
      </div>
      {activeTool === 'ink-lasso' && hasSelection && (
        <div className="ink-lasso-actions app-material" role="group" aria-label="Selected ink">
          <button className={toolButton} title="Duplicate selected ink" aria-label="Duplicate selected ink"
            onClick={() => duplicateElements(getSelectedElements().filter((item) => item.type === 'ink'))}>
            <CopyPlus size={17} />
          </button>
          <button className={toolButton} title="Delete selected ink" aria-label="Delete selected ink"
            onClick={() => removeElements(getSelectedElements().filter((item) => item.type === 'ink'))}>
            <Trash2 size={17} />
          </button>
        </div>
      )}
      {optionsPopover}
    </div>
  );
}

export function DrawingModeButton() {
  const activeTool = useUiStore((state) => state.activeTool);
  const drawing = isInkTool(activeTool);
  return (
    <button type="button" className="app-control board-button flex shrink-0 items-center justify-center rounded-full"
      title="Drawing tools (P)" aria-label="Drawing tools" aria-pressed={drawing}
      onClick={toggleDrawingTool}>
      <InkIcon tool="pen" size={17} />
    </button>
  );
}
