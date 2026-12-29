import type { DocumentFileFormat } from '../types';

export function detectDocumentFormat(fileName: string): DocumentFileFormat | null {
  const ext = fileName.trim().split('.').pop()?.toLowerCase() ?? '';
  if (ext === 'pdf') return 'pdf';
  if (ext === 'docx') return 'docx';
  if (ext === 'pptx') return 'pptx';
  return null;
}

export function documentMimeType(format: DocumentFileFormat): string {
  if (format === 'pdf') return 'application/pdf';
  if (format === 'docx') {
    return 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
  }
  return 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
}

export function documentFormatLabel(format: DocumentFileFormat): string {
  if (format === 'pdf') return 'PDF';
  if (format === 'docx') return 'Word';
  return 'PowerPoint';
}

export function documentFormatIconClass(format?: DocumentFileFormat): string {
  if (format === 'docx') return 'text-blue-500/90 dark:text-blue-400/95';
  if (format === 'pptx') return 'text-amber-500/95 dark:text-yellow-400/95';
  if (format === 'pdf') return 'text-red-500/85 dark:text-red-400/90';
  return 'text-[var(--ui-muted)]';
}

export function documentFormatBadgeClass(format: DocumentFileFormat): string {
  if (format === 'docx') {
    return 'bg-blue-500/12 text-blue-600 dark:bg-blue-500/18 dark:text-blue-300';
  }
  if (format === 'pptx') {
    return 'bg-yellow-500/14 text-amber-700 dark:bg-yellow-400/16 dark:text-yellow-300';
  }
  return 'bg-red-500/12 text-red-600 dark:bg-red-500/18 dark:text-red-300';
}

export function buildDocumentFileName(
  originalName: string,
  existingFileNames: ReadonlySet<string>
): string {
  const format = detectDocumentFormat(originalName) ?? 'pdf';
  const ext = `.${format}`;
  const rawStem = originalName.trim().replace(/\.(?:pdf|docx|pptx)$/i, '');
  const cleaned = [...rawStem.replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_')]
    .slice(0, 64)
    .join('')
    .replace(/[. ]+$/, '');
  const safeStem = !cleaned
    ? 'Document'
    : /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(cleaned)
    ? `_${cleaned}`
    : cleaned;

  const taken = new Set(Array.from(existingFileNames, (n) => n.toLowerCase()));
  for (let i = 1; i < 1000; i++) {
    const candidate = i === 1 ? `${safeStem}${ext}` : `${safeStem} (${i})${ext}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
  return `${safeStem}-${crypto.randomUUID().slice(0, 8)}${ext}`;
}

export function formatFileSize(bytes?: number): string {
  if (!bytes || !Number.isFinite(bytes) || bytes <= 0) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(bytes >= 10 * 1024 * 1024 ? 0 : 1)} MB`;
}

export function stripDocumentExtension(fileName: string): string {
  return fileName.replace(/\.(?:pdf|docx|pptx)$/i, '').trim() || 'Document';
}
