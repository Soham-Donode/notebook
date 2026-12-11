import {
  type FC,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowLeftRight,
  ChevronDown,
  CornerDownRight,
  Minus,
  Palette,
  RotateCw,
  SlidersHorizontal,
  Spline,
  Type,
  Unlink2,
} from '../Common/Icons';
import {
  ArrowElement,
  ArrowHeadPosition,
  CanvasElement,
  ConnectorLineStyle,
  ConnectorRouting,
} from '../../types';
import { FLUSH_WORKSPACE_EDITS_EVENT, useNotesStore } from '../../store/useNotesStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useUiStore } from '../../store/useUiStore';
import { useThemeStore } from '../../store/useThemeStore';
import {
  type CanvasBox,
  getElementGroupIds,
  getSelectableGroupId,
} from '../../utils/canvasGrouping';
import {
  type DragSnapSession,
  collectNeighborBoxes,
  computePointSnap,
  createDragSnapSession,
} from '../../utils/canvasAlignment';
import {
  computeConnectorGeometry,
  findConnectorSnapTarget,
} from '../../utils/connectorGeometry';
import { resolveShapeColor } from '../../utils/color';
import { isDarkCanvasSurfaceForElement } from '../../utils/a4Pages';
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

interface ArrowCardProps {
  element: ArrowElement;
}

const STROKE_WIDTH_OPTIONS = [
  { label: 'Thin', value: 1.5 },
  { label: 'Medium', value: 2 },
  { label: 'Thick', value: 3 },
  { label: 'Bold', value: 4.5 },
];

const CONNECTOR_COLORS = [
  { label: 'Default', value: '' },
  { label: 'Slate', value: '#64748B' },
  { label: 'Red', value: '#DC2626' },
  { label: 'Orange', value: '#D97706' },
  { label: 'Green', value: '#059669' },
  { label: 'Blue', value: '#2563EB' },
  { label: 'Purple', value: '#7C3AED' },
  { label: 'Pink', value: '#DB2777' },
];

