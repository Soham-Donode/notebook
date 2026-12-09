import * as pdfjsLib from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.mjs?url';
import { PdfPageElement, PdfPageTextLayer, PdfTextSpan, Viewport } from '../types';
import { getPageRasterScale, normalizePageSize } from './pageSizing';

// §10 P4: Set GlobalWorkerOptions at module scope before getDocument
pdfjsLib.GlobalWorkerOptions.workerSrc = workerUrl;

async function extractPdfPageTextLayer(
  page: Awaited<ReturnType<Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>['getPage']>>,
  baseViewport: ReturnType<typeof page.getViewport>,
  measureViewport: ReturnType<typeof page.getViewport>
): Promise<PdfPageTextLayer | null> {
  const textContent = await page.getTextContent();
  if (!textContent.items.length) return null;

  const host = document.createElement('div');
  host.style.cssText = 'position: fixed; left: -10000px; top: 0; pointer-events: none; visibility: hidden;';
  document.body.appendChild(host);
  try {
    const layer = new pdfjsLib.TextLayer({
      textContentSource: textContent,
      container: host,
      viewport: measureViewport,
    });
    await layer.render();

    const spans: PdfTextSpan[] = [];
    const collectSpans = (root: ParentNode) => {
      for (const node of Array.from(root.childNodes)) {
        if (!(node instanceof HTMLElement)) continue;
        if (node.tagName === 'BR') {
          if (spans.length > 0) spans[spans.length - 1].eol = true;
          continue;
        }
        if (node.classList.contains('markedContent')) {
          collectSpans(node);
          continue;
        }
        if (node.tagName === 'SPAN') {
          const text = node.textContent ?? '';
          if (!text) continue;
          const style = node.style;
          const span: PdfTextSpan = {
            t: text,
            l: style.left,
            top: style.top,
            h: style.getPropertyValue('--font-height') || '12px',
            ff: style.fontFamily || 'sans-serif',
          };
          const sx = style.getPropertyValue('--scale-x');
          if (sx && sx !== '1') span.sx = sx;
          const rot = style.getPropertyValue('--rotate');
          if (rot && rot !== '0deg') span.rot = rot;
          spans.push(span);
        }
      }
    };
    collectSpans(host);
    if (spans.length === 0) return null;
    return {
      width: baseViewport.width,
      height: baseViewport.height,
      spans,
    };
  } catch (err) {
    console.warn('Could not extract PDF text layer:', err);
    return null;
  } finally {
    host.remove();
  }
}

export async function processPdfFile(
  file: File,
  currentViewport: Viewport,
  containerRect: { width: number; height: number },
  savePage: (key: string, blob: Blob) => Promise<void>,
  onProgress?: (done: number, total: number) => void,
  saveText?: (key: string, layer: PdfPageTextLayer) => Promise<void>
): Promise<PdfPageElement[]> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({
    data: new Uint8Array(arrayBuffer),
  });
  try {
    const pdf = await loadingTask.promise;
    return await renderPages(pdf, file.name, currentViewport, containerRect, savePage, onProgress, saveText);
  } finally {
    await loadingTask.destroy().catch((error) => console.warn('Could not release the PDF worker:', error));
  }
}

async function renderPages(
  pdf: Awaited<ReturnType<typeof pdfjsLib.getDocument>['promise']>,
  fileName: string,
  currentViewport: Viewport,
  containerRect: { width: number; height: number },
  savePage: (key: string, blob: Blob) => Promise<void>,
  onProgress?: (done: number, total: number) => void,
  saveText?: (key: string, layer: PdfPageTextLayer) => Promise<void>,
): Promise<PdfPageElement[]> {
  const totalPages = pdf.numPages;
  if (totalPages > 1000) throw new Error('PDF imports are limited to 1,000 pages.');
  const pdfId = crypto.randomUUID();

  // Screen center to canvas center
  const screenCenterX = containerRect.width / 2;
  const screenCenterY = containerRect.height / 2;
  const canvasCenterX = (screenCenterX - currentViewport.x) / currentViewport.zoom;
  const canvasCenterY = (screenCenterY - currentViewport.y) / currentViewport.zoom;

  const pages: PdfPageElement[] = [];
  // §9.2: Stack starting 60px below center
  let currentY = canvasCenterY + 60;

  for (let pageNum = 1; pageNum <= totalPages; pageNum++) {
    onProgress?.(pageNum, totalPages);
    const page = await pdf.getPage(pageNum);

    // Unscaled viewport for the page's own aspect ratio (scale: 1)
    const baseViewport = page.getViewport({ scale: 1 });
    // Normalized card size, shared with Word/PowerPoint imports
    const { width: cardWidth, height: cardHeight } = normalizePageSize(
      baseViewport.width,
      baseViewport.height
    );

    // High DPI rasterization at a consistent target width
    const rasterScale = getPageRasterScale(baseViewport.width, baseViewport.height);
    const renderViewport = page.getViewport({ scale: rasterScale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(renderViewport.width));
    canvas.height = Math.max(1, Math.floor(renderViewport.height));
    const imageKey = `page:${pdfId}:${pageNum}`;
    let textKey: string | undefined;
    try {
      const ctx = canvas.getContext('2d');

      if (!ctx) throw new Error('Could not get canvas context');

      // Render page
      const renderContext = {
        canvas,
        canvasContext: ctx,
        viewport: renderViewport,
      };
      await page.render(renderContext).promise;

      // §7: Rasterize to JPEG quality 0.82
      const blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => {
            if (b) resolve(b);
            else reject(new Error('Failed to convert canvas to JPEG blob'));
          },
          'image/jpeg',
          0.82
        );
      });

      await savePage(imageKey, blob);

      if (saveText) {
        const measureScale = cardWidth / Math.max(1, baseViewport.width);
        const measureViewport = page.getViewport({ scale: measureScale });
        const extracted = await extractPdfPageTextLayer(page, baseViewport, measureViewport);
        if (extracted) {
          const candidateKey = `pdftext:${pdfId}:${pageNum}`;
          await saveText(candidateKey, extracted);
          textKey = candidateKey;
        }
      }
    } finally {
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    }

    // Center horizontally
    const pageX = canvasCenterX - cardWidth / 2;
    const pageY = currentY;

    pages.push({
      id: crypto.randomUUID(),
      type: 'pdf-page',
      pdfId,
      pdfName: fileName,
      pageNumber: pageNum,
      totalPages,
      x: pageX,
      y: pageY,
      width: cardWidth,
      height: cardHeight,
      imageKey,
      ...(textKey ? { textKey } : {}),
      isLocked: true,
      zIndex: pageNum,
    });

    // 40px gutter
    currentY += cardHeight + 40;
  }

  return pages;
}
