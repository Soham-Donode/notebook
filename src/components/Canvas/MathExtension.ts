import { InputRule, mergeAttributes, Node } from '@tiptap/core';
import { modKeyLabel } from '../../utils/platform';
import katex from 'katex';

interface MathEditPopoverOptions {
  anchor: HTMLElement;
  initialLatex: string;
  displayMode: boolean;
  onSave: (nextLatex: string) => void;
  onDelete: () => void;
  onClose: () => void;
  onDispose: () => void;
}

let disposeActivePopover: (() => void) | undefined;

/**
 * Lightweight inline editor popover for editing KaTeX LaTeX expressions inside a note.
 * Keeps focus within the note card so editing does not dismiss the note session.
 */
function openMathEditPopover({
  anchor,
  initialLatex,
  displayMode,
  onSave,
  onDelete,
  onClose,
  onDispose,
}: MathEditPopoverOptions): () => void {
  disposeActivePopover?.();

  const popover = document.createElement('div');
  popover.setAttribute('data-math-popover', 'true');
  popover.className = 'app-material notebook-math-popover animate-fade-in';
  popover.contentEditable = 'false';

  const stopBubble = (e: Event) => e.stopPropagation();
  popover.addEventListener('pointerdown', stopBubble);
  popover.addEventListener('mousedown', stopBubble);
  popover.addEventListener('click', stopBubble);
  popover.addEventListener('dblclick', stopBubble);

  const label = document.createElement('div');
  label.className = 'flex items-center justify-between gap-2 text-[11px] font-medium text-[var(--ui-muted)]';
  label.textContent = displayMode ? `Block LaTeX (${modKeyLabel()}Enter to save)` : 'Inline LaTeX (Enter to save)';

  const field = displayMode ? document.createElement('textarea') : document.createElement('input');
  if (field instanceof HTMLTextAreaElement) {
    field.rows = 3;
    field.placeholder = '\\int_0^1 x^2\\,dx';
  } else {
    field.type = 'text';
    field.placeholder = 'E = mc^2';
  }
  field.value = initialLatex;
  field.className = 'notebook-math-input';

  const preview = document.createElement('div');
  preview.className = 'notebook-math-preview';
  const renderPreview = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) {
      preview.textContent = 'Preview';
      preview.dataset.empty = 'true';
      return;
    }
    delete preview.dataset.empty;
    try {
      katex.render(trimmed, preview, { displayMode, throwOnError: false });
    } catch {
      preview.textContent = trimmed;
    }
  };
  renderPreview(initialLatex);

  field.addEventListener('input', () => renderPreview(field.value));

  const actions = document.createElement('div');
  actions.className = 'flex items-center justify-between gap-2 pt-0.5';

  const removeBtn = document.createElement('button');
  removeBtn.type = 'button';
  removeBtn.textContent = 'Remove';
  removeBtn.className = 'rounded-md px-2 py-1 text-[11px] font-medium text-red-500 hover:bg-red-500/10 cursor-pointer';
  removeBtn.addEventListener('click', () => {
    cleanup();
    onDelete();
  });

  const rightBtns = document.createElement('div');
  rightBtns.className = 'flex items-center gap-1';

  const cancelBtn = document.createElement('button');
  cancelBtn.type = 'button';
  cancelBtn.textContent = 'Cancel';
  cancelBtn.className = 'rounded-md px-2 py-1 text-[11px] font-medium text-[var(--ui-muted)] hover:bg-[var(--ui-fill)] cursor-pointer';
  cancelBtn.addEventListener('click', () => {
    cleanup();
    onClose();
  });

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.textContent = 'Save';
  saveBtn.className = 'app-action rounded-md px-2.5 py-1 text-[11px] font-semibold cursor-pointer';

  const commit = () => {
    const next = field.value.trim();
    cleanup();
    if (!next) {
      onDelete();
    } else {
      onSave(next);
    }
  };
  saveBtn.addEventListener('click', commit);

  field.addEventListener('keydown', (e) => {
    e.stopPropagation();
    const event = e as KeyboardEvent;
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      cleanup();
      onClose();
      return;
    }
    if (event.key === 'Enter' && (!displayMode || event.metaKey || event.ctrlKey)) {
      event.preventDefault();
      commit();
    }
  });

  rightBtns.append(cancelBtn, saveBtn);
  actions.append(removeBtn, rightBtns);
  popover.append(label, field, preview, actions);

  const onOutsidePointerDown = (e: PointerEvent) => {
    if (!popover.contains(e.target as globalThis.Node) && !anchor.contains(e.target as globalThis.Node)) {
      cleanup();
      onClose();
    }
  };

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.removeEventListener('pointerdown', onOutsidePointerDown, true);
    popover.remove();
    if (disposeActivePopover === cleanup) disposeActivePopover = undefined;
    onDispose();
  };

  disposeActivePopover = cleanup;
  anchor.appendChild(popover);
  window.addEventListener('pointerdown', onOutsidePointerDown, true);
  requestAnimationFrame(() => {
    if (!field.isConnected) return;
    field.focus();
    field.select();
  });

  return cleanup;
}

