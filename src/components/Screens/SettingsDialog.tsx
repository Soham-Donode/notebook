import { SyncSettings } from '../Sync/SyncSettings';
import { useId, type ComponentPropsWithoutRef } from 'react';
import { Check, ChevronDown } from '../Common/Icons';
import { PreferencesDialog } from '../Common/PreferencesDialog';
import {
  useSettingsStore,
  shortcutKeys,
  formatShortcut,
  defaultShortcuts,
  LIGHT_ACCENT_PRESETS,
  type ShortcutAction,
} from '../../store/useSettingsStore';
import { useThemeStore, type ThemePreference } from '../../store/useThemeStore';
import { useUiStore } from '../../store/useUiStore';

const shortcutOptions: { action: ShortcutAction; label: string }[] = [
  { action: 'search', label: 'Search workspace' },
  { action: 'library', label: 'Return to library' },
  { action: 'sidebar', label: 'Toggle sidebar' },
];

const appearances: { value: ThemePreference; label: string }[] = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

function AppearanceSketch({ tone, split = false }: { tone: 'light' | 'dark'; split?: boolean }) {
  return (
    <span className="settings-theme-sketch" data-tone={tone} data-split={split}>
      <span className="settings-mini-sidebar" />
      <span className="settings-mini-note" />
      <span className="settings-mini-tools" />
    </span>
  );
}

function AppearancePicker() {
  const name = useId();
  const grainDescriptionId = useId();
  const accentDescriptionId = useId();
  const preference = useThemeStore((state) => state.preference);
  const setTheme = useThemeStore((state) => state.setTheme);
  const showPaperGrain = useSettingsStore((state) => state.showPaperGrain);
  const setShowPaperGrain = useSettingsStore((state) => state.setShowPaperGrain);
  const lightAccentColor = useSettingsStore((state) => state.lightAccentColor);
  const setLightAccentColor = useSettingsStore((state) => state.setLightAccentColor);
  const isPresetAccent = LIGHT_ACCENT_PRESETS.some((p) => p.value === lightAccentColor);

  return (
    <fieldset className="settings-appearance">
      <legend className="settings-group-title">Appearance</legend>
      <div className="settings-themes">
        {appearances.map(({ value, label }) => (
          <label key={value} className="settings-theme-choice">
            <input className="sr-only" type="radio" name={name} value={value} checked={preference === value}
              onChange={() => setTheme(value)} />
            <span className="settings-theme-tile">
              <span className="settings-theme-art" aria-hidden="true">
                <span className="settings-theme-window">
                  <AppearanceSketch tone={value === 'dark' ? 'dark' : 'light'} />
                  {value === 'system' && <AppearanceSketch tone="dark" split />}
                </span>
              </span>
              <span className="settings-theme-caption">
                {label}
                <span className="settings-theme-mark" aria-hidden="true"><Check size={10} strokeWidth={2.5} /></span>
              </span>
            </span>
          </label>
        ))}
      </div>
      <div className="settings-row mt-2">
        <span>
          Accent color
          <span className="settings-description" id={accentDescriptionId}>
            Applied across buttons, selection and focus in Light mode
          </span>
        </span>
        <div
          className="settings-accent-swatches"
          role="radiogroup"
          aria-label="Light mode accent color"
          aria-describedby={accentDescriptionId}
        >
          {LIGHT_ACCENT_PRESETS.map((preset) => {
            const active = lightAccentColor === preset.value;
            return (
              <button
                key={preset.id}
                type="button"
                role="radio"
                aria-checked={active}
                aria-label={preset.label}
                title={preset.label}
                onClick={() => setLightAccentColor(preset.value)}
                className="settings-accent-swatch"
                style={{
                  backgroundColor: preset.value,
                  '--swatch-color': preset.value,
                } as React.CSSProperties}
              />
            );
          })}
          <label
            title="Custom accent color"
            aria-label="Custom accent color"
            className="settings-accent-swatch settings-accent-custom"
            aria-checked={!isPresetAccent}
            style={!isPresetAccent ? ({ '--swatch-color': lightAccentColor } as React.CSSProperties) : undefined}
          >
            <input
              type="color"
              value={lightAccentColor}
              onChange={(e) => setLightAccentColor(e.target.value)}
            />
          </label>
        </div>
      </div>
      <label className="settings-row">
        <span>
          Paper grain
          <span className="settings-description" id={grainDescriptionId}>Texture on the canvas and library in Light mode</span>
        </span>
        <SettingsSwitch checked={showPaperGrain} onChange={setShowPaperGrain}
          label="Paper grain" descriptionId={grainDescriptionId} />
      </label>
    </fieldset>
  );
}

