import {
  type FC,
  useState,
  useRef,
  useEffect,
  type ChangeEvent,
} from 'react';
import {
  Paperclip,
  ChevronDown,
  MoreHorizontal,
  Type,
  Download,
  RotateCcw,
  Trash2,
  Hand,
  MousePointer2,
  CornerUpRight,
  Square,
  Sun,
  Moon,
  Settings,
  Bold,
  Palette,
  NotebookPen,
  ArrowLeft,
  PanelLeft,
  SquarePen,
} from '../Common/Icons';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import { useThemeStore } from '../../store/useThemeStore';
import { CanvasElement, TextElement } from '../../types';

interface FloatingToolbarProps {
  onPageSettingsClick?: () => void;
  onAddDocumentClick: () => void;
  onExportPdfClick?: () => void;
  onNewNote: () => void;
  onGoToLibrary: () => void;
}

const toolbarButton = 'app-control board-button flex shrink-0 items-center justify-center rounded-full';

const FONT_FAMILIES = [
  { label: 'Comic Sans MS', value: 'Comic Sans MS, Comic Neue, cursive, sans-serif' },
  { label: 'System', value: 'var(--font-ui)' },
  { label: 'Inter', value: 'Inter, sans-serif' },
  { label: 'Times New Roman', value: 'Times New Roman, serif' },
  { label: 'Fira Code', value: 'Fira Code, monospace' },
];

const FONT_SIZES = [14, 16, 18, 24, 32, 48];
const ZOOM_PERCENTAGES = [25, 50, 75, 100, 125, 150, 200, 250, 300];

const TEXT_COLORS = [
  { label: 'Default', value: '' }, // Auto (black in light, #ECECEC in dark)
  { label: 'Red', value: '#EF4444' },
  { label: 'Orange', value: '#F97316' },
  { label: 'Amber', value: '#F59E0B' },
  { label: 'Green', value: '#10B981' },
  { label: 'Blue', value: '#3B82F6' },
  { label: 'Purple', value: '#8B5CF6' },
  { label: 'Pink', value: '#EC4899' },
  { label: 'Gray', value: '#6B7280' },
];

