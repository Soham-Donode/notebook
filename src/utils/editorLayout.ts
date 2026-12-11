import { clamp, MAX_ZOOM, MIN_ZOOM } from './canvasMath.ts';
import type {
  A4DocumentConfig,
  EditorLeafNode,
  EditorNode,
  EditorSplitNode,
  EditorWorkspaceLayout,
  Notebook,
  PaneDropZone,
  Section,
  SectionTab,
  SplitDirection,
  Viewport,
} from '../types';

export const EMPTY_EDITOR_LAYOUT: EditorWorkspaceLayout = {
  root: null,
  activePaneId: null,
  maximizedPaneId: null,
};

export interface TabSeedOverrides {
  viewport?: Viewport;
  scrollTop?: number;
  activePageId?: string;
  fitMode?: A4DocumentConfig['fitMode'];
}

export function createSectionTab(
  notebookId: string,
  section: Section,
  overrides?: TabSeedOverrides
): SectionTab {
  return {
    id: crypto.randomUUID(),
    notebookId,
    sectionId: section.id,
    viewport: { ...(overrides?.viewport ?? section.viewport ?? { x: 0, y: 0, zoom: 1 }) },
    ...(overrides?.scrollTop !== undefined
      ? { scrollTop: overrides.scrollTop }
      : section.scrollTop !== undefined
      ? { scrollTop: section.scrollTop }
      : {}),
    ...(overrides?.activePageId !== undefined
      ? { activePageId: overrides.activePageId }
      : section.activePageId !== undefined
      ? { activePageId: section.activePageId }
      : {}),
    ...(overrides?.fitMode !== undefined
      ? { fitMode: overrides.fitMode }
      : section.a4Config?.fitMode !== undefined
      ? { fitMode: section.a4Config.fitMode }
      : {}),
  };
}

export function createLeafNode(tabs: SectionTab[], activeTabId?: string | null, id?: string): EditorLeafNode {
  return {
    type: 'leaf',
    id: id ?? crypto.randomUUID(),
    tabs,
    activeTabId: activeTabId ?? tabs[0]?.id ?? null,
  };
}

export function normalizeSizes(sizes: number[], count: number): number[] {
  if (count <= 0) return [];
  if (count === 1) return [100];

  const raw = Array.from({ length: count }, (_, idx) => {
    const v = sizes[idx];
    return typeof v === 'number' && Number.isFinite(v) && v > 0 ? v : 100 / count;
  });
  const total = raw.reduce((acc, v) => acc + v, 0);
  if (!Number.isFinite(total) || total <= 0) {
    return Array.from({ length: count }, () => 100 / count);
  }
  return raw.map((v) => (v / total) * 100);
}

export function normalizeTree(node: EditorNode | null): EditorNode | null {
  if (!node) return null;
  if (node.type === 'leaf') {
    if (node.tabs.length === 0) return null;
    const validActive = node.tabs.some((t) => t.id === node.activeTabId)
      ? node.activeTabId
      : node.tabs[0].id;
    return validActive === node.activeTabId ? node : { ...node, activeTabId: validActive };
  }

  const nextChildren: EditorNode[] = [];
  const nextSizes: number[] = [];
  const baseSizes = normalizeSizes(node.sizes, node.children.length);

  for (let i = 0; i < node.children.length; i++) {
    const normalizedChild = normalizeTree(node.children[i]);
    if (!normalizedChild) continue;
    const childSize = baseSizes[i] ?? 100 / node.children.length;

    if (normalizedChild.type === 'split' && normalizedChild.direction === node.direction) {
      const grandSizes = normalizeSizes(normalizedChild.sizes, normalizedChild.children.length);
      for (let j = 0; j < normalizedChild.children.length; j++) {
        nextChildren.push(normalizedChild.children[j]);
        nextSizes.push((childSize * grandSizes[j]) / 100);
      }
    } else {
      nextChildren.push(normalizedChild);
      nextSizes.push(childSize);
    }
  }

  if (nextChildren.length === 0) return null;
  if (nextChildren.length === 1) return nextChildren[0];

  return {
    ...node,
    children: nextChildren,
    sizes: normalizeSizes(nextSizes, nextChildren.length),
  };
}

