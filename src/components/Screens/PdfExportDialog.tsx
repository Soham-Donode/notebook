import { useCallback, useEffect, useRef, useState, type FC } from 'react';
import { Check, FileText, Loader2, X } from '../Common/Icons';
import {
  PdfExportCancelled,
  exportSectionToPdf,
  type PdfExportProgress,
  type PdfOrientation,
  type PdfPaperSize,
} from '../../utils/exportPdf';
import { exportA4SectionToPdf } from '../../utils/exportA4Pdf';
import { exportMarkdownSectionToPdf } from '../../utils/exportMarkdownPdf';
import { getNotebookFolderName, sanitizeFolderName } from '../../services/storageService';
import { useNotesStore } from '../../store/useNotesStore';
import {
  getResolvedA4Config,
  getResolvedA4Pages,
  parsePageRangeInput,
} from '../../utils/a4Pages';
import type { CanvasElement, Section } from '../../types';

interface PdfExportDialogProps {
  isOpen: boolean;
  onClose: () => void;
  section?: Section;
  elements: CanvasElement[];
  notebookName: string;
  sectionName: string;
  onExported: (pages: number) => void;
}

type A4ExportScope = 'all' | 'current' | 'range';

type View = 'options' | 'working' | 'error';

const PAPER_OPTIONS: Array<{ value: PdfPaperSize; label: string; hint: string }> = [
  { value: 'a4', label: 'A4', hint: '210 × 297 mm' },
  { value: 'letter', label: 'Letter', hint: '8.5 × 11 in' },
];

const ORIENTATION_OPTIONS: Array<{ value: PdfOrientation; label: string }> = [
  { value: 'auto', label: 'Auto' },
  { value: 'portrait', label: 'Portrait' },
  { value: 'landscape', label: 'Landscape' },
];

const BACKGROUND_OPTIONS: Array<{ value: string; label: string }> = [
  { value: '#ffffff', label: 'White' },
  { value: '#fbf7ec', label: 'Cream' },
  { value: '#f1f5f9', label: 'Slate' },
  { value: '#eef4ff', label: 'Blue' },
  { value: '#111827', label: 'Charcoal' },
];

const Segmented: FC<{
  options: Array<{ value: string; label: string; hint?: string }>;
  value: string;
  onChange: (value: string) => void;
}> = ({ options, value, onChange }) => (
  <div className="flex gap-1 p-1 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] border border-black/[0.05] dark:border-white/[0.08]">
    {options.map((option) => {
      const active = option.value === value;
      return (
        <button
          key={option.value}
          type="button"
          onClick={() => onChange(option.value)}
          className={`flex-1 px-3 py-2 rounded-lg text-xs font-medium transition cursor-pointer ${
            active
              ? 'bg-white dark:bg-[#3a3a3a] text-gray-900 dark:text-gray-100 shadow-sm'
              : 'text-gray-500 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
          }`}
        >
          <span className="block leading-tight">{option.label}</span>
          {option.hint && (
            <span className="block text-[9px] font-normal text-gray-400 dark:text-gray-500 mt-0.5">
              {option.hint}
            </span>
          )}
        </button>
      );
    })}
  </div>
);

const Toggle: FC<{
  checked: boolean;
  onChange: (value: boolean) => void;
  label: string;
  description: string;
}> = ({ checked, onChange, label, description }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className="w-full flex items-center justify-between gap-4 px-3 py-2.5 rounded-xl hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition cursor-pointer text-left"
  >
    <span className="min-w-0">
      <span className="block text-xs font-medium text-gray-800 dark:text-gray-200">{label}</span>
      <span className="block text-[10px] text-gray-500 dark:text-gray-400 mt-0.5">{description}</span>
    </span>
    <span
      className={`relative w-9 h-5 rounded-full shrink-0 transition-colors ${
        checked ? 'bg-gray-900 dark:bg-white' : 'bg-gray-300 dark:bg-[#4a4a4a]'
      }`}
    >
      <span
        className={`absolute top-0.5 w-4 h-4 rounded-full bg-white dark:bg-[#1e1e1e] shadow-sm transition-transform flex items-center justify-center ${
          checked ? 'translate-x-[18px]' : 'translate-x-0.5'
        }`}
      >
        {checked && <Check size={10} className="text-gray-900 dark:text-white" />}
      </span>
    </span>
  </button>
);

