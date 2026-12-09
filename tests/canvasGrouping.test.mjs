import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/utils/canvasGrouping.ts', import.meta.url), 'utf8');
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext });
const {
  canGroupSelection,
  canUngroupSelection,
  computeGroupResizeUpdates,
  expandSelectionWithGroups,
  getParentGroupId,
  getSelectableGroupId,
  getSelectedGroupId,
  groupElementsInList,
  measureElementsBox,
  normalizeSectionGroups,
  remapClonedGroupIds,
  resolveClickSelection,
  ungroupElementsInList,
} = await import(`data:text/javascript,${encodeURIComponent(javascript)}`);

const rect = (id, x = 0, y = 0, width = 100, height = 80, groupIds) => ({
  id,
  type: 'rect',
  x,
  y,
  width,
  height,
  radius: 12,
  strokeWidth: 2,
  zIndex: 100,
  ...(groupIds ? { groupIds } : {}),
});

const note = (id, x = 0, y = 0, width = 200, fontSize = 20, groupIds) => ({
  id,
  type: 'text',
  x,
  y,
  width,
  height: 100,
  content: '<p>hi</p>',
  fontFamily: 'sans-serif',
  fontSize,
  zIndex: 100,
  ...(groupIds ? { groupIds } : {}),
});

const arrow = (id, startX, startY, endX, endY, controlOffset = 40, groupIds) => ({
  id,
  type: 'arrow',
  x: Math.min(startX, endX),
  y: Math.min(startY, endY),
  startX,
  startY,
  endX,
  endY,
  controlOffset,
  strokeWidth: 2,
  zIndex: 500,
  ...(groupIds ? { groupIds } : {}),
});

test('groups, nests, and ungroups elements cleanly', () => {
  const initial = [rect('a', 0, 0), rect('b', 150, 0), rect('c', 300, 0)];
  assert.equal(canGroupSelection(initial, ['a'], null), false);
  assert.equal(canGroupSelection(initial, ['a', 'b'], null), true);

  const g1 = groupElementsInList(initial, ['a', 'b'], null, 'g1');
  assert.equal(g1.groupId, 'g1');
  assert.deepEqual(g1.elements.find((e) => e.id === 'a').groupIds, ['g1']);
  assert.deepEqual(g1.elements.find((e) => e.id === 'b').groupIds, ['g1']);
  assert.equal(g1.elements.find((e) => e.id === 'c').groupIds, undefined);

  // Wrapping the exact same group again is disallowed.
  assert.equal(canGroupSelection(g1.elements, ['a', 'b'], null), false);
  assert.equal(getSelectedGroupId(g1.elements, ['a', 'b'], null), 'g1');

  // Grouping g1 with c creates nested group g2 > g1.
  const g2 = groupElementsInList(g1.elements, ['a', 'b', 'c'], null, 'g2');
  assert.equal(g2.groupId, 'g2');
  assert.deepEqual(g2.elements.find((e) => e.id === 'a').groupIds, ['g2', 'g1']);
  assert.deepEqual(g2.elements.find((e) => e.id === 'b').groupIds, ['g2', 'g1']);
  assert.deepEqual(g2.elements.find((e) => e.id === 'c').groupIds, ['g2']);
  assert.equal(getSelectedGroupId(g2.elements, ['a', 'b', 'c'], null), 'g2');
  assert.equal(getSelectedGroupId(g2.elements, ['a', 'b'], null), 'g1');

  // Ungrouping at root dissolves g2 while keeping nested g1 intact.
  const ungrouped = ungroupElementsInList(g2.elements, ['a', 'b', 'c'], null);
  assert.deepEqual(ungrouped.ungroupedGroupIds, ['g2']);
  assert.deepEqual(ungrouped.elements.find((e) => e.id === 'a').groupIds, ['g1']);
  assert.deepEqual(ungrouped.elements.find((e) => e.id === 'b').groupIds, ['g1']);
  assert.equal(ungrouped.elements.find((e) => e.id === 'c').groupIds, undefined);
});

