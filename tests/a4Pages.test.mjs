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

const typesModule = await loadTsModule('../src/types.ts', {});
const canvasMath = await loadTsModule('../src/utils/canvasMath.ts', {});
const colorModule = await loadTsModule('../src/utils/color.ts', {});
const canvasGrouping = await loadTsModule('../src/utils/canvasGrouping.ts', {
  '../types': typesModule,
  './canvasMath': canvasMath,
});
const connectorGeometry = await loadTsModule('../src/utils/connectorGeometry.ts', {
  '../types': typesModule,
  './canvasGrouping': canvasGrouping,
});
const a4Pages = await loadTsModule('../src/utils/a4Pages.ts', {
  '../types': typesModule,
  './canvasGrouping': canvasGrouping,
  './canvasMath': canvasMath,
  './color': colorModule,
  './connectorGeometry': connectorGeometry,
});
const a4Import = await loadTsModule('../src/utils/a4Import.ts', {
  '../types': typesModule,
  './a4Pages': a4Pages,
});

const {
  A4_PORTRAIT_WIDTH,
  A4_PORTRAIT_HEIGHT,
  A4_LANDSCAPE_WIDTH,
  A4_LANDSCAPE_HEIGHT,
  A4_PAGE_GAP,
  getSectionKind,
  getResolvedA4Config,
  computeA4PageRects,
  getElementPageIndex,
  checkElementBoundaries,
  insertA4PageOp,
  duplicateA4PageOp,
  deleteA4PageOp,
  reorderA4PageOp,
  parsePageRangeInput,
  computeA4FitZoom,
  isDarkCanvasSurfaceForElement,
  normalizeA4PageStyle,
} = a4Pages;
const { buildA4PagesForImportedDocument } = a4Import;

