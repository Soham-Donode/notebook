import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as fflate from 'fflate';
import ts from 'typescript';

async function loadModule(path, dependencies) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 });
  const exports = {};
  new Function('require', 'exports', code)((name) => {
    if (!(name in dependencies)) throw new Error(`Unexpected module: ${name}`);
    return dependencies[name];
  }, exports);
  return exports;
}

const inkGeometry = await loadModule('../src/utils/inkGeometry.ts', {});
const colorMod = await loadModule('../src/utils/color.ts', {});
const shapeGeometry = await loadModule('../src/utils/shapeGeometry.ts', { './color': colorMod });
const stickyNotes = await loadModule('../src/utils/stickyNotes.ts', {});
const linksMod = await loadModule('../src/utils/links.ts', {});
const types = await loadModule('../src/types.ts', {});
const audioMod = await loadModule('../src/utils/audio.ts', {});
const sectionGroupsMod = await loadModule('../src/utils/sectionGroups.ts', {});
const platformMod = await loadModule('../src/utils/platform.ts', {});
const resourceUrlMod = await loadModule('../src/utils/resourceUrl.ts', { '@tauri-apps/plugin-opener': {} });
const resourceCardMod = await loadModule('../src/utils/resourceCard.ts', { './resourceUrl': resourceUrlMod });
const { isRecord, readCanvasElement, parseClipboardElements } = await loadModule('../src/utils/elementInput.ts', {
  './noteHtml': {},
  './inkGeometry': inkGeometry,
  './shapeGeometry': shapeGeometry,
  './stickyNotes': stickyNotes,
  './audio': audioMod,
  './resourceCard': resourceCardMod,
});
const VALID_A4_STYLES = new Set(['blank', 'ruled', 'dotted', 'grid', 'realistic']);
const { importNotebookArchive } = await loadModule('../src/utils/notebookArchive.ts', {
  fflate,
  './platform': platformMod,
  '@tauri-apps/plugin-fs': {},
  '../services/exportFile': {},
  '@tauri-apps/plugin-dialog': {},
  '../store/imageStore': { cachePageImage: async () => {} },
  '../store/useNotesStore': { useNotesStore: { getState: () => ({ notebooks: [], trashedNotebooks: [] }) } },
  '../services/storageService': {
    findAvailableNotebookTarget: async (name) => ({ name, folder: name }),
    getNotebookFolderName: (nb) => nb.folderName || nb.name,
    isTauriEnvironment: () => false,
    sanitizeFolderName: (name) => name.replace(/[^a-zA-Z0-9_-]/g, '_') || 'Untitled_Notebook',
    sanitizeKey: (key) => key.replace(/[^a-zA-Z0-9_-]/g, '_'),
  },
  '../services/markdownStorage': {
    readMarkdownContent: async () => '',
    writeMarkdownContent: async () => true,
  },
  '../services/documentStorage': {
    loadOriginalDocument: async () => null,
    saveOriginalDocument: async () => true,
  },
  './documentFile': {
    detectDocumentFormat: (name) => {
      const ext = name.split('.').pop()?.toLowerCase();
      return ext === 'pdf' || ext === 'docx' || ext === 'pptx' ? ext : null;
    },
    documentMimeType: () => 'application/octet-stream',
  },
  '../types': types,
  './a4Pages': {
    normalizeA4PageStyle: (val) => (typeof val === 'string' && VALID_A4_STYLES.has(val) ? val : 'blank'),
  },
  './elementInput': { isRecord, readCanvasElement },
  './audio': audioMod,
  './sectionGroups': sectionGroupsMod,
  './links': linksMod,
  './resourceUrl': resourceUrlMod,
  './canvasMath': { clamp: (x, min, max) => Math.min(max, Math.max(min, x)), MIN_ZOOM: 0.25, MAX_ZOOM: 3 },
});

test('notebook archive import rejects a truncated ZIP', async () => {
  await assert.rejects(importNotebookArchive(new Uint8Array([80, 75, 3, 4])), /Incomplete archive/);
});

test('notebook archive import rejects metadata beyond its expanded size budget', async () => {
  const archive = fflate.zipSync({ 'notebook.json': new Uint8Array(16 * 1024 * 1024 + 1) });
  await assert.rejects(importNotebookArchive(archive), /exceeds import limits/);
});

