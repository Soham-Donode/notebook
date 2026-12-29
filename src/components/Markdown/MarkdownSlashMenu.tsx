import { type FC, type ReactNode, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'motion/react';
import type { Editor } from '@tiptap/core';
import {
  AlertTriangle,
  ChevronRight,
  Code,
  Eraser,
  Heading1,
  Heading2,
  Heading3,
  ImageIcon,
  Info,
  Lightbulb,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  Sigma,
  SquareCode,
  Table,
  Type,
} from '../Common/Icons';

export interface MarkdownSlashItem {
  id: string;
  label: string;
  description: string;
  hint?: string;
  keywords: string;
  section: 'Write' | 'Callouts' | 'Insert' | 'Format';
  icon: ReactNode;
  run: (editor: Editor, range: { from: number; to: number }) => void;
}

export const MARKDOWN_SLASH_ITEMS: MarkdownSlashItem[] = [
  {
    id: 'text',
    label: 'Body',
    description: 'Plain paragraph',
    keywords: 'text paragraph plain p normal body',
    section: 'Write',
    icon: <Type size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).setParagraph().run(),
  },
  {
    id: 'h1',
    label: 'Title',
    description: 'Large section heading',
    hint: '#',
    keywords: 'h1 heading title large',
    section: 'Write',
    icon: <Heading1 size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).setHeading({ level: 1 }).run(),
  },
  {
    id: 'h2',
    label: 'Heading',
    description: 'Medium section heading',
    hint: '##',
    keywords: 'h2 heading subtitle medium',
    section: 'Write',
    icon: <Heading2 size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).setHeading({ level: 2 }).run(),
  },
  {
    id: 'h3',
    label: 'Subheading',
    description: 'Compact section heading',
    hint: '###',
    keywords: 'h3 heading subheading small',
    section: 'Write',
    icon: <Heading3 size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).setHeading({ level: 3 }).run(),
  },
  {
    id: 'bullet',
    label: 'Bulleted List',
    description: 'Simple unordered list',
    hint: '-',
    keywords: 'ul bullet list unordered',
    section: 'Write',
    icon: <List size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).toggleBulletList().run(),
  },
  {
    id: 'numbered',
    label: 'Numbered List',
    description: 'Sequential list items',
    hint: '1.',
    keywords: 'ol numbered ordered list',
    section: 'Write',
    icon: <ListOrdered size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).toggleOrderedList().run(),
  },
  {
    id: 'checklist',
    label: 'Checklist',
    description: 'Interactive tasks',
    hint: '[]',
    keywords: 'todo task checklist check checkbox',
    section: 'Write',
    icon: <ListChecks size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).toggleTaskList().run(),
  },
  {
    id: 'toggle',
    label: 'Disclosure',
    description: 'Collapsible section',
    hint: '▸',
    keywords: 'toggle details collapse accordion fold disclosure',
    section: 'Write',
    icon: <ChevronRight size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).setDetails().run(),
  },
  {
    id: 'quote',
    label: 'Quote',
    description: 'Editorial pull quote',
    hint: '>',
    keywords: 'blockquote quote',
    section: 'Write',
    icon: <Quote size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).toggleBlockquote().run(),
  },
  {
    id: 'divider',
    label: 'Divider',
    description: 'Subtle horizontal rule',
    hint: '---',
    keywords: 'hr divider line rule separator',
    section: 'Write',
    icon: <Minus size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).setHorizontalRule().run(),
  },
  {
    id: 'callout-note',
    label: 'Note',
    description: 'Quiet info callout',
    hint: '!NOTE',
    keywords: 'callout note info alert box',
    section: 'Callouts',
    icon: <Info size={14} className="text-[#0071e3] dark:text-[#64a8ff]" />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).setCallout('note').run(),
  },
  {
    id: 'callout-tip',
    label: 'Tip',
    description: 'Helpful suggestion',
    hint: '!TIP',
    keywords: 'callout tip idea hint alert',
    section: 'Callouts',
    icon: <Lightbulb size={14} className="text-[#248a3d] dark:text-[#30d158]" />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).setCallout('tip').run(),
  },
  {
    id: 'callout-warning',
    label: 'Warning',
    description: 'Important caution',
    hint: '!WARN',
    keywords: 'callout warning caution alert important',
    section: 'Callouts',
    icon: <AlertTriangle size={14} className="text-[#b25000] dark:text-[#ffd60a]" />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).setCallout('warning').run(),
  },
  {
    id: 'codeblock',
    label: 'Code Block',
    description: 'Syntax-highlighted snippet',
    hint: '```',
    keywords: 'code block pre snippet programming fence',
    section: 'Insert',
    icon: <SquareCode size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
  },
  {
    id: 'table',
    label: 'Table',
    description: 'Three-column table',
    hint: '3×3',
    keywords: 'table grid rows columns spreadsheet',
    section: 'Insert',
    icon: <Table size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(),
  },
  {
    id: 'block-math',
    label: 'Equation',
    description: 'Display LaTeX formula',
    hint: '$$',
    keywords: 'math latex equation block formula katex',
    section: 'Insert',
    icon: <Sigma size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).insertContent({ type: 'blockMath', attrs: { latex: '' } }).run(),
  },
  {
    id: 'image',
    label: 'Image',
    description: 'Link image by URL',
    hint: '![]',
    keywords: 'image img picture photo url',
    section: 'Insert',
    icon: <ImageIcon size={14} />,
    run: (editor, range) => {
      // Avoid blocking window.prompt() (suppressed in WKWebView/Tauri) — insert an editable image template.
      editor.chain().focus().deleteRange(range).insertContent('![alt](https://)').run();
      window.dispatchEvent(
        new CustomEvent('notebook-toast', {
          detail: 'Paste an https:// image URL inside the Markdown source or drag in a local image.',
        })
      );
    },
  },
  {
    id: 'internal-link',
    label: 'Link to Page',
    description: 'Reference any section',
    hint: '[[',
    keywords: 'link wikilink section backlink reference notebook page',
    section: 'Format',
    icon: <Link2 size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).insertContent('[[').run(),
  },
  {
    id: 'inline-math',
    label: 'Inline Math',
    description: 'Inline LaTeX expression',
    hint: '$',
    keywords: 'inline math latex formula equation sigma',
    section: 'Format',
    icon: <Sigma size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).insertContent({ type: 'inlineMath', attrs: { latex: '' } }).run(),
  },
  {
    id: 'inline-code',
    label: 'Inline Code',
    description: 'Monospace phrase',
    hint: '`',
    keywords: 'inline code mono backtick',
    section: 'Format',
    icon: <Code size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).toggleCode().run(),
  },
  {
    id: 'clear',
    label: 'Clear Style',
    description: 'Reset marks and block',
    keywords: 'clear reset plain formatting remove style',
    section: 'Format',
    icon: <Eraser size={14} />,
    run: (editor, range) => editor.chain().focus().deleteRange(range).unsetAllMarks().clearNodes().run(),
  },
];