function rectEl(id, x, y, width, height, extra = {}) {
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

test('getSectionKind defaults existing sections without kind to canvas for backward compatibility', () => {
  assert.equal(getSectionKind({ id: 's1', name: 'Legacy', viewport: { x: 0, y: 0, zoom: 1 }, elements: [] }), 'canvas');
  assert.equal(getSectionKind({ id: 's2', kind: 'a4-pages', name: 'Doc', viewport: { x: 0, y: 0, zoom: 1 }, elements: [] }), 'a4-pages');
});

test('computeA4PageRects centers portrait and landscape A4 sheets accurately', () => {
  const config = getResolvedA4Config(null);
  const rects = computeA4PageRects(
    [{ id: 'p1' }, { id: 'p2', orientation: 'landscape' }],
    config
  );
  assert.equal(rects.length, 2);
  assert.equal(rects[0].width, A4_PORTRAIT_WIDTH);
  assert.equal(rects[0].height, A4_PORTRAIT_HEIGHT);
  assert.equal(rects[0].x, -Math.round(A4_PORTRAIT_WIDTH / 2));
  assert.equal(rects[0].y, 0);

  assert.equal(rects[1].width, A4_LANDSCAPE_WIDTH);
  assert.equal(rects[1].height, A4_LANDSCAPE_HEIGHT);
  assert.equal(rects[1].x, -Math.round(A4_LANDSCAPE_WIDTH / 2));
  assert.equal(rects[1].y, A4_PORTRAIT_HEIGHT + A4_PAGE_GAP);
});

test('checkElementBoundaries treats the entire A4 sheet as printable', () => {
  const config = getResolvedA4Config(null);
  const [page1] = computeA4PageRects([{ id: 'p1' }], config);

  assert.equal(page1.contentX, page1.x);
  assert.equal(page1.contentY, page1.y);
  assert.equal(page1.contentWidth, page1.width);
  assert.equal(page1.contentHeight, page1.height);

  // Near the sheet corner, still completely inside printable page
  assert.deepEqual(
    checkElementBoundaries(
      { minX: page1.x + 8, minY: page1.y + 8, maxX: page1.x + 120, maxY: page1.y + 90 },
      page1
    ),
    { outsideMargins: false, outsidePage: false }
  );

  // Extends past physical paper boundary
  assert.deepEqual(
    checkElementBoundaries(
      { minX: page1.x - 15, minY: page1.y + 40, maxX: page1.x + 80, maxY: page1.y + 90 },
      page1
    ),
    { outsideMargins: true, outsidePage: true }
  );
});

test('insert, duplicate, reorder, and delete A4 page ops shift elements cleanly and preserve groups/bindings', () => {
  const config = getResolvedA4Config(null);
  const pages = [{ id: 'p1' }, { id: 'p2' }];
  const rects = computeA4PageRects(pages, config);

  const elPage1 = rectEl('e1', rects[0].contentX + 10, rects[0].contentY + 20, 120, 80);
  const elPage2a = rectEl('e2a', rects[1].contentX + 10, rects[1].contentY + 30, 100, 60, { groupIds: ['g1'] });
  const elPage2b = rectEl('e2b', rects[1].contentX + 200, rects[1].contentY + 30, 100, 60, { groupIds: ['g1'] });
  const connPage2 = {
    id: 'arr2',
    type: 'arrow',
    x: 0,
    y: 0,
    startX: elPage2a.x + 100,
    startY: elPage2a.y + 30,
    endX: elPage2b.x,
    endY: elPage2b.y + 30,
    strokeWidth: 2,
    zIndex: 500,
    startBinding: { elementId: 'e2a', anchorX: 1, anchorY: 0.5 },
    endBinding: { elementId: 'e2b', anchorX: 0, anchorY: 0.5 },
  };

  // Insert blank page after page 1 -> page 2 shifts down
  const inserted = insertA4PageOp(pages, [elPage1, elPage2a, elPage2b, connPage2], config, 0, {}, () => null);
  assert.equal(inserted.pages.length, 3);
  const shiftedE2a = inserted.elements.find((e) => e.id === 'e2a');
  assert.equal(shiftedE2a.y, elPage2a.y + A4_PORTRAIT_HEIGHT + A4_PAGE_GAP);

  // Duplicate page with e2a, e2b, connPage2 (now index 2) -> cloned elements have remapped bindings/groups
  const duped = duplicateA4PageOp(inserted.pages, inserted.elements, config, 2, () => null);
  assert.equal(duped.pages.length, 4);
  const arrows = duped.elements.filter((e) => e.type === 'arrow');
  assert.equal(arrows.length, 2);
  const clonedArrow = arrows.find((a) => a.id !== 'arr2');
  assert.ok(clonedArrow);
  assert.notEqual(clonedArrow.startBinding.elementId, 'e2a');
  assert.notEqual(clonedArrow.endBinding.elementId, 'e2b');

  // Reorder page 1 to page 2
  const reordered = reorderA4PageOp(pages, [elPage1, elPage2a], config, 0, 1, () => null);
  assert.equal(reordered.pages[0].id, 'p2');
  assert.equal(reordered.pages[1].id, 'p1');
  const movedEl1 = reordered.elements.find((e) => e.id === 'e1');
  const movedEl2 = reordered.elements.find((e) => e.id === 'e2a');
  assert.equal(getElementPageIndex({ minX: movedEl1.x, minY: movedEl1.y, maxX: movedEl1.x + 120, maxY: movedEl1.y + 80 }, rects), 1);
  assert.equal(getElementPageIndex({ minX: movedEl2.x, minY: movedEl2.y, maxX: movedEl2.x + 100, maxY: movedEl2.y + 60 }, rects), 0);

  // Delete page 1 clears elements on page 1 and shifts page 2 back up to y = 0
  const deleted = deleteA4PageOp(pages, [elPage1, elPage2a], config, 0, () => null);
  assert.equal(deleted.pages.length, 1);
  assert.equal(deleted.elements.length, 1);
  assert.equal(deleted.elements[0].id, 'e2a');
  assert.equal(deleted.elements[0].y, rects[0].contentY + 30);
});

test('parsePageRangeInput validates single pages and ranges cleanly', () => {
  assert.deepEqual(parsePageRangeInput('1-3, 5', 6), [1, 2, 3, 5]);
  assert.deepEqual(parsePageRangeInput('4, 2-3', 5), [2, 3, 4]);
  assert.equal(parsePageRangeInput('0-2', 5), null);
  assert.equal(parsePageRangeInput('3-1', 5), null);
  assert.equal(parsePageRangeInput('1-7', 5), null);
  assert.equal(parsePageRangeInput('abc', 5), null);
});

test('buildA4PagesForImportedDocument fits imported PDF pages cleanly onto A4 sheets', () => {
  const section = {
    id: 'sec-a4',
    kind: 'a4-pages',
    name: 'Paper',
    viewport: { x: 0, y: 0, zoom: 1 },
    elements: [],
    a4Pages: [{ id: 'empty-1' }],
    a4Config: getResolvedA4Config(null),
  };
  const imported = [
    { id: 'pdf1', type: 'pdf-page', pdfId: 'p', pdfName: 'f.pdf', pageNumber: 1, totalPages: 2, width: 800, height: 1130, imageKey: 'page:p:1', isLocked: true, x: 0, y: 0, zIndex: 10 },
    { id: 'pdf2', type: 'pdf-page', pdfId: 'p', pdfName: 'f.pdf', pageNumber: 2, totalPages: 2, width: 1000, height: 600, imageKey: 'page:p:2', isLocked: true, x: 0, y: 0, zIndex: 11 },
  ];
  const { nextPages, placedElements } = buildA4PagesForImportedDocument(section, imported);
  assert.equal(nextPages.length, 2);
  assert.equal(nextPages[0].orientation, 'portrait');
  assert.equal(nextPages[1].orientation, 'landscape');
  assert.equal(placedElements.length, 2);
  assert.equal(placedElements[0].isLocked, true);
  assert.equal(placedElements[1].isLocked, true);

  // Preserves exact aspect ratio inside landscape A4 content area
  const origRatio = 1000 / 600;
  const placedRatio = placedElements[1].width / placedElements[1].height;
  assert.ok(Math.abs(origRatio - placedRatio) < 0.02);
});

test('isDarkCanvasSurfaceForElement uses paper brightness on A4 pages regardless of app theme', () => {
  const section = {
    kind: 'a4-pages',
    a4Pages: [{ id: 'p1', backgroundColor: '#ffffff' }, { id: 'p2', backgroundColor: '#111827' }],
    a4Config: getResolvedA4Config(null),
  };
  const rects = computeA4PageRects(section.a4Pages, section.a4Config);
  const elOnWhite = rectEl('w', rects[0].contentX, rects[0].contentY, 100, 40);
  const elOnDark = rectEl('d', rects[1].contentX, rects[1].contentY, 100, 40);

  // Even when app is in Dark Mode, white A4 paper reports light surface (false)
  assert.equal(isDarkCanvasSurfaceForElement(elOnWhite, section, true), false);
  // Dark A4 paper reports dark surface (true)
  assert.equal(isDarkCanvasSurfaceForElement(elOnDark, section, false), true);
  // Fit zoom stays within sane zoom bounds
  const fitZ = computeA4FitZoom(1200, 800, 794, 1123, 'fit-page');
  assert.ok(fitZ >= 0.25 && fitZ <= 1.0);
});

test('computeA4PageRects resolves paper styles and realistic warm paper defaults', () => {
  assert.equal(normalizeA4PageStyle('dotted'), 'dotted');
  assert.equal(normalizeA4PageStyle('unknown-style'), 'blank');

  const config = { ...getResolvedA4Config(null), pageStyle: 'ruled' };
  const rects = computeA4PageRects(
    [
      { id: 'p1' },
      { id: 'p2', pageStyle: 'realistic' },
      { id: 'p3', pageStyle: 'realistic', backgroundColor: '#111827' },
    ],
    config
  );
  assert.equal(rects[0].pageStyle, 'ruled');
  assert.equal(rects[0].backgroundColor, '#ffffff');
  assert.equal(rects[1].pageStyle, 'realistic');
  assert.equal(rects[1].backgroundColor, '#faf6ed');
  assert.equal(rects[2].pageStyle, 'realistic');
  assert.equal(rects[2].backgroundColor, '#111827');
});

test('A4 page orientation and reordering keep ink anchored to the paper', () => {
  const config = getResolvedA4Config(null);
  const pages = [{ id: 'first' }, { id: 'ink-page' }];
  const original = computeA4PageRects(pages, config)[1];
  const ink = {
    id: 'ink', type: 'ink', x: original.x + 90, y: original.y + 120, width: 200, height: 20,
    sourceWidth: 200, sourceHeight: 20, zIndex: 100,
    points: [{ x: 6, y: 6, pressure: 0.3 }, { x: 190, y: 11, pressure: 0.9 }],
    style: { brush: 'fountain', thickness: 4, opacity: 1, color: 'auto' },
  };
  const landscape = [pages[0], { ...pages[1], orientation: 'landscape' }];
  const resized = a4Pages.updateA4OrientationOp(pages, [ink], config, config, landscape, () => null);
  const reordered = reorderA4PageOp(landscape, resized, config, 1, 0, () => null);
  const destination = computeA4PageRects(reordered.pages, config)[0];
  assert.equal(reordered.pages[0].id, 'ink-page');
  assert.equal(reordered.elements[0].x - destination.x, 90);
  assert.equal(reordered.elements[0].y - destination.y, 120);
  assert.equal(reordered.elements[0].points, ink.points);
  assert.equal(reordered.elements[0].width, ink.width);
});
