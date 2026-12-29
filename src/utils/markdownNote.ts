import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkMath from 'remark-math';
import remarkRehype from 'remark-rehype';
import { detectCodeLanguage, looksLikeRawCode, resolveHighlightLanguage } from './codeHighlight';
import { plainTextToHtml } from './plainText';

interface HastNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: Record<string, unknown>;
  children?: HastNode[];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function getClassList(props?: Record<string, unknown>): string[] {
  const raw = props?.className;
  if (Array.isArray(raw)) return raw.filter((v): v is string => typeof v === 'string');
  if (typeof raw === 'string') return raw.split(/\s+/).filter(Boolean);
  return [];
}

function extractText(node: HastNode): string {
  if (node.type === 'text') return node.value ?? '';
  if (!Array.isArray(node.children)) return '';
  return node.children.map(extractText).join('');
}

function hastChildrenToHtml(nodes: HastNode[] = []): string {
  return nodes.map(hastToTipTapHtml).join('');
}

function hastToTipTapHtml(node: HastNode): string {
  if (node.type === 'root') {
    return hastChildrenToHtml(node.children);
  }
  if (node.type === 'text') {
    return escapeHtml(node.value ?? '');
  }
  if (node.type !== 'element' || !node.tagName) {
    return '';
  }

  const tag = node.tagName.toLowerCase();
  const classes = getClassList(node.properties);
  const children = node.children ?? [];

  // Display LaTeX math from remark-math -> TipTap BlockMath node
  if (tag === 'pre') {
    const codeChild = children.find((c) => c.type === 'element' && c.tagName === 'code');
    if (codeChild) {
      const codeClasses = getClassList(codeChild.properties);
      const rawCode = extractText(codeChild).replace(/\n$/, '');
      if (codeClasses.includes('math-display')) {
        return `<div data-type="block-math" data-latex="${escapeHtml(rawCode.trim())}"></div>`;
      }
      const langClass = codeClasses.find((cls) => cls.startsWith('language-'));
      const resolved = resolveHighlightLanguage(langClass) ?? detectCodeLanguage(rawCode);
      const classAttr = resolved ? ` class="language-${escapeHtml(resolved)}"` : '';
      return `<pre><code${classAttr}>${escapeHtml(rawCode)}</code></pre>`;
    }
  }

  // Inline LaTeX math from remark-math -> TipTap InlineMath node
  if (tag === 'code' && classes.includes('math-inline')) {
    const latex = extractText(node).trim();
    return `<span data-type="inline-math" data-latex="${escapeHtml(latex)}"></span>`;
  }

  // GFM Task lists -> TipTap TaskList / TaskItem nodes
  if (tag === 'ul' && classes.includes('contains-task-list')) {
    return `<ul data-type="taskList">${hastChildrenToHtml(children)}</ul>`;
  }
  if (tag === 'li' && classes.includes('task-list-item')) {
    let checked = false;
    const filtered: HastNode[] = [];
    for (const child of children) {
      if (child.type === 'element' && child.tagName === 'input') {
        checked = Boolean(child.properties?.checked);
        continue;
      }
      if (child.type === 'element' && child.tagName === 'p' && Array.isArray(child.children)) {
        const inner = child.children.filter((grand) => {
          if (grand.type === 'element' && grand.tagName === 'input') {
            checked = Boolean(grand.properties?.checked);
            return false;
          }
          return true;
        });
        filtered.push({ ...child, children: inner });
        continue;
      }
      filtered.push(child);
    }
    const innerHtml = hastChildrenToHtml(filtered).trim();
    const contentHtml = innerHtml.startsWith('<p>') ? innerHtml : `<p>${innerHtml}</p>`;
    return `<li data-type="taskItem" data-checked="${checked ? 'true' : 'false'}">${contentHtml}</li>`;
  }

  // Headings capped to H1-H3 to match StarterKit configuration
  if (tag === 'h4' || tag === 'h5' || tag === 'h6') {
    return `<h3>${hastChildrenToHtml(children)}</h3>`;
  }

  if (tag === 'del') {
    return `<s>${hastChildrenToHtml(children)}</s>`;
  }

  if (tag === 'a') {
    const href = typeof node.properties?.href === 'string' ? node.properties.href : '';
    if (/^(?:https?:|mailto:)/i.test(href)) {
      return `<a href="${escapeHtml(href)}">${hastChildrenToHtml(children)}</a>`;
    }
    return hastChildrenToHtml(children);
  }

  if (tag === 'td' || tag === 'th') {
    const inner = hastChildrenToHtml(children).trim();
    const cellBody = /^<(?:p|ul|ol|pre|blockquote|h[1-6]|div)\b/i.test(inner) ? inner : `<p>${inner}</p>`;
    return `<${tag}>${cellBody}</${tag}>`;
  }

  if (tag === 'br' || tag === 'hr') {
    return `<${tag}>`;
  }

  if (tag === 'img') {
    const alt = typeof node.properties?.alt === 'string' ? node.properties.alt : '';
    return alt ? escapeHtml(alt) : '';
  }

  const allowedTags = new Set([
    'p', 'strong', 'b', 'em', 'i', 'u', 's', 'code', 'blockquote',
    'h1', 'h2', 'h3', 'ul', 'ol', 'li', 'table', 'thead', 'tbody', 'tr',
  ]);
  if (!allowedTags.has(tag)) {
    return hastChildrenToHtml(children);
  }

  return `<${tag}>${hastChildrenToHtml(children)}</${tag}>`;
}

