import type { ArrowElement, CanvasElement } from '../types';

export interface CanvasBounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface CanvasBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

const MIN_RECT_EDGE = 24;
const MIN_IMAGE_EDGE = 60;
const MIN_PDF_WIDTH = 160;
const MIN_PDF_HEIGHT = 120;
const MIN_TEXT_WIDTH = 80;

/** Default DOM reader returning unscaled canvas-space element height when mounted. */
export function readMountedElementHeight(id: string): number | null {
  if (typeof document === 'undefined') return null;
  const node = document.querySelector<HTMLElement>(`[data-element-id="${CSS.escape(id)}"]`);
  if (!node) return null;
  const height = node.offsetHeight;
  return height > 0 ? height : null;
}

/** Extrema of a 1D quadratic Bezier curve p(t) = (1-t)^2 p0 + 2(1-t)t p1 + t^2 p2. */
function quadBezierRange(p0: number, p1: number, p2: number): [number, number] {
  let min = Math.min(p0, p2);
  let max = Math.max(p0, p2);
  const denom = p0 - 2 * p1 + p2;
  if (Math.abs(denom) > 1e-6) {
    const t = (p0 - p1) / denom;
    if (t > 0 && t < 1) {
      const mt = 1 - t;
      const val = mt * mt * p0 + 2 * mt * t * p1 + t * t * p2;
      min = Math.min(min, val);
      max = Math.max(max, val);
    }
  }
  return [min, max];
}

function getArrowBounds(el: ArrowElement): CanvasBounds {
  const { startX, startY, endX, endY } = el;
  const routing = el.routing ?? 'curved';
  const pad = Math.max(6, (el.strokeWidth ?? 1.8) * 2);
  const labelPad = el.label ? 16 : 0;

  if (routing === 'straight') {
    return {
      minX: Math.min(startX, endX) - pad,
      minY: Math.min(startY, endY) - pad - labelPad,
      maxX: Math.max(startX, endX) + pad,
      maxY: Math.max(startY, endY) + pad + labelPad,
    };
  }

  if (routing === 'orthogonal') {
    const ext = 28 + Math.abs(el.controlOffset ?? 0);
    return {
      minX: Math.min(startX, endX) - ext - pad,
      minY: Math.min(startY, endY) - ext - pad - labelPad,
      maxX: Math.max(startX, endX) + ext + pad,
      maxY: Math.max(startY, endY) + ext + pad + labelPad,
    };
  }

  const dx = endX - startX;
  const dy = endY - startY;
  const safeDist = Math.max(Math.hypot(dx, dy), 1);
  const nx = -dy / safeDist;
  const ny = dx / safeDist;
  const h =
    el.controlOffset !== undefined
      ? el.controlOffset
      : Math.max(28, Math.min(260, safeDist * 0.28));
  const cx = (startX + endX) / 2 + nx * h;
  const cy = (startY + endY) / 2 + ny * h;

  const [minX, maxX] = quadBezierRange(startX, cx, endX);
  const [minY, maxY] = quadBezierRange(startY, cy, endY);

  return {
    minX: minX - pad,
    minY: minY - pad - labelPad,
    maxX: maxX + pad,
    maxY: maxY + pad + labelPad,
  };
}

/** Accurate canvas-space bounds for an element (using live DOM height for auto-sized text). */
export function measureElementBounds(
  el: CanvasElement,
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): CanvasBounds {
  if (el.type === 'arrow') {
    return getArrowBounds(el);
  }
  if (el.type === 'text') {
    const width = el.width || 340;
    const height = el.height ?? readDomHeight(el.id) ?? 64;
    return {
      minX: el.x,
      minY: el.y,
      maxX: el.x + width,
      maxY: el.y + height,
    };
  }
  return {
    minX: el.x,
    minY: el.y,
    maxX: el.x + el.width,
    maxY: el.y + el.height,
  };
}

/** Union bounding box over a non-empty set of elements. */
export function measureElementsBox(
  elements: CanvasElement[],
  readDomHeight: (id: string) => number | null = readMountedElementHeight
): CanvasBox | null {
  if (elements.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const el of elements) {
    const b = measureElementBounds(el, readDomHeight);
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }

  return {
    x: minX,
    y: minY,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  };
}

export function getElementGroupIds(el: CanvasElement): string[] {
  return Array.isArray(el.groupIds) ? el.groupIds : [];
}

