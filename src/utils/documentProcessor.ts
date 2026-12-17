import { unzip } from 'fflate';
import { PdfPageElement, Viewport } from '../types';
import { getPageRasterScale, normalizePageSize } from './pageSizing';

const PAGE_GAP = 40;
const START_OFFSET_Y = 60;
const JPEG_QUALITY = 0.85;
const MAX_OFFICE_EXPANDED_BYTES = 256 * 1024 * 1024;

/** Check the ZIP directory before handing Office content to a DOM renderer. */
async function readOfficePackage(file: File): Promise<ArrayBuffer> {
  const bytes = await file.arrayBuffer();
  if (bytes.byteLength < 22) throw new Error('The Office file is incomplete.');
  await new Promise<void>((resolve, reject) => {
    let total = 0;
    let entries = 0;
    unzip(new Uint8Array(bytes), {
      filter: ({ originalSize, size }) => {
        total += Math.max(originalSize, size);
        entries++;
        return false;
      },
    }, (error) => {
      if (error) reject(error);
      else if (total > MAX_OFFICE_EXPANDED_BYTES || entries > 10_000) {
        reject(new Error('The unpacked Office file exceeds the import limit.'));
      } else resolve();
    });
  });
  return bytes;
}

interface ImportGeometry {
  viewport: Viewport;
  containerRect: { width: number; height: number };
}

interface RenderedPage {
  node: HTMLElement;
  width: number;
  height: number;
}

/** Wait for images and fonts inside a rendered page before rasterizing it. */
async function waitForPageAssets(node: HTMLElement) {
  if (document.fonts?.ready) {
    await document.fonts.ready.catch(() => {});
  }

  const images = Array.from(node.querySelectorAll('img'));
  await Promise.all(
    images.map(
      (img) =>
        new Promise<void>((resolve) => {
          if (img.complete) {
            resolve();
            return;
          }
          const done = () => {
            clearTimeout(timeout);
            img.removeEventListener('load', done);
            img.removeEventListener('error', done);
            resolve();
          };
          img.addEventListener('load', done);
          img.addEventListener('error', done);
          // Never block an import indefinitely on a broken asset.
          const timeout = window.setTimeout(done, 3000);
        })
    )
  );
}

async function rasterizePage(node: HTMLElement, naturalWidth: number, naturalHeight: number): Promise<Blob> {
  const { default: html2canvas } = await import('html2canvas-pro');
  const scale = getPageRasterScale(naturalWidth, naturalHeight);

  const canvas = await html2canvas(node, {
    backgroundColor: '#ffffff',
    scale,
    logging: false,
    useCORS: true,
  });

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('Failed to convert imported page to an image'));
      },
      'image/jpeg',
      JPEG_QUALITY
    );
  });

  canvas.width = 0;
  canvas.height = 0;
  return blob;
}

/**
 * Places rendered document pages on the canvas in the same vertical stack the
 * PDF importer uses, storing each rasterized page in IndexedDB.
 */
