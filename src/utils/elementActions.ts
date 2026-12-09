import { CanvasElement, Section } from '../types';
import { useNotesStore } from '../store/useNotesStore';
import { useUiStore } from '../store/useUiStore';
import {
  canGroupSelection,
  canUngroupSelection,
  getGroupAncestorChain,
  getGroupMemberElements,
  getSelectableGroupId,
  remapClonedGroupIds,
  resolveClickSelection,
} from './canvasGrouping';
import {
  type AlignmentKind,
  type DistributeAxis,
  computeAlignUpdates,
  computeDistributeUpdates,
} from './canvasAlignment';
import {
  computeConnectorGeometry,
  shouldArrowRigidTranslate,
} from './connectorGeometry';

const DUPLICATE_OFFSET = 32;
const PASTE_GAP = 24;
const PASTE_STEP = 24;

interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function getActiveSection(): Section | undefined {
  const state = useNotesStore.getState();
  const notebook = state.notebooks.find((nb) => nb.id === state.activeNotebookId);
  return notebook?.sections.find((sec) => sec.id === state.activeSectionId);
}

/** All currently selected elements in the active section. */
export function getSelectedElements(fallback?: CanvasElement): CanvasElement[] {
  const section = getActiveSection();
  if (!section) return fallback ? [fallback] : [];

  const { selectedId, selectedIds } = useUiStore.getState();
  const ids = new Set<string>(selectedIds);
  if (selectedId) ids.add(selectedId);

  const selected = section.elements.filter((el) => ids.has(el.id));

  // If the card that owns this action bar isn't part of the current selection
  // (e.g. its bar is visible on hover), scope the action to that card alone.
  if (fallback && !ids.has(fallback.id)) return [fallback];

  if (selected.length === 0 && fallback) return [fallback];
  return selected;
}

export function getElementBounds(element: CanvasElement): Bounds {
  if (element.type === 'arrow') {
    const { bounds } = computeConnectorGeometry(element);
    return {
      minX: bounds.x,
      minY: bounds.y,
      maxX: bounds.x + bounds.width,
      maxY: bounds.y + bounds.height,
    };
  }

  const width = 'width' in element && typeof element.width === 'number' ? element.width : 0;
  const height =
    'height' in element && typeof element.height === 'number' && element.height !== null
      ? element.height
      : 80;

  return {
    minX: element.x,
    minY: element.y,
    maxX: element.x + width,
    maxY: element.y + height,
  };
}

function getGroupBounds(elements: CanvasElement[]): Bounds {
  return elements.reduce<Bounds>(
    (acc, el) => {
      const b = getElementBounds(el);
      return {
        minX: Math.min(acc.minX, b.minX),
        minY: Math.min(acc.minY, b.minY),
        maxX: Math.max(acc.maxX, b.maxX),
        maxY: Math.max(acc.maxY, b.maxY),
      };
    },
    { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity }
  );
}

function cloneWithOffset(
  elements: CanvasElement[],
  dx: number,
  dy: number,
  startZ: number,
  cloneOptions?: { preserveAncestorPrefix?: string[]; stripOrphanGroups?: boolean }
): CanvasElement[] {
  const remapped = remapClonedGroupIds(elements, cloneOptions);
  const idMap = new Map<string, string>();
  for (const el of remapped) {
    idMap.set(el.id, crypto.randomUUID());
  }

  return remapped.map((el, index) => {
    const zIndex = startZ + index;
    const newId = idMap.get(el.id) ?? crypto.randomUUID();

    if (el.type === 'arrow') {
      const startTarget = el.startBinding?.elementId
        ? idMap.get(el.startBinding.elementId)
        : undefined;
      const endTarget = el.endBinding?.elementId
        ? idMap.get(el.endBinding.elementId)
        : undefined;

      return {
        ...el,
        id: newId,
        startX: el.startX + dx,
        startY: el.startY + dy,
        endX: el.endX + dx,
        endY: el.endY + dy,
        x: el.x + dx,
        y: el.y + dy,
        startBinding: startTarget && el.startBinding
          ? { ...el.startBinding, elementId: startTarget }
          : null,
        endBinding: endTarget && el.endBinding
          ? { ...el.endBinding, elementId: endTarget }
          : null,
        zIndex,
      };
    }

    return {
      ...el,
      id: newId,
      x: el.x + dx,
      y: el.y + dy,
      zIndex,
    };
  });
}

