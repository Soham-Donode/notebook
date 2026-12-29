import type { Notebook, Section } from '../types';
import { extractInternalLinksFromHtml, getElementLabelPreview, htmlToPlainText } from './links';

export interface BacklinkOccurrence {
  kind?: 'link' | 'embed';
  sourceNotebookId: string;
  sourceNotebookName: string;
  sourceSectionId: string;
  sourceSectionName: string;
  sourceElementId: string;
  displayText: string;
  targetSectionId: string;
  targetElementId?: string;
  snippetBefore: string;
  snippetMatch: string;
  snippetAfter: string;
}

export interface BacklinkSectionGroup {
  sourceNotebookId: string;
  sourceNotebookName: string;
  sourceSectionId: string;
  sourceSectionName: string;
  occurrences: BacklinkOccurrence[];
}

export interface UnlinkedMentionOccurrence {
  sourceNotebookId: string;
  sourceNotebookName: string;
  sourceSectionId: string;
  sourceSectionName: string;
  sourceElementId: string;
  occurrenceIndex: number;
  matchedText: string;
  snippetBefore: string;
  snippetMatch: string;
  snippetAfter: string;
}

export interface UnlinkedMentionGroup {
  sourceNotebookId: string;
  sourceNotebookName: string;
  sourceSectionId: string;
  sourceSectionName: string;
  mentions: UnlinkedMentionOccurrence[];
}

export interface ResolvedLinkTarget {
  notebook?: Notebook;
  section?: Section;
  element?: Section['elements'][number];
  isBroken: boolean;
  elementBroken: boolean;
}

interface CachedSectionEntry {
  signature: string;
  notebookId: string;
  notebookName: string;
  sectionName: string;
  outgoing: BacklinkOccurrence[];
}

