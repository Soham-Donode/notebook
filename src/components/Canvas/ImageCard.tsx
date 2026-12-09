import {
  type FC,
  memo,
  useRef,
  useState,
  useEffect,
  useCallback,
} from 'react';
import { ImageElement } from '../../types';
import { useNotesStore } from '../../store/useNotesStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useUiStore } from '../../store/useUiStore';
import { getPageImageUrl } from '../../store/imageStore';
import { ElementQuickActions } from './ElementQuickActions';
import { type CanvasBox, getElementGroupIds, getSelectableGroupId } from '../../utils/canvasGrouping';
import {
  type DragSnapSession,
  collectNeighborBoxes,
  computeResizeSnap,
  createDragSnapSession,
} from '../../utils/canvasAlignment';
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

const ImageCardInner: FC<ImageCardProps> = ({ element, onDoubleClickLocked }) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);

  // Store actions
  const moveElement = useNotesStore((state) => state.moveElement);
  const moveElements = useNotesStore((state) => state.moveElements);
  const updateElement = useNotesStore((state) => state.updateElement);

  // UI state
  const selectedId = useUiStore((state) => state.selectedId);
  const selectedIds = useUiStore((state) => state.selectedIds);
  const activeGroupId = useUiStore((state) => state.activeGroupId);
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

  useEffect(() => {
    if (!isResizingRef.current) {
      currentDimensionsRef.current = { width: element.width, height: element.height };
      if (cardRef.current) {
        cardRef.current.style.width = `${element.width}px`;
        cardRef.current.style.height = `${element.height}px`;
      }
    }
  }, [element.width, element.height]);

  // Fetch memoized object URL from IDB
  useEffect(() => {
    let isCancelled = false;
    getPageImageUrl(element.imageKey).then((url) => {
      if (!isCancelled && url) {
        setImageUrl(url);
      }
    });
    return () => {
      isCancelled = true;
    };
  }, [element.imageKey]);

  // Pointer drag for moving the card (P7/P8: read current zoom dynamically)
  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      const target = e.target as HTMLElement;
      if (
        target.closest('button') ||
        target.closest('[data-control-bar]') ||
        target.closest('[data-lock-badge]') ||
        target.closest('[data-resize-handle]')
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
              setActiveGroupId(gids.length > 0 ? gids[gids.length - 1] : null);
              setSelectedId(element.id);
            } else {
              const { selectedIds: curIds, selectedId: curId } = useUiStore.getState();
              const alreadyPart = curIds.includes(element.id) && curIds.length > 1;
              if (!alreadyPart && curId !== element.id) {
                selectElementAtScope(element);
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
        setActiveGroupId(gids.length > 0 ? gids[gids.length - 1] : null);
        setSelectedId(element.id);
        draggedIds = [element.id];
      } else {
        draggedIds = prepareDragSelectionForElement(element);
      }

      e.currentTarget.setPointerCapture(e.pointerId);
      isDraggingRef.current = true;
      didDragRef.current = false;

      const state = useNotesStore.getState();
      const currentNb = state.notebooks.find((nb) => nb.id === state.activeNotebookId);
      const currentSec = currentNb?.sections.find((s) => s.id === state.activeSectionId);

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
    [element, setSelectedId, setActiveGroupId, activeTool]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!isDraggingRef.current || !dragStartRef.current) return;

      const state = useNotesStore.getState();
      const currentNb = state.notebooks.find((nb) => nb.id === state.activeNotebookId);
      const currentSec = currentNb?.sections.find((s) => s.id === state.activeSectionId);
      const currentZoom = currentSec?.viewport.zoom ?? 1;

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
      useUiStore.getState().setAlignmentGuides(snap ? snap.guides : []);

      const draggedIds = dragStartRef.current.draggedIds;
      const offsets = draggedIds
        .map((id) => {
          const orig = dragStartRef.current?.startPositions[id];
          return orig ? { id, type: orig.type as any, x: orig.x, y: orig.y } : null;
        })
        .filter((item): item is { id: string; type: any; x: number; y: number } => item !== null);
      applyLiveDragTransforms(offsets, currentSec?.elements ?? [], dx, dy);
    },
    []
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent) => {
      useUiStore.getState().clearAlignmentGuides();
      if (isDraggingRef.current && dragStartRef.current) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // pointer may already be released
        }
        isDraggingRef.current = false;

        const state = useNotesStore.getState();
        const currentNb = state.notebooks.find((nb) => nb.id === state.activeNotebookId);
        const currentSec = currentNb?.sections.find((s) => s.id === state.activeSectionId);
        const currentZoom = currentSec?.viewport.zoom ?? 1;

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
          draggedIds.map((id) => ({ id, type: startPositions[id]?.type ?? '' }))
        );

        if (draggedIds.length > 1) {
          moveElements(draggedIds, dx, dy, true);
        } else {
          moveElement(element.id, element.x + dx, element.y + dy, true);
        }
      }
    },
    [element.id, element.x, element.y, moveElement, moveElements]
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

    const state = useNotesStore.getState();
    const currentSec = state.notebooks
      .find((nb) => nb.id === state.activeNotebookId)
      ?.sections.find((s) => s.id === state.activeSectionId);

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

    const state = useNotesStore.getState();
    const currentNb = state.notebooks.find((nb) => nb.id === state.activeNotebookId);
    const currentSec = currentNb?.sections.find((s) => s.id === state.activeSectionId);
    const zoom = currentSec?.viewport.zoom ?? 1;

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
    useUiStore.getState().setAlignmentGuides(snapped.guides);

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
  };

  const handleResizePointerUp = (e: React.PointerEvent) => {
    useUiStore.getState().clearAlignmentGuides();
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
        moveElement(element.id, start.lastBox.x, start.lastBox.y, false);
      }

      updateElement(
        element.id,
        {
          width: currentDimensionsRef.current.width,
          height: currentDimensionsRef.current.height,
        },
        true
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
          toggleElementSelectionAtScope(element);
          return;
        }
        if (e.metaKey || e.ctrlKey) {
          const gids = getElementGroupIds(element);
          setActiveGroupId(gids.length > 0 ? gids[gids.length - 1] : null);
          setSelectedId(element.id);
          return;
        }
        selectElementAtScope(element);
      }}
      onDoubleClick={(e) => {
        if (activeTool !== 'select') return;
        if (isGroupedAtScope) {
          e.stopPropagation();
          enterGroupFromElement(element);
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
      {/* Floating Header Control Bar (ONLY shows when single-selected) */}
      {isSelected && !isMultiSelected && (
        <div
          data-control-bar="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute -top-10 left-0 right-0 h-8 flex items-center justify-between px-2 rounded-xl bg-white/95 dark:bg-[#262626]/95 backdrop-blur-xl border border-black/[0.08] dark:border-white/10 shadow-[0_4px_16px_rgba(0,0,0,0.1)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.4)] z-40 animate-fade-in"
          style={{ pointerEvents: 'auto' }}
        >
          <div className="flex items-center gap-1.5 min-w-0 pr-2">
            <span className="text-[11px] font-medium text-gray-700 dark:text-gray-300 truncate max-w-[140px]">
              {element.name || 'Image'}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <ElementQuickActions element={element} showLock />
          </div>
        </div>
      )}

      {/* Image Content — sharp edge-to-edge fill with zero card box or corner radius */}
      <div className="w-full h-full overflow-hidden flex items-center justify-center pointer-events-auto">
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

      {/* 4 Corner Resize Handles (when single-selected and not locked) */}
      {isSelected && !isMultiSelected && !element.isLocked && activeTool !== 'hand' && (
        <>
          {/* Bottom-right corner (primary handle) */}
          <div
            data-resize-handle="se"
            onPointerDown={(e) => handleResizePointerDown(e, 'se')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            title="Drag to resize"
            className="absolute -bottom-2 -right-2 w-5 h-5 cursor-nwse-resize flex items-center justify-center group/se z-30"
            style={{ pointerEvents: 'auto' }}
          >
            <div className="w-3.5 h-3.5 rounded-full bg-white border-2 border-black group-hover/se:scale-125 transition-transform shadow-md" />
          </div>

          {/* Bottom-left corner */}
          <div
            data-resize-handle="sw"
            onPointerDown={(e) => handleResizePointerDown(e, 'sw')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            title="Drag to resize"
            className="absolute -bottom-2 -left-2 w-5 h-5 cursor-nesw-resize flex items-center justify-center group/sw z-30"
            style={{ pointerEvents: 'auto' }}
          >
            <div className="w-3.5 h-3.5 rounded-full bg-white border-2 border-black group-hover/sw:scale-125 transition-transform shadow-md" />
          </div>

          {/* Top-right corner */}
          <div
            data-resize-handle="ne"
            onPointerDown={(e) => handleResizePointerDown(e, 'ne')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            title="Drag to resize"
            className="absolute -top-2 -right-2 w-5 h-5 cursor-nesw-resize flex items-center justify-center group/ne z-30"
            style={{ pointerEvents: 'auto' }}
          >
            <div className="w-3.5 h-3.5 rounded-full bg-white border-2 border-black group-hover/ne:scale-125 transition-transform shadow-md" />
          </div>

          {/* Top-left corner */}
          <div
            data-resize-handle="nw"
            onPointerDown={(e) => handleResizePointerDown(e, 'nw')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            title="Drag to resize"
            className="absolute -top-2 -left-2 w-5 h-5 cursor-nwse-resize flex items-center justify-center group/nw z-30"
            style={{ pointerEvents: 'auto' }}
          >
            <div className="w-3.5 h-3.5 rounded-full bg-white border-2 border-black group-hover/nw:scale-125 transition-transform shadow-md" />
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
    pe.zIndex === ne.zIndex &&
    pe.imageKey === ne.imageKey &&
    pe.name === ne.name &&
    pe.groupIds === ne.groupIds &&
    prev.onDoubleClickLocked === next.onDoubleClickLocked
  );
});