export function getAllLeaves(root: EditorNode | null): EditorLeafNode[] {
  if (!root) return [];
  if (root.type === 'leaf') return [root];
  const leaves: EditorLeafNode[] = [];
  for (const child of root.children) {
    leaves.push(...getAllLeaves(child));
  }
  return leaves;
}

export function findLeaf(root: EditorNode | null, paneId: string | null | undefined): EditorLeafNode | null {
  if (!root || !paneId) return null;
  if (root.type === 'leaf') return root.id === paneId ? root : null;
  for (const child of root.children) {
    const match = findLeaf(child, paneId);
    if (match) return match;
  }
  return null;
}

export function getActiveTab(leaf: EditorLeafNode | null | undefined): SectionTab | null {
  if (!leaf || leaf.tabs.length === 0) return null;
  return leaf.tabs.find((t) => t.id === leaf.activeTabId) ?? leaf.tabs[0] ?? null;
}

export function getActiveLeaf(layout: EditorWorkspaceLayout): EditorLeafNode | null {
  if (!layout.root) return null;
  return findLeaf(layout.root, layout.activePaneId) ?? getAllLeaves(layout.root)[0] ?? null;
}

export function resolveActiveSelection(layout: EditorWorkspaceLayout): {
  activePaneId: string | null;
  activeTab: SectionTab | null;
  activeNotebookId: string | null;
  activeSectionId: string | null;
} {
  const leaf = getActiveLeaf(layout);
  const tab = getActiveTab(leaf);
  return {
    activePaneId: leaf?.id ?? null,
    activeTab: tab,
    activeNotebookId: tab?.notebookId ?? null,
    activeSectionId: tab?.sectionId ?? null,
  };
}

function mapLeaves(root: EditorNode | null, fn: (leaf: EditorLeafNode) => EditorLeafNode): EditorNode | null {
  if (!root) return null;
  if (root.type === 'leaf') return fn(root);
  let changed = false;
  const nextChildren = root.children.map((child) => {
    const mapped = mapLeaves(child, fn);
    if (mapped !== child) changed = true;
    return mapped ?? child;
  });
  return changed ? { ...root, children: nextChildren } : root;
}

function removeLeafFromNode(root: EditorNode | null, paneId: string): EditorNode | null {
  if (!root) return null;
  if (root.type === 'leaf') return root.id === paneId ? null : root;

  let changed = false;
  const nextChildren: EditorNode[] = [];
  const nextSizes: number[] = [];
  const baseSizes = normalizeSizes(root.sizes, root.children.length);

  for (let i = 0; i < root.children.length; i++) {
    const nextChild = removeLeafFromNode(root.children[i], paneId);
    if (nextChild !== root.children[i]) changed = true;
    if (nextChild) {
      nextChildren.push(nextChild);
      nextSizes.push(baseSizes[i]);
    }
  }

  if (!changed) return root;
  if (nextChildren.length === 0) return null;
  if (nextChildren.length === 1) return nextChildren[0];
  return normalizeTree({
    ...root,
    children: nextChildren,
    sizes: normalizeSizes(nextSizes, nextChildren.length),
  });
}

