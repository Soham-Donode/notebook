import { useId } from 'react';
import { useSettingsStore } from '../../store/useSettingsStore';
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
import { Check, RotateCcw, SlidersHorizontal } from '../Common/Icons';
import { PreferencesDialog, preferenceControl } from '../Common/PreferencesDialog';

const A4_BG_PRESETS = [
  { label: 'White', value: '#ffffff' },
  { label: 'Cream', value: '#fbf7ec' },
  { label: 'Slate', value: '#f4f7fb' },
  { label: 'Ivory', value: '#f8f2e8' },
  { label: 'Charcoal', value: '#111827' },
];

interface PageSettingsDialogProps {
  section: Section;
  notebookId?: string;
  onChange: (settings: Partial<PageSettings>) => void;
  onClose: () => void;
}

const GRID_OPTIONS = [
  ['default', 'App default'],
  ['show', 'Show'],
  ['hide', 'Hide'],
] as const;
const PAPER_TONES = [
  ['neutral', 'Neutral'],
  ['warm', 'Warm'],
  ['cool', 'Cool'],
] as const;

export function PageSettingsDialog({
  section,
  notebookId,
  onChange,
  onClose,
}: PageSettingsDialogProps) {
  const updateA4Config = useNotesStore((s) => s.updateA4Config);
  const updateA4PageMeta = useNotesStore((s) => s.updateA4PageMeta);
  const updateMarkdownConfig = useNotesStore((s) => s.updateMarkdownConfig);

  if (section.kind === 'document') {
    const docCfg = section.documentConfig;
    return (
      <PreferencesDialog
        title="Document Info"
        subtitle={`${section.name}`}
        compact
        className="folder-editor-dialog"
        onClose={onClose}
      >
        <div className="space-y-3 text-xs text-[var(--ui-muted)]">
          <div className="rounded-lg border border-[var(--ui-line)] bg-[var(--ui-fill)] px-3 py-2.5 space-y-1">
            <div className="font-semibold text-[var(--ui-ink)]">
              {docCfg?.fileName ?? 'No file attached yet'}
            </div>
            <div>
              {docCfg
                ? `Stored unmodified inside documents/${docCfg.fileName} without conversion to canvas notes.`
                : 'Open the section and drop a PDF, .docx, or .pptx file to view it directly.'}
            </div>
          </div>
        </div>
      </PreferencesDialog>
    );
  }

  if (section.kind === 'markdown') {
    const mdCfg = section.markdownConfig;
    const applyMd = (patch: Partial<NonNullable<typeof section.markdownConfig>>) => {
      if (!notebookId) return;
      updateMarkdownConfig(notebookId, section.id, patch);
    };
    return (
      <PreferencesDialog
        title="Markdown Settings"
        subtitle={`${section.name} · ${mdCfg?.fileName ?? 'note.md'}`}
        compact
        className="folder-editor-dialog"
        onClose={onClose}
      >
        <div className="folder-editor-form space-y-4">
          <div className="space-y-3 text-sm">
            <label className="flex items-center justify-between gap-4 font-medium">
              <span>View mode</span>
              <select
                className={preferenceControl}
                value={mdCfg?.viewMode ?? 'rich'}
                onChange={(e) => applyMd({ viewMode: e.target.value as 'rich' | 'source' | 'split' })}
              >
                <option value="rich">Rich (Notion-style)</option>
                <option value="split">Split (Rich + Source)</option>
                <option value="source">Markdown Source</option>
              </select>
            </label>
            <label className="flex items-center justify-between gap-4 font-medium">
              <span>Page width</span>
              <select
                className={preferenceControl}
                value={mdCfg?.pageWidth ?? 'normal'}
                onChange={(e) => applyMd({ pageWidth: e.target.value as 'normal' | 'wide' })}
              >
                <option value="normal">Normal</option>
                <option value="wide">Wide</option>
              </select>
            </label>
            <label className="flex items-center justify-between gap-4 font-medium">
              <span>Font style</span>
              <select
                className={preferenceControl}
                value={mdCfg?.fontStyle ?? 'sans'}
                onChange={(e) => applyMd({ fontStyle: e.target.value as 'sans' | 'serif' | 'mono' })}
              >
                <option value="sans">Sans-serif</option>
                <option value="serif">Serif</option>
                <option value="mono">Monospace</option>
              </select>
            </label>
            <label className="flex items-center justify-between gap-4 font-medium">
              <span>Show outline panel</span>
              <input
                type="checkbox"
                checked={Boolean(mdCfg?.showOutline)}
                onChange={(e) => applyMd({ showOutline: e.target.checked })}
                className="h-4 w-4 accent-[var(--ui-accent)]"
              />
            </label>
          </div>
          <div className="rounded-lg border border-[var(--ui-line)] bg-[var(--ui-fill)] px-3 py-2 text-xs text-[var(--ui-muted)]">
            Stored strictly as a single pure Markdown file:{' '}
            <span className="font-mono text-[var(--ui-ink)]">notes/{mdCfg?.fileName ?? 'note.md'}</span>
          </div>
        </div>
      </PreferencesDialog>
    );
  }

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
                className="h-4 w-4 rounded accent-[var(--ui-accent)] cursor-pointer"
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

  return <CanvasPageSettings section={section} onChange={onChange} onClose={onClose} />;
}

function CanvasPageSettings({ section, onChange, onClose }: PageSettingsDialogProps) {
  const groupId = useId();
  const appGrid = useSettingsStore(state => state.showCanvasGrid);
  const { grid, paper } = { ...DEFAULT_PAGE_SETTINGS, ...section.settings };
  const showGrid = grid === 'show' || (grid === 'default' && appGrid);

  return (
    <PreferencesDialog
      title="Page Settings"
      subtitle={section.name}
      icon={<SlidersHorizontal size={17} />}
      compact
      className="folder-editor-dialog canvas-settings-dialog"
      onClose={onClose}
    >
      <div className="grid gap-4">
        <fieldset className="min-w-0">
          <legend className="folder-editor-label">Canvas grid</legend>
          <div className="canvas-grid-options">
            {GRID_OPTIONS.map(([value, label]) => (
              <label key={value} className="canvas-grid-choice">
                <input
                  type="radio"
                  className="sr-only"
                  name={`${groupId}-grid`}
                  checked={grid === value}
                  onChange={() => onChange({ grid: value })}
                />
                {label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="min-w-0">
          <legend className="folder-editor-label">Paper tone</legend>
          <div className="grid grid-cols-3 gap-2">
            {PAPER_TONES.map(([value, label]) => (
              <label key={value} className="canvas-tone-choice">
                <input
                  type="radio"
                  className="sr-only"
                  name={`${groupId}-paper`}
                  checked={paper === value}
                  onChange={() => onChange({ paper: value })}
                />
                <span className="canvas-tone-preview" data-tone={value} data-grid={showGrid || undefined}
                  aria-hidden="true" />
                <span className="flex items-center justify-between gap-1">
                  {label}
                  {paper === value && <Check size={13} aria-hidden="true" />}
                </span>
              </label>
            ))}
          </div>
        </fieldset>

        <div className="canvas-settings-footer">
          <button
            type="button"
            className="canvas-settings-reset app-control"
            disabled={grid === 'default' && paper === 'neutral'}
            onClick={() => onChange(DEFAULT_PAGE_SETTINGS)}
          >
            <RotateCcw size={14} aria-hidden="true" />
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
