import { memo, useRef, type PointerEvent } from 'react';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import type { ResourceElement } from '../../types';
import { computeA4PageRects, getElementPageIndex, getResolvedA4Config, getResolvedA4Pages } from '../../utils/a4Pages';
import {
  applyLiveDragTransforms,
  clearLiveDragTransforms,
  prepareDragSelectionForElement,
  toggleElementSelectionAtScope,
} from '../../utils/elementActions';
import { canPlayResource, resourceCardHeight, resourcePlayerHeight } from '../../utils/resourceCard';
import {
  formatResourceHost,
  openExternalResourceUrl,
  parseExternalUrl,
  resourceDestination,
} from '../../utils/resourceUrl';
import { ChevronDown, ExternalLink, Link2, Play, PlaySquare } from '../Common/Icons';
import { ResourceEmbedPlayer } from '../ResourceSidebar/ResourceEmbedPlayer';
import { getPaneSectionImperative, getPaneViewportImperative, usePaneContext, usePaneUiSelector } from '../Workspace/PaneContext';

export const ResourceCard = memo(function ResourceCard({ element }: { element: ResourceElement }) {
  const { paneId, tabId, notebookId, sectionId } = usePaneContext();
  const target = { paneId, tabId, notebookId, sectionId };
  const selected = usePaneUiSelector((state) => state.selectedId === element.id || state.selectedIds.includes(element.id));
  const gesture = useRef<{ x: number; y: number; ids: string[] } | null>(null);
  const url = parseExternalUrl(element.url);
  const canPlay = url && canPlayResource(element.kind, url);
  const expanded = Boolean(canPlay && element.expanded);
  const playerHeight = resourcePlayerHeight(element.width);

  const start = (event: PointerEvent<HTMLElement>) => {
    if (event.button !== 0 || useUiStore.getState().activeTool !== 'select') return;
    event.stopPropagation();
    if ((event.target as Element).closest('button')) return;
    if (event.shiftKey) {
      toggleElementSelectionAtScope(element, target);
      return;
    }
    const ids = prepareDragSelectionForElement(element, target);
    event.currentTarget.setPointerCapture(event.pointerId);
    gesture.current = { x: event.clientX, y: event.clientY, ids };
  };

  const move = (event: PointerEvent<HTMLElement>, finished = false, cancelled = false) => {
    const drag = gesture.current;
    if (!drag) return;
    const zoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;
    const dx = cancelled ? 0 : (event.clientX - drag.x) / zoom;
    const dy = cancelled ? 0 : (event.clientY - drag.y) / zoom;
    const elements = getPaneSectionImperative(notebookId, sectionId)?.elements ?? [];
    const offsets = elements.filter((item) => drag.ids.includes(item.id) && !('isLocked' in item && item.isLocked));
    applyLiveDragTransforms(offsets, elements, dx, dy, paneId);
    if (finished) {
      gesture.current = null;
      clearLiveDragTransforms(offsets, paneId);
      if (!cancelled && (dx || dy)) useNotesStore.getState().moveElements(drag.ids, dx, dy, true, target);
    }
  };

  const togglePlayer = () => {
    if (!url) return;
    const height = resourceCardHeight(element.width, !expanded, url);
    let y = element.y;
    const section = getPaneSectionImperative(notebookId, sectionId);
    if (!expanded && section?.kind === 'a4-pages') {
      const rects = computeA4PageRects(getResolvedA4Pages(section), getResolvedA4Config(section));
      const page = rects[getElementPageIndex({
        minX: element.x, minY: element.y, maxX: element.x + element.width, maxY: element.y + element.height,
      }, rects)];
      if (page) y = Math.max(page.contentY, Math.min(y, page.contentY + page.contentHeight - height));
    }
    useNotesStore.getState().updateElement(element.id, { expanded: !expanded, height, y }, true, target);
  };

  const Icon = element.kind === 'embed' ? PlaySquare : Link2;
  return (
    <article
      data-element-id={element.id}
      data-resource-card=""
      data-selected={selected}
      className="absolute left-0 top-0 overflow-hidden rounded-xl border border-[var(--ui-line)] bg-[var(--ui-surface)] text-[var(--ui-ink)] shadow-sm data-[selected=true]:outline data-[selected=true]:outline-[var(--ui-accent)]"
      style={{
        transform: `translate(${element.x}px, ${element.y}px)`,
        width: element.width, height: element.height, zIndex: element.zIndex,
      }}
    >
      <div
        className="flex h-[54px] touch-none cursor-grab items-center gap-2.5 px-3 active:cursor-grabbing"
        onPointerDown={start}
        onPointerMove={move}
        onPointerUp={(event) => move(event, true)}
        onPointerCancel={(event) => move(event, true, true)}
        onLostPointerCapture={(event) => move(event, true, true)}
        onDoubleClick={(event) => event.stopPropagation()}
      >
        <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-[var(--ui-fill)] text-[var(--ui-accent)]">
          <Icon size={16} aria-hidden="true" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold" title={element.title}>{element.title}</p>
          <p className="truncate text-[11px] text-[var(--ui-muted)]">{formatResourceHost(element.url)}</p>
        </div>
        {canPlay && (
          <button
            type="button"
            className="app-control grid size-7 shrink-0 place-items-center rounded-md hover:bg-[var(--ui-fill)]"
            aria-expanded={expanded}
            aria-label={expanded ? `Collapse ${element.title}` : `Show player for ${element.title}`}
            title={expanded ? 'Collapse player' : 'Show player'}
            onClick={togglePlayer}
          >
            {expanded ? <ChevronDown className="rotate-180" size={15} /> : <Play size={14} />}
          </button>
        )}
        {url && (
          <button
            type="button"
            className="app-control grid size-7 shrink-0 place-items-center rounded-md text-[var(--ui-muted)] hover:bg-[var(--ui-fill)] hover:text-[var(--ui-ink)]"
            aria-label={`Open ${element.title} in browser`}
            title="Open in browser"
            onClick={() => void openExternalResourceUrl(resourceDestination(url, element.kind))}
          >
            <ExternalLink size={14} />
          </button>
        )}
      </div>
      {expanded && url && <ResourceEmbedPlayer url={url} title={element.title} height={playerHeight} />}
    </article>
  );
});
