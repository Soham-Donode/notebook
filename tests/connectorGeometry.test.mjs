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
const connectorGeometry = await loadTsModule('../src/utils/connectorGeometry.ts', {
  '../types': {},
  './canvasGrouping': canvasGrouping,
});

const {
  getElementPorts,
  resolveBindingPoint,
  findConnectorSnapTarget,
  computeConnectorGeometry,
  reconcileSectionConnectors,
  shouldArrowRigidTranslate,
} = connectorGeometry;

function rect(id, x, y, width, height, extra = {}) {
  return {
    id,
    type: 'rect',
    x,
    y,
    width,
    height,
    radius: 8,
    strokeWidth: 2,
    zIndex: 150,
    ...extra,
  };
}

function arrow(id, startX, startY, endX, endY, extra = {}) {
  return {
    id,
    type: 'arrow',
    x: Math.min(startX, endX),
    y: Math.min(startY, endY),
    startX,
    startY,
    endX,
    endY,
    strokeWidth: 1.8,
    zIndex: 500,
    ...extra,
  };
}

test('findConnectorSnapTarget snaps to cardinal ports and perimeter edges and respects disableSnap', () => {
  const box = rect('box1', 100, 100, 200, 100);
  const ports = getElementPorts(box, () => null);
  assert.equal(ports.length, 4);

  // Near right cardinal port (300, 150)
  const rightSnap = findConnectorSnapTarget({ x: 294, y: 153 }, [box], {
    zoom: 1,
    readDomHeight: () => null,
  });
  assert.ok(rightSnap);
  assert.equal(rightSnap.activePort?.side, 'right');
  assert.equal(rightSnap.point.x, 300);
  assert.equal(rightSnap.point.y, 150);
  assert.deepEqual(rightSnap.binding, { elementId: 'box1', anchorX: 1, anchorY: 0.5 });

  // Anywhere along top edge inside box clamps cleanly onto top perimeter
  const topEdge = findConnectorSnapTarget({ x: 140, y: 108 }, [box], {
    zoom: 1,
    readDomHeight: () => null,
  });
  assert.ok(topEdge);
  assert.equal(topEdge.activePort, null);
  assert.equal(topEdge.point.y, 100);
  assert.equal(topEdge.binding.anchorY, 0);

  // Alt/disableSnap disables attachment
  const disabled = findConnectorSnapTarget({ x: 294, y: 153 }, [box], {
    zoom: 1,
    disableSnap: true,
    readDomHeight: () => null,
  });
  assert.equal(disabled, null);
});

test('computeConnectorGeometry supports straight, curved, and orthogonal routing plus dash patterns', () => {
  const base = {
    startX: 100,
    startY: 100,
    endX: 300,
    endY: 220,
    strokeWidth: 2,
    arrowHeadPosition: 'end',
    startBinding: { elementId: 'a', anchorX: 1, anchorY: 0.5 },
    endBinding: { elementId: 'b', anchorX: 0, anchorY: 0.5 },
  };

  const straight = computeConnectorGeometry({ ...base, routing: 'straight', lineStyle: 'dashed' });
  assert.equal(straight.routing, 'straight');
  assert.equal(straight.handleAxis, null);
  assert.equal(straight.labelPos.x, 200);
  assert.equal(straight.labelPos.y, 160);
  assert.ok(straight.dashArray);

  const curved = computeConnectorGeometry({ ...base, routing: 'curved', lineStyle: 'dotted' });
  assert.equal(curved.routing, 'curved');
  assert.equal(curved.handleAxis, 'normal');
  assert.ok(curved.svgStrokePath.includes('Q '));
  assert.ok(curved.dashPattern);

  const orthogonal = computeConnectorGeometry({
    ...base,
    routing: 'orthogonal',
    controlOffset: 20,
    arrowHeadPosition: 'none',
  });
  assert.equal(orthogonal.routing, 'orthogonal');
  assert.equal(orthogonal.handleAxis, 'x');
  assert.equal(orthogonal.handlePos.x, 220);
  assert.equal(orthogonal.handlePos.y, 160);
  assert.ok(orthogonal.strokeSegments.length >= 4);
});

test('reconcileSectionConnectors tracks moved and resized targets and clears deleted bindings gracefully', () => {
  const a = rect('a', 100, 100, 120, 80, { groupIds: ['g1'] });
  const b = rect('b', 400, 200, 100, 100, { groupIds: ['g1'] });
  const conn = arrow('conn', 0, 0, 0, 0, {
    startBinding: { elementId: 'a', anchorX: 1, anchorY: 0.5 },
    endBinding: { elementId: 'b', anchorX: 0, anchorY: 0.5 },
  });

  const reconciled = reconcileSectionConnectors([a, b, conn], () => null);
  const updatedConn = reconciled.find((e) => e.id === 'conn');
  assert.equal(updatedConn.startX, 220);
  assert.equal(updatedConn.startY, 140);
  assert.equal(updatedConn.endX, 400);
  assert.equal(updatedConn.endY, 250);

  // Idempotent when nothing moved (returns same reference)
  assert.equal(reconcileSectionConnectors(reconciled, () => null), reconciled);

  // Deleting target 'b' keeps arrow intact at last coords while detaching endBinding
  const afterDelete = reconcileSectionConnectors([a, updatedConn], () => null);
  const detachedConn = afterDelete.find((e) => e.id === 'conn');
  assert.ok(detachedConn);
  assert.equal(detachedConn.startBinding?.elementId, 'a');
  assert.equal(detachedConn.endBinding, null);
  assert.equal(detachedConn.endX, 400);
  assert.equal(detachedConn.endY, 250);
});

test('resolveBindingPoint and shouldArrowRigidTranslate handle grouped vs stretched drags', () => {
  const a = rect('a', 100, 100, 80, 40);
  const pt = resolveBindingPoint({ elementId: 'a', anchorX: 0.5, anchorY: 1 }, a, () => null);
  assert.equal(pt.x, 140);
  assert.equal(pt.y, 140);
  assert.equal(pt.side, 'bottom');

  const conn = arrow('conn', 140, 140, 300, 140, {
    startBinding: { elementId: 'a', anchorX: 0.5, anchorY: 1 },
    endBinding: { elementId: 'b', anchorX: 0.5, anchorY: 0 },
  });

  // Whole group moved -> rigid translate
  assert.equal(shouldArrowRigidTranslate(conn, new Set(['a', 'b', 'conn'])), true);
  // Arrow + only one endpoint moved -> stretches cleanly (non-rigid)
  assert.equal(shouldArrowRigidTranslate(conn, new Set(['a', 'conn'])), false);
  // Only arrow dragged -> detaches and translates rigidly
  assert.equal(shouldArrowRigidTranslate(conn, new Set(['conn'])), true);
});