function renderKatexElement(target: HTMLElement, latex: string, displayMode: boolean) {
  target.textContent = '';
  const value = latex.trim();
  if (!value) {
    target.textContent = displayMode ? '$$ … $$' : '$ … $';
    target.dataset.empty = 'true';
    return;
  }
  delete target.dataset.empty;
  try {
    katex.render(value, target, {
      displayMode,
      throwOnError: false,
      strict: false,
    });
  } catch {
    target.textContent = value;
  }
}

export const InlineMath = Node.create({
  name: 'inlineMath',
  group: 'inline',
  inline: true,
  atom: true,

  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: (el) => (el as HTMLElement).getAttribute('data-latex') ?? el.textContent ?? '',
        renderHTML: (attrs) => ({ 'data-latex': String(attrs.latex ?? '') }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'span[data-type="inline-math"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['span', mergeAttributes({ 'data-type': 'inline-math' }, HTMLAttributes)];
  },

  addNodeView() {
    return ({ node, view, getPos }) => {
      let currentNode = node;
      let closePopover: (() => void) | null = null;

      const dom = document.createElement('span');
      dom.setAttribute('data-type', 'inline-math');
      dom.setAttribute('data-latex', String(node.attrs.latex ?? ''));
      dom.className = 'notebook-math-inline';
      dom.contentEditable = 'false';

      const katexHost = document.createElement('span');
      dom.appendChild(katexHost);
      renderKatexElement(katexHost, String(node.attrs.latex ?? ''), false);

      const openEditor = () => {
        if (!view.editable || closePopover) return;
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos !== 'number') return;

        closePopover = openMathEditPopover({
          anchor: dom,
          initialLatex: String(currentNode.attrs.latex ?? ''),
          displayMode: false,
          onSave: (nextLatex) => {
            const pos = getPos();
            if (typeof pos !== 'number' || view.isDestroyed) return;
            const tr = view.state.tr.setNodeMarkup(pos, undefined, { ...currentNode.attrs, latex: nextLatex });
            view.dispatch(tr);
            view.focus();
          },
          onDelete: () => {
            const pos = getPos();
            if (typeof pos !== 'number' || view.isDestroyed) return;
            const tr = view.state.tr.delete(pos, pos + currentNode.nodeSize);
            view.dispatch(tr);
            view.focus();
          },
          onClose: () => { if (!view.isDestroyed) view.focus(); },
          onDispose: () => { closePopover = null; },
        });
      };

      dom.addEventListener('click', (e) => {
        if (!view.editable) return;
        e.stopPropagation();
        openEditor();
      });

      if (view.editable && !String(node.attrs.latex ?? '').trim()) {
        requestAnimationFrame(() => {
          if (dom.isConnected) openEditor();
        });
      }

      return {
        dom,
        stopEvent: (event) => {
          const target = event.target as HTMLElement | null;
          return Boolean(target?.closest('[data-math-popover]'));
        },
        ignoreMutation: () => true,
        update: (updatedNode) => {
          if (updatedNode.type.name !== 'inlineMath') return false;
          currentNode = updatedNode;
          const nextLatex = String(updatedNode.attrs.latex ?? '');
          dom.setAttribute('data-latex', nextLatex);
          renderKatexElement(katexHost, nextLatex, false);
          return true;
        },
        destroy: () => {
          closePopover?.();
        },
      };
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: /(^|[^$\\])\$([^$\n]+?)\$$/,
        handler: ({ state, range, match }) => {
          const prefix = match[1] ?? '';
          const latex = (match[2] ?? '').trim();
          // Skip currency-like patterns such as "$50" or "$ 10"
          if (!latex || /^\s|\s$/.test(match[2] ?? '') || /^\d+(?:[.,]\d+)?$/.test(latex)) {
            return null;
          }
          const start = range.from + prefix.length;
          const node = this.type.create({ latex });
          state.tr.replaceWith(start, range.to, node);
        },
      }),
    ];
  },
});

