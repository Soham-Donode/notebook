import DOMPurify from 'dompurify';

/** The note editor supports text formatting, math, tables, and code blocks, not embedded media. */
export function sanitizedNoteContent(html: string): DocumentFragment {
  const fragment = DOMPurify.sanitize(html, {
    ALLOWED_TAGS: [
      'p', 'div', 'br', 'span', 'strong', 'b', 'em', 'i', 'u', 's', 'strike', 'del',
      'code', 'pre', 'blockquote', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
      'ul', 'ol', 'li', 'hr', 'a', 'mark', 'sub', 'sup', 'label', 'input',
      'table', 'thead', 'tbody', 'tr', 'th', 'td', 'colgroup', 'col',
    ],
    ALLOWED_ATTR: [
      'style', 'class', 'start', 'href', 'data-type', 'data-checked', 'data-latex',
      'data-internal-link', 'data-target-notebook-id', 'data-target-section-id',
      'data-target-element-id', 'data-link-label',
      'type', 'checked', 'colspan', 'rowspan', 'colwidth',
    ],
    ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|tel|notebook):|[^a-z]|[a-z+.-]+(?:[^a-z+.:-]|$))/i,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    RETURN_DOM_FRAGMENT: true,
  });
  for (const input of fragment.querySelectorAll('input')) {
    if (input.getAttribute('type') !== 'checkbox') input.remove();
    else input.disabled = true;
  }
  for (const node of fragment.querySelectorAll<HTMLElement>('[class]')) {
    if (node.tagName === 'CODE' && node.parentElement?.tagName === 'PRE') {
      const langClass = Array.from(node.classList).find((cls) => /^language-[a-z0-9_+-]+$/i.test(cls));
      node.removeAttribute('class');
      if (langClass) node.className = langClass;
    } else if (node.tagName === 'A' && node.getAttribute('data-internal-link') === 'true') {
      node.className = 'internal-link';
    } else {
      node.removeAttribute('class');
    }
  }
  for (const element of fragment.querySelectorAll<HTMLElement>('[style]')) {
    const { color, backgroundColor, fontFamily, fontSize, lineHeight, textAlign } = element.style;
    element.removeAttribute('style');
    Object.assign(element.style, { color, backgroundColor, fontFamily, fontSize, lineHeight, textAlign });
  }
  return fragment;
}
