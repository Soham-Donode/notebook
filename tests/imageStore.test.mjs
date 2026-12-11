import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

const source = await readFile(new URL('../src/store/imageStore.ts', import.meta.url), 'utf8');
const code = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 });

function fixture(blob = new Blob(['data'])) {
  const exports = {};
  const revoked = [];
  let reads = 0;
  let created = 0;
  const URL = {
    createObjectURL: () => `blob:fixture/${++created}`,
    revokeObjectURL: (url) => revoked.push(url),
  };
  new Function('require', 'exports', 'URL', code)((name) => {
    if (name === 'idb-keyval') return { get: async () => {
      reads++;
      return blob;
    } };
    return {};
  }, exports, URL);
  return { ...exports, revoked, countReads: () => reads };
}

test('image URLs are shared across consumers and released with the last one', async () => {
  const store = fixture();
  const first = store.acquirePageImageUrl('img:key');
  const second = store.acquirePageImageUrl('img:key');
  const url = await first.url;
  assert.equal(await second.url, url);
  assert.equal(store.countReads(), 1);
  first.release();
  first.release();
  await Promise.resolve();
  assert.deepEqual(store.revoked, []);
  second.release();
  await Promise.resolve();
  assert.deepEqual(store.revoked, [url]);
});

test('an image read completing after unmount still releases its object URL', async () => {
  const store = fixture();
  const first = store.acquirePageImageUrl('img:key');
  first.release();
  const second = store.acquirePageImageUrl('img:key');
  const activeUrl = await second.url;
  assert.deepEqual(store.revoked, [await first.url]);
  assert.notEqual(activeUrl, store.revoked[0]);
  second.release();
  await Promise.resolve();
  assert.equal(store.revoked.length, 2);
});

test('PDF text sidecars ignore malformed spans while keeping valid selectable text', async () => {
  const valid = { t: 'Hello', l: '10%', top: '10%', h: '12px', ff: 'sans-serif' };
  const store = fixture(new Blob([JSON.stringify({
    width: 600, height: 800, spans: [null, { ...valid, t: { unexpected: true } }, valid],
  })]));
  const layer = await store.getPageText('pdftext:test');
  assert.deepEqual(layer.spans, [valid]);
});
