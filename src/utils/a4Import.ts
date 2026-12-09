import type { A4PageMeta, PdfPageElement, Section } from '../types';
import {
  computeA4PageRects,
  getResolvedA4Config,
  getResolvedA4Pages,
} from './a4Pages';

/**
 * Places imported PDF / DOCX / PPTX page elements cleanly onto structured A4 pages,
 * creating A4 pages that preserve each imported page's orientation and aspect ratio.
 */
export function buildA4PagesForImportedDocument(
  section: Section,
  importedPages: PdfPageElement[]
): {
  nextPages: A4PageMeta[];
  placedElements: PdfPageElement[];
} {
  const existingPages = getResolvedA4Pages(section);
  const config = getResolvedA4Config(section);
  const reuseFirstEmptyPage = existingPages.length === 1 && section.elements.length === 0;

  const targetPageMetas: A4PageMeta[] = importedPages.map((page, index) => {
    const orientation = page.width > page.height * 1.05 ? 'landscape' : 'portrait';
    if (reuseFirstEmptyPage && index === 0) {
      return {
        ...existingPages[0],
        orientation,
      };
    }
    return {
      id: crypto.randomUUID(),
      orientation,
    };
  });

  const nextPages = reuseFirstEmptyPage
    ? targetPageMetas
    : [...existingPages, ...targetPageMetas];

  const startPageIndex = reuseFirstEmptyPage ? 0 : existingPages.length;
  const rects = computeA4PageRects(nextPages, config);

  const placedElements: PdfPageElement[] = importedPages.map((page, i) => {
    const rect = rects[startPageIndex + i];
    const availW = Math.max(40, rect.contentWidth);
    const availH = Math.max(40, rect.contentHeight);
    const scale = Math.min(availW / Math.max(1, page.width), availH / Math.max(1, page.height));
    const width = Math.max(40, Math.round(page.width * scale));
    const height = Math.max(40, Math.round(page.height * scale));
    const x = Math.round(rect.contentX + (availW - width) / 2);
    const y = Math.round(rect.contentY + (availH - height) / 2);

    return {
      ...page,
      x,
      y,
      width,
      height,
      isLocked: true,
    };
  });

  return { nextPages, placedElements };
}
