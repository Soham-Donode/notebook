import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFile as readSource } from 'node:fs/promises';
import ts from 'typescript';

const source = await readSource(new URL('../src/services/storageService.ts', import.meta.url), 'utf8');
const javascript = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 });
const platformSource = await readSource(new URL('../src/utils/platform.ts', import.meta.url), 'utf8');
const platformExports = {};
new Function('exports', ts.transpile(platformSource, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 }))(platformExports);

function storageFixture() {
  const files = new Map();
  const directories = new Set(['Notebook']);
  let activeWrites = 0;
  let maxActiveWrites = 0;
  let writeCount = 0;
  let failRenameTo = null;
  const fs = {
    BaseDirectory: { Document: 1 },
    exists: async (path) => files.has(path) || directories.has(path),
    mkdir: async (path) => { directories.add(path); },
    readFile: async (path) => {
      if (!files.has(path)) throw new Error('missing file');
      return files.get(path);
    },
    writeFile: async (path, bytes) => {
      writeCount++;
      activeWrites++;
      maxActiveWrites = Math.max(maxActiveWrites, activeWrites);
      await new Promise((resolve) => setTimeout(resolve, 1));
      files.set(path, bytes);
      activeWrites--;
    },
    rename: async (source, destination) => {
      if (failRenameTo === true || failRenameTo === destination) {
        failRenameTo = null;
        throw new Error('simulated rename failure');
      }
      if (directories.has(source)) {
        for (const directory of [...directories]) {
          if (directory === source || directory.startsWith(`${source}/`)) {
            directories.delete(directory);
            directories.add(destination + directory.slice(source.length));
          }
        }
        for (const [file, bytes] of [...files]) {
          if (file.startsWith(`${source}/`)) {
            files.delete(file);
            files.set(destination + file.slice(source.length), bytes);
          }
        }
        return;
      }
      if (!files.has(source)) throw new Error('missing source file');
      files.set(destination, files.get(source));
      files.delete(source);
    },
    remove: async (path) => {
      for (const key of files.keys()) if (key === path || key.startsWith(`${path}/`)) files.delete(key);
      for (const key of directories) if (key === path || key.startsWith(`${path}/`)) directories.delete(key);
    },
    readDir: async () => [...directories]
      .filter((name) => /^Notebook\/[^/]+$/.test(name))
      .map((name) => ({ name: name.slice('Notebook/'.length), isDirectory: true })),
  };
  const module = { exports: {} };
  const window = { __TAURI_INTERNALS__: {}, dispatchEvent() {} };
  const load = new Function('require', 'module', 'exports', 'window', 'CustomEvent', javascript);
  load((name) => {
    if (name === '@tauri-apps/plugin-fs') return fs;
    if (name === '../utils/platform') return platformExports;
    throw new Error(`Unexpected module: ${name}`);
  }, module, module.exports, window, class CustomEvent {});
  return {
    storage: module.exports, files, directories,
    getMaxWrites: () => maxActiveWrites,
    getWriteCount: () => writeCount,
    failReplacement: (destination = true) => { failRenameTo = destination; },
  };
}

const notebook = (id, name, folderName = 'folder') => ({
  id, name, folderName, createdAt: 1, updatedAt: 1, sections: [],
});

test('notebook folder names fit within file-system limits and preserve existing paths', () => {
  const { storage } = storageFixture();
  assert.equal(storage.sanitizeFolderName('..'), 'Untitled_Notebook');
  assert.equal(storage.sanitizeFolderName('CON.txt'), '_CON.txt');
  assert.ok(Buffer.byteLength(storage.sanitizeFolderName('📚'.repeat(100))) + 37 < 255);
  assert.equal(storage.getNotebookFolderName({ folderName: 'existing'.repeat(10), name: 'New name' }), 'existing'.repeat(10));
});

test('autosave skips a previously written snapshot and persists a changed notebook', async () => {
  const { storage, getWriteCount } = storageFixture();
  storage.setMetadataWritesEnabled(true);
  const initial = notebook('one', 'Original');
  assert.equal(await storage.saveNotebookToDisk(initial), true);
  assert.equal(await storage.saveNotebookToDisk(initial), true);
  assert.equal(getWriteCount(), 1);
  assert.equal(await storage.saveNotebookToDisk({ ...initial, name: 'Changed' }), true);
  assert.equal(getWriteCount(), 2);
});

test('late attachment writes cannot recreate a deleted notebook folder', async () => {
  const { storage, directories } = storageFixture();
  storage.setMetadataWritesEnabled(true);
  const current = notebook('one', 'Original');
  assert.equal(await storage.saveNotebookToDisk(current), true);
  const deletion = storage.deleteNotebookFromDisk(current);
  const attachment = storage.saveImageToDisk('img:late', new Blob(['image']), 'folder', current.id);
  assert.equal(await deletion, true);
  assert.equal(await attachment, false);
  assert.equal(directories.has('Notebook/folder/images'), false);
});