export function filterMarkdownSlashItems(query: string): MarkdownSlashItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return MARKDOWN_SLASH_ITEMS;
  return MARKDOWN_SLASH_ITEMS.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.description.toLowerCase().includes(q) ||
      item.keywords.toLowerCase().includes(q)
  );
}

interface MarkdownSlashMenuProps {
  items: MarkdownSlashItem[];
  selectedIndex: number;
  coords: { left: number; top: number; bottom: number };
  onSelectIndex: (idx: number) => void;
  onExecute: (item: MarkdownSlashItem) => void;
}

export const MarkdownSlashMenu: FC<MarkdownSlashMenuProps> = ({
  items,
  selectedIndex,
  coords,
  onSelectIndex,
  onExecute,
}) => {
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([]);

  useEffect(() => {
    itemRefs.current[selectedIndex]?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  if (items.length === 0 || typeof document === 'undefined') return null;

  const menuWidth = 264;
  const approxHeight = Math.min(340, items.length * 40 + 28);
  const left = Math.max(12, Math.min(coords.left, window.innerWidth - menuWidth - 12));
  const spaceBelow = window.innerHeight - coords.bottom - 12;
  const openAbove = spaceBelow < approxHeight && coords.top > approxHeight + 16;
  const top = openAbove
    ? Math.max(12, coords.top - approxHeight - 6)
    : Math.min(window.innerHeight - approxHeight - 12, coords.bottom + 8);

  return createPortal(
    <motion.div
      data-slash-menu
      role="listbox"
      aria-label="Insert block"
      initial={{ opacity: 0, scale: 0.96, y: openAbove ? 6 : -6 }}
      animate={{ opacity: 1, scale: 1, y: 0 }}
      transition={{ type: 'spring', bounce: 0, duration: 0.2 }}
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left,
        top,
        width: menuWidth,
        zIndex: 10040,
        transformOrigin: openAbove ? 'bottom left' : 'top left',
      }}
      className="md-popover max-h-[340px] overflow-y-auto p-1.5 scrollbar-none no-drag"
    >
      {items.map((item, idx) => {
        const active = idx === selectedIndex;
        const showHeader = idx === 0 || items[idx - 1].section !== item.section;
        return (
          <div key={item.id}>
            {showHeader && (
              <div className="px-2.5 pb-1 pt-2 text-[10.5px] font-medium tracking-[0.01em] text-[var(--md-ink-tertiary)]">
                {item.section}
              </div>
            )}
            <button
              ref={(el) => {
                itemRefs.current[idx] = el;
              }}
              type="button"
              role="option"
              aria-selected={active}
              onMouseEnter={() => onSelectIndex(idx)}
              onClick={() => onExecute(item)}
              className="md-slash-item"
              data-active={active ? 'true' : undefined}
            >
              <span className="md-slash-icon">{item.icon}</span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-medium leading-[1.25]">
                  {item.label}
                </span>
                <span className="mt-0.5 block truncate text-[10.5px] leading-tight text-[var(--md-ink-tertiary)]">
                  {item.description}
                </span>
              </span>
              {item.hint && <span className="md-slash-hint">{item.hint}</span>}
            </button>
          </div>
        );
      })}
    </motion.div>,
    document.body
  );
};
