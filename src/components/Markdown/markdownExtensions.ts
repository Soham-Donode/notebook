import { mergeAttributes, Node, type AnyExtension, type JSONContent } from '@tiptap/core';
import StarterKit from '@tiptap/starter-kit';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import Highlight from '@tiptap/extension-highlight';
import Subscript from '@tiptap/extension-subscript';
import Superscript from '@tiptap/extension-superscript';
import Image from '@tiptap/extension-image';
import { Details, DetailsContent, DetailsSummary } from '@tiptap/extension-details';
import { TableKit } from '@tiptap/extension-table';
import { TextStyleKit } from '@tiptap/extension-text-style';
import { TaskItem, TaskList } from '@tiptap/extension-list';
import { Placeholder } from '@tiptap/extensions';
import { Markdown } from '@tiptap/markdown';
import { ReactNodeViewRenderer } from '@tiptap/react';
import { lowlight } from '../../utils/codeHighlight';
import { buildInternalLinkHref, parseInternalLinkHref } from '../../utils/links';
import { BlockMath, InlineMath } from '../Canvas/MathExtension';
import { InternalLink } from '../Canvas/InternalLinkExtension';
import { MarkdownCodeBlockView } from './MarkdownCodeBlockView';
import { MarkdownCalloutView } from './MarkdownCalloutView';

export type CalloutTone = 'note' | 'tip' | 'important' | 'warning' | 'caution';

export const CALLOUT_META: Record<CalloutTone, { label: string; token: string }> = {
  note: { label: 'Note', token: 'NOTE' },
  tip: { label: 'Tip', token: 'TIP' },
  important: { label: 'Important', token: 'IMPORTANT' },
  warning: { label: 'Warning', token: 'WARNING' },
  caution: { label: 'Caution', token: 'CAUTION' },
};

const CALLOUT_TONES: CalloutTone[] = ['note', 'tip', 'important', 'warning', 'caution'];

function normalizeCalloutTone(raw?: unknown): CalloutTone {
  const value = typeof raw === 'string' ? raw.toLowerCase() : '';
  return CALLOUT_TONES.includes(value as CalloutTone) ? (value as CalloutTone) : 'note';
}

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    callout: {
      setCallout: (tone?: CalloutTone) => ReturnType;
      toggleCallout: (tone?: CalloutTone) => ReturnType;
      setCalloutTone: (tone: CalloutTone) => ReturnType;
    };
  }
}

/**
 * Notion-style Callout block that serializes purely as GitHub/Obsidian Alert blockquotes:
 * ```md
 * > [!NOTE]
 * > Your callout text here.
 * ```
 */
