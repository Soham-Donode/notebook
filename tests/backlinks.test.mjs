import { strict as assert } from 'node:assert';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import ts from 'typescript';

const require = createRequire(import.meta.url);

function loadModule(relPath, mocks = {}, cache = new Map()) {
  const url = new URL(relPath, import.meta.url);
  for (const [suffix, mockExports] of Object.entries(mocks)) {
    if (url.pathname.endsWith(suffix)) return mockExports;
  }
  if (cache.has(url.href)) return cache.get(url.href);
  const exports = {};
  cache.set(url.href, exports);
  const code = ts.transpile(readFileSync(url, 'utf8'), { module: ts.ModuleKind.CommonJS });
  const window = globalThis.window ?? new EventTarget();
  const localStorage = globalThis.localStorage ?? {
    getItem: () => null,
    setItem: () => {},
    removeItem: () => {},
  };
  new Function('require', 'exports', 'window', 'localStorage', code)(
    (name) => {
      if (!name.startsWith('.')) return require(name);
      const nextRel = name.endsWith('.ts') ? name : `${name}.ts`;
      return loadModule(new URL(nextRel, url).href, mocks, cache);
    },
    exports,
    window,
    localStorage
  );
  return exports;
}

const linksMod = loadModule('../src/utils/links.ts');
const backlinkMod = loadModule('../src/utils/backlinkIndex.ts');

function makeNote(id, content) {
  return {
    id,
    type: 'text',
    x: 100,
    y: 120,
    width: 300,
    height: null,
    content,
    fontFamily: 'Inter, sans-serif',
    fontSize: 16,
    zIndex: 10,
  };
}

function makeNotebook(id, name, sections) {
  return {
    id,
    name,
    createdAt: 1,
    updatedAt: 1,
    sections: sections.map((s) => ({
      viewport: { x: 0, y: 0, zoom: 1 },
      elements: [],
      ...s,
    })),
  };
}

test('extractInternalLinksFromHtml parses section, deep element links, custom labels, and snippets', () => {
  const linkA = linksMod.buildInternalLinkHtml({
    targetNotebookId: 'nb-2',
    targetSectionId: 'sec-2',
    displayText: 'Quantum Mechanics',
    labelMode: 'auto',
  });
  const linkB = linksMod.buildInternalLinkHtml({
    targetNotebookId: 'nb-2',
    targetSectionId: 'sec-2',
    targetElementId: 'el-99',
    displayText: 'Schrodinger Equation',
    labelMode: 'custom',
  });
  const html = `<p>See ${linkA} and especially ${linkB} for proof.</p>`;

  const extracted = linksMod.extractInternalLinksFromHtml(html);
  assert.equal(extracted.length, 2);
  assert.equal(extracted[0].targetSectionId, 'sec-2');
  assert.equal(extracted[0].targetElementId, undefined);
  assert.equal(extracted[0].labelMode, 'auto');
  assert.equal(extracted[0].displayText, 'Quantum Mechanics');
  assert.match(extracted[0].snippetBefore, /See/);

  assert.equal(extracted[1].targetElementId, 'el-99');
  assert.equal(extracted[1].labelMode, 'custom');
  assert.equal(extracted[1].displayText, 'Schrodinger Equation');

  const parsed = linksMod.parseInternalLinkHref('notebook://section/sec-2/el-99');
  assert.deepEqual(parsed, { sectionId: 'sec-2', elementId: 'el-99' });
});

test('BacklinkIndex updates incrementally and handles cross-notebook, circular, and duplicate-name links', () => {
  const { BacklinkIndex, resolveLinkTarget } = backlinkMod;
  const index = new BacklinkIndex();

  const linkToB = linksMod.buildInternalLinkHtml({
    targetNotebookId: 'nb-2',
    targetSectionId: 'sec-b',
    displayText: 'Overview',
    labelMode: 'auto',
  });
  const linkBackToA = linksMod.buildInternalLinkHtml({
    targetNotebookId: 'nb-1',
    targetSectionId: 'sec-a',
    targetElementId: 'note-a',
    displayText: 'Overview (Physics)',
    labelMode: 'custom',
  });
  const selfLink = linksMod.buildInternalLinkHtml({
    targetNotebookId: 'nb-1',
    targetSectionId: 'sec-a',
    displayText: 'Overview',
    labelMode: 'auto',
  });

  const nb1 = makeNotebook('nb-1', 'Physics', [
    { id: 'sec-a', name: 'Overview', elements: [makeNote('note-a', `<p>Compare with ${linkToB} and ${selfLink}</p>`)] },
  ]);
  const nb2 = makeNotebook('nb-2', 'Chemistry', [
    { id: 'sec-b', name: 'Overview', elements: [makeNote('note-b', `<p>Back to ${linkBackToA}</p>`)] },
    { id: 'sec-c', name: 'Appendix', elements: [makeNote('note-c', '<p>No links here</p>')] },
  ]);

  index.syncNotebooks([nb1, nb2]);
  assert.equal(index.lastParsedSections, 3);
  assert.equal(index.getIncomingCount('sec-b'), 1);
  assert.equal(index.getIncomingCount('sec-a'), 2); // sec-b + circular self-link

  // Re-sync without changes parses 0 sections
  index.syncNotebooks([nb1, nb2]);
  assert.equal(index.lastParsedSections, 0);

  // Modify only sec-c -> parses only 1 section
  nb2.sections[1].elements[0].content = `<p>Now links to ${linkToB}</p>`;
  index.syncNotebooks([nb1, nb2]);
  assert.equal(index.lastParsedSections, 1);
  assert.equal(index.getIncomingCount('sec-b'), 2);

  // Rename sec-b -> ID-based backlinks remain intact
  nb2.sections[0].name = 'Quantum Overview';
  const resolved = resolveLinkTarget([nb1, nb2], 'sec-b');
  assert.equal(resolved.isBroken, false);
  assert.equal(resolved.section?.name, 'Quantum Overview');

  // Delete target element -> element-level link is flagged broken while section remains valid
  nb1.sections[0].elements = [];
  const brokenEl = resolveLinkTarget([nb1, nb2], 'sec-a', 'note-a');
  assert.equal(brokenEl.isBroken, true);
  assert.equal(brokenEl.elementBroken, true);

  // Delete target section -> section link flagged broken
  nb2.sections = nb2.sections.filter((s) => s.id !== 'sec-b');
  index.syncNotebooks([nb1, nb2]);
  assert.equal(resolveLinkTarget([nb1, nb2], 'sec-b').isBroken, true);
});

