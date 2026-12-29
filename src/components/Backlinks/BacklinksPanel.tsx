import { type FC, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  Check,
  ChevronRight,
  Copy,
  FileMarkdown,
  FileText,
  Layers,
  Link2,
  PanelLeft,
  Search,
  X,
} from '../Common/Icons';
import { useNotesStore } from '../../store/useNotesStore';
import { useUiStore } from '../../store/useUiStore';
import {
  backlinkIndex,
  findUnlinkedMentions,
  type BacklinkOccurrence,
  type UnlinkedMentionOccurrence,
} from '../../utils/backlinkIndex';
import { findLeaf, getActiveTab } from '../../utils/editorLayout';
import { buildInternalLinkHtml, replaceUnlinkedMentionInHtml } from '../../utils/links';
import { copyInternalLinkToClipboard, navigateToInternalLink } from '../../utils/linkNavigation';
import type { SectionKind } from '../../types';

type PanelTab = 'incoming' | 'outgoing' | 'unlinked';

interface GraphNode {
  id: string;
  sectionId: string;
  label: string;
  notebookName: string;
  kind?: SectionKind;
  refCount: number;
  relation: 'incoming' | 'outgoing' | 'unlinked';
}

interface EdgePath {
  id: string;
  d: string;
  x1: number;
  y1: number;
  x2: number;
  y2: number;
  relation: GraphNode['relation'];
}

function SectionKindIcon({ kind, size = 12.5 }: { kind?: SectionKind; size?: number }) {
  if (kind === 'markdown') return <FileMarkdown size={size} />;
  if (kind === 'a4-pages' || kind === 'document') return <FileText size={size} />;
  return <Layers size={size} />;
}

const MAX_SIDE_NODES = 4;
const MAX_MENTION_NODES = 3;

const RELATION_STYLE: Record<
  GraphNode['relation'],
  {
    stroke: string;
    dot: string;
    ring: string;
    label: string;
  }
> = {
  incoming: {
    stroke: '#10b981',
    dot: 'bg-emerald-500 dark:bg-emerald-400',
    ring: 'hover:border-emerald-500/45 dark:hover:border-emerald-400/45',
    label: 'links here',
  },
  outgoing: {
    stroke: '#3b82f6',
    dot: 'bg-blue-500 dark:bg-blue-400',
    ring: 'hover:border-blue-500/45 dark:hover:border-blue-400/45',
    label: 'linked from here',
  },
  unlinked: {
    stroke: '#94a3b8',
    dot: 'border border-dashed border-[var(--ui-muted)] bg-transparent',
    ring: 'border-dashed hover:border-[var(--ui-ink)]/35',
    label: 'unlinked mention',
  },
};

interface LocalGraphProps {
  centerLabel: string;
  centerNotebook?: string;
  centerKind?: SectionKind;
  incoming: GraphNode[];
  outgoing: GraphNode[];
  mentions: GraphNode[];
  totalIncoming: number;
  totalOutgoing: number;
  totalMentions: number;
  onOpenSection: (sectionId: string, split?: boolean) => void;
  onSelectTab: (tab: PanelTab) => void;
}

