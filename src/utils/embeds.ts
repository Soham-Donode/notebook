import type { CanvasElement, EmbedElement, EmbedSource, Notebook, PageRegion, Section } from '../types';
import { getElementLabelPreview } from './links';
import { measureElementsBox } from './canvasGrouping';
import { formatAudioTime } from './audio';

export interface SourceLocation {
  notebook: Pick<Notebook, 'id' | 'name'>;
  section: Pick<Section, 'id' | 'name'>;
  element: CanvasElement;
}

export interface ResolvedEmbed {
  items: SourceLocation[];
  children: Map<string, ResolvedEmbed>;
  label: string;
  error?: string;
}

const bySection = new WeakMap<CanvasElement[], Map<string, CanvasElement>>();
function lookup(section: Section, id: string) {
  let map = bySection.get(section.elements);
  if (!map) {
    map = new Map(section.elements.map((el) => [el.id, el]));
    bySection.set(section.elements, map);
  }
  return map.get(id);
}

// Prefer the original location. A move preserves globally unique element IDs.
export function locateSource(books: Notebook[], source: EmbedSource, id: string): SourceLocation | undefined {
  const book = books.find((b) => b.id === source.notebookId && !b.trashedAt);
  const section = book?.sections.find((s) => s.id === source.sectionId && !s.trashedAt);
  const element = section && lookup(section, id);
  if (element && book && section) return { notebook: book, section, element };
  for (const notebook of books) {
    if (notebook.trashedAt) continue;
    for (const part of notebook.sections) {
      if (part.trashedAt) continue;
      const item = lookup(part, id);
      if (item) return { notebook, section: part, element: item };
    }
  }
}

export function resolveEmbed(books: Notebook[], embed: EmbedElement): ResolvedEmbed {
  const path = new Set<string>();
  let budget = 10000;
  function visit(card: EmbedElement): ResolvedEmbed {
    const result: ResolvedEmbed = { items: [], children: new Map(), label: 'Source unavailable' };
    if (path.has(card.id) || path.size >= 8) return { ...result, error: 'Circular or deeply nested embed' };
    path.add(card.id);
    const source = card.source;
    for (const id of source.elementIds) {
      if (--budget < 0) return { ...result, error: 'Selection too large' };
      const location = locateSource(books, source, id);
      if (!location) return { ...result, error: 'Source unavailable' };
      const el = location.element;
      if (el.type === 'embed') {
        const child = visit(el);
        if (child.error) return child;
        result.children.set(id, child);
      }
      // A mounted selector may outlive many store revisions. Retain only the
      // source element, never a full historical notebook or section array.
      const { notebook, section } = location;
      result.items.push({
        element: el,
        notebook: { id: notebook.id, name: notebook.name },
        section: { id: section.id, name: section.name },
      });
    }
    path.delete(card.id);
    const first = result.items[0];
    if (
      !first ||
      (source.region && first.element.type !== 'pdf-page') ||
      (source.seconds !== undefined && first.element.type !== 'audio')
    ) {
      return { ...result, error: 'Source unavailable' };
    }
    const title =
      result.items.length > 1
        ? result.items.length + ' items'
        : (result.children.get(first.element.id)?.label ?? getElementLabelPreview(first.element));
    result.label =
      first.section.name +
      ' › ' +
      title +
      (source.seconds !== undefined ? ' · ' + formatAudioTime(source.seconds) : '');
    return result;
  }
  return visit(embed);
}

export function sameResolution(a: ResolvedEmbed, b: ResolvedEmbed): boolean {
  return (
    a.label === b.label &&
    a.error === b.error &&
    a.items.length === b.items.length &&
    a.items.every(({ element, notebook, section }, i) => {
      const next = b.items[i];
      return (
        element === next.element &&
        notebook.id === next.notebook.id &&
        notebook.name === next.notebook.name &&
        section.id === next.section.id &&
        (element.type !== 'embed' || sameResolution(a.children.get(element.id)!, b.children.get(element.id)!))
      );
    })
  );
}

export function pageRegion(
  rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): PageRegion | null {
  if (!rect.width || !rect.height) return null;
  const unit = (n: number) => Math.min(1, Math.max(0, n));
  const x = unit((Math.min(x1, x2) - rect.left) / rect.width);
  const y = unit((Math.min(y1, y2) - rect.top) / rect.height);
  const width = unit((Math.max(x1, x2) - rect.left) / rect.width) - x;
  const height = unit((Math.max(y1, y2) - rect.top) / rect.height) - y;
  return width > 0 && height > 0 ? { x, y, width, height } : null;
}

/** Match the page image's object-fit: contain, including extreme aspect ratios. */
export function containedPage(page: PageRegion, aspect?: number): PageRegion {
  if (!aspect || aspect <= 0) return page;
  const width = Math.min(page.width, page.height * aspect);
  const height = Math.min(page.height, page.width / aspect);
  return { x: page.x + (page.width - width) / 2, y: page.y + (page.height - height) / 2, width, height };
}

export function projectRegion(page: PageRegion, region: PageRegion): PageRegion {
  return {
    x: page.x + region.x * page.width,
    y: page.y + region.y * page.height,
    width: region.width * page.width,
    height: region.height * page.height,
  };
}

export function makeEmbed(
  notebookId: string,
  sectionId: string,
  elements: CanvasElement[],
  detail: Pick<EmbedSource, 'region' | 'quote' | 'seconds' | 'pageAspect'> = {}
): EmbedElement {
  const bounds = measureElementsBox(elements)!;
  const box = detail.region ? projectRegion(containedPage(bounds, detail.pageAspect), detail.region) : bounds;
  const scale = Math.min(1, 440 / Math.max(1, box.width), 420 / Math.max(1, box.height));
  return {
    type: 'embed',
    id: crypto.randomUUID(),
    x: box.x,
    y: box.y,
    zIndex: 1000,
    width: Math.max(210, Math.round(box.width * scale)),
    height: Math.max(elements[0].type === 'text' ? 160 : 90, Math.round(box.height * scale) + 26),
    source: { notebookId, sectionId, elementIds: elements.map((el) => el.id), ...detail },
  };
}
