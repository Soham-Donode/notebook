import type { Section, SectionGroup } from '../types';

export interface SectionDropTarget {
  groupId?: string;
  rowId?: string;
  after?: boolean;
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
