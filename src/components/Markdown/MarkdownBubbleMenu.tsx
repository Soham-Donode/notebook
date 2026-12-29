import { type FC, useEffect, useRef, useState } from 'react';
import type { Editor } from '@tiptap/core';
import { modKeyLabel } from '../../utils/platform';
import { BubbleMenu } from '@tiptap/react/menus';
import {
  Bold,
  ChevronDown,
  Code,
  Eraser,
  ExternalLink,
  Heading1,
  Heading2,
  Heading3,
  Highlighter,
  Italic,
  Link2,
  List,
  ListChecks,
  ListOrdered,
  Quote,
  Sigma,
  SquareCode,
  Strikethrough,
  Subscript,
  Superscript,
  Type,
  Underline,
} from '../Common/Icons';

const HIGHLIGHT_SWATCHES = [
  { label: 'Remove highlight', value: '', ring: 'transparent' },
  { label: 'Butter', value: 'rgba(255, 214, 10, 0.34)', ring: '#e0b000' },
  { label: 'Sage', value: 'rgba(48, 209, 88, 0.26)', ring: '#24a148' },
  { label: 'Mist', value: 'rgba(10, 132, 255, 0.22)', ring: '#0a84ff' },
  { label: 'Lavender', value: 'rgba(175, 82, 222, 0.22)', ring: '#af52de' },
  { label: 'Rose', value: 'rgba(255, 55, 95, 0.22)', ring: '#e0315a' },
  { label: 'Apricot', value: 'rgba(255, 159, 10, 0.28)', ring: '#e08600' },
];

interface MarkdownBubbleMenuProps {
  editor: Editor;
}

