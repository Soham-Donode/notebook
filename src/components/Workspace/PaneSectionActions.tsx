import { type ChangeEvent, type FC, useEffect, useRef, useState } from 'react';
import {
  Bold,
  ChevronDown,
  Download,
  Link2,
  Moon,
  MoreHorizontal,
  Palette,
  RotateCcw,
  Settings,
  Sun,
  Trash2,
  Type,
} from '../Common/Icons';
import { useNotesStore } from '../../store/useNotesStore';
import { useThemeStore } from '../../store/useThemeStore';
import { useUiStore } from '../../store/useUiStore';
import { backlinkIndex } from '../../utils/backlinkIndex';
import type { CanvasElement, Section, TextElement } from '../../types';

const FONT_FAMILIES = [
  { label: 'Comic Sans MS', value: 'Comic Sans MS, Comic Neue, cursive, sans-serif' },
  { label: 'System', value: 'var(--font-ui)' },
  { label: 'Inter', value: 'Inter, sans-serif' },
  { label: 'Times New Roman', value: 'Times New Roman, serif' },
  { label: 'Fira Code', value: 'Fira Code, monospace' },
];

const FONT_SIZES = [14, 16, 18, 24, 32, 48];

const TEXT_COLORS = [
  { label: 'Default', value: '' },
  { label: 'Red', value: '#EF4444' },
  { label: 'Orange', value: '#F97316' },
  { label: 'Amber', value: '#F59E0B' },
  { label: 'Green', value: '#10B981' },
  { label: 'Blue', value: '#3B82F6' },
  { label: 'Purple', value: '#8B5CF6' },
  { label: 'Pink', value: '#EC4899' },
  { label: 'Gray', value: '#6B7280' },
];

const EMPTY_IDS: string[] = [];

interface PaneSectionActionsProps {
  paneId: string;
  tabId: string;
  notebookId: string;
  section: Section;
  buttonClassName: string;
  onPageSettingsClick: () => void;
  onExportPdfClick: () => void;
}

