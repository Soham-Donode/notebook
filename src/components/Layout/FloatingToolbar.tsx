import { DrawingModeButton } from './DrawingToolbar';
import { Fragment, type FC, useCallback, useEffect, useId, useRef, useState } from 'react';
import { Paperclip, Hand, MicrophoneIcon, MousePointer2, CornerUpRight, SquarePen } from '../Common/Icons';
import { TOOLBAR_TOOLS, useSettingsStore } from '../../store/useSettingsStore';
import { useUiStore } from '../../store/useUiStore';
import { SHAPE_CATALOG } from '../../utils/shapeGeometry';
import type { StickyNotePreset } from '../../utils/stickyNotes';
import { ShapeGlyph, ShapePicker } from './ShapePicker';
import { StickyNoteGlyph, StickyNotePicker } from './StickyNotePicker';

interface FloatingToolbarProps {
  docked?: boolean;
  onAddDocumentClick: () => void;
  onNewNote: () => void;
  onInsertStickyNote?: (preset: StickyNotePreset) => void;
  onRecordAudio?: () => void;
}

const floatingButton = 'app-control board-button flex shrink-0 items-center justify-center rounded-full';
const dockedButton =
  'app-control split-tool-button flex size-[30px] shrink-0 items-center justify-center rounded-lg transition-colors';

export const FloatingToolbar: FC<FloatingToolbarProps> = ({
  docked = false,
  onAddDocumentClick,
  onNewNote,
  onInsertStickyNote,
  onRecordAudio,
}) => {
  const hidden = useSettingsStore((state) => state.hiddenToolbarTools);
  const activeTool = useUiStore((state) => state.activeTool);
  const setActiveTool = useUiStore((state) => state.setActiveTool);
  const activeShapeKind = useUiStore((state) => state.shapeDefaults.shapeKind ?? 'rectangle');
  const [shapesOpen, setShapesOpen] = useState(false);
  const [stickyOpen, setStickyOpen] = useState(false);
  const shapePickerId = useId();
  const stickyPickerId = useId();
  const shapeBtnRef = useRef<HTMLButtonElement>(null);
  const stickyBtnRef = useRef<HTMLButtonElement>(null);
  const activeShapeLabel = SHAPE_CATALOG.find((item) => item.kind === activeShapeKind)?.label ?? 'Shape';
  const showShapes = shapesOpen && activeTool === 'rect';

  const closeShapes = useCallback((restoreFocus: boolean) => {
    setShapesOpen(false);
    if (restoreFocus) shapeBtnRef.current?.focus({ preventScroll: true });
  }, []);

  const closeSticky = useCallback((restoreFocus: boolean) => {
    setStickyOpen(false);
    if (restoreFocus) stickyBtnRef.current?.focus({ preventScroll: true });
  }, []);

  useEffect(() => {
    if (activeTool !== 'rect') setShapesOpen(false);
  }, [activeTool]);

  const buttonClass = docked ? dockedButton : floatingButton;
  const iconSize = docked ? 15 : 16;

  const buttons = {
    hand: (
      <button
        type="button"
        onClick={() => setActiveTool('hand')}
        title="Hand Tool (Pan canvas) — H"
        aria-pressed={activeTool === 'hand'}
        className={buttonClass}
      >
        <Hand size={iconSize} />
      </button>
    ),
    select: (
      <button
        type="button"
        onClick={() => setActiveTool('select')}
        title="Select Tool — V"
        aria-pressed={activeTool === 'select'}
        className={buttonClass}
      >
        <MousePointer2 size={iconSize} />
      </button>
    ),
    drawing: !docked && <DrawingModeButton />,
    note: (
      <button
        type="button"
        className={buttonClass}
        title="New note (T)"
        aria-label="New note"
        onClick={() => {
          setStickyOpen(false);
          setActiveTool('select');
          onNewNote();
        }}
      >
        <SquarePen size={iconSize} />
      </button>
    ),
    audio: onRecordAudio && (
      <button
        type="button"
        className={buttonClass}
        title="Audio note — record a voice memo"
        aria-label="Record audio note"
        onClick={onRecordAudio}
      >
        <MicrophoneIcon size={iconSize} />
      </button>
    ),
    sticky: onInsertStickyNote && (
      <button
        ref={stickyBtnRef}
        type="button"
        className={buttonClass}
        title="Sticky notes"
        aria-label="Sticky notes"
        aria-haspopup="dialog"
        aria-expanded={stickyOpen}
        aria-controls={stickyOpen ? stickyPickerId : undefined}
        onClick={() => {
          setShapesOpen(false);
          setStickyOpen((prev) => !prev);
        }}
      >
        <StickyNoteGlyph size={iconSize} />
      </button>
    ),
    arrow: (
      <button
        type="button"
        onClick={() => {
          if (activeTool === 'arrow') {
            window.dispatchEvent(new CustomEvent('notebook-flip-arrow-draft'));
          } else {
            setActiveTool('arrow');
          }
        }}
        title="Arrow Tool — A (Straight by default; click again or press 'a' while drawing to flip curve)"
        aria-pressed={activeTool === 'arrow'}
        className={buttonClass}
      >
        <CornerUpRight size={iconSize} />
      </button>
    ),
    shape: (
      <button
        ref={shapeBtnRef}
        type="button"
        onClick={() => {
          if (activeTool !== 'rect') {
            setActiveTool('rect');
            setShapesOpen(true);
          } else {
            setShapesOpen((prev) => !prev);
          }
        }}
        title={`Shapes (${activeShapeLabel}) — R (Hold Shift for 1:1)`}
        aria-label="Shapes tool"
        aria-pressed={activeTool === 'rect'}
        aria-haspopup="dialog"
        aria-expanded={showShapes}
        aria-controls={showShapes ? shapePickerId : undefined}
        className={buttonClass}
      >
        <ShapeGlyph kind={activeShapeKind} size={iconSize} />
      </button>
    ),
    import: (
      <button
        type="button"
        className={buttonClass}
        title="Import PDF, Word, PowerPoint or image"
        aria-label="Import file"
        onClick={onAddDocumentClick}
      >
        <Paperclip size={iconSize} />
      </button>
    ),
  };
  const visible = TOOLBAR_TOOLS.filter(([id]) => buttons[id] && !hidden.includes(id));
  if (!visible.length) return null;
  const shapePicker = !hidden.includes('shape') && showShapes && (
    <ShapePicker id={shapePickerId} anchorRef={shapeBtnRef} onDismiss={closeShapes} />
  );
  const stickyPicker = !hidden.includes('sticky') && stickyOpen && onInsertStickyNote && (
    <StickyNotePicker
      id={stickyPickerId}
      anchorRef={stickyBtnRef}
      onSelect={(preset) => {
        setActiveTool('select');
        onInsertStickyNote(preset);
        setStickyOpen(false);
      }}
      onDismiss={closeSticky}
    />
  );

  const group = (
    <div
      role="group"
      aria-label="Canvas tools"
      className={docked ? 'split-tool-group' : 'board-capsule board-tools'}
    >
      {visible.map(([id]) => (
        <Fragment key={id}>
          {id === 'drawing' && (!hidden.includes('hand') || !hidden.includes('select')) && (
            <span aria-hidden="true" className="board-separator" />
          )}
          {buttons[id]}
        </Fragment>
      ))}
    </div>
  );
  return (
    <>
      {docked ? group : <div className="board-tool-rail">{group}</div>}
      {shapePicker}
      {stickyPicker}
    </>
  );
};