function insertLeafAtTarget(
  root: EditorNode,
  targetPaneId: string,
  newLeaf: EditorLeafNode,
  edge: 'left' | 'right' | 'top' | 'bottom'
): { node: EditorNode; inserted: boolean } {
  const direction: SplitDirection = edge === 'left' || edge === 'right' ? 'horizontal' : 'vertical';
  const insertBefore = edge === 'left' || edge === 'top';

  if (root.type === 'leaf') {
    if (root.id !== targetPaneId) return { node: root, inserted: false };
    const split: EditorSplitNode = {
      type: 'split',
      id: crypto.randomUUID(),
      direction,
      sizes: [50, 50],
      children: insertBefore ? [newLeaf, root] : [root, newLeaf],
    };
    return { node: split, inserted: true };
  }

  // If target is a direct child and this split shares the same direction,
  // split only the target pane's share so sibling proportions stay intact.
  const directIdx = root.children.findIndex(
    (child) => child.type === 'leaf' && child.id === targetPaneId
  );
  if (directIdx !== -1 && root.direction === direction) {
    const baseSizes = normalizeSizes(root.sizes, root.children.length);
    const targetSize = baseSizes[directIdx];
    const half = targetSize / 2;
    const nextChildren = [...root.children];
    const nextSizes = [...baseSizes];
    const insertAt = insertBefore ? directIdx : directIdx + 1;
    nextChildren.splice(insertAt, 0, newLeaf);
    nextSizes.splice(directIdx, 1, half, half);
    return {
      node: {
        ...root,
        children: nextChildren,
        sizes: normalizeSizes(nextSizes, nextChildren.length),
      },
      inserted: true,
    };
  }

  let inserted = false;
  const nextChildren = root.children.map((child) => {
    if (inserted) return child;
    const res = insertLeafAtTarget(child, targetPaneId, newLeaf, edge);
    if (res.inserted) inserted = true;
    return res.node;
  });

  if (!inserted) return { node: root, inserted: false };
  return {
    node: normalizeTree({ ...root, children: nextChildren }) ?? root,
    inserted: true,
  };
}

export function openSectionInPane(
  layout: EditorWorkspaceLayout,
  paneId: string | null,
  notebookId: string,
  section: Section,
  options?: { focusExisting?: boolean }
): EditorWorkspaceLayout {
  const focusExisting = options?.focusExisting ?? true;
  if (!layout.root) {
    const tab = createSectionTab(notebookId, section);
    const leaf = createLeafNode([tab], tab.id);
    return {
      root: leaf,
      activePaneId: leaf.id,
      maximizedPaneId: null,
    };
  }

  const targetLeaf = findLeaf(layout.root, paneId) ?? getActiveLeaf(layout);
  if (!targetLeaf) return layout;

  if (focusExisting) {
    const existing = targetLeaf.tabs.find(
      (t) => t.notebookId === notebookId && t.sectionId === section.id
    );
    if (existing) {
      const nextRoot = mapLeaves(layout.root, (leaf) =>
        leaf.id === targetLeaf.id ? { ...leaf, activeTabId: existing.id } : leaf
      );
      return {
        ...layout,
        root: nextRoot,
        activePaneId: targetLeaf.id,
      };
    }
  }

  const newTab = createSectionTab(notebookId, section);
  const nextRoot = mapLeaves(layout.root, (leaf) => {
    if (leaf.id !== targetLeaf.id) return leaf;
    const activeIdx = leaf.tabs.findIndex((t) => t.id === leaf.activeTabId);
    const insertAt = activeIdx >= 0 ? activeIdx + 1 : leaf.tabs.length;
    const nextTabs = [...leaf.tabs];
    nextTabs.splice(insertAt, 0, newTab);
    return {
      ...leaf,
      tabs: nextTabs,
      activeTabId: newTab.id,
    };
  });

  return {
    ...layout,
    root: nextRoot,
    activePaneId: targetLeaf.id,
  };
}

export function splitPaneWithSection(
  layout: EditorWorkspaceLayout,
  targetPaneId: string | null,
  edge: 'left' | 'right' | 'top' | 'bottom',
  notebookId: string,
  section: Section,
  viewportSeed?: TabSeedOverrides
): { layout: EditorWorkspaceLayout; newPaneId: string; newTabId: string } {
  const newTab = createSectionTab(notebookId, section, viewportSeed);
  const newLeaf = createLeafNode([newTab], newTab.id);

  if (!layout.root) {
    return {
      layout: {
        root: newLeaf,
        activePaneId: newLeaf.id,
        maximizedPaneId: null,
      },
      newPaneId: newLeaf.id,
      newTabId: newTab.id,
    };
  }

  const targetLeaf = findLeaf(layout.root, targetPaneId) ?? getActiveLeaf(layout);
  if (!targetLeaf) {
    return { layout, newPaneId: newLeaf.id, newTabId: newTab.id };
  }

  const { node: nextRoot } = insertLeafAtTarget(layout.root, targetLeaf.id, newLeaf, edge);
  return {
    layout: {
      root: normalizeTree(nextRoot),
      activePaneId: newLeaf.id,
      maximizedPaneId: null,
    },
    newPaneId: newLeaf.id,
    newTabId: newTab.id,
  };
}

