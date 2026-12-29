import type { CanvasElement } from '../types';

export const INTERNAL_LINK_SCHEME = 'notebook://';

export interface ParsedInternalLinkRef {
  sectionId: string;
  elementId?: string;
}

export interface ExtractedInternalLink {
  targetNotebookId?: string;
  targetSectionId: string;
  targetElementId?: string;
  displayText: string;
  labelMode: 'auto' | 'custom';
  snippetBefore: string;
  snippetMatch: string;
  snippetAfter: string;
}

export function buildInternalLinkHref(sectionId: string, elementId?: string): string {
  const safeSec = encodeURIComponent(sectionId);
  if (elementId) {
    return `${INTERNAL_LINK_SCHEME}section/${safeSec}/${encodeURIComponent(elementId)}`;
  }
  return `${INTERNAL_LINK_SCHEME}section/${safeSec}`;
}

export function parseInternalLinkHref(href: string | null | undefined): ParsedInternalLinkRef | null {
  if (!href || typeof href !== 'string') return null;
  const trimmed = href.trim();
  if (!trimmed.startsWith(INTERNAL_LINK_SCHEME)) return null;
  const rest = trimmed.slice(INTERNAL_LINK_SCHEME.length).replace(/^\/+/, '');
  const parts = rest.split('/').filter(Boolean);
  if (parts[0] === 'section' && parts[1]) {
    try {
      return {
        sectionId: decodeURIComponent(parts[1]),
        ...(parts[2] ? { elementId: decodeURIComponent(parts[2]) } : {}),
      };
    } catch {
      return null;
    }
  }
  return null;
}

export function escapeHtmlAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function buildInternalLinkHtml(opts: {
  targetNotebookId?: string;
  targetSectionId: string;
  targetElementId?: string;
  displayText: string;
  labelMode?: 'auto' | 'custom';
}): string {
  const href = buildInternalLinkHref(opts.targetSectionId, opts.targetElementId);
  const labelMode = opts.labelMode ?? 'auto';
  const attrs = [
    'class="internal-link"',
    'data-internal-link="true"',
    `data-target-section-id="${escapeHtmlAttr(opts.targetSectionId)}"`,
    opts.targetNotebookId
      ? `data-target-notebook-id="${escapeHtmlAttr(opts.targetNotebookId)}"`
      : '',
    opts.targetElementId
      ? `data-target-element-id="${escapeHtmlAttr(opts.targetElementId)}"`
      : '',
    `data-link-label="${labelMode}"`,
    `href="${escapeHtmlAttr(href)}"`,
  ]
    .filter(Boolean)
    .join(' ');
  return `<a ${attrs}>${escapeHtmlText(opts.displayText)}</a>`;
}

function readAttr(attrs: string, name: string): string | undefined {
  const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'>]+))`, 'i');
  const m = re.exec(attrs);
  const raw = m?.[1] ?? m?.[2] ?? m?.[3];
  if (raw === undefined) return undefined;
  return raw
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export function htmlToPlainText(fragment: string): string {
  return fragment
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/(p|div|li|h[1-6]|blockquote|tr)>/gi, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/\s+/g, ' ');
}

function stripTagsToPlain(fragment: string): string {
  return htmlToPlainText(fragment);
}

const ANCHOR_RE = /<a\b([^>]*)>([\s\S]*?)<\/a>/gi;

/**
 * Extracts all internal links from TipTap note HTML along with contextual
 * surrounding plain-text snippets (without requiring a browser DOM).
 */
export function extractInternalLinksFromHtml(html: string): ExtractedInternalLink[] {
  if (!html || !html.includes('internal-link') && !html.includes('notebook://')) {
    return [];
  }

  const results: ExtractedInternalLink[] = [];
  ANCHOR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = ANCHOR_RE.exec(html)) !== null) {
    const attrs = match[1] ?? '';
    const innerHtml = match[2] ?? '';
    const isInternal = readAttr(attrs, 'data-internal-link') === 'true';
    const href = readAttr(attrs, 'href');
    const parsedHref = parseInternalLinkHref(href);
    const targetSectionId =
      readAttr(attrs, 'data-target-section-id') ?? parsedHref?.sectionId;

    if (!isInternal && !parsedHref) continue;
    if (!targetSectionId) continue;

    const targetElementId =
      readAttr(attrs, 'data-target-element-id') ?? parsedHref?.elementId;
    const targetNotebookId = readAttr(attrs, 'data-target-notebook-id');
    const rawLabelMode = readAttr(attrs, 'data-link-label');
    const labelMode: 'auto' | 'custom' = rawLabelMode === 'custom' ? 'custom' : 'auto';
    const displayText = stripTagsToPlain(innerHtml).trim();

    const beforePlain = stripTagsToPlain(html.slice(0, match.index)).trimStart();
    const afterPlain = stripTagsToPlain(html.slice(match.index + match[0].length)).trimEnd();

    const snippetBefore =
      beforePlain.length > 56 ? `…${beforePlain.slice(-56)}` : beforePlain;
    const snippetAfter =
      afterPlain.length > 56 ? `${afterPlain.slice(0, 56)}…` : afterPlain;

    results.push({
      ...(targetNotebookId ? { targetNotebookId } : {}),
      targetSectionId,
      ...(targetElementId ? { targetElementId } : {}),
      displayText: displayText || 'Untitled Section',
      labelMode,
      snippetBefore,
      snippetMatch: displayText || 'Untitled Section',
      snippetAfter,
    });
  }

  return results;
}

