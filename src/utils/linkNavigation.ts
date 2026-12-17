import { useNotesStore } from '../store/useNotesStore';
import { useUiStore } from '../store/useUiStore';
import { resolveLinkTarget } from './backlinkIndex';
import { measureElementBounds } from './canvasGrouping';
import { findLeaf, getActiveTab, getAllLeaves } from './editorLayout';
import type { PageRegion } from '../types';
import { containedPage, projectRegion } from './embeds';
import { buildInternalLinkHref } from './links';

let navigation = 0;

export interface NavigateToLinkOptions {
  region?: PageRegion;
  pageAspect?: number;
  match?: string;
  find?: { paneId: string; occurrence: number; signal: AbortSignal };
  edit?: boolean;
  openInSplit?: 'current' | 'right' | 'below';
}

/**
 * Navigates directly to a target section and optional element/block,
 * opening in the active pane or creating a split pane, then selecting and
 * scrolling/panning the viewport onto the referenced block.
 */
export function navigateToInternalLink(
  targetSectionId: string,
  targetElementId?: string,
  options: NavigateToLinkOptions = {}
): boolean {
  const notes = useNotesStore.getState();
  const resolved = resolveLinkTarget(notes.notebooks, targetSectionId, targetElementId);

  if (!resolved.notebook || !resolved.section) {
    window.dispatchEvent(new CustomEvent('notebook-toast', { detail: 'Linked section was not found' }));
    return false;
  }

  const { notebook, section, element } = resolved;
  const openMode = options.openInSplit ?? 'current';

  const find = options.find;
  if (find) {
    const active = getActiveTab(findLeaf(notes.editorLayout.root, find.paneId));
    if (notes.editorLayout.activePaneId !== find.paneId || active?.sectionId !== section.id) return false;
  } else if (openMode === 'right') {
    notes.openSectionInSplit(notebook.id, section.id, 'right');
  } else if (openMode === 'below') {
    notes.openSectionInSplit(notebook.id, section.id, 'bottom');
  } else {
    const { root, activePaneId, maximizedPaneId } = notes.editorLayout;
    const active = getActiveTab(findLeaf(root, activePaneId));
    const visible =
      !maximizedPaneId &&
      active?.sectionId !== section.id &&
      getAllLeaves(root).find((pane) => getActiveTab(pane)?.sectionId === section.id);
    if (visible) notes.setActivePane(visible.id);
    else notes.openSectionInActivePane(notebook.id, section.id);
  }

  if (!targetElementId) return true;

  if (!element) {
    window.dispatchEvent(
      new CustomEvent('notebook-toast', {
        detail: 'Linked block was removed — opened section instead',
      })
    );
    return true;
  }

  const nextState = useNotesStore.getState();
  const paneId = nextState.editorLayout.activePaneId;
  const leaf = findLeaf(nextState.editorLayout.root, paneId);
  const tab = getActiveTab(leaf);
  if (!paneId || !tab) return true;

  const ui = useUiStore.getState();
  if (!find) {
    ui.setEditingId(null, paneId);
    ui.setSelectedId(element.id, paneId);
  }

  const bounds = measureElementBounds(element);
  const box = {
    x: bounds.minX,
    y: bounds.minY,
    width: bounds.maxX - bounds.minX,
    height: bounds.maxY - bounds.minY,
  };
  const area = options.region ? projectRegion(containedPage(box, options.pageAspect), options.region) : box;
  const token = ++navigation;
  requestAnimationFrame(() =>
    requestAnimationFrame(() => {
      if (token !== navigation || find?.signal.aborted) return;
      const pane = document.querySelector<HTMLElement>(
        `[data-pane-body="${CSS.escape(paneId)}"] [data-canvas-container]`
      );
      const world = pane?.querySelector<HTMLElement>('[data-world-layer]');
      if (!pane || !world) return;
      const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
      const target = { paneId, tabId: tab.id, notebookId: notebook.id, sectionId: section.id };
      const focus = (r: PageRegion) => {
        const x = r.x + r.width / 2,
          y = r.y + r.height / 2;
        if (section.kind === 'a4-pages') {
          const origin = world.getBoundingClientRect(),
            frame = pane.getBoundingClientRect();
          const zoom = new DOMMatrix(getComputedStyle(world).transform).a;
          pane.scrollTo({
            left: pane.scrollLeft + origin.left - frame.left + x * zoom - pane.clientWidth / 2,
            top: pane.scrollTop + origin.top - frame.top + y * zoom - pane.clientHeight / 2,
            behavior: smooth ? 'smooth' : 'auto',
          });
        } else {
          const zoom = tab.viewport.zoom || 1;
          const next = {
            x: Math.round(pane.clientWidth / 2 - x * zoom),
            y: Math.round(pane.clientHeight / 2 - y * zoom),
          };
          if (smooth)
            world.animate(
              [
                { transform: getComputedStyle(world).transform },
                { transform: `translate(${next.x}px,${next.y}px) scale(${zoom})` },
              ],
              { duration: 240, easing: 'ease-out' }
            );
          useNotesStore.getState().setViewport(next, target);
        }
      };
      const selector = `[data-element-id="${CSS.escape(element.id)}"]`;
      const mounted = !!world.querySelector(selector);
      if (!find || !mounted) focus(area);
      const flash = (r: PageRegion) => {
        const mark = document.createElement('div');
        mark.className = find ? 'section-find-hit' : 'source-focus';
        Object.assign(mark.style, {
          left: r.x + 'px',
          top: r.y + 'px',
          width: Math.max(4, r.width) + 'px',
          height: Math.max(4, r.height) + 'px',
        });
        world.appendChild(mark);
        if (find) find.signal.addEventListener('abort', () => mark.remove(), { once: true });
        else window.setTimeout(() => mark.remove(), 2300);
      };
      const query = options.match?.trim().toLowerCase();
      if (!query || options.region) flash(area);
      if (options.edit && element.type === 'text') ui.setEditingId(element.id, paneId);
      if (!query || options.region) return;
      // The page can start outside the culling margin, and its sidecar loads asynchronously.
      let retries = 0;
      const matchText = () => {
        if (!world.isConnected || token !== navigation || find?.signal.aborted) return;
        const node = world.querySelector<HTMLElement>(selector);
        const root = node?.querySelector('.pdf-text-layer, [inert], .notebook-note') ?? node;
        if (
          !root ||
          (element.type === 'pdf-page' && element.textKey && !node?.querySelector('.pdf-text-layer'))
        ) {
          if (retries++ < 24) {
            window.setTimeout(matchText, 70);
            return;
          }
        } else {
          const range = matchRange(root, query, find?.occurrence ?? 0);
          if (range) {
            const rect = range.getBoundingClientRect(),
              origin = world.getBoundingClientRect();
            const zoom = new DOMMatrix(getComputedStyle(world).transform).a;
            const hit = {
              x: (rect.left - origin.left) / zoom,
              y: (rect.top - origin.top) / zoom,
              width: rect.width / zoom,
              height: rect.height / zoom,
            };
            focus(hit);
            if (find) {
              for (const part of range.getClientRects()) {
                if (part.width && part.height) flash({x:(part.left-origin.left)/zoom, y:(part.top-origin.top)/zoom,
                  width:part.width/zoom, height:part.height/zoom});
              }
            } else flash(hit);
            return;
          }
        }
        if (find && mounted) focus(area);
        flash(area);
      };
      window.setTimeout(matchText, find && mounted ? 0 : smooth ? 260 : 20);
    })
  );
  return true;
}

