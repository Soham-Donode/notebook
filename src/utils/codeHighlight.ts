import { common, createLowlight } from 'lowlight';

/** Shared offline syntax highlighter (all languages bundled locally, zero network calls). */
export const lowlight = createLowlight(common);

const LANGUAGE_ALIASES: Record<string, string> = {
  js: 'javascript',
  jsx: 'javascript',
  mjs: 'javascript',
  cjs: 'javascript',
  ts: 'typescript',
  tsx: 'typescript',
  py: 'python',
  py3: 'python',
  sh: 'bash',
  shell: 'bash',
  zsh: 'bash',
  yml: 'yaml',
  html: 'xml',
  htm: 'xml',
  svg: 'xml',
  cs: 'csharp',
  'c#': 'csharp',
  'c++': 'cpp',
  cc: 'cpp',
  cxx: 'cpp',
  hpp: 'cpp',
  rs: 'rust',
  md: 'markdown',
  rb: 'ruby',
  kt: 'kotlin',
  objc: 'objectivec',
  text: 'plaintext',
  txt: 'plaintext',
};

/** Resolve a fence language token to a registered lowlight grammar name, if known. */
export function resolveHighlightLanguage(raw?: string | null): string | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase().replace(/^language-/, '');
  if (!cleaned) return null;
  const mapped = LANGUAGE_ALIASES[cleaned] ?? cleaned;
  return lowlight.registered(mapped) ? mapped : null;
}

/** Auto-detect the programming language of a snippet using bundled lowlight grammars. */
export function detectCodeLanguage(code: string, minRelevance = 4): string | null {
  const trimmed = code.trim();
  if (!trimmed) return null;

  // Confident JSON detection for pretty-printed payloads.
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      JSON.parse(trimmed);
      return 'json';
    } catch {
      // Fall through to highlightAuto.
    }
  }

  try {
    const result = lowlight.highlightAuto(trimmed);
    const data = result.data as { language?: string; relevance?: number } | undefined;
    if (data?.language && (data.relevance ?? 0) >= minRelevance) {
      return resolveHighlightLanguage(data.language) ?? data.language;
    }
  } catch {
    // Ignore auto-detect errors on malformed snippets.
  }
  return null;
}

/**
 * Heuristic check for multi-line raw code copied straight from a code editor
 * (without Markdown ``` fences), avoiding false positives on prose or Markdown.
 */
export function looksLikeRawCode(text: string): { isCode: boolean; language: string | null } {
  const trimmed = text.trim();
  if (!trimmed) return { isCode: false, language: null };

  const lines = trimmed.split(/\r?\n/);
  const nonEmptyLines = lines.filter((line) => line.trim().length > 0);
  if (nonEmptyLines.length < 2) return { isCode: false, language: null };

  // Never hijack Markdown headings, lists, blockquotes, tables, or LaTeX math blocks.
  if (
    /^(?:#{1,6}\s+|[-*+]\s+|>\s+|\d+\.\s+|\$\$|\\\[|\\begin\{)/m.test(trimmed) ||
    /\|.*\|.*\n\s*\|[-:| ]+\|/m.test(trimmed)
  ) {
    return { isCode: false, language: null };
  }

  // Multi-line valid JSON object or array.
  if ((trimmed.startsWith('{') && trimmed.endsWith('}')) || (trimmed.startsWith('[') && trimmed.endsWith(']'))) {
    try {
      JSON.parse(trimmed);
      return { isCode: true, language: 'json' };
    } catch {
      // Not valid JSON; check general code signals below.
    }
  }

  let signals = 0;
  if (/^#!\/(?:usr\/bin\/|bin\/)/m.test(trimmed)) signals += 3;
  if (/^\s*(?:import\s+[\w*{},\s]+from\s+['"]|from\s+\w+\s+import\s+|#include\s+<|using\s+namespace\s+|package\s+[\w.]+;?)/m.test(trimmed)) signals += 2;
  if (/^\s*(?:export\s+)?(?:async\s+)?(?:function\s+\w+|const\s+\w+\s*=|let\s+\w+\s*=|def\s+\w+\s*\(|class\s+\w+|fn\s+\w+\s*\(|pub\s+fn\s+|func\s+\w+\s*\(|SELECT\s+.+\s+FROM\s+|CREATE\s+TABLE\s+)/im.test(trimmed)) signals += 2;
  if (/(?:=>|\{\s*$|^\s*\}|\);?\s*$)/m.test(trimmed)) signals += 1;
  if (/;\s*$/m.test(trimmed)) signals += 1;
  if (/(?:console\.log|print\(|println!|fmt\.Println|System\.out\.)/m.test(trimmed)) signals += 2;
  if (/^\s*<\/?[a-zA-Z][\w-]*(?:\s+[^>]*)?>/m.test(trimmed) && /<\/[a-zA-Z][\w-]*>/m.test(trimmed)) signals += 2;

  if (signals < 2) return { isCode: false, language: null };

  const language = detectCodeLanguage(trimmed, 3);
  if (signals >= 3 || language !== null) {
    return { isCode: true, language };
  }
  return { isCode: false, language: null };
}

interface HastLikeNode {
  type: string;
  value?: string;
  tagName?: string;
  properties?: { className?: string[] };
  children?: HastLikeNode[];
}

function appendHastNodes(parent: Node, nodes: HastLikeNode[]) {
  for (const node of nodes) {
    if (node.type === 'text') {
      parent.appendChild(document.createTextNode(node.value ?? ''));
    } else if (node.type === 'element') {
      const span = document.createElement('span');
      const classes = node.properties?.className;
      if (Array.isArray(classes) && classes.length > 0) {
        span.className = classes.join(' ');
      }
      if (node.children) appendHastNodes(span, node.children);
      parent.appendChild(span);
    }
  }
}

/**
 * Applies offline lowlight syntax highlighting to `<pre><code>` blocks inside a
 * detached DOM container (used by PDF export so printed code matches the canvas).
 */
export function highlightCodeElementsInDom(root: HTMLElement): void {
  const codeBlocks = root.querySelectorAll<HTMLElement>('pre > code');
  for (const codeEl of codeBlocks) {
    const raw = codeEl.textContent ?? '';
    if (!raw) continue;

    const langClass = Array.from(codeEl.classList).find((cls) => cls.startsWith('language-'));
    const lang = resolveHighlightLanguage(langClass);
    try {
      const tree = lang ? lowlight.highlight(lang, raw) : lowlight.highlightAuto(raw);
      const children = (tree as unknown as HastLikeNode).children;
      if (Array.isArray(children) && children.length > 0) {
        codeEl.textContent = '';
        appendHastNodes(codeEl, children);
      }
    } catch {
      // Leave plain code text intact if highlighting fails.
    }
  }
}
