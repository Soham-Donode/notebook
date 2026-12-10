import {
  type FC,
  memo,
  useState,
  useEffect,
  useRef,
  useCallback,
} from 'react';
import { GripHorizontal } from '../Common/Icons';
import { PdfPageElement, PdfPageTextLayer } from '../../types';
import { useNotesStore } from '../../store/useNotesStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useUiStore } from '../../store/useUiStore';
import { getPageImageUrl, getPageText } from '../../store/imageStore';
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

interface PdfPageCardProps {
  element: PdfPageElement;
  onDoubleClickLocked?: (clientX: number, clientY: number) => void;
}

const PdfPageCardInner: FC<PdfPageCardProps> = ({ element, onDoubleClickLocked }) => {
  const cardRef = useRef<HTMLDivElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [imageUrl, setImageUrl] = useState<string | null>(null);
  const [textLayer, setTextLayer] = useState<PdfPageTextLayer | null>(null);

  // Ref-based drag state — zero React re-renders during drag
  const isDraggingRef = useRef(false);
  const didDragRef = useRef(false);
  const posRef = useRef({ x: element.x, y: element.y });
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    startX: number;
    startY: number;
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
    handle: 'se' | 'sw';
    neighbors: CanvasBox[];
  } | null>(null);
  const currentDimensionsRef = useRef({ width: element.width, height: element.height });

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

  // Sync external position updates (from undo, store changes) when NOT dragging
  useEffect(() => {
    if (!isDraggingRef.current) {
      posRef.current = { x: element.x, y: element.y };
      if (cardRef.current) {
        cardRef.current.style.transform = `translate(${element.x}px, ${element.y}px)`;
      }
    }
  }, [element.x, element.y]);

  useEffect(() => {
    if (!isResizingRef.current) {
      currentDimensionsRef.current = { width: element.width, height: element.height };
      if (cardRef.current) {
        cardRef.current.style.width = `${element.width}px`;
        cardRef.current.style.height = `${element.height}px`;
      }
    }
  }, [element.width, element.height]);

  // Fetch memoized object URL from IDB (§7)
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

  // Fetch optional extracted PDF text layer sidecar
  useEffect(() => {
    let isCancelled = false;
    if (!element.textKey) {
      setTextLayer(null);
      return;
    }
    getPageText(element.textKey).then((layer) => {
      if (!isCancelled) {
        setTextLayer(layer);
      }
    });
    return () => {
      isCancelled = true;
    };
  }, [element.textKey]);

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
      if (e.button !== 0) return;

      if (element.isLocked) {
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
      const activeNb = state.notebooks.find((n) => n.id === state.activeNotebookId);
      const activeSec = activeNb?.sections.find((s) => s.id === state.activeSectionId);

      const startPositions: Record<string, { type: string; x: number; y: number }> = {};

      for (const id of draggedIds) {
        const el = activeSec?.elements.find((item) => item.id === id);
        if (el && !('isLocked' in el && el.isLocked)) {
          startPositions[id] = { type: el.type, x: el.x, y: el.y };
        }
      }

      dragStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        startX: posRef.current.x,
        startY: posRef.current.y,
        draggedIds,
        startPositions,
        snapSession: activeSec ? createDragSnapSession(activeSec.elements, draggedIds) : null,
      };
    },
    [element, activeTool, setSelectedId, setActiveGroupId]
  );

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDraggingRef.current || !dragStartRef.current || element.isLocked) return;

    const state = useNotesStore.getState();
    const activeNb = state.notebooks.find((n) => n.id === state.activeNotebookId);
    const activeSec = activeNb?.sections.find((s) => s.id === state.activeSectionId);
    const zoom = activeSec?.viewport.zoom ?? 1;

    const rawDx = (e.clientX - dragStartRef.current.clientX) / zoom;
    const rawDy = (e.clientY - dragStartRef.current.clientY) / zoom;
    if (Math.abs(e.clientX - dragStartRef.current.clientX) > 3 || Math.abs(e.clientY - dragStartRef.current.clientY) > 3) {
      didDragRef.current = true;
    }
    const snap = dragStartRef.current.snapSession?.resolve(rawDx, rawDy, {
      zoom,
      disableSnap: e.altKey,
      snapToGrid: useSettingsStore.getState().snapToGrid,
    });
    const dxCanvas = snap ? snap.dx : rawDx;
    const dyCanvas = snap ? snap.dy : rawDy;
    useUiStore.getState().setAlignmentGuides(snap ? snap.guides : []);

    const draggedIds = dragStartRef.current.draggedIds;
    const offsets = draggedIds
      .map((id) => {
        const orig = dragStartRef.current?.startPositions[id];
        return orig ? { id, type: orig.type as any, x: orig.x, y: orig.y } : null;
      })
      .filter((item): item is { id: string; type: any; x: number; y: number } => item !== null);
    applyLiveDragTransforms(offsets, activeSec?.elements ?? [], dxCanvas, dyCanvas);
    const selfOrig = dragStartRef.current.startPositions[element.id];
    if (selfOrig) {
      posRef.current = { x: selfOrig.x + dxCanvas, y: selfOrig.y + dyCanvas };
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    useUiStore.getState().clearAlignmentGuides();
    if (isDraggingRef.current && dragStartRef.current) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // Pointer might already be released
      }
      isDraggingRef.current = false;

      const state = useNotesStore.getState();
      const activeNb = state.notebooks.find((n) => n.id === state.activeNotebookId);
      const activeSec = activeNb?.sections.find((s) => s.id === state.activeSectionId);
      const zoom = activeSec?.viewport.zoom ?? 1;

      const rawDx = (e.clientX - dragStartRef.current.clientX) / zoom;
      const rawDy = (e.clientY - dragStartRef.current.clientY) / zoom;
      const snap = dragStartRef.current.snapSession?.resolve(rawDx, rawDy, {
        zoom,
        disableSnap: e.altKey,
        snapToGrid: useSettingsStore.getState().snapToGrid,
      });
      const dxCanvas = snap ? snap.dx : rawDx;
      const dyCanvas = snap ? snap.dy : rawDy;
      const draggedIds = dragStartRef.current.draggedIds;
      const startPositions = dragStartRef.current.startPositions;
      dragStartRef.current = null;

      clearLiveDragTransforms(
        draggedIds.map((id) => ({ id, type: startPositions[id]?.type ?? '' }))
      );

      if (draggedIds.length > 1) {
        moveElements(draggedIds, dxCanvas, dyCanvas, true);
      } else {
        const startSelf = startPositions[element.id];
        moveElement(
          element.id,
          (startSelf ? startSelf.x : element.x) + dxCanvas,
          (startSelf ? startSelf.y : element.y) + dyCanvas,
          true
        );
      }
    }
  };

  // Resize pointer handlers
  const handleResizePointerDown = (e: React.PointerEvent, handle: 'se' | 'sw') => {
    if (element.isLocked || activeTool !== 'select') return;
    e.stopPropagation();
    e.preventDefault();
    if (e.button !== 0) return;

    const state = useNotesStore.getState();
    const activeSec = state.notebooks
      .find((n) => n.id === state.activeNotebookId)
      ?.sections.find((s) => s.id === state.activeSectionId);

    e.currentTarget.setPointerCapture(e.pointerId);
    isResizingRef.current = true;
    resizeStartRef.current = {
      clientX: e.clientX,
      clientY: e.clientY,
      startWidth: currentDimensionsRef.current.width,
      startHeight: currentDimensionsRef.current.height,
      startX: posRef.current.x,
      startY: posRef.current.y,
      handle,
      neighbors: activeSec ? collectNeighborBoxes(activeSec.elements, new Set([element.id])) : [],
    };
  };

  const handleResizePointerMove = (e: React.PointerEvent) => {
    if (!isResizingRef.current || !resizeStartRef.current) return;
    e.stopPropagation();

    const state = useNotesStore.getState();
    const activeNb = state.notebooks.find((n) => n.id === state.activeNotebookId);
    const activeSec = activeNb?.sections.find((s) => s.id === state.activeSectionId);
    const zoom = activeSec?.viewport.zoom ?? 1;

    const start = resizeStartRef.current;
    const dx = (e.clientX - start.clientX) / zoom;
    const aspectRatio = Math.max(0.1, start.startWidth / start.startHeight);

    let nextWidth = start.startWidth;
    let nextHeight = start.startHeight;
    let nextX = start.startX;

    if (start.handle === 'se') {
      nextWidth = Math.max(160, Math.round(start.startWidth + dx));
      nextHeight = Math.max(120, Math.round(nextWidth / aspectRatio));
    } else if (start.handle === 'sw') {
      nextWidth = Math.max(160, Math.round(start.startWidth - dx));
      nextHeight = Math.max(120, Math.round(nextWidth / aspectRatio));
      nextX = start.startX - (nextWidth - start.startWidth);
    }

    const snapped = computeResizeSnap(
      { x: nextX, y: start.startY, width: nextWidth, height: nextHeight },
      start.handle,
      start.neighbors,
      {
        zoom,
        disableSnap: e.altKey,
        snapToGrid: useSettingsStore.getState().snapToGrid,
        aspectRatio,
        minWidth: 160,
        minHeight: 120,
      }
    );
    useUiStore.getState().setAlignmentGuides(snapped.guides);

    const finalX = Math.round(snapped.box.x);
    const finalW = Math.max(160, Math.round(snapped.box.width));
    const finalH = Math.max(120, Math.round(snapped.box.height));

    if (start.handle === 'sw') {
      posRef.current = { ...posRef.current, x: finalX };
      if (cardRef.current) {
        cardRef.current.style.transform = `translate(${finalX}px, ${posRef.current.y}px)`;
      }
    }

    currentDimensionsRef.current = { width: finalW, height: finalH };

    if (cardRef.current) {
      cardRef.current.style.width = `${finalW}px`;
      cardRef.current.style.height = `${finalH}px`;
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

      if (start && start.handle === 'sw') {
        moveElement(element.id, posRef.current.x, posRef.current.y, false);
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

  const hasActiveTextSelectionInCard = () => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || sel.toString().length === 0) return false;
    const layer = textLayerRef.current;
    if (!layer) return false;
    return (
      (sel.anchorNode ? layer.contains(sel.anchorNode) : false) ||
      (sel.focusNode ? layer.contains(sel.focusNode) : false)
    );
  };

  const handleCardClick = (e: React.MouseEvent) => {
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
    if (hasActiveTextSelectionInCard()) return;
    selectElementAtScope(element);
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    if (activeTool !== 'select') return;
    if (isGroupedAtScope) {
      e.stopPropagation();
      enterGroupFromElement(element);
      return;
    }
    if (element.isLocked) {
      const target = e.target as HTMLElement | null;
      if (target?.closest('.pdf-text-layer span') || hasActiveTextSelectionInCard()) {
        e.stopPropagation();
        return;
      }
      e.stopPropagation();
      onDoubleClickLocked?.(e.clientX, e.clientY);
    }
  };

  const canSelectText = Boolean(textLayer && element.isLocked && activeTool === 'select' && !isGroupedAtScope);
  const containScale = textLayer
    ? Math.min(element.width / Math.max(1, textLayer.width), element.height / Math.max(1, textLayer.height))
    : 1;
  const textOffsetX = textLayer ? (element.width - textLayer.width * containScale) / 2 : 0;
  const textOffsetY = textLayer ? (element.height - textLayer.height * containScale) / 2 : 0;

  const ringStyle = isSelected
    ? 'ring-2 ring-black shadow-[0_16px_48px_rgba(0,0,0,0.16)]'
    : 'shadow-[0_12px_40px_rgba(0,0,0,0.08)] border border-black/[0.08]';

  return (
    <div
      ref={cardRef}
      id={`pdf-page-${element.id}`}
      data-element-id={element.id}
      onClick={handleCardClick}
      onDoubleClick={handleDoubleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      className={`absolute rounded-2xl bg-white select-none transition-shadow duration-150 ${ringStyle} ${
        element.isLocked || activeTool === 'hand' ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
      }`}
      style={{
        transform: `translate(${element.x}px, ${element.y}px)`,
        width: element.width,
        height: element.height,
        zIndex: element.zIndex,
      }}
    >
      {/* Floating Control Bar (ONLY shows when single-selected) */}
      {isSelected && !isMultiSelected && (
        <div
          data-control-bar="true"
          onPointerDown={(e) => e.stopPropagation()}
          className="absolute -top-10 left-0 right-0 h-8 flex items-center justify-between px-2.5 rounded-xl bg-white/95 dark:bg-[#262626]/95 backdrop-blur-xl border border-black/[0.08] dark:border-white/10 shadow-[0_4px_16px_rgba(0,0,0,0.1)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.4)] z-40 animate-fade-in"
          style={{ pointerEvents: 'auto' }}
        >
          <div className="flex items-center gap-2 min-w-0 pr-2">
            <GripHorizontal size={14} className="text-gray-400 shrink-0" />
            <span className="px-2 py-0.5 rounded-full bg-black/5 dark:bg-white/10 text-[10px] font-semibold text-gray-700 dark:text-gray-300">
              p. {element.pageNumber} of {element.totalPages}
            </span>
            <span className="text-[11px] font-medium text-gray-600 dark:text-gray-400 truncate max-w-[140px]">
              {element.pdfName}
            </span>
          </div>

          <div className="flex items-center gap-1">
            <ElementQuickActions element={element} showLock />
          </div>
        </div>
      )}

      {/* Page image layer */}
      <div
        className={`w-full h-full relative bg-white rounded-2xl overflow-hidden pointer-events-auto ${
          canSelectText ? 'cursor-text' : element.isLocked || activeTool === 'hand' ? 'cursor-default' : 'cursor-grab'
        }`}
      >
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={`${element.pdfName} page ${element.pageNumber}`}
            className="w-full h-full object-contain select-none pointer-events-none"
            draggable={false}
          />
        ) : (
          <div className="w-full h-full flex items-center justify-center bg-gray-50 text-gray-400 text-xs font-mono">
            Loading page {element.pageNumber}...
          </div>
        )}

        {textLayer && (
          <div
            ref={textLayerRef}
            className={`pdf-text-layer ${canSelectText ? 'pointer-events-auto select-text' : 'pointer-events-none select-none'}`}
            onPointerDown={(e) => {
              if (!canSelectText || e.button !== 0) return;
              e.stopPropagation();
            }}
            style={{
              width: textLayer.width,
              height: textLayer.height,
              transform: `translate(${textOffsetX}px, ${textOffsetY}px) scale(${containScale})`,
            }}
          >
            {textLayer.spans.map((span, idx) => (
              <span
                key={idx}
                role="presentation"
                style={{
                  left: span.l,
                  top: span.top,
                  fontSize: span.h,
                  fontFamily: span.ff,
                  transform: `${span.rot ? `rotate(${span.rot}) ` : ''}${span.sx ? `scaleX(${span.sx})` : ''}`.trim() || undefined,
                }}
              >
                {span.t}
                {span.eol ? '\n' : null}
              </span>
            ))}
          </div>
        )}
      </div>

      {/* Resize Handles (Bottom-right and Bottom-left corner handles) */}
      {isSelected && !isMultiSelected && !element.isLocked && activeTool !== 'hand' && (
        <>
          {/* Bottom-right corner (primary) */}
          <div
            data-resize-handle="se"
            onPointerDown={(e) => handleResizePointerDown(e, 'se')}
            onPointerMove={handleResizePointerMove}
            onPointerUp={handleResizePointerUp}
            onPointerCancel={handleResizePointerUp}
            title="Drag to resize page"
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
            title="Drag to resize page"
            className="absolute -bottom-2 -left-2 w-5 h-5 cursor-nesw-resize flex items-center justify-center group/sw z-30"
            style={{ pointerEvents: 'auto' }}
          >
            <div className="w-3.5 h-3.5 rounded-full bg-white border-2 border-black group-hover/sw:scale-125 transition-transform shadow-md" />
          </div>
        </>
      )}
    </div>
  );
};

export const PdfPageCard = memo(PdfPageCardInner, (prev, next) => {
  // Only re-render if the element data actually changed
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
    pe.textKey === ne.textKey &&
    pe.pageNumber === ne.pageNumber &&
    pe.totalPages === ne.totalPages &&
    pe.pdfName === ne.pdfName &&
    pe.groupIds === ne.groupIds &&
    prev.onDoubleClickLocked === next.onDoubleClickLocked
  );
});
