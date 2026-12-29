import type { FC } from 'react';
import { motion } from 'motion/react';
import { X } from '../Common/Icons';

export interface OutlineHeading {
  id: string;
  level: number;
  text: string;
  pos: number;
}

interface MarkdownOutlineProps {
  headings: OutlineHeading[];
  activeHeadingId: string | null;
  onJump: (heading: OutlineHeading) => void;
  onClose: () => void;
}

export const MarkdownOutline: FC<MarkdownOutlineProps> = ({
  headings,
  activeHeadingId,
  onJump,
  onClose,
}) => {
  return (
    <motion.aside
      initial={{ opacity: 0, width: 0 }}
      animate={{ opacity: 1, width: 228 }}
      exit={{ opacity: 0, width: 0 }}
      transition={{ type: 'spring', bounce: 0, duration: 0.28 }}
      aria-label="Contents"
      className="md-outline-rail flex h-full shrink-0 flex-col overflow-hidden"
    >
      <div className="flex w-[228px] shrink-0 items-center justify-between px-4 pb-2 pt-3.5">
        <span className="text-[11px] font-semibold tracking-[0.01em] text-[var(--md-ink-tertiary)]">
          Contents
        </span>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close contents"
          className="md-icon-btn h-6 w-6"
        >
          <X size={12} />
        </button>
      </div>
      <nav className="flex-1 w-[228px] overflow-y-auto px-2.5 pb-6 space-y-0.5 scrollbar-none">
        {headings.length === 0 ? (
          <p className="px-2.5 py-2 text-[12px] leading-[1.55] text-[var(--md-ink-tertiary)]">
            Headings in this document will appear here as a live table of contents.
          </p>
        ) : (
          headings.map((heading) => {
            const isActive = heading.id === activeHeadingId;
            return (
              <button
                key={heading.id}
                type="button"
                aria-current={isActive ? 'location' : undefined}
                onClick={() => onJump(heading)}
                style={{ paddingLeft: `${10 + Math.max(0, heading.level - 1) * 11}px` }}
                className="md-outline-item"
                data-active={isActive ? 'true' : undefined}
                data-level={heading.level}
              >
                <span className="truncate">{heading.text || 'Untitled'}</span>
              </button>
            );
          })
        )}
      </nav>
    </motion.aside>
  );
};
