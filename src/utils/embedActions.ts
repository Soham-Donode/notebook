import type { CanvasElement, EmbedElement, PageRegion, PdfPageElement } from '../types';
import { useNotesStore, type StoreSectionTarget } from '../store/useNotesStore';
import { useUiStore } from '../store/useUiStore';
import { acquirePageImageUrl } from '../store/imageStore';
import { computeA4PageRects, getElementPageIndex, getResolvedA4Config, getResolvedA4Pages } from './a4Pages';
import { computeGroupResizeUpdates, measureElementsBox } from './canvasGrouping';
import { getCanvasCenter } from './canvasMath';
import { findLeaf, getActiveTab } from './editorLayout';
import {
  cloneWithOffset,
  getSelectedElements,
  insertElements,
  prepareDragSelectionForElement,
} from './elementActions';
import { getPlaybackTime } from './audioPlayback';
import { containedPage, makeEmbed, projectRegion, resolveEmbed, type ResolvedEmbed } from './embeds';
import { plainTextToHtml } from './plainText';
import { navigateToInternalLink } from './linkNavigation';

export type Destination = StoreSectionTarget & { notebookId: string; sectionId: string };
export type PickerRequest = { card: EmbedElement; replaceAt?: Destination };
export function requestEmbed(request: PickerRequest) {
  window.dispatchEvent(new CustomEvent('notebook-embed-picker', { detail: request }));
}
export function message(detail: string) {
  window.dispatchEvent(new CustomEvent('notebook-toast', { detail }));
}

export function selectionEmbed(target: Destination, fallback: CanvasElement) {
  const selection = getSelectedElements(fallback, target);
  const ids = new Set(selection.map((el) => el.id));
  const section = useNotesStore
    .getState()
    .notebooks.find((n) => n.id === target.notebookId)
    ?.sections.find((s) => s.id === target.sectionId);
  if (selection.length > 1) {
    for (const item of section?.elements ?? []) {
      if (
        item.type === 'arrow' &&
        !ids.has(item.id) &&
        item.startBinding &&
        item.endBinding &&
        ids.has(item.startBinding.elementId) &&
        ids.has(item.endBinding.elementId)
      )
        selection.push(item);
    }
  }
  return makeEmbed(
    target.notebookId,
    target.sectionId,
    selection,
    selection.length === 1 && fallback.type === 'audio' ? { seconds: getPlaybackTime(fallback.id) } : {}
  );
}

export function positionEmbed(card: EmbedElement, target: Destination, point?: { x: number; y: number }) {
  const store = useNotesStore.getState();
  const section = store.notebooks
    .find((n) => n.id === target.notebookId)
    ?.sections.find((s) => s.id === target.sectionId);
  if (!section) return;
  const tab = getActiveTab(
    findLeaf(store.editorLayout.root, target.paneId ?? store.editorLayout.activePaneId)
  );
  const active = tab?.sectionId === section.id ? tab : undefined;
  const center = getCanvasCenter(active?.viewport ?? section.viewport, target.paneId);
  let { x, y } = point ?? { x: center.x - card.width / 2, y: center.y - card.height / 2 };
  if (section.kind === 'a4-pages') {
    const pages = computeA4PageRects(getResolvedA4Pages(section), getResolvedA4Config(section));
    const index = point
      ? getElementPageIndex({ minX: x, minY: y, maxX: x + 1, maxY: y + 1 }, pages)
      : pages.findIndex((page) => page.page.id === (active?.activePageId ?? section.activePageId));
    const page = pages[Math.max(0, index)];
    if (page) {
      if (!point && !active) {
        x = page.x + 32;
        y = page.y + 32;
      }
      x = Math.max(page.x + 12, Math.min(x, page.x + page.width - card.width - 12));
      y = Math.max(page.y + 12, Math.min(y, page.y + page.height - card.height - 12));
    }
  }
  const next = {
    ...card,
    x: Math.round(x),
    y: Math.round(y),
    zIndex: section.elements.reduce((z, el) => Math.max(z, el.zIndex + 1), 1000),
  };
  return { next, active, section };
}