async function pagesToElements(
  pages: RenderedPage[],
  fileName: string,
  geometry: ImportGeometry,
  savePage: (key: string, blob: Blob) => Promise<void>,
  onProgress?: (done: number, total: number) => void,
  saveText?: (key: string, layer: import('../types').PdfPageTextLayer) => Promise<void>
): Promise<PdfPageElement[]> {
  const totalPages = pages.length;
  if (totalPages === 0) {
    throw new Error('No pages found in this document');
  }
  if (totalPages > 1000) throw new Error('Document imports are limited to 1,000 pages.');

  const screenCenterX = geometry.containerRect.width / 2;
  const screenCenterY = geometry.containerRect.height / 2;
  const canvasCenterX = (screenCenterX - geometry.viewport.x) / geometry.viewport.zoom;
  const canvasCenterY = (screenCenterY - geometry.viewport.y) / geometry.viewport.zoom;

  const documentId = crypto.randomUUID();
  const elements: PdfPageElement[] = [];
  let currentY = canvasCenterY + START_OFFSET_Y;

  for (let index = 0; index < pages.length; index++) {
    const pageNumber = index + 1;
    onProgress?.(pageNumber, totalPages);

    const { node, width: naturalWidth, height: naturalHeight } = pages[index];
    const { width, height } = normalizePageSize(naturalWidth, naturalHeight);

    await waitForPageAssets(node);
    const blob = await rasterizePage(node, naturalWidth, naturalHeight);

    const imageKey = `page:${documentId}:${pageNumber}`;
    await savePage(imageKey, blob);
    // Retain rendered Office text in the same sidecar as PDF.js pages.
    const spans: import('../types').PdfTextSpan[] = [];
    const pageRect = node.getBoundingClientRect();
    if (saveText && pageRect.width && pageRect.height) {
      const walker = document.createTreeWalker(node, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      for (let child = walker.nextNode(); child; child = walker.nextNode()) {
        const t = child.textContent?.trim();
        if (!t || !child.parentElement || child.parentElement.closest('script,style')) continue;
        range.selectNodeContents(child);
        const rect = range.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        const style = getComputedStyle(child.parentElement);
        spans.push({ t, l: 100*(rect.left-pageRect.left)/pageRect.width+'%',
          top: 100*(rect.top-pageRect.top)/pageRect.height+'%', h: style.fontSize, ff: style.fontFamily });
      }
    }
    const textKey = spans.length ? `pdftext:${documentId}:${pageNumber}` : undefined;
    if (textKey && saveText) await saveText(textKey, { width:pageRect.width, height:pageRect.height, spans });

    elements.push({
      id: crypto.randomUUID(),
      type: 'pdf-page',
      pdfId: documentId,
      pdfName: fileName,
      pageNumber,
      totalPages,
      x: Math.round(canvasCenterX - width / 2),
      y: Math.round(currentY),
      width,
      height,
      imageKey,
      ...(textKey && { textKey }),
      isLocked: true,
      zIndex: pageNumber,
    });

    currentY += height + PAGE_GAP;
  }

  return elements;
}

/** Render a .docx file into page images and insertable canvas elements. */
export async function processDocxFile(
  file: File,
  viewport: Viewport,
  containerRect: { width: number; height: number },
  savePage: (key: string, blob: Blob) => Promise<void>,
  onProgress?: (done: number, total: number) => void,
  saveText?: (key: string, layer: import('../types').PdfPageTextLayer) => Promise<void>
): Promise<PdfPageElement[]> {
  const bytes = await readOfficePackage(file);
  const host = document.createElement('div');
  host.style.cssText =
    'position: fixed; left: -10000px; top: 0; width: 900px; background: #ffffff; z-index: -1;';
  document.body.appendChild(host);

  try {
    const { renderAsync } = await import('docx-preview');
    await renderAsync(bytes, host, host, {
      className: 'docx',
      inWrapper: true,
      ignoreWidth: false,
      ignoreHeight: false,
      ignoreFonts: false,
      breakPages: true,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
      useBase64URL: true,
      renderAltChunks: false,
    });

    const sections = Array.from(host.querySelectorAll<HTMLElement>('section.docx'));
    const pages: RenderedPage[] = sections.map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        node,
        width: Math.max(1, Math.round(rect.width || node.offsetWidth)),
        height: Math.max(1, Math.round(rect.height || node.offsetHeight)),
      };
    });

    return await pagesToElements(pages, file.name, { viewport, containerRect }, savePage, onProgress, saveText);
  } finally {
    host.remove();
  }
}

/** Render a .pptx file as one image per slide. */
export async function processPptxFile(
  file: File,
  viewport: Viewport,
  containerRect: { width: number; height: number },
  savePage: (key: string, blob: Blob) => Promise<void>,
  onProgress?: (done: number, total: number) => void,
  saveText?: (key: string, layer: import('../types').PdfPageTextLayer) => Promise<void>
): Promise<PdfPageElement[]> {
  const buffer = await readOfficePackage(file);
  const host = document.createElement('div');
  host.style.cssText =
    'position: fixed; left: -10000px; top: 0; background: #ffffff; z-index: -1;';
  document.body.appendChild(host);

  let previewer: {
    preview: (file: ArrayBuffer) => Promise<unknown>;
    destroy: () => void;
  } | null = null;

  try {
    const { init: initPptxPreview } = await import('pptx-preview');
    previewer = initPptxPreview(host, {
      width: 1280,
      height: 720,
      mode: 'list',
    });

    await previewer.preview(buffer);

    const slideNodes = Array.from(
      host.querySelectorAll<HTMLElement>('.pptx-preview-slide-wrapper')
    );

    const pages: RenderedPage[] = slideNodes.map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        node,
        width: Math.max(1, Math.round(rect.width || node.offsetWidth)),
        height: Math.max(1, Math.round(rect.height || node.offsetHeight)),
      };
    });

    return await pagesToElements(pages, file.name, { viewport, containerRect }, savePage, onProgress, saveText);
  } finally {
    try {
      previewer?.destroy();
    } catch {
      // Ignore teardown errors from the third-party previewer.
    }
    host.remove();
  }
}

/** File extensions the importer understands. */
export function getDocumentExtension(fileName: string): string {
  return fileName.split('.').pop()?.toLowerCase() ?? '';
}
