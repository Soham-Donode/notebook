import type { ComponentPropsWithoutRef } from 'react';
import { ChevronDown } from 'lucide-react';
import { PreferencesDialog } from '../Common/PreferencesDialog';
import { useSettingsStore, shortcutKeys, formatShortcut, type ShortcutAction } from '../../store/useSettingsStore';
import { useThemeStore, type ThemePreference } from '../../store/useThemeStore';
import { useUiStore } from '../../store/useUiStore';

const shortcutLabels: Record<ShortcutAction, string> = {
  search: 'Search workspace',
  library: 'Return to library',
  sidebar: 'Toggle sidebar',
};

function SettingsSelect(props: ComponentPropsWithoutRef<'select'>) {
  return (
    <span className="settings-select">
      <select {...props} />
      <ChevronDown size={13} aria-hidden="true" />
    </span>
  );
}

function SettingsSwitch({ id, checked, onChange, descriptionId }: {
  id?: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  descriptionId?: string;
}) {
  return (
    <span className="settings-switch">
      <input id={id} type="checkbox" role="switch" checked={checked} aria-describedby={descriptionId}
        onChange={(event) => onChange(event.target.checked)} />
      <span aria-hidden="true" />
    </span>
  );
}

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const preference = useThemeStore((state) => state.preference);
  const setTheme = useThemeStore((state) => state.setTheme);
  const { showCanvasGrid, setShowCanvasGrid, aiEnabled, setAiEnabled, shortcuts, setShortcut, resetShortcuts } = useSettingsStore();
  const textDefaults = useUiStore((state) => state.textDefaults);
  const setTextDefaults = useUiStore((state) => state.setTextDefaults);

  return (
    <PreferencesDialog title="App Settings" compact className="settings-dialog" onClose={onClose}>
      <div className="settings-grid">
        <section aria-labelledby="settings-workspace">
          <h3 className="settings-group-title" id="settings-workspace">Workspace</h3>
          <div className="settings-group">
            <label className="settings-row">
              Appearance
              <SettingsSelect value={preference} onChange={(event) => setTheme(event.target.value as ThemePreference)}>
                <option value="system">System</option>
                <option value="light">Light</option>
                <option value="dark">Dark</option>
              </SettingsSelect>
            </label>
            <label className="settings-row">
              Canvas grid by default
              <SettingsSwitch checked={showCanvasGrid} onChange={setShowCanvasGrid} />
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
        <section className="settings-wide" aria-labelledby="settings-shortcuts">
          <div className="settings-group-heading">
            <h3 className="settings-group-title" id="settings-shortcuts">Keyboard shortcuts</h3>
            <button type="button" className="app-control settings-reset" onClick={resetShortcuts}>Reset defaults</button>
          </div>
          <div className="settings-group">
            {Object.entries(shortcutLabels).map(([id, label]) => {
              const action = id as ShortcutAction;
              return (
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
              );
            })}
          </div>
        </section>
        <div className="settings-wide settings-group">
          <div className="settings-row">
            <div>
              <label htmlFor="settings-ask-ai" className="font-medium">Ask AI</label>
              <p id="settings-ai-description" className="settings-description">
                Turning this off hides Ask AI and keeps your conversations.
              </p>
            </div>
            <SettingsSwitch id="settings-ask-ai" checked={aiEnabled} onChange={setAiEnabled}
              descriptionId="settings-ai-description" />
          </div>
        </div>
      </div>
    </PreferencesDialog>
  );
}