export const MarkdownCallout = Node.create({
  name: 'callout',
  group: 'block',
  content: 'block+',
  defining: true,

  addAttributes() {
    return {
      tone: {
        default: 'note' as CalloutTone,
        parseHTML: (el) => normalizeCalloutTone(el.getAttribute('data-callout')),
        renderHTML: (attrs) => ({
          'data-callout': normalizeCalloutTone(attrs.tone),
        }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-callout]' }];
  },

  renderHTML({ HTMLAttributes }) {
    const tone = normalizeCalloutTone(HTMLAttributes['data-callout']);
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        class: `md-callout md-callout-${tone}`,
        'data-callout': tone,
        'data-callout-label': CALLOUT_META[tone].label,
      }),
      0,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MarkdownCalloutView);
  },

  addCommands() {
    return {
      setCallout:
        (tone = 'note') =>
        ({ commands }) =>
          commands.insertContent({
            type: this.name,
            attrs: { tone: normalizeCalloutTone(tone) },
            content: [{ type: 'paragraph' }],
          }),
      toggleCallout:
        (tone = 'note') =>
        ({ commands }) =>
          commands.toggleWrap(this.name, { tone: normalizeCalloutTone(tone) }),
      setCalloutTone:
        (tone) =>
        ({ commands }) =>
          commands.updateAttributes(this.name, { tone: normalizeCalloutTone(tone) }),
    };
  },

  markdownTokenName: 'callout',

  markdownTokenizer: {
    name: 'callout',
    level: 'block',
    start: (src: string) => src.search(/^>[ \t]*\[!(?:NOTE|TIP|IMPORTANT|WARNING|CAUTION)\]/im),
    tokenize(src: string, _tokens: unknown, lexer: any) {
      const match = /^>[ \t]*\[!(NOTE|TIP|IMPORTANT|WARNING|CAUTION)\][ \t]*\r?\n?((?:>.*(?:\r?\n|$))*)/i.exec(src);
      if (!match) return undefined;
      const tone = normalizeCalloutTone(match[1]);
      const bodyRaw = (match[2] ?? '')
        .split(/\r?\n/)
        .map((line) => line.replace(/^>[ \t]?/, ''))
        .join('\n')
        .trim();
      const tokens = bodyRaw ? lexer.blockTokens(bodyRaw) : [{ type: 'paragraph', raw: '', text: '', tokens: [] }];
      return {
        type: 'callout',
        raw: match[0],
        tone,
        tokens,
      };
    },
  },

  parseMarkdown: (token: any, h: any) => {
    const content = h.parseChildren(token.tokens ?? []);
    return h.createNode(
      'callout',
      { tone: normalizeCalloutTone(token.tone) },
      content.length > 0 ? content : [h.createNode('paragraph')]
    );
  },

  renderMarkdown: (node: JSONContent, h: any) => {
    const tone = normalizeCalloutTone(node.attrs?.tone);
    const label = CALLOUT_META[tone].token;
    const body = h.renderChildren(node.content ?? [], '\n\n').trim();
    if (!body) return `> [!${label}]\n> `;
    const quoted = body
      .split('\n')
      .map((line: string) => (line ? `> ${line}` : '>'))
      .join('\n');
    return `> [!${label}]\n${quoted}`;
  },
});

/**
 * Collapsible Toggle block backed by `@tiptap/extension-details`, serialized purely as
 * clean HTML `<details><summary>...</summary>...</details>` inside the single `.md` file.
 */
export const MarkdownDetails = Details.extend({
  markdownTokenName: 'detailsBlock',

  markdownTokenizer: {
    name: 'detailsBlock',
    level: 'block',
    start: (src: string) => src.search(/^<details(?:\s[^>]*)?>/im),
    tokenize(src: string, _tokens: unknown, lexer: any) {
      const match = /^<details(?:\s[^>]*)?>[ \t]*\r?\n?\s*<summary>([\s\S]*?)<\/summary>[ \t]*\r?\n?([\s\S]*?)<\/details>[ \t]*(?:\r?\n+|$)/i.exec(src);
      if (!match) return undefined;
      const summary = (match[1] ?? '').trim();
      const bodyRaw = (match[2] ?? '').trim();
      const bodyTokens = bodyRaw ? lexer.blockTokens(bodyRaw) : [];
      return {
        type: 'detailsBlock',
        raw: match[0],
        summary,
        tokens: bodyTokens,
      };
    },
  },

  parseMarkdown: (token: any, h: any) => {
    const summaryText = typeof token.summary === 'string' && token.summary.trim()
      ? token.summary.trim()
      : 'Toggle';
    const bodyNodes = h.parseChildren(token.tokens ?? []);
    return h.createNode('details', undefined, [
      h.createNode('detailsSummary', undefined, [{ type: 'text', text: summaryText }]),
      h.createNode('detailsContent', undefined, bodyNodes.length > 0 ? bodyNodes : [h.createNode('paragraph')]),
    ]);
  },

  renderMarkdown: (node: JSONContent, h: any) => {
    const children = node.content ?? [];
    const summaryNode = children.find((c) => c.type === 'detailsSummary');
    const contentNode = children.find((c) => c.type === 'detailsContent');
    const summary = summaryNode ? h.renderChildren(summaryNode.content ?? []).trim() : 'Toggle';
    const body = contentNode ? h.renderChildren(contentNode.content ?? [], '\n\n').trim() : '';
    return body
      ? `<details>\n<summary>${summary || 'Toggle'}</summary>\n\n${body}\n</details>`
      : `<details>\n<summary>${summary || 'Toggle'}</summary>\n\n</details>`;
  },
});

