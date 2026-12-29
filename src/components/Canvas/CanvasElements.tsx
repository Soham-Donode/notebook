import { memo, useCallback, useMemo } from 'react';
import { useVisibleElements } from '../../hooks/useVisibleElements';
import { useNotesStore } from '../../store/useNotesStore';
import { useThemeStore } from '../../store/useThemeStore';
import { useUiStore } from '../../store/useUiStore';
import { computeA4PageRects, getElementPageIndex, getResolvedA4Config, getResolvedA4Pages } from '../../utils/a4Pages';
import { measureElementBounds } from '../../utils/canvasGrouping';
import { isDarkColor } from '../../utils/color';
import { isInkTool } from '../../utils/inkGeometry';
import { screenToCanvas } from '../../utils/canvasMath';
import {
  getPaneSectionImperative,
  getPaneViewportImperative,
  usePaneContext,
} from '../Workspace/PaneContext';
import { TextCard } from './TextCard';
import { PdfPageCard } from './PdfPageCard';
import { InkStrokeCard } from './InkStrokeCard';
import { ImageCard } from './ImageCard';
import { ArrowCard } from './ArrowCard';
import { RectCard } from './RectCard';
import { EmbedCard } from './EmbedCard';
import { AudioCard } from './AudioCard';
import { ResourceCard } from './ResourceCard';
import { GroupSelectionOverlay } from './GroupSelectionOverlay';
import { AlignmentGuidesOverlay } from './AlignmentGuidesOverlay';
import { ConnectorHandlesOverlay } from './ConnectorHandlesOverlay';

interface CanvasElementsProps {
  onDoubleClickCanvas?: (canvasX: number, canvasY: number) => void;
}

const CanvasElementsInner = ({ onDoubleClickCanvas }: CanvasElementsProps) => {
  const { paneId, tabId, notebookId, sectionId, containerRef } = usePaneContext();
  const visibleElements = useVisibleElements();
  const appIsDark = useThemeStore((state) => state.theme === 'dark');
  const drawing = useUiStore((state) => isInkTool(state.activeTool));
  const kind = useNotesStore(() => getPaneSectionImperative(notebookId, sectionId)?.kind);
  const a4Pages = useNotesStore(() => getPaneSectionImperative(notebookId, sectionId)?.a4Pages);
  const a4Config = useNotesStore(() => getPaneSectionImperative(notebookId, sectionId)?.a4Config);
  const paper = useMemo(() => {
    if (kind !== 'a4-pages') return undefined;
    const rects = computeA4PageRects(getResolvedA4Pages({ a4Pages }), getResolvedA4Config({ a4Config }));
    return { rects, dark: rects.map((rect) => isDarkColor(rect.backgroundColor)) };
  }, [kind, a4Pages, a4Config]);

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

  const cards = useMemo(() => visibleElements.map((el) => {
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
    if (el.type === 'ink') {
      const dark = paper ? paper.dark[getElementPageIndex(measureElementBounds(el), paper.rects)] ?? false : appIsDark;
      return <InkStrokeCard key={el.id} stroke={el} dark={dark} />;
    }
    if (el.type === 'embed') {
      const dark = paper ? paper.dark[getElementPageIndex(measureElementBounds(el),paper.rects)] ?? false : appIsDark;
      return <EmbedCard key={el.id} element={el} dark={dark}/>;
    }
    if (el.type === 'audio') {
      return <AudioCard key={el.id} element={el} />;
    }
    if (el.type === 'resource') {
      return <ResourceCard key={el.id} element={el} />;
    }
    return null;
  }), [visibleElements, handleDoubleClickLocked, paper, appIsDark]);

  return (
    <>
      {cards}
      {!drawing && <GroupSelectionOverlay />}
      <ConnectorHandlesOverlay />
      <AlignmentGuidesOverlay />
    </>
  );
};

export const CanvasElements = memo(CanvasElementsInner);
