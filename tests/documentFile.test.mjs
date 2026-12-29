import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

async function loadModule(path) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 });
  const exports = {};
  new Function('require', 'exports', code)(() => {
    throw new Error('Unexpected import');
  }, exports);
  return exports;
}

const {
  detectDocumentFormat,
  buildDocumentFileName,
  formatFileSize,
  stripDocumentExtension,
} = await loadModule('../src/utils/documentFile.ts');

test('detectDocumentFormat recognizes pdf, docx, and pptx only', () => {
  assert.equal(detectDocumentFormat('Lecture 1.PDF'), 'pdf');
  assert.equal(detectDocumentFormat('Report.docx'), 'docx');
  assert.equal(detectDocumentFormat('Deck.pptx'), 'pptx');
  assert.equal(detectDocumentFormat('Legacy.doc'), null);
  assert.equal(detectDocumentFormat('Notes.md'), null);
});

test('buildDocumentFileName preserves extension and resolves collisions', () => {
  const existing = new Set(['slides.pptx', 'Slides (2).pptx']);
  assert.equal(buildDocumentFileName('Slides.pptx', existing), 'Slides (3).pptx');
  assert.equal(buildDocumentFileName('A/B:C?.pdf', existing), 'A_B_C_.pdf');
  assert.equal(stripDocumentExtension('Chapter 1.pdf'), 'Chapter 1');
});

test('formatFileSize formats bytes, KB, and MB cleanly', () => {
  assert.equal(formatFileSize(512), '512 B');
  assert.equal(formatFileSize(2048), '2 KB');
  assert.equal(formatFileSize(2.5 * 1024 * 1024), '2.5 MB');
  assert.equal(formatFileSize(0), '');
});
