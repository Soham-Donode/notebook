import { type FC, useMemo, useState } from 'react';
import {
  ChevronDown,
  ChevronRight,
  Link2,
  PanelLeft,
  X,
} from '../Common/Icons';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import {
  backlinkIndex,
  findUnlinkedMentions,
  type UnlinkedMentionOccurrence,
} from '../../utils/backlinkIndex';
import { findLeaf, getActiveTab } from '../../utils/editorLayout';
import { buildInternalLinkHtml, replaceUnlinkedMentionInHtml } from '../../utils/links';
import { navigateToInternalLink } from '../../utils/linkNavigation';

export const BacklinksPanel: FC = () => {
  const isOpen = useUiStore((s) => Boolean(s.isBacklinksPanelOpen));
  const filterId = useUiStore(s => s.backlinkElementId);
  const setBacklinksPanelOpen = useUiStore((s) => s.setBacklinksPanelOpen);
  const notebooks = useNotesStore((s) => s.notebooks);
  const editorLayout = useNotesStore((s) => s.editorLayout);
  const activeNotebookId = useNotesStore((s) => s.activeNotebookId);
  const activeSectionId = useNotesStore((s) => s.activeSectionId);
  const updateElement = useNotesStore((s) => s.updateElement);

  const [unlinkedOpen, setUnlinkedOpen] = useState(true);

  const activeContext = useMemo(() => {
    const activeLeaf = findLeaf(editorLayout.root, editorLayout.activePaneId);
    const activeTab = getActiveTab(activeLeaf);
    const nbId = activeTab?.notebookId ?? activeNotebookId;
    const secId = activeTab?.sectionId ?? activeSectionId;
    const nb = notebooks.find((n) => n.id === nbId);
    const sec = nb?.sections.find((s) => s.id === secId);
    return { notebook: nb, section: sec };
  }, [editorLayout, activeNotebookId, activeSectionId, notebooks]);

  const elementId = filterId && activeContext.section?.elements.some(el => el.id === filterId) ? filterId : undefined;
  const { backlinkGroups, totalBacklinks, unlinkedGroups, totalUnlinked } = useMemo(() => {
    backlinkIndex.syncNotebooks(notebooks);
    const secId = activeContext.section?.id;
    if (!secId) {
      return {
        backlinkGroups: [],
        totalBacklinks: 0,
        unlinkedGroups: [],
        totalUnlinked: 0,
      };
    }
    const groups = backlinkIndex.getIncomingBacklinks(secId, elementId);
    const backlinkCount = groups.reduce((acc, g) => acc + g.occurrences.length, 0);
    const mentions = isOpen && !elementId ? findUnlinkedMentions(notebooks, secId) : [];
    const mentionCount = mentions.reduce((acc, g) => acc + g.mentions.length, 0);
    return {
      backlinkGroups: groups,
      totalBacklinks: backlinkCount,
      unlinkedGroups: mentions,
      totalUnlinked: mentionCount,
    };
  }, [notebooks, activeContext.section?.id, isOpen, elementId]);

  const handleLinkMention = (mention: UnlinkedMentionOccurrence) => {
    const targetNb = activeContext.notebook;
    const targetSec = activeContext.section;
    if (!targetNb || !targetSec) return;

    const sourceNb = notebooks.find((n) => n.id === mention.sourceNotebookId);
    const sourceSec = sourceNb?.sections.find((s) => s.id === mention.sourceSectionId);
    const sourceEl = sourceSec?.elements.find((el) => el.id === mention.sourceElementId);
    if (!sourceEl || sourceEl.type !== 'text') return;

    const linkHtml = buildInternalLinkHtml({
      targetNotebookId: targetNb.id,
      targetSectionId: targetSec.id,
      displayText: mention.matchedText,
      labelMode: 'auto',
    });

    const { html: nextHtml, replaced } = replaceUnlinkedMentionInHtml(
      sourceEl.content,
      mention.matchedText,
      linkHtml,
      mention.occurrenceIndex
    );
    if (!replaced) return;

    updateElement(
      sourceEl.id,
      { content: nextHtml },
      true,
      { notebookId: mention.sourceNotebookId, sectionId: mention.sourceSectionId }
    );
    window.dispatchEvent(
      new CustomEvent('notebook-toast', { detail: `Linked mention in "${mention.sourceSectionName}"` })
    );
  };

  if (!isOpen) return null;

  return (
    <aside
      aria-label="Backlinks panel"
      className="app-material fixed right-3 top-12 bottom-3 z-45 flex w-[340px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-[var(--ui-line)] text-[var(--ui-ink)] shadow-2xl no-drag"
    >
      <header className="flex items-center justify-between gap-2 border-b border-[var(--ui-line)] px-3.5 py-2.5">
        <div className="flex min-w-0 items-center gap-2">
          <Link2 size={15} className="shrink-0 text-[var(--ui-accent)]" />
          <div className="min-w-0">
            <h2 className="truncate text-[13px] font-semibold">Backlinks</h2>
            {activeContext.section && (
              <p className="truncate text-[11px] text-[var(--ui-muted)]">
                {activeContext.notebook?.name} › {activeContext.section.name}
              </p>
            )}
          </div>
        </div>
        <button
          type="button"
          aria-label="Close backlinks panel"
          onClick={() => setBacklinksPanelOpen(false)}
          className="app-control flex size-7 items-center justify-center rounded-full text-[var(--ui-muted)] hover:bg-[var(--ui-fill)] hover:text-[var(--ui-ink)] cursor-pointer"
        >
          <X size={14} />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-3 py-3 space-y-4">
        {elementId && <div className="flex justify-between text-xs">
          <span>References to this item</span>
          <button className="text-[var(--ui-accent)]" onClick={() => setBacklinksPanelOpen(true)}>Show whole section</button>
        </div>}
        {/* Linked Mentions */}
        <section aria-label="Linked mentions">
          <div className="mb-2 flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[var(--ui-muted)]">
              Linked mentions
            </span>
            <span className="rounded-full bg-[var(--ui-fill)] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[var(--ui-muted)]">
              {totalBacklinks}
            </span>
          </div>

          {backlinkGroups.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[var(--ui-line)] px-3 py-4 text-center text-xs text-[var(--ui-muted)]">
              No incoming links yet. Type <kbd className="rounded border border-[var(--ui-line)] px-1 py-0.5 text-[10px]">[[</kbd> in any note to link here.
            </div>
          ) : (
            <div className="space-y-2.5">
              {backlinkGroups.map((group) => (
                <div
                  key={`${group.sourceNotebookId}:${group.sourceSectionId}`}
                  className="rounded-xl border border-[var(--ui-line)] bg-[var(--ui-fill)]/55 p-2"
                >
                  <div className="mb-1.5 flex items-center justify-between gap-1.5 px-1">
                    <button
                      type="button"
                      onClick={() => navigateToInternalLink(group.sourceSectionId)}
                      className="min-w-0 flex-1 text-left cursor-pointer group"
                    >
                      <span className="block truncate text-[12px] font-semibold group-hover:text-[var(--ui-accent)]">
                        {group.sourceSectionName}
                      </span>
                      <span className="block truncate text-[10.5px] text-[var(--ui-muted)]">
                        {group.sourceNotebookName}
                      </span>
                    </button>
                    <button
                      type="button"
                      title="Open in split view to the right"
                      aria-label={`Open ${group.sourceSectionName} in split view`}
                      onClick={() =>
                        navigateToInternalLink(group.sourceSectionId, undefined, {
                          openInSplit: 'right',
                        })
                      }
                      className="app-control flex size-6 shrink-0 items-center justify-center rounded-md text-[var(--ui-muted)] hover:bg-[var(--ui-press)] hover:text-[var(--ui-ink)] cursor-pointer"
                    >
                      <PanelLeft size={13} />
                    </button>
                  </div>

                  <div className="space-y-1">
                    {group.occurrences.map((occ, idx) => (
                      <button
                        key={`${occ.sourceElementId}-${idx}`}
                        type="button"
                        onClick={() =>
                          navigateToInternalLink(occ.sourceSectionId, occ.sourceElementId)
                        }
                        className="block w-full rounded-lg bg-white/70 dark:bg-black/20 px-2.5 py-1.5 text-left text-[11.5px] leading-relaxed text-[var(--ui-ink)]/90 transition-colors hover:bg-[var(--ui-selection)] cursor-pointer"
                      >
                        <span className="mr-1.5 text-[10px] font-semibold text-[var(--ui-muted)]">{occ.kind === 'embed' ? 'Live embed' : 'Link'}</span>
                        <span className="text-[var(--ui-muted)]">{occ.snippetBefore}</span>
                        <mark className="rounded bg-[var(--ui-selection)] px-0.5 font-semibold text-[var(--ui-accent)]">
                          {occ.snippetMatch}
                        </mark>
                        <span className="text-[var(--ui-muted)]">{occ.snippetAfter}</span>
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Unlinked Mentions */}
        {!elementId && <section aria-label="Unlinked mentions" className="border-t border-[var(--ui-line)] pt-3">
          <button
            type="button"
            onClick={() => setUnlinkedOpen((v) => !v)}
            className="mb-2 flex w-full items-center justify-between px-1 text-left cursor-pointer"
          >
            <span className="flex items-center gap-1 text-[11px] font-semibold uppercase tracking-wider text-[var(--ui-muted)]">
              {unlinkedOpen ? <ChevronDown size={13} /> : <ChevronRight size={13} />}
              Unlinked mentions
            </span>
            <span className="rounded-full bg-[var(--ui-fill)] px-2 py-0.5 text-[10.5px] font-semibold tabular-nums text-[var(--ui-muted)]">
              {totalUnlinked}
            </span>
          </button>

          {unlinkedOpen && (
            unlinkedGroups.length === 0 ? (
              <div className="rounded-xl border border-dashed border-[var(--ui-line)] px-3 py-3 text-center text-[11.5px] text-[var(--ui-muted)]">
                No unlinked mentions found.
              </div>
            ) : (
              <div className="space-y-2">
                {unlinkedGroups.map((group) => (
                  <div
                    key={`${group.sourceNotebookId}:${group.sourceSectionId}`}
                    className="rounded-xl border border-[var(--ui-line)] bg-[var(--ui-fill)]/40 p-2"
                  >
                    <div className="mb-1 flex items-center justify-between gap-1 px-1">
                      <span className="truncate text-[11.5px] font-semibold">
                        {group.sourceSectionName}{' '}
                        <span className="font-normal text-[var(--ui-muted)]">
                          · {group.sourceNotebookName}
                        </span>
                      </span>
                    </div>
                    <div className="space-y-1">
                      {group.mentions.map((mention, idx) => (
                        <div
                          key={`${mention.sourceElementId}-${idx}`}
                          className="flex items-start justify-between gap-2 rounded-lg bg-white/60 dark:bg-black/20 px-2 py-1.5 text-[11px]"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              navigateToInternalLink(
                                mention.sourceSectionId,
                                mention.sourceElementId
                              )
                            }
                            className="min-w-0 flex-1 text-left leading-relaxed cursor-pointer"
                          >
                            <span className="text-[var(--ui-muted)]">{mention.snippetBefore}</span>
                            <span className="font-semibold underline decoration-dotted">
                              {mention.snippetMatch}
                            </span>
                            <span className="text-[var(--ui-muted)]">{mention.snippetAfter}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleLinkMention(mention)}
                            className="app-action shrink-0 rounded-md px-2 py-0.5 text-[10.5px] font-semibold cursor-pointer"
                          >
                            Link
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            )
          )}
        </section>}
      </div>
    </aside>
  );
};
