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

const { makeEmbed, resolveEmbed, sameResolution, pageRegion, projectRegion, containedPage } =
  loadModule('../src/utils/embeds.ts');

test('live embeds follow edits, moves, renames, deletion and restoration by stable ID', () => {
  const note = makeNote('n', '<p>Original</p>');
  const card = makeEmbed('a', 'one', [note]);
  const report = makeNotebook('b', 'Reports', [{ id: 'two', name: 'Report', elements: [card] }]);
  const books = [makeNotebook('a', 'Research', [{ id: 'one', name: 'Draft', elements: [note] }]), report];
  const before = resolveEmbed(books, card);
  assert.equal(before.label, 'Draft › Original');
  assert.equal(sameResolution(before, resolveEmbed([...books], card)), true);
  const edited = { ...note, content: '<p>Revised</p>' };
  const moved = [report, makeNotebook('c', 'New', [{ id: 's', name: 'Final', elements: [edited] }])];
  const after = resolveEmbed(moved, card);
  assert.equal(after.label, 'Final › Revised');
  assert.equal(sameResolution(before, after), false);
  assert.equal(after.items[0].element, edited);
  assert.ok(resolveEmbed([report], card).error);
  assert.ok(!resolveEmbed(moved, card).error);
  const index = new backlinkMod.BacklinkIndex();
  index.syncNotebooks(books);
  index.syncNotebooks(moved);
  assert.equal(index.getIncomingCount('one'), 0);
  const [group] = index.getIncomingBacklinks('s', note.id);
  assert.equal(group.occurrences[0].kind, 'embed');
  assert.equal(group.occurrences[0].sourceElementId, card.id);
});

test('embed traversal allows shared leaves and rejects cycles and excessive depth', () => {
  const note = makeNote('n', '<p>Original</p>');
  const embed = (...items) => makeEmbed('a', 'one', items);
  const a = embed(note),
    b = embed(note),
    both = embed(a, b);
  const elements = [note, a, b, both];
  const resolve = (card) =>
    resolveEmbed(
      [makeNotebook('a', 'Research', [{ id: 'one', name: 'Draft', elements: [...elements] }])],
      card
    );
  assert.equal(resolve(both).children.size, 2);
  let parent = both;
  for (let i = 0; i < 9; i++) {
    parent = embed(parent);
    elements.push(parent);
  }
  assert.match(resolve(parent).error, /deeply/);
  elements[1] = { ...a, source: { ...a.source, elementIds: [both.id] } };
  assert.match(resolve(both).error, /Circular/);
});

test('PDF region coordinates survive reverse drags, clipping, zoom and page resizing', () => {
  const rect = { left: 20, top: 50, width: 400, height: 800 };
  const region = pageRegion(rect, 220, 450, -20, 250);
  assert.deepEqual(region, { x: 0, y: 0.25, width: 0.5, height: 0.25 });
  assert.deepEqual(projectRegion({ x: -50, y: 20, width: 800, height: 1600 }, region), {
    x: -50,
    y: 420,
    width: 400,
    height: 400,
  });
  assert.equal(pageRegion(rect, 21, 40, 21, 110), null);
  assert.deepEqual(containedPage({ x: 0, y: 20, width: 800, height: 440 }, 4), {
    x: 0,
    y: 140,
    width: 800,
    height: 200,
  });
});

test('incremental search indexes sidecars and invalidates nested excerpts and filters', () => {
  const { WorkspaceIndex } = loadModule('../src/utils/workspaceSearch.ts');
  const { SearchEngine, indexPage } = loadModule('../src/utils/searchEngine.ts');
  const index = new WorkspaceIndex(),
    engine = new SearchEngine();
  const page = {
    type: 'pdf-page',
    id: 'p',
    textKey: 'key',
    pdfName: 'Lecture.pdf',
    pageNumber: 3,
    x: 0,
    y: 0,
    width: 400,
    height: 500,
  };
  const excerpt = makeEmbed('a', 'one', [page], { region: { x: 0, y: 0, width: 0.5, height: 0.5 } });
  const outer = makeEmbed('b', 'two', [excerpt]);
  const report = makeNotebook('b', 'Report', [{ id: 'two', name: 'Notes', elements: [excerpt, outer] }]);
  const source = makeNotebook('a', 'Research', [{ id: 'one', name: 'Docs', elements: [page] }]);
  const books = [source, report];
  engine.sync(index.sync(books));
  assert.deepEqual(index.sync(books), { put: [], remove: [] });
  const search = (query, filters = {}) =>
    engine.search({ query, filters, active: 'a', token: 1 }).map((x) => x.item);
  assert.equal(search('conservation').length, 0);
  engine.setPage(
    'key',
    indexPage({
      width: 400,
      height: 500,
      spans: [
        { t: 'Energy conservation', l: '5%', top: '10%' },
        { t: 'Frequency', l: '320px', top: '400px' },
      ],
    })
  );
  assert.equal(search('conservation').length, 3);
  assert.equal(search('frequency').length, 1);
  assert.equal(search('energy', { type: 'embed', book: 'b', section: 'two' }).length, 2);
  assert.equal(search('energy', { type: 'document' })[0].snippet.match, 'Energy');
  assert.equal(search('energy', { section: 'one' })[0].title, 'Lecture.pdf · Page 3');
  engine.sync(index.sync([report]));
  assert.equal(search('conservation').length, 0);
  assert.equal(engine.pages.size, 0);
  engine.sync(index.sync(books));
  engine.setPage(
    'key',
    indexPage({ width: 400, height: 500, spans: [{ t: 'Revised material', l: '5%', top: '10%' }] })
  );
  assert.equal(search('revised material').length, 3);
  assert.equal(search('conservation').length, 0);
});

