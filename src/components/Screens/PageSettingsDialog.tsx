import { DEFAULT_PAGE_SETTINGS, type PageSettings, type Section } from '../../types';
import { PreferencesDialog, preferenceControl } from '../Common/PreferencesDialog';

export function PageSettingsDialog({ section, onChange, onClose }: {
  section: Section;
  onChange: (settings: Partial<PageSettings>) => void;
  onClose: () => void;
}) {
  const { grid, paper } = { ...DEFAULT_PAGE_SETTINGS, ...section.settings };
  return (
    <PreferencesDialog title="Page Settings" subtitle={`${section.name} · Settings apply only to this section`}
      compact className="folder-editor-dialog" onClose={onClose}>
      <div className="folder-editor-form">
        <div className="space-y-3">
          <label className="flex items-center justify-between gap-4 text-sm font-medium">
            <span>Canvas grid</span>
            <select className={preferenceControl} value={grid}
              onChange={(event) => onChange({ grid: event.target.value as PageSettings['grid'] })}>
              <option value="default">Use app default</option>
              <option value="show">Show</option>
              <option value="hide">Hide</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-4 text-sm font-medium">
            <span>Paper tone</span>
            <select className={preferenceControl} value={paper}
              onChange={(event) => onChange({ paper: event.target.value as PageSettings['paper'] })}>
              <option value="neutral">Neutral</option>
              <option value="warm">Warm</option>
              <option value="cool">Cool</option>
            </select>
          </label>
        </div>
        <div className="folder-editor-actions">
          <button type="button" className="folder-editor-ungroup app-control disabled:opacity-40"
            disabled={grid === 'default' && paper === 'neutral'}
            onClick={() => onChange(DEFAULT_PAGE_SETTINGS)}>
            Reset defaults
          </button>
          <button type="button" className="folder-editor-save" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </PreferencesDialog>
  );
}
