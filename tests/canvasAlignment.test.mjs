import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

async function loadTsModule(path, dependencies) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpile(source, {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2020,
  });
  const exports = {};
  new Function('require', 'exports', code)((name) => {
    if (!(name in dependencies)) throw new Error(`Unexpected import: ${name}`);
    return dependencies[name];
  }, exports);
  return exports;
}

const canvasMath = await loadTsModule('../src/utils/canvasMath.ts', {});
const canvasGrouping = await loadTsModule('../src/utils/canvasGrouping.ts', {
  '../types': {},
  './canvasMath': canvasMath,
});
const canvasAlignment = await loadTsModule('../src/utils/canvasAlignment.ts', {
  '../types': {},
  './canvasMath': canvasMath,
  './canvasGrouping': canvasGrouping,
});

const {
  getSnapThreshold,
  computeDragSnap,
  computeResizeSnap,
  computePointSnap,
  createDragSnapSession,
  computeAlignUpdates,
  computeDistributeUpdates,
} = canvasAlignment;

function rect(id, x, y, width, height, extra = {}) {
  return {
    id,
    type: 'rect',
    x,
    y,
    width,
    height,
    strokeColor: '#1f2328',
    strokeWidth: 2,
    fillColor: null,
    borderRadius: 8,
    zIndex: 1,
    createdAt: 1,
    ...extra,
  };
}

function arrow(id, x1, y1, x2, y2, extra = {}) {
  return {
    id,
    type: 'arrow',
    x: Math.min(x1, x2),
    y: Math.min(y1, y2),
    startX: x1,
    startY: y1,
    endX: x2,
    endY: y2,
    color: '#1f2328',
    strokeWidth: 2,
    zIndex: 1,
    createdAt: 1,
    ...extra,
  };
}

test('getSnapThreshold scales inversely with zoom and clamps bounds', () => {
  assert.equal(getSnapThreshold(1), 6);
  assert.equal(getSnapThreshold(0.5), 12);
  assert.equal(getSnapThreshold(2), 3);
  assert.equal(getSnapThreshold(4), 2);
  assert.equal(getSnapThreshold(0.1), 24);
});

test('computeDragSnap snaps edges and centers and emits alignment guides', () => {
  const neighbor = { x: 100, y: 200, width: 120, height: 80 };

  // Left edge near neighbor left edge (x=104 vs 100) and top near neighbor top (y=203 vs 200)
  const snapEdge = computeDragSnap(
    { x: 104, y: 203, width: 60, height: 40 },
    [neighbor],
    { zoom: 1 }
  );
  assert.equal(snapEdge.dx, -4);
  assert.equal(snapEdge.dy, -3);
  assert.equal(snapEdge.guides.filter((g) => g.kind === 'line').length, 2);

  // Center X alignment (neighbor center = 160; dragged width = 80 -> x = 120 aligns center)
  const snapCenter = computeDragSnap(
    { x: 123, y: 350, width: 80, height: 40 },
    [neighbor],
    { zoom: 1 }
  );
  assert.equal(snapCenter.dx, -3);
  assert.equal(snapCenter.dy, 0);
  const line = snapCenter.guides.find((g) => g.kind === 'line' && g.axis === 'x');
  assert.ok(line);
  assert.equal(line.pos, 160);
});

test('computeDragSnap supports disableSnap modifier bypass and snapToGrid fallback', () => {
  const neighbor = { x: 100, y: 200, width: 100, height: 100 };

  const bypassed = computeDragSnap(
    { x: 103, y: 203, width: 50, height: 50 },
    [neighbor],
    { zoom: 1, disableSnap: true, snapToGrid: true }
  );
  assert.equal(bypassed.dx, 0);
  assert.equal(bypassed.dy, 0);
  assert.deepEqual(bypassed.guides, []);

  // Far from neighbor, snapToGrid snaps to multiples of gridSpacing (28 by default)
  const gridOnly = computeDragSnap(
    { x: 54, y: 86, width: 30, height: 30 },
    [{ x: 400, y: 400, width: 100, height: 100 }],
    { zoom: 1, snapToGrid: true, gridSpacing: 28 }
  );
  assert.equal(gridOnly.dx, 2); // 54 -> 56
  assert.equal(gridOnly.dy, -2); // 86 -> 84
  assert.deepEqual(gridOnly.guides, []);
});

test('computeDragSnap detects equal horizontal spacing between neighbors', () => {
  // Two existing rects with a 40px gap: [0..100] and [140..240]
  const neighbors = [
    { x: 0, y: 100, width: 100, height: 80 },
    { x: 140, y: 100, width: 100, height: 80 },
  ];
  // Dragging third rect in the same row at x=283 (should snap to 280 for 40px equal spacing)
  const res = computeDragSnap(
    { x: 283, y: 120, width: 100, height: 80 },
    neighbors,
    { zoom: 1 }
  );
  assert.equal(res.dx, -3);
  const spacingGuides = res.guides.filter((g) => g.kind === 'spacing');
  assert.equal(spacingGuides.length, 2);
  assert.equal(spacingGuides[0].gap, 40);
});

