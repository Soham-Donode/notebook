import type { PdfPageTextLayer, PageRegion } from '../types';
import { searchAndRankItems, type SearchItem } from './fuzzySearch';
import type { IndexDelta, SearchQuery, SectionMatch } from './workspaceSearch';

export type IndexedPage = { text: string; spans: { start: number; x: number; y: number }[] };
export function indexPage(layer: PdfPageTextLayer): IndexedPage {
  let text = '';
  const spans: IndexedPage['spans'] = [];
  const ratio = (s: string, dim: number) => parseFloat(s) / (s.endsWith('%') ? 100 : dim);
  for (const span of layer.spans) {
    const value = span.t.replace(/\s+/g, ' ').trim();
    if (!value) continue;
    spans.push({ start: text.length, x: ratio(span.l, layer.width), y: ratio(span.top, layer.height) });
    text += value + ' ';
  }
  return { text: text.trimEnd(), spans };
}
function regionText(page: IndexedPage, region: PageRegion) {
  return page.spans
    .map((s, i) =>
      s.x >= region.x && s.x <= region.x + region.width && s.y >= region.y && s.y <= region.y + region.height
        ? page.text.slice(s.start, page.spans[i + 1]?.start)
        : ''
    )
    .join('');
}

export function snippet(text: string, query: string) {
  const start = text.toLowerCase().indexOf(query.toLowerCase());
  if (!query || start < 0) return;
  const end = start + query.length;
  return {
    before: (start > 40 ? '…' : '') + text.slice(Math.max(0, start - 40), start),
    match: text.slice(start, end),
    after: text.slice(end, end + 65) + (text.length > end + 65 ? '…' : ''),
  };
}

export class SearchEngine {
  readonly rows = new Map<string, SearchItem>();
  readonly pages = new Map<string, IndexedPage>();
  private indexed = new Map<string, { item: SearchItem; text: string; findText: string }>();
  private pageRows = new Map<string, Set<string>>();
  private dependents = new Map<string, Set<string>>();

  private invalidate(id: string) {
    const pending = [id],
      seen = new Set<string>();
    while (pending.length) {
      const key = pending.pop()!;
      if (seen.has(key)) continue;
      seen.add(key);
      this.indexed.delete(key);
      this.dependents.get(key)?.forEach((parent) => pending.push(parent));
    }
  }

  sync({ put, remove }: IndexDelta) {
    for (const id of [...remove, ...put.map((el) => el.id)]) {
      this.invalidate(id);
      for (const src of this.rows.get(id)?.sources ?? []) {
        const key = 'element-' + src;
        const set = this.dependents.get(key);
        set?.delete(id);
        if (!set?.size) this.dependents.delete(key);
      }
      const key = this.rows.get(id)?.textKey;
      if (key) {
        const ids = this.pageRows.get(key);
        ids?.delete(id);
        if (!ids?.size) this.pageRows.delete(key);
      }
      this.rows.delete(id);
    }
    for (const item of put) {
      this.rows.set(item.id, item);
      if (item.textKey) {
        if (!this.pageRows.has(item.textKey)) this.pageRows.set(item.textKey, new Set());
        this.pageRows.get(item.textKey)!.add(item.id);
      }
      for (const src of item.sources ?? []) {
        const key = 'element-' + src;
        if (!this.dependents.has(key)) this.dependents.set(key, new Set());
        this.dependents.get(key)!.add(item.id);
      }
    }
    const live = new Map<string, string>();
    for (const [key, ids] of this.pageRows) {
      const first = this.rows.get(ids.values().next().value!);
      if (first) live.set(key, first.notebookId);
    }
    for (const key of this.pages.keys()) if (!live.has(key)) this.pages.delete(key);
    return live;
  }

  setPage(key: string, page: IndexedPage) {
    this.pages.set(key, page);
    this.pageRows.get(key)?.forEach((id) => this.invalidate(id));
  }

  private prepare(row: SearchItem) {
    const old = this.indexed.get(row.id);
    if (old) return old;
    let title = row.title;
    const parts: string[] = [];
    // Workspace results include breadcrumbs and generated titles. Find counts
    // the displayed content once, even when the same note supplies its title.
    const content: string[] = [];
    const seen = new Set<string>();
    const visit = (item: SearchItem, depth: number, region?: PageRegion) => {
      const key = region ? item.id + JSON.stringify(region) : item.id;
      if (depth > 8 || seen.has(key) || seen.size >= 10000) return;
      seen.add(key);
      if (depth) {
        if (depth === 1 && seen.size === 2) title = 'Embed · ' + item.title;
        parts.push(item.notebookName, item.sectionName ?? '', item.title);
      }
      if (item.body) {
        parts.push(item.body);
        content.push(item.body);
      } else if (item.type === 'image' || item.type === 'audio' || item.type === 'shape') {
        content.push(item.title);
      }
      const page = item.textKey && this.pages.get(item.textKey);
      if (page) {
        const value = region ? regionText(page, region) : page.text;
        parts.push(value);
        content.push(value);
      }
      for (const id of item.sources ?? []) {
        const source = this.rows.get('element-' + id);
        if (source && !item.body) visit(source, depth + 1, item.region);
        else if (source) {
          title = 'Excerpt · ' + source.title;
          parts.push(source.title, source.sectionName ?? '', source.notebookName);
        }
      }
    };
    visit(row, 0);
    const text = parts.join(' ');
    const item = { ...row, title, body: text.toLowerCase() };
    const findText = content.length === 1 && content[0] === text
      ? item.body : content.join('\0').toLowerCase();
    const prepared = { item, text, findText };
    this.indexed.set(row.id, prepared);
    return prepared;
  }

  findInSection(sectionId: string, query: string): SectionMatch[] {
    const needle = query.trim().replace(/\s+/g, ' ').toLowerCase();
    const matches: SectionMatch[] = [];
    if (!sectionId || !needle) return matches;
    for (const row of this.rows.values()) {
      if (!row.elementId || row.sectionId !== sectionId) continue;
      const { findText, item } = this.prepare(row);
      let count = 0;
      for (let at = findText.indexOf(needle); at >= 0; at = findText.indexOf(needle, at + needle.length)) {
        count++;
      }
      // Also allow a page or an excerpt to be found by its source document.
      if (!count && (row.type === 'document' || row.type === 'embed') &&
          item.title.replace(/^(Embed|Excerpt) · /, '').toLowerCase().includes(needle)) count = 1;
      if (count) matches.push({ elementId: row.elementId, count });
    }
    return matches;
  }

  search({ query, filters, active, limit = 60 }: SearchQuery) {
    const items: SearchItem[] = [];
    for (const row of this.rows.values()) {
      if (
        (filters.book && filters.book !== row.notebookId) ||
        (filters.section && filters.section !== row.sectionId) ||
        (filters.type && filters.type !== row.type)
      )
        continue;
      if (
        !query.trim() &&
        !filters.type &&
        !filters.section &&
        row.type !== 'section' &&
        row.type !== 'notebook'
      )
        continue;
      const { item } = this.prepare(row);
      item.isCurrentNotebook = item.notebookId === active;
      item.isCurrentNotebookSection = item.isCurrentNotebook && item.type === 'section';
      items.push(item);
    }
    return searchAndRankItems(items, query)
      .slice(0, limit)
      .map((result) => {
        const { body: _, sources: __, ...item } = result.item;
        return {
          ...result,
          item: { ...item, snippet: snippet(this.indexed.get(item.id)!.text, query.trim()) },
        };
      });
  }
}
