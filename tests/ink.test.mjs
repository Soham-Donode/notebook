import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { GState, jsPDF } from 'jspdf';
import ts from 'typescript';

async function loadModule(path, dependencies = {}) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 });
  const exports = {};
  new Function('require', 'exports', code)((name) => {
    if (!(name in dependencies)) throw new Error(`Unexpected module: ${name}`);
    return dependencies[name];
  }, exports);
  return exports;
}

const geometry = await loadModule('../src/utils/inkGeometry.ts');
const {
  cachedInkPath, centerlines, clipInkToPage, createInkStroke, inkWorldPoints, inkOutline, MAX_INK_POINTS,
  pointBounds, rotateInkStroke,
} = geometry;
const { createInkIndex, eraseInk, inkInLasso, recognizeInkShape, simplifyLasso } =
  await loadModule('../src/utils/inkEditing.ts', { './inkGeometry.ts': geometry });
const { drawVectorInk } = await loadModule('../src/utils/exportInk.ts', { './inkGeometry.ts': geometry });

const point = (x, y, pressure = 0.5) => ({ x, y, pressure });
const pen = { brush: 'pen', color: 'auto', opacity: 1, thickness: 5 };

test('pressure and pencil tilt change the rendered vector outline and single taps remain visible', () => {
  const low = inkOutline([point(0, 0, 0.1)], pen)[0];
  const high = inkOutline([point(0, 0, 0.95)], pen)[0];
  assert.ok(pointBounds(low).width > 0);
  assert.ok(pointBounds(high).width > pointBounds(low).width * 2);
  const pencil = { ...pen, brush: 'pencil' };
  const upright = inkOutline([point(0, 0)], pencil)[0];
  const tilted = inkOutline([{ ...point(0, 0), tiltX: 70 }], pencil)[0];
  assert.ok(pointBounds(tilted).width > pointBounds(upright).width * 1.5);
});

test('a stroke records its points in canvas space and scales and rotates without changing the brush', () => {
  const original = createInkStroke([point(-15, 30, 0.2), point(65, 30, 0.9)], pen, 14);
  const scaled = { ...original, width: original.width * 15, height: original.height * 15 };
  const world = inkWorldPoints(scaled);
  const rotated = rotateInkStroke(scaled, world[0], Math.PI / 2);
  const turned = inkWorldPoints(rotated);
  assert.equal(rotated.id, original.id);
  assert.equal(rotated.style.thickness, 5);
  assert.equal(turned[0].x, turned[1].x);
  assert.ok(Math.abs(turned[1].y - turned[0].y - 1200) < 0.02);
  assert.deepEqual(cachedInkPath(scaled), cachedInkPath(original));
});

test('clipping keeps A4 sheets independent and breaks paths through gaps', () => {
  const stroke = [point(10, 15, 0.2), point(10, 125, 0.8)];
  const first = clipInkToPage(stroke, { x: 0, y: 0, width: 100, height: 50 });
  const second = clipInkToPage(stroke, { x: 0, y: 100, width: 100, height: 100 });
  assert.deepEqual(first.map(({ y }) => y), [15, 50]);
  assert.deepEqual(second.map(({ y }) => y), [100, 125]);
  assert.ok(first[1].pressure > 0.2 && first[1].pressure < 0.8);
  const gaps = [point(10, 0), point(10, 20), { ...point(55, 0), move: true }, point(55, 20)];
  assert.equal(centerlines(clipInkToPage(gaps, { x: 0, y: 0, width: 100, height: 100 })).length, 2);
});

test('partial and whole erasers track an entire sweep across sparsely sampled ink', () => {
  const stroke = createInkStroke([point(0, 5), point(300, 5)], pen, 9);
  const sweep = [point(140, -100), point(140, 95)];
  const fragments = eraseInk(stroke, sweep, 12, false);
  assert.equal(fragments.length, 2);
  assert.equal(fragments[0].id, stroke.id);
  assert.notEqual(fragments[1].id, stroke.id);
  assert.ok(fragments.every((part) => part.zIndex === 9 && part.style === stroke.style));
  assert.ok(inkWorldPoints(fragments[0]).at(-1).x < 128);
  assert.ok(inkWorldPoints(fragments[1])[0].x > 152);
  assert.deepEqual(eraseInk(stroke, sweep, 12, true), []);
  assert.deepEqual(eraseInk(stroke, [point(140, 80)], 12, false), [stroke]);
});