test('findUnlinkedMentions ignores linked text and replaceUnlinkedMentionInHtml converts mentions safely', () => {
  const { findUnlinkedMentions } = backlinkMod;
  const alreadyLinked = linksMod.buildInternalLinkHtml({
    targetNotebookId: 'nb-1',
    targetSectionId: 'sec-target',
    displayText: 'Neural Networks',
  });
  const nb = makeNotebook('nb-1', 'ML', [
    { id: 'sec-target', name: 'Neural Networks', elements: [] },
    {
      id: 'sec-other',
      name: 'Lecture 1',
      elements: [
        makeNote('n1', `<p>${alreadyLinked} are great. Read more about neural networks today.</p>`),
      ],
    },
  ]);

  const groups = findUnlinkedMentions([nb], 'sec-target');
  assert.equal(groups.length, 1);
  assert.equal(groups[0].mentions.length, 1);
  assert.equal(groups[0].mentions[0].matchedText, 'neural networks');

  const newLink = linksMod.buildInternalLinkHtml({
    targetNotebookId: 'nb-1',
    targetSectionId: 'sec-target',
    displayText: 'neural networks',
  });
  const { html: converted, replaced } = linksMod.replaceUnlinkedMentionInHtml(
    nb.sections[1].elements[0].content,
    'neural networks',
    newLink,
    0
  );
  assert.equal(replaced, true);
  assert.equal(linksMod.extractInternalLinksFromHtml(converted).length, 2);

  // Converting again leaves 0 unlinked mentions
  nb.sections[1].elements[0].content = converted;
  assert.equal(findUnlinkedMentions([nb], 'sec-target').length, 0);
});

test('remapInternalLinksInHtml updates section and element IDs for duplicated/imported archives', () => {
  const link = linksMod.buildInternalLinkHtml({
    targetNotebookId: 'old-nb',
    targetSectionId: 'old-sec',
    targetElementId: 'old-el',
    displayText: 'Target Block',
    labelMode: 'custom',
  });
  const html = `<p>Jump to ${link}</p>`;
  const remapped = linksMod.remapInternalLinksInHtml(
    html,
    new Map([['old-sec', 'new-sec']]),
    new Map([['old-el', 'new-el']])
  );
  const extracted = linksMod.extractInternalLinksFromHtml(remapped);
  assert.equal(extracted.length, 1);
  assert.equal(extracted[0].targetSectionId, 'new-sec');
  assert.equal(extracted[0].targetElementId, 'new-el');
  assert.equal(extracted[0].labelMode, 'custom');
  assert.equal(extracted[0].displayText, 'Target Block');
});

test('useNotesStore undo/redo keeps backlinks consistent across note edits', () => {
  const backing = new Map();
  const mocks = {
    '/storageService.ts': {
      isTauriEnvironment: () => false,
      sanitizeFolderName: (n) => n,
      saveNotebookToDisk: async () => true,
      saveNotebooksToDisk: async () => true,
      saveWorkspaceOrganization: async () => true,
      setNotebookTrashed: async () => true,
      allowNotebookWrites() {},
    },
    '/imageStore.ts': {},
    '/useUiStore.ts': {
      useUiStore: {
        getState: () => ({
          syncActivePane() {},
          setActiveGroupId() {},
          setSelectedId() {},
          setEditingId() {},
          clearSelection() {},
          getPaneUi: () => ({}),
        }),
      },
    },
  };
  globalThis.window = new EventTarget();
  globalThis.localStorage = {
    getItem: (k) => backing.get(k) ?? null,
    setItem: (k, v) => backing.set(k, v),
    removeItem: (k) => backing.delete(k),
  };

  const { useNotesStore } = loadModule('../src/store/useNotesStore.ts', mocks, new Map());
  const nb = useNotesStore.getState().createNotebook('Research');
  const secA = nb.sections[0];
  const secB = useNotesStore.getState().addSection(nb.id, 'References');
  useNotesStore.getState().setActiveSection(secA.id);

  const note = makeNote('note-1', '<p>Initial text</p>');
  useNotesStore.getState().addElement(note);

  const linkHtml = linksMod.buildInternalLinkHtml({
    targetNotebookId: nb.id,
    targetSectionId: secB.id,
    displayText: 'References',
  });
  useNotesStore.getState().updateElement('note-1', { content: `<p>See ${linkHtml}</p>` }, true);

  const index = new backlinkMod.BacklinkIndex();
  index.syncNotebooks(useNotesStore.getState().notebooks);
  assert.equal(index.getIncomingCount(secB.id), 1);

  useNotesStore.getState().undo();
  index.syncNotebooks(useNotesStore.getState().notebooks);
  assert.equal(index.getIncomingCount(secB.id), 0);

  useNotesStore.getState().redo();
  index.syncNotebooks(useNotesStore.getState().notebooks);
  assert.equal(index.getIncomingCount(secB.id), 1);
});
