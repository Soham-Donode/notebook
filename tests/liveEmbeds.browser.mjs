// Run with Vite on 127.0.0.1:1420 and an external Playwright installation.
// Uses an isolated Chromium context and creates only synthetic browser data.
import { execFileSync } from 'node:child_process';
import { jsPDF } from 'jspdf';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
const { chromium } = await import(process.env.NOTEBOOK_PLAYWRIGHT || 'playwright');
const browser = await chromium.launch({ executablePath: process.env.NOTEBOOK_CHROMIUM });
const page = await browser.newPage({ viewport: { width: 1400, height: 900 }, acceptDownloads: true });
page.setDefaultTimeout(7000);
const errors = [];
page.on('pageerror', (e) => {
  errors.push(e.message);
  console.error(e);
});
try {
  await page.goto('http://127.0.0.1:1420/', { timeout: 20000 });
  await page.getByText('No notebooks yet', { exact: true }).waitFor();
  await page.waitForFunction(() => window.__notebook && document.querySelector('button'));
  await page.evaluate(async () => {
    const { notesStore, imageStore } = window.__notebook;
    const store = notesStore.getState();
    const book = store.createNotebook('Research');
    const section = book.sections[0];
    store.addSection(book.id, 'Report', { kind: 'a4-pages' });
    store.openSectionInActivePane(book.id, section.id);
    const canvas = document.createElement('canvas');
    canvas.width = 400;
    canvas.height = 500;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 400, 500);
    ctx.fillStyle = '#e00047';
    ctx.fillRect(40, 100, 200, 160);
    ctx.fillStyle = '#111';
    ctx.font = '16px sans-serif';
    ctx.fillText('Thermodynamic equilibrium', 30, 52);
    await imageStore.putPageImage('page:demo:1', await new Promise((r) => canvas.toBlob(r)), book.id);
    await imageStore.putPageText(
      'pdftext:demo:1',
      {
        width: 400,
        height: 500,
        spans: [{ t: 'Thermodynamic equilibrium', l: '7.5%', top: '7%', h: '16px', ff: 'sans-serif' }],
      },
      book.id
    );
    store.addElements(
      [
        {
          id: 'paper',
          type: 'pdf-page',
          pdfId: 'demo',
          pdfName: 'Lecture.pdf',
          pageNumber: 1,
          totalPages: 1,
          x: 340,
          y: 90,
          width: 400,
          height: 500,
          zIndex: 1,
          isLocked: true,
          imageKey: 'page:demo:1',
          textKey: 'pdftext:demo:1',
        },
        {
          id: 'note',
          type: 'text',
          x: 820,
          y: 100,
          width: 290,
          height: null,
          zIndex: 2,
          fontFamily: 'system-ui',
          fontSize: 18,
          content: '<p>Entropy <strong>increases</strong></p>',
        },
      ],
      { notebookId: book.id, sectionId: section.id }
    );
  });
  const button = (name) => page.getByRole('button', { name, exact: true });
  const paper = page.locator('[data-element-id="paper"]');
  await paper.click({ button: 'right', position: { x: 90, y: 125 } });
  await button('Select page region').click();
  const rect = await paper.boundingBox();
  await page.mouse.move(rect.x + 46, rect.y + 110);
  await page.mouse.down();
  await page.mouse.move(rect.x + 232, rect.y + 252, { steps: 6 });
  await page.mouse.up();
  await button('Create linked excerpt').click();
  await page.locator('.live-embed img').waitFor();
  await page.locator('.embed-caption').click();
  await page.locator('.source-focus').waitFor();
  await page.evaluate(() => window.dispatchEvent(new Event('notebook-open-command-palette')));
  await page.getByRole('combobox', { name: 'Search workspace' }).fill('equilibrium');
  await page.getByRole('option').filter({ hasText: 'Lecture.pdf' }).first().click();
  await page.waitForFunction(() => document.querySelector('.source-focus'));
  await page.evaluate(async () => {
    const store = window.__notebook.notesStore.getState();
    const [book] = store.notebooks;
    const [source, report] = book.sections;
    const { makeEmbed } = await import('/src/utils/embeds.ts');
    const note = source.elements.find((el) => el.id === 'note');
    const region = source.elements.find((el) => el.type === 'embed');
    const card = makeEmbed(book.id, source.id, [note]);
    store.addElements(
      [
        { ...card, x: 50, y: 60 },
        { ...region, id: 'region-copy', x: 50, y: 250 },
      ],
      { notebookId: book.id, sectionId: report.id }
    );
    store.updateElement(note.id, { content: '<p>Changed <strong>entropy</strong></p>' }, true, {
      notebookId: book.id,
      sectionId: source.id,
    });
    store.openSectionInActivePane(book.id, report.id);
  });
  await page.locator('.live-embed strong').filter({ hasText: 'entropy' }).waitFor();
  for (const mode of ['canvas', 'a4']) {
    const downloading = page.waitForEvent('download', { timeout: 20000 });
    await page.evaluate(async (mode) => {
      const section = window.__notebook.notesStore.getState().notebooks[0].sections[1];
      if (mode === 'a4')
        await (await import('/src/utils/exportA4Pdf.ts')).exportA4SectionToPdf(section, 'Report');
      else
        await (
          await import('/src/utils/exportPdf.ts')
        ).exportSectionToPdf(section.elements, 'Research', 'Report');
    }, mode);
    const file = await downloading;
    const bytes = await readFile(await file.path());
    assert.equal(bytes.subarray(0, 4).toString(), '%PDF');
    const pixels = execFileSync('pdftoppm', ['-singlefile', '-scale-to', '500', await file.path()]);
    let red = 0;
    const start = pixels.indexOf('255\n') + 4;
    for (let i = start; i < pixels.length; i += 3)
      if (pixels[i] > 170 && pixels[i + 1] < 70 && pixels[i + 2] < 130) red++;
    assert.ok(red > 400, mode + ' missing cropped figure: ' + red);
    console.log(mode, 'PDF crop verified', red);
  }
  await page.locator('.live-embed').first().hover();
  await button('Make independent copy').first().click();
  await page.waitForFunction(() => document.querySelectorAll('.live-embed').length === 1);
  await page.evaluate(() => window.__notebook.notesStore.getState().undo());
  await page.waitForFunction(() => document.querySelectorAll('.live-embed').length === 2);
  await page.evaluate(() => {
    const store = window.__notebook.notesStore.getState();
    const book = store.notebooks[0];
    return store.deleteElement('note', { notebookId: book.id, sectionId: book.sections[0].id });
  });
  await button('Remove anyway').click();
  await button('Relink').waitFor();
  await page.evaluate(() => {
    const store = window.__notebook.notesStore.getState();
    const book = store.notebooks[0];
    store.undo({ notebookId: book.id, sectionId: book.sections[0].id });
  });
  await page.locator('.live-embed strong').filter({ hasText: 'entropy' }).waitFor();
  const archiveDownload = page.waitForEvent('download');
  await page.evaluate(async () => {
    const { exportNotebookArchive } = await import('/src/utils/notebookArchive.ts');
    await exportNotebookArchive(window.__notebook.notesStore.getState().notebooks[0]);
  });
  const archive = await readFile(await (await archiveDownload).path());
  const roundTrip = await page.evaluate(async (bytes) => {
    const { importNotebookArchive } = await import('/src/utils/notebookArchive.ts');
    const { notebook } = await importNotebookArchive(new Uint8Array(bytes));
    const { resolveEmbed } = await import('/src/utils/embeds.ts');
    return notebook.sections[1].elements.map((card) => {
      const view = resolveEmbed([notebook], card);
      return (
        !view.error &&
        card.source.notebookId === notebook.id &&
        card.source.sectionId === notebook.sections[0].id &&
        !['note', 'paper'].includes(view.items[0].element.id)
      );
    });
  }, Array.from(archive));
  assert.deepEqual(roundTrip, [true, true]);
  const detached = await page.evaluate(async () => {
    const store = window.__notebook.notesStore.getState;
    const book = store().notebooks[0];
    const [source, report] = book.sections;
    const target = { notebookId: book.id, sectionId: report.id };
    const { makeEmbed } = await import('/src/utils/embeds.ts');
    const { makeIndependent } = await import('/src/utils/embedActions.ts');
    const { insertElements } = await import('/src/utils/elementActions.ts');
    const first = report.elements[0];
    const [second] = await insertElements([first], 120, 50, target);
    const both = makeEmbed(book.id, report.id, [first, second]);
    store().addElements([both], target);
    await makeIndependent(both, target);
    const copies = store().notebooks[0].sections[1].elements.filter((el) => el.type === 'text');
    store().openSectionInActivePane(book.id, source.id);
    store().setViewport({ x: 0, y: 0, zoom: 1 }, { notebookId: book.id, sectionId: source.id });
    return [
      copies.length,
      new Set(copies.map((el) => el.id)).size,
      second.source.elementIds[0],
      copies[0]?.id === both.id,
    ];
  });
  assert.deepEqual(detached, [2, 2, 'note', true]);
  const addDraft = async (id) => {
    await page.evaluate((id) => {
      const { notesStore, uiStore } = window.__notebook;
      const book = notesStore.getState().notebooks[0];
      const section = book.sections[0];
      const note = section.elements.find((el) => el.id === 'note');
      notesStore
        .getState()
        .addElements([{ ...note, x: 350, y: 630, zIndex: 8000, id, content: '<p></p>' }], {
          notebookId: book.id,
          sectionId: section.id,
        });
      uiStore.getState().setEditingId(id, notesStore.getState().editorLayout.activePaneId);
    }, id);
    await page.waitForFunction(() => document.activeElement?.isContentEditable);
  };
  await addDraft('draft');
  const sectionName = await page.evaluate(
    () => window.__notebook.notesStore.getState().notebooks[0].sections[0].name
  );
  await page.keyboard.insertText('![[' + sectionName + '#Changed entropy]]');
  await page.waitForFunction(() => document.querySelectorAll('.live-embed').length === 2);
  await addDraft('draft2');
  await page.keyboard.type('/embed', { delay: 40 });
  await page.getByText('Live Embed', { exact: true }).first().waitFor();
  await page.keyboard.press('Enter');
  await page.locator('[data-link-picker]').waitFor();
  await page.locator('[data-link-picker]').getByText(sectionName, { exact: true }).first().click();
  await page.getByPlaceholder('Filter blocks or pages…').fill('Changed entropy');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelectorAll('.live-embed').length === 3);
  await page.keyboard.press('Escape');
  const line = paper.locator('.pdf-text-layer span').first();
  const textRect = await line.boundingBox();
  await page.mouse.move(textRect.x + 1, textRect.y + textRect.height / 2);
  await page.mouse.down();
  await page.mouse.move(textRect.x + textRect.width - 1, textRect.y + textRect.height / 2, { steps: 12 });
  await page.mouse.up();
  await button('Create linked excerpt').click();
  await page.waitForFunction(() =>
    window.__notebook.notesStore
      .getState()
      .notebooks[0].sections[0].elements.some((e) => e.source?.quote?.includes('equilibrium'))
  );
  const before = await page.evaluate(() => {
    const store = window.__notebook.notesStore.getState();
    const [book] = store.notebooks;
    store.openSectionInSplit(book.id, book.sections[1].id, 'right');
    return book.sections[1].elements.length;
  });
  await page.waitForFunction(() => document.querySelectorAll('[data-pane-body]').length === 2);
  const pane = await page.locator('[data-pane-body]').last().boundingBox();
  const sourceBox = await paper.boundingBox();
  await page.keyboard.down('Shift');
  await page.keyboard.down('Alt');
  await page.mouse.move(sourceBox.x + 55, sourceBox.y + 170);
  await page.mouse.down();
  await page.mouse.move(pane.x + pane.width / 2, pane.y + pane.height / 2, { steps: 8 });
  await page.mouse.up();
  await page.keyboard.up('Alt');
  await page.keyboard.up('Shift');
  await page.waitForFunction(
    (before) =>
      window.__notebook.notesStore.getState().notebooks[0].sections[1].elements.length === before + 1,
    before
  );
  await paper.click({ button: 'right', position: { x: 50, y: 170 } });
  await button('Copy as Embed').click();
  assert.deepEqual(
    await page.evaluate(() => window.__notebook.uiStore.getState().clipboardElements[0].source.elementIds),
    ['paper']
  );
  const doc = new jsPDF();
  doc.text('Archimedes buoyancy principle', 30, 30);
  const text = await page.evaluate(
    async (bytes) => {
      const { processPdfFile } = await import('/src/utils/pdfProcessor.ts');
      const { notesStore, imageStore } = window.__notebook;
      const book = notesStore.getState().notebooks[0];
      const pages = await processPdfFile(
        new File([new Uint8Array(bytes)], 'Lecture2.pdf', { type: 'application/pdf' }),
        { x: 0, y: 0, zoom: 1 },
        { width: 500, height: 500 },
        (key, blob) => imageStore.putPageImage(key, blob, book.id),
        undefined,
        (key, layer) => imageStore.putPageText(key, layer, book.id)
      );
      notesStore.getState().addElements(pages, { notebookId: book.id, sectionId: book.sections[1].id });
      return pages[0].textKey;
    },
    Array.from(new Uint8Array(doc.output('arraybuffer')))
  );
  assert.ok(text);
  await page.evaluate(() => window.dispatchEvent(new Event('notebook-open-command-palette')));
  await page.getByRole('combobox', { name: 'Search workspace' }).fill('buoyancy');
  await page.getByLabel('Content type').selectOption('document');
  await page.getByRole('option').filter({ hasText: 'Lecture2.pdf' }).first().click();
  await page.locator('[data-pane-active="true"] .source-focus').last().waitFor();
  const stored = await page.evaluate(async (key) => {
    const request = indexedDB.open('notebook-search-v1');
    return new Promise((resolve, reject) => {
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const record = db.transaction('pages').objectStore('pages').get(key);
        record.onsuccess = () => {
          resolve(record.result?.text);
          db.close();
        };
        record.onerror = () => reject(record.error);
      };
    });
  }, text);
  assert.match(stored, /buoyancy/);

  // Section Find must stay in the active pane, including offscreen results.
  const field = page.getByRole('textbox', {name:'Find in section'});
  const counter = page.getByRole('search', {name:'Find in section'}).getByRole('status');
  const hit = page.locator('[data-pane-active="true"] .section-find-hit').first();
  await page.keyboard.press('Meta+f');
  await field.fill('buoyancy');
  await counter.getByText('1 of 1',{exact:true}).waitFor();
  await hit.waitFor();
  assert.ok((await hit.boundingBox()).width < 300);
  await page.keyboard.press('Escape');
  await field.waitFor({state:'detached'});
  await hit.waitFor({state:'detached'});
  await page.evaluate(()=>{
    const store = window.__notebook.notesStore.getState();
    const book=store.notebooks[0];
    const [source]=book.sections;
    const note=source.elements.find(el=>el.id==='note');
    store.addElements([
      {...note,id:'find-offscreen',x:6000,y:5000,content:'<p>First isotope, next <strong>ISOTOPE</strong></p>'},
      {...note,id:'find-lower',x:100,y:6400,content:'<p>Another isotope</p>'},
    ],{notebookId:book.id,sectionId:source.id});
    store.setActivePane(document.querySelector('[data-pane-body]').dataset.paneBody);
  });
  await page.keyboard.press('Control+f');
  await field.fill('buoyancy');
  await counter.getByText('No matches',{exact:true}).waitFor();
  await field.fill('isotope');
  await counter.getByText('1 of 3',{exact:true}).waitFor();
  await hit.waitFor();
  const firstX = await hit.evaluate(el=>parseFloat(el.style.left));
  assert.ok(firstX>6000);
  await page.keyboard.press('Enter');
  await counter.getByText('2 of 3',{exact:true}).waitFor();
  await hit.waitFor();
  assert.ok(await hit.evaluate(el=>parseFloat(el.style.left))>firstX);
  await page.keyboard.press('Shift+Enter');
  await counter.getByText('1 of 3',{exact:true}).waitFor();
  await button('Previous match').click();
  await counter.getByText('3 of 3',{exact:true}).waitFor();
  await hit.waitFor();
  assert.ok(await hit.evaluate(el=>parseFloat(el.style.top))>6400);
  await button('Next match').click();
  await counter.getByText('1 of 3',{exact:true}).waitFor();
  await page.keyboard.press('Meta+f');
  assert.equal(await field.evaluate(el=>el.selectionEnd-el.selectionStart),7);
  await page.keyboard.press('Meta+k');
  await field.waitFor({state:'detached'});
  const workspaceSearch = page.getByRole('combobox',{name:'Search workspace'});
  await workspaceSearch.waitFor();
  await workspaceSearch.press('Escape');
  await workspaceSearch.waitFor({state:'detached'});
  // Record an isolated oscillator without requesting microphone access.
  const bytes = await page.evaluate(async () => {
    const { notesStore, imageStore } = window.__notebook;
    const store = notesStore.getState();
    const book = store.createNotebook('Recording checks');
    const context = new AudioContext();
    const dest = context.createMediaStreamDestination();
    const tone = context.createOscillator();
    tone.connect(dest);
    const recorder = new MediaRecorder(dest.stream, { mimeType: 'audio/webm' });
    const recorded = new Promise((resolve) => {
      recorder.ondataavailable = (e) => resolve(e.data);
    });
    tone.start();
    recorder.start();
    await new Promise((resolve) => setTimeout(resolve, 600));
    recorder.stop();
    tone.stop();
    const blob = await recorded;
    await context.close();
    await imageStore.putAudioBlob('audio:webm:sample', blob, book.id);
    store.addElements(
      [
        {
          type: 'audio',
          id: 'audio',
          audioKey: 'audio:webm:sample',
          name: 'Lecture audio',
          duration: 0.6,
          peaks: [0.5, 0.8, 0.1],
          x: 55,
          y: 115,
          width: 328,
          height: 124,
          zIndex: 8,
          viewMode: 'full',
        },
      ],
      { notebookId: book.id, sectionId: book.sections[0].id }
    );
    return blob.size;
  });
  assert.ok(bytes > 0);
  const actions = button('Audio note actions');
  await actions.click();
  await button('Compact view').click();
  await actions.click();
  const recordingDownload = page.waitForEvent('download');
  await button('Download').click();
  const audioFile = await recordingDownload;
  assert.equal(audioFile.suggestedFilename(), 'Lecture audio.webm');
  assert.equal((await readFile(await audioFile.path())).length, bytes);
  await actions.click();
  await button('Full view').click();
  await actions.click();
  await button('Delete').click();
  await actions.waitFor({ state: 'detached' });
  await page.evaluate(() => window.__notebook.notesStore.getState().undo());
  await actions.waitFor();
  assert.deepEqual(errors, []);
  console.log('Live embed browser checks passed');
} catch (error) {
  console.error((await page.locator('body').innerText()).slice(0, 900));
  throw error;
} finally {
  await browser.close();
}
