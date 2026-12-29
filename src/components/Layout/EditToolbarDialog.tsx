import { useSettingsStore, TOOLBAR_TOOLS } from '../../store/useSettingsStore';
import { PreferencesDialog, preferenceControl } from '../Common/PreferencesDialog';

export function EditToolbarDialog({ onClose }: { onClose: () => void }) {
  const hidden = useSettingsStore((state) => state.hiddenToolbarTools);
  const setToolVisible = useSettingsStore((state) => state.setToolbarToolVisible);
  const resetTools = useSettingsStore((state) => state.resetToolbarTools);

  return (
    <PreferencesDialog title="Edit Toolbar" onClose={onClose} compact>
      <fieldset className="settings-group">
        <legend className="sr-only">Visible tools</legend>
        {TOOLBAR_TOOLS.map(([id, label]) => (
          <label key={id} className="settings-row cursor-pointer">
            <span>{label}</span>
            <span className="settings-switch">
              <input
                type="checkbox"
                checked={!hidden.includes(id)}
                onChange={(event) => setToolVisible(id, event.target.checked)}
              />
              <span aria-hidden="true" />
            </span>
          </label>
        ))}
      </fieldset>
      <div className="mt-4 flex items-center justify-between gap-3">
        <button
          type="button"
          className={`${preferenceControl} text-xs disabled:opacity-40`}
          disabled={!hidden.length}
          onClick={resetTools}
        >
          Restore default tools
        </button>
        <form method="dialog">
          <button className="app-action rounded-md px-3 py-1.5 text-xs font-medium">Done</button>
        </form>
      </div>
    </PreferencesDialog>
  );
}