export const PaneSectionActions: FC<PaneSectionActionsProps> = ({
  paneId,
  tabId,
  notebookId,
  section,
  buttonClassName,
  onPageSettingsClick,
  onExportPdfClick,
}) => {
  const selectedId = useUiStore((s) => s.paneStates[paneId]?.selectedId ?? null);
  const selectedIds = useUiStore((s) => s.paneStates[paneId]?.selectedIds ?? EMPTY_IDS);
  const textDefaults = useUiStore((s) => s.textDefaults);
  const setTextDefaults = useUiStore((s) => s.setTextDefaults);
  const shapeDefaults = useUiStore((s) => s.shapeDefaults);
  const setShapeDefaults = useUiStore((s) => s.setShapeDefaults);

  const theme = useThemeStore((s) => s.theme);
  const toggleTheme = useThemeStore((s) => s.toggleTheme);
  const notebooks = useNotesStore((s) => s.notebooks);
  const isBacklinksOpen = useUiStore((s) => Boolean(s.isBacklinksPanelOpen));
  const toggleBacklinksPanel = useUiStore((s) => s.toggleBacklinksPanel);

  backlinkIndex.syncNotebooks(notebooks);
  const incomingBacklinkCount = backlinkIndex.getIncomingCount(section.id);

  const updateElement = useNotesStore((s) => s.updateElement);
  const resetViewport = useNotesStore((s) => s.resetViewport);
  const clearCanvas = useNotesStore((s) => s.clearCanvas);

  const paneTarget = { paneId, tabId, notebookId, sectionId: section.id };
  const isA4Section = section.kind === 'a4-pages';

  const selectedTextElement = section.elements.find(
    (el) => el.id === selectedId && el.type === 'text'
  ) as TextElement | undefined;

  const selectedShapes = section.elements.filter(
    (el): el is Extract<CanvasElement, { type: 'rect' | 'arrow' }> =>
      (el.id === selectedId || selectedIds.includes(el.id)) &&
      (el.type === 'rect' || el.type === 'arrow')
  );
  const currentShapeColor =
    selectedShapes.length > 0 ? selectedShapes[0].color ?? '' : shapeDefaults.color;

  const currentFontFamily = selectedTextElement?.fontFamily ?? textDefaults.fontFamily;
  const currentFontSize = selectedTextElement?.fontSize ?? textDefaults.fontSize;
  const isBold = selectedTextElement?.isBold ?? textDefaults.isBold;
  const currentTextColor = selectedTextElement?.color ?? textDefaults.color;
  const currentColor = selectedTextElement ? currentTextColor : currentShapeColor;

  const [formatOpen, setFormatOpen] = useState(false);
  const [isColorMenuOpen, setIsColorMenuOpen] = useState(false);
  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const [popoverAnchor, setPopoverAnchor] = useState<{ top: number; right: number }>({
    top: 44,
    right: 12,
  });

  const formatRef = useRef<HTMLDivElement>(null);
  const formatBtnRef = useRef<HTMLButtonElement>(null);
  const formatPopoverRef = useRef<HTMLDivElement>(null);
  const colorMenuRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const menuBtnRef = useRef<HTMLButtonElement>(null);
  const menuPopoverRef = useRef<HTMLDivElement>(null);

  const computeAnchor = (btn: HTMLButtonElement | null) => {
    if (!btn) return { top: 44, right: 12 };
    const rect = btn.getBoundingClientRect();
    return {
      top: Math.min(rect.bottom + 6, window.innerHeight - 240),
      right: Math.max(8, window.innerWidth - rect.right),
    };
  };

  useEffect(() => {
    if (!isMenuOpen && !formatOpen) return;

    const handleClickOutside = (e: MouseEvent) => {
      const targetNode = e.target as Node;
      if (
        menuRef.current &&
        !menuRef.current.contains(targetNode) &&
        !menuPopoverRef.current?.contains(targetNode)
      ) {
        setIsMenuOpen(false);
      }
      if (colorMenuRef.current && !colorMenuRef.current.contains(targetNode)) {
        setIsColorMenuOpen(false);
      }
      if (
        formatRef.current &&
        !formatRef.current.contains(targetNode) &&
        !formatPopoverRef.current?.contains(targetNode)
      ) {
        setFormatOpen(false);
        setIsColorMenuOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      if (isColorMenuOpen) {
        setIsColorMenuOpen(false);
        colorMenuRef.current?.querySelector('button')?.focus();
      } else if (formatOpen) {
        setFormatOpen(false);
        formatBtnRef.current?.focus();
      } else {
        setIsMenuOpen(false);
        menuBtnRef.current?.focus();
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isMenuOpen, isColorMenuOpen, formatOpen]);

  const handleFontChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    setTextDefaults({ fontFamily: val });
    if (selectedTextElement) {
      updateElement(selectedTextElement.id, { fontFamily: val }, true, paneTarget);
    }
  };

  const handleSizeChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const val = Number(e.target.value);
    setTextDefaults({ fontSize: val });
    if (selectedTextElement) {
      updateElement(selectedTextElement.id, { fontSize: val }, true, paneTarget);
    }
  };

  const handleToggleBold = () => {
    if (selectedTextElement) {
      const nextBold = !selectedTextElement.isBold;
      setTextDefaults({ isBold: nextBold });
      updateElement(selectedTextElement.id, { isBold: nextBold }, true, paneTarget);
    } else {
      setTextDefaults({ isBold: !textDefaults.isBold });
    }
  };

  const handleColorSelect = (col: string) => {
    setIsColorMenuOpen(false);

    const targets = section.elements.filter(
      (el) =>
        (el.id === selectedId || selectedIds.includes(el.id)) &&
        (el.type === 'text' || el.type === 'rect' || el.type === 'arrow')
    );

    if (targets.some((el) => el.type === 'text') || targets.length === 0) {
      setTextDefaults({ color: col });
    }
    if (targets.some((el) => el.type === 'rect' || el.type === 'arrow') || targets.length === 0) {
      setShapeDefaults({ color: col });
    }

    targets.forEach((el, index) => {
      updateElement(el.id, { color: col } as Partial<CanvasElement>, index === 0, paneTarget);
    });

    if (selectedTextElement) {
      window.dispatchEvent(
        new CustomEvent('notebook-text-color', {
          detail: { id: selectedTextElement.id, color: col },
        })
      );
    } else {
      window.dispatchEvent(new CustomEvent('notebook-text-color', { detail: { color: col } }));
    }
  };

  const handleClearCanvas = () => {
    setIsMenuOpen(false);
    if (window.confirm('Are you sure you want to clear the entire canvas in this section?')) {
      clearCanvas(paneTarget);
    }
  };

  return (
    <div className="flex shrink-0 items-center gap-0.5">
      <div ref={formatRef} className="relative">
        <button
          ref={formatBtnRef}
          type="button"
          className={buttonClassName}
          title="Format"
          aria-label="Format"
          aria-expanded={formatOpen}
          onClick={() => {
            const next = !formatOpen;
            if (next) setPopoverAnchor(computeAnchor(formatBtnRef.current));
            setFormatOpen(next);
            setIsColorMenuOpen(false);
            setIsMenuOpen(false);
          }}
        >
          <span className="text-[12px] font-semibold">Aa</span>
        </button>

        {formatOpen && (
          <div
            ref={formatPopoverRef}
            style={{ position: 'fixed', top: popoverAnchor.top, right: popoverAnchor.right }}
            onPointerDown={(e) => e.stopPropagation()}
            className="app-material z-[9999] flex shrink-0 items-center rounded-xl p-2 text-neutral-900 shadow-2xl dark:text-neutral-100"
          >
            <div className="relative flex items-center">
              <Type size={13} className="ml-1.5 shrink-0 text-neutral-500 dark:text-neutral-400" />
              <select
                aria-label="Font family"
                value={currentFontFamily}
                onChange={handleFontChange}
                className="w-32 appearance-none truncate rounded-md bg-transparent py-1 pl-1.5 pr-4 text-xs font-medium text-neutral-800 dark:text-neutral-200"
              >
                {FONT_FAMILIES.map((f) => (
                  <option
                    key={f.label}
                    value={f.value}
                    className="bg-white text-gray-900 dark:bg-[#262626] dark:text-gray-100"
                  >
                    {f.label}
                  </option>
                ))}
              </select>
              <ChevronDown size={12} className="pointer-events-none absolute right-1.5 text-gray-400" />
            </div>

            <div className="mx-1 h-3.5 w-[1px] bg-gray-300/80 dark:bg-white/10" />

            <div className="relative flex items-center">
              <select
                aria-label="Font size"
                value={currentFontSize}
                onChange={handleSizeChange}
                className="appearance-none bg-transparent py-1 pl-1.5 pr-4 text-xs font-medium text-neutral-800 dark:text-neutral-200"
              >
                {FONT_SIZES.map((s) => (
                  <option
                    key={s}
                    value={s}
                    className="bg-white text-gray-900 dark:bg-[#262626] dark:text-gray-100"
                  >
                    {s}
                  </option>
                ))}
              </select>
              <ChevronDown size={12} className="pointer-events-none absolute right-1 text-gray-400" />
            </div>

            <div className="mx-1 h-3.5 w-[1px] bg-gray-300/80 dark:bg-white/10" />

            <button
              type="button"
              onClick={handleToggleBold}
              title="Toggle Bold"
              className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-lg transition ${
                isBold
                  ? 'bg-black font-bold text-white shadow-xs dark:bg-white dark:text-black'
                  : 'text-gray-600 hover:bg-black/[0.05] hover:text-gray-900 dark:text-gray-300 dark:hover:bg-white/[0.08] dark:hover:text-white'
              }`}
            >
              <Bold size={13} strokeWidth={isBold ? 3 : 2.2} />
            </button>

            <div className="mx-1 h-3.5 w-[1px] bg-gray-300/80 dark:bg-white/10" />

            <div ref={colorMenuRef} className="relative flex items-center">
              <button
                type="button"
                onClick={() => setIsColorMenuOpen(!isColorMenuOpen)}
                title="Text & shape color"
                className="flex h-6 cursor-pointer items-center gap-1 rounded-lg px-1.5 text-gray-700 transition hover:bg-black/[0.05] dark:text-gray-300 dark:hover:bg-white/[0.08]"
              >
                <div className="flex flex-col items-center justify-center -space-y-0.5">
                  <span className="text-[11px] font-bold leading-none">A</span>
                  <span
                    className="h-[2.5px] w-3.5 rounded-full"
                    style={{
                      backgroundColor: currentColor
                        ? currentColor
                        : theme === 'dark'
                        ? '#ECECEC'
                        : '#111827',
                    }}
                  />
                </div>
                <ChevronDown size={10} className="text-gray-400" />
              </button>

              {isColorMenuOpen && (
                <div className="app-material no-drag absolute right-0 top-full z-50 mt-2 w-44 origin-top-right rounded-lg p-2.5 shadow-2xl">
                  <div className="mb-2 px-1 text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                    Text & shape color
                  </div>
                  <div className="mb-2 grid grid-cols-5 gap-1.5">
                    {TEXT_COLORS.map((tc) => {
                      const isSelectedColor =
                        tc.value === ''
                          ? !currentColor
                          : currentColor.toLowerCase() === tc.value.toLowerCase();
                      return (
                        <button
                          key={tc.label}
                          type="button"
                          onClick={() => handleColorSelect(tc.value)}
                          title={tc.label}
                          className={`flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border transition-transform hover:scale-110 ${
                            isSelectedColor
                              ? 'ring-2 ring-[var(--ui-accent)] ring-offset-1 dark:ring-offset-[#262626]'
                              : 'border-black/15 dark:border-white/20'
                          }`}
                          style={{
                            backgroundColor:
                              tc.value === ''
                                ? theme === 'dark'
                                  ? '#ECECEC'
                                  : '#111827'
                                : tc.value,
                          }}
                        >
                          {tc.value === '' && (
                            <span className="text-[9px] font-bold text-white dark:text-black">
                              A
                            </span>
                          )}
                        </button>
                      );
                    })}
                  </div>

                  <div className="mt-1 flex items-center justify-between border-t border-black/[0.06] px-1 pt-2 dark:border-white/[0.08]">
                    <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-gray-600 dark:text-gray-400">
                      <Palette size={12} />
                      <span>Custom</span>
                    </label>
                    <input
                      type="color"
                      value={currentColor || (theme === 'dark' ? '#ececec' : '#111827')}
                      onChange={(e) => handleColorSelect(e.target.value)}
                      className="h-5 w-5 cursor-pointer rounded-md border-0 bg-transparent p-0"
                      title="Choose custom color"
                    />
                  </div>
                </div>
              )}
            </div>
            {selectedTextElement && (
              <button
                type="button"
                title="Insert internal link ([[)"
                aria-label="Insert internal link"
                onClick={() => {
                  setFormatOpen(false);
                  window.dispatchEvent(
                    new CustomEvent('notebook-insert-link', {
                      detail: { elementId: selectedTextElement.id, paneId },
                    })
                  );
                }}
                className="ml-1 flex h-7 items-center gap-1 rounded-md px-2 text-xs font-medium text-[var(--ui-ink)] hover:bg-[var(--ui-fill)] cursor-pointer"
              >
                <Link2 size={13} />
                <span>Link</span>
              </button>
            )}
          </div>
        )}
      </div>

      <button
        type="button"
        className={`${buttonClassName} relative ${isBacklinksOpen ? 'bg-[var(--ui-selection)] text-[var(--ui-accent)]' : ''}`}
        title={incomingBacklinkCount > 0 ? `Backlinks (${incomingBacklinkCount})` : 'Backlinks'}
        aria-label="Toggle Backlinks panel"
        aria-pressed={isBacklinksOpen}
        onClick={toggleBacklinksPanel}
      >
        <Link2 size={14} />
        {incomingBacklinkCount > 0 && (
          <span className="ml-0.5 text-[10px] font-semibold tabular-nums">
            {incomingBacklinkCount}
          </span>
        )}
      </button>

      <button
        type="button"
        className={buttonClassName}
        title="Export as PDF"
        aria-label="Export as PDF"
        onClick={onExportPdfClick}
      >
        <Download size={14} />
      </button>

      <div ref={menuRef} className="relative flex shrink-0 items-center">
        <button
          ref={menuBtnRef}
          type="button"
          onClick={() => {
            const next = !isMenuOpen;
            if (next) setPopoverAnchor(computeAnchor(menuBtnRef.current));
            setIsMenuOpen(next);
            setFormatOpen(false);
            setIsColorMenuOpen(false);
          }}
          title="More options"
          aria-label="More options"
          aria-expanded={isMenuOpen}
          className={buttonClassName}
        >
          <MoreHorizontal size={14.5} />
        </button>

        {isMenuOpen && (
          <div
            ref={menuPopoverRef}
            style={{ position: 'fixed', top: popoverAnchor.top, right: popoverAnchor.right }}
            onPointerDown={(e) => e.stopPropagation()}
            className="app-material no-drag z-[9999] w-52 origin-top-right rounded-lg p-1 shadow-2xl"
          >
            <button
              type="button"
              onClick={() => {
                setIsMenuOpen(false);
                onPageSettingsClick();
              }}
              className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-gray-800 hover:bg-black/[0.04] dark:text-gray-200 dark:hover:bg-white/[0.08]"
            >
              <Settings size={14} />
              Page Settings…
            </button>
            <button
              type="button"
              onClick={() => {
                toggleTheme();
                setIsMenuOpen(false);
              }}
              className="no-drag flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-medium text-gray-800 transition hover:bg-black/[0.04] dark:text-gray-200 dark:hover:bg-white/[0.08]"
            >
              <div className="flex items-center gap-2">
                {theme === 'dark' ? (
                  <Sun size={14} className="text-[var(--ui-muted)]" />
                ) : (
                  <Moon size={14} className="text-gray-500" />
                )}
                <span>{theme === 'dark' ? 'Light Mode' : 'Dark Mode'}</span>
              </div>
            </button>

            <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />

            <button
              type="button"
              onClick={() => {
                setIsMenuOpen(false);
                onExportPdfClick();
              }}
              className="no-drag flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-medium text-gray-800 transition hover:bg-black/[0.04] dark:text-gray-200 dark:hover:bg-white/[0.08]"
            >
              <div className="flex items-center gap-2">
                <Download size={14} className="text-gray-500 dark:text-gray-400" />
                <span>Export as PDF</span>
              </div>
            </button>
            <button
              type="button"
              onClick={() => {
                if (isA4Section) {
                  window.dispatchEvent(
                    new CustomEvent('notebook-a4-fit', {
                      detail: { mode: 'fit-width', paneId },
                    })
                  );
                } else {
                  resetViewport(paneTarget);
                }
                setIsMenuOpen(false);
              }}
              className="no-drag flex w-full cursor-pointer items-center justify-between rounded-lg px-3 py-2 text-left text-xs font-medium text-gray-800 transition hover:bg-black/[0.04] dark:text-gray-200 dark:hover:bg-white/[0.08]"
            >
              <div className="flex items-center gap-2">
                <RotateCcw size={14} className="text-gray-500 dark:text-gray-400" />
                <span>Reset View</span>
              </div>
              <span className="font-mono text-[10px] text-gray-400">⌘0</span>
            </button>
            <div className="my-1 border-t border-black/[0.06] dark:border-white/[0.08]" />
            <button
              type="button"
              onClick={handleClearCanvas}
              className="no-drag flex w-full cursor-pointer items-center gap-2 rounded-lg px-3 py-2 text-left text-xs font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20"
            >
              <Trash2 size={14} />
              <span>Clear Canvas</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