/**
 * Returns the immediate selectable group ID for `el` at the current `activeGroupId` scope.
 * Returns `null` if `el` is a direct leaf item at this scope.
 */
export function getSelectableGroupId(
  el: CanvasElement,
  activeGroupId: string | null
): string | null {
  const groupIds = getElementGroupIds(el);
  if (groupIds.length === 0) return null;
  if (activeGroupId === null) return groupIds[0];

  const idx = groupIds.indexOf(activeGroupId);
  if (idx === -1) return groupIds[0];
  return idx + 1 < groupIds.length ? groupIds[idx + 1] : null;
}

export function isElementInGroup(el: CanvasElement, groupId: string): boolean {
  return getElementGroupIds(el).includes(groupId);
}

export function getGroupMemberElements(
  elements: CanvasElement[],
  groupId: string
): CanvasElement[] {
  return elements.filter((el) => isElementInGroup(el, groupId));
}

export function getParentGroupId(
  elements: CanvasElement[],
  groupId: string
): string | null {
  for (const el of elements) {
    const groupIds = getElementGroupIds(el);
    const idx = groupIds.indexOf(groupId);
    if (idx > 0) return groupIds[idx - 1];
    if (idx === 0) return null;
  }
  return null;
}

export function getGroupAncestorChain(
  elements: CanvasElement[],
  groupId: string
): string[] {
  for (const el of elements) {
    const groupIds = getElementGroupIds(el);
    const idx = groupIds.indexOf(groupId);
    if (idx !== -1) return groupIds.slice(0, idx + 1);
  }
  return [];
}

/**
 * Resolves the new `activeGroupId` and selectable element IDs when clicking `clickedElement`.
 * If `clickedElement` is outside `activeGroupId`, steps up to the deepest shared ancestor group.
 */
export function resolveClickSelection(
  elements: CanvasElement[],
  clickedElement: CanvasElement,
  activeGroupId: string | null
): { ids: string[]; groupId: string | null; nextActiveGroupId: string | null } {
  const clickedGroups = getElementGroupIds(clickedElement);
  let nextActiveGroupId = activeGroupId;

  if (activeGroupId !== null && !clickedGroups.includes(activeGroupId)) {
    const activeChain = getGroupAncestorChain(elements, activeGroupId);
    let common: string | null = null;
    for (const gid of activeChain) {
      if (clickedGroups.includes(gid)) common = gid;
      else break;
    }
    nextActiveGroupId = common;
  }

  const groupId = getSelectableGroupId(clickedElement, nextActiveGroupId);
  if (groupId) {
    const ids = getGroupMemberElements(elements, groupId).map((el) => el.id);
    return { ids, groupId, nextActiveGroupId };
  }

  return { ids: [clickedElement.id], groupId: null, nextActiveGroupId };
}

/**
 * Expands a list of intersected/candidate element IDs so whole groups at the
 * current `activeGroupId` scope are selected together.
 */
export function expandSelectionWithGroups(
  elements: CanvasElement[],
  candidateIds: string[],
  activeGroupId: string | null
): string[] {
  const byId = new Map(elements.map((el) => [el.id, el]));
  const result: string[] = [];
  const seen = new Set<string>();

  for (const id of candidateIds) {
    const el = byId.get(id);
    if (!el) continue;
    if (activeGroupId !== null && !isElementInGroup(el, activeGroupId)) continue;

    const unitGroupId = getSelectableGroupId(el, activeGroupId);
    if (unitGroupId) {
      for (const member of elements) {
        if (isElementInGroup(member, unitGroupId) && !seen.has(member.id)) {
          seen.add(member.id);
          result.push(member.id);
        }
      }
    } else if (!seen.has(el.id)) {
      seen.add(el.id);
      result.push(el.id);
    }
  }

  return result;
}

/**
 * Returns the group ID if `selectedIds` represents the complete member set of one logical group
 * (and nothing outside that group), choosing the deepest matching group.
 */
export function getSelectedGroupId(
  elements: CanvasElement[],
  selectedIds: string[],
  selectedId: string | null
): string | null {
  const idSet = new Set(selectedIds);
  if (selectedId) idSet.add(selectedId);
  if (idSet.size < 2) return null;

  const selectedElements = elements.filter((el) => idSet.has(el.id));
  if (selectedElements.length < 2) return null;

  const firstGroups = getElementGroupIds(selectedElements[0]);
  if (firstGroups.length === 0) return null;

  let deepestMatch: string | null = null;
  for (const gid of firstGroups) {
    if (!selectedElements.every((el) => isElementInGroup(el, gid))) break;
    const totalMembers = elements.reduce(
      (count, el) => count + (isElementInGroup(el, gid) ? 1 : 0),
      0
    );
    if (totalMembers === selectedElements.length) {
      deepestMatch = gid;
    }
  }

  return deepestMatch;
}