export function activateTabInLayout(
  layout: EditorWorkspaceLayout,
  paneId: string,
  tabId: string
): EditorWorkspaceLayout {
  const leaf = findLeaf(layout.root, paneId);
  if (!leaf || !leaf.tabs.some((t) => t.id === tabId)) return layout;
  const nextRoot = mapLeaves(layout.root, (node) =>
    node.id === paneId ? { ...node, activeTabId: tabId } : node
  );
  return {
    ...layout,
    root: nextRoot,
    activePaneId: paneId,
  };
}

export function closePaneInLayout(
  layout: EditorWorkspaceLayout,
  paneId: string
): EditorWorkspaceLayout {
  const leaves = getAllLeaves(layout.root);
  if (leaves.length <= 1) return layout;
  const idx = leaves.findIndex((l) => l.id === paneId);
  if (idx === -1) return layout;

  const nextRoot = normalizeTree(removeLeafFromNode(layout.root, paneId));
  const remainingLeaves = getAllLeaves(nextRoot);
  let nextActivePaneId = layout.activePaneId;
  if (nextActivePaneId === paneId || !remainingLeaves.some((l) => l.id === nextActivePaneId)) {
    const fallback = leaves[idx + 1] ?? leaves[idx - 1];
    nextActivePaneId =
      (fallback && remainingLeaves.find((l) => l.id === fallback.id)?.id) ??
      remainingLeaves[0]?.id ??
      null;
  }

  const nextMaximized =
    layout.maximizedPaneId === paneId || remainingLeaves.length <= 1
      ? null
      : layout.maximizedPaneId;

  return {
    root: nextRoot,
    activePaneId: nextActivePaneId,
    maximizedPaneId: nextMaximized,
  };
}

export function closeTabInLayout(
  layout: EditorWorkspaceLayout,
  paneId: string,
  tabId: string
): EditorWorkspaceLayout {
  const leaf = findLeaf(layout.root, paneId);
  if (!leaf) return layout;
  const tabIdx = leaf.tabs.findIndex((t) => t.id === tabId);
  if (tabIdx === -1) return layout;

  if (leaf.tabs.length <= 1) {
    const leaves = getAllLeaves(layout.root);
    if (leaves.length <= 1) return layout;
    return closePaneInLayout(layout, paneId);
  }

  const nextTabs = leaf.tabs.filter((t) => t.id !== tabId);
  const nextActiveTabId =
    leaf.activeTabId === tabId
      ? (nextTabs[Math.min(tabIdx, nextTabs.length - 1)]?.id ?? nextTabs[0]?.id ?? null)
      : leaf.activeTabId;

  const nextRoot = mapLeaves(layout.root, (node) =>
    node.id === paneId ? { ...node, tabs: nextTabs, activeTabId: nextActiveTabId } : node
  );
  return {
    ...layout,
    root: nextRoot,
  };
}

export function closeOtherTabsInLayout(
  layout: EditorWorkspaceLayout,
  paneId: string,
  tabId: string
): EditorWorkspaceLayout {
  const leaf = findLeaf(layout.root, paneId);
  const target = leaf?.tabs.find((t) => t.id === tabId);
  if (!leaf || !target) return layout;

  const nextRoot = mapLeaves(layout.root, (node) =>
    node.id === paneId ? { ...node, tabs: [target], activeTabId: target.id } : node
  );
  return {
    ...layout,
    root: nextRoot,
    activePaneId: paneId,
  };
}