test('long smoothed strokes stay within the supported vector sample limit after an erase', () => {
  const raw = Array.from({ length: MAX_INK_POINTS }, (_, index) => point(index * 2, Math.sin(index / 3) * 2));
  const stroke = createInkStroke(raw, pen, 1);
  const parts = eraseInk(stroke, [point(20, 0)], 2, false);
  assert.ok(parts.length >= 2);
  assert.ok(parts.every((part) => part.points.length <= MAX_INK_POINTS));
  assert.ok(Math.abs(inkWorldPoints(parts.at(-1)).at(-1).x - raw.at(-1).x) < 0.01);
});

test('lasso finds ink that crosses the polygon even when the original samples lie outside it', () => {
  const crossing = createInkStroke([point(-100, 40), point(100, 40)], pen, 1);
  const outside = createInkStroke([point(-100, 60), point(100, 60)], pen, 2);
  const polygon = simplifyLasso([point(-10, 30), point(10, 30), point(10, 50), point(-10, 50), point(-10, 30)], 2);
  assert.deepEqual(inkInLasso([outside, crossing], polygon), [crossing]);
  assert.deepEqual(inkInLasso([crossing], polygon.slice(0, 2)), []);
});

test('shape recognition cleans up lines, rectangles, ovals and drawn arrows', () => {
  const line = [point(0, 0), point(19, 1), point(46, -1), point(80, 1), point(110, 0)];
  const rect = [point(0, 0), point(48, -1), point(95, 1), point(94, 28), point(96, 59),
    point(42, 61), point(0, 60), point(0, 31), point(2, 0)];
  const ellipse = Array.from({ length: 49 }, (_, i) => {
    const angle = i * Math.PI / 24;
    return point(50 + 40 * Math.cos(angle), 50 + 36 * Math.sin(angle));
  });
  const arrow = [point(0, 0), point(55, 1), point(105, 0), point(78, -17), point(105, 0), point(78, 17)];
  const scribble = [point(0, 0), point(15, 29), point(38, 7), point(55, 30), point(75, 2)];
  assert.equal(recognizeInkShape(line)?.shape, 'line');
  assert.equal(recognizeInkShape(rect)?.shape, 'rectangle');
  assert.equal(recognizeInkShape(ellipse)?.shape, 'circle');
  const normalizedArrow = recognizeInkShape(arrow);
  assert.equal(normalizedArrow?.shape, 'arrow');
  assert.equal(centerlines(normalizedArrow.points, true).length, 2);
  assert.equal(recognizeInkShape(scribble), null);
});

test('PDF inks are compound vector paths with scoped highlighter transparency', () => {
  const ink = createInkStroke([
    point(10, 10), point(40, 10), { ...point(25, 10), move: true }, point(25, 40),
  ], { brush: 'highlighter', opacity: 0.32, thickness: 8, color: '#facc15' }, 1);
  const doc = new jsPDF({ unit: 'mm', compress: false });
  drawVectorInk(doc, ink, { x: 0, y: 0 }, 0.25, false, GState);
  const pdf = doc.output();
  assert.ok(pdf.startsWith('%PDF-1.4'));
  assert.match(pdf, /\/ca 0\.32/);
  assert.match(pdf, /q\n\/GS\d+ gs[\s\S]+\nQ/);
  assert.equal(pdf.match(/ m\n/g)?.length, 2);
  assert.equal(pdf.match(/\nf\n/g)?.length, 1);
  assert.ok(!pdf.includes('/Subtype /Image'));
});


test('the ink index finds local strokes in a large canvas without losing long or overlapping strokes', () => {
  const strokes = Array.from({ length: 5000 }, (_, i) =>
    createInkStroke([point(i * 400, -60), point(i * 400 + 30, -50)], pen, i));
  const spanning = createInkStroke([point(-1_000_000, -55), point(1_000_000, -55)], pen, 5001);
  const index = createInkIndex([...strokes, spanning]);
  assert.deepEqual(new Set(index.query({ x: 785, y: -62, width: 55, height: 15 })), new Set([strokes[2], spanning]));
  assert.deepEqual(index.query({ x: -800, y: -3000, width: 30, height: 30 }), []);
});