export const MarkdownBubbleMenu: FC<MarkdownBubbleMenuProps> = ({ editor }) => {
  const [turnIntoOpen, setTurnIntoOpen] = useState(false);
  const [highlightOpen, setHighlightOpen] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkDraft, setLinkDraft] = useState('');
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const closeMenus = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) {
        setTurnIntoOpen(false);
        setHighlightOpen(false);
        setLinkOpen(false);
      }
    };
    document.addEventListener('mousedown', closeMenus);
    return () => document.removeEventListener('mousedown', closeMenus);
  }, []);

  const currentBlockLabel = editor.isActive('heading', { level: 1 })
    ? 'Title'
    : editor.isActive('heading', { level: 2 })
    ? 'Heading'
    : editor.isActive('heading', { level: 3 })
    ? 'Subheading'
    : editor.isActive('bulletList')
    ? 'Bullets'
    : editor.isActive('orderedList')
    ? 'Numbered'
    : editor.isActive('taskList')
    ? 'Checklist'
    : editor.isActive('blockquote')
    ? 'Quote'
    : editor.isActive('codeBlock')
    ? 'Code'
    : 'Body';

  const applyExternalLink = () => {
    const url = linkDraft.trim();
    if (!url) {
      editor.chain().focus().unsetLink().run();
    } else {
      const normalized = /^(?:https?:|mailto:|notebook:)/i.test(url) ? url : `https://${url}`;
      editor.chain().focus().setLink({ href: normalized }).run();
    }
    setLinkOpen(false);
  };

  return (
    <BubbleMenu
      editor={editor}
      shouldShow={({ editor: ed, state }) => {
        if (!ed.isEditable) return false;
        const { from, to, empty } = state.selection;
        if (empty || from === to) return false;
        if (ed.isActive('codeBlock') || ed.isActive('image')) return false;
        return true;
      }}
      options={{ placement: 'top', offset: 10 }}
    >
      <div
        ref={menuRef}
        onMouseDown={(e) => {
          if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
        }}
        className="md-glass-capsule relative flex items-center gap-px px-1.5 py-1 no-drag"
      >
        <div className="relative">
          <button
            type="button"
            onClick={() => {
              setTurnIntoOpen((v) => !v);
              setHighlightOpen(false);
              setLinkOpen(false);
            }}
            className="md-bubble-style-btn"
          >
            <span className="max-w-[78px] truncate">{currentBlockLabel}</span>
            <ChevronDown size={10.5} className="opacity-60" />
          </button>

          {turnIntoOpen && (
            <div className="md-popover absolute left-0 top-full z-50 mt-2 w-44 p-1" style={{ transformOrigin: 'top left' }}>
              {[
                { label: 'Body', icon: <Type size={13} />, run: () => editor.chain().focus().setParagraph().run() },
                { label: 'Title', icon: <Heading1 size={13} />, run: () => editor.chain().focus().setHeading({ level: 1 }).run() },
                { label: 'Heading', icon: <Heading2 size={13} />, run: () => editor.chain().focus().setHeading({ level: 2 }).run() },
                { label: 'Subheading', icon: <Heading3 size={13} />, run: () => editor.chain().focus().setHeading({ level: 3 }).run() },
                { label: 'Bulleted List', icon: <List size={13} />, run: () => editor.chain().focus().toggleBulletList().run() },
                { label: 'Numbered List', icon: <ListOrdered size={13} />, run: () => editor.chain().focus().toggleOrderedList().run() },
                { label: 'Checklist', icon: <ListChecks size={13} />, run: () => editor.chain().focus().toggleTaskList().run() },
                { label: 'Quote', icon: <Quote size={13} />, run: () => editor.chain().focus().toggleBlockquote().run() },
                { label: 'Code Block', icon: <SquareCode size={13} />, run: () => editor.chain().focus().toggleCodeBlock().run() },
              ].map((item) => (
                <button
                  key={item.label}
                  type="button"
                  onClick={() => {
                    item.run();
                    setTurnIntoOpen(false);
                  }}
                  className="md-menu-row"
                >
                  <span className="text-[var(--md-ink-tertiary)]">{item.icon}</span>
                  <span>{item.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>

        <span aria-hidden="true" className="md-hairline-v" />

        <button type="button" title={`Bold (${modKeyLabel()}B)`} aria-label="Bold" className="md-bubble-btn" data-active={editor.isActive('bold') || undefined} onClick={() => editor.chain().focus().toggleBold().run()}>
          <Bold size={13.5} />
        </button>
        <button type="button" title={`Italic (${modKeyLabel()}I)`} aria-label="Italic" className="md-bubble-btn" data-active={editor.isActive('italic') || undefined} onClick={() => editor.chain().focus().toggleItalic().run()}>
          <Italic size={13.5} />
        </button>
        <button type="button" title={`Underline (${modKeyLabel()}U)`} aria-label="Underline" className="md-bubble-btn" data-active={editor.isActive('underline') || undefined} onClick={() => editor.chain().focus().toggleUnderline().run()}>
          <Underline size={13.5} />
        </button>
        <button type="button" title="Strikethrough" aria-label="Strikethrough" className="md-bubble-btn" data-active={editor.isActive('strike') || undefined} onClick={() => editor.chain().focus().toggleStrike().run()}>
          <Strikethrough size={13.5} />
        </button>
        <button type="button" title="Inline code" aria-label="Inline code" className="md-bubble-btn" data-active={editor.isActive('code') || undefined} onClick={() => editor.chain().focus().toggleCode().run()}>
          <Code size={13.5} />
        </button>

        <div className="relative">
          <button
            type="button"
            title="Highlight"
            aria-label="Highlight"
            className="md-bubble-btn"
            data-active={editor.isActive('highlight') || undefined}
            onClick={() => {
              setHighlightOpen((v) => !v);
              setTurnIntoOpen(false);
              setLinkOpen(false);
            }}
          >
            <Highlighter size={13.5} />
          </button>

          {highlightOpen && (
            <div className="md-popover absolute left-1/2 top-full z-50 mt-2 flex -translate-x-1/2 items-center gap-1.5 p-2" style={{ transformOrigin: 'top center' }}>
              {HIGHLIGHT_SWATCHES.map((swatch) => (
                <button
                  key={swatch.label}
                  type="button"
                  title={swatch.label}
                  onClick={() => {
                    if (!swatch.value) {
                      editor.chain().focus().unsetHighlight().run();
                    } else {
                      editor.chain().focus().toggleHighlight({ color: swatch.value }).run();
                    }
                    setHighlightOpen(false);
                  }}
                  className="flex h-5 w-5 cursor-pointer items-center justify-center rounded-full border border-black/10 dark:border-white/15 transition-transform duration-100 hover:scale-110 active:scale-95"
                  style={{ backgroundColor: swatch.value || 'transparent' }}
                >
                  {!swatch.value && <span className="text-[11px] leading-none text-[var(--md-ink-tertiary)]">×</span>}
                </button>
              ))}
            </div>
          )}
        </div>

        <span aria-hidden="true" className="md-hairline-v" />

        <button type="button" title="Subscript" aria-label="Subscript" className="md-bubble-btn" data-active={editor.isActive('subscript') || undefined} onClick={() => editor.chain().focus().toggleSubscript().run()}>
          <Subscript size={13} />
        </button>
        <button type="button" title="Superscript" aria-label="Superscript" className="md-bubble-btn" data-active={editor.isActive('superscript') || undefined} onClick={() => editor.chain().focus().toggleSuperscript().run()}>
          <Superscript size={13} />
        </button>

        <div className="relative">
          <button
            type="button"
            title="Web link"
            aria-label="Add link"
            className="md-bubble-btn"
            data-active={editor.isActive('link') || undefined}
            onClick={() => {
              const current = editor.getAttributes('link').href ?? '';
              setLinkDraft(typeof current === 'string' ? current : '');
              setLinkOpen((v) => !v);
              setHighlightOpen(false);
              setTurnIntoOpen(false);
            }}
          >
            <ExternalLink size={13} />
          </button>

          {linkOpen && (
            <div className="md-popover absolute right-0 top-full z-50 mt-2 flex w-64 items-center gap-1.5 p-1.5" style={{ transformOrigin: 'top right' }}>
              <input
                type="url"
                value={linkDraft}
                autoFocus
                placeholder="Paste URL…"
                onChange={(e) => setLinkDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    applyExternalLink();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setLinkOpen(false);
                  }
                }}
                className="h-7 min-w-0 flex-1 rounded-md border border-[var(--ui-line)] bg-[var(--ui-fill)] px-2 text-[12px] text-[var(--md-ink)] focus:outline-none focus:border-[var(--ui-accent)]"
              />
              <button
                type="button"
                onClick={applyExternalLink}
                className="app-action h-7 shrink-0 cursor-pointer rounded-md px-2.5 text-[11.5px] font-semibold active:scale-[0.97] transition-transform"
              >
                Done
              </button>
            </div>
          )}
        </div>

        <button
          type="button"
          title="Link to page ([[)"
          aria-label="Link to page"
          className="md-bubble-btn"
          onClick={() => {
            const { from, to } = editor.state.selection;
            const selected = editor.state.doc.textBetween(from, to, ' ');
            editor.chain().focus().insertContentAt({ from, to }, `[[${selected}`).run();
          }}
        >
          <Link2 size={13} />
        </button>

        <button
          type="button"
          title="Inline equation"
          aria-label="Inline math"
          className="md-bubble-btn"
          onClick={() => {
            const { from, to } = editor.state.selection;
            const selected = editor.state.doc.textBetween(from, to, ' ').trim();
            editor
              .chain()
              .focus()
              .deleteRange({ from, to })
              .insertContent({ type: 'inlineMath', attrs: { latex: selected } })
              .run();
          }}
        >
          <Sigma size={13} />
        </button>

        <button
          type="button"
          title="Clear formatting"
          aria-label="Clear formatting"
          className="md-bubble-btn"
          onClick={() => editor.chain().focus().unsetAllMarks().run()}
        >
          <Eraser size={13} />
        </button>
      </div>
    </BubbleMenu>
  );
};