export interface LiveDragTransformItem {
  id: string;
  type: CanvasElement['type'];
  x: number;
  y: number;
}

/**
 * Applies smooth 120fps CSS drag transforms to dragged cards while keeping attached arrows
 * synchronized cleanly via `useUiStore.liveDragOffset`.
 */
export function applyLiveDragTransforms(
  offsets: ReadonlyArray<LiveDragTransformItem>,
  elements: ReadonlyArray<CanvasElement>,
  dx: number,
  dy: number
): void {
  const draggedIds = new Set(offsets.map((o) => o.id));
  useUiStore.getState().setLiveDragOffset({ draggedIds, dx, dy });

  const byId = new Map<string, CanvasElement>();
  for (const el of elements) byId.set(el.id, el);

  for (const offset of offsets) {
    const node = document.querySelector<HTMLElement>(`[data-element-id="${offset.id}"]`);
    if (!node) continue;
    if (offset.type === 'arrow') {
      const arrow = byId.get(offset.id);
      if (arrow?.type === 'arrow' && !shouldArrowRigidTranslate(arrow, draggedIds)) {
        node.style.transform = '';
      } else {
        node.style.transform = `translate(${dx}px, ${dy}px)`;
      }
    } else {
      node.style.transform = `translate(${offset.x + dx}px, ${offset.y + dy}px)`;
    }
  }
}

/** Clears live drag offset state and resets temporary CSS transform on dragged arrow DOM nodes. */
export function clearLiveDragTransforms(offsets?: ReadonlyArray<{ id: string; type: string }>): void {
  useUiStore.getState().clearLiveDragOffset();
  if (!offsets) return;
  for (const offset of offsets) {
    if (offset.type !== 'arrow') continue;
    const node = document.querySelector<HTMLElement>(`[data-element-id="${offset.id}"]`);
    if (node) node.style.transform = '';
  }
}

function getMaxZIndex(section: Section): number {
  return section.elements.reduce((max, el) => Math.max(max, el.zIndex), 100);
}

function selectElements(elements: CanvasElement[]) {
  const ui = useUiStore.getState();
  if (elements.length === 1) {
    ui.setSelectedId(elements[0].id);
  } else {
    ui.setSelectedIds(elements.map((el) => el.id));
  }
}

function showToast(message: string) {
  window.dispatchEvent(new CustomEvent('notebook-toast', { detail: message }));
}

function getPlainText(elements: CanvasElement[]): string {
  if (elements.length === 1 && elements[0].type === 'text') {
    const temp = document.createElement('template');
    temp.innerHTML = elements[0].content;
    return temp.content.textContent || '';
  }
  return `[Notebook Elements (${elements.length} items)]`;
}

/**
 * Plain text written by our most recent in-app copy. Used to recognize our own
 * clipboard content when the WebView does not expose the custom MIME payload,
 * so Cmd+V and the in-app Paste buttons always paste the same thing.
 */
let lastCopiedPlainText: string | null = null;

/** Remember the plain-text representation written by an in-app copy. */
export function rememberCopiedPlainText(text: string) {
  lastCopiedPlainText = text;
}

/** True when the clipboard text came from our most recent in-app copy. */
export function isCopiedPlainText(text: string): boolean {
  const hasSnapshot = (useUiStore.getState().clipboardElements?.length ?? 0) > 0;
  return hasSnapshot && lastCopiedPlainText !== null && text === lastCopiedPlainText;
}

/**
 * Writes the copied elements to the system clipboard too, so Cmd+V and the
 * in-app Paste buttons share the same (most recent) clipboard.
 *
 * A programmatic copy through a hidden textarea is used because custom MIME
 * types can only be written from a real `copy` event.
 */
