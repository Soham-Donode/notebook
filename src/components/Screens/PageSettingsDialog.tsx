import { useNotesStore } from '../../store/useNotesStore';
import {
  DEFAULT_A4_CONFIG,
  DEFAULT_PAGE_SETTINGS,
  type A4Orientation,
  type A4PageStyle,
  type PageSettings,
  type Section,
} from '../../types';
import {
  A4_PAGE_STYLE_OPTIONS,
  getResolvedA4Config,
  getResolvedA4Pages,
} from '../../utils/a4Pages';
import { A4PaperStyleThumbnail } from '../Canvas/A4PagePattern';
import { PreferencesDialog, preferenceControl } from '../Common/PreferencesDialog';

const A4_BG_PRESETS = [
  { label: 'White', value: '#ffffff' },
  { label: 'Cream', value: '#fbf7ec' },
  { label: 'Slate', value: '#f4f7fb' },
  { label: 'Ivory', value: '#f8f2e8' },
  { label: 'Charcoal', value: '#111827' },
];

export function PageSettingsDialog({
  section,
  notebookId,
  onChange,
  onClose,
}: {
  section: Section;
  notebookId?: string;
  onChange: (settings: Partial<PageSettings>) => void;
  onClose: () => void;
}) {
  const updateA4Config = useNotesStore((s) => s.updateA4Config);
  const updateA4PageMeta = useNotesStore((s) => s.updateA4PageMeta);

  if (section.kind === 'a4-pages') {
    const config = getResolvedA4Config(section);
    const pages = getResolvedA4Pages(section);
    const activeIdx = Math.max(
      0,
      pages.findIndex((p) => p.id === section.activePageId)
    );
    const activePage = pages[activeIdx] ?? pages[0];
    const resolvedStyle = activePage?.pageStyle ?? config.pageStyle ?? 'blank';
    const currentBg =
      activePage?.backgroundColor || (resolvedStyle === 'realistic' ? '#faf6ed' : '#ffffff');

    const applyConfig = (patch: Partial<typeof config>) => {
      if (!notebookId) return;
      updateA4Config(notebookId, section.id, patch);
    };

    const applyPageMeta = (patch: {
      backgroundColor?: string;
      orientation?: A4Orientation;
      pageStyle?: A4PageStyle;
    }) => {
      if (!notebookId) return;
      updateA4PageMeta(notebookId, section.id, activeIdx, patch);
    };

    return (
      <PreferencesDialog
        title="A4 Page Settings"
        subtitle={`${section.name} · ${pages.length} page${pages.length === 1 ? '' : 's'}`}
        compact
        className="folder-editor-dialog"
        onClose={onClose}
      >
        <div className="folder-editor-form space-y-4">
          <div className="space-y-3">
            <label className="flex items-center justify-between gap-4 text-sm font-medium">
              <span>Document orientation</span>
              <select
                className={preferenceControl}
                value={config.orientation}
                onChange={(e) => applyConfig({ orientation: e.target.value as A4Orientation })}
              >
                <option value="portrait">Portrait (210 × 297 mm)</option>
                <option value="landscape">Landscape (297 × 210 mm)</option>
              </select>
            </label>

            <div>
              <span className="mb-2 block text-sm font-medium">Document paper style</span>
              <div className="grid grid-cols-5 gap-1.5">
                {A4_PAGE_STYLE_OPTIONS.map((opt) => {
                  const active = (config.pageStyle ?? 'blank') === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => applyConfig({ pageStyle: opt.id })}
                      title={opt.description}
                      className={`group flex flex-col items-center gap-1 rounded-lg border px-1 py-1.5 text-center transition cursor-pointer ${
                        active
                          ? 'border-neutral-800 dark:border-neutral-200 bg-black/[0.045] dark:bg-white/[0.09] shadow-xs'
                          : 'border-[var(--ui-line)] hover:border-black/25 dark:hover:border-white/25'
                      }`}
                    >
                      <div className="flex h-10 w-full items-center justify-center">
                        <A4PaperStyleThumbnail
                          styleId={opt.id}
                          orientation={config.orientation}
                          className={`${config.orientation === 'landscape' ? 'w-10 h-8' : 'w-8 h-10'} shrink-0`}
                        />
                      </div>
                      <span className="text-[10.5px] font-medium leading-tight truncate max-w-full">
                        {opt.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <label className="flex items-center justify-between gap-4 text-sm font-medium cursor-pointer">
              <span>Show page numbers</span>
              <input
                type="checkbox"
                checked={config.showPageNumbers}
                onChange={(e) => applyConfig({ showPageNumbers: e.target.checked })}
                className="h-4 w-4 rounded accent-neutral-900 dark:accent-white cursor-pointer"
              />
            </label>
          </div>

          {/* Current Page specific settings */}
          <div className="border-t border-[var(--ui-line)] pt-3 space-y-2.5">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ui-muted)]">
              Page {activeIdx + 1} appearance
            </div>

            <label className="flex items-center justify-between gap-4 text-sm font-medium">
              <span>Page orientation</span>
              <select
                className={preferenceControl}
                value={activePage?.orientation ?? 'inherit'}
                onChange={(e) => {
                  const val = e.target.value;
                  applyPageMeta({
                    orientation: val === 'inherit' ? undefined : (val as A4Orientation),
                  });
                }}
              >
                <option value="inherit">Match document ({config.orientation})</option>
                <option value="portrait">Portrait</option>
                <option value="landscape">Landscape</option>
              </select>
            </label>

            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <span className="text-sm font-medium">Page style</span>
                {activePage?.pageStyle && (
                  <button
                    type="button"
                    onClick={() => applyPageMeta({ pageStyle: undefined })}
                    className="text-[11px] font-medium text-[var(--ui-muted)] hover:text-neutral-900 dark:hover:text-neutral-100 underline underline-offset-2 cursor-pointer"
                  >
                    Match document
                  </button>
                )}
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {A4_PAGE_STYLE_OPTIONS.map((opt) => {
                  const effective = activePage?.pageStyle ?? config.pageStyle ?? 'blank';
                  const active = effective === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => applyPageMeta({ pageStyle: opt.id })}
                      title={opt.description}
                      className={`group flex flex-col items-center gap-1 rounded-lg border px-1 py-1.5 text-center transition cursor-pointer ${
                        active
                          ? 'border-neutral-800 dark:border-neutral-200 bg-black/[0.045] dark:bg-white/[0.09] shadow-xs'
                          : 'border-[var(--ui-line)] hover:border-black/25 dark:hover:border-white/25'
                      }`}
                    >
                      <div className="flex h-10 w-full items-center justify-center">
                        <A4PaperStyleThumbnail
                          styleId={opt.id}
                          orientation={activePage?.orientation ?? config.orientation}
                          className={`${
                            (activePage?.orientation ?? config.orientation) === 'landscape'
                              ? 'w-10 h-8'
                              : 'w-8 h-10'
                          } shrink-0`}
                        />
                      </div>
                      <span className="text-[10.5px] font-medium leading-tight truncate max-w-full">
                        {opt.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="flex items-center justify-between gap-3">
              <span className="text-sm font-medium">Page background</span>
              <div className="flex items-center gap-1.5">
                {A4_BG_PRESETS.map((bg) => {
                  const active = currentBg.toLowerCase() === bg.value.toLowerCase();
                  return (
                    <button
                      key={bg.value}
                      type="button"
                      title={bg.label}
                      onClick={() => applyPageMeta({ backgroundColor: bg.value })}
                      className={`w-6 h-6 rounded-full border cursor-pointer transition hover:scale-110 ${
                        active
                          ? 'ring-2 ring-neutral-900 dark:ring-white ring-offset-1 dark:ring-offset-[#1f2125]'
                          : 'border-black/15 dark:border-white/20'
                      }`}
                      style={{ backgroundColor: bg.value }}
                    />
                  );
                })}
                <input
                  type="color"
                  value={currentBg}
                  title="Custom page color"
                  onChange={(e) => applyPageMeta({ backgroundColor: e.target.value })}
                  className="w-6 h-6 rounded-md border-0 bg-transparent cursor-pointer p-0"
                />
              </div>
            </div>
          </div>

          <div className="folder-editor-actions">
            <button
              type="button"
              className="folder-editor-ungroup app-control"
              onClick={() => {
                applyConfig(DEFAULT_A4_CONFIG);
                applyPageMeta({
                  backgroundColor: undefined,
                  orientation: undefined,
                  pageStyle: undefined,
                });
              }}
            >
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

  const { grid, paper } = { ...DEFAULT_PAGE_SETTINGS, ...section.settings };
  return (
    <PreferencesDialog
      title="Page Settings"
      subtitle={`${section.name} · Settings apply only to this section`}
      compact
      className="folder-editor-dialog"
      onClose={onClose}
    >
      <div className="folder-editor-form">
        <div className="space-y-3">
          <label className="flex items-center justify-between gap-4 text-sm font-medium">
            <span>Canvas grid</span>
            <select
              className={preferenceControl}
              value={grid}
              onChange={(event) => onChange({ grid: event.target.value as PageSettings['grid'] })}
            >
              <option value="default">Use app default</option>
              <option value="show">Show</option>
              <option value="hide">Hide</option>
            </select>
          </label>
          <label className="flex items-center justify-between gap-4 text-sm font-medium">
            <span>Paper tone</span>
            <select
              className={preferenceControl}
              value={paper}
              onChange={(event) => onChange({ paper: event.target.value as PageSettings['paper'] })}
            >
              <option value="neutral">Neutral</option>
              <option value="warm">Warm</option>
              <option value="cool">Cool</option>
            </select>
          </label>
        </div>
        <div className="folder-editor-actions">
          <button
            type="button"
            className="folder-editor-ungroup app-control disabled:opacity-40"
            disabled={grid === 'default' && paper === 'neutral'}
            onClick={() => onChange(DEFAULT_PAGE_SETTINGS)}
          >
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
