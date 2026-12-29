import {
  type FC,
  type ReactNode,
  useRef,
  useEffect,
  useState,
  useCallback,
} from 'react';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import { useThemeStore } from '../../store/useThemeStore';
import { useSettingsStore } from '../../store/useSettingsStore';
import { useAiStore } from '../../store/aiStore';
import {
  calculateCursorZoom,
  clamp,
  MIN_ZOOM,
  MAX_ZOOM,
  getDotGridStyle,
  screenToCanvas,
  getCanvasCenter,
} from '../../utils/canvasMath';
import { captureCanvasRegion } from '../../utils/captureRegion';
import { getElementsBBox, sendCanvasRegionToAI } from '../../utils/aiActions';
import { Viewport, ArrowElement, ConnectorBinding, RectElement } from '../../types';
import {
  computeConnectorGeometry,
  findConnectorSnapTarget,
} from '../../utils/connectorGeometry';
import {
  duplicateElements,
  groupSelection,
  selectElementAtScope,
  ungroupSelection,
} from '../../utils/elementActions';
import {
  expandSelectionWithGroups,
  getGroupMemberElements,
  getParentGroupId,
  getSelectedGroupId,
  isElementInGroup,
} from '../../utils/canvasGrouping';
import { resolveShapeColor } from '../../utils/color';
import {
  buildShapeSvgPath,
  getShapeDashArray,
  resolveShapeDrawBox,
  resolveShapeFill,
} from '../../utils/shapeGeometry';
import { isInkTool } from '../../utils/inkGeometry';
import { toggleDrawingTool } from '../Layout/DrawingToolbar';
import { addResourceCard, useResourceDrop } from '../../utils/resourceDrag';
import { InkInteraction, type InkNavigation } from './InkInteraction';
import { WorldLayer } from './WorldLayer';
import { CanvasContextMenu } from './CanvasContextMenu';
import {
  getPaneSectionImperative,
  usePaneContext,
  usePaneSection,
  usePaneUiSelector,
  usePaneViewport,
} from '../Workspace/PaneContext';

interface CanvasProps {
  children?: ReactNode;
  onDoubleClickCanvas?: (canvasX: number, canvasY: number) => void;
}

/** Smallest rectangle that can be drawn with the rectangle tool (canvas units). */
const MIN_RECT_SIZE = 16;
/** Default corner radius for drawn rectangles. */
const DEFAULT_RECT_RADIUS = 14;
/** Drag distance below which a rectangle click counts as a cancel. */
const MIN_RECT_DRAG = 4;