const ArrowCardInner: FC<ArrowCardProps> = ({ element }) => {
  const { paneId, tabId, notebookId, sectionId, isActivePane } = usePaneContext();
  const paneTarget = { paneId, tabId, notebookId, sectionId };
  const selectedId = usePaneUiSelector((state) => state.selectedId);
  const selectedIds = usePaneUiSelector((state) => state.selectedIds);
  const activeGroupId = usePaneUiSelector((state) => state.activeGroupId);
  const setSelectedId = useUiStore((state) => state.setSelectedId);
  const setActiveGroupId = useUiStore((state) => state.setActiveGroupId);
  const setShapeDefaults = useUiStore((state) => state.setShapeDefaults);
  const activeTool = useUiStore((state) => state.activeTool);

  const liveDragOffset = usePaneUiSelector((state) => {
    const drag = state.liveDragOffset;
    if (!drag) return null;
    const startBoundId = element.startBinding?.elementId;
    const endBoundId = element.endBinding?.elementId;
    const startMoved = Boolean(startBoundId && drag.draggedIds.has(startBoundId));
    const endMoved = Boolean(endBoundId && drag.draggedIds.has(endBoundId));
    if (!startMoved && !endMoved) return null;
    const selfDragged = drag.draggedIds.has(element.id);
    if (selfDragged && (!startBoundId || startMoved) && (!endBoundId || endMoved)) {
      return null;
    }
    return drag;
  });

  const theme = useThemeStore((state) => state.theme);
  const activeSection = usePaneSection();
  const isDark = isDarkCanvasSurfaceForElement(element, activeSection, theme === 'dark');

  const updateElement = useNotesStore((state) => state.updateElement);
  const moveElements = useNotesStore((state) => state.moveElements);

  const isSelected = selectedId === element.id || selectedIds.includes(element.id);
  const isMultiSelected = selectedIds.length > 1;
  const isDirectlySelected = isSelected && !isMultiSelected;
  const isGroupedAtScope = getSelectableGroupId(element, activeGroupId) !== null;

  const [openMenu, setOpenMenu] = useState<'routing' | 'style' | null>(null);
  const [isEditingLabel, setIsEditingLabel] = useState(false);
  const [labelDraft, setLabelDraft] = useState(element.label ?? '');
  const labelDraftRef = useRef<string | null>(null);
  const labelInputRef = useRef<HTMLInputElement>(null);
  const startLabelEditing = useCallback(() => {
    const label = element.label ?? '';
    labelDraftRef.current = label;
    setLabelDraft(label);
    setIsEditingLabel(true);
  }, [element.label]);

  useEffect(() => {
    if (!isDirectlySelected) {
      setOpenMenu(null);
    }
  }, [isDirectlySelected]);

  useEffect(() => {
    const onEditLabelEvent = (e: Event) => {
      const detail = (e as CustomEvent<{ id?: string; paneId?: string }>).detail;
      if (detail?.id === element.id && (detail.paneId ? detail.paneId === paneId : isActivePane)) {
        startLabelEditing();
      }
    };
    window.addEventListener('notebook-edit-arrow-label', onEditLabelEvent);
    return () => window.removeEventListener('notebook-edit-arrow-label', onEditLabelEvent);
  }, [element.id, paneId, isActivePane, startLabelEditing]);

  useEffect(() => {
    if (isEditingLabel) {
      const t = setTimeout(() => {
        labelInputRef.current?.focus();
        labelInputRef.current?.select();
      }, 10);
      return () => clearTimeout(t);
    }
  }, [isEditingLabel]);

  // Drag interaction refs for handles & body
  const isDraggingHandleRef = useRef<'start' | 'end' | 'control' | 'body' | null>(null);
  const didDragRef = useRef(false);
  const dragStartRef = useRef<{
    clientX: number;
    clientY: number;
    startX: number;
    startY: number;
    endX: number;
    endY: number;
    controlOffset: number;
    initialElements?: CanvasElement[];
    draggedIds?: string[];
    startPositions?: Record<string, { type: CanvasElement['type']; x: number; y: number }>;
    snapSession?: DragSnapSession | null;
    neighbors?: CanvasBox[];
  } | null>(null);

  const previewStartX =
    liveDragOffset && element.startBinding && liveDragOffset.draggedIds.has(element.startBinding.elementId)
      ? element.startX + liveDragOffset.dx
      : element.startX;
  const previewStartY =
    liveDragOffset && element.startBinding && liveDragOffset.draggedIds.has(element.startBinding.elementId)
      ? element.startY + liveDragOffset.dy
      : element.startY;
  const previewEndX =
    liveDragOffset && element.endBinding && liveDragOffset.draggedIds.has(element.endBinding.elementId)
      ? element.endX + liveDragOffset.dx
      : element.endX;
  const previewEndY =
    liveDragOffset && element.endBinding && liveDragOffset.draggedIds.has(element.endBinding.elementId)
      ? element.endY + liveDragOffset.dy
      : element.endY;

  const geo = useMemo(
    () =>
      computeConnectorGeometry(element, {
        startX: previewStartX,
        startY: previewStartY,
        endX: previewEndX,
        endY: previewEndY,
      }),
    [element, previewStartX, previewStartY, previewEndX, previewEndY]
  );

  const color = resolveShapeColor(element.color, isDark);
  const hasStartBinding = Boolean(element.startBinding);
  const hasEndBinding = Boolean(element.endBinding);
  const hasAnyBinding = hasStartBinding || hasEndBinding;

  // Handle pointer down for endpoints, curvature/elbow handle, or body
  const handlePointerDown = useCallback(
    (e: React.PointerEvent, handleType: 'start' | 'end' | 'control' | 'body') => {
      if (activeTool !== 'select' || isEditingLabel) return;
      e.stopPropagation();

      if (handleType === 'body' && e.shiftKey) return;

      let draggedIds: string[] | undefined;
      if (handleType === 'body') {
        if (e.metaKey || e.ctrlKey) {
          const gids = getElementGroupIds(element);
          setActiveGroupId(gids.length > 0 ? gids[gids.length - 1] : null, paneId);
          setSelectedId(element.id, paneId);
        } else {
          const resolved = prepareDragSelectionForElement(element, paneTarget);
          if (resolved.length > 1) {
            draggedIds = resolved;
          }
        }
      } else if (useUiStore.getState().getPaneUi(paneId).selectedId !== element.id) {
        setSelectedId(element.id, paneId);
      }

      if (e.button !== 0) return;
      e.currentTarget.setPointerCapture(e.pointerId);
      isDraggingHandleRef.current = handleType;
      didDragRef.current = false;

      const currentSec = getPaneSectionImperative(notebookId, sectionId);

      let startPositions:
        | Record<string, { type: CanvasElement['type']; x: number; y: number }>
        | undefined;

      if (draggedIds && draggedIds.length > 1) {
        startPositions = {};
        for (const id of draggedIds) {
          const el = currentSec?.elements.find((item) => item.id === id);
          if (el && !('isLocked' in el && el.isLocked)) {
            startPositions[id] = { type: el.type, x: el.x, y: el.y };
          }
        }
      }

      const activeBodyIds = draggedIds && draggedIds.length > 1 ? draggedIds : [element.id];
      dragStartRef.current = {
        clientX: e.clientX,
        clientY: e.clientY,
        startX: element.startX,
        startY: element.startY,
        endX: element.endX,
        endY: element.endY,
        controlOffset: geo.controlOffset,
        initialElements: currentSec?.elements,
        draggedIds,
        startPositions,
        snapSession:
          handleType === 'body' && currentSec
            ? createDragSnapSession(currentSec.elements, activeBodyIds)
            : null,
        neighbors:
          (handleType === 'start' || handleType === 'end') && currentSec
            ? collectNeighborBoxes(currentSec.elements, new Set([element.id]))
            : undefined,
      };
    },
    [activeTool, isEditingLabel, element, geo.controlOffset, setSelectedId, setActiveGroupId, paneId, tabId, notebookId, sectionId]
  );

  const handleBodyClick = useCallback(
    (e: React.MouseEvent) => {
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
    },
    [activeTool, element, setActiveGroupId, setSelectedId, paneId, tabId, notebookId, sectionId]
  );

  const handleBodyDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      if (activeTool !== 'select') return;
      e.stopPropagation();
      if (isGroupedAtScope) {
        enterGroupFromElement(element, paneTarget);
        return;
      }
      startLabelEditing();
    },
    [startLabelEditing, activeTool, element, isGroupedAtScope, paneId, tabId, notebookId, sectionId]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (!isDraggingHandleRef.current || !dragStartRef.current) return;
      e.stopPropagation();

      const currentSec = getPaneSectionImperative(notebookId, sectionId);
      const zoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;

      const dCanvasX = (e.clientX - dragStartRef.current.clientX) / zoom;
      const dCanvasY = (e.clientY - dragStartRef.current.clientY) / zoom;
      if (
        Math.abs(e.clientX - dragStartRef.current.clientX) > 3 ||
        Math.abs(e.clientY - dragStartRef.current.clientY) > 3
      ) {
        didDragRef.current = true;
      }

      const handle = isDraggingHandleRef.current;
      const snapToGrid = useSettingsStore.getState().snapToGrid;
      const target = { paneId, tabId, notebookId, sectionId };

      if (handle === 'start' || handle === 'end') {
        const baseX =
          handle === 'start' ? dragStartRef.current.startX : dragStartRef.current.endX;
        const baseY =
          handle === 'start' ? dragStartRef.current.startY : dragStartRef.current.endY;
        const rawPt = { x: baseX + dCanvasX, y: baseY + dCanvasY };

        const targetMatch = findConnectorSnapTarget(
          rawPt,
          currentSec?.elements ?? [],
          {
            zoom,
            disableSnap: e.altKey,
            excludeElementId: element.id,
          }
        );

        if (targetMatch) {
          useUiStore.getState().clearAlignmentGuides(paneId);
          useUiStore.getState().setConnectorTargetPreview(targetMatch, paneId);
          const patch: Partial<ArrowElement> =
            handle === 'start'
              ? {
                  startX: targetMatch.point.x,
                  startY: targetMatch.point.y,
                  startBinding: targetMatch.binding,
                }
              : {
                  endX: targetMatch.point.x,
                  endY: targetMatch.point.y,
                  endBinding: targetMatch.binding,
                };
          updateElement(element.id, patch, false, target);
        } else {
          useUiStore.getState().clearConnectorTargetPreview(paneId);
          const snapped = computePointSnap(
            rawPt,
            dragStartRef.current.neighbors ?? [],
            { zoom, disableSnap: e.altKey, snapToGrid }
          );
          useUiStore.getState().setAlignmentGuides(snapped.guides, paneId);
          const patch: Partial<ArrowElement> =
            handle === 'start'
              ? { startX: snapped.x, startY: snapped.y, startBinding: null }
              : { endX: snapped.x, endY: snapped.y, endBinding: null };
          updateElement(element.id, patch, false, target);
        }
      } else if (handle === 'control') {
        let nextOffset = dragStartRef.current.controlOffset;
        if (geo.routing === 'orthogonal') {
          const axisDelta = geo.handleAxis === 'y' ? dCanvasY : dCanvasX;
          nextOffset += axisDelta;
        } else {
          nextOffset += dCanvasX * geo.normal.nx + dCanvasY * geo.normal.ny;
        }
        updateElement(element.id, { controlOffset: nextOffset }, false, target);
      } else if (handle === 'body') {
        const snap = dragStartRef.current.snapSession?.resolve(dCanvasX, dCanvasY, {
          zoom,
          disableSnap: e.altKey,
          snapToGrid,
        });
        const snappedDx = snap ? snap.dx : dCanvasX;
        const snappedDy = snap ? snap.dy : dCanvasY;
        useUiStore.getState().setAlignmentGuides(snap ? snap.guides : [], paneId);

        const draggedIds = dragStartRef.current.draggedIds;
        const startPositions = dragStartRef.current.startPositions;
        const offsets =
          draggedIds && draggedIds.length > 1 && startPositions
            ? draggedIds
                .map((id) => {
                  const pos = startPositions[id];
                  return pos ? { id, type: pos.type, x: pos.x, y: pos.y } : null;
                })
                .filter((o): o is { id: string; type: CanvasElement['type']; x: number; y: number } => o !== null)
            : [{ id: element.id, type: 'arrow' as const, x: element.x, y: element.y }];
        applyLiveDragTransforms(offsets, currentSec?.elements ?? [], snappedDx, snappedDy, paneId);
      }
    },
    [element.id, element.x, element.y, geo.routing, geo.handleAxis, geo.normal.nx, geo.normal.ny, updateElement, paneId, tabId, notebookId, sectionId]
  );

  const handlePointerUp = useCallback(
    (e: React.PointerEvent) => {
      useUiStore.getState().clearAlignmentGuides(paneId);
      useUiStore.getState().clearConnectorTargetPreview(paneId);
      if (isDraggingHandleRef.current && dragStartRef.current) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {}

        const handle = isDraggingHandleRef.current;
        const draggedIds = dragStartRef.current.draggedIds;
        const initialElements = dragStartRef.current.initialElements;

        const currentSec = getPaneSectionImperative(notebookId, sectionId);
        const zoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;

        const rawDx = (e.clientX - dragStartRef.current.clientX) / zoom;
        const rawDy = (e.clientY - dragStartRef.current.clientY) / zoom;
        const snap =
          handle === 'body'
            ? dragStartRef.current.snapSession?.resolve(rawDx, rawDy, {
                zoom,
                disableSnap: e.altKey,
                snapToGrid: useSettingsStore.getState().snapToGrid,
              })
            : undefined;
        const dCanvasX = snap ? snap.dx : rawDx;
        const dCanvasY = snap ? snap.dy : rawDy;

        isDraggingHandleRef.current = null;
        dragStartRef.current = null;
        const target = { paneId, tabId, notebookId, sectionId };

        if (handle === 'body') {
          const targetIds = draggedIds && draggedIds.length > 0 ? draggedIds : [element.id];
          clearLiveDragTransforms(
            targetIds.map((id) => ({
              id,
              type: currentSec?.elements.find((item) => item.id === id)?.type ?? 'arrow',
            })),
            paneId
          );

          if (dCanvasX !== 0 || dCanvasY !== 0) {
            moveElements(targetIds, dCanvasX, dCanvasY, true, target);
          }
        } else if (didDragRef.current) {
          if (handle === 'start' || handle === 'end') {
            const latest = currentSec?.elements.find((item) => item.id === element.id);
            if (latest?.type === 'arrow') {
              updateElement(
                element.id,
                {
                  x: Math.min(latest.startX, latest.endX),
                  y: Math.min(latest.startY, latest.endY),
                },
                false,
                target
              );
            }
          }
          useNotesStore.getState().commitUndoSnapshot(initialElements, target);
        }
      }
    },
    [element.id, moveElements, updateElement, paneId, tabId, notebookId, sectionId]
  );

  const setRouting = (routing: ConnectorRouting) => {
    const nextPatch: Partial<ArrowElement> = { routing };
    if (routing === 'curved' && (!element.controlOffset || Math.abs(element.controlOffset) < 1)) {
      const dist = Math.hypot(element.endX - element.startX, element.endY - element.startY);
      nextPatch.controlOffset = Math.max(28, Math.min(260, dist * 0.28));
    } else if (routing !== 'curved') {
      nextPatch.controlOffset = 0;
    }
    setShapeDefaults({ routing });
    updateElement(element.id, nextPatch, true, paneTarget);
    setOpenMenu(null);
  };

  const setLineStyle = (lineStyle: ConnectorLineStyle) => {
    setShapeDefaults({ lineStyle });
    updateElement(element.id, { lineStyle }, true, paneTarget);
  };

  const setStrokeWidth = (strokeWidth: number) => {
    setShapeDefaults({ strokeWidth });
    updateElement(element.id, { strokeWidth }, true, paneTarget);
  };

  const setArrowHead = (arrowHeadPosition: ArrowHeadPosition) => {
    setShapeDefaults({ arrowHeadPosition });
    updateElement(element.id, { arrowHeadPosition }, true, paneTarget);
  };

  const setColor = (col: string) => {
    setShapeDefaults({ color: col });
    updateElement(element.id, { color: col || undefined }, true, paneTarget);
  };

  const flipCurve = (e: React.MouseEvent) => {
    e.stopPropagation();
    updateElement(element.id, { controlOffset: -geo.controlOffset }, true, paneTarget);
  };

  const detachBindings = (e: React.MouseEvent) => {
    e.stopPropagation();
    updateElement(element.id, { startBinding: null, endBinding: null }, true, paneTarget);
  };

  const saveLabelDraft = useCallback(() => {
    if (labelDraftRef.current === null) return;
    const label = labelDraftRef.current.trim();
    labelDraftRef.current = null;
    const current = getPaneSectionImperative(notebookId, sectionId)?.elements.find(({ id }) => id === element.id);
    if (current?.type === 'arrow' && (current.label ?? '') !== label) {
      updateElement(element.id, { label: label || undefined }, true, { paneId, tabId, notebookId, sectionId });
    }
  }, [element.id, notebookId, paneId, sectionId, tabId, updateElement]);

  const commitLabel = useCallback(() => {
    saveLabelDraft();
    setIsEditingLabel(false);
  }, [saveLabelDraft]);

  useEffect(() => {
    if (!isEditingLabel) return;
    window.addEventListener(FLUSH_WORKSPACE_EDITS_EVENT, commitLabel);
    return () => {
      window.removeEventListener(FLUSH_WORKSPACE_EDITS_EVENT, commitLabel);
      saveLabelDraft();
    };
  }, [isEditingLabel, saveLabelDraft, commitLabel]);

  const RoutingIcon =
    geo.routing === 'straight'
      ? Minus
      : geo.routing === 'orthogonal'
      ? CornerDownRight
      : Spline;

  return (
    <div
      id={`arrow-${element.id}`}
      data-element-id={element.id}
      className="absolute top-0 left-0 overflow-visible pointer-events-none select-none"
      style={{
        zIndex: element.zIndex || 500,
      }}
    >
      <svg
        className="overflow-visible pointer-events-none"
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          overflow: 'visible',
        }}
      >
        {/* Invisible wider stroke (32px) for easy click selection & dragging */}
        <path
          d={geo.svgHitPath}
          fill="none"
          stroke="transparent"
          strokeWidth={32}
          strokeLinecap="round"
          style={{ pointerEvents: 'stroke', cursor: activeTool === 'hand' ? 'default' : 'pointer' }}
          onClick={handleBodyClick}
          onDoubleClick={handleBodyDoubleClick}
          onPointerDown={(e) => handlePointerDown(e, 'body')}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />

        {/* Visible connector shaft */}
        <path
          d={geo.svgStrokePath}
          fill="none"
          stroke={color}
          strokeWidth={geo.strokeWidth}
          strokeLinecap="round"
          strokeLinejoin="round"
          strokeDasharray={geo.dashArray}
          style={{ pointerEvents: 'stroke', cursor: activeTool === 'hand' ? 'default' : 'pointer' }}
          onClick={handleBodyClick}
          onDoubleClick={handleBodyDoubleClick}
          onPointerDown={(e) => handlePointerDown(e, 'body')}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
        />

        {/* Arrowhead at Start */}
        {(geo.arrowHeadPosition === 'start' || geo.arrowHeadPosition === 'both') && (
          <polygon
            points={`${geo.startHead.tipX},${geo.startHead.tipY} ${geo.startHead.leftX},${geo.startHead.leftY} ${geo.startHead.rightX},${geo.startHead.rightY}`}
            fill={color}
            style={{ pointerEvents: 'all', cursor: activeTool === 'hand' ? 'default' : 'pointer' }}
            onClick={handleBodyClick}
            onDoubleClick={handleBodyDoubleClick}
            onPointerDown={(e) => handlePointerDown(e, 'body')}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />
        )}

        {/* Arrowhead at End */}
        {(geo.arrowHeadPosition === 'end' || geo.arrowHeadPosition === 'both') && (
          <polygon
            points={`${geo.endHead.tipX},${geo.endHead.tipY} ${geo.endHead.leftX},${geo.endHead.leftY} ${geo.endHead.rightX},${geo.endHead.rightY}`}
            fill={color}
            style={{ pointerEvents: 'all', cursor: activeTool === 'hand' ? 'default' : 'pointer' }}
            onClick={handleBodyClick}
            onDoubleClick={handleBodyDoubleClick}
            onPointerDown={(e) => handlePointerDown(e, 'body')}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
          />
        )}
      </svg>

      {/* Connector Text Label Pill */}
      {(element.label || isEditingLabel) && (
        <div
          onClick={(e) => {
            if (isEditingLabel) {
              e.stopPropagation();
              return;
            }
            handleBodyClick(e);
          }}
          onDoubleClick={(e) => {
            if (activeTool !== 'select') return;
            e.stopPropagation();
            startLabelEditing();
          }}
          onPointerDown={(e) => {
            if (isEditingLabel) {
              e.stopPropagation();
              return;
            }
            handlePointerDown(e, 'body');
          }}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          style={{
            position: 'absolute',
            left: `${geo.labelPos.x}px`,
            top: `${geo.labelPos.y}px`,
            transform: 'translate(-50%, -50%)',
            pointerEvents: activeTool === 'arrow' || activeTool === 'rect' || activeTool === 'ai-capture' ? 'none' : 'auto',
          }}
          className="z-20"
        >
          {isEditingLabel ? (
            <input
              ref={labelInputRef}
              type="text"
              value={labelDraft}
              maxLength={200}
              onChange={(e) => {
                labelDraftRef.current = e.target.value;
                setLabelDraft(e.target.value);
              }}
              onBlur={commitLabel}
              onKeyDown={(e) => {
                e.stopPropagation();
                if (e.nativeEvent.isComposing || e.keyCode === 229) return;
                if (e.key === 'Enter') {
                  e.preventDefault();
                  commitLabel();
                } else if (e.key === 'Escape') {
                  e.preventDefault();
                  labelDraftRef.current = null;
                  setIsEditingLabel(false);
                }
              }}
              placeholder="Label…"
              className="w-32 px-2 py-0.5 rounded-md text-center text-[12px] font-medium bg-white dark:bg-[#222222] text-gray-900 dark:text-gray-100 border border-[var(--ui-accent)] shadow-sm outline-none"
            />
          ) : (
            <div
              className={`px-2 py-0.5 rounded-md text-[12px] font-medium whitespace-nowrap border shadow-xs cursor-pointer transition-colors ${
                isSelected
                  ? 'border-[var(--ui-accent)]/50'
                  : 'border-black/10 dark:border-white/12'
              } bg-white/95 dark:bg-[#1f1f1f]/95 text-gray-800 dark:text-gray-100`}
            >
              {element.label}
            </div>
          )}
        </div>
      )}

      {/* Interactive Selection Handles & Controls (visible when directly selected) */}
      {isDirectlySelected && (
        <div style={{ pointerEvents: 'auto' }}>
          {/* Start Point Handle */}
          <div
            onPointerDown={(e) => handlePointerDown(e, 'start')}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            title={
              hasStartBinding
                ? 'Attached to object (drag to reassign or detach)'
                : 'Drag to move or attach start'
            }
            style={{
              position: 'absolute',
              left: `${geo.startX - 7}px`,
              top: `${geo.startY - 7}px`,
              width: '14px',
              height: '14px',
              borderColor: hasStartBinding ? '#ffffff' : undefined,
              backgroundColor: hasStartBinding ? 'var(--ui-accent)' : undefined,
            }}
            className={`rounded-full border-2 shadow-lg cursor-crosshair hover:scale-125 transition-transform z-50 ${
              hasStartBinding
                ? 'ring-2 ring-[var(--ui-accent)]/35'
                : 'bg-white dark:bg-[#262626] border-black dark:border-white'
            }`}
          />

          {/* End Point Handle */}
          <div
            onPointerDown={(e) => handlePointerDown(e, 'end')}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            title={
              hasEndBinding
                ? 'Attached to object (drag to reassign or detach)'
                : 'Drag to move or attach end'
            }
            style={{
              position: 'absolute',
              left: `${geo.endX - 7}px`,
              top: `${geo.endY - 7}px`,
              width: '14px',
              height: '14px',
              borderColor: hasEndBinding ? '#ffffff' : undefined,
              backgroundColor: hasEndBinding ? 'var(--ui-accent)' : undefined,
            }}
            className={`rounded-full border-2 shadow-lg cursor-crosshair hover:scale-125 transition-transform z-50 ${
              hasEndBinding
                ? 'ring-2 ring-[var(--ui-accent)]/35'
                : 'bg-white dark:bg-[#262626] border-black dark:border-white'
            }`}
          />

          {/* Curvature or Orthogonal Leg Handle */}
          {geo.handleAxis !== null && (
            <div
              onPointerDown={(e) => handlePointerDown(e, 'control')}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              title={
                geo.routing === 'orthogonal'
                  ? 'Drag to adjust connector elbow'
                  : 'Drag to adjust curve arch'
              }
              style={{
                position: 'absolute',
                left: `${geo.handlePos.x - 6}px`,
                top: `${geo.handlePos.y - 6}px`,
                width: '12px',
                height: '12px',
              }}
              className="rounded-full bg-black dark:bg-white hover:bg-gray-800 dark:hover:bg-gray-200 border-2 border-white dark:border-black shadow-md cursor-move hover:scale-125 transition-transform z-50"
            />
          )}

          {/* Compact Floating Action Bar */}
          {!isEditingLabel && (
            <div
              data-control-bar="true"
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                position: 'absolute',
                left: `${geo.handlePos.x}px`,
                top: `${geo.handlePos.y - 42}px`,
                transform: 'translateX(-50%)',
              }}
              className="flex items-center gap-0.5 px-1.5 py-1 rounded-xl bg-white/95 dark:bg-[#262626]/95 backdrop-blur-xl border border-black/10 dark:border-white/10 shadow-[0_4px_16px_rgba(0,0,0,0.12)] dark:shadow-[0_4px_20px_rgba(0,0,0,0.4)] z-50 animate-fade-in no-drag whitespace-nowrap"
            >
              {/* Connector Routing Picker */}
              <div className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenu(openMenu === 'routing' ? null : 'routing');
                  }}
                  title="Connector type"
                  className="px-2 py-1 rounded-lg flex items-center gap-1 text-xs font-medium text-gray-700 dark:text-gray-200 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
                >
                  <RoutingIcon size={13} />
                  <ChevronDown size={10} className="opacity-60" />
                </button>
                {openMenu === 'routing' && (
                  <div
                    className="app-material absolute left-0 top-full mt-1.5 w-36 rounded-lg p-1 z-50 shadow-lg"
                    onClick={(e) => e.stopPropagation()}
                  >
                    {(
                      [
                        { id: 'curved', label: 'Curved', Icon: Spline },
                        { id: 'straight', label: 'Straight', Icon: Minus },
                        { id: 'orthogonal', label: 'Orthogonal', Icon: CornerDownRight },
                      ] as const
                    ).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => setRouting(id)}
                        className={`w-full px-2 py-1.5 rounded-md flex items-center gap-2 text-xs font-medium transition cursor-pointer ${
                          geo.routing === id
                            ? 'bg-black/[0.08] dark:bg-white/[0.12] text-gray-900 dark:text-white'
                            : 'text-gray-700 dark:text-gray-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
                        }`}
                      >
                        <Icon size={13} />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Line Style / Thickness / Arrowhead / Color Popover */}
              <div className="relative">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenu(openMenu === 'style' ? null : 'style');
                  }}
                  title="Stroke style, thickness, arrowheads & color"
                  className="px-2 py-1 rounded-lg flex items-center gap-1 text-xs font-medium text-gray-700 dark:text-gray-200 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
                >
                  <SlidersHorizontal size={13} />
                  <span
                    className="w-2.5 h-2.5 rounded-full border border-black/15 dark:border-white/20"
                    style={{ backgroundColor: color }}
                  />
                </button>
                {openMenu === 'style' && (
                  <div
                    className="app-material absolute left-1/2 -translate-x-1/2 top-full mt-1.5 w-56 rounded-xl p-2.5 z-50 shadow-xl space-y-2.5 text-left"
                    onClick={(e) => e.stopPropagation()}
                  >
                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-1">
                        Arrowheads
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {(['end', 'start', 'both', 'none'] as const).map((pos) => (
                          <button
                            key={pos}
                            type="button"
                            onClick={() => setArrowHead(pos)}
                            className={`px-1.5 py-1 rounded-md text-[11px] font-medium capitalize transition cursor-pointer ${
                              geo.arrowHeadPosition === pos
                                ? 'bg-black text-white dark:bg-white dark:text-black'
                                : 'text-gray-700 dark:text-gray-300 bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12]'
                            }`}
                          >
                            {pos}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-1">
                        Line style
                      </div>
                      <div className="grid grid-cols-3 gap-1">
                        {(['solid', 'dashed', 'dotted'] as const).map((style) => (
                          <button
                            key={style}
                            type="button"
                            onClick={() => setLineStyle(style)}
                            className={`px-1.5 py-1 rounded-md text-[11px] font-medium capitalize transition cursor-pointer ${
                              geo.lineStyle === style
                                ? 'bg-black text-white dark:bg-white dark:text-black'
                                : 'text-gray-700 dark:text-gray-300 bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12]'
                            }`}
                          >
                            {style}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500 mb-1">
                        Thickness
                      </div>
                      <div className="grid grid-cols-4 gap-1">
                        {STROKE_WIDTH_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setStrokeWidth(opt.value)}
                            className={`px-1.5 py-1 rounded-md text-[11px] font-medium transition cursor-pointer ${
                              Math.abs(geo.strokeWidth - opt.value) < 0.2
                                ? 'bg-black text-white dark:bg-white dark:text-black'
                                : 'text-gray-700 dark:text-gray-300 bg-black/[0.04] dark:bg-white/[0.06] hover:bg-black/[0.08] dark:hover:bg-white/[0.12]'
                            }`}
                          >
                            {opt.value}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 dark:text-gray-500">
                          Color
                        </span>
                        <label className="flex items-center gap-1 text-[10px] text-gray-500 dark:text-gray-400 cursor-pointer">
                          <Palette size={11} />
                          <input
                            type="color"
                            value={element.color || (isDark ? '#ececec' : '#111827')}
                            onChange={(e) => setColor(e.target.value)}
                            className="w-4 h-4 rounded border-0 bg-transparent cursor-pointer p-0"
                            title="Custom connector color"
                          />
                        </label>
                      </div>
                      <div className="flex items-center gap-1.5">
                        {CONNECTOR_COLORS.map((c) => {
                          const selectedCol =
                            c.value === ''
                              ? !element.color
                              : (element.color ?? '').toLowerCase() === c.value.toLowerCase();
                          return (
                            <button
                              key={c.label}
                              type="button"
                              onClick={() => setColor(c.value)}
                              title={c.label}
                              className={`w-5 h-5 rounded-full border transition hover:scale-110 cursor-pointer ${
                                selectedCol
                                  ? 'ring-2 ring-[var(--ui-accent)] ring-offset-1 dark:ring-offset-[#262626]'
                                  : 'border-black/15 dark:border-white/20'
                              }`}
                              style={{
                                backgroundColor:
                                  c.value === ''
                                    ? isDark
                                      ? '#ECECEC'
                                      : '#111827'
                                    : c.value,
                              }}
                            />
                          );
                        })}
                      </div>
                    </div>
                  </div>
                )}
              </div>

              {/* Add / Edit Label */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOpenMenu(null);
                  startLabelEditing();
                }}
                title={element.label ? 'Edit label' : 'Add label'}
                className={`p-1.5 rounded-lg transition cursor-pointer ${
                  element.label
                    ? 'text-[var(--ui-accent)] bg-black/[0.04] dark:bg-white/[0.08]'
                    : 'text-gray-600 dark:text-gray-300 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08]'
                }`}
              >
                <Type size={13} />
              </button>

              {/* Flip Curve (Curved routing only) */}
              {geo.routing === 'curved' && (
                <button
                  type="button"
                  onClick={flipCurve}
                  title="Flip curve direction"
                  className="p-1.5 rounded-lg text-gray-600 dark:text-gray-300 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
                >
                  <RotateCw size={13} />
                </button>
              )}

              {/* Quick Head Toggle */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const order: ArrowHeadPosition[] = ['end', 'both', 'start', 'none'];
                  const next = order[(order.indexOf(geo.arrowHeadPosition) + 1) % order.length];
                  setArrowHead(next);
                }}
                title={`Arrowhead: ${geo.arrowHeadPosition}`}
                className="p-1.5 rounded-lg text-gray-600 dark:text-gray-300 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
              >
                <ArrowLeftRight size={13} />
              </button>

              {/* Detach Binding Action (only shown when connected) */}
              {hasAnyBinding && (
                <button
                  type="button"
                  onClick={detachBindings}
                  title="Detach connector from objects"
                  className="p-1.5 rounded-lg text-gray-600 dark:text-gray-300 hover:text-black dark:hover:text-white hover:bg-black/[0.05] dark:hover:bg-white/[0.08] transition cursor-pointer"
                >
                  <Unlink2 size={13} />
                </button>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
};

export const ArrowCard = memo(ArrowCardInner, (prev, next) => {
  const pe = prev.element;
  const ne = next.element;
  return (
    pe.id === ne.id &&
    pe.startX === ne.startX &&
    pe.startY === ne.startY &&
    pe.endX === ne.endX &&
    pe.endY === ne.endY &&
    pe.controlOffset === ne.controlOffset &&
    pe.routing === ne.routing &&
    pe.lineStyle === ne.lineStyle &&
    pe.label === ne.label &&
    pe.startBinding === ne.startBinding &&
    pe.endBinding === ne.endBinding &&
    pe.color === ne.color &&
    pe.strokeWidth === ne.strokeWidth &&
    pe.arrowHeadPosition === ne.arrowHeadPosition &&
    pe.zIndex === ne.zIndex &&
    pe.groupIds === ne.groupIds
  );
});
