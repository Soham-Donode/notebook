import {
  type FC,
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  CopyPlus,
  Plus,
  Settings,
  Trash2,
} from '../Common/Icons';
import {
  ArrowElement,
  ConnectorBinding,
  RectElement,
  Viewport,
} from '../../types';
import { FLUSH_WORKSPACE_EDITS_EVENT, useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import { useThemeStore } from '../../store/useThemeStore';
import {
  A4_DOC_SIDE_PADDING,
  A4_DOC_TOP_PADDING,
  checkElementBoundaries,
  computeA4FitZoom,
  computeA4PageRects,
  getA4DocumentBounds,
  getElementPageIndex,
  getResolvedA4Config,
  getResolvedA4Pages,
} from '../../utils/a4Pages';
import { clamp, MAX_ZOOM, MIN_ZOOM, screenToCanvas } from '../../utils/canvasMath';
import {
  buildShapeSvgPath,
  getShapeDashArray,
  resolveShapeDrawBox,
  resolveShapeFill,
} from '../../utils/shapeGeometry';
import {
  expandSelectionWithGroups,
  getGroupMemberElements,
  getParentGroupId,
  getSelectedGroupId,
  measureElementBounds,
} from '../../utils/canvasGrouping';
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
import { isDarkColor, resolveShapeColor } from '../../utils/color';
import { isInkTool } from '../../utils/inkGeometry';
import { toggleDrawingTool } from '../Layout/DrawingToolbar';
import { addResourceCard, useResourceDrop } from '../../utils/resourceDrag';
import { RESOURCE_CARD_HEIGHT, RESOURCE_CARD_WIDTH } from '../../utils/resourceCard';
import { InkInteraction, type InkNavigation } from './InkInteraction';
import { CanvasContextMenu } from './CanvasContextMenu';
import { A4PagePattern } from './A4PagePattern';
import { A4PageThumbnailRail } from './A4PageThumbnailRail';
import {
  usePaneContext,
  usePaneSection,
  usePaneTab,
  usePaneUiSelector,
  usePaneViewport,
} from '../Workspace/PaneContext';

interface A4WorkspaceProps {
  children?: ReactNode;
  onDoubleClickCanvas?: (canvasX: number, canvasY: number) => void;
  onPageSettingsClick?: () => void;
}

const MIN_RECT_DRAG = 12;
const MIN_RECT_SIZE = 24;
const DEFAULT_RECT_RADIUS = 12;

export const A4Workspace: FC<A4WorkspaceProps> = ({
  children,
  onDoubleClickCanvas,
  onPageSettingsClick,
}) => {
  const {
    paneId,
    tabId,
    notebookId,
    sectionId,
    isActivePane,
    containerRef: paneContainerRef,
  } = usePaneContext();
  const paneTarget = useMemo(
    () => ({ paneId, tabId, notebookId, sectionId }),
    [paneId, tabId, notebookId, sectionId]
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const setContainerRef = useCallback(
    (node: HTMLDivElement | null) => {
      containerRef.current = node;
      paneContainerRef.current = node;
    },
    [paneContainerRef]
  );

  const activeSection = usePaneSection();
  const paneTab = usePaneTab();
  const viewport = usePaneViewport();

  const addElement = useNotesStore((state) => state.addElement);
  const setPaneTabViewport = useNotesStore((state) => state.setPaneTabViewport);
  const setPaneTabScrollState = useNotesStore((state) => state.setPaneTabScrollState);
  const setPaneTabFitMode = useNotesStore((state) => state.setPaneTabFitMode);
  const insertA4Page = useNotesStore((state) => state.insertA4Page);
  const duplicateA4Page = useNotesStore((state) => state.duplicateA4Page);
  const deleteA4Page = useNotesStore((state) => state.deleteA4Page);
  const reorderA4Page = useNotesStore((state) => state.reorderA4Page);
  const undo = useNotesStore((state) => state.undo);
  const redo = useNotesStore((state) => state.redo);
  const deleteElements = useNotesStore((state) => state.deleteElements);

  const selectedId = usePaneUiSelector((ui) => ui.selectedId);
  const selectedIds = usePaneUiSelector((ui) => ui.selectedIds);
  const editingId = usePaneUiSelector((ui) => ui.editingId);
  const activeTool = useUiStore((state) => state.activeTool);
  const shapeDefaults = useUiStore((state) => state.shapeDefaults);
  const setSelectedId = useUiStore((state) => state.setSelectedId);
  const setSelectedIds = useUiStore((state) => state.setSelectedIds);
  const clearSelection = useUiStore((state) => state.clearSelection);
  const setActiveGroupId = useUiStore((state) => state.setActiveGroupId);
  const setEditingId = useUiStore((state) => state.setEditingId);
  const setActiveTool = useUiStore((state) => state.setActiveTool);

  const theme = useThemeStore((state) => state.theme);
  const appIsDark = theme === 'dark';

  const rawConfig = activeSection?.a4Config;
  const rawPages = activeSection?.a4Pages;
  const baseA4Config = useMemo(() => getResolvedA4Config({ a4Config: rawConfig }), [rawConfig]);
  const a4Config = useMemo(
    () => ({
      ...baseA4Config,
      fitMode: paneTab?.fitMode ?? baseA4Config.fitMode,
    }),
    [baseA4Config, paneTab?.fitMode]
  );
  const a4Pages = useMemo(() => getResolvedA4Pages({ a4Pages: rawPages }), [rawPages]);
  const pageRects = useMemo(
    () => computeA4PageRects(a4Pages, baseA4Config),
    [a4Pages, baseA4Config]
  );
  const docBounds = useMemo(() => getA4DocumentBounds(pageRects), [pageRects]);

  const [containerSize, setContainerSize] = useState({ width: 960, height: 760 });
  const zoom = viewport.zoom;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;

  const worldWidth = Math.max(
    containerSize.width,
    docBounds.maxPageWidth * zoom + A4_DOC_SIDE_PADDING * 2
  );
  const worldHeight = Math.max(
    containerSize.height,
    docBounds.height * zoom + A4_DOC_TOP_PADDING * 2 + 76
  );
  const worldX = worldWidth / 2;
  const worldY = A4_DOC_TOP_PADDING;

  const [activePageIndex, setActivePageIndex] = useState(0);
  const activePageIndexRef = useRef(0);
  activePageIndexRef.current = activePageIndex;

  const [isSpacePressed, setIsSpacePressed] = useState(false);
  const [isPanning, setIsPanning] = useState(false);
  const panStartRef = useRef<{
    clientX: number;
    clientY: number;
    scrollLeft: number;
    scrollTop: number;
  } | null>(null);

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
  const arrowPointerDownTimeRef = useRef(0);
  const justCommittedArrowRef = useRef(false);

  const [rectDraft, setRectDraft] = useState<{
    startX: number;
    startY: number;
    currentX: number;
    currentY: number;
  } | null>(null);
  const rectDraftRef = useRef(rectDraft);
  rectDraftRef.current = rectDraft;
  const justCommittedRectRef = useRef(false);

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

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    element: import('../../types').CanvasElement | null;
    canvasX: number;
    canvasY: number;
  } | null>(null);

  // Sync container size via ResizeObserver
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      setContainerSize({ width: el.clientWidth || 960, height: el.clientHeight || 760 });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const getCurrentViewport = useCallback((): Viewport => {
    const el = containerRef.current;
    const sLeft = el?.scrollLeft ?? 0;
    const sTop = el?.scrollTop ?? 0;
    return {
      x: worldX - sLeft,
      y: worldY - sTop,
      zoom: zoomRef.current,
    };
  }, [worldX, worldY]);

  const syncViewportToStore = useCallback(
    (nextZoom?: number) => {
      const el = containerRef.current;
      const z = nextZoom ?? zoomRef.current;
      const wW = Math.max(
        el?.clientWidth ?? containerSize.width,
        docBounds.maxPageWidth * z + A4_DOC_SIDE_PADDING * 2
      );
      const nextVp: Viewport = {
        x: wW / 2 - (el?.scrollLeft ?? 0),
        y: worldY - (el?.scrollTop ?? 0),
        zoom: z,
      };
      setPaneTabViewport(paneId, tabId, nextVp);
    },
    [containerSize.width, docBounds.maxPageWidth, worldY, paneId, tabId, setPaneTabViewport]
  );

  const pendingInkScroll = useRef<{ left: number; top: number; zoom: number } | null>(null);
  const navigateInk = useCallback(({ from, to, scale }: InkNavigation) => {
    const el = containerRef.current;
    if (!el) return;
    const pending = pendingInkScroll.current;
    const oldZoom = pending?.zoom ?? zoomRef.current;
    const nextZoom = clamp(oldZoom * scale, MIN_ZOOM, MAX_ZOOM);
    const left = pending?.left ?? el.scrollLeft;
    const top = pending?.top ?? el.scrollTop;
    if (!pending && nextZoom === oldZoom) {
      el.scrollBy(from.x - to.x, from.y - to.y);
      return;
    }
    const box = el.getBoundingClientRect();
    const widthAt = (z: number) => Math.max(el.clientWidth, docBounds.maxPageWidth * z + A4_DOC_SIDE_PADDING * 2);
    const anchorX = (left + from.x - box.left - widthAt(oldZoom) / 2) / oldZoom;
    const anchorY = (top + from.y - box.top - worldY) / oldZoom;
    const nextLeft = widthAt(nextZoom) / 2 + anchorX * nextZoom - (to.x - box.left);
    const nextTop = worldY + anchorY * nextZoom - (to.y - box.top);
    pendingInkScroll.current = { left: nextLeft, top: nextTop, zoom: nextZoom };
    if (nextZoom !== oldZoom) {
      if (a4Config.fitMode !== 'manual') setPaneTabFitMode(paneId, tabId, 'manual');
      zoomRef.current = nextZoom;
      syncViewportToStore(nextZoom);
    }
  }, [a4Config.fitMode, docBounds.maxPageWidth, paneId, tabId, setPaneTabFitMode, syncViewportToStore, worldY]);

  useLayoutEffect(() => {
    const pending = pendingInkScroll.current;
    const el = containerRef.current;
    if (!pending || pending.zoom !== zoom || !el) return;
    pendingInkScroll.current = null;
    el.scrollTo(pending.left, pending.top);
    syncViewportToStore(zoom);
  }, [syncViewportToStore, zoom]);

  // Apply fit-width / fit-page zoom on mount, container resize, or explicit fit triggers
  const applyFitMode = useCallback(
    (mode: 'fit-width' | 'fit-page') => {
      const el = containerRef.current;
      if (!el) return;
      const currentRect = pageRects[activePageIndexRef.current] ?? pageRects[0];
      if (!currentRect) return;
      const targetZoom = computeA4FitZoom(
        el.clientWidth,
        el.clientHeight,
        currentRect.width,
        currentRect.height,
        mode
      );
      syncViewportToStore(targetZoom);
    },
    [pageRects, syncViewportToStore]
  );

  // Restore scrollTop and fitMode when switching into an A4 tab/section
  const initializedTabRef = useRef<string | null>(null);
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !activeSection) return;
    const initKey = `${tabId}:${activeSection.id}`;
    const isNewTabOrSection = initializedTabRef.current !== initKey;
    initializedTabRef.current = initKey;

    if (isNewTabOrSection) {
      if (a4Config.fitMode && a4Config.fitMode !== 'manual') {
        const refRect = pageRects[0];
        if (refRect) {
          const fitZ = computeA4FitZoom(
            el.clientWidth || containerSize.width,
            el.clientHeight || containerSize.height,
            refRect.width,
            refRect.height,
            a4Config.fitMode
          );
          zoomRef.current = fitZ;
          syncViewportToStore(fitZ);
        }
      }
      el.scrollTop = paneTab?.scrollTop ?? activeSection.scrollTop ?? 0;
      const maxSL = Math.max(0, el.scrollWidth - el.clientWidth);
      el.scrollLeft = maxSL > 0 ? maxSL / 2 : 0;
      syncViewportToStore();
    }
  }, [tabId, activeSection?.id]);

  // Refit smoothly when container resizes while fitMode is active
  useEffect(() => {
    if (a4Config.fitMode && a4Config.fitMode !== 'manual') {
      applyFitMode(a4Config.fitMode);
    } else {
      syncViewportToStore();
    }
  }, [containerSize.width, containerSize.height]);

  // Listen for FloatingToolbar fit-mode requests (scoped to active or target pane)
  useEffect(() => {
    const onFit = (e: Event) => {
      const detail = (
        e as CustomEvent<'fit-width' | 'fit-page' | { mode: 'fit-width' | 'fit-page'; paneId?: string }>
      ).detail;
      const mode = typeof detail === 'string' ? detail : detail?.mode;
      const targetPaneId = typeof detail === 'object' && detail !== null ? detail.paneId : undefined;
      if (targetPaneId ? targetPaneId !== paneId : !isActivePane) return;
      if (!activeSection || (mode !== 'fit-width' && mode !== 'fit-page')) return;
      setPaneTabFitMode(paneId, tabId, mode);
      applyFitMode(mode);
    };
    window.addEventListener('notebook-a4-fit', onFit);
    return () => window.removeEventListener('notebook-a4-fit', onFit);
  }, [activeSection, applyFitMode, isActivePane, paneId, tabId, setPaneTabFitMode]);

  // Scroll tracking: keep activePageIndex and persisted scrollTop updated without per-frame React churn
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !activeSection) return;
    let scrollTimer: ReturnType<typeof setTimeout> | undefined;
    let pageId: string | undefined;
    const commitScroll = () => {
      if (scrollTimer === undefined) return;
      clearTimeout(scrollTimer);
      scrollTimer = undefined;
      syncViewportToStore();
      setPaneTabScrollState(paneId, tabId, el.scrollTop, pageId);
    };

    const handleScroll = () => {
      const midCanvasY = (el.scrollTop + el.clientHeight / 2 - worldY) / zoomRef.current;
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let i = 0; i < pageRects.length; i++) {
        const center = pageRects[i].y + pageRects[i].height / 2;
        const d = Math.abs(midCanvasY - center);
        if (d < bestDist) {
          bestDist = d;
          bestIdx = i;
        }
      }
      if (bestIdx !== activePageIndexRef.current) {
        setActivePageIndex(bestIdx);
      }

      pageId = pageRects[bestIdx]?.page.id;
      // Keep card culling current during continuous scrolling.
      scrollTimer ??= setTimeout(commitScroll, 32);
    };

    el.addEventListener('scroll', handleScroll, { passive: true });
    window.addEventListener(FLUSH_WORKSPACE_EDITS_EVENT, commitScroll);
    return () => {
      el.removeEventListener('scroll', handleScroll);
      window.removeEventListener(FLUSH_WORKSPACE_EDITS_EVENT, commitScroll);
      commitScroll();
    };
  }, [activeSection?.id, pageRects, worldY, paneId, tabId, setPaneTabScrollState, syncViewportToStore]);

  // Pinch / Ctrl+Wheel zoom inside A4 workspace
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    let wheelZoomRaf = 0;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      e.preventDefault();
      if (!activeSection) return;

      const oldZoom = zoomRef.current;
      const nextZoom = clamp(oldZoom * Math.exp(-e.deltaY * 0.01), MIN_ZOOM, MAX_ZOOM);
      if (Math.abs(nextZoom - oldZoom) < 0.002) return;

      const rect = el.getBoundingClientRect();
      const pointerX = e.clientX - rect.left;
      const pointerY = e.clientY - rect.top;
      const contentY = (el.scrollTop + pointerY - worldY) / oldZoom;

      if (a4Config.fitMode !== 'manual') {
        setPaneTabFitMode(paneId, tabId, 'manual');
      }
      zoomRef.current = nextZoom;
      syncViewportToStore(nextZoom);

      if (wheelZoomRaf) window.cancelAnimationFrame(wheelZoomRaf);
      wheelZoomRaf = window.requestAnimationFrame(() => {
        wheelZoomRaf = 0;
        const nextWorldW = Math.max(
          el.clientWidth,
          docBounds.maxPageWidth * nextZoom + A4_DOC_SIDE_PADDING * 2
        );
        const contentX = (el.scrollLeft + pointerX - worldX) / oldZoom;
        el.scrollTop = Math.max(0, worldY + contentY * nextZoom - pointerY);
        el.scrollLeft = Math.max(0, nextWorldW / 2 + contentX * nextZoom - pointerX);
        syncViewportToStore(nextZoom);
      });
    };

    el.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      el.removeEventListener('wheel', onWheel);
      if (wheelZoomRaf) window.cancelAnimationFrame(wheelZoomRaf);
    };
  }, [
    activeSection,
    a4Config.fitMode,
    docBounds.maxPageWidth,
    paneId,
    tabId,
    setPaneTabFitMode,
    syncViewportToStore,
    worldX,
    worldY,
  ]);

  const scrollToPage = useCallback(
    (index: number) => {
      const el = containerRef.current;
      const target = pageRects[index];
      if (!el || !target) return;
      setActivePageIndex(index);
      const targetScrollTop = Math.max(0, worldY + target.y * zoomRef.current - 20);
      el.scrollTo({ top: targetScrollTop, behavior: 'smooth' });
    },
    [pageRects, worldY]
  );

  // Clear draft previews when switching tools
  useEffect(() => {
    if (activeTool !== 'arrow') {
      arrowDraftRef.current = null;
      setArrowDraft(null);
      useUiStore.getState().clearConnectorTargetPreview(paneId);
    }
    if (activeTool !== 'rect') {
      rectDraftRef.current = null;
      setRectDraft(null);
    }
  }, [activeTool, paneId]);

  useEffect(() => {
    if (!isActivePane) {
      setIsSpacePressed(false);
    }
  }, [isActivePane]);

  // Listen for toolbar flip-arrow event
  useEffect(() => {
    if (!isActivePane) return;
    const onFlip = () => {
      if (!arrowDraftRef.current) return;
      const flipped = !arrowDraftRef.current.isFlipped;
      arrowDraftRef.current = { ...arrowDraftRef.current, isFlipped: flipped };
      setArrowDraft((prev) => (prev ? { ...prev, isFlipped: flipped } : null));
    };
    window.addEventListener('notebook-flip-arrow-draft', onFlip);
    return () => window.removeEventListener('notebook-flip-arrow-draft', onFlip);
  }, [isActivePane]);

  // Keyboard shortcuts (routed exclusively to the active pane)
  useEffect(() => {
    if (!isActivePane) {
      setIsSpacePressed(false);
      return;
    }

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
            const nextFlipped = !arrowDraftRef.current.isFlipped;
            arrowDraftRef.current = { ...arrowDraftRef.current, isFlipped: nextFlipped };
            setArrowDraft((prev) => (prev ? { ...prev, isFlipped: nextFlipped } : null));
          } else {
            setActiveTool('arrow');
          }
        } else if (k === 'r' || e.code === 'KeyR') {
          e.preventDefault();
          setActiveTool(activeTool === 'rect' ? 'select' : 'rect');
        } else if (k === 't' || e.code === 'KeyT') {
          e.preventDefault();
          setActiveTool('select');
          const el = containerRef.current;
          const midY = el ? (el.scrollTop + el.clientHeight / 2 - worldY) / zoomRef.current : 120;
          const idx = getElementPageIndex({ minX: -10, minY: midY, maxX: 10, maxY: midY }, pageRects);
          const pr = pageRects[idx] ?? pageRects[0];
          const x = pr ? pr.contentX : -160;
          const y = pr ? Math.max(pr.contentY, Math.min(pr.contentY + pr.contentHeight - 80, midY - 24)) : 120;
          onDoubleClickCanvas?.(x, y);
        }
      }

      if ((e.metaKey || e.ctrlKey) && !isInput) {
        if (e.key === 'z' || e.key === 'Z') {
          e.preventDefault();
          if (e.shiftKey) redo(paneTarget);
          else undo(paneTarget);
        } else if (e.key === '=' || e.key === '+') {
          e.preventDefault();
          if (activeSection) setPaneTabFitMode(paneId, tabId, 'manual');
          useNotesStore.getState().zoomIn(paneTarget);
        } else if (e.key === '-' || e.key === '_') {
          e.preventDefault();
          if (activeSection) setPaneTabFitMode(paneId, tabId, 'manual');
          useNotesStore.getState().zoomOut(paneTarget);
        } else if (e.key === '0') {
          e.preventDefault();
          if (activeSection) setPaneTabFitMode(paneId, tabId, 'fit-width');
          applyFitMode('fit-width');
        } else if ((e.key === 'g' || e.key === 'G') && !editingId) {
          e.preventDefault();
          if (e.shiftKey) ungroupSelection(undefined, paneTarget);
          else groupSelection(undefined, paneTarget);
        } else if ((e.key === 'a' || e.key === 'A') && !editingId) {
          e.preventDefault();
          if (activeSection) {
            setSelectedIds(activeSection.elements.map((el) => el.id), paneId);
          }
        } else if ((e.key === 'd' || e.key === 'D') && !editingId) {
          e.preventDefault();
          const sel = activeSection?.elements.filter(
            (el) => el.id === selectedId || selectedIds.includes(el.id)
          );
          if (sel && sel.length > 0) duplicateElements(sel, paneTarget);
        }
      } else if (e.key === 'Enter' && !e.metaKey && !e.ctrlKey && !e.altKey && !isInput && !editingId) {
        const ui = useUiStore.getState().getPaneUi(paneId);
        const groupId = activeSection
          ? getSelectedGroupId(activeSection.elements, ui.selectedIds, ui.selectedId)
          : null;
        if (groupId && activeSection) {
          e.preventDefault();
          setActiveGroupId(groupId, paneId);
          const members = getGroupMemberElements(activeSection.elements, groupId);
          if (members.length > 0) {
            const firstUnit = expandSelectionWithGroups(activeSection.elements, [members[0].id], groupId);
            if (firstUnit.length === 1) setSelectedId(firstUnit[0], paneId);
            else setSelectedIds(firstUnit, paneId);
          }
        }
      } else if (e.key === 'Escape') {
        e.preventDefault();
        const currentGroupId = useUiStore.getState().getPaneUi(paneId).activeGroupId;
        if (arrowDraftRef.current) {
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
        } else if (currentGroupId && activeSection) {
          const parent = getParentGroupId(activeSection.elements, currentGroupId);
          setActiveGroupId(parent, paneId);
          const members = getGroupMemberElements(activeSection.elements, currentGroupId);
          if (members.length > 0) setSelectedIds(members.map((m) => m.id), paneId);
        }
      } else if ((e.key === 'Backspace' || e.key === 'Delete') && (selectedId || selectedIds.length > 0) && !editingId && !isInput) {
        e.preventDefault();
        const idsToDelete = Array.from(new Set([...(selectedId ? [selectedId] : []), ...selectedIds]));
        if (idsToDelete.length > 0) {
          deleteElements(idsToDelete, paneTarget);
          clearSelection(paneId);
        }
      }
    };

    const handleKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setIsSpacePressed(false);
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
    paneTarget,
    activeTool,
    activeSection,
    editingId,
    selectedId,
    selectedIds,
    pageRects,
    worldY,
    applyFitMode,
    clearSelection,
    deleteElements,
    onDoubleClickCanvas,
    redo,
    undo,
    setActiveGroupId,
    setActiveTool,
    setEditingId,
    setPaneTabFitMode,
    setSelectedId,
    setSelectedIds,
  ]);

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
      const defaults = useUiStore.getState().shapeDefaults;
      const routing = defaults.routing ?? 'straight';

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
        lineStyle: defaults.lineStyle ?? 'solid',
        color: defaults.color || '#000000',
        strokeWidth: defaults.strokeWidth ?? 1.8,
        arrowHeadPosition: defaults.arrowHeadPosition ?? 'end',
        ...(startBinding ? { startBinding } : {}),
        ...(endBinding ? { endBinding } : {}),
        zIndex: 500,
      };

      useUiStore.getState().clearConnectorTargetPreview(paneId);
      addElement(newArrow, paneTarget);
      setSelectedId(newArrow.id, paneId);
      justCommittedArrowRef.current = true;
      arrowDraftRef.current = null;
      setArrowDraft(null);
      setActiveTool('select');
    },
    [addElement, paneId, paneTarget, setSelectedId, setActiveTool]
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
        zIndex: 150,
      };

      addElement(newRect, paneTarget);
      setSelectedId(newRect.id, paneId);
      justCommittedRectRef.current = true;
      rectDraftRef.current = null;
      setRectDraft(null);
      setActiveTool('select');
    },
    [addElement, paneId, paneTarget, setSelectedId, setActiveTool]
  );

  const handlePointerDown = useCallback(
    (e: React.PointerEvent) => {
      const el = containerRef.current;
      if (!el) return;
      syncViewportToStore();
      const vp = getCurrentViewport();
      const rect = el.getBoundingClientRect();
      const coords = screenToCanvas(e.clientX, e.clientY, vp, rect);

      if (activeTool === 'rect' && e.button === 0) {
        e.preventDefault();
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

      if (activeTool === 'arrow' && e.button === 0) {
        e.preventDefault();
        const snapTarget = findConnectorSnapTarget(coords, activeSection?.elements ?? [], {
          zoom: vp.zoom,
          disableSnap: e.altKey,
        });
        const point = snapTarget ? snapTarget.point : coords;

        if (!arrowDraftRef.current) {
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
          scrollLeft: el.scrollLeft,
          scrollTop: el.scrollTop,
        };
        return;
      }

      if (activeTool === 'select' && e.button === 0) {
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

        if (!e.shiftKey) clearSelection(paneId);
      }
    },
    [
      activeTool,
      activeSection,
      paneId,
      clearSelection,
      commitArrow,
      getCurrentViewport,
      isSpacePressed,
      setEditingId,
      syncViewportToStore,
    ]
  );

  const handlePointerMove = useCallback(
    (e: React.PointerEvent) => {
      const el = containerRef.current;
      if (!el) return;
      const vp = getCurrentViewport();
      const rect = el.getBoundingClientRect();

      if (activeTool === 'rect' && rectDraftRef.current) {
        const coords = screenToCanvas(e.clientX, e.clientY, vp, rect);
        const updated = { ...rectDraftRef.current, currentX: coords.x, currentY: coords.y, shiftKey: e.shiftKey };
        rectDraftRef.current = updated;
        setRectDraft(updated);
        return;
      }

      if (activeTool === 'arrow') {
        const coords = screenToCanvas(e.clientX, e.clientY, vp, rect);
        const snapTarget = findConnectorSnapTarget(coords, activeSection?.elements ?? [], {
          zoom: vp.zoom,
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
            prev ? { ...prev, currentX: point.x, currentY: point.y, endBinding } : null
          );
          return;
        }
      }

      if (isMarqueeDraggingRef.current && marqueeBoxRef.current) {
        const coords = screenToCanvas(e.clientX, e.clientY, vp, rect);
        const updatedBox = { ...marqueeBoxRef.current, currentX: coords.x, currentY: coords.y };
        marqueeBoxRef.current = updatedBox;
        setMarqueeBox(updatedBox);

        const boxMinX = Math.min(updatedBox.startX, updatedBox.currentX);
        const boxMaxX = Math.max(updatedBox.startX, updatedBox.currentX);
        const boxMinY = Math.min(updatedBox.startY, updatedBox.currentY);
        const boxMaxY = Math.max(updatedBox.startY, updatedBox.currentY);

        if (activeSection) {
          const currentGroupId = useUiStore.getState().getPaneUi(paneId).activeGroupId;
          const hittingIds: string[] = [];
          for (const item of activeSection.elements) {
            const b = measureElementBounds(item);
            if (!(b.maxX < boxMinX || b.minX > boxMaxX || b.maxY < boxMinY || b.minY > boxMaxY)) {
              hittingIds.push(item.id);
            }
          }
          const expandedHitIds = expandSelectionWithGroups(
            activeSection.elements,
            hittingIds,
            currentGroupId
          );
          if (marqueeShiftRef.current) {
            const base = marqueeBaseIdsRef.current;
            const next = new Set(base);
            for (const id of expandedHitIds) {
              if (base.includes(id)) next.delete(id);
              else next.add(id);
            }
            setSelectedIds(Array.from(next), paneId);
          } else {
            setSelectedIds(expandedHitIds, paneId);
          }
        }
        return;
      }

      if (isPanning && panStartRef.current) {
        el.scrollLeft = panStartRef.current.scrollLeft - (e.clientX - panStartRef.current.clientX);
        el.scrollTop = panStartRef.current.scrollTop - (e.clientY - panStartRef.current.clientY);
      }
    },
    [activeSection, activeTool, getCurrentViewport, isPanning, paneId, setSelectedIds]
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
  };

  const handlePointerUp = useCallback(
    (e: React.PointerEvent) => {
      const el = containerRef.current;
      if (activeTool === 'rect' && rectDraftRef.current) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {}
        const draft = rectDraftRef.current;
        rectDraftRef.current = null;
        setRectDraft(null);
        if (el) {
          const vp = getCurrentViewport();
          const coords = screenToCanvas(e.clientX, e.clientY, vp, el.getBoundingClientRect());
          if (
            Math.abs(coords.x - draft.startX) * vp.zoom >= MIN_RECT_DRAG ||
            Math.abs(coords.y - draft.startY) * vp.zoom >= MIN_RECT_DRAG
          ) {
            commitRect(draft.startX, draft.startY, coords.x, coords.y, e.shiftKey);
          }
        }
        return;
      }

      if (activeTool === 'arrow' && arrowDraftRef.current && el) {
        const duration = Date.now() - arrowPointerDownTimeRef.current;
        const vp = getCurrentViewport();
        const coords = screenToCanvas(e.clientX, e.clientY, vp, el.getBoundingClientRect());
        const snapTarget = findConnectorSnapTarget(coords, activeSection?.elements ?? [], {
          zoom: vp.zoom,
          disableSnap: e.altKey,
        });
        const point = snapTarget ? snapTarget.point : coords;
        const draft = arrowDraftRef.current;
        if (duration > 160 && Math.hypot(point.x - draft.startX, point.y - draft.startY) > 15) {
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

      if (isMarqueeDraggingRef.current) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {}
        if (marqueeBoxRef.current) {
          const dist = Math.hypot(
            marqueeBoxRef.current.currentX - marqueeBoxRef.current.startX,
            marqueeBoxRef.current.currentY - marqueeBoxRef.current.startY
          );
          if (dist > 5) justFinishedMarqueeRef.current = true;
        }
        isMarqueeDraggingRef.current = false;
        marqueeBoxRef.current = null;
        setMarqueeBox(null);
      }

      if (isPanning) {
        try {
          e.currentTarget.releasePointerCapture(e.pointerId);
        } catch {}
        setIsPanning(false);
        panStartRef.current = null;
      }
    },
    [activeSection, activeTool, commitArrow, commitRect, getCurrentViewport, isPanning]
  );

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
    if (activeTool === 'arrow' || activeTool === 'rect') return;
    if (e.target !== containerRef.current && !(e.target as HTMLElement)?.closest('[data-a4-sheet]')) {
      return;
    }
    clearSelection(paneId);
    setEditingId(null, paneId);
  };

  const getNotePosition = (
    point: { clientX: number; clientY: number },
    container: HTMLDivElement,
    width: number,
    height: number,
  ) => {
    const coords = screenToCanvas(
      point.clientX,
      point.clientY,
      getCurrentViewport(),
      container.getBoundingClientRect()
    );
    const pageIdx = getElementPageIndex(
      { minX: coords.x, minY: coords.y, maxX: coords.x, maxY: coords.y },
      pageRects
    );
    const pr = pageRects[pageIdx];
    if (!pr) return coords;
    return {
      x: Math.max(pr.contentX, Math.min(pr.contentX + pr.contentWidth - width, coords.x)),
      y: Math.max(pr.contentY, Math.min(pr.contentY + pr.contentHeight - height, coords.y)),
    };
  };

  const handleDoubleClick = (e: React.MouseEvent) => {
    if (activeTool !== 'select' || !containerRef.current) return;
    const target = e.target as HTMLElement | null;
    if (target?.closest('[data-element-id]')) return;
    const { x, y } = getNotePosition(e, containerRef.current, 320, 60);
    onDoubleClickCanvas?.(x, y);
  };

  useResourceDrop(containerRef, (drop, canvas) => {
    const point = getNotePosition(drop, canvas, RESOURCE_CARD_WIDTH, RESOURCE_CARD_HEIGHT);
    canvas.focus({ preventScroll: true });
    addResourceCard(drop.resource, point, paneTarget);
  });

  const handleContextMenu = useCallback(
    (e: React.MouseEvent) => {
      e.preventDefault();
      const container = containerRef.current;
      if (!container) return;
      const vp = getCurrentViewport();
      const coords = screenToCanvas(e.clientX, e.clientY, vp, container.getBoundingClientRect());
      const targetEl = (e.target as HTMLElement | null)?.closest<HTMLElement>('[data-element-id]');
      const elementId = targetEl?.getAttribute('data-element-id');
      const element = elementId
        ? activeSection?.elements.find((item) => item.id === elementId) ?? null
        : null;
      const ui = useUiStore.getState().getPaneUi(paneId);
      if (element && !ui.selectedIds.includes(element.id) && ui.selectedId !== element.id) selectElementAtScope(element, paneTarget);
      setContextMenu({ x: e.clientX, y: e.clientY, element, canvasX: coords.x, canvasY: coords.y });
    },
    [activeSection, getCurrentViewport, paneTarget]
  );

  // Detect any elements extending outside printable margins or paper bounds
  const boundaryWarnings = useMemo(() => {
    if (!activeSection) return [];
    const warnings: Array<{
      id: string;
      outsideMargins: boolean;
      outsidePage: boolean;
      bounds: ReturnType<typeof measureElementBounds>;
    }> = [];
    for (const el of activeSection.elements) {
      const b = measureElementBounds(el);
      const idx = getElementPageIndex(b, pageRects);
      const pr = pageRects[idx];
      if (!pr) continue;
      const check = checkElementBoundaries(b, pr);
      if (check.outsidePage) {
        warnings.push({ id: el.id, ...check, bounds: b });
      }
    }
    return warnings;
  }, [activeSection, pageRects]);

  const cursorClass = isPanning
    ? 'cursor-grabbing'
    : isSpacePressed || activeTool === 'hand'
    ? 'cursor-grab'
    : activeTool === 'arrow' || activeTool === 'rect'
    ? 'cursor-crosshair'
    : 'cursor-default';

  const activeDraftColor = useMemo(() => {
    if (!arrowDraft) return '#000000';
    const idx = getElementPageIndex(
      { minX: arrowDraft.startX, minY: arrowDraft.startY, maxX: arrowDraft.startX, maxY: arrowDraft.startY },
      pageRects
    );
    const pageBg = pageRects[idx]?.backgroundColor;
    return resolveShapeColor(shapeDefaults.color, isDarkColor(pageBg));
  }, [arrowDraft, pageRects, shapeDefaults.color]);

  return (
    <div className="relative w-full h-full overflow-hidden">
      <div
        ref={setContainerRef}
        data-canvas-container="true"
        data-resource-drop="canvas"
        data-ink-tool={isInkTool(activeTool) || undefined}
        tabIndex={-1}
        onClick={handleCanvasClick}
        onDoubleClick={handleDoubleClick}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={cancelCanvasGesture}
        onContextMenu={handleContextMenu}
        className={`relative w-full h-full overflow-auto select-none outline-none ${cursorClass} bg-[#eaeae9] dark:bg-[#14161a]`}
      >
        {/* Scroll spacer maintaining exact document dimensions at current zoom */}
        <div
          className="relative"
          style={{
            width: worldWidth,
            height: worldHeight,
          }}
        >
          {/* World coordinate space (origin centered horizontally at worldX, starting worldY from top) */}
          <div
            data-world-layer="true"
            className="canvas-world-layer"
            style={{
              position: 'absolute',
              left: 0,
              top: 0,
              transformOrigin: '0 0',
              transform: `translate(${worldX}px, ${worldY}px) scale(${zoom})`,
            }}
          >
          {/* A4 Paper Sheets Layer */}
          {pageRects.map((rect, idx) => {
            const pageIsDark = isDarkColor(rect.backgroundColor);
            const isActivePage = idx === activePageIndex;
            const footerInk = pageIsDark
              ? 'rgba(255, 255, 255, 0.5)'
              : 'rgba(17, 24, 39, 0.45)';

            return (
              <div
                key={rect.page.id}
                data-a4-sheet={idx}
                className="group/page absolute transition-shadow"
                style={{
                  left: rect.x,
                  top: rect.y,
                  width: rect.width,
                  height: rect.height,
                  backgroundColor: rect.backgroundColor,
                  boxShadow: appIsDark
                    ? '0 2px 6px rgba(0,0,0,0.45), 0 12px 32px rgba(0,0,0,0.55)'
                    : '0 1px 3px rgba(0,0,0,0.08), 0 10px 28px rgba(0,0,0,0.07)',
                  border: appIsDark
                    ? '1px solid rgba(255,255,255,0.08)'
                    : '1px solid rgba(0,0,0,0.09)',
                  borderRadius: 2,
                }}
              >
                <A4PagePattern rect={rect} isDarkPaper={pageIsDark} />
                {/* Hover/Active Page Header Chrome above sheet top edge */}
                <div
                  className={`absolute left-0 right-0 flex items-center justify-between transition-opacity ${
                    isActivePage ? 'opacity-80 group-hover/page:opacity-100' : 'opacity-0 group-hover/page:opacity-100'
                  }`}
                  style={{
                    top: -24 / Math.max(0.4, zoom),
                    transform: `scale(${1 / Math.max(0.4, zoom)})`,
                    transformOrigin: 'bottom left',
                    width: rect.width * Math.max(0.4, zoom),
                    pointerEvents: 'auto',
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                >
                  <span className="text-[11px] font-medium text-neutral-500 dark:text-neutral-400">
                    Page {idx + 1}
                    {rect.page.orientation && rect.page.orientation !== a4Config.orientation
                      ? ` · ${rect.page.orientation === 'landscape' ? 'Landscape' : 'Portrait'}`
                      : ''}
                  </span>
                  <div className="flex items-center gap-0.5 rounded-lg bg-white/90 dark:bg-[#24272f]/90 px-1 py-0.5 border border-black/10 dark:border-white/10 shadow-xs">
                    {onPageSettingsClick && (
                      <button
                        type="button"
                        title="Page settings"
                        onClick={() => {
                          if (activeSection) {
                            setPaneTabScrollState(paneId, tabId, containerRef.current?.scrollTop ?? 0, rect.page.id);
                          }
                          setActivePageIndex(idx);
                          onPageSettingsClick();
                        }}
                        className="p-1 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] cursor-pointer"
                      >
                        <Settings size={11} />
                      </button>
                    )}
                      <button
                        type="button"
                        title="Insert blank page below"
                        onClick={() => activeSection && insertA4Page(activeSection.id, idx, undefined, paneTarget)}
                        className="p-1 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] cursor-pointer"
                      >
                        <Plus size={11} />
                      </button>
                      <button
                        type="button"
                        title="Duplicate page"
                        onClick={() => activeSection && duplicateA4Page(activeSection.id, idx, paneTarget)}
                        className="p-1 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] cursor-pointer"
                      >
                        <CopyPlus size={11} />
                      </button>
                      {idx > 0 && (
                        <button
                          type="button"
                          title="Move page up"
                          onClick={() => activeSection && reorderA4Page(activeSection.id, idx, idx - 1, paneTarget)}
                          className="p-1 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] cursor-pointer"
                        >
                          <ArrowUp size={11} />
                        </button>
                      )}
                      {idx < pageRects.length - 1 && (
                        <button
                          type="button"
                          title="Move page down"
                          onClick={() => activeSection && reorderA4Page(activeSection.id, idx, idx + 1, paneTarget)}
                          className="p-1 rounded text-neutral-500 hover:text-neutral-900 dark:hover:text-white hover:bg-black/[0.06] dark:hover:bg-white/[0.1] cursor-pointer"
                        >
                          <ArrowDown size={11} />
                        </button>
                      )}
                      {pageRects.length > 1 && (
                        <button
                          type="button"
                          title="Delete page"
                          onClick={() => activeSection && deleteA4Page(activeSection.id, idx, paneTarget)}
                          className="p-1 rounded text-neutral-500 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-500/10 cursor-pointer"
                        >
                          <Trash2 size={11} />
                        </button>
                      )}
                  </div>
                </div>

                {/* Optional Page Number Footer */}
                {a4Config.showPageNumbers && (
                  <div
                    className="pointer-events-none absolute text-[11px] font-medium tracking-wide"
                    style={{
                      right: Math.max(24, rect.marginPx.right),
                      bottom: Math.max(14, Math.round(rect.marginPx.bottom * 0.42)),
                      color: footerInk,
                    }}
                  >
                    {idx + 1} / {pageRects.length}
                  </div>
                )}
              </div>
            );
          })}

          {/* Subtle Out-of-Printable-Margin / Overflow Indicators */}
          {boundaryWarnings.map(({ id, outsidePage, bounds }) => {
            const isSel = selectedId === id || selectedIds.includes(id);
            return (
              <div
                key={`warn-${id}`}
                className="pointer-events-none absolute"
                style={{
                  left: bounds.minX,
                  top: bounds.minY,
                  width: Math.max(4, bounds.maxX - bounds.minX),
                  height: Math.max(4, bounds.maxY - bounds.minY),
                  border: `1px dashed ${
                    outsidePage ? 'rgba(220, 38, 38, 0.55)' : 'rgba(217, 119, 6, 0.55)'
                  }`,
                  borderRadius: 4,
                  zIndex: 9980,
                }}
              >
                {isSel && (
                  <span
                    className="absolute -top-5 left-0 px-1.5 py-0.5 rounded text-[10px] font-medium text-white whitespace-nowrap shadow-xs"
                    style={{
                      backgroundColor: outsidePage ? '#dc2626' : '#d97706',
                      transform: `scale(${1 / Math.max(0.4, zoom)})`,
                      transformOrigin: 'bottom left',
                    }}
                  >
                    {outsidePage ? 'Outside page bounds' : 'Outside printable margin'}
                  </span>
                )}
              </div>
            );
          })}

          {/* Reused Canvas Element Layer */}
          <div
            className={
              activeTool === 'arrow' || activeTool === 'rect' ? 'pointer-events-none' : undefined
            }
          >
            {children}
          </div>
          <InkInteraction navigate={navigateInk} spacePressed={isSpacePressed} pages={pageRects} />

          {/* Live Connector Draft Preview */}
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

            return (
              <svg
                className="overflow-visible pointer-events-none"
                style={{ position: 'absolute', top: 0, left: 0, zIndex: 9999 }}
              >
                <path
                  d={geo.svgStrokePath}
                  fill="none"
                  stroke={activeDraftColor}
                  strokeWidth={geo.strokeWidth}
                  strokeLinecap="round"
                  strokeDasharray={geo.dashArray}
                />
                {(geo.arrowHeadPosition === 'start' || geo.arrowHeadPosition === 'both') && (
                  <polygon
                    points={`${geo.startHead.tipX},${geo.startHead.tipY} ${geo.startHead.leftX},${geo.startHead.leftY} ${geo.startHead.rightX},${geo.startHead.rightY}`}
                    fill={activeDraftColor}
                  />
                )}
                {(geo.arrowHeadPosition === 'end' || geo.arrowHeadPosition === 'both') && (
                  <polygon
                    points={`${geo.endHead.tipX},${geo.endHead.tipY} ${geo.endHead.leftX},${geo.endHead.leftY} ${geo.endHead.rightX},${geo.endHead.rightY}`}
                    fill={activeDraftColor}
                  />
                )}
              </svg>
            );
          })()}

          {/* Shape Draft Preview */}
          {rectDraft && (() => {
            const box = resolveShapeDrawBox(
              rectDraft.startX,
              rectDraft.startY,
              rectDraft.currentX,
              rectDraft.currentY,
              Boolean((rectDraft as { shiftKey?: boolean }).shiftKey)
            );
            if (box.width < 1 && box.height < 1) return null;
            const draftColor = resolveShapeColor(shapeDefaults.color, false);
            const strokeWidth = shapeDefaults.rectStrokeWidth ?? 2;
            const shapeKind = shapeDefaults.shapeKind ?? 'rectangle';
            const radius = shapeDefaults.rectRadius ?? DEFAULT_RECT_RADIUS;
            const fill = resolveShapeFill(
              { fillColor: shapeDefaults.fillColor, fillOpacity: shapeDefaults.fillOpacity },
              draftColor,
              false
            );
            const path = buildShapeSvgPath(shapeKind, 0, 0, box.width, box.height, radius);
            const dashArray = getShapeDashArray(shapeDefaults.lineStyle, strokeWidth);

            return (
              <svg
                className="pointer-events-none absolute overflow-visible"
                style={{
                  left: box.x,
                  top: box.y,
                  width: box.width,
                  height: box.height,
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

          {/* Marquee Box */}
          {marqueeBox && (() => {
            const x = Math.min(marqueeBox.startX, marqueeBox.currentX);
            const y = Math.min(marqueeBox.startY, marqueeBox.currentY);
            const width = Math.abs(marqueeBox.currentX - marqueeBox.startX);
            const height = Math.abs(marqueeBox.currentY - marqueeBox.startY);
            return (
              <div
                className="pointer-events-none absolute bg-black/[0.06] dark:bg-white/[0.08] border border-black/40 dark:border-white/50 rounded-sm"
                style={{ left: x, top: y, width, height, zIndex: 9999 }}
              />
            );
          })()}
        </div>

        {/* Add Page button cleanly centered below final page */}
        <div
          className="absolute flex items-center justify-center"
          style={{
            left: worldX,
            top: worldY + docBounds.height * zoom + 22,
            transform: 'translateX(-50%)',
          }}
          onPointerDown={(e) => e.stopPropagation()}
        >
            <button
              type="button"
              onClick={() => {
                if (!activeSection) return;
                insertA4Page(activeSection.id, pageRects.length - 1, undefined, paneTarget);
              }}
            className="app-material h-9 px-4 rounded-xl flex items-center gap-1.5 text-xs font-medium text-neutral-700 dark:text-neutral-200 hover:text-black dark:hover:text-white shadow-sm cursor-pointer transition"
          >
            <Plus size={14} />
            <span>Add Page</span>
          </button>
          </div>
        </div>
      </div>

      {/* Collapsible Page Thumbnail Navigator */}
      <A4PageThumbnailRail
        pageRects={pageRects}
        elements={activeSection?.elements ?? []}
        activePageIndex={activePageIndex}
        onSelectPage={scrollToPage}
        onAddPage={(afterIdx) => {
          if (!activeSection) return;
          insertA4Page(activeSection.id, afterIdx, undefined, paneTarget);
        }}
        onDuplicatePage={(idx) => {
          if (!activeSection) return;
          duplicateA4Page(activeSection.id, idx, paneTarget);
        }}
        onDeletePage={(idx) => {
          if (!activeSection) return;
          deleteA4Page(activeSection.id, idx, paneTarget);
        }}
        onReorderPage={(fromIdx, toIdx) => {
          if (!activeSection) return;
          reorderA4Page(activeSection.id, fromIdx, toIdx, paneTarget);
        }}
      />

      {contextMenu && (
        <CanvasContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          element={contextMenu.element}
          canvasX={contextMenu.canvasX}
          canvasY={contextMenu.canvasY}
          onClose={() => setContextMenu(null)}
          onCreateNote={(cx, cy) => onDoubleClickCanvas?.(cx, cy)}
        />
      )}
    </div>
  );
};
