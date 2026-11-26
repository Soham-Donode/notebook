import { DEFAULT_PAGE_SETTINGS, type PageSettings, type Section } from '../../types';
import { PreferencesDialog, preferenceControl } from '../Common/PreferencesDialog';

export function PageSettingsDialog({ section, onChange, onClose }: {
  section: Section;
  onChange: (settings: Partial<PageSettings>) => void;
  onClose: () => void;
}) {
  const { grid, paper } = { ...DEFAULT_PAGE_SETTINGS, ...section.settings };
  return (
    <PreferencesDialog title="Page Settings" subtitle={`${section.name} · Settings apply only to this section`} onClose={onClose}>
      <label className="flex items-center justify-between gap-4">
        Canvas grid
        <select className={preferenceControl} value={grid}
          onChange={(event) => onChange({ grid: event.target.value as PageSettings['grid'] })}>
          <option value="default">Use app default</option>
          <option value="show">Show</option>
          <option value="hide">Hide</option>
        </select>
      </label>
      <label className="flex items-center justify-between gap-4">
        Paper tone
        <select className={preferenceControl} value={paper}
          onChange={(event) => onChange({ paper: event.target.value as PageSettings['paper'] })}>
          <option value="neutral">Neutral</option>
          <option value="warm">Warm</option>
          <option value="cool">Cool</option>
        </select>
      </label>
      <div className="flex items-center justify-between gap-3 border-t border-black/10 pt-4 dark:border-white/10">
        <p className="text-xs text-gray-600 dark:text-gray-400">Changes save with this page.</p>
        <button type="button" className={`${preferenceControl} disabled:opacity-45`}
          disabled={grid === 'default' && paper === 'neutral'}
          onClick={() => onChange(DEFAULT_PAGE_SETTINGS)}>Reset page settings</button>
      </div>
    </PreferencesDialog>
  );
}