export function placeEmbed(
  card: EmbedElement,
  target: Destination,
  point?: { x: number; y: number },
  replace?: CanvasElement
) {
  const store = useNotesStore.getState();
  const view = resolveEmbed(store.notebooks, card);
  if (view.error) {
    message(view.error);
    return false;
  }
  const placement = positionEmbed(card, target, point);
  if (!placement) return false;
  const { next, active, section } = placement;
  if (!store.addElements([next], target, replace)) return false;
  if (active) {
    useUiStore.getState().setSelectedId(card.id, target.paneId);
    if (card.source.region && section.kind !== 'a4-pages') {
      const center = getCanvasCenter(active.viewport, target.paneId);
      const pane = document.querySelector<HTMLElement>('[data-pane-active="true"] [data-canvas-container]');
      if (
        pane &&
        (Math.abs(next.x + next.width / 2 - center.x) * active.viewport.zoom > pane.clientWidth / 2 ||
          Math.abs(next.y + next.height / 2 - center.y) * active.viewport.zoom > pane.clientHeight / 2)
      ) {
        navigateToInternalLink(section.id, card.id);
      }
    }
  } else navigateToInternalLink(section.id, card.id);
  return true;
}

export async function cropPage(page: PdfPageElement, notebookId: string, region: PageRegion) {
  const handle = acquirePageImageUrl(page.imageKey, notebookId);
  try {
    const url = await handle.url;
    if (!url) throw new Error('Page is unavailable');
    const img = new Image();
    img.src = url;
    await img.decode();
    const box = projectRegion({ x: 0, y: 0, width: img.naturalWidth, height: img.naturalHeight }, region);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(box.width));
    canvas.height = Math.max(1, Math.round(box.height));
    canvas
      .getContext('2d')!
      .drawImage(img, box.x, box.y, box.width, box.height, 0, 0, canvas.width, canvas.height);
    return await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Crop failed'))), 'image/png')
    );
  } finally {
    handle.release();
  }
}

// Materialize leaves only on detach. Each placement gets independent attachment keys.
export async function makeIndependent(card: EmbedElement, target: Destination, replace = true) {
  const view = resolveEmbed(useNotesStore.getState().notebooks, card);
  if (view.error) return message(view.error);
  const owners = new Map<string, string>(),
    blobs = new Map<string, Blob>();
  const elements: CanvasElement[] = [];
  async function expand(embed: EmbedElement, tree: ResolvedEmbed, x: number, y: number) {
    const originals = tree.items.map((entry) => entry.element);
    const box = measureElementsBox(originals)!;
    // The same leaf may occur in several branches. Give each occurrence its
    // own identity and remap local connector endpoints before flattening.
    const copies = cloneWithOffset(originals, x - box.x, y - box.y, embed.zIndex, { firstId: embed.id });
    if (!embed.source.region) {
      const scale = Math.min(embed.width / box.width, (embed.height - 26) / box.height);
      const next = { x, y, width: box.width * scale, height: box.height * scale };
      for (const el of copies) if ('isLocked' in el) el.isLocked = false;
      const updates = computeGroupResizeUpdates(copies, { ...box, x, y }, next);
      for (const [i, update] of updates.entries()) Object.assign(copies[i], update.patch);
    }
    for (const [index, item] of copies.entries()) {
      const { notebook, element: original } = tree.items[index];
      const { x: left, y: top } = item;
      if (item.type === 'embed') {
        await expand(item, tree.children.get(original.id)!, left, top);
      } else if (item.type === 'pdf-page' && embed.source.region) {
        const base = { id: item.id, x: left, y: top, width: embed.width, zIndex: embed.zIndex };
        if (embed.source.quote) {
          elements.push({
            ...base,
            type: 'text',
            height: null,
            fontFamily: 'system-ui',
            fontSize: 16,
            content: plainTextToHtml(embed.source.quote),
          });
        } else {
          const key = 'img:' + crypto.randomUUID();
          blobs.set(key, await cropPage(item, notebook.id, embed.source.region));
          const area = projectRegion(containedPage(item, embed.source.pageAspect), embed.source.region);
          const scale = Math.min(base.width / area.width, (embed.height - 26) / area.height);
          elements.push({
            ...base,
            type: 'image',
            imageKey: key,
            width: area.width * scale,
            height: area.height * scale,
            name: item.pdfName + ' · Page ' + item.pageNumber,
            isLocked: false,
          });
        }
      } else {
        if ('imageKey' in item) owners.set(item.imageKey, notebook.id);
        if (item.type === 'pdf-page' && item.textKey) owners.set(item.textKey, notebook.id);
        if (item.type === 'audio') owners.set(item.audioKey, notebook.id);
        elements.push(item);
      }
    }
  }
  try {
    await expand(card, view, card.x, card.y);
    await insertElements(elements, 0, 0, target, { owners, blobs, replace: replace ? card : undefined });
  } catch {
    message('Unable to make a copy of this source.');
  }
}