function writeElementsToSystemClipboard(payload: CanvasElement[], plainText: string) {
  const serialized = JSON.stringify(payload);
  rememberCopiedPlainText(plainText);
  let handled = false;

  const onCopy = (event: ClipboardEvent) => {
    if (!event.clipboardData) return;
    event.clipboardData.setData('application/x-notebook-elements', serialized);
    event.clipboardData.setData('text/plain', plainText);
    event.preventDefault();
    handled = true;
  };

  const previousFocus = document.activeElement as HTMLElement | null;
  const textarea = document.createElement('textarea');
  textarea.value = plainText;
  textarea.setAttribute('readonly', '');
  textarea.style.position = 'fixed';
  textarea.style.left = '-10000px';
  textarea.style.top = '0';
  textarea.style.opacity = '0';

  window.addEventListener('copy', onCopy, true);
  document.body.appendChild(textarea);

  let copied = false;
  try {
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, plainText.length);
    copied = document.execCommand('copy');
  } catch {
    copied = false;
  } finally {
    window.removeEventListener('copy', onCopy, true);
    textarea.remove();
    if (previousFocus && typeof previousFocus.focus === 'function') {
      previousFocus.focus({ preventScroll: true });
    }
  }

  if (!copied || !handled) {
    navigator.clipboard?.writeText(plainText).catch(() => {});
  }
}

/** Copy elements into both the in-app and system clipboards. */
export function copyElements(elements: CanvasElement[]): boolean {
  if (elements.length === 0) return false;

  const payload = JSON.parse(JSON.stringify(elements)) as CanvasElement[];
  useUiStore.getState().setClipboardElements(payload);
  writeElementsToSystemClipboard(payload, getPlainText(elements));
  showToast(`Copied ${elements.length} item${elements.length > 1 ? 's' : ''}`);
  return true;
}

/** Insert elements with their top-left at a canvas point (used for clipboard payloads). */
export function insertElementsAt(
  elements: CanvasElement[],
  canvasX: number,
  canvasY: number
): CanvasElement[] {
  if (elements.length === 0) return [];
  const section = getActiveSection();
  if (!section) return [];

  const bounds = getGroupBounds(elements);
  const pasteCount = useUiStore.getState().pasteCount ?? 0;

  return insertElements(
    elements,
    canvasX - bounds.minX + pasteCount * PASTE_STEP,
    canvasY - bounds.minY + pasteCount * PASTE_STEP
  );
}

/** Insert elements just to the right of an element (used for clipboard payloads). */
export function insertElementsNear(
  elements: CanvasElement[],
  anchor: CanvasElement
): CanvasElement[] {
  if (elements.length === 0) return [];
  const section = getActiveSection();
  if (!section) return [];

  const bounds = getGroupBounds(elements);
  const anchorBounds = getElementBounds(anchor);
  const pasteCount = useUiStore.getState().pasteCount ?? 0;

  return insertElements(
    elements,
    anchorBounds.maxX + PASTE_GAP - bounds.minX + pasteCount * PASTE_STEP,
    anchorBounds.minY - bounds.minY + pasteCount * PASTE_STEP
  );
}

/** Paste the in-app clipboard near the given element (or offset from the original). */
export function pasteClipboardNear(anchor?: CanvasElement): CanvasElement[] {
  const clipboard = useUiStore.getState().clipboardElements;
  if (!clipboard || clipboard.length === 0) return [];
  if (anchor) return insertElementsNear(clipboard, anchor);
  return insertElementsAt(clipboard, 0, 0);
}

/** Paste the in-app clipboard with its top-left at a specific canvas point. */
export function pasteClipboardAt(canvasX: number, canvasY: number): CanvasElement[] {
  const clipboard = useUiStore.getState().clipboardElements;
  if (!clipboard || clipboard.length === 0) return [];
  return insertElementsAt(clipboard, canvasX, canvasY);
}

function insertElements(
  elements: CanvasElement[],
  dx: number,
  dy: number
): CanvasElement[] {
  const section = getActiveSection();
  if (!section) return [];

  const pasted = cloneWithOffset(elements, dx, dy, getMaxZIndex(section) + 1, {
    stripOrphanGroups: true,
  });
  useNotesStore.getState().addElements(pasted);
  selectElements(pasted);
  useUiStore.getState().incrementPasteCount();
  showToast(`Pasted ${pasted.length} item${pasted.length > 1 ? 's' : ''}`);
  return pasted;
}