test('a failed atomic replacement preserves the previous notebook and allows a retry', async () => {
  const { storage, files, failReplacement } = storageFixture();
  storage.setMetadataWritesEnabled(true);
  await storage.saveNotebookToDisk(notebook('one', 'original'));
  failReplacement();
  assert.equal(await storage.saveNotebookToDisk(notebook('one', 'replacement')), false);
  assert.deepEqual([...files.keys()], ['Notebook/folder/notebook.json']);
  assert.equal((await storage.loadAllNotebooksFromDisk())[0].name, 'original');
  assert.equal(await storage.saveNotebookToDisk(notebook('one', 'replacement')), true);
  assert.equal((await storage.loadAllNotebooksFromDisk())[0].name, 'replacement');
});

test('metadata saves are serialized and newest snapshot is retained', async () => {
  const { storage, files, getMaxWrites } = storageFixture();
  storage.setMetadataWritesEnabled(true);
  const results = await Promise.all([
    storage.saveNotebookToDisk(notebook('one', 'old')),
    storage.saveNotebookToDisk(notebook('one', 'new')),
  ]);
  assert.deepEqual(results, [true, true]);
  assert.equal(getMaxWrites(), 1);
  assert.equal(JSON.parse(new TextDecoder().decode(files.get('Notebook/folder/notebook.json'))).name, 'new');
});

test('a different notebook cannot overwrite existing metadata', async () => {
  const { storage, files } = storageFixture();
  storage.setMetadataWritesEnabled(true);
  assert.equal(await storage.saveNotebookToDisk(notebook('one', 'original')), true);
  assert.equal(await storage.saveNotebookToDisk(notebook('two', 'other')), false);
  assert.equal(JSON.parse(new TextDecoder().decode(files.get('Notebook/folder/notebook.json'))).id, 'one');
});

test('invalid metadata fails the entire scan', async () => {
  const { storage, files, directories } = storageFixture();
  directories.add('Notebook/broken');
  files.set('Notebook/broken/notebook.json', new TextEncoder().encode('{bad'));
  await assert.rejects(storage.loadAllNotebooksFromDisk(), /Failed to read notebook/);
});

test('deletion waits for pending saves and rejects stale later snapshots', async () => {
  const { storage, files, directories } = storageFixture();
  storage.setMetadataWritesEnabled(true);
  const item = notebook('one', 'original');
  const firstSave = storage.saveNotebookToDisk(item);
  const deletion = storage.deleteNotebookFromDisk(item);
  const staleSave = storage.saveNotebookToDisk(item);
  await Promise.all([firstSave, deletion, staleSave]);
  assert.equal(files.has('Notebook/folder/notebook.json'), false);
  assert.equal(directories.has('Notebook/folder'), false);
});

test('deletion refuses a folder belonging to a different notebook', async () => {
  const { storage, files } = storageFixture();
  storage.setMetadataWritesEnabled(true);
  await storage.saveNotebookToDisk(notebook('one', 'original'));
  assert.equal(await storage.deleteNotebookFromDisk(notebook('two', 'other')), false);
  assert.equal(JSON.parse(new TextDecoder().decode(files.get('Notebook/folder/notebook.json'))).id, 'one');
});

test('Trash keeps assets and survives a disk scan; restore re-enables saves', async () => {
  const { storage, files } = storageFixture();
  storage.setMetadataWritesEnabled(true);
  const item = notebook('one', 'original');
  await storage.saveNotebookToDisk(item);
  files.set('Notebook/folder/images/img_one.jpg', Uint8Array.of(42));

  const move = storage.setNotebookTrashed({ ...item, trashedAt: 123 });
  const staleSave = storage.saveNotebookToDisk(item);
  assert.deepEqual(await Promise.all([move, staleSave]), [true, true]);
  assert.equal((await storage.loadAllNotebooksFromDisk())[0].trashedAt, 123);
  assert.deepEqual(files.get('Notebook/folder/images/img_one.jpg'), Uint8Array.of(42));

  assert.equal(await storage.setNotebookTrashed(item), true);
  assert.equal(await storage.saveNotebookToDisk({ ...item, name: 'renamed' }), true);
  const [restored] = await storage.loadAllNotebooksFromDisk();
  assert.equal(restored.trashedAt, undefined);
  assert.equal(restored.name, 'renamed');
});

