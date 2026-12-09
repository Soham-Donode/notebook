import { strict as assert } from 'node:assert';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import * as zustand from 'zustand';
import * as middleware from 'zustand/middleware';
import ts from 'typescript';

test('AI settings remove old saved keys and keep new keys in memory', async () => {
  const source = await readFile(new URL('../src/store/aiStore.ts', import.meta.url), 'utf8');
  const code = ts.transpile(source, { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 });
  const storageKey = 'notebook-ai-v1';
  const values = new Map([[storageKey, JSON.stringify({
    version: 1,
    state: {
      settings: { apiKey: 'old-test-key', model: 'existing-model', tone: 'formal' },
      threads: [],
      activeThreadId: null,
    },
  })]]);
  const exports = {};
  const dependencies = {
    zustand,
    'zustand/middleware': {
      ...middleware,
      persist: (setup, options) => middleware.persist(setup, {
        ...options,
        storage: middleware.createJSONStorage(() => ({
          getItem: (key) => values.get(key) ?? null,
          setItem: (key, value) => values.set(key, value),
          removeItem: (key) => values.delete(key),
        })),
      }),
    },
    './imageStore': {},
    '../utils/aiClient': {},
    './useSettingsStore': { useSettingsStore: { subscribe() {} } },
    './useUiStore': {},
  };
  new Function('require', 'exports', code)((name) => {
    if (!(name in dependencies)) throw new Error(`Unexpected module: ${name}`);
    return dependencies[name];
  }, exports);

  const { useAiStore } = exports;
  assert.equal(useAiStore.getState().settings.apiKey, '');
  assert.equal(useAiStore.getState().settings.model, 'existing-model');
  assert.equal(JSON.parse(values.get(storageKey)).state.settings.apiKey, undefined);
  useAiStore.getState().saveSettings({ apiKey: 'session-only-test-key' });
  assert.equal(useAiStore.getState().settings.apiKey, 'session-only-test-key');
  assert.equal(JSON.parse(values.get(storageKey)).state.settings.apiKey, undefined);
});