/**
 * Converts LaTeX delimiters (`\[...\]`, `\(...\)`, and standalone `\begin{...}...\end{...}`)
 * into `$...$` / `$$...$$` outside of Markdown code fences and inline code spans.
 */
export function normalizeLatexDelimiters(input: string): string {
  const parts = input.split(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]+`)/g);
  return parts
    .map((segment, index) => {
      // Odd indices are code blocks/inline code — leave verbatim.
      if (index % 2 === 1) return segment;

      let out = segment;
      out = out.replace(/\\\[([\s\S]+?)\\\]/g, (_m, expr: string) => `\n$$\n${expr.trim()}\n$$\n`);
      out = out.replace(/\\\((.+?)\\\)/g, (_m, expr: string) => `$${expr.trim()}$`);
      out = out.replace(
        /(^|\n)[ \t]*(\\begin\{(equation\*?|align\*?|gather\*?|multline\*?|cases|pmatrix|bmatrix|matrix|eqnarray\*?)\}[\s\S]*?\\end\{\3\})[ \t]*(?=\n|$)/g,
        (_m, prefix: string, env: string) => `${prefix}\n$$\n${env.trim()}\n$$\n`
      );
      return out;
    })
    .join('');
}

const markdownProcessor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath)
  .use(remarkRehype);

/** Parses Markdown + GFM + LaTeX into TipTap-ready HTML. */
export function markdownToNoteHtml(markdown: string): string {
  const normalized = normalizeLatexDelimiters(markdown.replace(/\r\n/g, '\n'));
  const mdast = markdownProcessor.parse(normalized);
  const hast = markdownProcessor.runSync(mdast) as unknown as HastNode;
  const html = hastToTipTapHtml(hast).trim();
  return html || '<p></p>';
}

/** Detects explicit Markdown or LaTeX constructs in plain clipboard text. */
export function looksLikeMarkdownOrLatex(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;

  // Fenced code blocks
  if (/^(?:```|~~~)/m.test(trimmed)) return true;
  // Headings, lists, blockquotes, horizontal rules, or task lists
  if (/^(?:#{1,6}\s+\S|[-*+]\s+\[[ xX]\]\s+|[-*+]\s+\S|\d+\.\s+\S|>\s+\S|(?:[-*_]\s*){3,}$)/m.test(trimmed)) {
    return true;
  }
  // Markdown tables
  if (/\|.*\|\s*\n\s*\|[-:| ]+\|/m.test(trimmed)) return true;
  // Inline markdown formatting (bold, strike, inline code, links)
  if (/(?:\*\*[^*\n]+\*\*|~~[^~\n]+~~|`[^`\n]+`|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/.test(trimmed)) {
    return true;
  }
  // Display math ($$...$$, \[...\], \begin{...})
  if (/\$\$[\s\S]+?\$\$|\\\[[\s\S]+?\\\]|\\begin\{(?:equation\*?|align\*?|gather\*?|multline\*?|cases|pmatrix|bmatrix|matrix)\}/.test(trimmed)) {
    return true;
  }
  // Inline LaTeX ($...$ or \(...\)), avoiding simple prices like "$10 and $20"
  if (/\\\(.+?\\\)/.test(trimmed)) return true;
  const inlineDollar = /(?:^|[^$\\])\$([^\s$\n][^$\n]*?[^\s$\n]|[^\s$\n\d])\$(?!\d)/.exec(trimmed);
  if (inlineDollar) {
    const inner = inlineDollar[1];
    if (/[\\^_{}=+\-*/()<>]|[a-zA-Z]/.test(inner)) return true;
  }
  return false;
}

/**
 * Checks whether clipboard HTML looks like a styled wrapper emitted by code editors
 * (VS Code, JetBrains, Terminal) rather than genuine semantic rich text.
 */
export function isCodeEditorClipboardHtml(html: string): boolean {
  if (!html) return false;
  if (/vscode|JetBrains|hljs|prism/i.test(html)) return true;
  if (!/<(?:h[1-6]|ul|ol|table|blockquote|strong|em|b|i|a)\b/i.test(html) && /font-family\s*:[^;]*(?:monospace|Menlo|Consolas|Monaco|Fira Code|JetBrains Mono)/i.test(html)) {
    return true;
  }
  return false;
}

/**
 * Normalizes copied web HTML inside TipTap (preserving KaTeX math `<annotation>`s
 * and stripping unsafe inline styles/classes while keeping `language-*` on code).
 */
export function cleanRichPastedHtml(html: string): string {
  if (!html) return html;
  const template = document.createElement('template');
  template.innerHTML = html;

  // Convert copied KaTeX DOM nodes (e.g. ChatGPT / Wikipedia) back into native math nodes.
  for (const katexBlock of template.content.querySelectorAll('.katex-display, span.katex')) {
    if (!template.content.contains(katexBlock)) continue;
    const isDisplay = katexBlock.classList.contains('katex-display') || Boolean(katexBlock.closest('.katex-display'));
    const annotation = katexBlock.querySelector('annotation[encoding="application/x-tex"]');
    const latex = annotation?.textContent?.trim();
    if (!latex) continue;

    const replacement = document.createElement(isDisplay ? 'div' : 'span');
    replacement.setAttribute('data-type', isDisplay ? 'block-math' : 'inline-math');
    replacement.setAttribute('data-latex', latex);
    katexBlock.replaceWith(replacement);
  }

  for (const dangerous of template.content.querySelectorAll('script, style, iframe, object, embed, link, meta')) {
    dangerous.remove();
  }

  for (const img of template.content.querySelectorAll('img[src^="data:"]')) {
    img.remove();
  }

  for (const codeEl of template.content.querySelectorAll('pre > code')) {
    const langClass = Array.from(codeEl.classList).find((cls) => cls.startsWith('language-'));
    const resolved = resolveHighlightLanguage(langClass) ?? detectCodeLanguage(codeEl.textContent ?? '');
    codeEl.removeAttribute('class');
    if (resolved) codeEl.className = `language-${resolved}`;
  }

  for (const node of template.content.querySelectorAll<HTMLElement>('*')) {
    node.removeAttribute('style');
    for (const attr of Array.from(node.attributes)) {
      if (/^on/i.test(attr.name)) node.removeAttribute(attr.name);
      if (
        (attr.name === 'href' || attr.name === 'src' || attr.name === 'xlink:href') &&
        /^\s*(?:javascript|vbscript):/i.test(attr.value)
      ) {
        node.removeAttribute(attr.name);
      }
    }
    if (node.tagName === 'CODE' && node.parentElement?.tagName === 'PRE') continue;
    if (node.dataset.type === 'inline-math' || node.dataset.type === 'block-math') continue;
    node.removeAttribute('class');
  }

  return template.innerHTML;
}

/**
 * Converts clipboard plain text (Markdown, LaTeX, raw multi-line code, or prose)
 * into TipTap-compatible HTML for creating or pasting into notes.
 */
export function clipboardTextToNoteHtml(text: string): { html: string; isRich: boolean } {
  if (!text || !text.trim()) {
    return { html: plainTextToHtml(text), isRich: false };
  }

  if (looksLikeMarkdownOrLatex(text)) {
    return { html: markdownToNoteHtml(text), isRich: true };
  }

  const rawCode = looksLikeRawCode(text);
  if (rawCode.isCode) {
    const classAttr = rawCode.language ? ` class="language-${escapeHtml(rawCode.language)}"` : '';
    const trimmed = text.replace(/\r\n/g, '\n').replace(/\n+$/, '');
    return {
      html: `<pre><code${classAttr}>${escapeHtml(trimmed)}</code></pre>`,
      isRich: true,
    };
  }

  return { html: plainTextToHtml(text), isRich: false };
}
