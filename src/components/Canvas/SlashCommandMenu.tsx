import { type FC, type ReactNode, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import type { Editor } from '@tiptap/core';
import { modKeyLabel } from '../../utils/platform';
import {
  Bold,
  Code,
  Eraser,
  Heading1,
  Heading2,
  Heading3,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Minus,
  Quote,
  Sigma,
  SquareCode,
  Strikethrough,
  Table,
  Underline,
} from '../Common/Icons';

export interface SlashCommandItem {
  id: string;
  label: string;
  hint?: string;
  keywords: string;
  section: 'Blocks' | 'Format';
  icon: ReactNode;
  run: (editor: Editor, range: { from: number; to: number }) => void;
}

export const SLASH_COMMAND_ITEMS: SlashCommandItem[] = [
  {
    id: 'h1',
    label: 'Heading 1',
    hint: '#',
    keywords: 'h1 heading title large',
    section: 'Blocks',
    icon: <Heading1 size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleHeading({ level: 1 }).run(),
  },
  {
    id: 'h2',
    label: 'Heading 2',
    hint: '##',
    keywords: 'h2 heading subtitle medium',
    section: 'Blocks',
    icon: <Heading2 size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleHeading({ level: 2 }).run(),
  },
  {
    id: 'h3',
    label: 'Heading 3',
    hint: '###',
    keywords: 'h3 heading small',
    section: 'Blocks',
    icon: <Heading3 size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleHeading({ level: 3 }).run(),
  },
  {
    id: 'bullet',
    label: 'Bullet List',
    hint: '-',
    keywords: 'ul bullet list unordered',
    section: 'Blocks',
    icon: <List size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleBulletList().run(),
  },
  {
    id: 'numbered',
    label: 'Numbered List',
    hint: '1.',
    keywords: 'ol numbered ordered list',
    section: 'Blocks',
    icon: <ListOrdered size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleOrderedList().run(),
  },
  {
    id: 'checklist',
    label: 'Checklist',
    hint: '[]',
    keywords: 'todo task check list checkbox',
    section: 'Blocks',
    icon: <ListChecks size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleTaskList().run(),
  },
  {
    id: 'quote',
    label: 'Quote',
    hint: '>',
    keywords: 'blockquote quote callout',
    section: 'Blocks',
    icon: <Quote size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleBlockquote().run(),
  },
  {
    id: 'codeblock',
    label: 'Code Block',
    hint: '```',
    keywords: 'codeblock pre snippet programming',
    section: 'Blocks',
    icon: <SquareCode size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleCodeBlock().run(),
  },
  {
    id: 'embed',
    label: 'Live Embed',
    hint: '![[',
    keywords: 'embed source reference content',
    section: 'Blocks',
    icon: <Link2 size={14} />,
    run: (editor,range) => editor.chain().focus().deleteRange(range).insertContent('![[').run(),
  },
  {
    id: 'link',
    label: 'Internal Link',
    hint: '[[',
    keywords: 'link wikilink section backlink reference [[',
    section: 'Blocks',
    icon: <Link2 size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).insertContent('[[').run(),
  },
  {
    id: 'math',
    label: 'LaTeX Math',
    hint: '$',
    keywords: 'math latex equation formula sigma',
    section: 'Blocks',
    icon: <Sigma size={14} />,
    run: (editor, range) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertContent({ type: 'inlineMath', attrs: { latex: '' } })
        .run(),
  },
  {
    id: 'table',
    label: 'Table',
    hint: '3×3',
    keywords: 'table grid rows columns',
    section: 'Blocks',
    icon: <Table size={14} />,
    run: (editor, range) =>
      editor
        .chain()
        .focus()
        .deleteRange(range)
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run(),
  },
  {
    id: 'divider',
    label: 'Divider',
    hint: '---',
    keywords: 'hr divider line rule separator',
    section: 'Blocks',
    icon: <Minus size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).setHorizontalRule().run(),
  },
  {
    id: 'bold',
    label: 'Bold',
    hint: `${modKeyLabel()}B`,
    keywords: 'bold strong weight',
    section: 'Format',
    icon: <Bold size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleBold().run(),
  },
  {
    id: 'italic',
    label: 'Italic',
    hint: `${modKeyLabel()}I`,
    keywords: 'italic emphasis slant',
    section: 'Format',
    icon: <Italic size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleItalic().run(),
  },
  {
    id: 'underline',
    label: 'Underline',
    hint: `${modKeyLabel()}U`,
    keywords: 'underline line',
    section: 'Format',
    icon: <Underline size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleUnderline().run(),
  },
  {
    id: 'strike',
    label: 'Strikethrough',
    keywords: 'strike strikethrough cross',
    section: 'Format',
    icon: <Strikethrough size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleStrike().run(),
  },
  {
    id: 'inline-code',
    label: 'Inline Code',
    hint: '`',
    keywords: 'inline code mono',
    section: 'Format',
    icon: <Code size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).toggleCode().run(),
  },
  {
    id: 'clear',
    label: 'Clear Formatting',
    keywords: 'clear reset formatting plain remove',
    section: 'Format',
    icon: <Eraser size={14} />,
    run: (editor, range) =>
      editor.chain().focus().deleteRange(range).unsetAllMarks().clearNodes().run(),
  },
];

