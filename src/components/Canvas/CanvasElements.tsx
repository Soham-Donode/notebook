import { memo, useCallback } from 'react';
import { useVisibleElements } from '../../hooks/useVisibleElements';
import { screenToCanvas } from '../../utils/canvasMath';
import {
  getPaneViewportImperative,
  usePaneContext,
} from '../Workspace/PaneContext';
import { TextCard } from './TextCard';
import { PdfPageCard } from './PdfPageCard';
import { ImageCard } from './ImageCard';
import { ArrowCard } from './ArrowCard';
import { RectCard } from './RectCard';
import { GroupSelectionOverlay } from './GroupSelectionOverlay';
import { AlignmentGuidesOverlay } from './AlignmentGuidesOverlay';
import { ConnectorHandlesOverlay } from './ConnectorHandlesOverlay';

interface CanvasElementsProps {
  onDoubleClickCanvas?: (canvasX: number, canvasY: number) => void;
}

const CanvasElementsInner = ({ onDoubleClickCanvas }: CanvasElementsProps) => {
  const { paneId, tabId, notebookId, sectionId, containerRef } = usePaneContext();
  const visibleElements = useVisibleElements();

  // Stable callback for locked PDF/Image double-click → create text at click point
  const handleDoubleClickLocked = useCallback(
    (clientX: number, clientY: number) => {
      const container =
        containerRef.current ??
        document.querySelector<HTMLElement>(
          `[data-pane-id="${paneId}"] [data-canvas-container="true"]`
        );
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const viewport = getPaneViewportImperative(paneId, tabId, notebookId, sectionId);
      const coords = screenToCanvas(clientX, clientY, viewport, rect);
      onDoubleClickCanvas?.(coords.x, coords.y);
    },
    [paneId, tabId, notebookId, sectionId, containerRef, onDoubleClickCanvas]
  );

  return (
    <>
      {visibleElements.map((el) => {
        if (el.type === 'text') {
          return <TextCard key={el.id} element={el} />;
        }
        if (el.type === 'pdf-page') {
          return (
            <PdfPageCard
              key={el.id}
              element={el}
              onDoubleClickLocked={handleDoubleClickLocked}
            />
          );
        }
        if (el.type === 'image') {
          return (
            <ImageCard
              key={el.id}
              element={el}
              onDoubleClickLocked={handleDoubleClickLocked}
            />
          );
        }
        if (el.type === 'arrow') {
          return <ArrowCard key={el.id} element={el} />;
        }
        if (el.type === 'rect') {
          return <RectCard key={el.id} element={el} />;
        }
        return null;
      })}
      <GroupSelectionOverlay />
      <ConnectorHandlesOverlay />
      <AlignmentGuidesOverlay />
    </>
  );
};

export const CanvasElements = memo(CanvasElementsInner);
