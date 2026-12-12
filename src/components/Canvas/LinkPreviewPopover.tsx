import { type FC, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChevronRight, PanelLeft, Pencil, Unlink2 } from '../Common/Icons';
import { useNotesStore } from '../../store/useNotesStore';
import { resolveLinkTarget } from '../../utils/backlinkIndex';
import { getElementLabelPreview } from '../../utils/links';
import { navigateToInternalLink } from '../../utils/linkNavigation';

export interface ActiveLinkPopoverState {
  targetSectionId: string;
  targetElementId?: string;
  displayText: string;
  rect: { left: number; top: number; bottom: number };
}

interface LinkPreviewPopoverProps {
  state: ActiveLinkPopoverState;
  onMouseEnter: () => void;
  onMouseLeave: () => void;
  onRename?: (newText: string) => void;
  onUnlink?: () => void;
  onClose: () => void;
}

export const LinkPreviewPopover: FC<LinkPreviewPopoverProps> = ({
  state,
  onMouseEnter,
  onMouseLeave,
  onRename,
  onUnlink,
  onClose,
}) => {
  const notebooks = useNotesStore((s) => s.notebooks);
  const resolved = resolveLinkTarget(notebooks, state.targetSectionId, state.targetElementId);
  const [editingLabel, setEditingLabel] = useState(false);
  const [labelDraft, setLabelDraft] = useState(state.displayText);

  const width = 276;
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1200;
  const vh = typeof window !== 'undefined' ? window.innerHeight : 800;
  const left = Math.max(12, Math.min(state.rect.left, vw - width - 12));
  const openAbove = state.rect.bottom + 140 > vh && state.rect.top > 150;
  const top = openAbove ? Math.max(12, state.rect.top - 128) : state.rect.bottom + 6;

  const previewText = resolved.isBroken
    ? resolved.section && resolved.elementBroken
      ? 'Target block was deleted'
      : 'Target section was deleted or moved to trash'
    : resolved.element
    ? getElementLabelPreview(resolved.element)
    : resolved.section?.elements.find((el) => el.type === 'text')
    ? getElementLabelPreview(resolved.section.elements.find((el) => el.type === 'text')!)
    : `${resolved.section?.elements.length ?? 0} item${(resolved.section?.elements.length ?? 0) === 1 ? '' : 's'} on canvas`;

  return createPortal(
    <div
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onPointerDown={(e) => e.stopPropagation()}
      style={{ position: 'fixed', left, top, width }}
      className="app-material z-[10060] rounded-xl border border-[var(--ui-line)] p-2.5 text-xs text-[var(--ui-ink)] shadow-xl no-drag"
      role="dialog"
      aria-label="Link preview"
    >
      <div className="mb-1 flex items-center justify-between gap-2">
        {resolved.isBroken ? (
          <span className="rounded bg-red-500/12 px-1.5 py-0.5 text-[10.5px] font-semibold text-red-600 dark:text-red-400">
            Broken link
          </span>
        ) : (
          <span className="truncate text-[10.5px] font-medium text-[var(--ui-muted)]">
            {resolved.notebook?.name} › {resolved.section?.name}
          </span>
        )}
      </div>

      <p className="mb-2 line-clamp-2 text-[11.5px] leading-snug text-[var(--ui-ink)]/90">
        {previewText}
      </p>

      {editingLabel && onRename ? (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (labelDraft.trim()) onRename(labelDraft.trim());
            setEditingLabel(false);
            onClose();
          }}
          className="mb-2 flex items-center gap-1"
        >
          <input
            type="text"
            value={labelDraft}
            onChange={(e) => setLabelDraft(e.target.value)}
            autoFocus
            className="min-w-0 flex-1 rounded-md border border-[var(--ui-line)] bg-[var(--ui-fill)] px-2 py-1 text-[11px] outline-none focus:border-[var(--ui-accent)]"
          />
          <button
            type="submit"
            className="app-action rounded-md px-2 py-1 text-[11px] font-semibold cursor-pointer"
          >
            Save
          </button>
        </form>
      ) : (
        <div className="flex items-center gap-1 border-t border-[var(--ui-line)] pt-1.5">
          {!resolved.isBroken && (
            <>
              <button
                type="button"
                onClick={() => {
                  navigateToInternalLink(state.targetSectionId, state.targetElementId);
                  onClose();
                }}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[var(--ui-accent)] hover:bg-[var(--ui-fill)] cursor-pointer"
              >
                <ChevronRight size={12} />
                Open
              </button>
              <button
                type="button"
                title="Open in split view to the right"
                onClick={() => {
                  navigateToInternalLink(state.targetSectionId, state.targetElementId, {
                    openInSplit: 'right',
                  });
                  onClose();
                }}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium text-[var(--ui-muted)] hover:bg-[var(--ui-fill)] hover:text-[var(--ui-ink)] cursor-pointer"
              >
                <PanelLeft size={12} />
                Split
              </button>
            </>
          )}
          {onRename && (
            <button
              type="button"
              title="Edit display text"
              onClick={() => {
                setLabelDraft(state.displayText);
                setEditingLabel(true);
              }}
              className="ml-auto flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-[var(--ui-muted)] hover:bg-[var(--ui-fill)] hover:text-[var(--ui-ink)] cursor-pointer"
            >
              <Pencil size={11} />
            </button>
          )}
          {onUnlink && (
            <button
              type="button"
              title="Remove link"
              onClick={() => {
                onUnlink();
                onClose();
              }}
              className="flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer"
            >
              <Unlink2 size={12} />
            </button>
          )}
        </div>
      )}
    </div>,
    document.body
  );
};
