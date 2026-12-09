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

const { isRecord, readCanvasElement } = await loadModule('../src/utils/elementInput.ts', {
  './noteHtml': {},
});
const { parseExternalUrl } = await loadModule('../src/utils/resourceUrl.ts', { '@tauri-apps/plugin-opener': {} });
const { importNotebookArchive } = await loadModule('../src/utils/notebookArchive.ts', {
  fflate,
  '@tauri-apps/plugin-fs': {},
  '@tauri-apps/plugin-dialog': {},
  '../store/imageStore': { cachePageImage: async () => {} },
  '../store/useNotesStore': { useNotesStore: { getState: () => ({ notebooks: [] }) } },
  '../services/storageService': {
    findAvailableNotebookTarget: async (name) => ({ name, folder: name }),
    isTauriEnvironment: () => false,
    sanitizeKey: (key) => key.replace(/[^a-zA-Z0-9_-]/g, '_'),
  },
  '../types': { SCHEMA_VERSION: 3 },
  './elementInput': { isRecord, readCanvasElement },
  './resourceUrl': { parseExternalUrl },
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
    sections: [{
      id: 'section', name: 'Notes', favorite: true, viewport: { x: 0, y: 0, zoom: 10 },
      elements: [
        { type: 'image', id: 'image', x: 0, y: 0, imageKey: 'img:original', groupIds: ['g-outer', 'g-inner'] },
        { type: 'rect', id: 'box', x: 50, y: 0, width: 100, height: 80, radius: 12, strokeWidth: 2, groupIds: ['g-outer', 'g-inner'] },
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
});
