import type { FC } from 'react';
import type { Editor } from '@tiptap/core';
import { Trash2 } from '../Common/Icons';

interface MarkdownTableMenuProps {
  editor: Editor;
}

export const MarkdownTableMenu: FC<MarkdownTableMenuProps> = ({ editor }) => {
  if (!editor.isActive('table')) return null;

  const itemBtn = 'md-popover-pill-btn';

  return (
    <div
      className="md-glass-capsule sticky top-14 z-20 mx-auto mb-4 flex w-fit max-w-full items-center gap-0.5 overflow-x-auto px-1.5 py-1 scrollbar-none no-drag"
      onMouseDown={(e) => e.preventDefault()}
    >
      <button type="button" className={itemBtn} onClick={() => editor.chain().focus().addRowBefore().run()}>
        Row ↑
      </button>
      <button type="button" className={itemBtn} onClick={() => editor.chain().focus().addRowAfter().run()}>
        Row ↓
      </button>
      <button type="button" className={itemBtn} onClick={() => editor.chain().focus().deleteRow().run()}>
        Delete row
      </button>
      <span aria-hidden="true" className="md-hairline-v" />
      <button type="button" className={itemBtn} onClick={() => editor.chain().focus().addColumnBefore().run()}>
        Col ←
      </button>
      <button type="button" className={itemBtn} onClick={() => editor.chain().focus().addColumnAfter().run()}>
        Col →
      </button>
      <button type="button" className={itemBtn} onClick={() => editor.chain().focus().deleteColumn().run()}>
        Delete col
      </button>
      <span aria-hidden="true" className="md-hairline-v" />
      <button type="button" className={itemBtn} onClick={() => editor.chain().focus().toggleHeaderRow().run()}>
        Header
      </button>
      <button
        type="button"
        title="Delete table"
        aria-label="Delete table"
        onClick={() => editor.chain().focus().deleteTable().run()}
        className="md-popover-pill-btn md-popover-danger"
      >
        <Trash2 size={12.5} />
      </button>
    </div>
  );
};