test('click and marquee selection respect active group scope and nested drill-down', () => {
  const elements = [
    rect('a', 0, 0, 50, 50, ['outer', 'inner']),
    rect('b', 80, 0, 50, 50, ['outer', 'inner']),
    rect('c', 160, 0, 50, 50, ['outer']),
    rect('d', 400, 0, 50, 50),
  ];

  // Root click on 'a' selects all of 'outer'.
  const rootClick = resolveClickSelection(elements, elements[0], null);
  assert.deepEqual(rootClick.ids, ['a', 'b', 'c']);
  assert.equal(rootClick.groupId, 'outer');

  // Inside 'outer', clicking 'a' selects subgroup 'inner'.
  assert.equal(getSelectableGroupId(elements[0], 'outer'), 'inner');
  const outerClick = resolveClickSelection(elements, elements[0], 'outer');
  assert.deepEqual(outerClick.ids, ['a', 'b']);
  assert.equal(outerClick.nextActiveGroupId, 'outer');

  // Inside 'inner', clicking 'a' selects leaf 'a'.
  const innerClick = resolveClickSelection(elements, elements[0], 'inner');
  assert.deepEqual(innerClick.ids, ['a']);
  assert.equal(innerClick.groupId, null);

  // Clicking sibling 'c' in 'outer' while drilled into 'inner' steps up to 'outer'.
  const stepUp = resolveClickSelection(elements, elements[2], 'inner');
  assert.deepEqual(stepUp.ids, ['a', 'b', 'c'].includes('c') ? ['c'] : []);
  assert.equal(stepUp.nextActiveGroupId, 'outer');

  // Clicking ungrouped 'd' resets activeGroupId to null.
  const exitToRoot = resolveClickSelection(elements, elements[3], 'inner');
  assert.equal(exitToRoot.nextActiveGroupId, null);
  assert.deepEqual(exitToRoot.ids, ['d']);

  assert.equal(getParentGroupId(elements, 'inner'), 'outer');
  assert.equal(getParentGroupId(elements, 'outer'), null);

  // Marquee intersecting 'a' at root expands to all of 'outer'.
  assert.deepEqual(expandSelectionWithGroups(elements, ['a'], null), ['a', 'b', 'c']);
  // Marquee intersecting 'a' and 'd' while inside 'outer' stays scoped to 'outer'.
  assert.deepEqual(expandSelectionWithGroups(elements, ['a', 'd'], 'outer'), ['a', 'b']);
});

test('normalizeSectionGroups removes singletons and redundant single-subgroup wrappers', () => {
  const dirty = [
    rect('a', 0, 0, 50, 50, ['wrapper', 'inner']),
    rect('b', 80, 0, 50, 50, ['wrapper', 'inner']),
    rect('c', 200, 0, 50, 50, ['singleton']),
  ];
  const clean = normalizeSectionGroups(dirty);
  assert.deepEqual(clean[0].groupIds, ['inner']);
  assert.deepEqual(clean[1].groupIds, ['inner']);
  assert.equal(clean[2].groupIds, undefined);
});

test('remapClonedGroupIds isolates duplicated groups and strips orphan groups on root paste', () => {
  let seq = 0;
  const gen = () => `copy-${++seq}`;
  const groupBatch = [
    rect('a', 0, 0, 50, 50, ['g1', 'g2']),
    rect('b', 60, 0, 50, 50, ['g1', 'g2']),
    rect('c', 120, 0, 50, 50, ['g1']),
  ];

  const dupAtRoot = remapClonedGroupIds(groupBatch, { stripOrphanGroups: true, idGenerator: gen });
  assert.deepEqual(dupAtRoot[0].groupIds, ['copy-1', 'copy-2']);
  assert.deepEqual(dupAtRoot[1].groupIds, ['copy-1', 'copy-2']);
  assert.deepEqual(dupAtRoot[2].groupIds, ['copy-1']);

  const dupInsideG1 = remapClonedGroupIds(groupBatch.slice(0, 2), {
    preserveAncestorPrefix: ['g1'],
    idGenerator: gen,
  });
  assert.deepEqual(dupInsideG1[0].groupIds, ['g1', 'copy-3']);
  assert.deepEqual(dupInsideG1[1].groupIds, ['g1', 'copy-3']);

  const singleCopiedToRoot = remapClonedGroupIds([groupBatch[0]], {
    stripOrphanGroups: true,
    idGenerator: gen,
  });
  assert.equal(singleCopiedToRoot[0].groupIds, undefined);
});

test('computeGroupResizeUpdates scales relative positions, text font size, arrows, and skips locked items', () => {
  const elements = [
    rect('r1', 100, 100, 100, 100),
    note('t1', 200, 100, 200, 20),
    arrow('a1', 100, 200, 300, 200, 40),
    { id: 'img1', type: 'image', name: 'locked', x: 100, y: 100, width: 100, height: 100, imageKey: 'img:1', isLocked: true, zIndex: 1 },
  ];
  const oldBox = measureElementsBox(elements.slice(0, 2));
  assert.deepEqual(oldBox, { x: 100, y: 100, width: 300, height: 100 });

  const newBox = { x: 100, y: 100, width: 600, height: 200 }; // 2x uniform scale
  const updates = computeGroupResizeUpdates(elements, oldBox, newBox, { scaleText: true });

  assert.equal(updates.length, 3); // locked image skipped
  assert.deepEqual(updates[0], { id: 'r1', patch: { x: 100, y: 100, width: 200, height: 200 } });
  assert.deepEqual(updates[1], { id: 't1', patch: { x: 300, y: 100, width: 400, fontSize: 40 } });
  assert.deepEqual(updates[2], {
    id: 'a1',
    patch: { x: 100, y: 300, startX: 100, startY: 300, endX: 500, endY: 300, controlOffset: 80 },
  });
  assert.equal(canUngroupSelection([rect('x', 0, 0, 10, 10, ['g1'])], ['x'], null), true);
});
