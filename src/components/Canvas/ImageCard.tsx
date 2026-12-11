import {
  type FC,
  memo,
  useRef,
  useEffect,
  useCallback,
} from 'react';
import { ImageElement } from '../../types';
import { useNotesStore } from '../../store/useNotesStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useThemeStore } from '../../store/useThemeStore';
import { useUiStore } from '../../store/useUiStore';
import { usePageImageUrl } from '../../hooks/usePageImageUrl';
import { isDarkCanvasSurfaceForElement } from '../../utils/a4Pages';
import { resolveShapeColor } from '../../utils/color';
import { type CanvasBox, getElementGroupIds, getSelectableGroupId } from '../../utils/canvasGrouping';
import {
  type DragSnapSession,
  collectNeighborBoxes,
  computeResizeSnap,
  createDragSnapSession,
} from '../../utils/canvasAlignment';
import {
  getPaneSectionImperative,
  getPaneViewportImperative,
  usePaneContext,
  usePaneSection,
  usePaneUiSelector,
} from '../Workspace/PaneContext';
import {
  applyLiveDragTransforms,
  clearLiveDragTransforms,
  enterGroupFromElement,
  prepareDragSelectionForElement,
  selectElementAtScope,
  toggleElementSelectionAtScope,
} from '../../utils/elementActions';

interface ImageCardProps {
  element: ImageElement;
  onDoubleClickLocked?: (clientX: number, clientY: number) => void;
}

type CornerKey = 'nw' | 'ne' | 'sw' | 'se';

const CORNER_RADII_HANDLES: Array<{
  key: CornerKey;
  ux: number;
  uy: number;
  cursor: string;
}> = [
  { key: 'nw', ux: 1, uy: 1, cursor: 'cursor-nwse-resize' },
  { key: 'ne', ux: -1, uy: 1, cursor: 'cursor-nesw-resize' },
  { key: 'sw', ux: 1, uy: -1, cursor: 'cursor-nesw-resize' },
  { key: 'se', ux: -1, uy: -1, cursor: 'cursor-nwse-resize' },
];

function computeCornerRadiusMetrics(width: number, height: number, rawRadius: number) {
  const minSide = Math.max(1, Math.min(width, height));
  const maxRadius = Math.floor(minSide / 2);
  const effectiveRadius = Math.max(0, Math.min(maxRadius, Math.round(rawRadius)));
  const basePad = Math.min(20, Math.max(12, Math.round(minSide * 0.2)));
  const maxDotInset = Math.max(basePad, maxRadius - 4);
  const inset = Math.min(maxDotInset, Math.max(basePad, Math.round(basePad + effectiveRadius * 0.55)));
  return { maxRadius, effectiveRadius, inset };
}