export const MarkdownDetailsSummary = DetailsSummary;
export const MarkdownDetailsContent = DetailsContent;

/** Extends existing InlineMath with native `@tiptap/markdown` round-trip support for `$...$`. */
export const MarkdownInlineMath = InlineMath.extend({
  markdownTokenName: 'inlineMath',

  markdownTokenizer: {
    name: 'inlineMath',
    level: 'inline',
    start: (src: string) => src.indexOf('$'),
    tokenize(src: string) {
      if (src.startsWith('$$')) return undefined;
      const match = /^\$([^\s$\n][^$\n]*?[^\s$\n]|[^\s$\n\d])\$/i.exec(src);
      if (!match) return undefined;
      const latex = (match[1] ?? '').trim();
      // Skip currency-like patterns such as "$50"
      if (!latex || /^\d+(?:[.,]\d+)?$/.test(latex)) return undefined;
      return {
        type: 'inlineMath',
        raw: match[0],
        latex,
      };
    },
  },

  parseMarkdown: (token: any, h: any) =>
    h.createNode('inlineMath', { latex: typeof token.latex === 'string' ? token.latex : '' }),

  renderMarkdown: (node: JSONContent) => {
    const latex = String(node.attrs?.latex ?? '').trim();
    return latex ? `$${latex}$` : '';
  },
});

/** Extends existing BlockMath with native `@tiptap/markdown` round-trip support for `$$...$$`. */
export const MarkdownBlockMath = BlockMath.extend({
  markdownTokenName: 'blockMath',

  markdownTokenizer: {
    name: 'blockMath',
    level: 'block',
    start: (src: string) => src.indexOf('$$'),
    tokenize(src: string) {
      const match = /^\$\$[ \t]*\r?\n?([\s\S]+?)\r?\n?[ \t]*\$\$(?:[ \t]*\r?\n+|$)/.exec(src);
      if (!match) return undefined;
      return {
        type: 'blockMath',
        raw: match[0],
        latex: (match[1] ?? '').trim(),
      };
    },
  },

  parseMarkdown: (token: any, h: any) =>
    h.createNode('blockMath', { latex: typeof token.latex === 'string' ? token.latex : '' }),

  renderMarkdown: (node: JSONContent) => {
    const latex = String(node.attrs?.latex ?? '').trim();
    return latex ? `$$\n${latex}\n$$` : '$$\n\n$$';
  },
});

/**
 * Extends existing InternalLink (`notebook://section/...`) with native Markdown serialization
 * so wiki links between Canvas, A4 Pages, and Markdown docs stay 100% pure Markdown.
 */
export const MarkdownInternalLink = InternalLink.extend({
  markdownTokenName: 'internalLink',

  markdownTokenizer: {
    name: 'internalLink',
    level: 'inline',
    start: (src: string) => src.indexOf('['),
    tokenize(src: string) {
      const match = /^\[([^\]\n]+)\]\((notebook:\/\/[^\s)]+)\)/.exec(src);
      if (!match) return undefined;
      const label = match[1] ?? '';
      const href = match[2] ?? '';
      const parsed = parseInternalLinkHref(href);
      if (!parsed) return undefined;
      return {
        type: 'internalLink',
        raw: match[0],
        text: label,
        href,
        targetSectionId: parsed.sectionId,
        targetElementId: parsed.elementId ?? null,
      };
    },
  },

  parseMarkdown: (token: any, h: any) =>
    h.applyMark(
      'internalLink',
      [{ type: 'text', text: String(token.text ?? '') }],
      {
        href: String(token.href ?? ''),
        targetSectionId: token.targetSectionId ?? null,
        targetElementId: token.targetElementId ?? null,
        linkLabelMode: 'custom',
      }
    ),

  renderMarkdown: (node: JSONContent, h: any) => {
    const attrs = node.attrs ?? {};
    const href =
      typeof attrs.href === 'string' && attrs.href
        ? attrs.href
        : buildInternalLinkHref(
            String(attrs.targetSectionId ?? ''),
            attrs.targetElementId ? String(attrs.targetElementId) : undefined
          );
    const label = h.renderChildren(node);
    return `[${label}](${href})`;
  },
});

