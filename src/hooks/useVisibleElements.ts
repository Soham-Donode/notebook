import { useMemo, useRef, useCallback, useEffect, useState } from 'react';
import { CanvasElement, Viewport } from '../types';
import { computeConnectorGeometry } from '../utils/connectorGeometry';
import {
  usePaneContext,
  usePaneSection,
  usePaneViewport,
} from '../components/Workspace/PaneContext';

/**
 * Viewport culling margin in canvas-space pixels.
 * Elements within this margin of the visible area will be rendered
 * to prevent pop-in during fast panning.
 */
const CULL_MARGIN = 600;

/**
 * Returns the bounding box of an element in canvas-space.
 */
function getElementBounds(el: CanvasElement): { minX: number; minY: number; maxX: number; maxY: number } {
  if (el.type === 'arrow') {
    const { bounds } = computeConnectorGeometry(el);
    return {
      minX: bounds.x,
      minY: bounds.y,
      maxX: bounds.x + bounds.width,
      maxY: bounds.y + bounds.height,
    };
  }

  const width = ('width' in el && typeof el.width === 'number') ? el.width : 320;
  const height = ('height' in el && typeof el.height === 'number' && el.height !== null) ? el.height : 200;

  return {
    minX: el.x,
    minY: el.y,
    maxX: el.x + width,
    maxY: el.y + height,
  };
}

/**
 * Computes which elements are visible in the current viewport.
 * Uses a generous margin so elements pop in before becoming visible.
 */
function filterVisibleElements(
  elements: CanvasElement[],
  viewport: Viewport,
  containerWidth: number,
  containerHeight: number,
): CanvasElement[] {
  // Convert the screen rectangle to canvas-space
  const viewMinX = (0 - viewport.x) / viewport.zoom - CULL_MARGIN;
  const viewMinY = (0 - viewport.y) / viewport.zoom - CULL_MARGIN;
  const viewMaxX = (containerWidth - viewport.x) / viewport.zoom + CULL_MARGIN;
  const viewMaxY = (containerHeight - viewport.y) / viewport.zoom + CULL_MARGIN;

  return elements.filter((el) => {
    const bounds = getElementBounds(el);
    // AABB intersection: NOT completely outside
    return !(
      bounds.maxX < viewMinX ||
      bounds.minX > viewMaxX ||
      bounds.maxY < viewMinY ||
      bounds.minY > viewMaxY
    );
  });
}

/**
 * Hook that returns only the elements visible in the current pane's viewport.
 */
export function useVisibleElements(): CanvasElement[] {
  const { paneId, containerRef } = usePaneContext();
  const activeSection = usePaneSection();
  const viewport = usePaneViewport();

  const elements = activeSection?.elements ?? [];

  const [containerVersion, setContainerVersion] = useState(0);

  useEffect(() => {
    const el =
      containerRef.current ??
      document.querySelector<HTMLElement>(
        `[data-pane-id="${CSS.escape(paneId)}"] [data-canvas-container="true"]`
      );
    if (!el || typeof ResizeObserver === 'undefined') return;
    let lastW = el.clientWidth;
    let lastH = el.clientHeight;
    setContainerVersion((version) => version + 1);
    const ro = new ResizeObserver(() => {
      if (
        Math.abs(el.clientWidth - lastW) > 120 ||
        Math.abs(el.clientHeight - lastH) > 120
      ) {
        lastW = el.clientWidth;
        lastH = el.clientHeight;
        setContainerVersion((v) => v + 1);
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [paneId, containerRef]);

  // Track the last viewport that triggered a re-filter
  const lastFilterViewport = useRef<Viewport>(viewport);
  const lastFilteredRef = useRef<CanvasElement[]>(elements);
  const lastElementsRef = useRef<CanvasElement[] | null>(null);
  const lastContainerVersionRef = useRef(0);

  // Get container size (cached, updated on significant viewport/pane-size change)
  const getContainerSize = useCallback(() => {
    const container =
      containerRef.current ??
      document.querySelector<HTMLElement>(
        `[data-pane-id="${CSS.escape(paneId)}"] [data-canvas-container="true"]`
      );
    if (container) {
      const rect = container.getBoundingClientRect();
      return { width: rect.width, height: rect.height };
    }
    return { width: window.innerWidth - 280, height: window.innerHeight };
  }, [paneId, containerRef]);

  const visible = useMemo(() => {
    const lastVp = lastFilterViewport.current;
    const elementsChanged = elements !== lastElementsRef.current;
    const sizeChanged = containerVersion !== lastContainerVersionRef.current;

    const panDeltaX = Math.abs(viewport.x - lastVp.x) / viewport.zoom;
    const panDeltaY = Math.abs(viewport.y - lastVp.y) / viewport.zoom;
    const zoomChanged = Math.abs(viewport.zoom - lastVp.zoom) > 0.05;
    const panSignificant = panDeltaX > CULL_MARGIN / 2 || panDeltaY > CULL_MARGIN / 2;

    if (!elementsChanged && !panSignificant && !zoomChanged && !sizeChanged) {
      return lastFilteredRef.current;
    }

    const { width, height } = getContainerSize();
    const filtered = filterVisibleElements(elements, viewport, width, height);

    lastFilterViewport.current = viewport;
    lastElementsRef.current = elements;
    lastContainerVersionRef.current = containerVersion;
    lastFilteredRef.current = filtered;

    return filtered;
  }, [elements, viewport, containerVersion, getContainerSize]);

  return visible;
}