test('computeResizeSnap snaps active edges and handles aspect-locked resize', () => {
  const neighbor = { x: 300, y: 250, width: 100, height: 80 };

  const freeResize = computeResizeSnap(
    { x: 100, y: 100, width: 204, height: 147 },
    'se',
    [neighbor],
    { zoom: 1 }
  );
  assert.equal(freeResize.box.width, 200); // right edge 304 -> 300
  assert.equal(freeResize.box.height, 150); // bottom edge 247 -> 250
  assert.ok(freeResize.guides.some((g) => g.kind === 'line'));

  const lockedResize = computeResizeSnap(
    { x: 100, y: 100, width: 204, height: 102 },
    'se',
    [neighbor],
    { zoom: 1, aspectRatio: 2 }
  );
  assert.equal(lockedResize.box.width, 200);
  assert.equal(lockedResize.box.height, 100);
});

test('computePointSnap snaps arrow endpoints to neighbor edges/centers and grid', () => {
  const neighbor = { x: 200, y: 150, width: 100, height: 60 };
  const snapped = computePointSnap({ x: 203, y: 178 }, [neighbor], { zoom: 1 });
  assert.equal(snapped.x, 200);
  assert.equal(snapped.y, 180); // center Y of neighbor (150 + 30)
  assert.equal(snapped.guides.length, 2);
});

test('createDragSnapSession caches neighbors excluding dragged elements', () => {
  const elements = [
    rect('a', 100, 100, 80, 60),
    rect('b', 300, 100, 80, 60),
  ];
  const session = createDragSnapSession(elements, ['a'], () => null);
  assert.ok(session);
  assert.equal(session.neighbors.length, 1);

  // Moving 'a' by dx=197 puts its left edge at 297 -> snaps to 'b' left edge at 300 (dx=200)
  const resolved = session.resolve(197, 3, { zoom: 1 });
  assert.equal(resolved.dx, 200);
  assert.equal(resolved.dy, 0);
});

test('computeAlignUpdates aligns multi-selected elements and preserves groups as single units', () => {
  const elements = [
    rect('g1', 10, 20, 40, 40, { groupIds: ['grp1'] }),
    rect('g2', 50, 40, 40, 40, { groupIds: ['grp1'] }), // grp1 bounds: x 10..90 (w=80), y 20..80 (h=60)
    rect('r1', 200, 100, 60, 40),
    arrow('arr', 300, 10, 340, 30),
  ];

  const alignLeft = computeAlignUpdates(
    elements,
    ['g1', 'g2', 'r1', 'arr'],
    'left',
    null,
    () => null
  );
  const byId = Object.fromEntries(alignLeft.map((u) => [u.id, u.patch]));
  // Left-most unit is grp1 at x=10, so grp1 members should not move; r1 moves to x=10; arr shifts -290
  assert.equal(byId.g1, undefined);
  assert.equal(byId.g2, undefined);
  assert.equal(byId.r1.x, 10);
  // Arrow bounding box includes 6px hit pad (294..346), so aligning box left to x=10 puts startX at 16
  assert.equal(byId.arr.startX, 16);
  assert.equal(byId.arr.endX, 56);

  // Inside activeGroupId 'grp1', g1 and g2 align individually
  const insideGroup = computeAlignUpdates(
    elements,
    ['g1', 'g2'],
    'right',
    'grp1',
    () => null
  );
  assert.equal(insideGroup.length, 1);
  assert.equal(insideGroup[0].id, 'g1');
  assert.equal(insideGroup[0].patch.x, 50); // right edge 50+40=90 matches g2
});

test('computeDistributeUpdates evenly distributes >= 3 selection units while skipping locked members', () => {
  const elements = [
    rect('a', 0, 0, 40, 40),
    rect('b', 50, 0, 40, 40), // will move to x = 100 for 60px gaps
    rect('c', 200, 0, 40, 40),
  ];
  const updates = computeDistributeUpdates(
    elements,
    ['a', 'b', 'c'],
    'horizontal',
    null,
    () => null
  );
  assert.equal(updates.length, 1);
  assert.equal(updates[0].id, 'b');
  assert.equal(updates[0].patch.x, 100);

  // Locked middle element produces no updates
  const locked = computeDistributeUpdates(
    [elements[0], rect('b', 50, 0, 40, 40, { isLocked: true }), elements[2]],
    ['a', 'b', 'c'],
    'horizontal',
    null,
    () => null
  );
  assert.equal(locked.length, 0);
});