export function moveTabToPaneInLayout(
  layout: EditorWorkspaceLayout,
  sourcePaneId: string,
  tabId: string,
  targetPaneId: string,
  targetIndex?: number
): EditorWorkspaceLayout {
  const sourceLeaf = findLeaf(layout.root, sourcePaneId);
  const targetLeaf = findLeaf(layout.root, targetPaneId);
  if (!sourceLeaf || !targetLeaf) return layout;

  const sourceIdx = sourceLeaf.tabs.findIndex((t) => t.id === tabId);
  if (sourceIdx === -1) return layout;
  const tab = sourceLeaf.tabs[sourceIdx];

  if (sourcePaneId === targetPaneId) {
    const nextTabs = [...sourceLeaf.tabs];
    nextTabs.splice(sourceIdx, 1);
    let insertAt = targetIndex ?? nextTabs.length;
    if (targetIndex !== undefined && sourceIdx < targetIndex) {
      insertAt = Math.max(0, targetIndex - 1);
    }
    insertAt = Math.max(0, Math.min(nextTabs.length, insertAt));
    nextTabs.splice(insertAt, 0, tab);

    return {
      ...layout,
      root: mapLeaves(layout.root, (node) =>
        node.id === sourcePaneId ? { ...node, tabs: nextTabs, activeTabId: tab.id } : node
      ),
      activePaneId: sourcePaneId,
    };
  }

  let nextRoot = mapLeaves(layout.root, (node) => {
    if (node.id === sourcePaneId) {
      const remaining = node.tabs.filter((t) => t.id !== tabId);
      const nextActive =
        node.activeTabId === tabId
          ? (remaining[Math.min(sourceIdx, remaining.length - 1)]?.id ?? remaining[0]?.id ?? null)
          : node.activeTabId;
      return { ...node, tabs: remaining, activeTabId: nextActive };
    }
    if (node.id === targetPaneId) {
      const nextTabs = [...node.tabs];
      const insertAt = Math.max(0, Math.min(nextTabs.length, targetIndex ?? nextTabs.length));
      nextTabs.splice(insertAt, 0, tab);
      return { ...node, tabs: nextTabs, activeTabId: tab.id };
    }
    return node;
  });

  nextRoot = normalizeTree(nextRoot);
  const remainingLeaves = getAllLeaves(nextRoot);

  return {
    root: nextRoot,
    activePaneId: remainingLeaves.some((l) => l.id === targetPaneId)
      ? targetPaneId
      : (remainingLeaves[0]?.id ?? null),
    maximizedPaneId:
      remainingLeaves.length <= 1 || !remainingLeaves.some((l) => l.id === layout.maximizedPaneId)
        ? null
        : layout.maximizedPaneId,
  };
}

export function moveTabToSplitInLayout(
  layout: EditorWorkspaceLayout,
  sourcePaneId: string,
  tabId: string,
  targetPaneId: string,
  zone: PaneDropZone
): EditorWorkspaceLayout {
  if (zone === 'center') {
    return moveTabToPaneInLayout(layout, sourcePaneId, tabId, targetPaneId);
  }

  const sourceLeaf = findLeaf(layout.root, sourcePaneId);
  const targetLeaf = findLeaf(layout.root, targetPaneId);
  if (!sourceLeaf || !targetLeaf) return layout;

  const sourceIdx = sourceLeaf.tabs.findIndex((t) => t.id === tabId);
  if (sourceIdx === -1) return layout;
  if (sourcePaneId === targetPaneId && sourceLeaf.tabs.length <= 1) return layout;

  const tab = sourceLeaf.tabs[sourceIdx];
  const newLeaf = createLeafNode([tab], tab.id);

  // First remove from source pane (without normalizing yet if source === target, though source.tabs.length > 1 then)
  let rootAfterRemoval: EditorNode | null = mapLeaves(layout.root, (node) => {
    if (node.id !== sourcePaneId) return node;
    const remaining = node.tabs.filter((t) => t.id !== tabId);
    const nextActive =
      node.activeTabId === tabId
        ? (remaining[Math.min(sourceIdx, remaining.length - 1)]?.id ?? remaining[0]?.id ?? null)
        : node.activeTabId;
    return { ...node, tabs: remaining, activeTabId: nextActive };
  });

  rootAfterRemoval = normalizeTree(rootAfterRemoval);
  if (!rootAfterRemoval) {
    return { root: newLeaf, activePaneId: newLeaf.id, maximizedPaneId: null };
  }

  const { node: nextRoot } = insertLeafAtTarget(rootAfterRemoval, targetPaneId, newLeaf, zone);
  return {
    root: normalizeTree(nextRoot),
    activePaneId: newLeaf.id,
    maximizedPaneId: null,
  };
}