function SettingsSelect(props: ComponentPropsWithoutRef<'select'>) {
  return (
    <span className="settings-select">
      <select {...props} />
      <ChevronDown size={13} aria-hidden="true" />
    </span>
  );
}

function SettingsSwitch({ checked, onChange, label, descriptionId }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label?: string;
  descriptionId?: string;
}) {
  return (
    <span className="settings-switch">
      <input type="checkbox" role="switch" checked={checked} aria-label={label} aria-describedby={descriptionId}
        onChange={(event) => onChange(event.target.checked)} />
      <span aria-hidden="true" />
    </span>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const {
    showCanvasGrid, setShowCanvasGrid, snapToGrid, setSnapToGrid,
    aiEnabled, setAiEnabled, shortcuts, setShortcut, resetShortcuts,
  } = useSettingsStore();
  const textDefaults = useUiStore((state) => state.textDefaults);
  const setTextDefaults = useUiStore((state) => state.setTextDefaults);
  const snapDescriptionId = useId();
  const aiDescriptionId = useId();
  const snapBypassHint = typeof navigator !== 'undefined' && /Mac/.test(navigator.platform)
    ? 'Hold ⌥ while dragging to bypass'
    : 'Hold Alt while dragging to bypass';
  const hasCustomShortcuts = shortcutOptions.some(({ action }) => shortcuts[action] !== defaultShortcuts[action]);

  return (
    <PreferencesDialog title="App Settings" compact className="settings-dialog" onClose={onClose}>
      <AppearancePicker />
      <div className="settings-columns">
        <div className="settings-stack">
          <section aria-labelledby="settings-workspace">
            <h3 className="settings-group-title" id="settings-workspace">Workspace</h3>
            <div className="settings-group">
              <label className="settings-row">
                Canvas grid by default
                <SettingsSwitch checked={showCanvasGrid} onChange={setShowCanvasGrid} />
              </label>
              <label className="settings-row">
                <span>
                  Snap to grid
                  <span className="settings-description" id={snapDescriptionId}>{snapBypassHint}</span>
                </span>
                <SettingsSwitch checked={snapToGrid} onChange={setSnapToGrid}
                  label="Snap to grid" descriptionId={snapDescriptionId} />
              </label>
            </div>
          </section>
          <section aria-labelledby="settings-typography">
            <h3 className="settings-group-title" id="settings-typography">New notes</h3>
            <div className="settings-group">
              <label className="settings-row">
                Font size
                <SettingsSelect value={textDefaults.fontSize}
                  onChange={(event) => setTextDefaults({ fontSize: Number(event.target.value) })}>
                  {[...new Set([14, 16, 18, 24, 32, 48, textDefaults.fontSize])].sort((a, b) => a - b).map((size) => (
                    <option key={size} value={size}>{size} px</option>
                  ))}
                </SettingsSelect>
              </label>
              <label className="settings-row">
                Start in bold
                <SettingsSwitch checked={textDefaults.isBold} onChange={(isBold) => setTextDefaults({ isBold })} />
              </label>
            </div>
          </section>
        </div>
        <div className="settings-stack">
          <section className="settings-shortcuts" aria-labelledby="settings-shortcuts">
            <div className="settings-group-heading">
              <h3 id="settings-shortcuts" className="settings-group-title">Keyboard shortcuts</h3>
              <button type="button" className="app-control settings-reset" aria-label="Reset keyboard shortcuts"
                disabled={!hasCustomShortcuts} onClick={resetShortcuts}>Reset</button>
            </div>
            <div className="settings-group">
              {shortcutOptions.map(({ action, label }) => (
                <label key={action} className="settings-row">
                  {label}
                  <SettingsSelect value={shortcuts[action]}
                    onChange={(event) => setShortcut(action, event.target.value)}>
                    {shortcutKeys.map((key) => (
                      <option key={key} value={key} disabled={key !== shortcuts[action] && Object.values(shortcuts).includes(key)}>
                        {formatShortcut(key)}
                      </option>
                    ))}
                  </SettingsSelect>
                </label>
              ))}
            </div>
          </section>
          <label className="settings-row settings-assistant">
            <span>
              <span className="font-semibold">Ask AI</span>
              <span className="settings-description" id={aiDescriptionId}>Hiding it keeps your conversations.</span>
            </span>
            <SettingsSwitch checked={aiEnabled} onChange={setAiEnabled} label="Ask AI" descriptionId={aiDescriptionId} />
          </label>
        </div>
      </div>
      <SyncSettings />
    </PreferencesDialog>
  );
}