test('notebook archive import validates resources and regenerates element and image IDs', async () => {
  const notebook = {
    id: 'original', name: 'Research',
    sectionGroups: [
      { id: 'outer', name: 'Product' },
      { id: 'inner', name: 'Core features', parentId: 'outer', collapsed: true },
    ],
    sections: [{
      id: 'section', name: 'Notes', favorite: true, viewport: { x: 0, y: 0, zoom: 10 }, groupId: 'inner',
      elements: [
        { type: 'image', id: 'image', x: 0, y: 0, imageKey: 'img:original', groupIds: ['g-outer', 'g-inner'] },
        { type: 'rect', id: 'box', x: 50, y: 0, width: 100, height: 80, radius: 12, strokeWidth: 2, groupIds: ['g-outer', 'g-inner'] },
        { type: 'resource', id: 'video', x: 0, y: 200, kind: 'embed', title: 'Demo', url: 'https://www.youtube.com/embed/M7lc1UVf-VE?start=42', expanded: true },
      ],
    }],
    resources: [
      { id: 'link', kind: 'link', url: 'https://example.com/' },
      { id: 'invalid', kind: 'link', url: 'file:///tmp/local.txt' },
    ],
  };
  const archive = fflate.zipSync({
    'Research/notebook.json': fflate.strToU8(JSON.stringify(notebook)),
    'Research/images/img_original.jpg': new Uint8Array([1, 2, 3]),
  });
  const imported = await importNotebookArchive(archive);
  assert.equal(imported.imageCount, 1);
  assert.notEqual(imported.notebook.id, 'original');
  assert.notEqual(imported.notebook.sections[0].elements[0].imageKey, 'img:original');
  assert.equal(imported.notebook.sections[0].elements[0].groupIds.length, 2);
  assert.notEqual(imported.notebook.sections[0].elements[0].groupIds[0], 'g-outer');
  assert.deepEqual(
    imported.notebook.sections[0].elements[0].groupIds,
    imported.notebook.sections[0].elements[1].groupIds
  );
  assert.equal(imported.notebook.sections[0].viewport.zoom, 3);
  assert.equal(imported.notebook.sections[0].favorite, true);
  assert.equal(imported.notebook.resources.length, 1);
  const resourceCard = imported.notebook.sections[0].elements[2];
  assert.equal(resourceCard.type, 'resource');
  assert.notEqual(resourceCard.id, 'video');
  assert.equal(resourceCard.expanded, true);
  assert.equal(resourceCard.url, 'https://www.youtube.com/embed/M7lc1UVf-VE?start=42');
  assert.equal(readCanvasElement({ ...resourceCard, url: 'file:///tmp/local.txt' }), null);

  const groups = imported.notebook.sectionGroups;
  assert.equal(groups.length, 2);
  assert.notEqual(groups[0].id, 'outer');
  assert.notEqual(groups[1].id, 'inner');
  assert.equal(groups[1].parentId, groups[0].id);
  assert.equal(groups[1].collapsed, true);
  assert.equal(imported.notebook.sections[0].groupId, groups[1].id);
});

test('notebook archive import preserves and remaps connector bindings across regenerated IDs', async () => {
  const notebook = {
    id: 'orig-nb',
    name: 'Diagrams',
    sections: [
      {
        id: 'sec1',
        name: 'Flow',
        viewport: { x: 0, y: 0, zoom: 1 },
        elements: [
          { type: 'rect', id: 'node-a', x: 0, y: 0, width: 100, height: 80, radius: 8, strokeWidth: 2 },
          { type: 'rect', id: 'node-b', x: 300, y: 0, width: 100, height: 80, radius: 8, strokeWidth: 2 },
          {
            type: 'arrow',
            id: 'conn-1',
            x: 100,
            y: 40,
            startX: 100,
            startY: 40,
            endX: 300,
            endY: 40,
            routing: 'orthogonal',
            lineStyle: 'dashed',
            label: 'Links to',
            arrowHeadPosition: 'end',
            startBinding: { elementId: 'node-a', anchorX: 1, anchorY: 0.5 },
            endBinding: { elementId: 'node-b', anchorX: 0, anchorY: 0.5 },
          },
        ],
      },
    ],
  };

  const archive = fflate.zipSync({
    'Diagrams/notebook.json': fflate.strToU8(JSON.stringify(notebook)),
  });
  const imported = await importNotebookArchive(archive);
  const importedEls = imported.notebook.sections[0].elements;
  const newA = importedEls[0];
  const newB = importedEls[1];
  const newArrow = importedEls[2];

  assert.notEqual(newA.id, 'node-a');
  assert.notEqual(newB.id, 'node-b');
  assert.equal(newArrow.routing, 'orthogonal');
  assert.equal(newArrow.lineStyle, 'dashed');
  assert.equal(newArrow.label, 'Links to');
  assert.equal(newArrow.startBinding?.elementId, newA.id);
  assert.equal(newArrow.endBinding?.elementId, newB.id);
});

test('notebook archive import preserves A4 page sections, page configs, and regenerates page IDs', async () => {
  const notebook = {
    id: 'nb-a4',
    name: 'Reports',
    sections: [
      {
        id: 'sec-a4',
        kind: 'a4-pages',
        name: 'Quarterly Review',
        viewport: { x: 0, y: 0, zoom: 1.1 },
        scrollTop: 240,
        activePageId: 'page-2',
        a4Pages: [
          { id: 'page-1', backgroundColor: '#ffffff' },
          { id: 'page-2', orientation: 'landscape', backgroundColor: '#fbf7ec', pageStyle: 'dotted' },
        ],
        a4Config: {
          orientation: 'portrait',
          pageStyle: 'realistic',
          marginMm: { top: 15, right: 15, bottom: 15, left: 15 },
          showPageNumbers: false,
          showMargins: true,
          fitMode: 'fit-width',
        },
        elements: [],
      },
    ],
  };

  const archive = fflate.zipSync({
    'Reports/notebook.json': fflate.strToU8(JSON.stringify(notebook)),
  });
  const imported = await importNotebookArchive(archive);
  const sec = imported.notebook.sections[0];
  assert.equal(sec.kind, 'a4-pages');
  assert.equal(sec.a4Pages.length, 2);
  assert.notEqual(sec.a4Pages[0].id, 'page-1');
  assert.notEqual(sec.a4Pages[1].id, 'page-2');
  assert.equal(sec.a4Pages[1].orientation, 'landscape');
  assert.equal(sec.a4Pages[1].backgroundColor, '#fbf7ec');
  assert.equal(sec.a4Pages[1].pageStyle, 'dotted');
  assert.equal(sec.activePageId, sec.a4Pages[1].id);
  assert.equal(sec.a4Config.pageStyle, 'realistic');
  assert.equal(sec.a4Config.showPageNumbers, false);
  assert.equal(sec.a4Config.marginMm.top, 15);
});

