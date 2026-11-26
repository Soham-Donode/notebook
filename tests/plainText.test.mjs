import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import ts from 'typescript';

const source = await readFile(new URL('../src/utils/plainText.ts', import.meta.url), 'utf8');
const javascript = ts.transpile(source, { module: ts.ModuleKind.ESNext });
const { plainTextToHtml } = await import(`data:text/javascript,${encodeURIComponent(javascript)}`);

test('clipboard text remains text, including markup and entities', () => {
  assert.equal(plainTextToHtml('<b>A & B</b>'), '<p>&lt;b&gt;A &amp; B&lt;/b&gt;</p>');
});

test('clipboard line breaks produce paragraphs', () => {
  assert.equal(plainTextToHtml('first\n\nlast'), '<p>first</p><p><br></p><p>last</p>');
});
