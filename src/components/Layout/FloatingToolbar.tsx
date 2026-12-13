import { DrawingModeButton } from './DrawingToolbar';
import { type FC, useCallback, useEffect, useId, useRef, useState } from 'react';
import {
  Paperclip,
  Hand,
  MicrophoneIcon,
  MousePointer2,
  CornerUpRight,
  SquarePen,
} from '../Common/Icons';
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

  const buttons = (
    <>
      <button
        type="button"
        onClick={() => setActiveTool('hand')}
        title="Hand Tool (Pan canvas) — H"
        aria-pressed={activeTool === 'hand'}
        className={buttonClass}
      >
        <Hand size={iconSize} />
      </button>
      <button
        type="button"
        onClick={() => setActiveTool('select')}
        title="Select Tool — V"
        aria-pressed={activeTool === 'select'}
        className={buttonClass}
      >
        <MousePointer2 size={iconSize} />
      </button>
      {!docked && (
        <>
          <span aria-hidden="true" className="board-separator" />
          <DrawingModeButton />
        </>
      )}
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
      {onRecordAudio && (
        <button
          type="button"
          className={buttonClass}
          title="Audio note — record a voice memo"
          aria-label="Record audio note"
          onClick={onRecordAudio}
        >
          <MicrophoneIcon size={iconSize} />
        </button>
      )}
      {onInsertStickyNote && (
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
      )}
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
      <button
        type="button"
        className={buttonClass}
        title="Import PDF, Word, PowerPoint or image"
        aria-label="Import file"
        onClick={onAddDocumentClick}
      >
        <Paperclip size={iconSize} />
      </button>
    </>
  );

  const shapePicker = showShapes && (
    <ShapePicker id={shapePickerId} anchorRef={shapeBtnRef} onDismiss={closeShapes} />
  );
  const stickyPicker = stickyOpen && onInsertStickyNote && (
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

  if (docked) {
    return (
      <>
        <div role="group" aria-label="Canvas tools" className="flex flex-col items-center gap-0.5">
          {buttons}
        </div>
        {shapePicker}
        {stickyPicker}
      </>
    );
  }

  return (
    <>
      <div className="board-tool-rail">
        <div role="group" aria-label="Canvas tools" className="board-capsule board-tools">
          {buttons}
        </div>
      </div>
      {shapePicker}
      {stickyPicker}
    </>
  );
};