test('workspace organization metadata is atomically saved and loaded', async () => {
  const { storage, files } = storageFixture();
  storage.setMetadataWritesEnabled(true);
  const organization = {
    folders: [{ id: 'folder-1', name: 'Research', parentId: null, order: 0 }],
    tags: [{ id: 'tag-1', name: 'Important', color: '#ff0000' }],
    expandedGroups: { favorites: true, notebooks: true, tags: true },
  };
  assert.equal(await storage.saveWorkspaceOrganization(organization), true);
  assert.deepEqual(await storage.loadWorkspaceOrganization(), organization);
  assert.ok(files.has('Notebook/workspace.json'));
});

test('failed attachment cleanup stays inside the named notebook', async () => {
  const { storage, files, directories } = storageFixture();
  directories.add('Notebook/other');
  files.set('Notebook/other/images/img_shared.jpg', Uint8Array.of(1));
  await storage.deleteImageFromDisk('img:shared', 'missing');
  assert.deepEqual(files.get('Notebook/other/images/img_shared.jpg'), Uint8Array.of(1));
});

test('desktop archive files are published together and failed imports leave no folder', async () => {
  const { storage, files, directories, failReplacement } = storageFixture();
  storage.setMetadataWritesEnabled(true);
  const original = notebook('one', 'Original');
  const assets = new Map([['img:one', new Blob(['image'])], ['pdftext:one', new Blob(['{}'])]]);
  failReplacement();
  await assert.rejects(storage.saveImportedNotebook(original, assets), /Could not write/);
  assert.deepEqual([...directories], ['Notebook']);
  assert.deepEqual([...files], []);
  failReplacement('Notebook/folder');
  await assert.rejects(storage.saveImportedNotebook(original, assets), /simulated rename failure/);
  assert.deepEqual([...directories], ['Notebook']);
  assert.deepEqual([...files], []);
  await storage.saveImportedNotebook(original, assets);
  assert.deepEqual([...files.keys()].sort(), [
    'Notebook/folder/images/img_one.jpg',
    'Notebook/folder/images/pdftext_one.json',
    'Notebook/folder/notebook.json',
  ]);
  assert.equal((await storage.loadAllNotebooksFromDisk())[0].id, 'one');
  await assert.rejects(storage.saveImportedNotebook(notebook('two', 'Collision'), assets), /already exists/);
  assert.equal((await storage.loadAllNotebooksFromDisk())[0].id, 'one');
});

test('startup ignores metadata in an interrupted archive staging folder', async () => {
  const { storage, files, directories } = storageFixture();
  const stage = 'Notebook/.notebook-import-ea7fba01-4d4f-46ef-96dc-62bbfb458fe2';
  directories.add(stage);
  files.set(`${stage}/notebook.json`, new TextEncoder().encode(JSON.stringify(notebook('staged', 'Incomplete'))));
  assert.deepEqual(await storage.loadAllNotebooksFromDisk(), []);
});

test('externally removed folders are not recreated by late saves and reappear when added back', async () => {
  const { storage, files, directories } = storageFixture();
  storage.setMetadataWritesEnabled(true);

  const item = notebook('one', 'Physics', 'Physics');
  assert.equal(await storage.saveNotebookToDisk(item), true);
  assert.ok(directories.has('Notebook/Physics'));

  // Simulate moving the folder out of ~/Documents/Notebook in Finder.
  const savedJson = files.get('Notebook/Physics/notebook.json');
  directories.delete('Notebook/Physics');
  files.delete('Notebook/Physics/notebook.json');

  // Late metadata or asset saves must not recreate the removed folder.
  assert.equal(await storage.saveNotebookToDisk({ ...item, name: 'Physics edited' }), true);
  assert.equal(await storage.saveImageToDisk('img:late', new Blob(['x']), 'Physics', item.id), false);
  assert.equal(directories.has('Notebook/Physics'), false);

  // Live disk sync reports the removed notebook ID.
  const removedSync = await storage.syncNotebookFoldersFromDisk([item]);
  assert.deepEqual(removedSync, { removedIds: ['one'], added: [] });

  // Simulate dragging an unrelated/partial folder plus restoring Physics back into Documents/Notebook.
  directories.add('Notebook/BrokenTemp');
  files.set('Notebook/BrokenTemp/notebook.json', new TextEncoder().encode('{bad'));
  directories.add('Notebook/Physics');
  files.set('Notebook/Physics/notebook.json', savedJson);

  const addedSync = await storage.syncNotebookFoldersFromDisk([]);
  assert.equal(addedSync.removedIds.length, 0);
  assert.equal(addedSync.added.length, 1);
  assert.equal(addedSync.added[0].id, 'one');
  assert.equal(addedSync.added[0].folderName, 'Physics');
});
