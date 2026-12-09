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
import { useUiStore } from '../../store/useUiStore';
import { getPageImageUrl } from '../../store/imageStore';
import { ElementQuickActions } from './ElementQuickActions';
import { getElementGroupIds, getSelectableGroupId } from '../../utils/canvasGrouping';
import {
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

      const dx = (e.clientX - dragStartRef.current.clientX) / currentZoom;
      const dy = (e.clientY - dragStartRef.current.clientY) / currentZoom;
      if (Math.abs(e.clientX - dragStartRef.current.clientX) > 3 || Math.abs(e.clientY - dragStartRef.current.clientY) > 3) {
        didDragRef.current = true;
      }

      const draggedIds = dragStartRef.current.draggedIds;
      for (const id of draggedIds) {
        const orig = dragStartRef.current.startPositions[id];
        if (orig) {
          const nextX = orig.x + dx;
          const nextY = orig.y + dy;
          const node = document.querySelector<HTMLElement>(`[data-element-id="${id}"]`);
          if (node) {
            if (orig.type === 'arrow') {
              node.style.transform = `translate(${dx}px, ${dy}px)`;
            } else {
              node.style.transform = `translate(${nextX}px, ${nextY}px)`;
            }
          }
        }
      }
    },
    []
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent) => {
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

        const dx = (e.clientX - dragStartRef.current.clientX) / currentZoom;
        const dy = (e.clientY - dragStartRef.current.clientY) / currentZoom;
        const draggedIds = dragStartRef.current.draggedIds;
        const startPositions = dragStartRef.current.startPositions;
        dragStartRef.current = null;

        // Clear temporary CSS transform on all dragged arrows so SVG paths take over at new coords
        for (const id of draggedIds) {
          const orig = startPositions[id];
          if (orig?.type === 'arrow') {
            const node = document.querySelector<HTMLElement>(`[data-element-id="${id}"]`);
            if (node) {
              node.style.transform = '';
            }
          }
        }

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

    if (start.handle === 'se') {
      nextWidth = Math.max(80, Math.round(start.startWidth + dx));
      nextHeight = Math.max(60, Math.round(nextWidth / aspectRatio));
    } else if (start.handle === 'sw') {
      nextWidth = Math.max(80, Math.round(start.startWidth - dx));
      nextHeight = Math.max(60, Math.round(nextWidth / aspectRatio));
      const nextX = start.startX - (nextWidth - start.startWidth);
      if (cardRef.current) {
        cardRef.current.style.transform = `translate(${nextX}px, ${start.startY}px)`;
      }
    } else if (start.handle === 'ne') {
      nextWidth = Math.max(80, Math.round(start.startWidth + dx));
      nextHeight = Math.max(60, Math.round(nextWidth / aspectRatio));
      const nextY = start.startY - (nextHeight - start.startHeight);
      if (cardRef.current) {
        cardRef.current.style.transform = `translate(${start.startX}px, ${nextY}px)`;
      }
    } else if (start.handle === 'nw') {
      nextWidth = Math.max(80, Math.round(start.startWidth - dx));
      nextHeight = Math.max(60, Math.round(nextWidth / aspectRatio));
      const nextX = start.startX - (nextWidth - start.startWidth);
      const nextY = start.startY - (nextHeight - start.startHeight);
      if (cardRef.current) {
        cardRef.current.style.transform = `translate(${nextX}px, ${nextY}px)`;
      }
    }

    currentDimensionsRef.current = { width: nextWidth, height: nextHeight };
    if (cardRef.current) {
      cardRef.current.style.width = `${nextWidth}px`;
      cardRef.current.style.height = `${nextHeight}px`;
    }
  };

  const handleResizePointerUp = (e: React.PointerEvent) => {
    if (isResizingRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Ignored
      }
      const start = resizeStartRef.current;
      isResizingRef.current = false;
      resizeStartRef.current = null;

      if (start && (start.handle === 'sw' || start.handle === 'ne' || start.handle === 'nw')) {
        const finalWidth = currentDimensionsRef.current.width;
        const finalHeight = currentDimensionsRef.current.height;
        let finalX = start.startX;
        let finalY = start.startY;

        if (start.handle === 'sw') {
          finalX = start.startX - (finalWidth - start.startWidth);
        } else if (start.handle === 'ne') {
          finalY = start.startY - (finalHeight - start.startHeight);
        } else if (start.handle === 'nw') {
          finalX = start.startX - (finalWidth - start.startWidth);
          finalY = start.startY - (finalHeight - start.startHeight);
        }

        moveElement(element.id, finalX, finalY, false);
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
      className={`group absolute rounded-2xl transition-shadow select-none ${
        element.isLocked || activeTool === 'hand' ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
      } ${
        isSelected
          ? 'ring-2 ring-black shadow-[0_16px_36px_rgba(0,0,0,0.16)]'
          : 'hover:shadow-[0_8px_30px_rgba(0,0,0,0.08)]'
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

      {/* Image Content */}
      <div
        className="w-full h-full rounded-2xl overflow-hidden bg-white/50 dark:bg-[#1e1e1e]/60 border border-black/[0.06] dark:border-white/10 shadow-sm flex items-center justify-center pointer-events-auto"
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={element.name || 'Attachment'}
            className="w-full h-full object-contain rounded-2xl pointer-events-none select-none"
            draggable={false}
          />
        ) : (
          <div className="flex items-center justify-center text-gray-400 text-xs">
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
