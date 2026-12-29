import type { Notebook, TextElement, Section } from '../types';
import type { SearchItem } from './fuzzySearch';
import { getElementLabelPreview } from './links';

const textCache = new WeakMap<TextElement, string>();

function noteText(note: TextElement): string {
  const cached = textCache.get(note);
  if (cached !== undefined) return cached;
  const template = document.createElement('template');
  template.innerHTML = note.content.replace(
    /<(?:br\b[^>]*|\/(?:p|div|li|h[1-6]|tr|td|pre|blockquote))>/gi,
    '$& '
  );
  template.content.querySelectorAll('script, style').forEach((node) => node.remove());
  template.content.querySelectorAll('[data-latex]').forEach((node) => {
    const latex = node.getAttribute('data-latex');
    if (latex) node.textContent = ` ${latex} `;
  });
  const text = (template.content.textContent ?? '').replace(/\s+/g, ' ').trim();
  textCache.set(note, text);
  return text;
}

export interface SearchFilters {
  type: string;
  book: string;
  section: string;
}
export interface IndexDelta {
  put: SearchItem[];
  remove: string[];
}
export interface SectionMatch {
  elementId: string;
  count: number;
}
export interface SearchQuery {
  find?: boolean;
  query: string;
  filters: SearchFilters;
  active: string | null;
  token: number;
  limit?: number;
}

// Structural sharing in the store lets us skip untouched sections, including viewport writes.
export class WorkspaceIndex {
  private sections = new Map<string, { elements: Section['elements']; path: string; items: SearchItem[] }>();
  private rows = new Map<string, SearchItem>();
  private books = new Set<string>();

  sync(books: Notebook[]): IndexDelta {
    const nextBooks = new Set<string>();
    const seen = new Set<string>();
    const obsolete = new Set<string>();
    const put: SearchItem[] = [];
    const add = (item: SearchItem) => {
      const old = this.rows.get(item.id);
      if (item === old || (old && JSON.stringify(item) === JSON.stringify(old))) return;
      this.rows.set(item.id, item);
      put.push(item);
    };
    for (const book of books) {
      if (book.trashedAt) continue;
      nextBooks.add(book.id);
      const common = {
        notebookId: book.id,
        notebookName: book.name,
        isCurrentNotebook: false,
        isCurrentNotebookSection: false,
      };
      add({
        ...common,
        id: 'notebook-' + book.id,
        type: 'notebook',
        title: book.name,
        sectionCount: book.sections.length,
      });
      for (const section of book.sections) {
        if (section.trashedAt) continue;
        seen.add(section.id);
        const path = JSON.stringify([book.id, book.name, section.name]);
        const cached = this.sections.get(section.id);
        if (cached?.elements === section.elements && cached.path === path) continue;
        const location = { ...common, sectionId: section.id, sectionName: section.name };
        const items: SearchItem[] = [
          { ...location, id: 'section-' + section.id, type: 'section', title: section.name },
        ];
        for (const [i, el] of section.elements.entries()) {
          const previous = this.rows.get('element-' + el.id);
          if (previous && cached?.path === path && cached.elements[i] === el) {
            items.push(previous);
            continue;
          }
          const base = { ...location, id: 'element-' + el.id, elementId: el.id };
          if (el.type === 'text') {
            const text = noteText(el);
            if (text)
              items.push({
                ...base,
                type: 'note',
                title: text.length > 90 ? text.slice(0, 89) + '…' : text,
                body: text,
              });
          } else if (el.type === 'pdf-page') {
            items.push({ ...base, type: 'document', title: getElementLabelPreview(el), textKey: el.textKey });
          } else if (el.type === 'image' || el.type === 'audio') {
            items.push({ ...base, type: el.type, title: getElementLabelPreview(el) });
          } else if (el.type === 'resource') {
            items.push({ ...base, type: 'resource', title: el.title, body: `${el.title} ${el.url}` });
          } else if (el.type === 'embed') {
            items.push({
              ...base,
              type: 'embed',
              title: 'Live embed',
              body: el.source.quote,
              sources: el.source.elementIds,
              region: el.source.region,
            });
          } else if (el.type !== 'ink' && el.label) {
            items.push({ ...base, type: 'shape', title: el.label });
          }
        }
        if (cached) {
          const kept = new Set(items.map((item) => item.id));
          for (const old of cached.items) if (!kept.has(old.id)) obsolete.add(old.id);
        }
        this.sections.set(section.id, { elements: section.elements, path, items });
        items.forEach(add);
      }
    }
    for (const [id, cached] of this.sections) {
      if (seen.has(id)) continue;
      this.sections.delete(id);
      for (const old of cached.items) obsolete.add(old.id);
    }
    for (const id of this.books) if (!nextBooks.has(id)) obsolete.add('notebook-' + id);
    this.books = nextBooks;
    // Moves can remove and insert the same ID in either section order.
    for (const row of put) obsolete.delete(row.id);
    for (const id of obsolete) this.rows.delete(id);
    return { put, remove: [...obsolete] };
  }
}