// Match the index's collapsed whitespace without inserting spaces inside
// words split by inline formatting. Keep offsets in the original DOM nodes.
function matchRange(root: Element, query: string, occurrence: number): Range | undefined {
  const needle = query.replace(/\s+/g, ' ');
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const pieces: { node: Node; offset: number; start: number; end: number }[] = [];
  let text = '';
  let previousBlock: Element | null | undefined;
  let space = false;
  for (let child = walk.nextNode(); child; child = walk.nextNode()) {
    const value = child.textContent ?? '';
    const block = child.parentElement?.closest('.pdf-text-layer span,p,div,li,h1,h2,h3,h4,h5,h6,td,th,pre');
    if (block !== previousBlock || child.previousSibling?.nodeName === 'BR') space = true;
    previousBlock = block;
    for (const word of value.matchAll(/\S+/g)) {
      const offset = word.index!;
      if (text && (space || offset > 0)) text += ' ';
      const start = text.length;
      text += word[0].toLowerCase();
      pieces.push({node:child,offset,start,end:text.length});
      space = false;
    }
    if (/\s$/.test(value)) space = true;
  }
  let start = text.indexOf(needle);
  while (start >= 0 && occurrence-- > 0) start = text.indexOf(needle,start+needle.length);
  if (start < 0) return;
  const end = start+needle.length;
  const a = pieces.find(p => p.start <= start && p.end > start);
  const b = pieces.find(p => p.start < end && p.end >= end);
  if (!a || !b) return;
  const range = document.createRange();
  range.setStart(a.node, Math.min(a.node.textContent!.length,a.offset+start-a.start));
  range.setEnd(b.node, Math.min(b.node.textContent!.length,b.offset+end-b.start));
  return range;
}

export async function copyInternalLinkToClipboard(
  sectionId: string,
  elementId?: string,
  label?: string
): Promise<void> {
  const href = buildInternalLinkHref(sectionId, elementId);
  try {
    await navigator.clipboard.writeText(href);
    window.dispatchEvent(
      new CustomEvent('notebook-toast', {
        detail: label ? `Copied link to "${label}"` : 'Copied internal link',
      })
    );
  } catch {
    window.dispatchEvent(new CustomEvent('notebook-toast', { detail: 'Could not copy link to clipboard' }));
  }
}