function computeSectionSignature(notebook: Notebook, section: Section): string {
  const parts: string[] = [notebook.id, notebook.name, section.name, String(section.elements.length)];
  for (const el of section.elements) {
    if (el.type === 'text') {
      parts.push(`${el.id}:${el.content}`);
    } else if (el.type === 'embed') {
      parts.push(el.id, JSON.stringify(el.source));
    }
  }
  return parts.join('\u0001');
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Incremental bidirectional reference index across all notebooks and sections.
 * Only re-parses sections whose content signature changed since the previous sync.
 */
export class BacklinkIndex {
  constructor(private readonly immutable = false) {}
  private sectionCache = new Map<string, CachedSectionEntry>();
  private incomingBySection = new Map<string, BacklinkOccurrence[]>();
  private incomingByElement = new Map<string, BacklinkOccurrence[]>();
  private lastScanCount = 0;
  private previous?: Notebook[];
  private previousSections = new Map<string, Section>();

  /** Number of sections parsed in the most recent `syncNotebooks` call (exposed for tests). */
  get lastParsedSections(): number {
    return this.lastScanCount;
  }

  syncNotebooks(notebooks: Notebook[]): void {
    if (this.previous === notebooks) { this.lastScanCount = 0; return; }
    this.previous = notebooks;
    const activeSectionIds = new Set<string>();
    let changed = false;
    let parsedCount = 0;

    for (const notebook of notebooks) {
      if (notebook.trashedAt) continue;
      for (const section of notebook.sections) {
        activeSectionIds.add(section.id);
        const existing = this.sectionCache.get(section.id);
        const prior = this.previousSections.get(section.id);
        this.previousSections.set(section.id, section);
        if (this.immutable && existing && prior?.elements === section.elements &&
            existing.notebookId === notebook.id && existing.notebookName === notebook.name &&
            existing.sectionName === section.name) continue;
        const signature = computeSectionSignature(notebook, section);
        if (existing && existing.signature === signature) {
          if (prior?.elements !== section.elements) changed = true;
          continue;
        }

        changed = true;
        parsedCount += 1;
        const outgoing: BacklinkOccurrence[] = [];
        for (const el of section.elements) {
          if (el.type === 'embed') {
            for (const id of el.source.elementIds) outgoing.push({
              kind:'embed', sourceNotebookId:notebook.id, sourceNotebookName:notebook.name,
              sourceSectionId:section.id, sourceSectionName:section.name, sourceElementId:el.id,
              targetSectionId:el.source.sectionId, targetElementId:id, displayText:'Live embed',
              snippetBefore:'', snippetMatch:el.source.quote?.slice(0,90) || '', snippetAfter:'',
            });
            continue;
          }
          if (el.type !== 'text') continue;
          const links = extractInternalLinksFromHtml(el.content);
          for (const link of links) {
            outgoing.push({
              sourceNotebookId: notebook.id,
              sourceNotebookName: notebook.name,
              sourceSectionId: section.id,
              sourceSectionName: section.name,
              sourceElementId: el.id,
              displayText: link.displayText,
              targetSectionId: link.targetSectionId,
              ...(link.targetElementId ? { targetElementId: link.targetElementId } : {}),
              snippetBefore: link.snippetBefore,
              snippetMatch: link.snippetMatch,
              snippetAfter: link.snippetAfter,
            });
          }
        }

        this.sectionCache.set(section.id, {
          signature,
          notebookId: notebook.id,
          notebookName: notebook.name,
          sectionName: section.name,
          outgoing,
        });
      }
    }

    for (const cachedId of this.sectionCache.keys()) {
      if (!activeSectionIds.has(cachedId)) {
        this.sectionCache.delete(cachedId);
        this.previousSections.delete(cachedId);
        changed = true;
      }
    }

    this.lastScanCount = parsedCount;
    if (!changed) return;

    this.incomingBySection.clear();
    this.incomingByElement.clear();

    const targets = new Map<string, { section: Section; element: Section['elements'][number] }>();
    for (const section of this.previousSections.values()) {
      for (const element of section.elements) targets.set(element.id,{section,element});
    }
    for (const entry of this.sectionCache.values()) {
      const seen = new Set<string>();
      for (const original of entry.outgoing) {
        const location = original.kind === 'embed' && original.targetElementId ? targets.get(original.targetElementId) : undefined;
        const occ = location ? { ...original, targetSectionId:location.section.id,
          snippetMatch:original.snippetMatch || getElementLabelPreview(location.element) } : original;
        const list = this.incomingBySection.get(occ.targetSectionId) ?? [];
        const key = occ.sourceElementId+' / '+occ.targetSectionId;
        if (occ.kind !== 'embed' || !seen.has(key)) list.push(occ);
        seen.add(key);
        this.incomingBySection.set(occ.targetSectionId, list);

        if (occ.targetElementId) {
          const elList = this.incomingByElement.get(occ.targetElementId) ?? [];
          elList.push(occ);
          this.incomingByElement.set(occ.targetElementId, elList);
        }
      }
    }
  }

  getIncomingCount(targetSectionId: string): number {
    return this.incomingBySection.get(targetSectionId)?.length ?? 0;
  }

  getOutgoingLinks(sourceSectionId: string): BacklinkOccurrence[] {
    return this.sectionCache.get(sourceSectionId)?.outgoing ?? [];
  }

  getIncomingBacklinks(targetSectionId: string, targetElementId?: string): BacklinkSectionGroup[] {
    const raw = targetElementId
      ? this.incomingByElement.get(targetElementId) ?? []
      : this.incomingBySection.get(targetSectionId) ?? [];

    const groups = new Map<string, BacklinkSectionGroup>();
    for (const occ of raw) {
      const key = `${occ.sourceNotebookId}:${occ.sourceSectionId}`;
      let group = groups.get(key);
      if (!group) {
        group = {
          sourceNotebookId: occ.sourceNotebookId,
          sourceNotebookName: occ.sourceNotebookName,
          sourceSectionId: occ.sourceSectionId,
          sourceSectionName: occ.sourceSectionName,
          occurrences: [],
        };
        groups.set(key, group);
      }
      group.occurrences.push(occ);
    }

    return Array.from(groups.values());
  }
}

// Zustand preserves unmodified element arrays on viewport and unrelated writes.
export const backlinkIndex = new BacklinkIndex(true);

export function resolveLinkTarget(
  notebooks: Notebook[],
  targetSectionId: string,
  targetElementId?: string
): ResolvedLinkTarget {
  for (const notebook of notebooks) {
    if (notebook.trashedAt) continue;
    const section = notebook.sections.find((s) => s.id === targetSectionId);
    if (section) {
      if (!targetElementId) {
        return { notebook, section, isBroken: false, elementBroken: false };
      }
      const element = section.elements.find((el) => el.id === targetElementId);
      return {
        notebook,
        section,
        element,
        isBroken: !element,
        elementBroken: !element,
      };
    }
  }
  return { isBroken: true, elementBroken: Boolean(targetElementId) };
}

const ANCHOR_STRIP_RE = /<a\b[^>]*>[\s\S]*?<\/a>/gi;

/**
 * Finds unlinked plain-text mentions of the target section's name across
 * other sections' notes (excluding text already inside links).
 */
export function findUnlinkedMentions(
  notebooks: Notebook[],
  targetSectionId: string
): UnlinkedMentionGroup[] {
  const resolved = resolveLinkTarget(notebooks, targetSectionId);
  const targetName = resolved.section?.name.trim();
  if (!targetName || targetName.length < 2) return [];

  const wordRe = new RegExp(
    `(?<![\\p{L}\\p{N}_])${escapeRegExp(targetName)}(?![\\p{L}\\p{N}_])`,
    'giu'
  );
  const groups = new Map<string, UnlinkedMentionGroup>();

  for (const notebook of notebooks) {
    if (notebook.trashedAt) continue;
    for (const section of notebook.sections) {
      if (section.id === targetSectionId) continue;

      for (const el of section.elements) {
        if (el.type !== 'text' || !el.content) continue;
        // Strip existing anchor tags so linked mentions are never reported as unlinked.
        const withoutLinks = el.content.replace(ANCHOR_STRIP_RE, ' ');
        const plain = htmlToPlainText(withoutLinks).replace(/\s+/g, ' ');
        if (!plain) continue;

        wordRe.lastIndex = 0;
        let match: RegExpExecArray | null;
        let idx = 0;
        while ((match = wordRe.exec(plain)) !== null) {
          const beforeRaw = plain.slice(0, match.index);
          const afterRaw = plain.slice(match.index + match[0].length);
          const snippetBefore = beforeRaw.length > 48 ? `…${beforeRaw.slice(-48)}` : beforeRaw;
          const snippetAfter = afterRaw.length > 48 ? `${afterRaw.slice(0, 48)}…` : afterRaw;

          const key = `${notebook.id}:${section.id}`;
          let group = groups.get(key);
          if (!group) {
            group = {
              sourceNotebookId: notebook.id,
              sourceNotebookName: notebook.name,
              sourceSectionId: section.id,
              sourceSectionName: section.name,
              mentions: [],
            };
            groups.set(key, group);
          }
          group.mentions.push({
            sourceNotebookId: notebook.id,
            sourceNotebookName: notebook.name,
            sourceSectionId: section.id,
            sourceSectionName: section.name,
            sourceElementId: el.id,
            occurrenceIndex: idx,
            matchedText: match[0],
            snippetBefore,
            snippetMatch: match[0],
            snippetAfter,
          });
          idx += 1;
        }
      }
    }
  }

  return Array.from(groups.values());
}