/** Duplicate elements with a small offset and place them above everything else. */
export function duplicateElements(elements: CanvasElement[]): CanvasElement[] {
  if (elements.length === 0) return [];

  const section = getActiveSection();
  if (!section) return [];

  const { activeGroupId } = useUiStore.getState();
  const preserveAncestorPrefix = activeGroupId
    ? getGroupAncestorChain(section.elements, activeGroupId)
    : [];

  const duplicated = cloneWithOffset(
    elements,
    DUPLICATE_OFFSET,
    DUPLICATE_OFFSET,
    getMaxZIndex(section) + 1,
    { preserveAncestorPrefix, stripOrphanGroups: !activeGroupId }
  );

  useNotesStore.getState().addElements(duplicated);
  selectElements(duplicated);
  showToast(`Duplicated ${duplicated.length} item${duplicated.length > 1 ? 's' : ''}`);
  return duplicated;
}

/**
 * Selects the element (or its group at the current `activeGroupId` scope),
 * stepping up `activeGroupId` if the target sits outside it.
 * Returns the resolved list of selected IDs.
 */
export function selectElementAtScope(element: CanvasElement): string[] {
  const section = getActiveSection();
  const ui = useUiStore.getState();
  if (!section) {
    ui.setSelectedId(element.id);
    return [element.id];
  }

  const { ids, nextActiveGroupId } = resolveClickSelection(
    section.elements,
    element,
    ui.activeGroupId
  );
  if (nextActiveGroupId !== ui.activeGroupId) {
    ui.setActiveGroupId(nextActiveGroupId);
  }
  if (ids.length === 1) {
    ui.setSelectedId(ids[0]);
  } else {
    ui.setSelectedIds(ids);
  }
  return ids;
}

/**
 * Toggles an element (or its selectable group unit at the current scope) in multi-selection.
 */
export function toggleElementSelectionAtScope(element: CanvasElement): void {
  const section = getActiveSection();
  const ui = useUiStore.getState();
  if (!section) {
    ui.toggleSelectedId(element.id);
    return;
  }

  const { ids: unitIds, nextActiveGroupId } = resolveClickSelection(
    section.elements,
    element,
    ui.activeGroupId
  );
  if (nextActiveGroupId !== ui.activeGroupId) {
    ui.setActiveGroupId(nextActiveGroupId);
  }

  const currentSet = new Set<string>([
    ...(ui.selectedId ? [ui.selectedId] : []),
    ...ui.selectedIds,
  ]);
  const allPresent = unitIds.every((id) => currentSet.has(id));
  if (allPresent) {
    for (const id of unitIds) currentSet.delete(id);
  } else {
    for (const id of unitIds) currentSet.add(id);
  }

  const nextIds = Array.from(currentSet);
  if (nextIds.length === 0) {
    ui.clearSelection();
  } else if (nextIds.length === 1) {
    ui.setSelectedId(nextIds[0]);
  } else {
    ui.setSelectedIds(nextIds);
  }
}

/**
 * Resolves the IDs that should drag when pointer-down happens on `element`.
 * If `element` is already in a multi-selection, drags the whole multi-selection;
 * otherwise selects `element`'s group unit (if grouped at current scope) and drags it.
 */
export function prepareDragSelectionForElement(element: CanvasElement): string[] {
  const ui = useUiStore.getState();
  const currentSet = new Set<string>([
    ...(ui.selectedId ? [ui.selectedId] : []),
    ...ui.selectedIds,
  ]);

  if (currentSet.has(element.id) && currentSet.size > 1) {
    return Array.from(currentSet);
  }

  return selectElementAtScope(element);
}

/** Groups the current selection (or explicit elements) and keeps the new group selected. */
export function groupSelection(elements?: CanvasElement[]): string | null {
  const section = getActiveSection();
  if (!section) return null;

  const ui = useUiStore.getState();
  const targetElements = elements ?? getSelectedElements();
  const ids = targetElements.map((el) => el.id);
  if (!canGroupSelection(section.elements, ids, ui.activeGroupId)) return null;

  const newGroupId = useNotesStore.getState().groupElements(ids, ui.activeGroupId);
  if (!newGroupId) return null;

  const updatedSection = getActiveSection();
  const members = updatedSection
    ? getGroupMemberElements(updatedSection.elements, newGroupId)
    : targetElements;
  selectElements(members);
  showToast(`Grouped ${members.length} items`);
  return newGroupId;
}