export const FloatingToolbar: FC<FloatingToolbarProps> = ({
  onPageSettingsClick,
  onAddDocumentClick,
  onExportPdfClick,
  onNewNote,
  onGoToLibrary,
}) => {
  const selectedId = useUiStore((state) => state.selectedId);
  const activeTool = useUiStore((state) => state.activeTool);
  const setActiveTool = useUiStore((state) => state.setActiveTool);
  const textDefaults = useUiStore((state) => state.textDefaults);
  const setTextDefaults = useUiStore((state) => state.setTextDefaults);
  const shapeDefaults = useUiStore((state) => state.shapeDefaults);
  const setShapeDefaults = useUiStore((state) => state.setShapeDefaults);
  const selectedIds = useUiStore((state) => state.selectedIds);
  const isSidebarOpen = useUiStore((state) => state.isSidebarOpen);
  const toggleSidebar = useUiStore((state) => state.toggleSidebar);

  const theme = useThemeStore((state) => state.theme);
  const toggleTheme = useThemeStore((state) => state.toggleTheme);

  const activeSection = useNotesStore((state) => {
    const nb = state.notebooks.find((n) => n.id === state.activeNotebookId);
    return nb?.sections.find((s) => s.id === state.activeSectionId);
  });

  const updateElement = useNotesStore((state) => state.updateElement);
  const setSectionFitMode = useNotesStore((state) => state.setSectionFitMode);
  const resetViewport = useNotesStore((state) => state.resetViewport);
  const setZoomLevel = useNotesStore((state) => state.setZoomLevel);
  const clearCanvas = useNotesStore((state) => state.clearCanvas);
  const zoomPercent = Math.round((activeSection?.viewport.zoom ?? 1) * 100);
  const isA4Section = activeSection?.kind === 'a4-pages';
  const a4FitMode = activeSection?.a4Config?.fitMode ?? 'manual';
  const zoomSelectValue =
    isA4Section && a4FitMode !== 'manual' ? a4FitMode : String(zoomPercent);

  const selectedTextElement = activeSection?.elements.find(
    (el) => el.id === selectedId && el.type === 'text'
  ) as TextElement | undefined;

  const selectedShapes = (activeSection?.elements ?? []).filter(
    (el): el is Extract<CanvasElement, { type: 'rect' | 'arrow' }> =>
      (el.id === selectedId || selectedIds.includes(el.id)) && (el.type === 'rect' || el.type === 'arrow')
  );
  const currentShapeColor = selectedShapes.length > 0 ? selectedShapes[0].color ?? '' : shapeDefaults.color;

  const [isMenuOpen, setIsMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);

  const [isColorMenuOpen, setIsColorMenuOpen] = useState(false);
  const colorMenuRef = useRef<HTMLDivElement>(null);
  const [formatOpen, setFormatOpen] = useState(false);
  const formatRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setIsMenuOpen(false);
      }
      if (colorMenuRef.current && !colorMenuRef.current.contains(e.target as Node)) {
        setIsColorMenuOpen(false);
      }
      if (formatRef.current && !formatRef.current.contains(e.target as Node)) {
        setFormatOpen(false);
      }
    };
    if (!isMenuOpen && !formatOpen) return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      if (event.target instanceof HTMLSelectElement || event.target instanceof HTMLInputElement) return;
      event.preventDefault();
      event.stopPropagation();
      if (isColorMenuOpen) {
        setIsColorMenuOpen(false);
        colorMenuRef.current?.querySelector('button')?.focus();
      } else if (formatOpen) {
        setFormatOpen(false);
        formatRef.current?.querySelector('button')?.focus();
      } else {
        setIsMenuOpen(false);
        menuRef.current?.querySelector('button')?.focus();
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [isMenuOpen, isColorMenuOpen, formatOpen]);

  const currentFontFamily = selectedTextElement?.fontFamily ?? textDefaults.fontFamily;
  const currentFontSize = selectedTextElement?.fontSize ?? textDefaults.fontSize;
  const isBold = selectedTextElement?.isBold ?? textDefaults.isBold;
  const currentTextColor = selectedTextElement?.color ?? textDefaults.color;
  const currentColor = selectedTextElement ? currentTextColor : currentShapeColor;

  const handleFontChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const val = e.target.value;
    setTextDefaults({ fontFamily: val });
    if (selectedTextElement) {
      updateElement(selectedTextElement.id, { fontFamily: val }, true);
    }
  };

  const handleSizeChange = (e: ChangeEvent<HTMLSelectElement>) => {
    const val = Number(e.target.value);
    setTextDefaults({ fontSize: val });
    if (selectedTextElement) {
      updateElement(selectedTextElement.id, { fontSize: val }, true);
    }
  };

  const handleToggleBold = () => {
    if (selectedTextElement) {
      const nextBold = !selectedTextElement.isBold;
      setTextDefaults({ isBold: nextBold });
      updateElement(selectedTextElement.id, { isBold: nextBold }, true);
    } else {
      setTextDefaults({ isBold: !textDefaults.isBold });
    }
  };

  const handleColorSelect = (col: string) => {
    setIsColorMenuOpen(false);

    const targets = (activeSection?.elements ?? []).filter(
      (el) =>
        (el.id === selectedId || selectedIds.includes(el.id)) &&
        (el.type === 'text' || el.type === 'rect' || el.type === 'arrow')
    );

    // Remember the choice for whatever kind of element was targeted.
    if (targets.some((el) => el.type === 'text') || targets.length === 0) {
      setTextDefaults({ color: col });
    }
    if (targets.some((el) => el.type === 'rect' || el.type === 'arrow') || targets.length === 0) {
      setShapeDefaults({ color: col });
    }

    targets.forEach((el, index) => {
      // First update snapshots undo; the rest join the same undo entry.
      updateElement(el.id, { color: col } as Partial<CanvasElement>, index === 0);
    });

    if (selectedTextElement) {
      window.dispatchEvent(new CustomEvent('notebook-text-color', { detail: { id: selectedTextElement.id, color: col } }));
    } else {
      window.dispatchEvent(new CustomEvent('notebook-text-color', { detail: { color: col } }));
    }
  };

  const handleClearCanvas = () => {
    setIsMenuOpen(false);
    if (window.confirm('Are you sure you want to clear the entire canvas in this section?')) {
      clearCanvas();
    }
  };

  return (
    <>
    <header id="board-toolbar" className="board-chrome">
      <div className="board-heading">
        <div className="board-capsule board-navigation" data-hidden={isSidebarOpen} inert={isSidebarOpen} aria-hidden={isSidebarOpen}>
          <button type="button" id="open-notebook-sidebar" className={toolbarButton} title="Open sidebar" aria-label="Open sidebar" aria-controls="notebook-sidebar" onClick={toggleSidebar}><PanelLeft size={16} /></button>
          <button type="button" className={toolbarButton} title="Back to Library" aria-label="Back to Library" onClick={onGoToLibrary}><ArrowLeft size={16} /></button>
          <span aria-hidden="true" className="board-separator shrink-0" />
          <h1 className="board-title truncate" title={activeSection?.name}>{activeSection?.name ?? 'Notebook'}</h1>
        </div>
      </div>
      <div className="board-capsule board-actions flex items-center">
      {activeSection && !isSidebarOpen && (
        <>
          <div className="relative flex-none" title="Zoom percentage">
            <span
              aria-hidden="true"
              className="app-control board-zoom-select inline-flex items-center justify-center pointer-events-none"
            >
              {zoomPercent}%
            </span>
            <select
              aria-label="Zoom percentage"
              title="Zoom percentage"
              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
              value={zoomSelectValue}
              onChange={(event) => {
                const val = event.target.value;
                if (val === 'fit-width' || val === 'fit-page') {
                  window.dispatchEvent(new CustomEvent('notebook-a4-fit', { detail: val }));
                  return;
                }
                if (activeSection && isA4Section) {
                  setSectionFitMode(activeSection.id, 'manual');
                }
                setZoomLevel(Number(val) / 100);
              }}
            >
              {isA4Section && (
                <>
                  <option value="fit-width">Fit Width ({zoomPercent}%)</option>
                  <option value="fit-page">Fit Page</option>
                </>
              )}
              {(ZOOM_PERCENTAGES.includes(zoomPercent)
                ? ZOOM_PERCENTAGES
                : [...ZOOM_PERCENTAGES, zoomPercent].sort((a, b) => a - b)
              ).map((percent) => <option key={percent} value={String(percent)}>{percent}%</option>)}
            </select>
          </div>
          <span aria-hidden="true" className="board-separator shrink-0" />
        </>
      )}
      <div ref={formatRef} className="relative">
        <button type="button" className={toolbarButton} title="Format" aria-label="Format" aria-expanded={formatOpen}
          onClick={() => { setFormatOpen(!formatOpen); setIsColorMenuOpen(false); }}>
          <span className="text-[13px] font-semibold">Aa</span>
        </button>
        {formatOpen && <div className="app-material board-format absolute z-50 mt-2 flex shrink-0 items-center rounded-xl p-2 text-neutral-900 dark:text-neutral-100">
        {/* Font Family selector */}
        <div className="relative flex items-center">
          <Type size={13} className="ml-1.5 hidden shrink-0 text-neutral-500 @lg:block dark:text-neutral-400" />
          <select
            aria-label="Font family"
            value={currentFontFamily}
            onChange={handleFontChange}
            className="w-32 appearance-none truncate rounded-md bg-transparent py-1 pl-1.5 pr-4 text-xs font-medium text-neutral-800 dark:text-neutral-200"
          >
            {FONT_FAMILIES.map((f) => (
              <option key={f.label} value={f.value} className="bg-white dark:bg-[#262626] text-gray-900 dark:text-gray-100">
                {f.label}
              </option>
            ))}
          </select>
          <ChevronDown
            size={12}
            className="pointer-events-none absolute right-1.5 text-gray-400"
          />
        </div>

        {/* Separator line */}
        <div className="w-[1px] h-3.5 bg-gray-300/80 dark:bg-white/10 mx-1" />

        {/* Font Size selector */}
        <div className="relative flex items-center">
          <select
            aria-label="Font size"
            value={currentFontSize}
            onChange={handleSizeChange}
            className="appearance-none bg-transparent py-1 pl-1.5 pr-4 text-xs font-medium text-neutral-800 dark:text-neutral-200"
          >
            {FONT_SIZES.map((s) => (
              <option key={s} value={s} className="bg-white dark:bg-[#262626] text-gray-900 dark:text-gray-100">
                {s}
              </option>
            ))}
          </select>
          <ChevronDown
            size={12}
            className="pointer-events-none absolute right-1 text-gray-400"
          />
        </div>

        {/* Separator line */}
        <div className="w-[1px] h-3.5 bg-gray-300/80 dark:bg-white/10 mx-1" />

        {/* Bold Button */}
        <button
          type="button"
          onClick={handleToggleBold}
          title="Toggle Bold"
          className={`w-6 h-6 rounded-lg flex items-center justify-center transition cursor-pointer ${
            isBold
              ? 'bg-black text-white dark:bg-white dark:text-black shadow-xs font-bold'
              : 'text-gray-600 dark:text-gray-300 hover:text-gray-900 dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
          }`}
        >
          <Bold size={13} strokeWidth={isBold ? 3 : 2.2} />
        </button>

        {/* Separator line */}
        <div className="w-[1px] h-3.5 bg-gray-300/80 dark:bg-white/10 mx-1" />

        {/* Text Color Picker button & Popover */}
        <div ref={colorMenuRef} className="relative flex items-center">
          <button
            type="button"
            onClick={() => setIsColorMenuOpen(!isColorMenuOpen)}
            title="Text & shape color"
            className="h-6 px-1.5 rounded-lg flex items-center gap-1 text-gray-700 dark:text-gray-300 hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
          >
            <div className="flex flex-col items-center justify-center -space-y-0.5">
              <span className="font-bold text-[11px] leading-none">A</span>
              <span
                className="w-3.5 h-[2.5px] rounded-full"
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

          {/* Color Palette Popover */}
          {isColorMenuOpen && (
            <div className="app-material absolute right-0 top-full z-50 mt-2 w-44 origin-top-right rounded-lg p-2.5 no-drag">
              <div className="text-[10px] font-semibold text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-2 px-1">
                Text & shape color
              </div>
              <div className="grid grid-cols-5 gap-1.5 mb-2">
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
                      className={`w-6 h-6 rounded-full flex items-center justify-center transition-transform hover:scale-110 cursor-pointer border ${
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

              {/* Custom Hex Color Picker */}
              <div className="border-t border-black/[0.06] dark:border-white/[0.08] pt-2 mt-1 flex items-center justify-between px-1">
                <label className="text-[11px] text-gray-600 dark:text-gray-400 font-medium cursor-pointer flex items-center gap-1.5">
                  <Palette size={12} />
                  <span>Custom</span>
                </label>
                <input
                  type="color"
                  value={currentColor || (theme === 'dark' ? '#ececec' : '#111827')}
                  onChange={(e) => handleColorSelect(e.target.value)}
                  className="w-5 h-5 rounded-md border-0 bg-transparent cursor-pointer p-0"
                  title="Choose custom color"
                />
              </div>
            </div>
          )}
        </div>
        </div>}
      </div>
      {onExportPdfClick && <button type="button" className={`${toolbarButton} hidden @md:flex`} title="Export as PDF" aria-label="Export as PDF" onClick={onExportPdfClick}>
        <Download size={16} />
      </button>}

      {/* More / Overflow menu */}
      <div ref={menuRef} className="relative flex items-center shrink-0 no-drag">
        <button
          type="button"
          onClick={() => setIsMenuOpen(!isMenuOpen)}
          title="More options"
          aria-expanded={isMenuOpen}
          className={toolbarButton}
        >
          <MoreHorizontal size={17} />
        </button>

        {isMenuOpen && (
          <div className="app-material board-menu absolute right-0 z-50 mt-2 w-52 origin-top-right rounded-lg p-1 no-drag">
            {onPageSettingsClick && <button
              type="button"
              onClick={() => { setIsMenuOpen(false); onPageSettingsClick(); }}
              className="w-full px-3 py-2 rounded-lg text-left text-xs text-gray-800 dark:text-gray-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.08] flex items-center gap-2 cursor-pointer font-medium"
            >
              <Settings size={14} />
              Page Settings…
            </button>}
            {/* Dark Mode Toggle Button */}
            <button
              type="button"
              onClick={() => {
                toggleTheme();
                setIsMenuOpen(false);
              }}
              className="w-full px-3 py-2 rounded-lg text-left text-xs text-gray-800 dark:text-gray-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition flex items-center justify-between cursor-pointer font-medium no-drag"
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

            <div className="border-t border-black/[0.06] dark:border-white/[0.08] my-1" />

            <button
              type="button"
              onClick={() => {
                setIsMenuOpen(false);
                onExportPdfClick?.();
              }}
              className="w-full px-3 py-2 rounded-lg text-left text-xs text-gray-800 dark:text-gray-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition flex items-center justify-between cursor-pointer font-medium no-drag"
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
                  window.dispatchEvent(new CustomEvent('notebook-a4-fit', { detail: 'fit-width' }));
                } else {
                  resetViewport();
                }
                setIsMenuOpen(false);
              }}
              className="w-full px-3 py-2 rounded-lg text-left text-xs text-gray-800 dark:text-gray-200 hover:bg-black/[0.04] dark:hover:bg-white/[0.08] transition flex items-center justify-between cursor-pointer font-medium no-drag"
            >
              <div className="flex items-center gap-2">
                <RotateCcw size={14} className="text-gray-500 dark:text-gray-400" />
                <span>Reset View</span>
              </div>
              <span className="text-[10px] text-gray-400 font-mono">⌘0</span>
            </button>
            <div className="border-t border-black/[0.06] dark:border-white/[0.08] my-1" />
            <button
              type="button"
              onClick={handleClearCanvas}
              className="w-full px-3 py-2 rounded-lg text-left text-xs text-red-600 dark:text-red-400 hover:bg-red-500/10 dark:hover:bg-red-500/20 transition flex items-center gap-2 cursor-pointer font-medium no-drag"
            >
              <Trash2 size={14} />
              <span>Clear Canvas</span>
            </button>
          </div>
        )}
      </div>
      </div>
    </header>
    <div className="board-tool-rail">
      <div role="group" aria-label="Canvas tools" className="board-capsule board-tools">
        <button
          type="button"
          onClick={() => setActiveTool('hand')}
          title="Hand Tool (Pan canvas) — H"
          aria-pressed={activeTool === 'hand'}
          className={toolbarButton}
        >
          <Hand size={16} />
        </button>
        <button
          type="button"
          onClick={() => setActiveTool('select')}
          title="Select Tool — V"
          aria-pressed={activeTool === 'select'}
          className={toolbarButton}
        >
          <MousePointer2 size={16} />
        </button>
        <span aria-hidden="true" className="board-separator" />
        <button type="button" className={toolbarButton} title="New note (T)" aria-label="New note" onClick={() => { setActiveTool('select'); onNewNote(); }}>
          <SquarePen size={16} />
        </button>
        <button
          type="button"
          onClick={() => {
            if (activeTool === 'arrow') {
              window.dispatchEvent(new CustomEvent('notebook-flip-arrow-draft'));
            } else {
              setActiveTool('arrow');
            }
          }}
          title="Curved Arrow Tool — A (Press 'a' while drawing to flip curve)"
          aria-pressed={activeTool === 'arrow'}
          className={toolbarButton}
        >
          <CornerUpRight size={16} />
        </button>
        <button
          type="button"
          onClick={() => setActiveTool(activeTool === 'rect' ? 'select' : 'rect')}
          title="Rectangle Tool — R (drag to draw, rounded by default)"
          aria-pressed={activeTool === 'rect'}
          className={toolbarButton}
        >
          <Square size={16} />
        </button>
        <button type="button" className={toolbarButton} title="Import PDF, Word, PowerPoint or image" aria-label="Import file" onClick={onAddDocumentClick}>
          <Paperclip size={16} />
        </button>
      </div>
    </div>
    {activeSection?.elements.length === 0 && activeSection.kind !== 'a4-pages' && activeTool === 'select' && (
      <div className="board-empty">
        <NotebookPen aria-hidden="true" size={30} strokeWidth={1.45} />
        <p className="board-empty-mouse">Double-click anywhere to start a note.</p>
        <p className="board-empty-touch">Use the toolbar to add a note.</p>
      </div>
    )}
    </>
  );
};