/** Counts distinct selectable units at `commonDepth` within the selection. */
export function canGroupSelection(
  elements: CanvasElement[],
  ids: string[],
  activeGroupId: string | null = null
): boolean {
  const idSet = new Set(ids);
  const selected = elements.filter((el) => idSet.has(el.id));
  if (selected.length < 2) return false;
  if (getSelectedGroupId(elements, ids, null) !== null) return false;

  const units = new Set<string>();
  for (const el of selected) {
    const unitGroup = getSelectableGroupId(el, activeGroupId);
    units.add(unitGroup ? `g:${unitGroup}` : `e:${el.id}`);
  }
  return units.size >= 2;
}

export function canUngroupSelection(
  elements: CanvasElement[],
  ids: string[],
  activeGroupId: string | null = null
): boolean {
  const idSet = new Set(ids);
  for (const el of elements) {
    if (!idSet.has(el.id)) continue;
    const groups = getElementGroupIds(el);
    if (groups.length === 0) continue;
    if (activeGroupId === null) return true;
    if (groups.includes(activeGroupId)) return true;
  }
  return false;
}

/**
 * Removes degenerate groups (< 2 elements) and redundant 1-subgroup wrapper groups
 * so the group hierarchy always stays normalized and acyclic.
 */
export function normalizeSectionGroups(elements: CanvasElement[]): CanvasElement[] {
  let current = elements.map((el) => {
    if (!el.groupIds || el.groupIds.length === 0) {
      if ('groupIds' in el && el.groupIds !== undefined) {
        const copy = { ...el };
        delete copy.groupIds;
        return copy;
      }
      return el;
    }
    const deduped = Array.from(new Set(el.groupIds.filter(Boolean)));
    return deduped.length === el.groupIds.length ? el : { ...el, groupIds: deduped };
  });

  for (let pass = 0; pass < 16; pass++) {
    const counts = new Map<string, number>();
    const nextGroupByParent = new Map<string, string | null>();

    for (const el of current) {
      const gids = getElementGroupIds(el);
      for (let i = 0; i < gids.length; i++) {
        const gid = gids[i];
        counts.set(gid, (counts.get(gid) ?? 0) + 1);
        const child = i + 1 < gids.length ? gids[i + 1] : null;
        if (!nextGroupByParent.has(gid)) {
          nextGroupByParent.set(gid, child);
        } else if (nextGroupByParent.get(gid) !== child) {
          nextGroupByParent.set(gid, '__mixed__');
        }
      }
    }

    const toRemove = new Set<string>();
    for (const [gid, count] of counts) {
      if (count < 2) {
        toRemove.add(gid);
        continue;
      }
      const soleChild = nextGroupByParent.get(gid);
      if (soleChild && soleChild !== '__mixed__') {
        toRemove.add(gid);
      }
    }

    if (toRemove.size === 0) break;

    current = current.map((el) => {
      const gids = getElementGroupIds(el);
      if (gids.length === 0) return el;
      const filtered = gids.filter((gid) => !toRemove.has(gid));
      if (filtered.length === gids.length) return el;
      if (filtered.length === 0) {
        const copy = { ...el };
        delete copy.groupIds;
        return copy;
      }
      return { ...el, groupIds: filtered };
    });
  }

  return current;
}

/**
 * Combines selected elements into a new group at their deepest shared ancestor scope.
 * Fully-selected subgroups remain nested inside the new group; partially-selected
 * external groups are cleanly detached from the moved element.
 */
