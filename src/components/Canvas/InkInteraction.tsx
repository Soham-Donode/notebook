import { useEffect, useRef } from 'react';
import type { CanvasElement, InkElement, InkPoint, InkStyle } from '../../types';
import { FLUSH_WORKSPACE_EDITS_EVENT, useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import { useInkStore } from '../../store/useInkStore';
import { useThemeStore } from '../../store/useThemeStore';
import { getElementPageIndex, type A4PageRect } from '../../utils/a4Pages';
import { isDarkColor } from '../../utils/color';
import {
  boundsIntersect, cachedInkPath, clipInkToPage, createInkStroke, inkClamp, inkColor, inkDistance,
  inkOutline, inkSvgPath, isInkTool, limitInkSamples, MAX_INK_POINTS, pointBounds, rotateInkStroke, unionInkBounds,
  type InkBounds, type Point,
} from '../../utils/inkGeometry';
import { createInkIndex, eraseInk, inkInLasso, recognizeInkShape, simplifyLasso } from '../../utils/inkEditing';
import { getPaneSectionImperative, usePaneContext, usePaneSection, usePaneUiSelector, usePaneViewport } from '../Workspace/PaneContext';

export interface InkNavigation { from: Point; to: Point; scale: number }
interface InkInteractionProps {
  navigate: (motion: InkNavigation) => void;
  pages?: A4PageRect[];
  spacePressed: boolean;
}

type Transform = 'move' | 'scale' | 'rotate';
type Session =
  | { mode: 'draw'; pointerId: number; type: string; points: InkPoint[]; style: InkStyle; recognize: boolean; gap?: boolean }
  | { mode: 'lasso'; pointerId: number; type: string; points: InkPoint[] }
  | { mode: 'erase'; pointerId: number; type: string; points: InkPoint[]; radius: number; whole: boolean }
  | { mode: Transform; pointerId: number; type: string; strokes: InkElement[]; box: InkBounds; start: Point; current: Point };

const SVG = 'http://www.w3.org/2000/svg';

function replaces(a: readonly InkElement[], b: readonly InkElement[]): boolean {
  return a.length !== b.length || a.some((stroke, index) => stroke !== b[index]);
}

function transformInfo(mode: Transform, box: InkBounds, start: Point, end: Point) {
  const center = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const dx = end.x - start.x, dy = end.y - start.y;
  const sx = (start.x - box.x) / Math.max(1, box.width);
  const sy = (start.y - box.y) / Math.max(1, box.height);
  const axis = { x: box.width * sx, y: box.height * sy };
  const length2 = axis.x * axis.x + axis.y * axis.y;
  const scale = length2 ? inkClamp(1 + (dx * axis.x + dy * axis.y) / length2, 0.12, 16) : 1;
  const angle = Math.atan2(end.y - center.y, end.x - center.x) - Math.atan2(start.y - center.y, start.x - center.x);
  const transform = mode === 'move' ? `translate(${dx} ${dy})`
    : mode === 'scale' ? `translate(${box.x} ${box.y}) scale(${scale}) translate(${-box.x} ${-box.y})`
    : `rotate(${angle * 180 / Math.PI} ${center.x} ${center.y})`;
  return { center, dx, dy, scale, angle, transform };
}

function touchCenter(points: readonly Point[]): { center: Point; distance: number } {
  const [a, b] = points;
  return b ? { center: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, distance: inkDistance(a, b) }
    : { center: a, distance: 0 };
}

export function InkInteraction({ navigate, pages, spacePressed }: InkInteractionProps) {
  const { paneId, tabId, notebookId, sectionId, containerRef } = usePaneContext();
  const section = usePaneSection();
  const viewport = usePaneViewport();
  const tool = useUiStore((state) => state.activeTool);
  const selectedIds = usePaneUiSelector((state) => state.selectedIds);
  const selectedId = usePaneUiSelector((state) => state.selectedId);

  const surfaceRef = useRef<SVGSVGElement>(null);
  const strokeDraftRef = useRef<SVGPathElement>(null);
  const lassoDraftRef = useRef<SVGPathElement>(null);
  const eraserCursorRef = useRef<SVGCircleElement>(null);
  const editPreviewRef = useRef<SVGGElement>(null);
  const selectionRef = useRef<SVGGElement>(null);
  const adapter = useRef({ navigate, pages, spacePressed, zoom: viewport.zoom });
  adapter.current = { navigate, pages, spacePressed, zoom: viewport.zoom };
  const drawing = isInkTool(tool);

  const selected = tool === 'ink-lasso' ? new Set(selectedIds.length ? selectedIds : selectedId ? [selectedId] : []) : undefined;
  const selectedStrokes = selected?.size ? section?.elements.filter(
    (item): item is InkElement => item.type === 'ink' && selected.has(item.id)
  ) : undefined;
  const selectionBounds = selectedStrokes?.length ? unionInkBounds(selectedStrokes) : undefined;
  const radius = 6 / Math.max(0.25, viewport.zoom);
  const selectionPadding = 4 / Math.max(0.25, viewport.zoom);
  const clipId = `ink-pages-${paneId}`;

  // Keep native listeners stable across viewport updates. Only committed edits reach Zustand.
  useEffect(() => {
    const surface = surfaceRef.current;
    const canvas = containerRef.current;
    if (!surface || !canvas) return;
    const liveSurface = surface;
    const target = { paneId, tabId, notebookId, sectionId };
    const pageLayout = () => adapter.current.pages;
    let session: Session | null = null;
    const touches = new Map<number, Point>();
    let penSeen = false;
    let lastPen: (Point & { time: number }) | undefined;
    let frame = 0;
    let eraseFrom = 0;
    let gesturePages: readonly InkBounds[] | undefined;
    const hidden = new Set<SVGSVGElement>();
    const erased = new Map<InkElement, InkElement[]>();
    let previewedTransform = false;
    let indexedElements: CanvasElement[] | undefined;
    let inkIndex = createInkIndex([]);
    const readSection = () => getPaneSectionImperative(notebookId, sectionId);

    const sample = (event: PointerEvent): InkPoint => {
      const bounds = liveSurface.getBoundingClientRect();
      return readSample(event, bounds, bounds.width || adapter.current.zoom);
    };

    function readSample(event: PointerEvent, worldBounds: Point, zoom: number): InkPoint {
      const pen = event.pointerType === 'pen';
      return {
        x: (event.clientX - worldBounds.x) / zoom,
        y: (event.clientY - worldBounds.y) / zoom,
        pressure: pen && Number.isFinite(event.pressure) ? inkClamp(event.pressure, 0, 1) : 0.5,
        ...(pen && Number.isFinite(event.tiltX) && event.tiltX !== 0 && { tiltX: event.tiltX }),
        ...(pen && Number.isFinite(event.tiltY) && event.tiltY !== 0 && { tiltY: event.tiltY }),
      };
    }

    const isDarkAt = ({ x, y, width, height }: InkBounds) => {
      const rects = pageLayout();
      if (!rects) return useThemeStore.getState().theme === 'dark';
      const index = getElementPageIndex({ minX: x, minY: y, maxX: x + width, maxY: y + height }, rects);
      return isDarkColor(rects[index]?.backgroundColor);
    };

    const drawPreviewStroke = (stroke: InkElement) => {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', cachedInkPath(stroke));
      path.setAttribute('transform', `translate(${stroke.x} ${stroke.y}) scale(${stroke.width / stroke.sourceWidth} ${stroke.height / stroke.sourceHeight})`);
      path.setAttribute('fill', inkColor(stroke.style.color, isDarkAt(stroke)));
      path.setAttribute('opacity', String(stroke.style.opacity));
      return path;
    };

    const hideOriginal = (stroke: InkElement) => {
      const element = canvas.querySelector<SVGSVGElement>(`[data-ink-stroke][data-element-id="${CSS.escape(stroke.id)}"]`);
      if (element && !hidden.has(element)) {
        hidden.add(element);
        element.style.visibility = 'hidden';
      }
    };

    const reset = () => {
      const captured = session?.pointerId;
      session = null;
      eraseFrom = 0;
      erased.clear();
      previewedTransform = false;
      cancelAnimationFrame(frame);
      frame = 0;
      for (const element of hidden) element.style.removeProperty('visibility');
      hidden.clear();
      strokeDraftRef.current?.removeAttribute('d');
      lassoDraftRef.current?.removeAttribute('d');
      eraserCursorRef.current?.removeAttribute('r');
      editPreviewRef.current?.replaceChildren();
      editPreviewRef.current?.removeAttribute('transform');
      selectionRef.current?.removeAttribute('transform');
      if (captured !== undefined && !touches.has(captured) && canvas.hasPointerCapture(captured)) {
        canvas.releasePointerCapture(captured);
      }
    };

    const activeInkIndex = () => {
      const all = readSection()?.elements;
      if (all !== indexedElements) {
        indexedElements = all;
        inkIndex = createInkIndex(all?.filter((item): item is InkElement => item.type === 'ink') ?? []);
      }
      return inkIndex;
    };

    const flushEraser = (current: Extract<Session, { mode: 'erase' }>) => {
      if (eraseFrom === current.points.length) return;
      const sweep = current.points.slice(Math.max(0, eraseFrom - 1));
      eraseFrom = current.points.length;
      const bounds = pointBounds(sweep);
      const query = { x: bounds.x - current.radius, y: bounds.y - current.radius,
        width: bounds.width + 2 * current.radius, height: bounds.height + 2 * current.radius };
      let changed = false;
      for (const stroke of activeInkIndex().query(query)) {
        const previous = erased.get(stroke) ?? [stroke];
        const next = previous.flatMap((part) => eraseInk(part, sweep, current.radius, current.whole));
        if (replaces(previous, next)) {
          erased.set(stroke, next);
          changed = true;
        }
      }
      if (changed) {
        for (const stroke of erased.keys()) hideOriginal(stroke);
        editPreviewRef.current?.replaceChildren(...[...erased.values()].flat().map(drawPreviewStroke));
      }
    };

    const paint = () => {
      frame = 0;
      if (!session) return;
      if (session.mode === 'draw') {
        const path = strokeDraftRef.current;
        const first = session.points[0];
        const dark = isDarkAt({ x: first.x, y: first.y, width: 0, height: 0 });
        // Limit per-frame path rebuilding for very long strokes. The committed path keeps the full samples.
        const samples = session.points;
        const stride = Math.ceil(samples.length / 1600);
        const points = stride > 1 ? samples.filter((point, i) =>
          i === samples.length - 1 || i % stride === 0 || point.move) : samples;
        path?.setAttribute('d', inkSvgPath(inkOutline(points, session.style)));
        path?.setAttribute('fill', inkColor(session.style.color, dark));
        path?.setAttribute('opacity', String(session.style.opacity));
      } else if (session.mode === 'lasso') {
        const vertices = session.points.map(({ x, y }) => `${x.toFixed(1)},${y.toFixed(1)}`);
        lassoDraftRef.current?.setAttribute('d', `M${vertices.join(' ')}Z`);
      } else if (session.mode === 'erase') {
        const point = session.points[session.points.length - 1];
        eraserCursorRef.current?.setAttribute('cx', String(point.x));
        eraserCursorRef.current?.setAttribute('cy', String(point.y));
        eraserCursorRef.current?.setAttribute('r', String(session.radius));
        flushEraser(session);
      } else {
        if (!previewedTransform) {
          for (const stroke of session.strokes) hideOriginal(stroke);
          editPreviewRef.current?.replaceChildren(...session.strokes.map(drawPreviewStroke));
          previewedTransform = true;
        }
        const { transform } = transformInfo(session.mode, session.box, session.start, session.current);
        editPreviewRef.current?.setAttribute('transform', transform);
        selectionRef.current?.setAttribute('transform', transform);
      }
    };

    const schedule = () => { frame ||= requestAnimationFrame(paint); };
    const stop = (event: PointerEvent) => { event.preventDefault(); event.stopPropagation(); };
    const capture = (event: PointerEvent) => {
      try { canvas.setPointerCapture(event.pointerId); } catch { /* The pointer may have already ended. */ }
    };
    const rememberPen = (event: PointerEvent) => {
      if (event.pointerType === 'pen') {
        penSeen = true;
        lastPen = { x: event.clientX, y: event.clientY, time: performance.now() };
      }
    };

    const pointerDown = (event: PointerEvent) => {
      rememberPen(event);
      const ui = useUiStore.getState();
      const activeTool = ui.activeTool;
      const penEraser = event.pointerType === 'pen' && (event.button === 5 || Boolean(event.buttons & 32));
      if ((!isInkTool(activeTool) && !penEraser) || event.defaultPrevented || event.button === 1 ||
          (event.pointerType === 'mouse' && adapter.current.spacePressed)) return;
      const hit = event.target instanceof Element ? event.target : null;
      if (hit?.closest('button, select, input, textarea, [role="menu"], [data-context-menu]')) return;
      if (event.button !== 0 && !penEraser) return;
      stop(event);
      const settings = useInkStore.getState();
      const client = { x: event.clientX, y: event.clientY };

      if (event.pointerType === 'touch') {
        // Drivers can filter palms completely. Where contacts are exposed, reject
        // broad or nearby contacts while a pen is active or has just moved.
        if (lastPen && performance.now() - lastPen.time < 450 &&
            (Math.max(event.width, event.height) > 27 || inkDistance(lastPen, client) < 56)) return;
        if (touches.size >= 2) return;
        touches.set(event.pointerId, client);
        capture(event);
        if (touches.size === 2 && session?.type === 'touch') reset();
        if (penSeen || !settings.fingerDrawing || touches.size > 1 || session) return;
      }

      if (session?.type === 'touch' && event.pointerType === 'pen') reset();
      if (session) return;
      window.dispatchEvent(new Event(FLUSH_WORKSPACE_EDITS_EVENT));
      ui.setEditingId(null, paneId);
      const point = sample(event);
      const zoom = adapter.current.zoom;
      const base = { pointerId: event.pointerId, type: event.pointerType };
      gesturePages = pageLayout();

      if (activeTool === 'ink-lasso' && !penEraser) {
        const transform = hit?.closest('[data-ink-transform]')?.getAttribute('data-ink-transform');
        const selection = ui.getPaneUi(paneId);
        const ids = new Set(selection.selectedIds.length ? selection.selectedIds : selection.selectedId ? [selection.selectedId] : []);
        const strokes = ids.size ? activeInkIndex().strokes.filter((stroke) => ids.has(stroke.id)) : [];
        if (strokes.length && (transform === 'move' || transform === 'scale' || transform === 'rotate')) {
          session = { ...base, mode: transform, strokes, box: unionInkBounds(strokes), start: point, current: point };
        } else {
          ui.setActiveGroupId(null, paneId);
          ui.clearSelection(paneId);
          session = { ...base, mode: 'lasso', points: [point] };
        }
      } else if (penEraser || activeTool === 'ink-eraser' || activeTool === 'ink-partial-eraser') {
        session = { ...base, mode: 'erase', points: [point], radius: settings.eraserSize / (zoom * 2),
          whole: activeTool !== 'ink-partial-eraser' };
      } else {
        if (gesturePages && !gesturePages.some((page) => boundsIntersect(page, { ...point, width: 0, height: 0 }))) return;
        ui.setActiveGroupId(null, paneId);
        ui.clearSelection(paneId);
        session = { ...base, mode: 'draw', points: [point], style: settings.styles[settings.brush],
          recognize: settings.recognizeShapes && settings.brush !== 'highlighter' };
      }

      capture(event);
      paint();
    };

    function append(event: PointerEvent, includeCoalesced: boolean) {
      if (!session || session.pointerId !== event.pointerId) return;
      if (!('points' in session)) {
        session.current = sample(event);
        return;
      }
      const bounds = liveSurface.getBoundingClientRect();
      const zoom = bounds.width || adapter.current.zoom;
      const coalesced = includeCoalesced ? event.getCoalescedEvents?.() : undefined;
      const samples = coalesced?.length ? coalesced : [event];
      for (const sampleEvent of samples) {
        const point = readSample(sampleEvent, bounds, zoom);
        const previous = session.points[session.points.length - 1];
        if (session.mode === 'draw' && session.gap) {
          point.move = true;
          session.gap = false;
        }
        if (inkDistance(previous, point) < (session.mode === 'lasso' ? 1.5 : 0.48) / zoom &&
            Math.abs(previous.pressure - point.pressure) < 0.06 && !point.move) continue;
        if (session.points.length >= MAX_INK_POINTS) {
          if (session.mode === 'erase') {
            flushEraser(session);
            session.points = [previous];
            eraseFrom = 1;
          } else {
            session.points = limitInkSamples(session.points, Math.floor(MAX_INK_POINTS * 0.75));
          }
        }
        session.points.push(point);
      }
    }

    const pointerMove = (event: PointerEvent) => {
      const inPane = event.target instanceof Node && canvas.contains(event.target);
      if (inPane) rememberPen(event);
      if (touches.has(event.pointerId)) {
        const navigating = session?.pointerId !== event.pointerId;
        const previous = touchCenter([...touches.values()]);
        touches.set(event.pointerId, { x: event.clientX, y: event.clientY });
        if (navigating) {
          stop(event);
          const next = touchCenter([...touches.values()]);
          adapter.current.navigate({
            from: previous.center, to: next.center,
            scale: previous.distance > 8 && next.distance > 8 ? next.distance / previous.distance : 1,
          });
          if (session?.mode === 'draw') session.gap = true;
          return;
        }
      }
      if (session?.pointerId !== event.pointerId) {
        if (!session && !inPane) eraserCursorRef.current?.removeAttribute('r');
        else if (!session && event.pointerType !== 'touch') {
          const activeTool = useUiStore.getState().activeTool;
          if (activeTool === 'ink-eraser' || activeTool === 'ink-partial-eraser') {
            const point = sample(event);
            eraserCursorRef.current?.setAttribute('cx', String(point.x));
            eraserCursorRef.current?.setAttribute('cy', String(point.y));
            eraserCursorRef.current?.setAttribute('r', String(useInkStore.getState().eraserSize / (adapter.current.zoom * 2)));
          }
        }
        return;
      }
      stop(event);
      append(event, true);
      schedule();
    };

    const commit = (current: Session) => {
      const store = useNotesStore.getState();
      if (current.mode === 'draw') {
        const section = readSection();
        if (!section) return;
        const maxZ = section.elements.reduce((max, item) => Math.max(max, item.zIndex), 100);
        const recognized = current.recognize && current.points.every((point) => !point.move)
          ? recognizeInkShape(current.points, 24 / adapter.current.zoom) : null;
        const points = recognized?.points ?? current.points;
        const bounds = pointBounds(points);
        const clipped = gesturePages
          ? gesturePages.filter((page) => boundsIntersect(page, bounds)).map((page) => clipInkToPage(points, page))
          : [points];
        const strokes = clipped.filter((part) => part.length > 0).map((part) =>
          createInkStroke(part, current.style, maxZ + 1, Boolean(recognized)));
        store.addElements(strokes, target);
      } else if (current.mode === 'lasso') {
        const polygon = simplifyLasso(current.points, adapter.current.zoom);
        const strokes = inkInLasso(activeInkIndex().query(pointBounds(polygon)), polygon);
        useUiStore.getState().setSelectedIds(strokes.map((stroke) => stroke.id), paneId);
      } else if (current.mode === 'erase') {
        flushEraser(current);
        if (store.replaceInkStrokes(erased, target)) {
          const ui = useUiStore.getState();
          const available = new Set(readSection()?.elements.map((item) => item.id));
          const selection = ui.getPaneUi(paneId);
          if (selection.selectedId && !available.has(selection.selectedId) ||
              selection.selectedIds.some((id) => !available.has(id))) {
            ui.setSelectedIds(selection.selectedIds.filter((id) => available.has(id)), paneId);
          }
        }
      } else {
        const { box, mode } = current;
        const { center, dx, dy, scale, angle } = transformInfo(mode, box, current.start, current.current);
        if (inkDistance(current.start, current.current) * adapter.current.zoom < 1.5) return;
        const originalStrokes = new Set(activeInkIndex().strokes);
        if (current.strokes.some((stroke) => !originalStrokes.has(stroke))) return;
        const changes = new Map<InkElement, InkElement[]>();
        for (const stroke of current.strokes) {
          const next = mode === 'move' ? { ...stroke, x: stroke.x + dx, y: stroke.y + dy }
            : mode === 'scale' ? { ...stroke, x: box.x + (stroke.x - box.x) * scale, y: box.y + (stroke.y - box.y) * scale,
              width: stroke.width * scale, height: stroke.height * scale }
            : rotateInkStroke(stroke, center, angle);
          changes.set(stroke, [next]);
        }
        store.replaceInkStrokes(changes, target);
      }
    };

    const finish = (event: PointerEvent) => {
      const wasTouch = touches.delete(event.pointerId);
      const current = session?.pointerId === event.pointerId ? session : null;
      if (!current && !wasTouch) return;
      stop(event);
      if (current) {
        try {
          if (event.type === 'pointerup' && gesturePages === pageLayout()) {
            // Many devices report zero pressure on lift. Keep the last pressure
            // sample so the endpoint doesn't widen or collapse unexpectedly.
            if ('points' in current && current.mode === 'draw' && event.pressure === 0) {
              const endpoint = sample(event), last = current.points[current.points.length - 1];
              if (inkDistance(last, endpoint) * adapter.current.zoom > 0.6) {
                const tail = { ...last, x: endpoint.x, y: endpoint.y, move: current.gap || undefined };
                if (current.points.length >= MAX_INK_POINTS) current.points[current.points.length - 1] = tail;
                else current.points.push(tail);
              }
            } else append(event, false);
            commit(current);
          }
        } finally { reset(); }
      }
    };

    const onLostCapture = (event: PointerEvent) => {
      // A WebView may release capture while the pointer remains down. The
      // window listeners still own this gesture until up, cancel, or blur.
      if (!event.buttons) finish(event);
    };

    const cancelContacts = () => {
      const touchIds = [...touches.keys()];
      touches.clear();
      reset();
      for (const id of touchIds) if (canvas.hasPointerCapture(id)) canvas.releasePointerCapture(id);
    };
    const onKeys = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && session) {
        event.preventDefault();
        event.stopPropagation();
        cancelContacts();
      }
    };

    const onContextMenu = (event: MouseEvent) => {
      if (session?.type === 'pen' || ('pointerType' in event && event.pointerType === 'pen' &&
          isInkTool(useUiStore.getState().activeTool))) {
        event.preventDefault();
        event.stopPropagation();
      }
    };
    const onDoubleClick = (event: MouseEvent) => {
      if (!isInkTool(useUiStore.getState().activeTool) ||
          (event.target instanceof Element && event.target.closest('button, select, input, textarea'))) return;
      event.preventDefault();
      event.stopPropagation();
    };
    canvas.addEventListener('dblclick', onDoubleClick, true);
    canvas.addEventListener('contextmenu', onContextMenu, true);
    canvas.addEventListener('pointerdown', pointerDown, true);
    window.addEventListener('pointermove', pointerMove, true);
    window.addEventListener('pointerup', finish, true);
    window.addEventListener('pointercancel', finish, true);
    canvas.addEventListener('lostpointercapture', onLostCapture, true);
    window.addEventListener('blur', cancelContacts);
    window.addEventListener('keydown', onKeys, true);
    const unsubscribe = useUiStore.subscribe((state, previous) => {
      if (state.activeTool !== previous.activeTool) cancelContacts();
    });
    return () => {
      unsubscribe();
      canvas.removeEventListener('dblclick', onDoubleClick, true);
      canvas.removeEventListener('contextmenu', onContextMenu, true);
      canvas.removeEventListener('pointerdown', pointerDown, true);
      window.removeEventListener('pointermove', pointerMove, true);
      window.removeEventListener('pointerup', finish, true);
      window.removeEventListener('pointercancel', finish, true);
      canvas.removeEventListener('lostpointercapture', onLostCapture, true);
      window.removeEventListener('blur', cancelContacts);
      window.removeEventListener('keydown', onKeys, true);
      cancelContacts();
    };
  }, [containerRef, notebookId, paneId, sectionId, tabId]);

  return (
    <svg ref={surfaceRef} width={1} height={1} className="ink-feedback" data-ai-capture-hide aria-hidden="true"
      data-ink-active={drawing || undefined}>
      {pages && <defs><clipPath id={clipId}>{pages.map((page) =>
        <rect key={page.y} x={page.x} y={page.y} width={page.width} height={page.height} />)}
      </clipPath></defs>}
      <g ref={editPreviewRef} />
      <path ref={strokeDraftRef} clipPath={pages && `url(#${clipId})`} />
      <path ref={lassoDraftRef} className="ink-lasso-draft" vectorEffect="non-scaling-stroke" />
      <circle ref={eraserCursorRef} className="ink-eraser-cursor" vectorEffect="non-scaling-stroke" />
      {selectionBounds && (
        <g ref={selectionRef} className="ink-selection" data-element-id={selectedStrokes?.[0]?.id}>
          <rect data-ink-transform="move" x={selectionBounds.x - selectionPadding} y={selectionBounds.y - selectionPadding}
            width={selectionBounds.width + 2 * selectionPadding} height={selectionBounds.height + 2 * selectionPadding}
            rx={radius / 2} vectorEffect="non-scaling-stroke" />
          <line x1={selectionBounds.x + selectionBounds.width / 2} y1={selectionBounds.y - selectionPadding}
            x2={selectionBounds.x + selectionBounds.width / 2} y2={selectionBounds.y - radius * 3}
            vectorEffect="non-scaling-stroke" />
          <circle data-ink-transform="rotate" cx={selectionBounds.x + selectionBounds.width / 2}
            cy={selectionBounds.y - radius * 3} r={radius} vectorEffect="non-scaling-stroke" />
          <circle data-ink-transform="scale" cx={selectionBounds.x + selectionBounds.width + selectionPadding}
            cy={selectionBounds.y + selectionBounds.height + selectionPadding} r={radius} vectorEffect="non-scaling-stroke" />
        </g>
      )}
    </svg>
  );
}
