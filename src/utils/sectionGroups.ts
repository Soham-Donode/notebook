import type { Section, SectionGroup } from '../types';

export interface SectionDropTarget {
  groupId?: string;
  rowId?: string;
  after?: boolean;
}

export interface GroupDropTarget {
  /** Destination folder id, or `undefined` for the top level. */
  parentId?: string;
}

export function moveSectionToGroup(
  sections: Section[], groups: SectionGroup[], sectionId: string, target: SectionDropTarget
): Section[] {
  const section = sections.find((item) => item.id === sectionId);
  if (!section || target.rowId === sectionId) return sections;

  const { ungrouped, byGroup } = groupSections(sections, groups);
  const siblings = target.groupId ? byGroup.get(target.groupId) : ungrouped;
  if (!siblings) return sections;

  const fromIndex = siblings.indexOf(section);
  const remaining = siblings.filter((item) => item !== section);
  const anchorIndex = target.rowId ? remaining.findIndex((item) => item.id === target.rowId) : -1;
  if (target.rowId && anchorIndex < 0) return sections;
  const toIndex = anchorIndex < 0 ? remaining.length : anchorIndex + Number(Boolean(target.after));
  if (fromIndex === toIndex && section.groupId === target.groupId) return sections;

  const moved = section.groupId === target.groupId ? section : { ...section, groupId: target.groupId };
  if (fromIndex >= 0) {
    remaining.splice(toIndex, 0, moved);
    const slots = new Set(siblings);
    let index = 0;
    return sections.map((item) => slots.has(item) ? remaining[index++] : item);
  }

  const next = sections.filter((item) => item !== section);
  const before = siblings[toIndex];
  const last = siblings[siblings.length - 1];
  const index = before ? next.indexOf(before) : last ? next.indexOf(last) + 1 : next.length;
  next.splice(index, 0, moved);
  return next;
}

export function groupSections(sections: Section[], groups: SectionGroup[]) {
  const byGroup = new Map(groups.map((group) => [group.id, [] as Section[]]));
  const ungrouped: Section[] = [];
  for (const section of sections) {
    const members = section.groupId ? byGroup.get(section.groupId) : undefined;
    (members ?? ungrouped).push(section);
  }
  return { ungrouped, byGroup };
}

/** Groups the folder list by parent, preserving the saved creation order. */
export function groupSectionFolders(groups: SectionGroup[]) {
  const byParent = new Map<string, SectionGroup[]>();
  const known = new Set(groups.map((group) => group.id));
  for (const group of groups) {
    const parentId = group.parentId && known.has(group.parentId) ? group.parentId : '';
    const siblings = byParent.get(parentId);
    if (siblings) siblings.push(group);
    else byParent.set(parentId, [group]);
  }
  return byParent;
}

/** True when `candidateId` is `ancestorId` or sits anywhere beneath it. */
export function isGroupDescendant(
  groups: SectionGroup[],
  ancestorId: string,
  candidateId: string
): boolean {
  if (ancestorId === candidateId) return true;
  const byId = new Map(groups.map((group) => [group.id, group]));
  const seen = new Set<string>();
  let current = byId.get(candidateId)?.parentId ?? null;
  while (current && !seen.has(current)) {
    if (current === ancestorId) return true;
    seen.add(current);
    current = byId.get(current)?.parentId ?? null;
  }
  return false;
}

/**
 * Moves a folder under another folder (or back to the top level).
 * Refuses self-references and cycles.
 */
export function moveSectionGroup(
  groups: SectionGroup[],
  groupId: string,
  parentId?: string | null
): SectionGroup[] {
  const moving = groups.find((group) => group.id === groupId);
  if (!moving) return groups;

  const nextParent = parentId ?? undefined;
  if (nextParent === groupId) return groups;
  if (nextParent && isGroupDescendant(groups, groupId, nextParent)) return groups;
  if ((moving.parentId ?? undefined) === nextParent) return groups;

  return groups.map((group) =>
    group.id === groupId ? { ...group, parentId: nextParent, collapsed: false } : group
  );
}

/**
 * Deletes one folder, promoting its child folders and sections to the deleted
 * folder's parent instead of destroying their contents.
 */
export function removeSectionGroupFromList(
  sections: Section[],
  groups: SectionGroup[],
  groupId: string
): { sections: Section[]; groups: SectionGroup[] } {
  const removed = groups.find((group) => group.id === groupId);
  if (!removed) return { sections, groups };
  const parentId = removed.parentId ?? undefined;

  return {
    sections: sections.map((section) =>
      section.groupId === groupId ? { ...section, groupId: parentId } : section
    ),
    groups: groups
      .filter((group) => group.id !== groupId)
      .map((group) => (group.parentId === groupId ? { ...group, parentId } : group)),
  };
}

/** Removes dangling parent links and breaks any accidental folder cycles. */
export function normalizeSectionGroupParents(groups: SectionGroup[]): SectionGroup[] {
  const byId = new Map(groups.map((group) => [group.id, group]));
  const parentOf = new Map<string, string | undefined>();

  for (const group of groups) {
    const parent = group.parentId ?? undefined;
    parentOf.set(group.id, parent && byId.has(parent) ? parent : undefined);
  }

  for (const group of groups) {
    const seen = new Set<string>([group.id]);
    const path = [group.id];
    let cursor = parentOf.get(group.id);
    while (cursor) {
      if (seen.has(cursor)) {
        // Break the edge that closes the loop, keeping unrelated branches intact.
        parentOf.set(path[path.length - 1], undefined);
        break;
      }
      seen.add(cursor);
      path.push(cursor);
      cursor = parentOf.get(cursor);
    }
  }

  return groups.map((group) => {
    const parentId = parentOf.get(group.id);
    return parentId === (group.parentId ?? undefined) ? group : { ...group, parentId };
  });
}
