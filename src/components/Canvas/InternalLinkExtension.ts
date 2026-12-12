import { Mark, mergeAttributes } from '@tiptap/core';
import { buildInternalLinkHref, parseInternalLinkHref } from '../../utils/links';

export interface InternalLinkAttributes {
  targetNotebookId: string | null;
  targetSectionId: string | null;
  targetElementId: string | null;
  linkLabelMode: 'auto' | 'custom';
  href: string | null;
}

export const InternalLink = Mark.create({
  name: 'internalLink',
  priority: 1000,
  inclusive: false,

  addAttributes() {
    return {
      targetNotebookId: {
        default: null,
        parseHTML: (el) => el.getAttribute('data-target-notebook-id'),
        renderHTML: (attrs) =>
          attrs.targetNotebookId ? { 'data-target-notebook-id': String(attrs.targetNotebookId) } : {},
      },
      targetSectionId: {
        default: null,
        parseHTML: (el) =>
          el.getAttribute('data-target-section-id') ||
          parseInternalLinkHref(el.getAttribute('href'))?.sectionId ||
          null,
        renderHTML: (attrs) =>
          attrs.targetSectionId ? { 'data-target-section-id': String(attrs.targetSectionId) } : {},
      },
      targetElementId: {
        default: null,
        parseHTML: (el) =>
          el.getAttribute('data-target-element-id') ||
          parseInternalLinkHref(el.getAttribute('href'))?.elementId ||
          null,
        renderHTML: (attrs) =>
          attrs.targetElementId ? { 'data-target-element-id': String(attrs.targetElementId) } : {},
      },
      linkLabelMode: {
        default: 'auto',
        parseHTML: (el) => (el.getAttribute('data-link-label') === 'custom' ? 'custom' : 'auto'),
        renderHTML: (attrs) => ({
          'data-link-label': attrs.linkLabelMode === 'custom' ? 'custom' : 'auto',
        }),
      },
      href: {
        default: null,
        parseHTML: (el) => el.getAttribute('href'),
        renderHTML: (attrs) => ({
          href:
            attrs.href ||
            buildInternalLinkHref(
              String(attrs.targetSectionId || ''),
              attrs.targetElementId ? String(attrs.targetElementId) : undefined
            ),
        }),
      },
    };
  },

  parseHTML() {
    return [
      { tag: 'a[data-internal-link="true"]' },
      { tag: 'a[href^="notebook://"]' },
    ];
  },

  renderHTML({ HTMLAttributes }) {
    return [
      'a',
      mergeAttributes(HTMLAttributes, {
        class: 'internal-link',
        'data-internal-link': 'true',
      }),
      0,
    ];
  },
});
