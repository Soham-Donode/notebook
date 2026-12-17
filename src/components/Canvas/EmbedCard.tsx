import { memo, useEffect, useMemo, useRef, useSyncExternalStore, type PointerEvent } from 'react';
import type { EmbedElement, Notebook } from '../../types';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import {
  getPaneSectionImperative,
  usePaneContext,
  usePaneUiSelector,
  getPaneViewportImperative,
} from '../Workspace/PaneContext';
import { makeIndependent, requestEmbed } from '../../utils/embedActions';
import { resolveEmbed, sameResolution, type ResolvedEmbed } from '../../utils/embeds';
import { mountEmbed } from '../../utils/exportPdf';
import { navigateToInternalLink } from '../../utils/linkNavigation';
import {
  applyLiveDragTransforms,
  clearLiveDragTransforms,
  prepareDragSelectionForElement,
  toggleElementSelectionAtScope,
} from '../../utils/elementActions';
import {
  getAudioPlaybackSnapshot,
  stopAudioPlayback,
  subscribeAudioPlayback,
  toggleAudioPlayback,
} from '../../utils/audioPlayback';
import { Link2, Pencil, Unlink2, Play, Pause } from '../Common/Icons';

function sourceSelector(card: EmbedElement) {
  let books: Notebook[] | undefined, previous: ResolvedEmbed | undefined;
  return (state: { notebooks: Notebook[] }) => {
    if (books === state.notebooks && previous) return previous;
    books = state.notebooks;
    const view = resolveEmbed(books, card);
    if (!previous || !sameResolution(previous, view)) previous = view;
    return previous;
  };
}

