import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);

function fixture(storageOverrides = {}, { browser = false, initialBackup } = {}) {
  const window = new EventTarget();
  const backing = new Map(initialBackup ? [['notebook-v1', initialBackup]] : []);
  const localStorage = {
    getItem: (key) => backing.get(key) ?? null,
    setItem: (key, value) => backing.set(key, value),
    removeItem: (key) => backing.delete(key),
  };
  const storage = {
    isTauriEnvironment: () => !browser,
    sanitizeFolderName: (name) => name,
    saveNotebookToDisk: async () => true,
    saveNotebooksToDisk: async () => true,
    saveWorkspaceOrganization: async () => true,
    setNotebookTrashed: async () => true,
    allowNotebookWrites() {},
    ...storageOverrides,
  };
  const cached = new Map();
  function load(url) {
    if (url.pathname.endsWith('/storageService.ts')) return storage;
    if (url.pathname.endsWith('/imageStore.ts')) return {};
    if (url.pathname.endsWith('/useUiStore.ts')) {
      return { useUiStore: { getState: () => ({ syncActivePane() {}, getPaneUi: () => ({}) }) } };
    }
    if (cached.has(url.href)) return cached.get(url.href);
    const exports = {};
    cached.set(url.href, exports);
    const code = ts.transpile(readFileSync(url, 'utf8'), { module: ts.ModuleKind.CommonJS });
    new Function('require', 'exports', 'window', 'localStorage', code)((name) => {
      if (!name.startsWith('.')) return require(name);
      const path = name.endsWith('.ts') ? name : `${name}.ts`;
      return load(new URL(path, url));
    }, exports, window, localStorage);
    return exports;
  }
  return { ...load(new URL('../src/store/useNotesStore.ts', import.meta.url)), window, localStorage };
}

test('closing flushes buffered note edits and includes edits made during a disk write', async () => {
  const names = [];
  let finishFirstWrite;
  const firstWrite = new Promise((resolve) => { finishFirstWrite = resolve; });
  const { useNotesStore, flushNotebookStorage, FLUSH_WORKSPACE_EDITS_EVENT, window } = fixture({
    saveNotebooksToDisk: async (items) => {
      names.push(items[0].name);
      return names.length === 1 ? firstWrite : true;
    },
  });
  const notebook = useNotesStore.getState().createNotebook('Initial');
  let buffered = 'Buffered before close';
  window.addEventListener(FLUSH_WORKSPACE_EDITS_EVENT, () => {
    if (!buffered) return;
    useNotesStore.getState().renameNotebook(notebook.id, buffered);
    buffered = '';
  });

  const close = flushNotebookStorage();
  buffered = 'Edited during save';
  finishFirstWrite(true);
  assert.equal(await close, true);
  assert.deepEqual(names, ['Buffered before close', 'Edited during save']);
});

test('Trash persists the latest edit when a notebook changes while being moved', async () => {
  const writes = [];
  let finishFirstWrite;
  const firstWrite = new Promise((resolve) => { finishFirstWrite = resolve; });
  const { useNotesStore, flushNotebookStorage } = fixture({
    setNotebookTrashed: async (snapshot) => {
      writes.push(snapshot.name);
      return writes.length === 1 ? firstWrite : true;
    },
  });
  const notebook = useNotesStore.getState().createNotebook('Initial');
  const deletion = useNotesStore.getState().deleteNotebook(notebook.id);
  useNotesStore.getState().renameNotebook(notebook.id, 'Edited during Trash');
  finishFirstWrite(true);
  await deletion;
  await flushNotebookStorage();
  assert.deepEqual(writes, ['Initial', 'Edited during Trash']);
  assert.equal(useNotesStore.getState().trashedNotebooks[0].name, 'Edited during Trash');
  assert.deepEqual(useNotesStore.getState().notebooks, []);
});

test('a damaged browser backup remains intact and retry can reopen storage', async () => {
  const broken = '{damaged';
  const { useNotesStore, window, localStorage } = fixture({}, { browser: true, initialBackup: broken });
  assert.equal(await useNotesStore.getState().hydrateFromDisk(), false);
  window.dispatchEvent(new Event('pagehide'));
  assert.equal(localStorage.getItem('notebook-v1'), broken);
  localStorage.removeItem('notebook-v1');
  assert.equal(await useNotesStore.getState().hydrateFromDisk(), true);
});

test('A4 undo and redo restore the page list on a section created by an older version', async () => {
  const { useNotesStore, flushNotebookStorage } = fixture();
  const section = { id: 'section', name: 'A4 Notes', kind: 'a4-pages', elements: [], viewport: { x: 0, y: 0, zoom: 1 } };
  const notebook = { id: 'notebook', name: 'Legacy', sections: [section] };
  useNotesStore.getState().setNotebooks([notebook]);
  const read = () => useNotesStore.getState().notebooks[0].sections[0];
  const target = { notebookId: notebook.id, sectionId: section.id };
  const addedId = useNotesStore.getState().insertA4Page(section.id, 0, undefined, target);
  assert.ok(addedId);
  assert.equal(read().a4Pages.length, 2);
  useNotesStore.getState().undo(target);
  assert.equal(read().a4Pages, undefined);
  useNotesStore.getState().redo(target);
  assert.equal(read().a4Pages[1].id, addedId);
  await flushNotebookStorage();
});

test('ink replacements commit one history step, autosave, and ignore stale gestures', async () => {
  const writes = [];
  const { useNotesStore, flushNotebookStorage } = fixture({
    saveNotebooksToDisk: async ([item]) => {
      writes.push(JSON.parse(JSON.stringify(item)));
      return true;
    },
  });
  const notebook = useNotesStore.getState().createNotebook('Handwriting');
  const target = { notebookId: notebook.id, sectionId: notebook.sections[0].id };
  const store = () => useNotesStore.getState();
  const read = () => store().notebooks[0].sections[0].elements;
  const ink = {
    type: 'ink', id: 'stroke', x: 0, y: 0, width: 100, height: 10,
    sourceWidth: 100, sourceHeight: 10, zIndex: 101,
    points: [{ x: 5, y: 5, pressure: 0.4 }, { x: 95, y: 5, pressure: 0.8 }],
    style: { brush: 'pen', thickness: 3, opacity: 1, color: 'auto' },
  };
  assert.equal(store().addElements([ink], target), true);
  const [original] = read();
  const first = { ...original, width: 35 };
  const second = { ...original, id: 'fragment', x: 65, width: 35 };
  assert.equal(store().replaceInkStrokes(new Map([[original, [first, second]]]), target), true);
  assert.deepEqual(read(), [first, second]);
  assert.equal(store().replaceInkStrokes(new Map([[original, []]]), target), false);
  store().undo(target);
  assert.deepEqual(read(), [original]);
  store().redo(target);
  assert.deepEqual(read(), [first, second]);
  await flushNotebookStorage();
  assert.deepEqual(writes.at(-1).sections[0].elements, [first, second]);
});