export function groupElementsInList(
  elements: CanvasElement[],
  ids: string[],
  activeGroupId: string | null = null,
  newGroupId: string = crypto.randomUUID()
): { elements: CanvasElement[]; groupId: string | null } {
  const idSet = new Set(ids);
  const selected = elements.filter((el) => idSet.has(el.id));
  if (!canGroupSelection(elements, ids, activeGroupId)) {
    return { elements, groupId: null };
  }

  // Determine common ancestor prefix among selected elements.
  let commonPrefix = getElementGroupIds(selected[0]);
  for (let i = 1; i < selected.length; i++) {
    const gids = getElementGroupIds(selected[i]);
    let match = 0;
    while (
      match < commonPrefix.length &&
      match < gids.length &&
      commonPrefix[match] === gids[match]
    ) {
      match++;
    }
    commonPrefix = commonPrefix.slice(0, match);
  }

  if (activeGroupId !== null) {
    const activeIdx = commonPrefix.indexOf(activeGroupId);
    if (activeIdx !== -1) {
      commonPrefix = commonPrefix.slice(0, activeIdx + 1);
    }
  }

  const depth = commonPrefix.length;

  // Identify groups below `depth` that are completely contained in `idSet`.
  const totalByGroup = new Map<string, number>();
  const selectedByGroup = new Map<string, number>();
  for (const el of elements) {
    const inSel = idSet.has(el.id);
    for (const gid of getElementGroupIds(el)) {
      totalByGroup.set(gid, (totalByGroup.get(gid) ?? 0) + 1);
      if (inSel) {
        selectedByGroup.set(gid, (selectedByGroup.get(gid) ?? 0) + 1);
      }
    }
  }

  const nextElements = elements.map((el) => {
    if (!idSet.has(el.id)) return el;
    const gids = getElementGroupIds(el);
    const preservedTail = gids
      .slice(depth)
      .filter((gid) => selectedByGroup.get(gid) === totalByGroup.get(gid));
    return {
      ...el,
      groupIds: [...commonPrefix, newGroupId, ...preservedTail],
    };
  });

  return {
    elements: normalizeSectionGroups(nextElements),
    groupId: newGroupId,
  };
}

/**
 * Ungroups the top-level group(s) of the selected elements at the current `activeGroupId` scope,
 * preserving any inner nested subgroups.
 */
export function ungroupElementsInList(
  elements: CanvasElement[],
  ids: string[],
  activeGroupId: string | null = null
): { elements: CanvasElement[]; ungroupedGroupIds: string[] } {
  const idSet = new Set(ids);
  const targetGroups = new Set<string>();

  for (const el of elements) {
    if (!idSet.has(el.id)) continue;
    const subGroup = getSelectableGroupId(el, activeGroupId);
    if (subGroup) {
      targetGroups.add(subGroup);
    } else if (activeGroupId && isElementInGroup(el, activeGroupId)) {
      targetGroups.add(activeGroupId);
    }
  }

  if (targetGroups.size === 0) {
    return { elements, ungroupedGroupIds: [] };
  }

  const nextElements = elements.map((el) => {
    const gids = getElementGroupIds(el);
    if (gids.length === 0) return el;
    const filtered = gids.filter((gid) => !targetGroups.has(gid));
    if (filtered.length === gids.length) return el;
    if (filtered.length === 0) {
      const copy = { ...el };
      delete copy.groupIds;
      return copy;
    }
    return { ...el, groupIds: filtered };
  });

  return {
    elements: normalizeSectionGroups(nextElements),
    ungroupedGroupIds: [...targetGroups],
  };
}

/**
 * Remaps group IDs when cloning elements for duplicate / paste / archive import
 * so copies never collide with the original groups while preserving internal nesting.
 */
export function remapClonedGroupIds(
  elements: CanvasElement[],
  options: {
    preserveAncestorPrefix?: string[];
    stripOrphanGroups?: boolean;
    idGenerator?: () => string;
  } = {}
): CanvasElement[] {
  const {
    preserveAncestorPrefix = [],
    stripOrphanGroups = false,
    idGenerator = () => crypto.randomUUID(),
  } = options;

  const groupIdMap = new Map<string, string>();
  const prefixSet = new Set(preserveAncestorPrefix);

  const remapped = elements.map((el) => {
    const gids = getElementGroupIds(el);
    if (gids.length === 0) return el;

    let prefixMatches = gids.length >= preserveAncestorPrefix.length;
    if (prefixMatches) {
      for (let i = 0; i < preserveAncestorPrefix.length; i++) {
        if (gids[i] !== preserveAncestorPrefix[i]) {
          prefixMatches = false;
          break;
        }
      }
    }

    const nextGroupIds = gids.map((gid, idx) => {
      if (prefixMatches && idx < preserveAncestorPrefix.length && prefixSet.has(gid)) {
        return gid;
      }
      let mapped = groupIdMap.get(gid);
      if (!mapped) {
        mapped = idGenerator();
        groupIdMap.set(gid, mapped);
      }
      return mapped;
    });

    return { ...el, groupIds: nextGroupIds };
  });

  return stripOrphanGroups ? normalizeSectionGroups(remapped) : remapped;
}

