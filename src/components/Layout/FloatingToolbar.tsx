import { DrawingModeButton } from './DrawingToolbar';
import { type FC } from 'react';
import {
  Paperclip,
  Hand,
  MousePointer2,
  CornerUpRight,
  Square,
  SquarePen,
} from '../Common/Icons';
import { useUiStore } from '../../store/useUiStore';

interface FloatingToolbarProps {
  onAddDocumentClick: () => void;
  onNewNote: () => void;
}

const toolbarButton = 'app-control board-button flex shrink-0 items-center justify-center rounded-full';

export const FloatingToolbar: FC<FloatingToolbarProps> = ({
  onAddDocumentClick,
  onNewNote,
}) => {
  const activeTool = useUiStore((state) => state.activeTool);
  const setActiveTool = useUiStore((state) => state.setActiveTool);

  return (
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
        <DrawingModeButton />
        <button
          type="button"
          className={toolbarButton}
          title="New note (T)"
          aria-label="New note"
          onClick={() => {
            setActiveTool('select');
            onNewNote();
          }}
        >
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
        <button
          type="button"
          className={toolbarButton}
          title="Import PDF, Word, PowerPoint or image"
          aria-label="Import file"
          onClick={onAddDocumentClick}
        >
          <Paperclip size={16} />
        </button>
      </div>
    </div>
  );
};