export function movePaneToSplitInLayout(
  layout: EditorWorkspaceLayout,
  sourcePaneId: string,
  targetPaneId: string,
  zone: PaneDropZone
): EditorWorkspaceLayout {
  if (!layout.root || sourcePaneId === targetPaneId) return layout;
  const sourceLeaf = findLeaf(layout.root, sourcePaneId);
  const targetLeaf = findLeaf(layout.root, targetPaneId);
  if (!sourceLeaf || !targetLeaf) return layout;

  if (zone === 'center') {
    const nextRoot = mapLeaves(layout.root, (node) => {
      if (node.id === sourcePaneId) return targetLeaf;
      if (node.id === targetPaneId) return sourceLeaf;
      return node;
    });
    return {
      ...layout,
      root: nextRoot,
      activePaneId: sourcePaneId,
    };
  }

  const withoutSource = normalizeTree(removeLeafFromNode(layout.root, sourcePaneId));
  if (!withoutSource) return layout;
  const { node: nextRoot } = insertLeafAtTarget(withoutSource, targetPaneId, sourceLeaf, zone);
  return {
    root: normalizeTree(nextRoot),
    activePaneId: sourcePaneId,
    maximizedPaneId: null,
  };
}

export function setSplitSizesInLayout(
  layout: EditorWorkspaceLayout,
  splitId: string,
  sizes: number[]
): EditorWorkspaceLayout {
  if (!layout.root) return layout;

  const updateNode = (node: EditorNode): EditorNode => {
    if (node.type === 'leaf') return node;
    if (node.id === splitId) {
      return { ...node, sizes: normalizeSizes(sizes, node.children.length) };
    }
    let changed = false;
    const nextChildren = node.children.map((child) => {
      const next = updateNode(child);
      if (next !== child) changed = true;
      return next;
    });
    return changed ? { ...node, children: nextChildren } : node;
  };

  const nextRoot = updateNode(layout.root);
  return nextRoot === layout.root ? layout : { ...layout, root: nextRoot };
}

export function updateTabInLayout(
  layout: EditorWorkspaceLayout,
  paneId: string,
  tabId: string,
  updater: (tab: SectionTab) => SectionTab
): EditorWorkspaceLayout {
  if (!layout.root) return layout;
  let changed = false;
  const nextRoot = mapLeaves(layout.root, (leaf) => {
    if (leaf.id !== paneId) return leaf;
    let tabChanged = false;
    const nextTabs = leaf.tabs.map((tab) => {
      if (tab.id !== tabId) return tab;
      const nextTab = updater(tab);
      if (nextTab !== tab) tabChanged = true;
      return nextTab;
    });
    if (!tabChanged) return leaf;
    changed = true;
    return { ...leaf, tabs: nextTabs };
  });
  return changed ? { ...layout, root: nextRoot } : layout;
}