/** Ungroups the selected grouped items at the current scope while preserving selection. */
export function ungroupSelection(elements?: CanvasElement[]): boolean {
  const section = getActiveSection();
  if (!section) return false;

  const ui = useUiStore.getState();
  const targetElements = elements ?? getSelectedElements();
  const ids = targetElements.map((el) => el.id);
  if (!canUngroupSelection(section.elements, ids, ui.activeGroupId)) return false;

  const ungrouped = useNotesStore.getState().ungroupElements(ids, ui.activeGroupId);
  if (ungrouped.length === 0) return false;

  if (ui.activeGroupId && ungrouped.includes(ui.activeGroupId)) {
    const parent = getGroupAncestorChain(section.elements, ui.activeGroupId);
    ui.setActiveGroupId(parent.length >= 2 ? parent[parent.length - 2] : null);
  }

  selectElements(targetElements);
  showToast('Ungrouped');
  return true;
}

/** Enters one level deeper into a grouped element (or enters `activeGroupId` for a selected group). */
export function enterGroupFromElement(element: CanvasElement): 'entered' | 'leaf' {
  const section = getActiveSection();
  const ui = useUiStore.getState();
  if (!section) return 'leaf';

  const subGroup = getSelectableGroupId(element, ui.activeGroupId);
  if (!subGroup) return 'leaf';

  ui.setActiveGroupId(subGroup);
  // Check if element has an even deeper subgroup inside `subGroup`; if so select that subgroup, else select the element itself!
  const deeperGroup = getSelectableGroupId(element, subGroup);
  if (deeperGroup) {
    const members = getGroupMemberElements(section.elements, deeperGroup);
    selectElements(members);
    return 'entered';
  }
  ui.setSelectedId(element.id);
  return 'leaf';
}

/** Aligns 2+ selected units (treating groups as single units) with one undo step. */
export function alignSelection(alignment: AlignmentKind, elements?: CanvasElement[]): boolean {
  const section = getActiveSection();
  if (!section) return false;
  const ui = useUiStore.getState();
  const ids = (elements ?? getSelectedElements()).map((el) => el.id);
  const updates = computeAlignUpdates(section.elements, ids, alignment, ui.activeGroupId);
  if (updates.length === 0) return false;
  useNotesStore.getState().updateElementsBatch(updates, true);
  return true;
}

/** Equally distributes 3+ selected units along an axis with one undo step. */
export function distributeSelection(axis: DistributeAxis, elements?: CanvasElement[]): boolean {
  const section = getActiveSection();
  if (!section) return false;
  const ui = useUiStore.getState();
  const ids = (elements ?? getSelectedElements()).map((el) => el.id);
  const updates = computeDistributeUpdates(section.elements, ids, axis, ui.activeGroupId);
  if (updates.length === 0) return false;
  useNotesStore.getState().updateElementsBatch(updates, true);
  return true;
}

/** Delete elements and clear the selection. */
export function removeElements(elements: CanvasElement[]) {
  if (elements.length === 0) return;
  useNotesStore.getState().deleteElements(elements.map((el) => el.id));
  useUiStore.getState().clearSelection();
  useUiStore.getState().setEditingId(null);
}

/** Move elements above everything else in the section. */
export function bringElementsToFront(elements: CanvasElement[]) {
  if (elements.length === 0) return;
  const section = getActiveSection();
  if (!section) return;

  const maxZ = getMaxZIndex(section);
  elements.forEach((el, index) => {
    useNotesStore
      .getState()
      .updateElement(el.id, { zIndex: maxZ + 1 + index }, index === 0);
  });
}

/** Move elements below everything else in the section. */
export function sendElementsToBack(elements: CanvasElement[]) {
  if (elements.length === 0) return;
  const section = getActiveSection();
  if (!section) return;

  const minZ = section.elements.reduce((min, el) => Math.min(min, el.zIndex), 0);
  elements.forEach((el, index) => {
    useNotesStore
      .getState()
      .updateElement(el.id, { zIndex: minZ - elements.length + index }, index === 0);
  });
}
