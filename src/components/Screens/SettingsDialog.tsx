import { PreferencesDialog, preferenceControl as selectClass } from '../Common/PreferencesDialog';
import { useSettingsStore, shortcutKeys, formatShortcut, type ShortcutAction } from '../../store/useSettingsStore';
import { useThemeStore, type ThemePreference } from '../../store/useThemeStore';
import { useUiStore } from '../../store/useUiStore';

const shortcutLabels: Record<ShortcutAction, string> = {
  search: 'Search workspace',
  library: 'Return to library',
  sidebar: 'Toggle sidebar',
};

export function SettingsDialog({ onClose }: { onClose: () => void }) {
  const preference = useThemeStore((state) => state.preference);
  const setTheme = useThemeStore((state) => state.setTheme);
  const { showCanvasGrid, setShowCanvasGrid, aiEnabled, setAiEnabled, shortcuts, setShortcut, resetShortcuts } = useSettingsStore();
  const textDefaults = useUiStore((state) => state.textDefaults);
  const setTextDefaults = useUiStore((state) => state.setTextDefaults);

  return (
    <PreferencesDialog title="App Settings" subtitle="Defaults for Notebook on this device" onClose={onClose}>
        <section className="space-y-2" aria-label="Appearance and canvas">
          <label className="flex items-center justify-between gap-3">
            Appearance
            <select className={selectClass} value={preference} onChange={(event) => setTheme(event.target.value as ThemePreference)}>
              <option value="system">System</option>
              <option value="light">Light</option>
              <option value="dark">Dark</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-3 py-1">
            Show canvas grid by default
            <input type="checkbox" checked={showCanvasGrid} onChange={(event) => setShowCanvasGrid(event.target.checked)} />
          </label>
        </section>
        <section className="border-t border-black/10 pt-4 dark:border-white/10" aria-label="AI features">
          <label className="flex items-center justify-between gap-4">
            <span>
              <span className="block font-semibold">Enable Ask AI</span>
              <span className="mt-1 block text-xs text-gray-600 dark:text-gray-400">
                Show Ask and allow requests. Turning it off keeps your existing conversations.
              </span>
            </span>
            <input type="checkbox" role="switch" aria-label="Enable Ask AI" checked={aiEnabled}
              onChange={(event) => setAiEnabled(event.target.checked)} />
          </label>
        </section>
        <section className="space-y-2 border-t border-black/10 pt-4 dark:border-white/10" aria-labelledby="settings-typography">
          <h3 id="settings-typography" className="font-semibold">New notes</h3>
          <label className="flex items-center justify-between gap-3">
            Font size
            <select className={selectClass} value={textDefaults.fontSize}
              onChange={(event) => setTextDefaults({ fontSize: Number(event.target.value) })}>
              {[...new Set([14, 16, 18, 24, 32, 48, textDefaults.fontSize])].sort((a, b) => a - b).map((size) => (
                <option key={size} value={size}>{size} px</option>
              ))}
            </select>
          </label>
          <label className="flex items-center justify-between gap-3 py-1">
            Start in bold
            <input type="checkbox" checked={textDefaults.isBold}
              onChange={(event) => setTextDefaults({ isBold: event.target.checked })} />
          </label>
        </section>
        <section className="space-y-2 border-t border-black/10 pt-4 dark:border-white/10" aria-labelledby="settings-shortcuts">
          <div className="flex items-center justify-between">
            <h3 id="settings-shortcuts" className="font-semibold">Keyboard shortcuts</h3>
            <button type="button" className="text-xs underline underline-offset-2" onClick={resetShortcuts}>Reset defaults</button>
          </div>
          {Object.entries(shortcutLabels).map(([id, label]) => {
            const action = id as ShortcutAction;
            return (
              <label key={action} className="flex items-center justify-between gap-3">
                {label}
                <select className={selectClass} value={shortcuts[action]}
                  onChange={(event) => setShortcut(action, event.target.value)}>
                  {shortcutKeys.map((key) => (
                    <option key={key} value={key} disabled={key !== shortcuts[action] && Object.values(shortcuts).includes(key)}>
                      {formatShortcut(key)}
                    </option>
                  ))}
                </select>
              </label>
            );
          })}
        </section>
    </PreferencesDialog>
  );
}