const LocalGraph: FC<LocalGraphProps> = ({
  centerLabel,
  centerKind,
  incoming,
  outgoing,
  mentions,
  totalIncoming,
  totalOutgoing,
  totalMentions,
  onOpenSection,
  onSelectTab,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const centerRef = useRef<HTMLDivElement>(null);
  const nodeRefs = useRef<Map<string, HTMLButtonElement>>(new Map());
  const [edges, setEdges] = useState<EdgePath[]>([]);
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 });

  const visibleIn = useMemo(() => incoming.slice(0, MAX_SIDE_NODES), [incoming]);
  const visibleOut = useMemo(() => outgoing.slice(0, MAX_SIDE_NODES), [outgoing]);
  const visibleMentions = useMemo(() => mentions.slice(0, MAX_MENTION_NODES), [mentions]);
  const hiddenIn = incoming.length - visibleIn.length;
  const hiddenOut = outgoing.length - visibleOut.length;
  const hiddenMentions = mentions.length - visibleMentions.length;

  const hasIn = visibleIn.length > 0;
  const hasOut = visibleOut.length > 0;
  const hasMentions = visibleMentions.length > 0;
  const isEmpty = !hasIn && !hasOut && !hasMentions;
  const isDual = hasIn && hasOut;

  const allVisible = useMemo(
    () => [...visibleIn, ...visibleOut, ...visibleMentions],
    [visibleIn, visibleOut, visibleMentions]
  );
  const hovered = allVisible.find((n) => n.id === hoveredId) ?? null;

  const measureEdges = useCallback(() => {
    const stage = stageRef.current;
    const center = centerRef.current;
    if (!stage || !center) return;

    const sRect = stage.getBoundingClientRect();
    const cRect = center.getBoundingClientRect();
    if (sRect.width === 0 || sRect.height === 0) return;

    const next: EdgePath[] = [];

    for (const node of visibleIn) {
      const el = nodeRefs.current.get(node.id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const x1 = r.right - sRect.left;
      const y1 = r.top + r.height / 2 - sRect.top;
      const x2 = cRect.left - sRect.left;
      const y2 = cRect.top + cRect.height / 2 - sRect.top;
      const dx = Math.max(18, (x2 - x1) * 0.52);
      next.push({
        id: node.id,
        d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
        x1,
        y1,
        x2,
        y2,
        relation: 'incoming',
      });
    }

    for (const node of visibleOut) {
      const el = nodeRefs.current.get(node.id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const x1 = cRect.right - sRect.left;
      const y1 = cRect.top + cRect.height / 2 - sRect.top;
      const x2 = r.left - sRect.left;
      const y2 = r.top + r.height / 2 - sRect.top;
      const dx = Math.max(18, (x2 - x1) * 0.52);
      next.push({
        id: node.id,
        d: `M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`,
        x1,
        y1,
        x2,
        y2,
        relation: 'outgoing',
      });
    }

    for (const node of visibleMentions) {
      const el = nodeRefs.current.get(node.id);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      const x1 = cRect.left + cRect.width / 2 - sRect.left;
      const y1 = cRect.bottom - sRect.top;
      const x2 = r.left + r.width / 2 - sRect.left;
      const y2 = r.top - sRect.top;
      const dy = Math.max(12, (y2 - y1) * 0.55);
      next.push({
        id: node.id,
        d: `M ${x1} ${y1} C ${x1} ${y1 + dy}, ${x2} ${y2 - dy}, ${x2} ${y2}`,
        x1,
        y1,
        x2,
        y2,
        relation: 'unlinked',
      });
    }

    setStageSize({ width: sRect.width, height: sRect.height });
    setEdges(next);
  }, [visibleIn, visibleOut, visibleMentions]);

  useLayoutEffect(() => {
    measureEdges();
    const stage = stageRef.current;
    if (!stage || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => measureEdges());
    observer.observe(stage);
    return () => observer.disconnect();
  }, [measureEdges, centerLabel]);

  const setNodeRef = (id: string) => (el: HTMLButtonElement | null) => {
    if (el) nodeRefs.current.set(id, el);
    else nodeRefs.current.delete(id);
  };

  const renderNodeChip = (node: GraphNode, compact: boolean) => {
    const isHot = hoveredId === node.id;
    const isDim = hoveredId !== null && !isHot;
    const style = RELATION_STYLE[node.relation];

    return (
      <button
        key={node.id}
        ref={setNodeRef(node.id)}
        type="button"
        onMouseEnter={() => setHoveredId(node.id)}
        onMouseLeave={() => setHoveredId(null)}
        onClick={(e) => onOpenSection(node.sectionId, e.shiftKey)}
        title={`${node.notebookName} › ${node.label} (Shift+click to open in split)`}
        className={`group relative z-10 flex w-full cursor-pointer items-center gap-1.5 rounded-[8px] border border-[var(--ui-line)] bg-[var(--ui-surface)] text-left shadow-[0_1px_2px_rgb(0_0_0/12%),inset_0_0.5px_0_rgb(255_255_255/6%)] transition-all duration-150 active:scale-[0.97] ${
          compact ? 'px-2 py-1' : 'px-2.5 py-1.5'
        } ${style.ring} ${isDim ? 'opacity-35' : 'opacity-100'} ${
          isHot ? '-translate-y-px shadow-[0_4px_12px_-4px_rgb(0_0_0/32%)]' : ''
        }`}
      >
        <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${style.dot}`} />
        <span
          className={`min-w-0 flex-1 truncate font-medium tracking-[-0.008em] text-[var(--ui-ink)] ${
            compact ? 'text-[10.5px]' : 'text-[11px]'
          }`}
        >
          {node.label}
        </span>
        {node.refCount > 1 && (
          <span className="shrink-0 rounded bg-[var(--ui-fill)] px-1 py-px text-[9px] font-semibold tabular-nums text-[var(--ui-muted)]">
            {node.refCount}
          </span>
        )}
      </button>
    );
  };

  return (
    <div className="overflow-hidden rounded-[12px] border border-[var(--ui-line)] bg-[color-mix(in_srgb,var(--ui-surface)_65%,transparent)] shadow-[inset_0_0.5px_0_rgb(255_255_255/5%)]">
      {/* Dot-matrix architectural stage */}
      <div
        ref={stageRef}
        className="relative flex flex-col justify-center px-3 py-4"
        style={{ minHeight: isEmpty ? 92 : 112 }}
      >
        {/* Subtle infinite-canvas dot matrix */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 opacity-[0.08] dark:opacity-[0.11]"
          style={{
            backgroundImage: 'radial-gradient(circle, currentColor 0.75px, transparent 0.75px)',
            backgroundSize: '14px 14px',
          }}
        />

        {/* Crisp Bezier connector layer */}
        {stageSize.width > 0 && edges.length > 0 && (
          <svg
            width={stageSize.width}
            height={stageSize.height}
            className="pointer-events-none absolute inset-0 z-0 overflow-visible"
            aria-hidden="true"
          >
            {edges.map((edge) => {
              const isHot = hoveredId === edge.id;
              const isDim = hoveredId !== null && !isHot;
              const strokeColor = RELATION_STYLE[edge.relation].stroke;
              return (
                <g key={edge.id}>
                  {/* Main soft curve */}
                  <path
                    d={edge.d}
                    fill="none"
                    stroke={strokeColor}
                    strokeWidth={isHot ? 1.75 : 1.25}
                    strokeLinecap="round"
                    strokeDasharray={edge.relation === 'unlinked' ? '3 3' : undefined}
                    strokeOpacity={isHot ? 0.95 : isDim ? 0.14 : edge.relation === 'unlinked' ? 0.4 : 0.55}
                    style={{ transition: 'stroke-opacity 150ms ease, stroke-width 150ms ease' }}
                  />
                  {/* Terminal port dots */}
                  <circle
                    cx={edge.x1}
                    cy={edge.y1}
                    r={isHot ? 2.6 : 2}
                    fill={strokeColor}
                    fillOpacity={isHot ? 1 : isDim ? 0.2 : 0.75}
                    style={{ transition: 'r 140ms ease, fill-opacity 150ms ease' }}
                  />
                  <circle
                    cx={edge.x2}
                    cy={edge.y2}
                    r={isHot ? 2.8 : 2}
                    fill={strokeColor}
                    fillOpacity={isHot ? 1 : isDim ? 0.2 : 0.75}
                    style={{ transition: 'r 140ms ease, fill-opacity 150ms ease' }}
                  />
                </g>
              );
            })}
          </svg>
        )}

        {/* Flow rows */}
        {isEmpty ? (
          <div className="relative z-10 flex flex-col items-center gap-2 text-center">
            <div
              ref={centerRef}
              className="flex max-w-[180px] items-center gap-1.5 rounded-[10px] border border-[var(--ui-line)] bg-[var(--ui-surface)] px-3 py-1.5 shadow-[0_2px_8px_-2px_rgb(0_0_0/18%),inset_0_0.5px_0_rgb(255_255_255/10%)]"
            >
              <span className="shrink-0 text-[var(--ui-muted)]">
                <SectionKindIcon kind={centerKind} size={12} />
              </span>
              <span className="truncate text-[11.5px] font-semibold tracking-[-0.01em] text-[var(--ui-ink)]">
                {centerLabel}
              </span>
            </div>
            <span className="text-[10.5px] text-[var(--ui-muted)]">
              Isolated note · type <kbd className="font-mono text-[10px] text-[var(--ui-ink)]/70">[[</kbd> to connect
            </span>
          </div>
        ) : (
          <div className="relative z-10 flex flex-col gap-3.5">
            <div
              className={`grid items-center ${
                isDual
                  ? 'grid-cols-[minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,1fr)] gap-4'
                  : hasIn
                  ? 'grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)] gap-7'
                  : hasOut
                  ? 'grid-cols-[minmax(0,0.85fr)_minmax(0,1.15fr)] gap-7'
                  : 'grid-cols-1 justify-items-center'
              }`}
            >
              {/* Left column: Incoming */}
              {hasIn && (
                <div className="flex min-w-0 flex-col gap-1.5">
                  {visibleIn.map((n) => renderNodeChip(n, isDual))}
                  {hiddenIn > 0 && (
                    <button
                      type="button"
                      onClick={() => onSelectTab('incoming')}
                      className="self-start px-1.5 text-[9.5px] font-medium text-emerald-600 hover:underline dark:text-emerald-400 cursor-pointer"
                    >
                      +{hiddenIn} more
                    </button>
                  )}
                </div>
              )}

              {/* Center anchor: Active section */}
              <div
                ref={centerRef}
                className={`relative z-10 flex min-w-0 items-center justify-center gap-1.5 rounded-[10px] border border-[var(--ui-ink)]/18 bg-[var(--ui-surface)] shadow-[0_4px_14px_-4px_rgb(0_0_0/28%),inset_0_0.5px_0_rgb(255_255_255/14%)] ${
                  isDual ? 'px-2 py-2' : 'px-3 py-2'
                }`}
              >
                <span className="shrink-0 text-[var(--ui-accent)]">
                  <SectionKindIcon kind={centerKind} size={isDual ? 11.5 : 12.5} />
                </span>
                <span
                  className={`truncate font-semibold tracking-[-0.012em] text-[var(--ui-ink)] ${
                    isDual ? 'text-[10.5px]' : 'text-[11.5px]'
                  }`}
                  title={centerLabel}
                >
                  {centerLabel}
                </span>
              </div>

              {/* Right column: Outgoing */}
              {hasOut && (
                <div className="flex min-w-0 flex-col gap-1.5">
                  {visibleOut.map((n) => renderNodeChip(n, isDual))}
                  {hiddenOut > 0 && (
                    <button
                      type="button"
                      onClick={() => onSelectTab('outgoing')}
                      className="self-end px-1.5 text-[9.5px] font-medium text-blue-600 hover:underline dark:text-blue-400 cursor-pointer"
                    >
                      +{hiddenOut} more
                    </button>
                  )}
                </div>
              )}
            </div>

            {/* Bottom row: Unlinked mentions */}
            {hasMentions && (
              <div className="flex flex-wrap items-center justify-center gap-1.5 pt-2">
                {visibleMentions.map((n) => (
                  <div key={n.id} className="max-w-[110px]">
                    {renderNodeChip(n, true)}
                  </div>
                ))}
                {hiddenMentions > 0 && (
                  <button
                    type="button"
                    onClick={() => onSelectTab('unlinked')}
                    className="px-1.5 text-[9.5px] font-medium text-[var(--ui-muted)] hover:text-[var(--ui-ink)] cursor-pointer"
                  >
                    +{hiddenMentions} more
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Separate hairline legend / interactive hover readout bar */}
      <div className="flex h-7 items-center justify-between border-t border-[var(--ui-line)] bg-[var(--ui-fill)]/55 px-2.5 text-[10px]">
        {hovered ? (
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${RELATION_STYLE[hovered.relation].dot}`} />
            <span className="truncate font-medium text-[var(--ui-ink)]">{hovered.notebookName}</span>
            <span className="shrink-0 text-[var(--ui-muted)]">· {RELATION_STYLE[hovered.relation].label}</span>
            <ChevronRight size={11} className="ml-auto shrink-0 text-[var(--ui-muted)]" />
          </div>
        ) : (
          <div className="flex w-full items-center justify-between">
            <div className="flex items-center gap-2.5">
              <button
                type="button"
                onClick={() => onSelectTab('incoming')}
                className="flex cursor-pointer items-center gap-1 text-[var(--ui-muted)] transition hover:text-[var(--ui-ink)]"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 dark:bg-emerald-400" />
                <span>In</span>
                <span className="tabular-nums opacity-70">{totalIncoming}</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectTab('outgoing')}
                className="flex cursor-pointer items-center gap-1 text-[var(--ui-muted)] transition hover:text-[var(--ui-ink)]"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-blue-500 dark:bg-blue-400" />
                <span>Out</span>
                <span className="tabular-nums opacity-70">{totalOutgoing}</span>
              </button>
              <button
                type="button"
                onClick={() => onSelectTab('unlinked')}
                className="flex cursor-pointer items-center gap-1 text-[var(--ui-muted)] transition hover:text-[var(--ui-ink)]"
              >
                <span className="h-1.5 w-1.5 rounded-full border border-dashed border-[var(--ui-muted)]" />
                <span>Mentions</span>
                <span className="tabular-nums opacity-70">{totalMentions}</span>
              </button>
            </div>
            {!isEmpty && (
              <span className="hidden sm:inline text-[9.5px] text-[var(--ui-muted)]/75">
                Click to jump
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
};

export const BacklinksPanel: FC = () => {
  const isOpen = useUiStore((s) => Boolean(s.isBacklinksPanelOpen));
  const filterId = useUiStore((s) => s.backlinkElementId);
  const setBacklinksPanelOpen = useUiStore((s) => s.setBacklinksPanelOpen);
  const notebooks = useNotesStore((s) => s.notebooks);
  const editorLayout = useNotesStore((s) => s.editorLayout);
  const activeNotebookId = useNotesStore((s) => s.activeNotebookId);
  const activeSectionId = useNotesStore((s) => s.activeSectionId);
  const updateElement = useNotesStore((s) => s.updateElement);

  const [tab, setTab] = useState<PanelTab>('incoming');
  const [query, setQuery] = useState('');
  const [copiedLink, setCopiedLink] = useState(false);

  const sectionLookup = useMemo(() => {
    const map = new Map<string, { name: string; notebookName: string; kind?: SectionKind }>();
    for (const nb of notebooks) {
      if (nb.trashedAt) continue;
      for (const sec of nb.sections) {
        map.set(sec.id, { name: sec.name, notebookName: nb.name, kind: sec.kind });
      }
    }
    return map;
  }, [notebooks]);

  const activeContext = useMemo(() => {
    const activeLeaf = findLeaf(editorLayout.root, editorLayout.activePaneId);
    const activeTab = getActiveTab(activeLeaf);
    const nbId = activeTab?.notebookId ?? activeNotebookId;
    const secId = activeTab?.sectionId ?? activeSectionId;
    const nb = notebooks.find((n) => n.id === nbId);
    const sec = nb?.sections.find((s) => s.id === secId);
    return { notebook: nb, section: sec };
  }, [editorLayout, activeNotebookId, activeSectionId, notebooks]);

  const elementId =
    filterId && activeContext.section?.elements.some((el) => el.id === filterId)
      ? filterId
      : undefined;

  const { backlinkGroups, totalBacklinks, outgoingGroups, totalOutgoing, unlinkedGroups, totalUnlinked } =
    useMemo(() => {
      if (!isOpen) {
        return {
          backlinkGroups: [],
          totalBacklinks: 0,
          outgoingGroups: [],
          totalOutgoing: 0,
          unlinkedGroups: [],
          totalUnlinked: 0,
        };
      }
      backlinkIndex.syncNotebooks(notebooks);
      const secId = activeContext.section?.id;
      if (!secId) {
        return {
          backlinkGroups: [],
          totalBacklinks: 0,
          outgoingGroups: [],
          totalOutgoing: 0,
          unlinkedGroups: [],
          totalUnlinked: 0,
        };
      }
      const incoming = backlinkIndex.getIncomingBacklinks(secId, elementId);
      const incomingCount = incoming.reduce((acc, g) => acc + g.occurrences.length, 0);

      const rawOutgoing = backlinkIndex.getOutgoingLinks(secId);
      const outMap = new Map<
        string,
        {
          targetSectionId: string;
          targetSectionName: string;
          targetNotebookName: string;
          targetKind?: SectionKind;
          occurrences: BacklinkOccurrence[];
        }
      >();
      for (const occ of rawOutgoing) {
        if (occ.targetSectionId === secId && !occ.targetElementId) continue;
        const meta = sectionLookup.get(occ.targetSectionId);
        let group = outMap.get(occ.targetSectionId);
        if (!group) {
          group = {
            targetSectionId: occ.targetSectionId,
            targetSectionName: meta?.name ?? occ.displayText ?? 'Untitled',
            targetNotebookName: meta?.notebookName ?? 'Notebook',
            targetKind: meta?.kind,
            occurrences: [],
          };
          outMap.set(occ.targetSectionId, group);
        }
        group.occurrences.push(occ);
      }
      const outGroups = Array.from(outMap.values());
      const outCount = outGroups.reduce((acc, g) => acc + g.occurrences.length, 0);

      const mentions = isOpen && !elementId ? findUnlinkedMentions(notebooks, secId) : [];
      const mentionCount = mentions.reduce((acc, g) => acc + g.mentions.length, 0);

      return {
        backlinkGroups: incoming,
        totalBacklinks: incomingCount,
        outgoingGroups: outGroups,
        totalOutgoing: outCount,
        unlinkedGroups: mentions,
        totalUnlinked: mentionCount,
      };
    }, [notebooks, activeContext.section?.id, isOpen, elementId, sectionLookup]);

  // Build grouped node lists for the directional flow map
  const { incomingNodes, outgoingNodes, mentionNodes } = useMemo(() => {
    const incomingNodes: GraphNode[] = backlinkGroups.map((g) => ({
      id: `in-${g.sourceSectionId}`,
      sectionId: g.sourceSectionId,
      label: g.sourceSectionName,
      notebookName: g.sourceNotebookName,
      kind: sectionLookup.get(g.sourceSectionId)?.kind,
      refCount: g.occurrences.length,
      relation: 'incoming',
    }));
    const outgoingNodes: GraphNode[] = outgoingGroups.map((g) => ({
      id: `out-${g.targetSectionId}`,
      sectionId: g.targetSectionId,
      label: g.targetSectionName,
      notebookName: g.targetNotebookName,
      kind: g.targetKind,
      refCount: g.occurrences.length,
      relation: 'outgoing',
    }));
    const mentionNodes: GraphNode[] = unlinkedGroups.map((g) => ({
      id: `un-${g.sourceSectionId}`,
      sectionId: g.sourceSectionId,
      label: g.sourceSectionName,
      notebookName: g.sourceNotebookName,
      kind: sectionLookup.get(g.sourceSectionId)?.kind,
      refCount: g.mentions.length,
      relation: 'unlinked',
    }));
    return { incomingNodes, outgoingNodes, mentionNodes };
  }, [backlinkGroups, outgoingGroups, unlinkedGroups, sectionLookup]);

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

  const handleLinkAllInSection = (mentions: UnlinkedMentionOccurrence[]) => {
    // Process in reverse occurrenceIndex order per element so earlier indices remain valid
    const sorted = [...mentions].sort((a, b) => b.occurrenceIndex - a.occurrenceIndex);
    for (const mention of sorted) {
      handleLinkMention(mention);
    }
  };

  const handleCopyDeepLink = async () => {
    if (!activeContext.section) return;
    await copyInternalLinkToClipboard(activeContext.section.id, elementId, undefined);
    setCopiedLink(true);
    setTimeout(() => setCopiedLink(false), 1500);
  };

  const normalizedQuery = query.trim().toLowerCase();
  const filteredIncoming = useMemo(
    () =>
      !normalizedQuery
        ? backlinkGroups
        : backlinkGroups.filter(
            (g) =>
              g.sourceSectionName.toLowerCase().includes(normalizedQuery) ||
              g.sourceNotebookName.toLowerCase().includes(normalizedQuery) ||
              g.occurrences.some((o) =>
                `${o.snippetBefore} ${o.snippetMatch} ${o.snippetAfter}`
                  .toLowerCase()
                  .includes(normalizedQuery)
              )
          ),
    [backlinkGroups, normalizedQuery]
  );

  const filteredOutgoing = useMemo(
    () =>
      !normalizedQuery
        ? outgoingGroups
        : outgoingGroups.filter(
            (g) =>
              g.targetSectionName.toLowerCase().includes(normalizedQuery) ||
              g.targetNotebookName.toLowerCase().includes(normalizedQuery)
          ),
    [outgoingGroups, normalizedQuery]
  );

  const filteredUnlinked = useMemo(
    () =>
      !normalizedQuery
        ? unlinkedGroups
        : unlinkedGroups.filter(
            (g) =>
              g.sourceSectionName.toLowerCase().includes(normalizedQuery) ||
              g.sourceNotebookName.toLowerCase().includes(normalizedQuery) ||
              g.mentions.some((m) =>
                `${m.snippetBefore} ${m.snippetMatch} ${m.snippetAfter}`
                  .toLowerCase()
                  .includes(normalizedQuery)
              )
          ),
    [unlinkedGroups, normalizedQuery]
  );

  const totalConnections = totalBacklinks + totalOutgoing;
  const showSearch = totalBacklinks + totalOutgoing + totalUnlinked >= 3 || Boolean(query);

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.aside
          initial={{ opacity: 0, x: 18, scale: 0.985 }}
          animate={{ opacity: 1, x: 0, scale: 1 }}
          exit={{ opacity: 0, x: 18, scale: 0.985 }}
          transition={{ type: 'spring', bounce: 0, duration: 0.24 }}
          aria-label="Connections panel"
          className="app-material fixed right-3 top-12 bottom-3 z-45 flex w-[332px] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-2xl border border-[var(--ui-line)] text-[var(--ui-ink)] shadow-2xl no-drag"
        >
          {/* Compact refined header */}
          <header className="flex items-center justify-between gap-2 border-b border-[var(--ui-line)] px-3.5 py-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[var(--ui-selection)] text-[var(--ui-accent)]">
                <Link2 size={14} />
              </span>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="truncate text-[13px] font-semibold tracking-[-0.012em] leading-tight">
                    Connections
                  </h2>
                  {totalConnections > 0 && (
                    <span className="rounded-full bg-[var(--ui-fill)] px-1.5 py-px text-[10px] font-semibold tabular-nums text-[var(--ui-muted)]">
                      {totalConnections}
                    </span>
                  )}
                </div>
                {activeContext.section && (
                  <p className="truncate text-[11px] text-[var(--ui-muted)] leading-snug">
                    {activeContext.notebook?.name} › {activeContext.section.name}
                  </p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-0.5">
              {activeContext.section && (
                <button
                  type="button"
                  title={copiedLink ? 'Copied deep link' : 'Copy internal link'}
                  aria-label="Copy internal link"
                  onClick={() => void handleCopyDeepLink()}
                  className="pane-utility-btn"
                >
                  {copiedLink ? <Check size={13} className="text-emerald-500" /> : <Copy size={13} />}
                </button>
              )}
              <button
                type="button"
                aria-label="Close backlinks panel"
                onClick={() => setBacklinksPanelOpen(false)}
                className="pane-utility-btn"
              >
                <X size={13.5} />
              </button>
            </div>
          </header>

          {/* Directional local flow map */}
          {activeContext.section && (
            <div className="px-3 pt-3">
              <LocalGraph
                centerLabel={activeContext.section.name}
                centerKind={activeContext.section.kind}
                incoming={incomingNodes}
                outgoing={outgoingNodes}
                mentions={mentionNodes}
                totalIncoming={totalBacklinks}
                totalOutgoing={totalOutgoing}
                totalMentions={totalUnlinked}
                onSelectTab={setTab}
                onOpenSection={(sectionId, split) =>
                  navigateToInternalLink(
                    sectionId,
                    undefined,
                    split ? { openInSplit: 'right' } : undefined
                  )
                }
              />
            </div>
          )}

          {/* Segmented Incoming / Outgoing / Unlinked tabs */}
          <div className="px-3 pt-3">
            {elementId && (
              <div className="mb-2 flex items-center justify-between rounded-lg bg-[var(--ui-selection)] px-2.5 py-1.5 text-[11px]">
                <span className="font-medium text-[var(--ui-ink)]">Filtered to selected item</span>
                <button
                  type="button"
                  onClick={() => setBacklinksPanelOpen(true)}
                  className="cursor-pointer font-semibold text-[var(--ui-accent)] hover:underline"
                >
                  Show all
                </button>
              </div>
            )}

            <div
              role="tablist"
              aria-label="Connection types"
              className="grid grid-cols-3 gap-0.5 rounded-[10px] border border-[var(--ui-line)] bg-[var(--ui-fill)] p-0.5"
            >
              {(
                [
                  { id: 'incoming' as const, label: 'In', count: totalBacklinks },
                  { id: 'outgoing' as const, label: 'Out', count: totalOutgoing },
                  { id: 'unlinked' as const, label: 'Mentions', count: totalUnlinked },
                ] as const
              ).map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    role="tab"
                    aria-selected={active}
                    onClick={() => setTab(item.id)}
                    className={`relative flex h-7 cursor-pointer items-center justify-center gap-1 rounded-[7.5px] text-[11.5px] font-medium transition ${
                      active ? 'text-[var(--ui-ink)]' : 'text-[var(--ui-muted)] hover:text-[var(--ui-ink)]'
                    }`}
                  >
                    {active && (
                      <motion.span
                        layoutId="backlinks-tab-thumb"
                        transition={{ type: 'spring', bounce: 0, duration: 0.24 }}
                        className="absolute inset-0 rounded-[7.5px] bg-white shadow-xs dark:bg-white/[0.12]"
                      />
                    )}
                    <span className="relative z-10">{item.label}</span>
                    <span className="relative z-10 text-[10px] tabular-nums opacity-65">
                      {item.count}
                    </span>
                  </button>
                );
              })}
            </div>

            {showSearch && (
              <div className="relative mt-2.5">
                <Search
                  size={12.5}
                  className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-[var(--ui-muted)]"
                />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Filter connections…"
                  className="h-8 w-full rounded-[9px] border border-[var(--ui-line)] bg-[var(--ui-fill)] pl-8 pr-7 text-[12px] text-[var(--ui-ink)] placeholder:text-[var(--ui-muted)]/75 focus:border-[var(--ui-accent)]/60 focus:outline-none"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="Clear filter"
                    onClick={() => setQuery('')}
                    className="absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer text-[var(--ui-muted)] hover:text-[var(--ui-ink)]"
                  >
                    <X size={11.5} />
                  </button>
                )}
              </div>
            )}
          </div>

          {/* Scrollable tab body */}
          <div className="flex-1 overflow-y-auto px-3 py-3 space-y-2.5 scrollbar-none">
            {tab === 'incoming' &&
              (filteredIncoming.length === 0 ? (
                <div className="flex flex-col items-center rounded-xl bg-[var(--ui-fill)]/50 px-4 py-6 text-center">
                  <span className="mb-2.5 flex size-9 items-center justify-center rounded-xl border border-[var(--ui-line)] bg-[var(--ui-surface)] text-[var(--ui-muted)]">
                    <Link2 size={16} />
                  </span>
                  <p className="text-[12.5px] font-medium text-[var(--ui-ink)]">
                    {query ? 'No matching backlinks' : 'No incoming links yet'}
                  </p>
                  <p className="mt-1 max-w-[220px] text-[11px] leading-relaxed text-[var(--ui-muted)]">
                    {query
                      ? 'Try clearing your filter to see all references.'
                      : 'Type [[ in any note or Markdown doc to link straight to this section.'}
                  </p>
                  {!query && activeContext.section && (
                    <button
                      type="button"
                      onClick={() => void handleCopyDeepLink()}
                      className="app-control mt-3.5 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-lg border border-[var(--ui-line)] bg-[var(--ui-surface)] px-3 text-[11.5px] font-medium text-[var(--ui-ink)] hover:bg-[var(--ui-press)] active:scale-[0.97] transition"
                    >
                      {copiedLink ? <Check size={12} className="text-emerald-500" /> : <Copy size={12} />}
                      <span>{copiedLink ? 'Link copied' : 'Copy link to section'}</span>
                    </button>
                  )}
                </div>
              ) : (
                filteredIncoming.map((group) => {
                  const meta = sectionLookup.get(group.sourceSectionId);
                  return (
                    <div
                      key={`${group.sourceNotebookId}:${group.sourceSectionId}`}
                      className="rounded-xl border border-[var(--ui-line)] bg-[var(--ui-fill)]/45 p-2"
                    >
                      <div className="mb-1.5 flex items-center justify-between gap-1.5 px-1">
                        <button
                          type="button"
                          onClick={() => navigateToInternalLink(group.sourceSectionId)}
                          className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left"
                        >
                          <span className="shrink-0 text-[var(--ui-muted)] group-hover:text-[var(--ui-accent)]">
                            <SectionKindIcon kind={meta?.kind} />
                          </span>
                          <span className="min-w-0">
                            <span className="block truncate text-[12px] font-semibold leading-tight group-hover:text-[var(--ui-accent)]">
                              {group.sourceSectionName}
                            </span>
                            <span className="block truncate text-[10.5px] text-[var(--ui-muted)]">
                              {group.sourceNotebookName}
                            </span>
                          </span>
                        </button>
                        <button
                          type="button"
                          title="Open in split view"
                          aria-label={`Open ${group.sourceSectionName} in split view`}
                          onClick={() =>
                            navigateToInternalLink(group.sourceSectionId, undefined, {
                              openInSplit: 'right',
                            })
                          }
                          className="pane-utility-btn h-6 w-6"
                        >
                          <PanelLeft size={12.5} />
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
                            className="block w-full cursor-pointer rounded-lg bg-[var(--ui-surface)]/80 px-2.5 py-1.5 text-left text-[11.5px] leading-relaxed text-[var(--ui-ink)]/90 transition hover:bg-[var(--ui-selection)] active:scale-[0.99]"
                          >
                            <span className="mr-1.5 rounded bg-[var(--ui-fill)] px-1 py-px text-[9.5px] font-semibold text-[var(--ui-muted)]">
                              {occ.kind === 'embed' ? 'Embed' : 'Link'}
                            </span>
                            <span className="text-[var(--ui-muted)]">{occ.snippetBefore}</span>
                            <mark className="rounded bg-[var(--ui-selection)] px-0.5 font-semibold text-[var(--ui-accent)]">
                              {occ.snippetMatch}
                            </mark>
                            <span className="text-[var(--ui-muted)]">{occ.snippetAfter}</span>
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })
              ))}

            {tab === 'outgoing' &&
              (filteredOutgoing.length === 0 ? (
                <div className="flex flex-col items-center rounded-xl bg-[var(--ui-fill)]/50 px-4 py-6 text-center">
                  <span className="mb-2.5 flex size-9 items-center justify-center rounded-xl border border-[var(--ui-line)] bg-[var(--ui-surface)] text-[var(--ui-muted)]">
                    <Link2 size={16} />
                  </span>
                  <p className="text-[12.5px] font-medium text-[var(--ui-ink)]">
                    {query ? 'No matching outgoing links' : 'No outgoing links'}
                  </p>
                  <p className="mt-1 max-w-[220px] text-[11px] leading-relaxed text-[var(--ui-muted)]">
                    Reference other sections using{' '}
                    <kbd className="rounded border border-[var(--ui-line)] px-1 py-px font-mono text-[10px]">
                      [[
                    </kbd>{' '}
                    or embed live blocks with{' '}
                    <kbd className="rounded border border-[var(--ui-line)] px-1 py-px font-mono text-[10px]">
                      ![[
                    </kbd>
                    .
                  </p>
                </div>
              ) : (
                filteredOutgoing.map((group) => (
                  <div
                    key={group.targetSectionId}
                    className="flex items-center justify-between gap-2 rounded-xl border border-[var(--ui-line)] bg-[var(--ui-fill)]/45 px-2.5 py-2 transition hover:border-[var(--ui-accent)]/35"
                  >
                    <button
                      type="button"
                      onClick={() => navigateToInternalLink(group.targetSectionId)}
                      className="group flex min-w-0 flex-1 cursor-pointer items-center gap-2.5 text-left"
                    >
                      <span className="flex size-7 shrink-0 items-center justify-center rounded-lg bg-[var(--ui-surface)] text-[#3b82f6] shadow-xs">
                        <SectionKindIcon kind={group.targetKind} size={13} />
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-[12px] font-semibold leading-tight group-hover:text-[var(--ui-accent)]">
                          {group.targetSectionName}
                        </span>
                        <span className="block truncate text-[10.5px] text-[var(--ui-muted)]">
                          {group.targetNotebookName} · {group.occurrences.length}{' '}
                          {group.occurrences.length === 1 ? 'ref' : 'refs'}
                        </span>
                      </span>
                    </button>
                    <button
                      type="button"
                      title="Open in split view"
                      aria-label={`Open ${group.targetSectionName} in split view`}
                      onClick={() =>
                        navigateToInternalLink(group.targetSectionId, undefined, {
                          openInSplit: 'right',
                        })
                      }
                      className="pane-utility-btn h-6 w-6"
                    >
                      <PanelLeft size={12.5} />
                    </button>
                  </div>
                ))
              ))}

            {tab === 'unlinked' &&
              (filteredUnlinked.length === 0 ? (
                <div className="flex flex-col items-center rounded-xl bg-[var(--ui-fill)]/50 px-4 py-6 text-center">
                  <span className="mb-2.5 flex size-9 items-center justify-center rounded-xl border border-[var(--ui-line)] bg-[var(--ui-surface)] text-[var(--ui-muted)]">
                    <Search size={15} />
                  </span>
                  <p className="text-[12.5px] font-medium text-[var(--ui-ink)]">
                    {query ? 'No matching mentions' : 'All mentions linked'}
                  </p>
                  <p className="mt-1 max-w-[220px] text-[11px] leading-relaxed text-[var(--ui-muted)]">
                    When other notes mention “{activeContext.section?.name}” without a link, they will show up here for one-click linking.
                  </p>
                </div>
              ) : (
                filteredUnlinked.map((group) => (
                  <div
                    key={`${group.sourceNotebookId}:${group.sourceSectionId}`}
                    className="rounded-xl border border-[var(--ui-line)] bg-[var(--ui-fill)]/45 p-2"
                  >
                    <div className="mb-1.5 flex items-center justify-between gap-2 px-1">
                      <span className="min-w-0 truncate text-[11.5px] font-semibold">
                        {group.sourceSectionName}{' '}
                        <span className="font-normal text-[var(--ui-muted)]">
                          · {group.sourceNotebookName}
                        </span>
                      </span>
                      {group.mentions.length > 1 && (
                        <button
                          type="button"
                          onClick={() => handleLinkAllInSection(group.mentions)}
                          className="shrink-0 cursor-pointer rounded-md bg-[var(--ui-selection)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--ui-accent)] hover:opacity-85 active:scale-[0.96] transition"
                        >
                          Link all ({group.mentions.length})
                        </button>
                      )}
                    </div>
                    <div className="space-y-1">
                      {group.mentions.map((mention, idx) => (
                        <div
                          key={`${mention.sourceElementId}-${idx}`}
                          className="flex items-start justify-between gap-2 rounded-lg bg-[var(--ui-surface)]/80 px-2.5 py-1.5 text-[11px]"
                        >
                          <button
                            type="button"
                            onClick={() =>
                              navigateToInternalLink(
                                mention.sourceSectionId,
                                mention.sourceElementId
                              )
                            }
                            className="min-w-0 flex-1 cursor-pointer text-left leading-relaxed"
                          >
                            <span className="text-[var(--ui-muted)]">{mention.snippetBefore}</span>
                            <span className="font-semibold underline decoration-dotted decoration-[var(--ui-accent)]">
                              {mention.snippetMatch}
                            </span>
                            <span className="text-[var(--ui-muted)]">{mention.snippetAfter}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleLinkMention(mention)}
                            className="app-action shrink-0 cursor-pointer rounded-md px-2 py-0.5 text-[10.5px] font-semibold active:scale-[0.95] transition"
                          >
                            Link
                          </button>
                        </div>
                      ))}
                    </div>
                  </div>
                ))
              ))}
          </div>

          {/* Compact shortcut footer */}
          <footer className="flex items-center justify-between border-t border-[var(--ui-line)] px-3.5 py-2 text-[10.5px] text-[var(--ui-muted)]">
            <span className="flex items-center gap-1.5">
              <kbd className="rounded border border-[var(--ui-line)] bg-[var(--ui-fill)] px-1 py-px font-mono text-[9.5px]">
                [[
              </kbd>
              <span>Link page</span>
            </span>
            <span className="flex items-center gap-1.5">
              <kbd className="rounded border border-[var(--ui-line)] bg-[var(--ui-fill)] px-1 py-px font-mono text-[9.5px]">
                ![[
              </kbd>
              <span>Live embed</span>
            </span>
          </footer>
        </motion.aside>
      )}
    </AnimatePresence>
  );
};
