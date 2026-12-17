import { useEffect, useRef, useState } from 'react';
import { useNotesStore } from '../store/useNotesStore';
import { getPageText } from '../store/imageStore';
import type { ScoredSearchItem } from '../utils/fuzzySearch';
import { WorkspaceIndex, type SearchFilters, type SectionMatch } from '../utils/workspaceSearch';

export function useWorkspaceSearch(
  open: boolean,
  query: string,
  active: string | null,
  filters: SearchFilters,
  find = false
) {
  const [response, setResponse] = useState<{
    results: ScoredSearchItem[];
    busy: boolean;
    find?: { sectionId: string; query: string; matches: SectionMatch[] };
  }>({
    results: [],
    busy: false,
  });
  const worker = useRef<Worker | null>(null);
  const serial = useRef(0);
  const syncPending = useRef<() => void>(undefined);
  useEffect(() => {
    const index = new WorkspaceIndex();
    const engine = new Worker(new URL('../utils/search.worker.ts', import.meta.url), { type: 'module' });
    worker.current = engine;
    let alive = true;
    engine.onmessage = async ({ data }) => {
      if (data.load) {
        const layer = await getPageText(data.load, data.book).catch(() => null);
        if (alive) engine.postMessage({ key: data.load, layer });
      } else if (data.token === serial.current) setResponse(data);
    };
    let timer: number | undefined;
    const sync = () => {
      const delta = index.sync(useNotesStore.getState().notebooks);
      if (delta.put.length || delta.remove.length) engine.postMessage({ delta });
    };
    syncPending.current = () => {
      if (timer === undefined) return;
      window.clearTimeout(timer);
      timer = undefined;
      sync();
    };
    sync();
    const unsubscribe = useNotesStore.subscribe((state, prev) => {
      if (state.notebooks === prev.notebooks) return;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => syncPending.current?.(), 100);
    });
    return () => {
      alive = false;
      window.clearTimeout(timer);
      unsubscribe();
      engine.terminate();
      worker.current = null;
      syncPending.current = undefined;
    };
  }, []);
  const { type, book, section } = filters;
  const [limit, setLimit] = useState(60);
  useEffect(() => setLimit(60), [open, query, active, type, book, section]);
  useEffect(() => {
    const token = ++serial.current;
    // Do not let Enter navigate to a previous query while a worker reply is pending.
    if (open) syncPending.current?.();
    if (open && limit === 60) setResponse({ results: [], busy: true });
    worker.current?.postMessage({
      request: open
        ? { find, query, active, filters: { type, book, section }, token, limit: limit + 1 }
        : undefined,
    });
  }, [open, query, active, type, book, section, limit, find]);
  return {
    ...response,
    results: response.results.slice(0, limit),
    hasMore: response.results.length > limit,
    loadMore: () => setLimit((n) => n + 60),
  };
}
