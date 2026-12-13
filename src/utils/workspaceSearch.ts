import type { Notebook, TextElement } from '../types';
import type { SearchItem } from './fuzzySearch';

const textCache = new WeakMap<TextElement, string>();

function noteText(note: TextElement): string {
  const cached = textCache.get(note);
  if (cached !== undefined) return cached;
  const template = document.createElement('template');
  template.innerHTML = note.content.replace(/<(?:br\b[^>]*|\/(?:p|div|li|h[1-6]|tr|td|pre|blockquote))>/gi, '$& ');
  template.content.querySelectorAll('script, style').forEach((node) => node.remove());
  template.content.querySelectorAll('[data-latex]').forEach((node) => {
    const latex = node.getAttribute('data-latex');
    if (latex) node.textContent = ` ${latex} `;
  });
  const text = (template.content.textContent ?? '').replace(/\s+/g, ' ').trim();
  textCache.set(note, text);
  return text;
}

export function buildWorkspaceIndex(notebooks: Notebook[], activeNotebookId: string | null): SearchItem[] {
  const items: SearchItem[] = [];
  for (const notebook of notebooks) {
    const common = {
      notebookId: notebook.id,
      notebookName: notebook.name,
      isCurrentNotebook: notebook.id === activeNotebookId,
      isCurrentNotebookSection: false,
    };
    items.push({
      ...common, id: `notebook-${notebook.id}`, type: 'notebook', title: notebook.name,
      sectionCount: notebook.sections.length,
    });
    for (const section of notebook.sections) {
      const location = { ...common, sectionId: section.id, sectionName: section.name };
      items.push({
        ...location, id: `section-${notebook.id}-${section.id}`, type: 'section', title: section.name,
        isCurrentNotebookSection: common.isCurrentNotebook,
      });
      for (const element of section.elements) {
        const target = { ...location, id: `element-${section.id}-${element.id}`, elementId: element.id };
        if (element.type === 'text') {
          const text = noteText(element);
          if (text) items.push({
            ...target, type: 'note', title: text.length > 90 ? `${text.slice(0, 89)}…` : text,
            body: text.toLowerCase(),
          });
        } else if (element.type === 'pdf-page') {
          items.push({ ...target, type: 'document', title: `${element.pdfName} · Page ${element.pageNumber}` });
        } else if (element.type === 'image') {
          items.push({ ...target, type: 'document', title: element.name });
        } else if (element.type === 'audio') {
          items.push({ ...target, type: 'document', title: element.name, body: 'audio note voice memo' });
        }
      }
    }
  }
  return items;
}