test('archives and clipboard reject duplicate element IDs that would make bindings ambiguous', async () => {
  const shape = { id: 'duplicate', type: 'rect', x: 0, y: 0, width: 32, height: 32 };
  assert.equal(parseClipboardElements(JSON.stringify([shape, shape])), null);
  const data = { name: 'Duplicate IDs', sections: [{ elements: [shape, shape] }] };
  const archive = fflate.zipSync({ 'notebook.json': fflate.strToU8(JSON.stringify(data)) });
  await assert.rejects(importNotebookArchive(archive), /duplicate canvas item IDs/);
});


test('notebook archive and clipboard keep editable ink and regenerate imported IDs', async () => {
  const ink = inkGeometry.createInkStroke([
    { x: 25, y: 40, pressure: 0.25, tiltX: -20 },
    { x: 150, y: 47, pressure: 0.95, tiltY: 45 },
  ], { brush: 'fountain', color: '#1285ad', thickness: 6, opacity: 0.8 }, 23);
  const notebook = { id: 'ink-book', name: 'Ink', sections: [
    { id: 'ink-section', name: 'Handwriting', elements: [ink], viewport: { x: 0, y: 0, zoom: 1 } },
  ] };
  const archive = fflate.zipSync({ 'notebook.json': fflate.strToU8(JSON.stringify(notebook)) });
  const first = await importNotebookArchive(archive);
  const second = await importNotebookArchive(archive);
  const restored = first.notebook.sections[0].elements[0];
  assert.equal(first.imageCount, 0);
  assert.notEqual(restored.id, ink.id);
  assert.notEqual(restored.id, second.notebook.sections[0].elements[0].id);
  assert.deepEqual({ ...restored, id: ink.id }, ink);
  assert.deepEqual(parseClipboardElements(JSON.stringify([ink])), [ink]);
});

test('invalid ink is rejected at the import boundary', () => {
  const ink = inkGeometry.createInkStroke([{ x: 14, y: 19, pressure: 0.5 }],
    { brush: 'pen', color: 'auto', opacity: 1, thickness: 3 }, 1);
  assert.equal(readCanvasElement({ ...ink, sourceWidth: 0 }), null);
  assert.equal(readCanvasElement({ ...ink, points: [{ x: -1, y: 2, pressure: 0.5 }] }), null);
  assert.equal(readCanvasElement({ ...ink, style: { ...ink.style, color: 'url(https://example.com)' } }), null);
});

test('internal embed targets remap across sections, external and clipboard targets stay linked', async () => {
  const shape = { id: 'shape', type: 'rect', x: 0, y: 10, width: 100, height: 80 };
  const card = {
    type: 'embed',
    id: 'card',
    x: 0,
    y: 0,
    width: 200,
    height: 100,
    source: { notebookId: 'original', sectionId: 'source', elementIds: ['shape'] },
  };
  const external = {
    ...card,
    id: 'external',
    source: { notebookId: 'other', sectionId: 'elsewhere', elementIds: ['audio'], seconds: 32 },
  };
  const paste = parseClipboardElements(JSON.stringify([shape, card, external]));
  assert.deepEqual(paste[1].source, card.source);
  assert.deepEqual(paste[2].source, external.source);
  assert.equal(
    parseClipboardElements(
      JSON.stringify([{ ...card, source: { ...card.source, region: { x: 0, y: 0, width: 2, height: 1 } } }])
    ),
    null
  );
  const notebook = {
    id: 'original',
    name: 'Work',
    sections: [
      { id: 'source', name: 'Source', elements: [shape] },
      { id: 'dest', name: 'Report', elements: [card, external] },
    ],
  };
  const archive = fflate.zipSync({ 'notebook.json': fflate.strToU8(JSON.stringify(notebook)) });
  const { notebook: copy } = await importNotebookArchive(archive);
  const [source, dest] = copy.sections;
  assert.notEqual(copy.id, notebook.id);
  assert.notEqual(source.elements[0].id, shape.id);
  assert.deepEqual(dest.elements[0].source, {
    notebookId: copy.id,
    sectionId: source.id,
    elementIds: [source.elements[0].id],
  });
  assert.deepEqual(dest.elements[1].source, external.source);
});