export const BlockMath = Node.create({
  name: 'blockMath',
  group: 'block',
  atom: true,

  addAttributes() {
    return {
      latex: {
        default: '',
        parseHTML: (el) => (el as HTMLElement).getAttribute('data-latex') ?? el.textContent ?? '',
        renderHTML: (attrs) => ({ 'data-latex': String(attrs.latex ?? '') }),
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="block-math"]' }];
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', mergeAttributes({ 'data-type': 'block-math' }, HTMLAttributes)];
  },

  addNodeView() {
    return ({ node, view, getPos }) => {
      let currentNode = node;
      let closePopover: (() => void) | null = null;

      const dom = document.createElement('div');
      dom.setAttribute('data-type', 'block-math');
      dom.setAttribute('data-latex', String(node.attrs.latex ?? ''));
      dom.className = 'notebook-math-block';
      dom.contentEditable = 'false';

      const katexHost = document.createElement('div');
      dom.appendChild(katexHost);
      renderKatexElement(katexHost, String(node.attrs.latex ?? ''), true);

      dom.addEventListener('click', (e) => {
        if (!view.editable) return;
        e.stopPropagation();
        if (closePopover) return;
        const pos = typeof getPos === 'function' ? getPos() : undefined;
        if (typeof pos !== 'number') return;

        closePopover = openMathEditPopover({
          anchor: dom,
          initialLatex: String(currentNode.attrs.latex ?? ''),
          displayMode: true,
          onSave: (nextLatex) => {
            const pos = getPos();
            if (typeof pos !== 'number' || view.isDestroyed) return;
            const tr = view.state.tr.setNodeMarkup(pos, undefined, { ...currentNode.attrs, latex: nextLatex });
            view.dispatch(tr);
            view.focus();
          },
          onDelete: () => {
            const pos = getPos();
            if (typeof pos !== 'number' || view.isDestroyed) return;
            const tr = view.state.tr.delete(pos, pos + currentNode.nodeSize);
            view.dispatch(tr);
            view.focus();
          },
          onClose: () => { if (!view.isDestroyed) view.focus(); },
          onDispose: () => { closePopover = null; },
        });
      });

      return {
        dom,
        stopEvent: (event) => {
          const target = event.target as HTMLElement | null;
          return Boolean(target?.closest('[data-math-popover]'));
        },
        ignoreMutation: () => true,
        update: (updatedNode) => {
          if (updatedNode.type.name !== 'blockMath') return false;
          currentNode = updatedNode;
          const nextLatex = String(updatedNode.attrs.latex ?? '');
          dom.setAttribute('data-latex', nextLatex);
          renderKatexElement(katexHost, nextLatex, true);
          return true;
        },
        destroy: () => {
          closePopover?.();
        },
      };
    };
  },

  addInputRules() {
    return [
      new InputRule({
        find: /^\$\$([^$\n]+?)\$\$$/,
        handler: ({ state, range, match }) => {
          const latex = (match[1] ?? '').trim();
          if (!latex) return null;
          const node = this.type.create({ latex });
          state.tr.replaceWith(range.from, range.to, node);
        },
      }),
    ];
  },
});