const ImageCardInner: FC<ImageCardProps> = ({ element, onDoubleClickLocked }) => {
  const { paneId, tabId, notebookId, sectionId } = usePaneContext();
  const paneTarget = { paneId, tabId, notebookId, sectionId };
  const section = usePaneSection();
  const theme = useThemeStore((state) => state.theme);
  const isDarkSurface = isDarkCanvasSurfaceForElement(element, section, theme === 'dark');
  const cardRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const radiusBadgeRef = useRef<HTMLDivElement>(null);
  const dotRefs = useRef<Record<CornerKey, HTMLDivElement | null>>({
    nw: null,
    ne: null,
    sw: null,
    se: null,
  });
  const imageUrl = usePageImageUrl(element.imageKey, notebookId);

  // Store actions
  const moveElement = useNotesStore((state) => state.moveElement);
  const moveElements = useNotesStore((state) => state.moveElements);
  const updateElement = useNotesStore((state) => state.updateElement);

  // UI state
  const selectedId = usePaneUiSelector((state) => state.selectedId);
  const selectedIds = usePaneUiSelector((state) => state.selectedIds);
  const activeGroupId = usePaneUiSelector((state) => state.activeGroupId);
  const setSelectedId = useUiStore((state) => state.setSelectedId);
  const setActiveGroupId = useUiStore((state) => state.setActiveGroupId);
  const activeTool = useUiStore((state) => state.activeTool);

  const isSelected = selectedId === element.id || selectedIds.includes(element.id);
  const isMultiSelected = selectedIds.length > 1;
  const isGroupedAtScope = getSelectableGroupId(element, activeGroupId) !== null;

  // Drag interaction refs
  const isDraggingRef = useRef(false);
  const didDragRef = useRef(false);
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    elX: number;
    elY: number;
    draggedIds: string[];
    startPositions: Record<string, { type: string; x: number; y: number }>;
    snapSession: DragSnapSession | null;
  } | null>(null);

  // Resize interaction refs
  const isResizingRef = useRef(false);
  const resizeStartRef = useRef<{
    clientX: number;
    clientY: number;
    startWidth: number;
    startHeight: number;
    startX: number;
    startY: number;
    handle: 'se' | 'sw' | 'ne' | 'nw';
    neighbors: CanvasBox[];
    lastBox?: CanvasBox;
  } | null>(null);
  const currentDimensionsRef = useRef({ width: element.width, height: element.height });

  // Corner radius drag refs (zero React re-renders during live drag)
  const isRadiusDraggingRef = useRef(false);
  const radiusDragStartRef = useRef<{
    corner: CornerKey;
    ux: number;
    uy: number;
    clientX: number;
    clientY: number;
    startRadius: number;
    maxRadius: number;
  } | null>(null);
  const liveRadiusRef = useRef(element.borderRadius ?? 0);

  const applyCornerDotInsetToDom = useCallback((insetPx: number) => {
    for (const { key, ux, uy } of CORNER_RADII_HANDLES) {
      const dot = dotRefs.current[key];
      if (!dot) continue;
      if (ux > 0) {
        dot.style.left = `${insetPx}px`;
        dot.style.right = '';
      } else {
        dot.style.right = `${insetPx}px`;
        dot.style.left = '';
      }
      if (uy > 0) {
        dot.style.top = `${insetPx}px`;
        dot.style.bottom = '';
      } else {
        dot.style.bottom = `${insetPx}px`;
        dot.style.top = '';
      }
    }
  }, []);

  useEffect(() => {
    if (!isResizingRef.current) {
      currentDimensionsRef.current = { width: element.width, height: element.height };
      if (cardRef.current) {
        cardRef.current.style.width = `${element.width}px`;
        cardRef.current.style.height = `${element.height}px`;
      }
    }
  }, [element.width, element.height]);

  useEffect(() => {
    if (!isRadiusDraggingRef.current) {
      const { effectiveRadius, inset } = computeCornerRadiusMetrics(
        element.width,
        element.height,
        element.borderRadius ?? 0
      );
      liveRadiusRef.current = effectiveRadius;
      if (frameRef.current) {
        frameRef.current.style.borderRadius = `${effectiveRadius}px`;
      }
      applyCornerDotInsetToDom(inset);
    }
  }, [element.borderRadius, element.width, element.height, applyCornerDotInsetToDom]);


  // Pointer drag for moving the card (P7/P8: read current zoom dynamically)
  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      const target = e.target as HTMLElement;
      if (
        target.closest('button') ||
        target.closest('[data-lock-badge]') ||
        target.closest('[data-resize-handle]') ||
        target.closest('[data-radius-handle]')
      ) {
        if (activeTool !== 'select') return;
        e.stopPropagation();
        return;
      }

      if (activeTool !== 'select') return;

      if (element.isLocked) {
        if (e.button === 0) {
          e.stopPropagation();
          if (!e.shiftKey) {
            if (e.metaKey || e.ctrlKey) {
              const gids = getElementGroupIds(element);
              setActiveGroupId(gids.length > 0 ? gids[gids.length - 1] : null, paneId);
              setSelectedId(element.id, paneId);
            } else {
              const { selectedIds: curIds, selectedId: curId } = useUiStore.getState().getPaneUi(paneId);
              const alreadyPart = curIds.includes(element.id) && curIds.length > 1;
              if (!alreadyPart && curId !== element.id) {
                selectElementAtScope(element, paneTarget);
              }
            }
          }
        }
        return;
      }

      e.stopPropagation();
      if (e.shiftKey) return;

      let draggedIds: string[];
      if (e.metaKey || e.ctrlKey) {
        const gids = getElementGroupIds(element);
        setActiveGroupId(gids.length > 0 ? gids[gids.length - 1] : null, paneId);
        setSelectedId(element.id, paneId);
        draggedIds = [element.id];
      } else {
        draggedIds = prepareDragSelectionForElement(element, paneTarget);
      }

      e.currentTarget.setPointerCapture(e.pointerId);
      isDraggingRef.current = true;
      didDragRef.current = false;

      const currentSec = getPaneSectionImperative(notebookId, sectionId);

      const startPositions: Record<string, { type: string; x: number; y: number }> = {};

      for (const id of draggedIds) {
        const el = currentSec?.elements.find((item) => item.id === id);
        if (el && !('isLocked' in el && el.isLocked)) {
          startPositions[id] = { type: el.type, x: el.x, y: el.y };
        }
      }

      dragStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        elX: element.x,
        elY: element.y,
        draggedIds,
        startPositions,
        snapSession: currentSec ? createDragSnapSession(currentSec.elements, draggedIds) : null,
      };
    },
    [element, setSelectedId, setActiveGroupId, activeTool, paneId, tabId, notebookId, sectionId]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!isDraggingRef.current || !dragStartRef.current) return;

      const currentSec = getPaneSectionImperative(notebookId, sectionId);
      const currentZoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;

      const rawDx = (e.clientX - dragStartRef.current.clientX) / currentZoom;
      const rawDy = (e.clientY - dragStartRef.current.clientY) / currentZoom;
      if (Math.abs(e.clientX - dragStartRef.current.clientX) > 3 || Math.abs(e.clientY - dragStartRef.current.clientY) > 3) {
        didDragRef.current = true;
      }
      const snap = dragStartRef.current.snapSession?.resolve(rawDx, rawDy, {
        zoom: currentZoom,
        disableSnap: e.altKey,
        snapToGrid: useSettingsStore.getState().snapToGrid,
      });
      const dx = snap ? snap.dx : rawDx;
      const dy = snap ? snap.dy : rawDy;
      useUiStore.getState().setAlignmentGuides(snap ? snap.guides : [], paneId);

      const draggedIds = dragStartRef.current.draggedIds;
      const offsets = draggedIds
        .map((id) => {
          const orig = dragStartRef.current?.startPositions[id];
          return orig ? { id, type: orig.type as any, x: orig.x, y: orig.y } : null;
        })
        .filter((item): item is { id: string; type: any; x: number; y: number } => item !== null);
      applyLiveDragTransforms(offsets, currentSec?.elements ?? [], dx, dy, paneId);
    },
    [paneId, tabId, notebookId, sectionId]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent) => {
      useUiStore.getState().clearAlignmentGuides(paneId);
      if (isDraggingRef.current && dragStartRef.current) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // pointer may already be released
        }
        isDraggingRef.current = false;

        const currentZoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;

        const rawDx = (e.clientX - dragStartRef.current.clientX) / currentZoom;
        const rawDy = (e.clientY - dragStartRef.current.clientY) / currentZoom;
        const snap = dragStartRef.current.snapSession?.resolve(rawDx, rawDy, {
          zoom: currentZoom,
          disableSnap: e.altKey,
          snapToGrid: useSettingsStore.getState().snapToGrid,
        });
        const dx = snap ? snap.dx : rawDx;
        const dy = snap ? snap.dy : rawDy;
        const draggedIds = dragStartRef.current.draggedIds;
        const startPositions = dragStartRef.current.startPositions;
        dragStartRef.current = null;

        clearLiveDragTransforms(
          draggedIds.map((id) => ({ id, type: startPositions[id]?.type ?? '' })),
          paneId
        );

        const target = { paneId, tabId, notebookId, sectionId };
        if (draggedIds.length > 1) {
          moveElements(draggedIds, dx, dy, true, target);
        } else {
          moveElement(element.id, element.x + dx, element.y + dy, true, target);
        }
      }
    },
    [element.id, element.x, element.y, moveElement, moveElements, paneId, tabId, notebookId, sectionId]
  );

  // Resize pointer handlers
  const handleResizePointerDown = (
    e: React.PointerEvent,
    handle: 'se' | 'sw' | 'ne' | 'nw'
  ) => {
    if (element.isLocked || activeTool !== 'select') return;
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0) return;

    const currentSec = getPaneSectionImperative(notebookId, sectionId);

    e.currentTarget.setPointerCapture(e.pointerId);
    isResizingRef.current = true;
    resizeStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startWidth: currentDimensionsRef.current.width,
      startHeight: currentDimensionsRef.current.height,
      startX: element.x,
      startY: element.y,
      handle,
      neighbors: currentSec ? collectNeighborBoxes(currentSec.elements, new Set([element.id])) : [],
    };
  };

  const handleResizePointerMove = (e: React.PointerEvent) => {
    if (!isResizingRef.current || !resizeStartRef.current) return;
    e.stopPropagation();

    const zoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;

    const start = resizeStartRef.current;
    const dx = (e.clientX - start.clientX) / zoom;
    const aspectRatio = Math.max(0.1, start.startWidth / start.startHeight);

    let nextWidth = start.startWidth;
    let nextHeight = start.startHeight;
    let nextX = start.startX;
    let nextY = start.startY;

    if (start.handle === 'se') {
      nextWidth = Math.max(80, Math.round(start.startWidth + dx));
      nextHeight = Math.max(60, Math.round(nextWidth / aspectRatio));
    } else if (start.handle === 'sw') {
      nextWidth = Math.max(80, Math.round(start.startWidth - dx));
      nextHeight = Math.max(60, Math.round(nextWidth / aspectRatio));
      nextX = start.startX - (nextWidth - start.startWidth);
    } else if (start.handle === 'ne') {
      nextWidth = Math.max(80, Math.round(start.startWidth + dx));
      nextHeight = Math.max(60, Math.round(nextWidth / aspectRatio));
      nextY = start.startY - (nextHeight - start.startHeight);
    } else if (start.handle === 'nw') {
      nextWidth = Math.max(80, Math.round(start.startWidth - dx));
      nextHeight = Math.max(60, Math.round(nextWidth / aspectRatio));
      nextX = start.startX - (nextWidth - start.startWidth);
      nextY = start.startY - (nextHeight - start.startHeight);
    }

    const snapped = computeResizeSnap(
      { x: nextX, y: nextY, width: nextWidth, height: nextHeight },
      start.handle,
      start.neighbors,
      {
        zoom,
        disableSnap: e.altKey,
        snapToGrid: useSettingsStore.getState().snapToGrid,
        aspectRatio,
        minWidth: 80,
        minHeight: 60,
      }
    );
    useUiStore.getState().setAlignmentGuides(snapped.guides, paneId);

    const finalBox = {
      x: Math.round(snapped.box.x),
      y: Math.round(snapped.box.y),
      width: Math.max(80, Math.round(snapped.box.width)),
      height: Math.max(60, Math.round(snapped.box.height)),
    };
    start.lastBox = finalBox;
    currentDimensionsRef.current = { width: finalBox.width, height: finalBox.height };
    if (cardRef.current) {
      if (start.handle !== 'se') {
        cardRef.current.style.transform = `translate(${finalBox.x}px, ${finalBox.y}px)`;
      }
      cardRef.current.style.width = `${finalBox.width}px`;
      cardRef.current.style.height = `${finalBox.height}px`;
    }
    const { effectiveRadius, inset } = computeCornerRadiusMetrics(
      finalBox.width,
      finalBox.height,
      element.borderRadius ?? 0
    );
    if (frameRef.current) {
      frameRef.current.style.borderRadius = `${effectiveRadius}px`;
    }
    applyCornerDotInsetToDom(inset);
  };

  const handleRadiusPointerDown = (
    e: React.PointerEvent,
    corner: (typeof CORNER_RADII_HANDLES)[number]
  ) => {
    e.stopPropagation();
    if (e.button !== 0 || element.isLocked) return;
    e.currentTarget.setPointerCapture(e.pointerId);

    const { maxRadius, effectiveRadius } = computeCornerRadiusMetrics(
      currentDimensionsRef.current.width,
      currentDimensionsRef.current.height,
      element.borderRadius ?? 0
    );
    isRadiusDraggingRef.current = true;
    liveRadiusRef.current = effectiveRadius;
    radiusDragStartRef.current = {
      corner: corner.key,
      ux: corner.ux,
      uy: corner.uy,
      clientX: e.clientX,
      clientY: e.clientY,
      startRadius: effectiveRadius,
      maxRadius,
    };

    if (radiusBadgeRef.current) {
      radiusBadgeRef.current.textContent = `${effectiveRadius} px`;
      radiusBadgeRef.current.style.opacity = '1';
      radiusBadgeRef.current.style.left = corner.ux > 0 ? '24px' : '';
      radiusBadgeRef.current.style.right = corner.ux < 0 ? '24px' : '';
      radiusBadgeRef.current.style.top = corner.uy > 0 ? '-28px' : '';
      radiusBadgeRef.current.style.bottom = corner.uy < 0 ? '-28px' : '';
    }
  };

  const handleRadiusPointerMove = (e: React.PointerEvent) => {
    if (!isRadiusDraggingRef.current || !radiusDragStartRef.current) return;
    e.stopPropagation();
    const start = radiusDragStartRef.current;
    const zoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;
    const dx = (e.clientX - start.clientX) / zoom;
    const dy = (e.clientY - start.clientY) / zoom;
    const diagDelta = (dx * start.ux + dy * start.uy) / Math.SQRT2;
    let nextRadius = Math.max(0, Math.min(start.maxRadius, Math.round(start.startRadius + diagDelta * 1.35)));
    if (e.shiftKey) {
      nextRadius = Math.min(start.maxRadius, Math.round(nextRadius / 4) * 4);
    }
    liveRadiusRef.current = nextRadius;

    const { inset } = computeCornerRadiusMetrics(
      currentDimensionsRef.current.width,
      currentDimensionsRef.current.height,
      nextRadius
    );
    if (frameRef.current) {
      frameRef.current.style.borderRadius = `${nextRadius}px`;
    }
    applyCornerDotInsetToDom(inset);
    if (radiusBadgeRef.current) {
      radiusBadgeRef.current.textContent = `${nextRadius} px`;
    }
  };

  const handleRadiusPointerUp = (e: React.PointerEvent) => {
    if (!isRadiusDraggingRef.current) return;
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignored
    }
    isRadiusDraggingRef.current = false;
    radiusDragStartRef.current = null;
    if (radiusBadgeRef.current) {
      radiusBadgeRef.current.style.opacity = '0';
    }
    const nextRadius = liveRadiusRef.current;
    if (nextRadius !== (element.borderRadius ?? 0)) {
      updateElement(element.id, { borderRadius: nextRadius }, true, paneTarget);
    }
  };

  const handleResizePointerUp = (e: React.PointerEvent) => {
    useUiStore.getState().clearAlignmentGuides(paneId);
    if (isResizingRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignored
      }
      const start = resizeStartRef.current;
      isResizingRef.current = false;
      resizeStartRef.current = null;

      if (start?.lastBox && (start.handle === 'sw' || start.handle === 'ne' || start.handle === 'nw')) {
        moveElement(element.id, start.lastBox.x, start.lastBox.y, false, paneTarget);
      }

      updateElement(
        element.id,
        {
          width: currentDimensionsRef.current.width,
          height: currentDimensionsRef.current.height,
        },
        true,
        paneTarget
      );
    }
  };

  return (
    <div
      ref={cardRef}
      id={`image-card-${element.id}`}
      data-element-id={element.id}
      onClick={(e) => {
        if (activeTool !== 'select') return;
        e.stopPropagation();
        if (didDragRef.current) {
          didDragRef.current = false;
          return;
        }
        if (e.shiftKey) {
          toggleElementSelectionAtScope(element, paneTarget);
          return;
        }
        if (e.metaKey || e.ctrlKey) {
          const gids = getElementGroupIds(element);
          setActiveGroupId(gids.length > 0 ? gids[gids.length - 1] : null, paneId);
          setSelectedId(element.id, paneId);
          return;
        }
        selectElementAtScope(element, paneTarget);
      }}
      onDoubleClick={(e) => {
        if (activeTool !== 'select') return;
        if (isGroupedAtScope) {
          e.stopPropagation();
          enterGroupFromElement(element, paneTarget);
          return;
        }
        if (element.isLocked) {
          e.stopPropagation();
          onDoubleClickLocked?.(e.clientX, e.clientY);
        }
      }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={`group absolute select-none ${
        element.isLocked || activeTool === 'hand' ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
      } ${
        isSelected
          ? 'ring-[1.5px] ring-neutral-900 dark:ring-white'
          : ''
      }`}
      style={{
        transform: `translate(${element.x}px, ${element.y}px)`,
        width: `${element.width}px`,
        height: `${element.height}px`,
        zIndex: element.zIndex,
      }}
    >
      {(() => {
        const { effectiveRadius } = computeCornerRadiusMetrics(
          element.width,
          element.height,
          element.borderRadius ?? 0
        );
        const borderWidth = Math.max(0, element.borderWidth ?? 0);
        const resolvedBorderColor = resolveShapeColor(element.borderColor, isDarkSurface);
        return (
          <div
            ref={frameRef}
            className="w-full h-full overflow-hidden flex items-center justify-center pointer-events-auto box-border"
            style={{
              borderRadius: `${effectiveRadius}px`,
              border: borderWidth > 0 ? `${borderWidth}px solid ${resolvedBorderColor}` : undefined,
            }}
          >
            {imageUrl ? (
              <img
                src={imageUrl}
                alt={element.name || 'Attachment'}
                className="w-full h-full block object-fill pointer-events-none select-none"
                draggable={false}
              />
            ) : (
              <div className="w-full h-full flex items-center justify-center bg-black/[0.04] dark:bg-white/[0.05] text-gray-400 text-xs">
                Loading image…
              </div>
            )}
          </div>
        );
      })()}

      {/* Live corner-radius pill indicator while dragging */}
      <div
        ref={radiusBadgeRef}
        aria-hidden="true"
        className="pointer-events-none absolute z-40 rounded-md bg-neutral-900/90 px-2 py-0.5 text-[11px] font-medium tabular-nums text-white shadow-md backdrop-blur-sm transition-opacity duration-100 dark:bg-white/95 dark:text-neutral-900"
        style={{ opacity: 0 }}
      />

      {/* 4 Inner Corner-Radius Dots + 4 Outer Corner Resize Handles */}
      {isSelected && !isMultiSelected && !element.isLocked && activeTool !== 'hand' && (
        <>
          {CORNER_RADII_HANDLES.map((corner) => {
            const { inset } = computeCornerRadiusMetrics(
              element.width,
              element.height,
              element.borderRadius ?? 0
            );
            return (
              <div
                key={corner.key}
                ref={(node) => {
                  dotRefs.current[corner.key] = node;
                }}
                data-radius-handle={corner.key}
                onPointerDown={(e) => handleRadiusPointerDown(e, corner)}
                onPointerMove={handleRadiusPointerMove}
                onPointerUp={handleRadiusPointerUp}
                onPointerCancel={handleRadiusPointerUp}
                title="Drag inward to adjust corner radius"
                className={`absolute -translate-x-1/2 -translate-y-1/2 w-4 h-4 flex items-center justify-center group/rad z-30 ${corner.cursor}`}
                style={{
                  pointerEvents: 'auto',
                  ...(corner.ux > 0 ? { left: `${inset}px` } : { right: `${inset}px`, transform: 'translate(50%, -50%)' }),
                  ...(corner.uy > 0
                    ? { top: `${inset}px` }
                    : {
                        bottom: `${inset}px`,
                        transform: corner.ux > 0 ? 'translate(-50%, 50%)' : 'translate(50%, 50%)',
                      }),
                }}
              >
                <div className="w-2.5 h-2.5 rounded-full bg-white dark:bg-[#1e2025] border-[1.5px] border-neutral-800 dark:border-white shadow-sm group-hover/rad:scale-125 transition-transform" />
              </div>
            );
          })}

          {/* Bottom-right corner (primary resize handle) */}
          <div
            data-resize-handle="se"
            onPointerDown={(e) => handleResizePointerDown(e, 'se')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            title="Drag to resize"
            className="absolute -bottom-2 -right-2 w-4 h-4 cursor-nwse-resize flex items-center justify-center group/se z-30"
            style={{ pointerEvents: 'auto' }}
          >
            <div className="w-3 h-3 rounded-full bg-white border-2 border-black group-hover/se:scale-125 transition-transform shadow-md" />
          </div>

          {/* Bottom-left corner */}
          <div
            data-resize-handle="sw"
            onPointerDown={(e) => handleResizePointerDown(e, 'sw')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            title="Drag to resize"
            className="absolute -bottom-2 -left-2 w-4 h-4 cursor-nesw-resize flex items-center justify-center group/sw z-30"
            style={{ pointerEvents: 'auto' }}
          >
            <div className="w-3 h-3 rounded-full bg-white border-2 border-black group-hover/sw:scale-125 transition-transform shadow-md" />
          </div>

          {/* Top-right corner */}
          <div
            data-resize-handle="ne"
            onPointerDown={(e) => handleResizePointerDown(e, 'ne')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            title="Drag to resize"
            className="absolute -top-2 -right-2 w-4 h-4 cursor-nesw-resize flex items-center justify-center group/ne z-30"
            style={{ pointerEvents: 'auto' }}
          >
            <div className="w-3 h-3 rounded-full bg-white border-2 border-black group-hover/ne:scale-125 transition-transform shadow-md" />
          </div>

          {/* Top-left corner */}
          <div
            data-resize-handle="nw"
            onPointerDown={(e) => handleResizePointerDown(e, 'nw')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            title="Drag to resize"
            className="absolute -top-2 -left-2 w-4 h-4 cursor-nwse-resize flex items-center justify-center group/nw z-30"
            style={{ pointerEvents: 'auto' }}
          >
            <div className="w-3 h-3 rounded-full bg-white border-2 border-black group-hover/nw:scale-125 transition-transform shadow-md" />
          </div>
        </>
      )}
    </div>
  );
};

export const ImageCard = memo(ImageCardInner, (prev, next) => {
  const pe = prev.element;
  const ne = next.element;
  return (
    pe.id === ne.id &&
    pe.x === ne.x &&
    pe.y === ne.y &&
    pe.width === ne.width &&
    pe.height === ne.height &&
    pe.isLocked === ne.isLocked &&
    pe.borderRadius === ne.borderRadius &&
    pe.borderWidth === ne.borderWidth &&
    pe.borderColor === ne.borderColor &&
    pe.zIndex === ne.zIndex &&
    pe.imageKey === ne.imageKey &&
    pe.name === ne.name &&
    pe.groupIds === ne.groupIds &&
    prev.onDoubleClickLocked === next.onDoubleClickLocked
  );
});
