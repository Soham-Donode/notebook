import { marked } from 'marked';
import DOMPurify from 'dompurify';
import { save } from '@tauri-apps/plugin-dialog';
import { writeExportFile } from '../services/exportFile';
import { isTauriEnvironment, sanitizeFolderName } from '../services/storageService';
import { readMarkdownContent } from '../services/markdownStorage';
import type { Section } from '../types';
import { PdfExportCancelled, type PdfExportProgress, type PdfExportResult } from './exportPdf';

function escapeHtmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function exportMarkdownSectionToPdf(
  section: Section,
  notebookName: string,
  notebookFolderName: string,
  options: {
    paper: 'a4' | 'letter';
    includePageNumbers: boolean;
    includeHeader: boolean;
    signal?: AbortSignal;
    onProgress?: (progress: PdfExportProgress) => void;
  }
): Promise<PdfExportResult> {
  const filename = `${sanitizeFolderName(section.name || 'Note')}.pdf`;
  let targetPath: string | null = null;
  if (isTauriEnvironment()) {
    const picked = await save({
      title: 'Export Markdown as PDF',
      defaultPath: filename,
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });
    if (!picked) return { saved: false, pages: 0 };
    targetPath = picked;
  }

  if (options.signal?.aborted) throw new PdfExportCancelled();
  options.onProgress?.({ phase: 'preparing', done: 0, total: 1, message: 'Rendering Markdown…' });

  const fileName = section.markdownConfig?.fileName || `${section.name || 'Untitled'}.md`;
  const rawMd = await readMarkdownContent(notebookFolderName, section.id, fileName);

  // Block remote image fetches, inline styles, and embedded objects during offline PDF rasterization.
  const renderedHtml = DOMPurify.sanitize(await marked.parse(rawMd, { gfm: true, async: true }), {
    FORBID_TAGS: ['img', 'style', 'iframe', 'object', 'embed', 'script'],
    FORBID_ATTR: ['style'],
  });

  const pageWidthPx = options.paper === 'letter' ? 816 : 794;
  const pageHeightPx = options.paper === 'letter' ? 1056 : 1123;
  const marginPx = 64;

  const host = document.createElement('div');
  host.style.position = 'fixed';
  host.style.left = '-100000px';
  host.style.top = '0';
  host.style.width = `${pageWidthPx}px`;
  host.style.background = '#ffffff';
  host.style.color = '#18181b';
  host.style.padding = `${marginPx}px`;
  host.style.boxSizing = 'border-box';
  host.style.fontFamily =
    '-apple-system, BlinkMacSystemFont, "SF Pro Text", "Inter", system-ui, sans-serif';
  host.style.fontSize = '14px';
  host.style.lineHeight = '1.65';

  const headerHtml = options.includeHeader
    ? `<div style="display:flex;justify-content:space-between;align-items:baseline;border-bottom:1px solid #e4e4e7;padding-bottom:10px;margin-bottom:24px;font-size:11px;color:#71717a;">
        <span style="font-weight:600;color:#18181b;">${escapeHtmlText(notebookName)}</span>
        <span>${escapeHtmlText(section.name)}</span>
      </div>`
    : '';

  host.innerHTML = `
    <style>
      .md-pdf-body h1 { font-size: 28px; font-weight: 700; margin: 0 0 16px; letter-spacing: -0.02em; }
      .md-pdf-body h2 { font-size: 21px; font-weight: 650; margin: 24px 0 10px; letter-spacing: -0.015em; }
      .md-pdf-body h3 { font-size: 16.5px; font-weight: 600; margin: 18px 0 8px; }
      .md-pdf-body p { margin: 0 0 12px; }
      .md-pdf-body ul, .md-pdf-body ol { margin: 0 0 12px; padding-left: 24px; }
      .md-pdf-body li { margin: 4px 0; }
      .md-pdf-body blockquote { border-left: 3px solid #d4d4d8; margin: 14px 0; padding: 4px 16px; color: #52525b; }
      .md-pdf-body pre { background: #f4f4f5; border: 1px solid #e4e4e7; border-radius: 8px; padding: 12px 14px; overflow-x: auto; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 12px; }
      .md-pdf-body code { background: #f4f4f5; padding: 2px 5px; border-radius: 4px; font-family: ui-monospace, SFMono-Regular, monospace; font-size: 0.9em; }
      .md-pdf-body pre code { background: none; padding: 0; }
      .md-pdf-body table { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 13px; }
      .md-pdf-body th, .md-pdf-body td { border: 1px solid #e4e4e7; padding: 7px 10px; text-align: left; }
      .md-pdf-body th { background: #f4f4f5; font-weight: 600; }
      .md-pdf-body hr { border: 0; border-top: 1px solid #e4e4e7; margin: 20px 0; }
      .md-pdf-body img { max-width: 100%; border-radius: 8px; }
    </style>
    ${headerHtml}
    <div class="md-pdf-body">
      <h1>${escapeHtmlText(section.name)}</h1>
      ${renderedHtml}
    </div>
  `;

  document.body.appendChild(host);
  let canvas: HTMLCanvasElement | null = null;
  try {
    const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
      import('html2canvas-pro'),
      import('jspdf'),
    ]);
    const scale = 2;
    canvas = await html2canvas(host, {
      scale,
      backgroundColor: '#ffffff',
      useCORS: false,
      onclone: (doc) => doc.documentElement.classList.remove('dark'),
    });

    if (options.signal?.aborted) throw new PdfExportCancelled();

    const doc = new jsPDF({
      orientation: 'portrait',
      unit: 'pt',
      format: options.paper === 'letter' ? 'letter' : 'a4',
    });

    const pdfWidth = doc.internal.pageSize.getWidth();
    const pdfHeight = doc.internal.pageSize.getHeight();
    const sliceHeightCanvas = Math.round((pageHeightPx / pageWidthPx) * canvas.width);
    const totalPages = Math.max(1, Math.ceil(canvas.height / sliceHeightCanvas));

    for (let page = 0; page < totalPages; page++) {
      if (options.signal?.aborted) throw new PdfExportCancelled();
      options.onProgress?.({
        phase: 'rendering',
        done: page + 1,
        total: totalPages,
        message: `Exporting page ${page + 1} of ${totalPages}…`,
      });

      const sy = page * sliceHeightCanvas;
      const sh = Math.min(sliceHeightCanvas, canvas.height - sy);
      const sliceCanvas = document.createElement('canvas');
      try {
        sliceCanvas.width = canvas.width;
        sliceCanvas.height = sliceHeightCanvas;
        const ctx = sliceCanvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(0, 0, sliceCanvas.width, sliceCanvas.height);
          ctx.drawImage(canvas, 0, sy, canvas.width, sh, 0, 0, canvas.width, sh);
        }

        if (page > 0) doc.addPage();
        doc.addImage(sliceCanvas.toDataURL('image/png'), 'PNG', 0, 0, pdfWidth, pdfHeight);
      } finally {
        sliceCanvas.width = 0;
        sliceCanvas.height = 0;
      }

      if (options.includePageNumbers) {
        doc.setFontSize(9);
        doc.setTextColor(120, 120, 128);
        doc.text(`${page + 1} / ${totalPages}`, pdfWidth / 2, pdfHeight - 18, { align: 'center' });
      }
    }

    if (isTauriEnvironment() && targetPath) {
      const bytes = new Uint8Array(doc.output('arraybuffer'));
      await writeExportFile(targetPath, bytes);
      return { saved: true, pages: totalPages };
    }

    doc.save(filename);
    return { saved: true, pages: totalPages };
  } finally {
    if (canvas) {
      canvas.width = 0;
      canvas.height = 0;
    }
    host.remove();
  }
}