/**
 * Computes batched element geometry patches for scaling a group or multi-selection
 * from `oldBox` to `newBox`. Locked elements remain untouched.
 */
export function computeGroupResizeUpdates(
  elements: CanvasElement[],
  oldBox: CanvasBox,
  newBox: CanvasBox,
  options: { scaleText?: boolean } = {}
): Array<{ id: string; patch: Partial<CanvasElement> }> {
  const { scaleText = true } = options;
  const safeOldW = Math.max(1, oldBox.width);
  const safeOldH = Math.max(1, oldBox.height);
  const sx = newBox.width / safeOldW;
  const sy = newBox.height / safeOldH;
  const uniformScale = (sx + sy) / 2;

  const updates: Array<{ id: string; patch: Partial<CanvasElement> }> = [];

  for (const el of elements) {
    if ('isLocked' in el && el.isLocked) continue;

    if (el.type === 'arrow') {
      const nextStartX = newBox.x + (el.startX - oldBox.x) * sx;
      const nextStartY = newBox.y + (el.startY - oldBox.y) * sy;
      const nextEndX = newBox.x + (el.endX - oldBox.x) * sx;
      const nextEndY = newBox.y + (el.endY - oldBox.y) * sy;
      const patch: Partial<ArrowElement> = {
        startX: nextStartX,
        startY: nextStartY,
        endX: nextEndX,
        endY: nextEndY,
        x: Math.min(nextStartX, nextEndX),
        y: Math.min(nextStartY, nextEndY),
      };
      if (el.controlOffset !== undefined) {
        patch.controlOffset = el.controlOffset * uniformScale;
      }
      updates.push({ id: el.id, patch });
      continue;
    }

    const nextX = Math.round(newBox.x + (el.x - oldBox.x) * sx);
    const nextY = Math.round(newBox.y + (el.y - oldBox.y) * sy);

    if (el.type === 'ink') {
      updates.push({
        id: el.id,
        patch: { x: nextX, y: nextY, width: Math.max(1, el.width * sx), height: Math.max(1, el.height * sy) },
      });
    } else if (el.type === 'rect') {
      updates.push({
        id: el.id,
        patch: {
          x: nextX,
          y: nextY,
          width: Math.max(MIN_RECT_EDGE, Math.round(el.width * sx)),
          height: Math.max(MIN_RECT_EDGE, Math.round(el.height * sy)),
        },
      });
    } else if (el.type === 'image') {
      const nextWidth = Math.max(80, Math.round(el.width * sx));
      const nextHeight = Math.max(MIN_IMAGE_EDGE, Math.round(el.height * sy));
      updates.push({
        id: el.id,
        patch: { x: nextX, y: nextY, width: nextWidth, height: nextHeight },
      });
    } else if (el.type === 'pdf-page') {
      const nextWidth = Math.max(MIN_PDF_WIDTH, Math.round(el.width * sx));
      const nextHeight = Math.max(MIN_PDF_HEIGHT, Math.round(el.height * sy));
      updates.push({
        id: el.id,
        patch: { x: nextX, y: nextY, width: nextWidth, height: nextHeight },
      });
    } else if (el.type === 'embed') {
      updates.push({ id: el.id, patch: { x: nextX, y: nextY,
        width: Math.max(180, Math.round(el.width * sx)), height: Math.max(80, Math.round(el.height * sy)) } });
    } else if (el.type === 'resource') {
      updates.push({ id: el.id, patch: { x: nextX, y: nextY } });
    } else if (el.type === 'audio') {
      updates.push({
        id: el.id,
        patch: {
          x: nextX,
          y: nextY,
          width: Math.max(260, Math.round(el.width * sx)),
          height: Math.max(el.viewMode === 'compact' ? 72 : 110, Math.round(el.height * sy)),
        },
      });
    } else if (el.type === 'text') {
      const baseWidth = el.width || 340;
      const nextWidth = Math.max(MIN_TEXT_WIDTH, Math.round(baseWidth * sx));
      const patch: Partial<CanvasElement> = {
        x: nextX,
        y: nextY,
        width: nextWidth,
      };
      if (scaleText) {
        const baseFont = el.fontSize || 18;
        (patch as { fontSize?: number }).fontSize = Math.max(
          10,
          Math.min(160, Math.round(baseFont * uniformScale))
        );
      }
      updates.push({ id: el.id, patch });
    }
  }

  return updates;
}
