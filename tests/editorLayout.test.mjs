import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import ts from 'typescript';

async function load(path, deps = {}) {
  const source = await readFile(new URL(path, import.meta.url), 'utf8');
  const code = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 });
  const exports = {};
  new Function('require', 'exports', code)((name) => {
    assert.ok(name in deps, `Unexpected dependency ${name}`);
    return deps[name];
  }, exports);
  return exports;
}

const math = await load('../src/utils/canvasMath.ts');
const { getAllLeaves, reconcileEditorLayout, resolveActiveSelection } = await load('../src/utils/editorLayout.ts', {
  './canvasMath.ts': math,
});
const section = { id: 'section', viewport: { x: 20, y: 40, zoom: 1 } };
const notebook = { id: 'notebook', sections: [section] };
const tab = { id: 'tab', notebookId: notebook.id, sectionId: section.id };

test('a damaged workspace layout restores surviving tabs with safe viewports and unique IDs', () => {
  const layout = {
    activePaneId: 'same-pane',
    root: {
      id: 'split', type: 'split', direction: 'horizontal', sizes: [0, 75, 25],
      children: [
        { type: 'leaf', id: 'broken' },
        { type: 'leaf', id: 'same-pane', tabs: [null, tab] },
        { type: 'leaf', id: 'same-pane', tabs: [{ ...tab, viewport: { x: NaN, y: 12, zoom: 900 } }] },
      ],
    },
  };
  const restored = reconcileEditorLayout(layout, [notebook], null, null);
  const leaves = getAllLeaves(restored.root);
  assert.equal(leaves.length, 2);
  assert.notEqual(leaves[0].id, leaves[1].id);
  assert.notEqual(leaves[0].tabs[0].id, leaves[1].tabs[0].id);
  assert.deepEqual(leaves[0].tabs[0].viewport, section.viewport);
  assert.deepEqual(leaves[1].tabs[0].viewport, { x: 20, y: 12, zoom: math.MAX_ZOOM });
});

test('restoring a maximized pane routes commands to the visible pane', () => {
  const layout = {
    activePaneId: 'left',
    maximizedPaneId: 'right',
    root: {
      id: 'split', type: 'split', direction: 'horizontal', sizes: [50, 50],
      children: [
        { id: 'left', type: 'leaf', activeTabId: tab.id, tabs: [tab] },
        { id: 'right', type: 'leaf', tabs: [{ ...tab, id: 'second-tab' }] },
      ],
    },
  };
  const restored = reconcileEditorLayout(layout, [notebook], null, null);
  assert.equal(resolveActiveSelection(restored).activeTab.id, 'second-tab');
});