export const EmbedCard = memo(function EmbedCard({
  element,
  dark,
}: {
  element: EmbedElement;
  dark: boolean;
}) {
  const { paneId, tabId, notebookId, sectionId } = usePaneContext();
  const target = { paneId, tabId, notebookId, sectionId };
  const selected = usePaneUiSelector(
    (s) => s.selectedId === element.id || s.selectedIds.includes(element.id)
  );
  const view = useNotesStore(useMemo(() => sourceSelector(element), [element]));
  const preview = useRef<HTMLDivElement>(null);
  const gesture = useRef<{ x: number; y: number; ids: string[]; resize: boolean } | null>(null);
  const first = view.items[0];
  useEffect(() => {
    if (!preview.current || view.error) return;
    const render = mountEmbed(preview.current, element, view, dark);
    return render.release;
  }, [element, view, dark]);
  const open = (edit = false) => {
    if (first && !view.error)
      navigateToInternalLink(first.section.id, first.element.id, {
        region: element.source.region,
        pageAspect: element.source.pageAspect,
        edit,
      });
    else navigateToInternalLink(element.source.sectionId, element.source.elementIds[0]);
  };
  const start = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || useUiStore.getState().activeTool !== 'select') return;
    e.stopPropagation();
    const node = e.target as Element;
    if (node.closest('button') && !node.closest('[data-resize]')) return;
    if (e.shiftKey) return toggleElementSelectionAtScope(element, target);
    const ids = prepareDragSelectionForElement(element, target);
    e.currentTarget.setPointerCapture(e.pointerId);
    gesture.current = { x: e.clientX, y: e.clientY, ids, resize: !!node.closest('[data-resize]') };
  };
  const move = (e: PointerEvent<HTMLDivElement>, finish = false) => {
    const g = gesture.current;
    if (!g) return;
    const zoom = getPaneViewportImperative(paneId, tabId, notebookId, sectionId).zoom;
    const dx = (e.clientX - g.x) / zoom,
      dy = (e.clientY - g.y) / zoom;
    const cancel = e.type === 'pointercancel';
    if (finish) gesture.current = null;
    if (g.resize) {
      const width = Math.max(180, element.width + dx),
        height = Math.max(80, element.height + dy);
      e.currentTarget.style.width = (cancel ? element.width : width) + 'px';
      e.currentTarget.style.height = (cancel ? element.height : height) + 'px';
      if (finish && !cancel && (dx || dy))
        useNotesStore.getState().updateElement(element.id, { width, height }, true, target);
    } else {
      const all = getPaneSectionImperative(notebookId, sectionId)?.elements ?? [];
      const offsets = all.filter((el) => g.ids.includes(el.id) && !('isLocked' in el && el.isLocked));
      applyLiveDragTransforms(offsets, all, cancel ? 0 : dx, cancel ? 0 : dy, paneId);
      if (finish) clearLiveDragTransforms(offsets, paneId);
      if (finish && !cancel && (dx || dy)) useNotesStore.getState().moveElements(g.ids, dx, dy, true, target);
    }
  };
  return (
    <div
      data-element-id={element.id}
      className="live-embed group absolute left-0 top-0 select-none"
      data-selected={selected || undefined}
      data-dark={dark || undefined}
      style={{
        transform: 'translate(' + element.x + 'px,' + element.y + 'px)',
        width: element.width,
        height: element.height,
        zIndex: element.zIndex,
      }}
      onPointerDown={start}
      onPointerMove={(e) => move(e)}
      onPointerUp={(e) => move(e, true)}
      onPointerCancel={(e) => move(e, true)}
      onDoubleClick={(e) => {
        e.stopPropagation();
        if (!(e.target as Element).closest('button')) open();
      }}
    >
      {view.error ? (
        <div className="flex h-full flex-col items-center justify-center gap-2 text-xs">
          <strong>{view.error}</strong>
          <div className="flex flex-wrap justify-center gap-2">
            <button onClick={() => open()}>Locate Source</button>
            <button onClick={() => requestEmbed({ card: element, replaceAt: target })}>Relink</button>
            <button onClick={() => void useNotesStore.getState().deleteElement(element.id, target)}>
              Remove
            </button>
          </div>
        </div>
      ) : (
        <>
          <div
            ref={preview}
            inert
            className="pointer-events-none absolute inset-0 overflow-hidden rounded-lg"
          />
          <button
            className="embed-caption"
            title={first.notebook.name + ' / ' + view.label}
            onClick={() => open()}
          >
            <Link2 size={12} />
            <span className="truncate">{view.label}</span>
          </button>
          {first.element.type === 'audio' && view.items.length === 1 && (
            <AudioControl
              id={element.id}
              item={first.element}
              book={first.notebook.id}
              seconds={element.source.seconds ?? 0}
            />
          )}
          <div className="embed-controls app-material">
            <button title="Edit Original" aria-label="Edit Original" onClick={() => open(true)}>
              <Pencil size={14} />
            </button>
            <button
              title="Make independent copy"
              aria-label="Make independent copy"
              onClick={() => void makeIndependent(element, target)}
            >
              <Unlink2 size={14} />
            </button>
          </div>
        </>
      )}
      <button
        data-resize
        aria-label="Resize embed"
        className="embed-resize"
        onKeyDown={(e) => {
          if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) return;
          e.stopPropagation();
          e.preventDefault();
          useNotesStore.getState().updateElement(
            element.id,
            {
              width: Math.max(
                180,
                element.width + (e.key === 'ArrowRight' ? 12 : e.key === 'ArrowLeft' ? -12 : 0)
              ),
              height: Math.max(
                80,
                element.height + (e.key === 'ArrowDown' ? 12 : e.key === 'ArrowUp' ? -12 : 0)
              ),
            },
            true,
            target
          );
        }}
      />
    </div>
  );
});

function AudioControl({
  id,
  item,
  book,
  seconds,
}: {
  id: string;
  item: import('../../types').AudioElement;
  book: string;
  seconds: number;
}) {
  const state = useSyncExternalStore(subscribeAudioPlayback, getAudioPlaybackSnapshot);
  const playing = state.activeId === id && state.playing;
  useEffect(
    () => () => {
      if (getAudioPlaybackSnapshot().activeId === id) stopAudioPlayback();
    },
    [id, item.audioKey]
  );
  return (
    <button
      className="absolute bottom-7 right-2 rounded-full bg-[var(--ui-accent)] p-2 text-white"
      aria-label={playing ? 'Pause' : 'Play from timestamp'}
      onClick={async () => {
        await toggleAudioPlayback(id, item.audioKey, book, seconds);
      }}
    >
      {playing ? <Pause size={14} /> : <Play size={14} />}
    </button>
  );
}