export function reconcileEditorLayout(
  layout: EditorWorkspaceLayout | undefined | null,
  notebooks: Notebook[],
  fallbackNotebookId: string | null,
  fallbackSectionId: string | null
): EditorWorkspaceLayout {
  const sectionMap = new Map<string, Section>();
  for (const nb of notebooks) {
    for (const sec of nb.sections) {
      sectionMap.set(`${nb.id}:${sec.id}`, sec);
    }
  }

  const nodeIds = new Set<string>();
  const tabIds = new Set<string>();
  const uniqueId = (value: unknown, used: Set<string>): string => {
    const id = typeof value === 'string' && value && !used.has(value) ? value : crypto.randomUUID();
    used.add(id);
    return id;
  };
  const finiteOr = (value: unknown, fallback: number) =>
    typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const sanitizeNode = (node: EditorNode | null | undefined, depth: number): EditorNode | null => {
    if (!node || depth > 64) return null;
    if (node.type === 'leaf') {
      if (!Array.isArray(node.tabs)) return null;
      const validTabs: SectionTab[] = [];
      for (const tab of node.tabs) {
        if (!tab || typeof tab.notebookId !== 'string' || typeof tab.sectionId !== 'string') continue;
        const section = sectionMap.get(`${tab.notebookId}:${tab.sectionId}`);
        if (!section) continue;
        const fallback = section.viewport;
        const viewport = {
          x: finiteOr(tab.viewport?.x, finiteOr(fallback?.x, 0)),
          y: finiteOr(tab.viewport?.y, finiteOr(fallback?.y, 0)),
          zoom: clamp(finiteOr(tab.viewport?.zoom, finiteOr(fallback?.zoom, 1)), MIN_ZOOM, MAX_ZOOM),
        };
        const id = uniqueId(tab.id, tabIds);
        const fitMode = tab.fitMode === 'fit-width' || tab.fitMode === 'fit-page' || tab.fitMode === 'manual'
          ? tab.fitMode : undefined;
        validTabs.push({
          id, notebookId: tab.notebookId, sectionId: tab.sectionId, viewport, fitMode,
          ...(tab.scrollTop !== undefined ? { scrollTop: Math.max(0, finiteOr(tab.scrollTop, 0)) } : {}),
          ...(typeof tab.activePageId === 'string' ? { activePageId: tab.activePageId } : {}),
        });
      }
      if (validTabs.length === 0) return null;
      const activeTabId = validTabs.some((tab) => tab.id === node.activeTabId) ? node.activeTabId : validTabs[0].id;
      return { type: 'leaf', id: uniqueId(node.id, nodeIds), tabs: validTabs, activeTabId };
    }

    if (node.type !== 'split' || !Array.isArray(node.children)) return null;
    const nextChildren: EditorNode[] = [];
    const nextSizes: number[] = [];
    const rawSizes = Array.isArray(node.sizes) ? node.sizes : [];

    for (let i = 0; i < node.children.length; i++) {
      const child = sanitizeNode(node.children[i], depth + 1);
      if (child) {
        nextChildren.push(child);
        nextSizes.push(typeof rawSizes[i] === 'number' ? rawSizes[i] : 100 / node.children.length);
      }
    }

    if (nextChildren.length === 0) return null;
    if (nextChildren.length === 1) return nextChildren[0];
    return normalizeTree({
      type: 'split',
      id: uniqueId(node.id, nodeIds),
      direction: node.direction === 'vertical' ? 'vertical' : 'horizontal',
      sizes: normalizeSizes(nextSizes, nextChildren.length),
      children: nextChildren,
    });
  };

  const sanitizedRoot = normalizeTree(sanitizeNode(layout?.root, 0));
  if (sanitizedRoot) {
    const leaves = getAllLeaves(sanitizedRoot);
    const maximizedPaneId =
      leaves.length > 1 &&
      layout?.maximizedPaneId &&
      leaves.some((l) => l.id === layout.maximizedPaneId)
        ? layout.maximizedPaneId
        : null;
    return {
      root: sanitizedRoot,
      activePaneId: maximizedPaneId ?? leaves.find((leaf) => leaf.id === layout?.activePaneId)?.id ?? leaves[0]?.id ?? null,
      maximizedPaneId,
    };
  }

  // Fallback: seed a single pane from activeNotebookId / activeSectionId (or first notebook)
  const nb =
    notebooks.find((n) => n.id === fallbackNotebookId) ??
    notebooks[0] ??
    null;
  const sec =
    nb?.sections.find((s) => s.id === fallbackSectionId) ??
    nb?.sections[0] ??
    null;

  if (!nb || !sec) {
    return EMPTY_EDITOR_LAYOUT;
  }

  const tab = createSectionTab(nb.id, sec);
  const leaf = createLeafNode([tab], tab.id);
  return {
    root: leaf,
    activePaneId: leaf.id,
    maximizedPaneId: null,
  };
}