// Capture before card-specific drag handlers so the source never moves.
export function startSplitEmbedDrag(event: import('react').PointerEvent<HTMLDivElement>) {
  if (event.button !== 0 || !event.altKey || !event.shiftKey) return;
  const tool = useUiStore.getState().activeTool;
  if (tool !== 'select' && tool !== 'ink-lasso') return;
  const hit = (event.target as Element).closest<HTMLElement>('[data-element-id]');
  const paneId = event.currentTarget.dataset.paneBody;
  const store = useNotesStore.getState();
  const tab = getActiveTab(findLeaf(store.editorLayout.root, paneId));
  if (!hit || !tab || !paneId) return;
  const el = store.notebooks
    .find((n) => n.id === tab.notebookId)
    ?.sections.find((s) => s.id === tab.sectionId)
    ?.elements.find((item) => item.id === hit.dataset.elementId);
  if (!el) return;
  event.preventDefault();
  event.stopPropagation();
  const target = { paneId, tabId: tab.id, notebookId: tab.notebookId, sectionId: tab.sectionId };
  if (tool === 'select') prepareDragSelectionForElement(el, target);
  const card = selectionEmbed(target, el);
  const badge = document.createElement('div');
  badge.className =
    'app-material pointer-events-none fixed z-[11000] rounded-lg px-3 py-2 text-xs text-[var(--ui-ink)] shadow-lg';
  badge.textContent = 'Drop in another pane to embed';
  document.body.appendChild(badge);
  const move = (e: MouseEvent) => {
    badge.style.left = e.clientX + 12 + 'px';
    badge.style.top = e.clientY + 12 + 'px';
  };
  move(event.nativeEvent);
  const abort = new AbortController();
  const cancel = () => {
    badge.remove();
    abort.abort();
  };
  const options = { signal: abort.signal, capture: true };
  window.addEventListener('pointermove', move, options);
  window.addEventListener('pointercancel', cancel, options);
  window.addEventListener('blur', cancel, options);
  window.addEventListener(
    'keydown',
    (e) => {
      if (e.key === 'Escape') cancel();
    },
    options
  );
  window.addEventListener(
    'pointerup',
    (e) => {
      cancel();
      const container = document
        .elementFromPoint(e.clientX, e.clientY)
        ?.closest<HTMLElement>('[data-canvas-container]');
      const dest = container?.closest<HTMLElement>('[data-pane-body]')?.dataset.paneBody;
      const world = container?.querySelector<HTMLElement>('[data-world-layer]');
      const state = useNotesStore.getState();
      const to = getActiveTab(findLeaf(state.editorLayout.root, dest));
      if (!dest || dest === paneId || !world || !to) return;
      const rect = world.getBoundingClientRect();
      const zoom = new DOMMatrix(getComputedStyle(world).transform).a;
      state.setActivePane(dest);
      placeEmbed(
        card,
        { paneId: dest, tabId: to.id, notebookId: to.notebookId, sectionId: to.sectionId },
        {
          x: (e.clientX - rect.left) / zoom - card.width / 2,
          y: (e.clientY - rect.top) / zoom - card.height / 2,
        }
      );
    },
    options
  );
}