test('large workspace deltas omit viewport changes, retain moved rows and invalidate one changed title', () => {
  const { WorkspaceIndex } = loadModule('../src/utils/workspaceSearch.ts');
  const { SearchEngine } = loadModule('../src/utils/searchEngine.ts');
  const index = new WorkspaceIndex();
  const engine = new SearchEngine();
  const sections = Array.from({ length: 50 }, (_, i) => ({
    id: 'section' + i,
    name: 'Course ' + i,
    elements: Array.from({ length: 100 }, (_, j) => ({
      id: i + '-' + j,
      type: j % 2 ? 'audio' : 'image',
      name: 'Lecture ' + i + ' part ' + j,
    })),
  }));
  const book = makeNotebook('library', 'Library', sections);
  const first = index.sync([book]);
  assert.equal(first.put.length, 5051);
  engine.sync(first);
  const next = {
    ...book,
    sections: book.sections.map((s) => ({ ...s, viewport: { x: 5, y: 20, zoom: 2 } })),
  };
  assert.deepEqual(index.sync([next]), { put: [], remove: [] });
  const changed = { ...next, sections: [...next.sections] };
  const elements = [...next.sections[23].elements];
  elements[19] = { ...elements[19], name: 'Hydrostatic pressure' };
  changed.sections[23] = { ...next.sections[23], elements };
  const delta = index.sync([changed]);
  assert.deepEqual(
    delta.put.map((item) => item.id),
    ['element-23-19']
  );
  assert.deepEqual(delta.remove, []);
  engine.sync(delta);
  const query = { query: 'hydrostatic pressure', filters: { type: 'audio' }, active: 'library', token: 1 };
  assert.equal(engine.search(query)[0].item.sectionId, 'section23');
  const moved = { ...changed, sections: [...changed.sections] };
  moved.sections[0] = { ...changed.sections[0], elements: [...changed.sections[0].elements, elements[19]] };
  moved.sections[23] = { ...changed.sections[23], elements: elements.filter((_, i) => i !== 19) };
  const move = index.sync([moved]);
  assert.deepEqual(move.remove, []);
  engine.sync(move);
  assert.equal(engine.search(query)[0].item.sectionId, 'section0');
  engine.sync(index.sync([]));
  assert.equal(engine.rows.size, 0);
});

test('section Find counts literal occurrences in local content without duplicate titles or foreign rows', () => {
  const { SearchEngine, indexPage } = loadModule('../src/utils/searchEngine.ts');
  const engine = new SearchEngine();
  const note = { id: 'element-n', elementId: 'n', type: 'note', sectionId: 'local',
    notebookId: 'a', title: 'C++ and c++', body: 'C++ and c++' };
  const page = { ...note, id: 'element-p', elementId: 'p', type: 'document',
    title: 'Guide.pdf · Page 1', body: undefined, textKey: 'layer' };
  const embed = { ...note, id: 'element-e', elementId:'e', type:'embed', body:undefined,
    title:'Live embed', sources:['n'], sectionId:'report' };
  engine.sync({put:[note,page,embed,{...note,id:'section-local',elementId:undefined,type:'section'}], remove:[]});
  assert.deepEqual(engine.findInSection('local','C++'), [{elementId:'n',count:2}]);
  assert.deepEqual(engine.findInSection('report','c++'), [{elementId:'e',count:2}]);
  assert.deepEqual(engine.findInSection('local','   '), []);
  assert.deepEqual(engine.findInSection('local','Gde'), []);
  const span = {t:'C++',l:'5%',top:'5%'};
  engine.setPage('layer',indexPage({width:300,height:450,spans:Array(75).fill(span)}));
  assert.deepEqual(engine.findInSection('local','c++'), [{elementId:'n',count:2},{elementId:'p',count:75}]);
  engine.sync({put:[{...note,body:'Changed',title:'Changed'}],remove:[]});
  assert.deepEqual(engine.findInSection('report','c++'), []);
  assert.deepEqual(engine.findInSection('local','guide.pdf'), [{elementId:'p',count:1}]);
});
