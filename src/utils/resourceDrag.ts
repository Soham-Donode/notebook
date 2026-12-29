import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react';
import { FLUSH_WORKSPACE_EDITS_EVENT, useNotesStore, type StoreSectionTarget } from '../store/useNotesStore';
import { useUiStore } from '../store/useUiStore';
import type { NotebookResource } from '../types';
import { escapeHtmlAttr, escapeHtmlText } from './links';
import { parseExternalUrl, resourceDestination } from './resourceUrl';
import { RESOURCE_CARD_HEIGHT, RESOURCE_CARD_WIDTH } from './resourceCard';

const RESOURCE_DROP = 'notebook-resource-drop';

type Resource = Pick<NotebookResource, 'kind' | 'title' | 'url'>;

export interface ResourceDrop {
  resource: Resource;
  clientX: number;
  clientY: number;
}

export function useResourceDrag() {
  const cleanup = useRef<(() => void) | null>(null);
  const skipClick = useRef<HTMLElement | null>(null);

  useEffect(() => () => cleanup.current?.(), []);

  return {
    start(event: React.PointerEvent<HTMLButtonElement>, resource: Resource) {
      if (event.button !== 0 || !event.isPrimary) return;
      cleanup.current?.();
      skipClick.current = null;
      const source = event.currentTarget;
      const { pointerId, clientX, clientY } = event;
      let preview: HTMLElement | null = null;
      let dropTarget: HTMLElement | null = null;

      const clear = () => {
        window.removeEventListener('pointermove', move, true);
        window.removeEventListener('pointerup', finish, true);
        window.removeEventListener('pointercancel', cancel, true);
        window.removeEventListener('blur', clear);
        window.removeEventListener('keydown', cancelOnEscape, true);
        preview?.remove();
        dropTarget?.removeAttribute('data-resource-drop-active');
        cleanup.current = null;
      };

      const cancel = (next: PointerEvent) => {
        if (next.pointerId === pointerId) clear();
      };

      const cancelOnEscape = (next: KeyboardEvent) => {
        if (next.key !== 'Escape' || !preview) return;
        next.preventDefault();
        next.stopPropagation();
        clear();
      };

      const move = (next: PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        if (!preview && Math.hypot(next.clientX - clientX, next.clientY - clientY) < 5) return;
        if (!preview) {
          skipClick.current = source;
          source.setPointerCapture(pointerId);
          preview = document.createElement('div');
          preview.className = 'resource-drag-preview';
          preview.setAttribute('aria-hidden', 'true');
          preview.textContent = resource.title;
          document.body.append(preview);
        }
        const target = document.elementFromPoint(next.clientX, next.clientY);
        const nextDrop = target?.closest<HTMLElement>('[data-resource-drop]') ?? null;
        if (nextDrop !== dropTarget) {
          dropTarget?.removeAttribute('data-resource-drop-active');
          dropTarget = nextDrop;
          dropTarget?.setAttribute('data-resource-drop-active', '');
        }
        preview.dataset.canDrop = String(Boolean(dropTarget));
        preview.style.transform = `translate(${next.clientX + 14}px, ${next.clientY + 14}px)`;
      };

      const finish = (next: PointerEvent) => {
        if (next.pointerId !== pointerId) return;
        const target = preview && document.elementFromPoint(next.clientX, next.clientY);
        const destination = target?.closest<HTMLElement>('[data-resource-drop]');
        clear();
        if (!destination) return;
        destination.dispatchEvent(new CustomEvent<ResourceDrop>(RESOURCE_DROP, {
          detail: { resource, clientX: next.clientX, clientY: next.clientY },
        }));
      };

      cleanup.current = clear;
      window.addEventListener('pointermove', move, true);
      window.addEventListener('pointerup', finish, true);
      window.addEventListener('pointercancel', cancel, true);
      window.addEventListener('blur', clear);
      window.addEventListener('keydown', cancelOnEscape, true);
    },
    suppressClick(event: React.MouseEvent<HTMLButtonElement>) {
      if (event.detail === 0 || skipClick.current !== event.currentTarget) return;
      event.preventDefault();
      event.stopPropagation();
      skipClick.current = null;
    },
  };
}

export function useResourceDrop<T extends HTMLElement>(ref: RefObject<T | null>, onDrop: (drop: ResourceDrop, destination: T) => void) {
  const latest = useRef(onDrop);
  useLayoutEffect(() => { latest.current = onDrop; });
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const drop = (event: Event) => latest.current((event as CustomEvent<ResourceDrop>).detail, node);
    node.addEventListener(RESOURCE_DROP, drop);
    return () => node.removeEventListener(RESOURCE_DROP, drop);
  }, [ref]);
}

export function resourceLinkHtml(resource: Resource): string | null {
  const url = parseExternalUrl(resource.url);
  if (!url) return null;
  return `<a href="${escapeHtmlAttr(resourceDestination(url, resource.kind))}">${escapeHtmlText(resource.title)}</a>`;
}

export function addResourceCard(resource: Resource, point: { x: number; y: number }, target: StoreSectionTarget) {
  const url = parseExternalUrl(resource.url);
  if (!url) return;
  window.dispatchEvent(new Event(FLUSH_WORKSPACE_EDITS_EVENT));
  const state = useNotesStore.getState();
  const section = state.notebooks.find((notebook) => notebook.id === target.notebookId)
    ?.sections.find((item) => item.id === target.sectionId);
  if (!section) return;

  const id = crypto.randomUUID();
  state.addElement({
    id,
    type: 'resource',
    kind: resource.kind,
    title: resource.title,
    url: url.href,
    x: point.x,
    y: point.y,
    width: RESOURCE_CARD_WIDTH,
    height: RESOURCE_CARD_HEIGHT,
    zIndex: section.elements.reduce((max, element) => Math.max(max, element.zIndex), 100) + 1,
  }, target);
  const ui = useUiStore.getState();
  ui.setSelectedId(id, target.paneId);
  ui.setEditingId(null, target.paneId);
}