/**
 * Remaps target section and element IDs inside internal links when duplicating
 * or importing a `.notebook` archive.
 */
export function remapInternalLinksInHtml(
  html: string,
  sectionIdMap: ReadonlyMap<string, string>,
  elementIdMap?: ReadonlyMap<string, string>
): string {
  if (!html || (!html.includes('data-internal-link') && !html.includes('notebook://'))) {
    return html;
  }

  return html.replace(ANCHOR_RE, (full, attrs: string, inner: string) => {
    const isInternal = readAttr(attrs, 'data-internal-link') === 'true';
    const href = readAttr(attrs, 'href');
    const parsedHref = parseInternalLinkHref(href);
    const oldSectionId = readAttr(attrs, 'data-target-section-id') ?? parsedHref?.sectionId;
    if (!isInternal && !parsedHref) return full;
    if (!oldSectionId) return full;

    const newSectionId = sectionIdMap.get(oldSectionId) ?? oldSectionId;
    const oldElementId = readAttr(attrs, 'data-target-element-id') ?? parsedHref?.elementId;
    const newElementId = oldElementId
      ? elementIdMap?.get(oldElementId) ?? oldElementId
      : undefined;
    const targetNotebookId = readAttr(attrs, 'data-target-notebook-id');
    const labelMode = readAttr(attrs, 'data-link-label') === 'custom' ? 'custom' : 'auto';
    const displayText = stripTagsToPlain(inner).trim() || 'Untitled Section';

    return buildInternalLinkHtml({
      targetNotebookId,
      targetSectionId: newSectionId,
      targetElementId: newElementId,
      displayText,
      labelMode,
    });
  });
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Replaces the nth (0-based) unlinked whole-word occurrence of `targetName`
 * outside of HTML tags and `<a>...</a>` elements with `linkHtml`.
 */
export function replaceUnlinkedMentionInHtml(
  html: string,
  targetName: string,
  linkHtml: string,
  occurrenceIndex = 0
): { html: string; replaced: boolean } {
  const trimmed = targetName.trim();
  if (!html || !trimmed) return { html, replaced: false };

  const wordRe = new RegExp(`(?<![\\p{L}\\p{N}_])${escapeRegExp(trimmed)}(?![\\p{L}\\p{N}_])`, 'iu');
  // Split HTML into tags, anchor blocks, and text segments so we never mutate inside tags or links.
  const tokenRe = /(<a\b[^>]*>[\s\S]*?<\/a>|<[^>]+>)/gi;
  let result = '';
  let lastIndex = 0;
  let seen = 0;
  let replaced = false;
  let token: RegExpExecArray | null;

  const processTextSegment = (text: string): string => {
    if (replaced || !text) return text;
    let out = '';
    let cursor = 0;
    while (!replaced) {
      const slice = text.slice(cursor);
      const m = wordRe.exec(slice);
      if (!m) {
        out += slice;
        break;
      }
      if (seen === occurrenceIndex) {
        out += slice.slice(0, m.index) + linkHtml;
        cursor += m.index + m[0].length;
        out += text.slice(cursor);
        replaced = true;
        break;
      }
      seen += 1;
      out += slice.slice(0, m.index + m[0].length);
      cursor += m.index + m[0].length;
    }
    return out;
  };

  while ((token = tokenRe.exec(html)) !== null) {
    if (token.index > lastIndex) {
      result += processTextSegment(html.slice(lastIndex, token.index));
    }
    result += token[0];
    lastIndex = token.index + token[0].length;
  }
  if (lastIndex < html.length) {
    result += processTextSegment(html.slice(lastIndex));
  }

  return { html: result, replaced };
}

/** Human-readable preview label for any canvas element (used in deep-link autocomplete & backlinks). */
const notePreviews = new WeakMap<CanvasElement, string>();

export function getElementLabelPreview(element: CanvasElement): string {
  switch (element.type) {
    case 'text': {
      const old = notePreviews.get(element);
      if (old !== undefined) return old;
      const plain = htmlToPlainText(element.content).replace(/\s+/g, ' ').trim();
      const preview = plain ? (plain.length > 64 ? `${plain.slice(0, 64)}…` : plain) : 'Empty note';
      notePreviews.set(element, preview);
      return preview;
    }
    case 'pdf-page':
      return `${element.pdfName} · Page ${element.pageNumber}`;
    case 'image':
      return element.name || 'Image';
    case 'rect': {
      const kind = element.shapeKind ?? 'rectangle';
      const cap = kind.charAt(0).toUpperCase() + kind.slice(1);
      return element.label ? `${cap}: ${element.label}` : cap;
    }
    case 'arrow':
      return element.label ? `Arrow: ${element.label}` : 'Connector arrow';
    case 'ink':
      return 'Handwriting / Ink stroke';
    case 'embed':
      return element.source.quote?.slice(0, 64) || 'Live embed';
    case 'audio':
      return element.name || 'Audio note';
    case 'resource':
      return element.title || 'Resource';
  }
}
