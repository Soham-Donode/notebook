import { useLayoutEffect, useRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { STICKY_NOTE_PRESETS, type StickyNotePreset } from '../../utils/stickyNotes';
import { StickyNoteBackdrop } from '../Canvas/StickyNoteBackdrop';
import { X } from '../Common/Icons';

export function StickyNoteGlyph({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" fill="none" aria-hidden="true">
      <path
        d="M4.5 3.5h11a1.5 1.5 0 0 1 1.5 1.5v7.4a1.5 1.5 0 0 1-.44 1.06l-3.1 3.1a1.5 1.5 0 0 1-1.06.44H4.5A1.5 1.5 0 0 1 3 15.5V5a1.5 1.5 0 0 1 1.5-1.5Z"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinejoin="round"
      />
      <path
        d="M12.5 16.9V13.5a1 1 0 0 1 1-1h3.4"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

interface StickyNotePickerProps {
  id: string;
  anchorRef: RefObject<HTMLButtonElement | null>;
  onSelect: (preset: StickyNotePreset) => void;
  onDismiss: (restoreFocus: boolean) => void;
}

function placeStickyPicker(panel: HTMLElement, anchor: HTMLElement, titlebarInset: number) {
  const margin = 12;
  const gap = 12;
  const anchorRect = anchor.getBoundingClientRect();
  const panelRect = panel.getBoundingClientRect();
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const openRight = anchorRect.left + anchorRect.width / 2 < vw / 2;

  const position = anchor.closest<HTMLElement>('[data-toolbar-position]')?.dataset.toolbarPosition;
  let left = openRight ? anchorRect.right + gap : anchorRect.left - panelRect.width - gap;
  let top = anchorRect.top + anchorRect.height / 2 - panelRect.height / 2;
  if (position === 'top' || position === 'bottom') {
    left = anchorRect.left + (anchorRect.width - panelRect.width) / 2;
    top = position === 'top' ? anchorRect.bottom + gap : anchorRect.top - panelRect.height - gap;
  }
  left = Math.max(margin, Math.min(vw - panelRect.width - margin, left));
  top = Math.max(titlebarInset + margin, Math.min(vh - panelRect.height - margin, top));

  panel.style.left = `${Math.round(left)}px`;
  panel.style.top = `${Math.round(top)}px`;
  panel.removeAttribute('data-positioning');
}

export function StickyNotePicker({ id, anchorRef, onSelect, onDismiss }: StickyNotePickerProps) {
  const panelRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const anchor = anchorRef.current;
    if (!panel || !anchor) return;
    const shell = anchor.closest<HTMLElement>('.workspace-shell');
    const titlebarInset = shell ? parseFloat(getComputedStyle(shell).getPropertyValue('--titlebar-inset')) || 0 : 0;

    let raf = 0;
    const place = () => placeStickyPicker(panel, anchor, titlebarInset);
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(place);
    };
    place();

    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopPropagation();
      onDismiss(true);
    };
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target;
      if (target instanceof Node && (panel.contains(target) || anchor.contains(target))) return;
      onDismiss(false);
    };

    window.addEventListener('keydown', onKey, true);
    window.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('resize', schedule);
    window.addEventListener('scroll', schedule, true);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener('keydown', onKey, true);
      window.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('resize', schedule);
      window.removeEventListener('scroll', schedule, true);
    };
  }, [anchorRef, onDismiss]);

  return createPortal(
    <div
      ref={panelRef}
      id={id}
      role="dialog"
      aria-labelledby={`${id}-title`}
      className="shape-picker sticky-picker no-drag"
      data-positioning
    >
      <header className="shape-picker-header">
        <span className="shape-picker-icon" aria-hidden="true">
          <StickyNoteGlyph size={18} />
        </span>
        <h2 id={`${id}-title`}>Sticky Notes</h2>
        <button
          type="button"
          className="shape-picker-close"
          aria-label="Close sticky notes picker"
          onClick={() => onDismiss(true)}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </header>

      <div className="sticky-picker-grid" role="list" aria-label="Sticky note styles">
        {STICKY_NOTE_PRESETS.map((preset) => (
          <button
            key={preset.id}
            type="button"
            role="listitem"
            title={`Add ${preset.label}`}
            onClick={() => onSelect(preset)}
            className="sticky-picker-card group"
          >
            <div className="sticky-picker-thumb">
              <StickyNoteBackdrop preset={preset} compact />
              <div
                className="relative z-10 flex h-full w-full flex-col justify-center gap-1 px-3 py-2 text-left"
                style={{
                  color: preset.ink,
                  paddingTop:
                    preset.decoration === 'spiral-top' || preset.decoration === 'fold' ? 12 : undefined,
                  paddingLeft:
                    preset.decoration === 'spiral-side' || preset.decoration === 'holes-left' ? 14 : undefined,
                }}
              >
                <span
                  className="block h-1.5 w-3/4 rounded-full opacity-55"
                  style={{ backgroundColor: preset.ink }}
                />
                <span
                  className="block h-1 w-1/2 rounded-full opacity-35"
                  style={{ backgroundColor: preset.ink }}
                />
              </div>
            </div>
            <span className="sticky-picker-name">{preset.label}</span>
          </button>
        ))}
      </div>

      <footer className="shape-picker-footer">
        <span>Click any note to add it directly to the canvas</span>
      </footer>
    </div>,
    document.body
  );
}
