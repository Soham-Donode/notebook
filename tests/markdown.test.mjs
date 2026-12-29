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

const { buildMarkdownFileName, sanitizeMarkdownStem } = await loadModule('../src/utils/markdownFile.ts');

test('sanitizeMarkdownStem strips reserved chars, .md suffix, and Windows device names', () => {
  assert.equal(sanitizeMarkdownStem('Meeting / Notes: 2026.md'), 'Meeting _ Notes_ 2026');
  assert.equal(sanitizeMarkdownStem('CON'), '_CON');
  assert.equal(sanitizeMarkdownStem('   '), 'Untitled_Note');
  assert.equal(sanitizeMarkdownStem('Draft... '), 'Draft');
});

test('buildMarkdownFileName avoids case-insensitive collisions with numbered suffixes', () => {
  const existing = new Set(['notes.md', 'Notes (2).md']);
  assert.equal(buildMarkdownFileName('Notes', existing), 'Notes (3).md');
  assert.equal(buildMarkdownFileName('Project Spec', existing), 'Project Spec.md');
});
