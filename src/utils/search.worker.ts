import { createStore, delMany, get, keys, set } from 'idb-keyval';
import type { PdfPageTextLayer } from '../types';
import { indexPage, SearchEngine, type IndexedPage } from './searchEngine';
import type { IndexDelta, SearchQuery } from './workspaceSearch';

const db = createStore('notebook-search-v1', 'pages');
const engine = new SearchEngine();
let live = new Map<string, string>();
let request: SearchQuery | undefined;
let busy = false;
let refresh: ReturnType<typeof setTimeout> | undefined;
const missing = new Set<string>();
const pending = new Set<string>();
let scanned = false;
function publish() {
  if (!request) return;
  if (request.find) {
    const { token, filters, query } = request;
    self.postMessage({ token, busy, results: [], find: {
      sectionId: filters.section, query, matches: engine.findInSection(filters.section, query),
    } });
  } else self.postMessage({ token: request.token, results: engine.search(request), busy });
}
function schedule() {
  if (!request || refresh) return;
  refresh = setTimeout(() => {
    refresh = undefined;
    publish();
  }, 120);
}

// Only one cold sidecar read at a time. A key identifies immutable attachment bytes.
async function next() {
  if (busy) return;
  busy = true;
  for (const key of pending) {
    pending.delete(key);
    const book = live.get(key);
    if (!book || engine.pages.has(key) || missing.has(key)) continue;
    const page = await get<IndexedPage>(key, db).catch(() => undefined);
    if (!live.has(key)) continue;
    if (page) {
      engine.setPage(key, page);
      schedule();
      continue;
    }
    self.postMessage({ load: key, book });
    return;
  }
  busy = false;
  publish();
}
self.onmessage = (
  event: MessageEvent<{ delta?: IndexDelta; request?: SearchQuery; key?: string; layer?: PdfPageTextLayer }>
) => {
  const { delta, request: query, key, layer } = event.data;
  if (delta) {
    const old = live;
    live = engine.sync(delta);
    for (const key of live.keys()) if (!old.has(key)) pending.add(key);
    const removed = [...old.keys()].filter((key) => !live.has(key));
    for (const key of removed) {
      pending.delete(key);
      missing.delete(key);
    }
    if (!scanned) {
      scanned = true;
      void keys<string>(db)
        .then((ids) =>
          delMany(
            ids.filter((id) => !live.has(id)),
            db
          )
        )
        .catch(() => {});
    } else if (removed.length) void delMany(removed, db).catch(() => {});
    if (pending.size) void next();
    schedule();
  } else if (key) {
    if (live.has(key)) {
      if (layer) {
        const page = indexPage(layer);
        engine.setPage(key, page);
        void set(key, page, db).catch(() => {});
        schedule();
      } else missing.add(key);
    }
    busy = false;
    void next();
  } else {
    request = query;
    publish();
  }
};