export const MarkdownSubscript = Subscript.extend({
  markdownTokenName: 'subHtml',
  markdownTokenizer: {
    name: 'subHtml',
    level: 'inline',
    start: (src: string) => src.indexOf('<sub>'),
    tokenize(src: string, _tokens: unknown, lexer: any) {
      const match = /^<sub>([\s\S]+?)<\/sub>/i.exec(src);
      if (!match) return undefined;
      return { type: 'subHtml', raw: match[0], tokens: lexer.inlineTokens(match[1]) };
    },
  },
  parseMarkdown: (token: any, h: any) => h.applyMark('subscript', h.parseInline(token.tokens ?? [])),
  renderMarkdown: (node: JSONContent, h: any) => `<sub>${h.renderChildren(node)}</sub>`,
});

export const MarkdownSuperscript = Superscript.extend({
  markdownTokenName: 'supHtml',
  markdownTokenizer: {
    name: 'supHtml',
    level: 'inline',
    start: (src: string) => src.indexOf('<sup>'),
    tokenize(src: string, _tokens: unknown, lexer: any) {
      const match = /^<sup>([\s\S]+?)<\/sup>/i.exec(src);
      if (!match) return undefined;
      return { type: 'supHtml', raw: match[0], tokens: lexer.inlineTokens(match[1]) };
    },
  },
  parseMarkdown: (token: any, h: any) => h.applyMark('superscript', h.parseInline(token.tokens ?? [])),
  renderMarkdown: (node: JSONContent, h: any) => `<sup>${h.renderChildren(node)}</sup>`,
});

export const MarkdownCodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(MarkdownCodeBlockView);
  },
}).configure({
  lowlight,
  defaultLanguage: null,
});

export function createMarkdownExtensions(): AnyExtension[] {
  return [
    StarterKit.configure({
      codeBlock: false,
      heading: { levels: [1, 2, 3, 4, 5, 6] },
      link: {
        openOnClick: false,
        autolink: true,
        HTMLAttributes: {
          rel: 'noopener noreferrer nofollow',
        },
      },
      dropcursor: {
        color: 'var(--ui-accent)',
        width: 2,
      },
    }),
    Markdown.configure({
      indentation: { style: 'space', size: 2 },
      markedOptions: {
        gfm: true,
        breaks: false,
      },
    }),
    MarkdownCodeBlock,
    TableKit.configure({
      table: { resizable: true },
    }),
    TaskList,
    TaskItem.configure({ nested: true }),
    MarkdownDetails.configure({
      persist: true,
      HTMLAttributes: { class: 'md-details' },
    }),
    MarkdownDetailsSummary.configure({
      HTMLAttributes: { class: 'md-details-summary' },
    }),
    MarkdownDetailsContent.configure({
      HTMLAttributes: { class: 'md-details-content' },
    }),
    MarkdownCallout,
    MarkdownInlineMath,
    MarkdownBlockMath,
    MarkdownInternalLink,
    Highlight.configure({ multicolor: true }),
    MarkdownSubscript,
    MarkdownSuperscript,
    TextStyleKit,
    Image.configure({
      allowBase64: false,
      HTMLAttributes: {
        class: 'md-image',
      },
    }),
    Placeholder.configure({
      placeholder: ({ node, editor }) => {
        if (node.type.name === 'heading') {
          return node.attrs.level === 1 ? 'Title' : 'Heading';
        }
        if (node.type.name === 'detailsSummary') {
          return 'Disclosure title';
        }
        if (editor.isEmpty) {
          return 'Start writing, or type / to insert a block…';
        }
        return 'Type / for commands…';
      },
      includeChildren: false,
      showOnlyCurrent: true,
    }),
  ];
}