export const PdfExportDialog: FC<PdfExportDialogProps> = ({
  isOpen,
  onClose,
  section,
  elements,
  notebookName,
  sectionName,
  onExported,
}) => {
  const isA4Section = section?.kind === 'a4-pages';
  const isMarkdownSection = section?.kind === 'markdown';
  const a4Pages = isA4Section ? getResolvedA4Pages(section) : [];
  const a4Config = isA4Section ? getResolvedA4Config(section) : null;
  const activePageNum = isA4Section
    ? Math.max(1, a4Pages.findIndex((p) => p.id === section?.activePageId) + 1)
    : 1;

  const [view, setView] = useState<View>('options');
  const [paper, setPaper] = useState<PdfPaperSize>('a4');
  const [orientation, setOrientation] = useState<PdfOrientation>('auto');
  const [backgroundColor, setBackgroundColor] = useState('#ffffff');
  const [includePageNumbers, setIncludePageNumbers] = useState(true);
  const [includeHeader, setIncludeHeader] = useState(true);
  const [a4Scope, setA4Scope] = useState<A4ExportScope>('all');
  const [rangeText, setRangeText] = useState('1');
  const [progress, setProgress] = useState<PdfExportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (isOpen) {
      setView('options');
      setProgress(null);
      setError(null);
      setA4Scope('all');
      setRangeText(a4Pages.length > 1 ? `1-${a4Pages.length}` : '1');
      if (isA4Section && a4Config) {
        setIncludePageNumbers(a4Config.showPageNumbers);
      } else {
        setIncludePageNumbers(true);
      }
    }
  }, [isOpen, isA4Section, a4Pages.length, a4Config?.showPageNumbers]);

  // Never leave a detached render loop behind when the dialog unmounts.
  useEffect(() => () => abortRef.current?.abort(), []);

  const handleClose = useCallback(() => {
    const controller = abortRef.current;
    abortRef.current = null;
    controller?.abort();
    onClose();
  }, [onClose]);

  const parsedRange = isA4Section
    ? a4Scope === 'all'
      ? a4Pages.map((_, i) => i + 1)
      : a4Scope === 'current'
      ? [activePageNum]
      : parsePageRangeInput(rangeText, a4Pages.length)
    : [];

  const startExport = useCallback(async () => {
    if (abortRef.current) return;
    if (!isA4Section && !isMarkdownSection && elements.length === 0) {
      setError('This section is empty — add a note or import a page first.');
      setView('error');
      return;
    }
    if (isA4Section && (!parsedRange || parsedRange.length === 0)) {
      setError(`Enter a valid page range between 1 and ${a4Pages.length} (e.g. 1-3, 5).`);
      setView('error');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setView('working');
    setError(null);
    setProgress({ phase: 'preparing', done: 0, total: 1, message: 'Preparing export…' });

    try {
      const activeNb = section
        ? useNotesStore.getState().notebooks.find((n) => n.sections.some((s) => s.id === section.id))
        : undefined;
      const result =
        isMarkdownSection && section
          ? await exportMarkdownSectionToPdf(
              section,
              notebookName,
              activeNb ? getNotebookFolderName(activeNb) : sanitizeFolderName(notebookName),
              {
                paper,
                includePageNumbers,
                includeHeader,
                signal: controller.signal,
                onProgress: setProgress,
              }
            )
          : isA4Section && section
          ? await exportA4SectionToPdf(section, notebookName, {
              pageNumbers: parsedRange ?? undefined,
              includePageNumbers,
              signal: controller.signal,
              onProgress: setProgress,
            })
          : await exportSectionToPdf(elements, notebookName, sectionName, {
              paper,
              orientation,
              backgroundColor,
              includePageNumbers,
              includeHeader,
              signal: controller.signal,
              onProgress: setProgress,
            });

      if (!result.saved) {
        // The native save dialog was dismissed — go back to the options.
        setView('options');
        setProgress(null);
        return;
      }

      onExported(result.pages);
      onClose();
    } catch (err) {
      if (err instanceof PdfExportCancelled) {
        setView('options');
        setProgress(null);
        return;
      }
      setError(err instanceof Error ? err.message : 'Something went wrong while exporting.');
      setView('error');
    } finally {
      abortRef.current = null;
    }
  }, [
    isA4Section,
    isMarkdownSection,
    section,
    parsedRange,
    a4Pages.length,
    elements,
    notebookName,
    sectionName,
    paper,
    orientation,
    backgroundColor,
    includePageNumbers,
    includeHeader,
    onExported,
    onClose,
  ]);

  const handleKeyDown = (event: globalThis.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      handleClose();
      return;
    }

    if (event.key !== 'Enter') return;

    // Never hijack Enter while a control has focus: buttons and toggles must
    // keep their native activation behaviour.
    const target = event.target as HTMLElement | null;
    if (target?.closest('button, input, textarea, select, a')) return;

    if (view === 'options') {
      event.preventDefault();
      void startExport();
    } else if (view === 'error') {
      event.preventDefault();
      setView('options');
    }
  };

  const keyHandlerRef = useRef(handleKeyDown);
  keyHandlerRef.current = handleKeyDown;

  useEffect(() => {
    if (!isOpen) return;
    const listener = (event: KeyboardEvent) => keyHandlerRef.current(event);
    window.addEventListener('keydown', listener);
    return () => window.removeEventListener('keydown', listener);
  }, [isOpen]);

  if (!isOpen) return null;

  const totalSteps = progress?.total ?? 1;
  const doneSteps = progress?.done ?? 0;
  const percent =
    view === 'working'
      ? Math.min(100, Math.round((doneSteps / Math.max(1, totalSteps)) * 100))
      : 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onClick={view === 'working' ? undefined : handleClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-export-title"
        className="app-sheet flex max-h-full w-full max-w-[460px] flex-col overflow-y-auto rounded-xl p-6 no-drag"
        onClick={(event) => event.stopPropagation()}
      >
        <div className="flex items-start justify-between mb-6">
          <div className="flex items-center gap-3.5">
            <div className="app-selected flex size-9 shrink-0 items-center justify-center rounded-lg">
              <FileText size={17} />
            </div>
            <div className="min-w-0">
              <h2
                id="pdf-export-title"
                className="text-xl font-semibold tracking-tight text-gray-900 dark:text-gray-100"
              >
                Export as PDF
              </h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">
                {sectionName || 'Untitled section'} ·{' '}
                {isA4Section
                  ? `${a4Pages.length} A4 page${a4Pages.length === 1 ? '' : 's'}`
                  : `${elements.length} item${elements.length === 1 ? '' : 's'}`}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={handleClose}
            className="w-8 h-8 rounded-full flex items-center justify-center text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-white/10 transition cursor-pointer shrink-0"
            aria-label="Close"
          >
            <X size={18} />
          </button>
        </div>

        {view === 'options' && (
          <>
            {isA4Section ? (
              <div className="space-y-4">
                <div>
                  <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-1.5">
                    Pages to export
                  </p>
                  <Segmented
                    options={[
                      { value: 'all', label: `All Pages`, hint: `1–${a4Pages.length}` },
                      { value: 'current', label: `Page ${activePageNum}`, hint: 'Current' },
                      { value: 'range', label: 'Range', hint: 'Custom' },
                    ]}
                    value={a4Scope}
                    onChange={(v) => setA4Scope(v as A4ExportScope)}
                  />
                </div>

                {a4Scope === 'range' && (
                  <div>
                    <label className="block">
                      <span className="text-[11px] font-medium text-gray-600 dark:text-gray-300">
                        Page numbers or ranges
                      </span>
                      <input
                        type="text"
                        value={rangeText}
                        onChange={(e) => setRangeText(e.target.value)}
                        placeholder={a4Pages.length > 1 ? `1-${a4Pages.length}` : '1'}
                        className="mt-1.5 h-9 w-full rounded-lg border border-[var(--ui-line)] bg-[var(--ui-fill)] px-3 text-xs text-gray-900 dark:text-gray-100 focus:border-neutral-400 focus:outline-none"
                      />
                    </label>
                    <p
                      className={`mt-1 text-[10.5px] ${
                        parsedRange
                          ? 'text-gray-500 dark:text-gray-400'
                          : 'text-red-600 dark:text-red-400'
                      }`}
                    >
                      {parsedRange
                        ? `${parsedRange.length} page${parsedRange.length === 1 ? '' : 's'} selected (${parsedRange.join(', ')})`
                        : `Enter numbers 1–${a4Pages.length}, e.g. 1-3, 5`}
                    </p>
                  </div>
                )}

                <div className="-mx-1.5 rounded-2xl bg-black/[0.02] dark:bg-white/[0.03] border border-black/[0.04] dark:border-white/[0.06] p-1">
                  <Toggle
                    checked={includePageNumbers}
                    onChange={setIncludePageNumbers}
                    label="Page numbers"
                    description="Include page numbering in the bottom margin"
                  />
                </div>

                <p className="text-[10.5px] leading-relaxed text-gray-400 dark:text-gray-500 px-1">
                  Exports each A4 page cleanly at physical 210 × 297 mm dimensions with vector
                  graphics, selectable text, and zero editor chrome or page gaps.
                </p>
              </div>
            ) : (
            <div className="space-y-4">
              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-1.5">
                  Paper size
                </p>
                <Segmented
                  options={PAPER_OPTIONS}
                  value={paper}
                  onChange={(value) => setPaper(value as PdfPaperSize)}
                />
              </div>

              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-1.5">
                  Orientation
                </p>
                <Segmented
                  options={ORIENTATION_OPTIONS}
                  value={orientation}
                  onChange={(value) => setOrientation(value as PdfOrientation)}
                />
              </div>

              <div>
                <p className="text-[11px] font-medium uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-1.5">
                  Background
                </p>
                <div className="flex items-center gap-2">
                  {BACKGROUND_OPTIONS.map((option) => {
                    const active = backgroundColor.toLowerCase() === option.value;
                    return (
                      <button
                        key={option.value}
                        type="button"
                        title={option.label}
                        aria-label={option.label}
                        aria-pressed={active}
                        onClick={() => setBackgroundColor(option.value)}
                        className={`w-8 h-8 rounded-lg border cursor-pointer transition ${
                          active
                            ? 'ring-2 ring-offset-2 ring-gray-900 dark:ring-white dark:ring-offset-[#262626] border-transparent'
                            : 'border-black/10 dark:border-white/15 hover:scale-105'
                        }`}
                        style={{ backgroundColor: option.value }}
                      />
                    );
                  })}

                  <label className="ml-auto flex items-center gap-2 cursor-pointer">
                    <span className="text-[10px] font-medium text-gray-500 dark:text-gray-400">
                      Custom
                    </span>
                    <span
                      className="relative w-8 h-8 rounded-lg overflow-hidden border border-black/10 dark:border-white/15"
                      style={{ backgroundColor }}
                    >
                      <input
                        type="color"
                        value={backgroundColor}
                        onChange={(event) => setBackgroundColor(event.target.value)}
                        className="absolute inset-0 w-full h-full opacity-0 cursor-pointer"
                        aria-label="Custom background colour"
                      />
                    </span>
                  </label>
                </div>
              </div>

              <div className="-mx-1.5 rounded-2xl bg-black/[0.02] dark:bg-white/[0.03] border border-black/[0.04] dark:border-white/[0.06] p-1">
                <Toggle
                  checked={includeHeader}
                  onChange={setIncludeHeader}
                  label="Notebook & section title"
                  description="Small caption and rule above the content"
                />
                <Toggle
                  checked={includePageNumbers}
                  onChange={setIncludePageNumbers}
                  label="Page numbers"
                  description="Numbered footer on every page"
                />
              </div>

              <p className="text-[10px] leading-relaxed text-gray-400 dark:text-gray-500 px-1">
                The whole board is captured as one rectangle, fitted to the page width and cut
                into horizontal strips from top to bottom. Each strip becomes one page.
              </p>
            </div>
            )}

            <div className="flex items-center justify-end gap-2 mt-6">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-xl text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isA4Section && (!parsedRange || parsedRange.length === 0)}
                onClick={() => void startExport()}
                  className="app-action rounded-md px-5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                Export PDF
              </button>
            </div>
          </>
        )}

        {view === 'working' && (
          <div className="py-2">
            <div className="flex items-center gap-2 text-xs font-medium text-gray-700 dark:text-gray-200">
              <Loader2 size={14} className="animate-spin text-gray-400" />
              <span>{progress?.message || 'Exporting…'}</span>
            </div>

            <div className="mt-4 h-1.5 rounded-full bg-black/[0.07] dark:bg-white/[0.1] overflow-hidden">
              <div
                className="h-full rounded-full bg-gray-900 dark:bg-white transition-[width] duration-200 ease-out"
                style={{ width: `${percent}%` }}
              />
            </div>

            <div className="mt-2 flex items-center justify-between text-[10px] text-gray-400 dark:text-gray-500 font-mono">
              <span>
                {progress?.phase === 'saving'
                  ? 'Writing file'
                  : progress?.phase === 'preparing'
                  ? 'Preparing'
                  : 'Rendering'}
              </span>
              <span>{percent}%</span>
            </div>

            <div className="flex justify-end mt-6">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-xl text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
              >
                Cancel export
              </button>
            </div>
          </div>
        )}

        {view === 'error' && (
          <>
            <div className="rounded-2xl border border-red-500/20 bg-red-500/[0.06] px-4 py-3.5">
              <p className="text-xs font-medium text-red-600 dark:text-red-400">{error}</p>
            </div>
            <div className="flex items-center justify-end gap-2 mt-6">
              <button
                type="button"
                onClick={handleClose}
                className="px-4 py-2 rounded-xl text-xs font-medium text-gray-600 dark:text-gray-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => setView('options')}
                className="px-5 py-2 rounded-xl text-xs font-semibold text-white dark:text-gray-900 bg-gray-900 dark:bg-white hover:bg-black dark:hover:bg-gray-200 transition cursor-pointer shadow-sm active:scale-[0.98]"
              >
                Back
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