export const Canvas: FC<CanvasProps> = ({ children, onDoubleClickCanvas }) => {
  const { paneId, tabId, notebookId, sectionId, isActivePane, containerRef: paneContainerRef } =
    usePaneContext();
  const paneTarget = { paneId, tabId, notebookId, sectionId };
  const containerRef = useRef<HTMLDivElement | null>(null);
  const setContainerRef = useCallback(
    (node: HTMLDivElement | null) => {
      containerRef.current = node;
      paneContainerRef.current = node;
    },
    [paneContainerRef]
  );

  // Active section & viewport
  const activeSection = usePaneSection();

  const addElement = useNotesStore((state) => state.addElement);
  const setPaneTabViewport = useNotesStore((state) => state.setPaneTabViewport);
  const resetViewport = useNotesStore((state) => state.resetViewport);
  const zoomIn = useNotesStore((state) => state.zoomIn);
  const zoomOut = useNotesStore((state) => state.zoomOut);
  const undo = useNotesStore((state) => state.undo);
  const redo = useNotesStore((state) => state.redo);
  const deleteElements = useNotesStore((state) => state.deleteElements);

  // UI state (per-pane selection/editing + shared tool)
  const selectedId = usePaneUiSelector((state) => state.selectedId);
  const selectedIds = usePaneUiSelector((state) => state.selectedIds);
  const editingId = usePaneUiSelector((state) => state.editingId);
  const activeTool = useUiStore((state) => state.activeTool);
  const setSelectedId = useUiStore((state) => state.setSelectedId);
  const setSelectedIds = useUiStore((state) => state.setSelectedIds);
  const clearSelection = useUiStore((state) => state.clearSelection);
  const setActiveGroupId = useUiStore((state) => state.setActiveGroupId);
  const setEditingId = useUiStore((state) => state.setEditingId);
  const setActiveTool = useUiStore((state) => state.setActiveTool);
  const shapeDefaults = useUiStore((state) => state.shapeDefaults);
  const shapeColorDefault = shapeDefaults.color;

  const theme = useThemeStore((state) => state.theme);
  const showCanvasGrid = useSettingsStore((state) => state.showCanvasGrid);
  const aiEnabled = useSettingsStore((state) => state.aiEnabled);
  const isDark = theme === 'dark';

  // Per-pane tab viewport
  const viewport = usePaneViewport();
  const viewportRef = useRef(viewport);
  viewportRef.current = viewport;
  useResourceDrop(containerRef, ({ resource, clientX, clientY }, canvas) => {
    const point = screenToCanvas(clientX, clientY, viewportRef.current, canvas.getBoundingClientRect());
    canvas.focus({ preventScroll: true });
    addResourceCard(resource, point, paneTarget);
  });

  const setViewport = useCallback(
    (next: Partial<Viewport>) => {
      setPaneTabViewport(paneId, tabId, next);
    },
    [setPaneTabViewport, paneId, tabId]
  );

  const navigateInk = useCallback(({ from, to, scale }: InkNavigation) => {
    const box = containerRef.current?.getBoundingClientRect();
    if (!box) return;
    const old = viewportRef.current;
    const zoom = clamp(old.zoom * scale, MIN_ZOOM, MAX_ZOOM);
    const next = {
      x: to.x - box.left - (from.x - box.left - old.x) * zoom / old.zoom,
      y: to.y - box.top - (from.y - box.top - old.y) * zoom / old.zoom,
      zoom,
    };
    viewportRef.current = next;
    setViewport(next);
  }, [setViewport]);

  // Pan interaction state
  const [isPanning, setIsPanning] = useState(false);
  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const panStartRef = useRef<{ clientX: number; clientY: number; startX: number; startY: number } | null>(null);

  // Marquee (Drag-to-select rectangle) State
  const [marqueeBox, setMarqueeBox] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);
  const marqueeBoxRef = useRef(marqueeBox);
  marqueeBoxRef.current = marqueeBox;
  const isMarqueeDraggingRef = useRef(false);
  const marqueeShiftRef = useRef(false);
  const marqueeBaseIdsRef = useRef<string[]>([]);
  const justFinishedMarqueeRef = useRef(false);

  // Custom right-click context menu
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    elementId: string | null;
    canvasX: number;
    canvasY: number;
  } | null>(null);

  // Track mouse coordinates for anchor zoom
  const mousePosRef = useRef({
    clientX: typeof window !== 'undefined' ? window.innerWidth / 2 : 0,
    clientY: typeof window !== 'undefined' ? window.innerHeight / 2 : 0,
  });
  const isGesturingRef = useRef(false);

  // Connector Arrow Drafting State
  const [arrowDraft, setArrowDraft] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    isFlipped: boolean;
    startBinding?: ConnectorBinding | null;
    endBinding?: ConnectorBinding | null;
  } | null>(null);
  const arrowDraftRef = useRef(arrowDraft);
  arrowDraftRef.current = arrowDraft;
  const arrowPointerDownTimeRef = useRef<number>(0);
  const justCommittedArrowRef = useRef(false);

  // Rectangle Drafting State
  const [rectDraft, setRectDraft] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
    shiftKey?: boolean;
  } | null>(null);
  const rectDraftRef = useRef(rectDraft);
  rectDraftRef.current = rectDraft;
  const justCommittedRectRef = useRef(false);

  // AI capture (drag-to-screenshot) State
  const [aiCaptureDraft, setAiCaptureDraft] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);
  const aiCaptureDraftRef = useRef(aiCaptureDraft);
  aiCaptureDraftRef.current = aiCaptureDraft;
  const [isCapturingRegion, setIsCapturingRegion] = useState(false);
  const aiCaptureBusyRef = useRef(false);

  useEffect(() => {
    if (activeTool !== 'arrow') {
      setArrowDraft(null);
      arrowDraftRef.current = null;
      useUiStore.getState().clearConnectorTargetPreview(paneId);
    }
    if (activeTool !== 'rect') {
      setRectDraft(null);
      rectDraftRef.current = null;
    }
    if (activeTool !== 'ai-capture') {
      setAiCaptureDraft(null);
      aiCaptureDraftRef.current = null;
    }
  }, [activeTool, paneId]);

  // Listen for toolbar trigger to flip arrow curve during draft
  useEffect(() => {
    if (!isActivePane) return;
    const handleFlipEvent = () => {
      if (arrowDraftRef.current) {
        const nextFlipped = !arrowDraftRef.current.isFlipped;
        arrowDraftRef.current = {
          ...arrowDraftRef.current,
          isFlipped: nextFlipped,
        };
        setArrowDraft((prev) => (prev ? { ...prev, isFlipped: nextFlipped } : null));
      }
    };
    window.addEventListener('notebook-flip-arrow-draft', handleFlipEvent);
    return () => window.removeEventListener('notebook-flip-arrow-draft', handleFlipEvent);
  }, [isActivePane]);

  const commitArrow = useCallback(
    (
      startX: number,
      startY: number,
      endX: number,
      endY: number,
      isFlipped = false,
      startBinding: ConnectorBinding | null = null,
      endBinding: ConnectorBinding | null = null
    ) => {
      const dist = Math.hypot(endX - startX, endY - startY);
      const flip = isFlipped ? -1 : 1;
      const baseH = Math.max(28, Math.min(260, dist * 0.28));
      const { shapeDefaults } = useUiStore.getState();
      const routing = shapeDefaults.routing ?? 'straight';

      const newArrow: ArrowElement = {
        id: crypto.randomUUID(),
        type: 'arrow',
        x: Math.min(startX, endX),
        y: Math.min(startY, endY),
        startX,
        startY,
        endX,
        endY,
        controlOffset: routing === 'curved' ? flip * baseH : 0,
        routing,
        lineStyle: shapeDefaults.lineStyle ?? 'solid',
        color: shapeDefaults.color || '#000000',
        strokeWidth: shapeDefaults.strokeWidth ?? 1.8,
        arrowHeadPosition: shapeDefaults.arrowHeadPosition ?? 'end',
        ...(startBinding ? { startBinding } : {}),
        ...(endBinding ? { endBinding } : {}),
        zIndex: 500,
      };

      useUiStore.getState().clearConnectorTargetPreview(paneId);
      addElement(newArrow, { paneId, tabId, notebookId, sectionId });
      setSelectedId(newArrow.id, paneId);
      justCommittedArrowRef.current = true;
      arrowDraftRef.current = null;
      setArrowDraft(null);
      setActiveTool('select');
    },
    [addElement, setSelectedId, setActiveTool, paneId, tabId, notebookId, sectionId]
  );

  const commitRect = useCallback(
    (startX: number, startY: number, endX: number, endY: number, preserveAspect = false) => {
      const box = resolveShapeDrawBox(startX, startY, endX, endY, preserveAspect);
      const { shapeDefaults } = useUiStore.getState();
      const shapeKind = shapeDefaults.shapeKind ?? 'rectangle';
      const strokeWidth = shapeDefaults.rectStrokeWidth ?? 2;
      const radius = shapeDefaults.rectRadius ?? DEFAULT_RECT_RADIUS;

      const newRect: RectElement = {
        id: crypto.randomUUID(),
        type: 'rect',
        shapeKind,
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.max(MIN_RECT_SIZE, Math.round(box.width)),
        height: Math.max(MIN_RECT_SIZE, Math.round(box.height)),
        radius,
        color: shapeDefaults.color || '',
        ...(shapeDefaults.fillColor !== undefined ? { fillColor: shapeDefaults.fillColor } : {}),
        ...(shapeDefaults.fillOpacity !== undefined ? { fillOpacity: shapeDefaults.fillOpacity } : {}),
        ...(shapeDefaults.lineStyle ? { lineStyle: shapeDefaults.lineStyle } : {}),
        strokeWidth,
        // Annotation shapes sit above images but behind notes and arrows.
        zIndex: 150,
      };

      addElement(newRect, { paneId, tabId, notebookId, sectionId });
      setSelectedId(newRect.id, paneId);
      justCommittedRectRef.current = true;
      rectDraftRef.current = null;
      setRectDraft(null);
      setActiveTool('select');
    },
    [addElement, setSelectedId, setActiveTool, paneId, tabId, notebookId, sectionId]
  );

  /** Sends the current selection (or context-menu target) to the AI sidebar. */
  const handleAskSelection = useCallback(() => {
    if (!useSettingsStore.getState().aiEnabled) return;
    if (aiCaptureBusyRef.current) return;
    const ui = useUiStore.getState().getPaneUi(paneId);
    const ids = new Set<string>([
      ...(ui.selectedId ? [ui.selectedId] : []),
      ...ui.selectedIds,
    ]);
    if (ids.size === 0 || !activeSection) return;
    const elements = activeSection.elements.filter((el) => ids.has(el.id));
    const bbox = getElementsBBox(elements);
    const container = containerRef.current;
    if (!bbox || !container) return;

    const vp = viewportRef.current;
    if (bbox.width * vp.zoom < 16 || bbox.height * vp.zoom < 16) {
      window.dispatchEvent(
        new CustomEvent('notebook-toast', { detail: 'Selection is too small to send' })
      );
      return;
    }

    // New capture, one gesture — block re-entry until rasterization completes.
    aiCaptureBusyRef.current = true;
    setIsCapturingRegion(true);
    void (async () => {
      try {
        await sendCanvasRegionToAI({
          container,
          region: bbox,
          viewport: vp,
        });
        window.dispatchEvent(
          new CustomEvent('notebook-toast', { detail: 'Selection sent to Ask' })
        );
      } catch (err) {
        console.error('Ask selection failed:', err);
        window.dispatchEvent(
          new CustomEvent('notebook-toast', {
            detail: 'Could not send selection. Try again.',
          })
        );
      } finally {
        aiCaptureBusyRef.current = false;
        setIsCapturingRegion(false);
      }
    })();
  }, [activeSection]);

  // Non-passive wheel & native WebKit gesture handler for trackpad pinch zoom & pan
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let gestureEndTimer: ReturnType<typeof setTimeout> | undefined;

    const onMouseMove = (e: MouseEvent) => {
      mousePosRef.current = { clientX: e.clientX, clientY: e.clientY };
    };
    window.addEventListener('mousemove', onMouseMove, { passive: true });

    const onWheel = (e: WheelEvent) => {
      const target = e.target as HTMLElement | null;
      // Don't intercept scrolling inside sidebar
      if (target?.closest('#sidebar-container')) return;

      e.preventDefault();
      // If WebKit GestureEvent is actively controlling pinch zoom, avoid clashing
      if (isGesturingRef.current) return;

      const rect = el.getBoundingClientRect();
      const current = viewportRef.current;
      mousePosRef.current = { clientX: e.clientX, clientY: e.clientY };

      if (e.ctrlKey || e.metaKey) {
        // Trackpad pinch (Blink/Gecko) or Ctrl/Cmd + wheel zoom anchored to cursor
        const px = e.clientX - rect.left;
        const py = e.clientY - rect.top;
        const next = calculateCursorZoom(px, py, e.deltaY, current);
        setViewport(next);
      } else {
        // Trackpad 2-finger scroll pan
        setViewport({
          x: current.x - e.deltaX,
          y: current.y - e.deltaY,
        });
      }
    };

    // Native WebKit gesture tracking (macOS WKWebView & Safari trackpad pinch)
    let gestureStartZoom = 1;
    let gestureStartViewport: Viewport = { x: 0, y: 0, zoom: 1 };
    let gestureAnchorX = 0;
    let gestureAnchorY = 0;

    const isPointerInsideContainer = (target: HTMLElement | null) => {
      if (target?.closest('#sidebar-container')) return false;
      const rect = el.getBoundingClientRect();
      const mouseX = mousePosRef.current.clientX;
      const mouseY = mousePosRef.current.clientY;
      return (
        mouseX >= rect.left &&
        mouseX <= rect.right &&
        mouseY >= rect.top &&
        mouseY <= rect.bottom
      );
    };

    const onGestureStart = (e: Event) => {
      const target = e.target as HTMLElement | null;
      if (!isPointerInsideContainer(target)) return;

      const wasPrevented = e.defaultPrevented;
      e.preventDefault();
      if (wasPrevented) return;

      clearTimeout(gestureEndTimer);
      isGesturingRef.current = true;
      const rect = el.getBoundingClientRect();
      gestureStartViewport = viewportRef.current;
      gestureStartZoom = viewportRef.current.zoom;

      const mouseX = mousePosRef.current.clientX;
      const mouseY = mousePosRef.current.clientY;
      gestureAnchorX = mouseX - rect.left;
      gestureAnchorY = mouseY - rect.top;
    };

    const onGestureChange = (e: Event) => {
      if (!isGesturingRef.current) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('#sidebar-container')) return;

      const wasPrevented = e.defaultPrevented;
      e.preventDefault();
      if (wasPrevented) return;

      const ge = e as unknown as { scale: number };
      if (typeof ge.scale !== 'number' || isNaN(ge.scale) || ge.scale <= 0) return;

      const targetZoom = clamp(gestureStartZoom * ge.scale, MIN_ZOOM, MAX_ZOOM);
      const k = targetZoom / gestureStartZoom;
      setViewport({
        x: gestureAnchorX - k * (gestureAnchorX - gestureStartViewport.x),
        y: gestureAnchorY - k * (gestureAnchorY - gestureStartViewport.y),
        zoom: targetZoom,
      });
    };

    const onGestureEnd = (e: Event) => {
      if (!isGesturingRef.current) return;
      if (e.defaultPrevented) return;
      e.preventDefault();
      clearTimeout(gestureEndTimer);
      gestureEndTimer = setTimeout(() => {
        isGesturingRef.current = false;
      }, 60);
    };

    // Attach wheel listener to el
    el.addEventListener('wheel', onWheel, { passive: false });

    // Attach WebKit gesture listeners to document and window
    document.addEventListener('gesturestart', onGestureStart, { passive: false });
    document.addEventListener('gesturechange', onGestureChange, { passive: false });
    document.addEventListener('gestureend', onGestureEnd, { passive: false });
    window.addEventListener('gesturestart', onGestureStart, { passive: false });
    window.addEventListener('gesturechange', onGestureChange, { passive: false });
    window.addEventListener('gestureend', onGestureEnd, { passive: false });

    return () => {
      clearTimeout(gestureEndTimer);
      isGesturingRef.current = false;
      window.removeEventListener('mousemove', onMouseMove);
      el.removeEventListener('wheel', onWheel);
      document.removeEventListener('gesturestart', onGestureStart);
      document.removeEventListener('gesturechange', onGestureChange);
      document.removeEventListener('gestureend', onGestureEnd);
      window.removeEventListener('gesturestart', onGestureStart);
      window.removeEventListener('gesturechange', onGestureChange);
      window.removeEventListener('gestureend', onGestureEnd);
    };
  }, [setViewport]);

  // Space key and Tool/Zoom keyboard shortcuts (active pane only)
  useEffect(() => {
    if (!isActivePane) {
      setIsSpacePressed(false);
      return;
    }
    const targetPane = { paneId, tabId, notebookId, sectionId };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.defaultPrevented || e.isComposing || e.keyCode === 229 ||
          useUiStore.getState().activePaneId !== paneId || document.querySelector('dialog[open]')) return;
      if (e.repeat && !e.metaKey && !e.ctrlKey && /^[a-z]$/i.test(e.key)) return;
      const target = e.target as HTMLElement | null;
      const activeEl = document.activeElement as HTMLElement | null;
      const isInput =
        target?.tagName === 'INPUT' ||
        target?.tagName === 'TEXTAREA' ||
        target?.isContentEditable ||
        Boolean(target?.closest?.('.ProseMirror')) ||
        activeEl?.tagName === 'INPUT' ||
        activeEl?.tagName === 'TEXTAREA' ||
        activeEl?.isContentEditable ||
        Boolean(activeEl?.closest('select, .ProseMirror'));

      if (e.code === 'Space' && !isInput && !e.repeat) {
        setIsSpacePressed(true);
      }

      // Escape always cancels an active AI capture — even when an input has focus.
      if (e.key === 'Escape' && (activeTool === 'ai-capture' || aiCaptureDraftRef.current)) {
        e.preventDefault();
        if (aiCaptureDraftRef.current) {
          aiCaptureDraftRef.current = null;
          setAiCaptureDraft(null);
        }
        setActiveTool('select');
        return;
      }

      // Alt+A (⌥A on macOS): send the current selection to the Ask sidebar
      if (useSettingsStore.getState().aiEnabled && !isInput && !e.metaKey && !e.ctrlKey && e.altKey && e.code === 'KeyA') {
        e.preventDefault();
        handleAskSelection();
        return;
      }

      // Quick tool toggle shortcuts: H = Hand tool, V = Select tool, A = Arrow tool
      if (!isInput && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const k = e.key.toLowerCase();
        if (k === 'h' || e.code === 'KeyH') {
          e.preventDefault();
          setActiveTool('hand');
        } else if (k === 'v' || e.code === 'KeyV') {
          e.preventDefault();
          setActiveTool('select');
        } else if (k === 'p' || e.code === 'KeyP') {
          e.preventDefault();
          toggleDrawingTool();
        } else if (k === 'a' || e.code === 'KeyA') {
          e.preventDefault();
          if (activeTool === 'arrow' && arrowDraftRef.current) {
            // Already drafting: flip between upward and downward curve!
            const nextFlipped = !arrowDraftRef.current.isFlipped;
            arrowDraftRef.current = {
              ...arrowDraftRef.current,
              isFlipped: nextFlipped,
            };
            setArrowDraft((prev) => (prev ? { ...prev, isFlipped: nextFlipped } : null));
          } else {
            setActiveTool('arrow');
          }
        } else if (k === 'r' || e.code === 'KeyR') {
          e.preventDefault();
          setActiveTool('rect');
        } else if (k === 't' || e.code === 'KeyT') {
          // T = Create new text element at viewport center and start typing
          e.preventDefault();
          if (isInkTool(activeTool)) setActiveTool('select');
          const container = containerRef.current;
          if (container && onDoubleClickCanvas) {
            const { x, y } = getCanvasCenter(viewportRef.current, paneId);
            onDoubleClickCanvas(x, y);
          }
        }
      }

      // Keyboard shortcuts per §9.1 and Zoom controls
      if ((e.metaKey || e.ctrlKey) && e.code === 'KeyZ') {
        // Text fields and the note editor own their native undo history; running
        // the canvas undo at the same time made Cmd+Z undo two different things.
        if (isInput) return;
        e.preventDefault();
        if (e.shiftKey) {
          redo(targetPane);
        } else {
          undo(targetPane);
        }
      } else if ((e.metaKey || e.ctrlKey) && (e.code === 'Equal' || e.key === '=' || e.key === '+')) {
        e.preventDefault();
        zoomIn(targetPane);
      } else if ((e.metaKey || e.ctrlKey) && (e.code === 'Minus' || e.key === '-')) {
        e.preventDefault();
        zoomOut(targetPane);
      } else if ((e.metaKey || e.ctrlKey) && e.code === 'Digit0') {
        e.preventDefault();
        resetViewport(targetPane);
      } else if (
        (e.metaKey || e.ctrlKey) &&
        e.code === 'KeyG' &&
        !isInput &&
        !editingId
      ) {
        e.preventDefault();
        if (e.shiftKey) {
          ungroupSelection(undefined, targetPane);
        } else {
          groupSelection(undefined, targetPane);
        }
      } else if (
        (e.metaKey || e.ctrlKey) &&
        (e.code === 'KeyA' || e.key === 'a' || e.key === 'A') &&
        !isInput &&
        !editingId
      ) {
        // Cmd+A / Ctrl+A: Select all canvas elements in active group scope (or section)
        e.preventDefault();
        const currentSec = getPaneSectionImperative(notebookId, sectionId);
        const currentGroupId = useUiStore.getState().getPaneUi(paneId).activeGroupId;
        const scopedElements = (currentSec?.elements || []).filter(
          (el) => !currentGroupId || isElementInGroup(el, currentGroupId)
        );
        if (scopedElements.length > 0) {
          setSelectedIds(scopedElements.map((el) => el.id), paneId);
        }
      } else if (
        (e.metaKey || e.ctrlKey) &&
        (e.code === 'KeyD' || e.key === 'd' || e.key === 'D') &&
        !isInput &&
        !editingId
      ) {
        // Cmd+D / Ctrl+D: Duplicate selected element(s)
        e.preventDefault();
        const currentSec = getPaneSectionImperative(notebookId, sectionId);
        if (!currentSec) return;

        const paneUi = useUiStore.getState().getPaneUi(paneId);
        const selectedSet = new Set([
          ...(paneUi.selectedId ? [paneUi.selectedId] : []),
          ...paneUi.selectedIds,
        ]);
        const elementsToDuplicate = currentSec.elements.filter((el) => selectedSet.has(el.id));
        if (elementsToDuplicate.length === 0) return;
        duplicateElements(elementsToDuplicate, targetPane);
      } else if (
        e.key === 'Enter' &&
        !e.metaKey &&
        !e.ctrlKey &&
        !e.altKey &&
        !isInput &&
        !editingId
      ) {
        const currentSec = getPaneSectionImperative(notebookId, sectionId);
        const ui = useUiStore.getState().getPaneUi(paneId);
        const groupId = currentSec
          ? getSelectedGroupId(currentSec.elements, ui.selectedIds, ui.selectedId)
          : null;
        if (groupId && currentSec) {
          e.preventDefault();
          setActiveGroupId(groupId, paneId);
          const members = getGroupMemberElements(currentSec.elements, groupId);
          if (members.length > 0) {
            const firstUnit = expandSelectionWithGroups(
              currentSec.elements,
              [members[0].id],
              groupId
            );
            if (firstUnit.length === 1) setSelectedId(firstUnit[0], paneId);
            else setSelectedIds(firstUnit, paneId);
          }
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        const currentGroupId = useUiStore.getState().getPaneUi(paneId).activeGroupId;
        if (aiCaptureDraftRef.current) {
          aiCaptureDraftRef.current = null;
          setAiCaptureDraft(null);
        } else if (activeTool === 'ai-capture') {
          setActiveTool('select');
        } else if (arrowDraftRef.current) {
          arrowDraftRef.current = null;
          setArrowDraft(null);
          useUiStore.getState().clearConnectorTargetPreview(paneId);
        } else if (rectDraftRef.current) {
          rectDraftRef.current = null;
          setRectDraft(null);
        } else if (marqueeBoxRef.current) {
          isMarqueeDraggingRef.current = false;
          marqueeBoxRef.current = null;
          setMarqueeBox(null);
        } else if (editingId) {
          setEditingId(null, paneId);
        } else if (selectedId || selectedIds.length > 0) {
          clearSelection(paneId);
        } else if (isInkTool(activeTool)) {
          setActiveTool('select');
        } else if (currentGroupId) {
          const currentSec = getPaneSectionImperative(notebookId, sectionId);
          const parentGroup = currentSec
            ? getParentGroupId(currentSec.elements, currentGroupId)
            : null;
          setActiveGroupId(parentGroup, paneId);
          if (currentSec) {
            const members = getGroupMemberElements(currentSec.elements, currentGroupId);
            if (members.length > 0) {
              setSelectedIds(members.map((el) => el.id), paneId);
            }
          }
        } else if (
          (!isInput || Boolean((e.target as HTMLElement | null)?.closest('[data-ai-panel]'))) &&
          useUiStore.getState().isAiSidebarOpen
        ) {
          useUiStore.getState().setAiSidebarOpen(false);
        }
      } else if (
        (e.key === 'Backspace' || e.key === 'Delete') &&
        (selectedId || selectedIds.length > 0) &&
        !editingId &&
        !isInput
      ) {
        e.preventDefault();
        const idsToDelete = Array.from(
          new Set([
            ...(selectedId ? [selectedId] : []),
            ...selectedIds,
          ])
        );
        if (idsToDelete.length > 0) {
          deleteElements(idsToDelete, targetPane);
          clearSelection(paneId);
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setIsSpacePressed(false);
      }
    };

    const resetSpace = () => setIsSpacePressed(false);
    window.addEventListener('blur', resetSpace);
    window.addEventListener('keydown', handleKeyDown);
    window.addEventListener('keyup', handleKeyUp);
    return () => {
      window.removeEventListener('blur', resetSpace);
      window.removeEventListener('keydown', handleKeyDown);
      window.removeEventListener('keyup', handleKeyUp);
    };
  }, [
    isActivePane,
    paneId,
    tabId,
    notebookId,
    sectionId,
    editingId,
    selectedId,
    selectedIds,
    activeTool,
    setEditingId,
    setSelectedId,
    setSelectedIds,
    clearSelection,
    setActiveGroupId,
    deleteElements,
    resetViewport,
    zoomIn,
    zoomOut,
    setActiveTool,
    undo,
    redo,
    onDoubleClickCanvas,
    handleAskSelection,
  ]);

  // Pointer-based pan (Hand tool, Space+drag, or middle-click drag), Arrow drafting, or Rectangle drafting
  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      // AI capture tool: drag a region to screenshot for the AI sidebar
      if (activeTool === 'ai-capture') {
        if (e.button !== 0 || aiCaptureBusyRef.current) return;
        const container = containerRef.current;
        if (!container) return;
        e.preventDefault();
        const rect = container.getBoundingClientRect();
        const coords = screenToCanvas(e.clientX, e.clientY, viewportRef.current, rect);

        clearSelection(paneId);
        setEditingId(null, paneId);

        const initialDraft = {
          startX: coords.x,
          startY: coords.y,
          currentX: coords.x,
          currentY: coords.y,
        };
        aiCaptureDraftRef.current = initialDraft;
        setAiCaptureDraft(initialDraft);
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      // Rectangle tool handling: drag to draw, release to commit
      if (activeTool === 'rect' && e.button === 0) {
        const container = containerRef.current;
        if (!container) return;
        e.preventDefault();
        const rect = container.getBoundingClientRect();
        const coords = screenToCanvas(e.clientX, e.clientY, viewportRef.current, rect);

        clearSelection(paneId);
        setEditingId(null, paneId);

        const initialDraft = {
          startX: coords.x,
          startY: coords.y,
          currentX: coords.x,
          currentY: coords.y,
        };
        rectDraftRef.current = initialDraft;
        setRectDraft(initialDraft);
        e.currentTarget.setPointerCapture(e.pointerId);
        return;
      }

      // Arrow tool handling:
      if (activeTool === 'arrow' && e.button === 0) {
        e.preventDefault();
        const container = containerRef.current;
        if (!container) return;
        const rect = container.getBoundingClientRect();
        const coords = screenToCanvas(e.clientX, e.clientY, viewportRef.current, rect);
        const snapTarget = findConnectorSnapTarget(coords, activeSection?.elements ?? [], {
          zoom: viewportRef.current.zoom,
          disableSnap: e.altKey,
        });
        const point = snapTarget ? snapTarget.point : coords;

        if (!arrowDraftRef.current) {
          // Point 1: start draft (optionally attached to target object port)
          arrowPointerDownTimeRef.current = Date.now();
          const initialDraft = {
            startX: point.x,
            startY: point.y,
            currentX: point.x,
            currentY: point.y,
            isFlipped: false,
            startBinding: snapTarget ? snapTarget.binding : null,
            endBinding: null,
          };
          arrowDraftRef.current = initialDraft;
          setArrowDraft(initialDraft);
        } else {
          // Point 2: commit arrow in the current routing & bindings state
          const draft = arrowDraftRef.current;
          const dist = Math.hypot(point.x - draft.startX, point.y - draft.startY);
          if (dist > 8) {
            commitArrow(
              draft.startX,
              draft.startY,
              point.x,
              point.y,
              draft.isFlipped,
              draft.startBinding ?? null,
              snapTarget ? snapTarget.binding : null
            );
          } else {
            arrowDraftRef.current = null;
            setArrowDraft(null);
            useUiStore.getState().clearConnectorTargetPreview(paneId);
          }
        }
        return;
      }

      const isMiddleClick = e.button === 1;
      const isSpaceDrag = isSpacePressed && e.button === 0;
      const isHandToolDrag = activeTool === 'hand' && e.button === 0;

      if (isMiddleClick || isSpaceDrag || isHandToolDrag) {
        e.preventDefault();
        e.currentTarget.setPointerCapture(e.pointerId);
        setIsPanning(true);
        panStartRef.current = {
          clientX: e.clientX,
          clientY: e.clientY,
          startX: viewportRef.current.x,
          startY: viewportRef.current.y,
        };
        return;
      }

      // Marquee box selection (Select tool + Left click on empty canvas)
      if (activeTool === 'select' && e.button === 0) {
        const container = containerRef.current;
        if (!container) return;
        const rect = container.getBoundingClientRect();
        const coords = screenToCanvas(e.clientX, e.clientY, viewportRef.current, rect);

        isMarqueeDraggingRef.current = true;
        marqueeShiftRef.current = e.shiftKey;
        const ui = useUiStore.getState().getPaneUi(paneId);
        marqueeBaseIdsRef.current = e.shiftKey
          ? Array.from(new Set([...(ui.selectedId ? [ui.selectedId] : []), ...ui.selectedIds]))
          : [];
        const initialBox = {
          startX: coords.x,
          startY: coords.y,
          currentX: coords.x,
          currentY: coords.y,
        };
        marqueeBoxRef.current = initialBox;
        setMarqueeBox(initialBox);
        e.currentTarget.setPointerCapture(e.pointerId);

        if (!e.shiftKey) {
          clearSelection(paneId);
        }
      }
    },
    [isSpacePressed, activeTool, activeSection, commitArrow, clearSelection, setEditingId, paneId]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      if (activeTool === 'ai-capture' && aiCaptureDraftRef.current) {
        const container = containerRef.current;
        if (!container) return;
        const rect = container.getBoundingClientRect();
        const coords = screenToCanvas(e.clientX, e.clientY, viewportRef.current, rect);
        const updatedDraft = {
          ...aiCaptureDraftRef.current,
          currentX: coords.x,
          currentY: coords.y,
        };
        aiCaptureDraftRef.current = updatedDraft;
        setAiCaptureDraft(updatedDraft);
        return;
      }

      if (activeTool === 'rect' && rectDraftRef.current) {
        const container = containerRef.current;
        if (!container) return;
        const rect = container.getBoundingClientRect();
        const coords = screenToCanvas(e.clientX, e.clientY, viewportRef.current, rect);
        const updatedDraft = {
          ...rectDraftRef.current,
          currentX: coords.x,
          currentY: coords.y,
          shiftKey: e.shiftKey,
        };
        rectDraftRef.current = updatedDraft;
        setRectDraft(updatedDraft);
        return;
      }

      if (activeTool === 'arrow') {
        const container = containerRef.current;
        if (container) {
          const rect = container.getBoundingClientRect();
          const coords = screenToCanvas(e.clientX, e.clientY, viewportRef.current, rect);
          const snapTarget = findConnectorSnapTarget(coords, activeSection?.elements ?? [], {
            zoom: viewportRef.current.zoom,
            disableSnap: e.altKey,
          });
          useUiStore.getState().setConnectorTargetPreview(snapTarget, paneId);

          if (arrowDraftRef.current) {
            const point = snapTarget ? snapTarget.point : coords;
            const endBinding = snapTarget ? snapTarget.binding : null;
            arrowDraftRef.current = {
              ...arrowDraftRef.current,
              currentX: point.x,
              currentY: point.y,
              endBinding,
            };
            setArrowDraft((prev) =>
              prev
                ? {
                    ...prev,
                    currentX: point.x,
                    currentY: point.y,
                    endBinding,
                  }
                : null
            );
          }
        }
        if (arrowDraftRef.current) return;
      }

      // Marquee drag selection move
      if (isMarqueeDraggingRef.current && marqueeBoxRef.current) {
        const container = containerRef.current;
        if (!container) return;
        const rect = container.getBoundingClientRect();
        const coords = screenToCanvas(e.clientX, e.clientY, viewportRef.current, rect);

        const updatedBox = {
          ...marqueeBoxRef.current,
          currentX: coords.x,
          currentY: coords.y,
        };
        marqueeBoxRef.current = updatedBox;
        setMarqueeBox(updatedBox);

        // Calculate marquee bounding box in canvas space
        const boxMinX = Math.min(updatedBox.startX, updatedBox.currentX);
        const boxMaxX = Math.max(updatedBox.startX, updatedBox.currentX);
        const boxMinY = Math.min(updatedBox.startY, updatedBox.currentY);
        const boxMaxY = Math.max(updatedBox.startY, updatedBox.currentY);

        const dragDist = Math.hypot(
          updatedBox.currentX - updatedBox.startX,
          updatedBox.currentY - updatedBox.startY
        );

        if (dragDist > 3 && activeSection) {
          const matchedIds: string[] = [];
          for (const el of activeSection.elements) {
            let elMinX = el.x;
            let elMaxX = el.x + (('width' in el && typeof el.width === 'number') ? el.width : 200);
            let elMinY = el.y;
            let elMaxY = el.y + (('height' in el && typeof el.height === 'number' && el.height !== null) ? el.height : 60);

            if (el.type === 'arrow') {
              const chordMinX = Math.min(el.startX, el.endX);
              const chordMaxX = Math.max(el.startX, el.endX);
              const chordMinY = Math.min(el.startY, el.endY);
              const chordMaxY = Math.max(el.startY, el.endY);
              const offset = Math.abs(el.controlOffset ?? 30);
              elMinX = chordMinX - offset;
              elMaxX = chordMaxX + offset;
              elMinY = chordMinY - offset;
              elMaxY = chordMaxY + offset;
            }

            // AABB intersection check: overlap exists if NOT completely outside
            const intersects = !(
              elMaxX < boxMinX ||
              elMinX > boxMaxX ||
              elMaxY < boxMinY ||
              elMinY > boxMaxY
            );

            if (intersects) {
              matchedIds.push(el.id);
            }
          }

          const currentGroupId = useUiStore.getState().getPaneUi(paneId).activeGroupId;
          const expandedIds = expandSelectionWithGroups(
            activeSection.elements,
            matchedIds,
            currentGroupId
          );
          const nextIds = marqueeShiftRef.current
            ? Array.from(new Set([...marqueeBaseIdsRef.current, ...expandedIds]))
            : expandedIds;
          setSelectedIds(nextIds, paneId);
        }
        return;
      }

      if (!isPanning || !panStartRef.current) return;
      const dx = e.clientX - panStartRef.current.clientX;
      const dy = e.clientY - panStartRef.current.clientY;
      setViewport({
        x: panStartRef.current.startX + dx,
        y: panStartRef.current.startY + dy,
      });
    },
    [activeTool, isPanning, setViewport, activeSection, setSelectedIds, paneId]
  );

  const cancelCanvasGesture = () => {
    if (isMarqueeDraggingRef.current) {
      setSelectedIds(marqueeBaseIdsRef.current, paneId);
    }
    isMarqueeDraggingRef.current = false;
    marqueeBoxRef.current = null;
    setMarqueeBox(null);
    arrowDraftRef.current = null;
    setArrowDraft(null);
    rectDraftRef.current = null;
    setRectDraft(null);
    panStartRef.current = null;
    setIsPanning(false);
    useUiStore.getState().clearConnectorTargetPreview(paneId);
    aiCaptureDraftRef.current = null;
    setAiCaptureDraft(null);
  };

  const handlePointerUp = useCallback(
    (e: React.PointerEvent) => {
      if (activeTool === 'ai-capture') {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // Pointer may already be released.
        }
        const container = containerRef.current;
        const draft = aiCaptureDraftRef.current;
        aiCaptureDraftRef.current = null;
        setAiCaptureDraft(null);
        if (!container || !draft) return;

        const x = Math.min(draft.startX, draft.currentX);
        const y = Math.min(draft.startY, draft.currentY);
        const width = Math.abs(draft.currentX - draft.startX);
        const height = Math.abs(draft.currentY - draft.startY);
        const vp = viewportRef.current;

        if (width * vp.zoom < 32 || height * vp.zoom < 32) {
          window.dispatchEvent(
            new CustomEvent('notebook-toast', { detail: 'Capture region too small' })
          );
          setActiveTool('select');
          return;
        }

        aiCaptureBusyRef.current = true;
        setIsCapturingRegion(true);
        void (async () => {
          try {
            const shot = await captureCanvasRegion(container, { x, y, width, height }, vp);
            const threadId = await useAiStore
              .getState()
              .startThreadFromCapture(shot.blob, shot.width, shot.height);
            useAiStore.getState().setActiveThread(threadId);
            useUiStore.getState().setAiSidebarOpen(true);
            setActiveTool('select');
            window.dispatchEvent(
              new CustomEvent('notebook-toast', {
                detail: 'Region captured — ask the AI anything',
              })
            );
          } catch (err) {
            console.error('AI region capture failed:', err);
            window.dispatchEvent(
              new CustomEvent('notebook-toast', {
                detail: 'Could not capture that region. Try again.',
              })
            );
            setActiveTool('select');
          } finally {
            aiCaptureBusyRef.current = false;
            setIsCapturingRegion(false);
          }
        })();
        return;
      }

      if (activeTool === 'rect' && rectDraftRef.current) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // Pointer may already be released.
        }

        const container = containerRef.current;
        const draft = rectDraftRef.current;
        rectDraftRef.current = null;
        setRectDraft(null);

        if (container) {
          const rect = container.getBoundingClientRect();
          const coords = screenToCanvas(e.clientX, e.clientY, viewportRef.current, rect);
          const width = Math.abs(coords.x - draft.startX);
          const height = Math.abs(coords.y - draft.startY);
          const zoom = viewportRef.current.zoom;
          // Require a few screen pixels of movement so a plain click doesn't create a shape.
          if (width * zoom >= MIN_RECT_DRAG || height * zoom >= MIN_RECT_DRAG) {
            commitRect(draft.startX, draft.startY, coords.x, coords.y, e.shiftKey);
          }
        }
        return;
      }

      if (activeTool === 'arrow' && arrowDraftRef.current) {
        const duration = Date.now() - arrowPointerDownTimeRef.current;
        const container = containerRef.current;
        if (container) {
          const rect = container.getBoundingClientRect();
          const coords = screenToCanvas(e.clientX, e.clientY, viewportRef.current, rect);
          const snapTarget = findConnectorSnapTarget(coords, activeSection?.elements ?? [], {
            zoom: viewportRef.current.zoom,
            disableSnap: e.altKey,
          });
          const point = snapTarget ? snapTarget.point : coords;
          const draft = arrowDraftRef.current;
          const dist = Math.hypot(point.x - draft.startX, point.y - draft.startY);
          // Drag-and-release workflow (if user clicked & dragged without releasing)
          if (duration > 160 && dist > 15) {
            commitArrow(
              draft.startX,
              draft.startY,
              point.x,
              point.y,
              draft.isFlipped,
              draft.startBinding ?? null,
              snapTarget ? snapTarget.binding : null
            );
            return;
          }
        }
      }

      if (isMarqueeDraggingRef.current) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {}
        if (marqueeBoxRef.current) {
          const dist = Math.hypot(
            marqueeBoxRef.current.currentX - marqueeBoxRef.current.startX,
            marqueeBoxRef.current.currentY - marqueeBoxRef.current.startY
          );
          if (dist > 5) {
            justFinishedMarqueeRef.current = true;
          }
        }
        isMarqueeDraggingRef.current = false;
        marqueeBoxRef.current = null;
        setMarqueeBox(null);
      }

      if (isPanning) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {
          // pointer might already be released
        }
        setIsPanning(false);
        panStartRef.current = null;
      }
    },
    [activeTool, isPanning, activeSection, commitArrow, commitRect, setActiveTool]
  );

  // Click empty canvas: deselect and exit edit mode
  const handleCanvasClick = (e: React.MouseEvent) => {
    if (isInkTool(activeTool)) return;
    if (justCommittedArrowRef.current) {
      justCommittedArrowRef.current = false;
      return;
    }
    if (justCommittedRectRef.current) {
      justCommittedRectRef.current = false;
      return;
    }
    if (justFinishedMarqueeRef.current) {
      justFinishedMarqueeRef.current = false;
      return;
    }
    if (activeTool === 'arrow' || activeTool === 'rect' || activeTool === 'ai-capture') return;
    if (e.target === containerRef.current || Boolean((e.target as HTMLElement).dataset?.worldLayer)) {
      clearSelection(paneId);
      setActiveGroupId(null, paneId);
      setEditingId(null, paneId);
    }
  };

  // Double click empty canvas: invoke callback with canvas-space coordinates (only in select mode)
  const handleDoubleClick = (e: React.MouseEvent) => {
    if (activeTool !== 'select') return;

    if (
      e.target === containerRef.current ||
      Boolean((e.target as HTMLElement).dataset?.worldLayer)
    ) {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      const coords = screenToCanvas(e.clientX, e.clientY, viewportRef.current, rect);
      onDoubleClickCanvas?.(coords.x, coords.y);
    }
  };

  // Right-click / two-finger click: open the custom canvas context menu instead of
  // the native WebView menu (Reload / Inspect Element).
  const handleContextMenu = (e: React.MouseEvent) => {
    e.preventDefault();
    const container = containerRef.current;
    if (!container) return;

    const target = e.target as HTMLElement;
    const node = target.closest<HTMLElement>('[data-element-id]');
    const sec = getPaneSectionImperative(notebookId, sectionId);
    const element =
      node?.dataset.elementId != null
        ? sec?.elements.find((el) => el.id === node.dataset.elementId) ?? null
        : null;

    if (element) {
      const ui = useUiStore.getState().getPaneUi(paneId);
      if (ui.selectedId !== element.id && !ui.selectedIds.includes(element.id)) {
        selectElementAtScope(element, paneTarget);
      }
    } else if (
      target === container ||
      Boolean(target.dataset?.worldLayer)
    ) {
      // Empty canvas: clear any current selection and group scope.
      useUiStore.getState().clearSelection(paneId);
      useUiStore.getState().setActiveGroupId(null, paneId);
      useUiStore.getState().setEditingId(null, paneId);
    }

    const rect = container.getBoundingClientRect();
    const coords = screenToCanvas(e.clientX, e.clientY, viewportRef.current, rect);

    setContextMenu({
      x: e.clientX,
      y: e.clientY,
      elementId: element?.id ?? null,
      canvasX: coords.x,
      canvasY: coords.y,
    });
  };

  const contextMenuElement = contextMenu?.elementId
    ? activeSection?.elements.find((el) => el.id === contextMenu.elementId) ?? null
    : null;

  const pageGrid = activeSection?.settings?.grid;
  const gridVisible = pageGrid === 'show' || (pageGrid !== 'hide' && showCanvasGrid);
  const gridStyle = gridVisible ? getDotGridStyle(viewport) : undefined;
  const pagePaper = activeSection?.settings?.paper;

  const cursorClass = isPanning
    ? 'cursor-grabbing'
    : activeTool === 'hand'
    ? 'cursor-grab'
    : isSpacePressed
    ? 'cursor-grab'
    : activeTool === 'ai-capture'
    ? 'cursor-crosshair'
    : activeTool === 'arrow'
    ? 'cursor-crosshair'
    : activeTool === 'rect'
    ? 'cursor-crosshair'
    : 'cursor-default';

  return (
    <div
      ref={setContainerRef}
      data-canvas-container="true"
      data-resource-drop="canvas"
      tabIndex={-1}
      onClick={handleCanvasClick}
      onDoubleClick={handleDoubleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={cancelCanvasGesture}
      onLostPointerCapture={() => {
        if (!panStartRef.current) return;
        panStartRef.current = null;
        setIsPanning(false);
      }}
      onContextMenu={handleContextMenu}
      className={`relative w-full h-full overflow-hidden select-none outline-none ${cursorClass}`}
      data-paper={pagePaper}
      data-ink-tool={isInkTool(activeTool) || undefined}
      style={gridStyle}
    >
      <WorldLayer viewport={viewport}>
        {/* Block all card interactions while the capture crosshair is active.
            Without this, card elements intercept pointer events and override
            the crosshair cursor with their own cursor-grab style. */}
        <div
          className={
            activeTool === 'ai-capture' || activeTool === 'arrow' || activeTool === 'rect'
              ? 'pointer-events-none'
              : undefined
          }
        >
          {children}
        </div>
        <InkInteraction navigate={navigateInk} spacePressed={isSpacePressed} />
        {arrowDraft && (() => {
          const { startX, startY, currentX, currentY, isFlipped, startBinding, endBinding } = arrowDraft;
          const dist = Math.hypot(currentX - startX, currentY - startY);
          const flip = isFlipped ? -1 : 1;
          const baseH = Math.max(28, Math.min(260, dist * 0.28));
          const routing = shapeDefaults.routing ?? 'straight';
          const geo = computeConnectorGeometry({
            startX,
            startY,
            endX: currentX,
            endY: currentY,
            controlOffset: routing === 'curved' ? flip * baseH : 0,
            routing,
            lineStyle: shapeDefaults.lineStyle ?? 'solid',
            strokeWidth: shapeDefaults.strokeWidth ?? 1.8,
            arrowHeadPosition: shapeDefaults.arrowHeadPosition ?? 'end',
            startBinding,
            endBinding,
          });
          const draftColor = resolveShapeColor(shapeColorDefault, isDark);

          return (
            <svg
              className="overflow-visible pointer-events-none"
              style={{ position: 'absolute', top: 0, left: 0, zIndex: 9999 }}
            >
              <path
                d={geo.svgStrokePath}
                fill="none"
                stroke={draftColor}
                strokeWidth={geo.strokeWidth}
                strokeLinecap="round"
                strokeDasharray={geo.dashArray}
              />
              {(geo.arrowHeadPosition === 'start' || geo.arrowHeadPosition === 'both') && (
                <polygon
                  points={`${geo.startHead.tipX},${geo.startHead.tipY} ${geo.startHead.leftX},${geo.startHead.leftY} ${geo.startHead.rightX},${geo.startHead.rightY}`}
                  fill={draftColor}
                />
              )}
              {(geo.arrowHeadPosition === 'end' || geo.arrowHeadPosition === 'both') && (
                <polygon
                  points={`${geo.endHead.tipX},${geo.endHead.tipY} ${geo.endHead.leftX},${geo.endHead.leftY} ${geo.endHead.rightX},${geo.endHead.rightY}`}
                  fill={draftColor}
                />
              )}
              {startBinding && (
                <circle
                  cx={startX}
                  cy={startY}
                  r={4}
                  fill="var(--ui-accent)"
                  stroke="#ffffff"
                  strokeWidth={1.5}
                />
              )}
              <circle
                cx={currentX}
                cy={currentY}
                r={endBinding ? 4.5 : 3.5}
                fill={endBinding ? 'var(--ui-accent)' : draftColor}
                fillOpacity={endBinding ? 1 : 0.7}
                stroke={endBinding ? '#ffffff' : undefined}
                strokeWidth={endBinding ? 1.5 : undefined}
              />
            </svg>
          );
        })()}

        {/* Shape draft preview */}
        {rectDraft && (() => {
          const box = resolveShapeDrawBox(
            rectDraft.startX,
            rectDraft.startY,
            rectDraft.currentX,
            rectDraft.currentY,
            Boolean(rectDraft.shiftKey)
          );
          if (box.width < 1 && box.height < 1) return null;

          const draftColor = resolveShapeColor(shapeColorDefault, isDark);
          const strokeWidth = shapeDefaults.rectStrokeWidth ?? 2;
          const shapeKind = shapeDefaults.shapeKind ?? 'rectangle';
          const radius = shapeDefaults.rectRadius ?? DEFAULT_RECT_RADIUS;
          const fill = resolveShapeFill(
            { fillColor: shapeDefaults.fillColor, fillOpacity: shapeDefaults.fillOpacity },
            draftColor,
            isDark
          );
          const path = buildShapeSvgPath(shapeKind, 0, 0, box.width, box.height, radius);
          const dashArray = getShapeDashArray(shapeDefaults.lineStyle, strokeWidth);

          return (
            <svg
              className="pointer-events-none absolute overflow-visible"
              style={{
                left: `${box.x}px`,
                top: `${box.y}px`,
                width: `${box.width}px`,
                height: `${box.height}px`,
                zIndex: 9999,
              }}
              viewBox={`0 0 ${Math.max(1, box.width)} ${Math.max(1, box.height)}`}
            >
              <path
                d={path}
                fill={fill}
                stroke={strokeWidth > 0 ? draftColor : 'none'}
                strokeWidth={strokeWidth}
                strokeDasharray={dashArray}
                strokeLinecap={shapeDefaults.lineStyle === 'dotted' ? 'round' : 'butt'}
                strokeLinejoin="round"
              />
            </svg>
          );
        })()}

        {/* Marquee Selection Box (Figma Style) */}
        {marqueeBox && (() => {
          const x = Math.min(marqueeBox.startX, marqueeBox.currentX);
          const y = Math.min(marqueeBox.startY, marqueeBox.currentY);
          const width = Math.abs(marqueeBox.currentX - marqueeBox.startX);
          const height = Math.abs(marqueeBox.currentY - marqueeBox.startY);
          if (width < 2 && height < 2) return null;
          return (
            <div
              className="absolute pointer-events-none rounded-sm border border-[var(--ui-accent)] bg-[var(--ui-fill)]"
              style={{
                left: `${x}px`,
                top: `${y}px`,
                width: `${width}px`,
                height: `${height}px`,
                zIndex: 9998,
              }}
            />
          );
        })()}
      </WorldLayer>

      {/* AI capture overlay: dims everything outside the dragged region.
          data-ai-capture-hide removes these from the capture raster. */}
      {aiCaptureDraft && (() => {
        const x = Math.min(aiCaptureDraft.startX, aiCaptureDraft.currentX) * viewport.zoom + viewport.x;
        const y = Math.min(aiCaptureDraft.startY, aiCaptureDraft.currentY) * viewport.zoom + viewport.y;
        const width = Math.abs(aiCaptureDraft.currentX - aiCaptureDraft.startX) * viewport.zoom;
        const height = Math.abs(aiCaptureDraft.currentY - aiCaptureDraft.startY) * viewport.zoom;
        const draftColor = isDark ? 'rgba(236, 236, 236, 0.9)' : 'rgba(31, 41, 55, 0.9)';
        return (
          <div
            data-ai-capture-hide
            className="pointer-events-none absolute inset-0 z-[9990]"
          >
            <div
              className="absolute rounded-md"
              style={{
                left: `${x}px`,
                top: `${y}px`,
                width: `${width}px`,
                height: `${height}px`,
                boxShadow: '0 0 0 100000px rgba(17, 24, 39, 0.35)',
                border: `1.5px dashed ${draftColor}`,
                background: isDark
                  ? 'rgba(236, 236, 236, 0.05)'
                  : 'rgba(31, 41, 55, 0.05)',
              }}
            >
              {width > 64 && height > 34 && (
                <span className="absolute left-2 top-2 rounded-full bg-gray-900/85 px-2 py-0.5 text-[10px] font-medium text-white whitespace-nowrap">
                  {Math.round(width / viewport.zoom)} × {Math.round(height / viewport.zoom)}
                </span>
              )}
            </div>
          </div>
        );
      })()}

      {isCapturingRegion && (
        <div
          data-ai-capture-hide
          className="pointer-events-none absolute left-1/2 top-6 -translate-x-1/2 z-[9991] px-4 py-2 rounded-full bg-gray-900/90 dark:bg-[#1E1E1E]/95 text-white dark:text-gray-100 text-xs font-medium backdrop-blur-xl shadow-2xl border border-white/10 flex items-center gap-2.5 animate-fade-in"
        >
          <span className="w-2 h-2 rounded-full bg-white animate-ping shrink-0" />
          <span>Capturing region…</span>
        </div>
      )}

      {contextMenu && (
        <CanvasContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          element={contextMenuElement}
          canvasX={contextMenu.canvasX}
          canvasY={contextMenu.canvasY}
          onClose={() => setContextMenu(null)}
           onAskSelection={aiEnabled ? handleAskSelection : undefined}
          onCreateNote={(x, y) => {
            setContextMenu(null);
            onDoubleClickCanvas?.(x, y);
          }}
        />
      )}
    </div>
  );
};