export function filterSlashCommands(query: string): SlashCommandItem[] {
  const q = query.trim().toLowerCase();
  if (!q) return SLASH_COMMAND_ITEMS;
  return SLASH_COMMAND_ITEMS.filter(
    (item) =>
      item.label.toLowerCase().includes(q) ||
      item.keywords.toLowerCase().includes(q)
  );
}

interface SlashCommandMenuProps {
  items: SlashCommandItem[];
  selectedIndex: number;
  coords: { left: number; top: number; bottom: number };
  onSelectIndex: (idx: number) => void;
  onExecute: (item: SlashCommandItem) => void;
}

export const SlashCommandMenu: FC<SlashCommandMenuProps> = ({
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

  const menuWidth = 228;
  const approxHeight = Math.min(288, items.length * 32 + 24);
  const left = Math.max(
    12,
    Math.min(coords.left, window.innerWidth - menuWidth - 12)
  );
  const spaceBelow = window.innerHeight - coords.bottom - 12;
  const openAbove = spaceBelow < approxHeight && coords.top > approxHeight + 16;
  const top = openAbove
    ? Math.max(12, coords.top - approxHeight - 6)
    : Math.min(window.innerHeight - approxHeight - 12, coords.bottom + 6);

  return createPortal(
    <div
      data-slash-menu
      role="listbox"
      aria-label="Formatting commands"
      onMouseDown={(e) => e.preventDefault()}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      style={{
        position: 'fixed',
        left,
        top,
        width: menuWidth,
        zIndex: 10020,
      }}
      className="app-material max-h-72 overflow-y-auto rounded-xl p-1 shadow-xl animate-fade-in no-drag"
    >
      {items.map((item, idx) => {
        const active = idx === selectedIndex;
        const showSectionHeader =
          idx === 0 || items[idx - 1].section !== item.section;

        return (
          <div key={item.id}>
            {showSectionHeader && (
              <div className="px-2 pt-1.5 pb-0.5 text-[10px] font-semibold uppercase tracking-wider text-neutral-400 dark:text-neutral-500">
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
              className={`w-full px-2 py-1.5 rounded-lg flex items-center gap-2.5 text-xs font-medium text-left transition cursor-pointer ${
                active
                  ? 'bg-black/[0.08] dark:bg-white/[0.12] text-neutral-900 dark:text-white'
                  : 'text-neutral-700 dark:text-neutral-300 hover:bg-black/[0.04] dark:hover:bg-white/[0.06]'
              }`}
            >
              <span className="flex size-5 shrink-0 items-center justify-center rounded-md bg-black/[0.04] dark:bg-white/[0.07] text-neutral-600 dark:text-neutral-300">
                {item.icon}
              </span>
              <span className="flex-1 truncate">{item.label}</span>
              {item.hint && (
                <span className="text-[10px] font-mono text-neutral-400 dark:text-neutral-500 shrink-0">
                  {item.hint}
                </span>
              )}
            </button>
          </div>
        );
      })}
    </div>,
    document.body
  );
};
