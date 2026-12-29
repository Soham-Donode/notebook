import { type ChangeEvent, type FC, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { AnimatePresence, motion } from 'motion/react';
import { modKeyLabel } from '../../utils/platform';
import {
  Bold,
  ChevronDown,
  Download,
  Link2,
  Moon,
  MoreHorizontal,
  RotateCcw,
  Settings,
  SlidersHorizontal,
  Sun,
  Trash2,
} from '../Common/Icons';
import { TOOLBAR_POSITIONS, useSettingsStore } from '../../store/useSettingsStore';
import { EditToolbarDialog } from '../Layout/EditToolbarDialog';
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
const sectionMenuItem = 'app-control flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-[var(--ui-ink)] hover:bg-[var(--ui-fill)]';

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
  const isMarkdownSection = section.kind === 'markdown';
  const isDocumentSection = section.kind === 'document';
  const hideCanvasActions = isMarkdownSection || isDocumentSection;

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
  const [editToolbarOpen, setEditToolbarOpen] = useState(false);
  const toolbarPosition = useSettingsStore(state => state.toolbarPosition);
  const setToolbarPosition = useSettingsStore(state => state.setToolbarPosition);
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
  const menuId = useId();

  useLayoutEffect(() => {
    if (!isMenuOpen) return;
    const menu = menuPopoverRef.current;
    const trigger = menuBtnRef.current;
    if (!menu || !trigger) return;

    const place = () => {
      const anchor = trigger.getBoundingClientRect();
      const gap = 6;
      const margin = 8;
      const below = window.innerHeight - anchor.bottom - gap - margin;
      const above = anchor.top - gap - margin;
      const height = menu.scrollHeight + 2; // Include the menu border.
      const opensAbove = below < height && above > below;
      menu.style.right = `${Math.max(margin, window.innerWidth - anchor.right)}px`;
      menu.style.maxHeight = `${Math.max(0, opensAbove ? above : below)}px`;
      menu.style.top = opensAbove ? 'auto' : `${anchor.bottom + gap}px`;
      menu.style.bottom = opensAbove ? `${window.innerHeight - anchor.top + gap}px` : 'auto';
    };

    place();
    menu.querySelector('button')?.focus({ preventScroll: true });
    const closeOnFocusOutside = (event: FocusEvent) => {
      if (event.target instanceof Node && !menu.contains(event.target) && !trigger.contains(event.target)) {
        setIsMenuOpen(false);
      }
    };
    window.addEventListener('resize', place);
    document.addEventListener('focusin', closeOnFocusOutside);
    return () => {
      window.removeEventListener('resize', place);
      document.removeEventListener('focusin', closeOnFocusOutside);
    };
  }, [isMenuOpen]);

  const computeAnchor = (btn: HTMLButtonElement | null) => {
    if (!btn) return { top: 46, right: 12 };
    const rect = btn.getBoundingClientRect();
    return {
      top: Math.min(rect.bottom + 8, window.innerHeight - 280),
      right: Math.max(10, window.innerWidth - rect.right),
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
      {!hideCanvasActions && (
        <div ref={formatRef} className="relative">
          <button
            ref={formatBtnRef}
            type="button"
            className={`${buttonClassName} ${formatOpen ? 'pane-utility-btn-active' : ''}`}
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
            <span className="text-[12px] font-semibold tracking-[-0.02em]">Aa</span>
          </button>

          {typeof document !== 'undefined' &&
            createPortal(
              <AnimatePresence>
                {formatOpen && (
                  <motion.div
                    ref={formatPopoverRef}
                    initial={{ opacity: 0, scale: 0.96, y: -4 }}
                    animate={{ opacity: 1, scale: 1, y: 0 }}
                    exit={{ opacity: 0, scale: 0.96, y: -4 }}
                    transition={{ type: 'spring', bounce: 0, duration: 0.18 }}
                    style={{
                      position: 'fixed',
                      top: popoverAnchor.top,
                      right: popoverAnchor.right,
                      transformOrigin: 'top right',
                    }}
                    onPointerDown={(e) => e.stopPropagation()}
                    className="app-material no-drag z-[9999] w-[240px] rounded-2xl p-3 text-neutral-900 shadow-2xl dark:text-neutral-100"
                  >
                    <div className="space-y-3">
                      {/* Typeface selector */}
                      <div>
                        <div className="mb-1.5 text-[10.5px] font-medium text-[var(--ui-muted)]">
                          Font
                        </div>
                        <div className="relative flex items-center rounded-[9px] border border-[var(--ui-line)] bg-[var(--ui-fill)] transition hover:border-black/20 dark:hover:border-white/20">
                          <select
                            aria-label="Font family"
                            value={currentFontFamily}
                            onChange={handleFontChange}
                            style={{ fontFamily: currentFontFamily }}
                            className="h-8 w-full cursor-pointer appearance-none truncate bg-transparent pl-2.5 pr-7 text-[12.5px] font-medium text-[var(--ui-ink)] focus:outline-none"
                          >
                            {FONT_FAMILIES.map((f) => (
                              <option
                                key={f.label}
                                value={f.value}
                                className="bg-white text-gray-900 dark:bg-[#23262d] dark:text-gray-100"
                              >
                                {f.label}
                              </option>
                            ))}
                          </select>
                          <ChevronDown
                            size={12}
                            className="pointer-events-none absolute right-2.5 text-[var(--ui-muted)]"
                          />
                        </div>
                      </div>

                      {/* Size + Bold row */}
                      <div className="grid grid-cols-[1fr_auto] gap-2">
                        <div>
                          <div className="mb-1.5 text-[10.5px] font-medium text-[var(--ui-muted)]">
                            Size
                          </div>
                          <div className="relative flex items-center rounded-[9px] border border-[var(--ui-line)] bg-[var(--ui-fill)] transition hover:border-black/20 dark:hover:border-white/20">
                            <select
                              aria-label="Font size"
                              value={currentFontSize}
                              onChange={handleSizeChange}
                              className="h-8 w-full cursor-pointer appearance-none bg-transparent pl-2.5 pr-7 text-[12.5px] font-medium tabular-nums text-[var(--ui-ink)] focus:outline-none"
                            >
                              {FONT_SIZES.map((s) => (
                                <option
                                  key={s}
                                  value={s}
                                  className="bg-white text-gray-900 dark:bg-[#23262d] dark:text-gray-100"
                                >
                                  {s} pt
                                </option>
                              ))}
                            </select>
                            <ChevronDown
                              size={12}
                              className="pointer-events-none absolute right-2.5 text-[var(--ui-muted)]"
                            />
                          </div>
                        </div>

                        <div>
                          <div className="mb-1.5 text-[10.5px] font-medium text-[var(--ui-muted)]">
                            Style
                          </div>
                          <button
                            type="button"
                            onClick={handleToggleBold}
                            title="Toggle Bold"
                            aria-pressed={isBold}
                            className={`flex h-8 w-10 cursor-pointer items-center justify-center rounded-[9px] border transition active:scale-[0.95] ${
                              isBold
                                ? 'border-neutral-900 bg-neutral-900 text-white dark:border-white dark:bg-white dark:text-neutral-900'
                                : 'border-[var(--ui-line)] bg-[var(--ui-fill)] text-[var(--ui-ink)] hover:border-black/20 dark:hover:border-white/20'
                            }`}
                          >
                            <Bold size={13.5} strokeWidth={isBold ? 2.8 : 2.1} />
                          </button>
                        </div>
                      </div>

                      {/* Inline color swatches */}
                      <div ref={colorMenuRef}>
                        <div className="mb-1.5 text-[10.5px] font-medium text-[var(--ui-muted)]">
                          Color
                        </div>
                        <div className="grid grid-cols-5 gap-2">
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
                                aria-label={`Color: ${tc.label}`}
                                className={`mx-auto flex h-6 w-6 cursor-pointer items-center justify-center rounded-full border transition-transform hover:scale-110 active:scale-95 ${
                                  isSelectedColor
                                    ? 'ring-2 ring-[var(--ui-accent)] ring-offset-2 dark:ring-offset-[#23262d]'
                                    : 'border-black/15 dark:border-white/18'
                                }`}
                                style={{
                                  backgroundColor:
                                    tc.value === ''
                                      ? theme === 'dark'
                                        ? '#F2F2F7'
                                        : '#1D1D1F'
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
                          <label
                            title="Custom color"
                            aria-label="Choose custom color"
                            className="relative mx-auto flex h-6 w-6 cursor-pointer items-center justify-center overflow-hidden rounded-full border border-black/15 transition-transform hover:scale-110 active:scale-95 dark:border-white/20"
                            style={{
                              background:
                                'conic-gradient(#ff3b30, #ff9500, #ffcc00, #34c759, #007aff, #af52de, #ff3b30)',
                            }}
                          >
                            <input
                              type="color"
                              value={currentColor || (theme === 'dark' ? '#f2f2f7' : '#1d1d1f')}
                              onChange={(e) => handleColorSelect(e.target.value)}
                              className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
                            />
                          </label>
                        </div>
                      </div>

                      {selectedTextElement && (
                        <div className="border-t border-[var(--ui-line)] pt-2">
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
                            className="flex w-full cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-[12px] font-medium text-[var(--ui-ink)] transition hover:bg-[var(--ui-fill)] active:scale-[0.98]"
                          >
                            <span className="flex items-center gap-2">
                              <Link2 size={13} className="text-[var(--ui-muted)]" />
                              <span>Insert link</span>
                            </span>
                            <span className="font-mono text-[10px] text-[var(--ui-muted)]">[[</span>
                          </button>
                        </div>
                      )}
                    </div>
                  </motion.div>
                )}
              </AnimatePresence>,
              document.body
            )}
        </div>
      )}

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
            setIsMenuOpen(next);
            setFormatOpen(false);
            setIsColorMenuOpen(false);
          }}
          title="More options"
          aria-label="More options"
          aria-expanded={isMenuOpen}
          aria-controls={isMenuOpen ? menuId : undefined}
          className={buttonClassName}
        >
          <MoreHorizontal size={14.5} />
        </button>

        {isMenuOpen && createPortal(
          <div
            ref={menuPopoverRef}
            id={menuId}
            role="group"
            aria-label="Section options"
            onPointerDown={(e) => e.stopPropagation()}
            className="no-drag fixed z-[10000] w-52 max-w-[calc(100vw-16px)] overflow-y-auto overscroll-contain rounded-xl border border-[var(--ui-line)] bg-[var(--ui-surface)] p-1 shadow-[var(--ui-shadow)]"
          >
            <button
              type="button"
              onClick={() => {
                setIsMenuOpen(false);
                onPageSettingsClick();
              }}
              className={sectionMenuItem}
            >
              <Settings size={14} />
              Page Settings…
            </button>
            {!hideCanvasActions && (
              <>
                <button
                  type="button"
                  aria-haspopup="dialog"
                  onClick={() => {
                    setIsMenuOpen(false);
                    setEditToolbarOpen(true);
                  }}
                  className={sectionMenuItem}
                >
                  <SlidersHorizontal size={14} />
                  Edit Toolbar…
                </button>
                <div role="group" aria-label="Toolbar position" className="mx-1 mb-1.5 mt-0.5 rounded-lg bg-[var(--ui-fill)] p-1">
                  <div className="px-1.5 pb-0.5 text-[10px] font-medium text-[var(--ui-muted)]">Toolbar position</div>
                  <div className="grid grid-cols-4 gap-px">
                    {TOOLBAR_POSITIONS.map(position => (
                      <button
                        key={position}
                        type="button"
                        aria-pressed={toolbarPosition === position}
                        className="app-control cursor-pointer rounded-md py-1 text-[11px] capitalize text-[var(--ui-muted)] hover:text-[var(--ui-ink)] aria-pressed:bg-[var(--ui-selection)] aria-pressed:font-semibold aria-pressed:text-[var(--ui-accent)]"
                        onClick={() => {
                          setToolbarPosition(position);
                          setIsMenuOpen(false);
                          menuBtnRef.current?.focus({ preventScroll: true });
                        }}
                      >
                        {position}
                      </button>
                    ))}
                  </div>
                </div>
              </>
            )}
            <button
              type="button"
              onClick={() => {
                toggleTheme();
                setIsMenuOpen(false);
              }}
              className={sectionMenuItem}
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

            <div className="mx-1 my-1 border-t border-[var(--ui-line)]" />

            <button
              type="button"
              onClick={() => {
                setIsMenuOpen(false);
                onExportPdfClick();
              }}
              className={sectionMenuItem}
            >
              <div className="flex items-center gap-2">
                <Download size={14} className="text-gray-500 dark:text-gray-400" />
                <span>Export as PDF</span>
              </div>
            </button>
            {!hideCanvasActions && (
              <>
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
                  className={sectionMenuItem}
                >
                  <div className="flex items-center gap-2">
                    <RotateCcw size={14} className="text-gray-500 dark:text-gray-400" />
                    <span>Reset View</span>
                  </div>
                  <span className="ml-auto font-mono text-[10px] text-gray-400">{`${modKeyLabel()}0`}</span>
                </button>
                <div className="mx-1 my-1 border-t border-[var(--ui-line)]" />
                <button
                  type="button"
                  onClick={handleClearCanvas}
                  className="no-drag flex w-full cursor-pointer items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs font-medium text-red-600 transition hover:bg-red-500/10 dark:text-red-400 dark:hover:bg-red-500/20"
                >
                  <Trash2 size={14} />
                  <span>Clear Canvas</span>
                </button>
              </>
            )}
          </div>,
          document.body
        )}
      </div>
      {editToolbarOpen && <EditToolbarDialog onClose={() => {
        setEditToolbarOpen(false);
        menuBtnRef.current?.focus({ preventScroll: true });
      }} />}
    </div>
  );
};
