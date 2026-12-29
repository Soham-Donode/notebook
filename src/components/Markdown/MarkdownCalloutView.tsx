import { type FC, type ReactNode, useEffect, useRef, useState } from 'react';
import { NodeViewContent, NodeViewWrapper, type NodeViewProps } from '@tiptap/react';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, Check, Info, Lightbulb, Sparkles } from '../Common/Icons';

export type CalloutTone = 'note' | 'tip' | 'important' | 'warning' | 'caution';

const TONE_LIST: {
  id: CalloutTone;
  label: string;
  token: string;
  icon: ReactNode;
}[] = [
  { id: 'note', label: 'Note', token: 'NOTE', icon: <Info size={13} /> },
  { id: 'tip', label: 'Tip', token: 'TIP', icon: <Lightbulb size={13} /> },
  { id: 'important', label: 'Important', token: 'IMPORTANT', icon: <Sparkles size={13} /> },
  { id: 'warning', label: 'Warning', token: 'WARNING', icon: <AlertTriangle size={13} /> },
  { id: 'caution', label: 'Caution', token: 'CAUTION', icon: <AlertTriangle size={13} /> },
];

export const MarkdownCalloutView: FC<NodeViewProps> = ({ node, updateAttributes, editor }) => {
  const [pickerOpen, setPickerOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);

  const rawTone = typeof node.attrs.tone === 'string' ? node.attrs.tone.toLowerCase() : 'note';
  const current = TONE_LIST.find((t) => t.id === rawTone) ?? TONE_LIST[0];

  useEffect(() => {
    if (!pickerOpen) return;
    const onDown = (e: MouseEvent) => {
      if (triggerRef.current && !triggerRef.current.contains(e.target as Node)) {
        setPickerOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPickerOpen(false);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [pickerOpen]);

  return (
    <NodeViewWrapper
      className={`md-callout md-callout-node md-callout-${current.id}`}
      data-callout={current.id}
    >
      <div ref={triggerRef} className="md-callout-head" contentEditable={false}>
        <button
          type="button"
          disabled={!editor.isEditable}
          onClick={() => setPickerOpen((v) => !v)}
          title="Change callout style"
          aria-haspopup="menu"
          aria-expanded={pickerOpen}
          className="md-callout-trigger"
        >
          <span className="md-callout-icon">{current.icon}</span>
          <span>{current.label}</span>
        </button>

        <AnimatePresence>
          {pickerOpen && (
            <motion.div
              role="menu"
              initial={{ opacity: 0, scale: 0.95, y: -3 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.95, y: -3 }}
              transition={{ type: 'spring', bounce: 0, duration: 0.18 }}
              style={{ transformOrigin: 'top left' }}
              className="md-popover absolute left-0 top-full z-40 mt-1.5 w-36 p-1"
            >
              {TONE_LIST.map((tone) => {
                const selected = tone.id === current.id;
                return (
                  <button
                    key={tone.id}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      updateAttributes({ tone: tone.id });
                      setPickerOpen(false);
                    }}
                    className="md-menu-row justify-between"
                  >
                    <span className="flex items-center gap-2">
                      <span className={`md-callout-swatch md-callout-swatch-${tone.id}`}>
                        {tone.icon}
                      </span>
                      <span>{tone.label}</span>
                    </span>
                    {selected && <Check size={12} className="opacity-70" />}
                  </button>
                );
              })}
            </motion.div>
          )}
        </AnimatePresence>
      </div>

      <NodeViewContent className="md-callout-body" />
    </NodeViewWrapper>
  );
};
