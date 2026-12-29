import { del, get, set } from 'idb-keyval';
import { documentDir, join } from '@tauri-apps/api/path';
import { openPath, revealItemInDir } from '@tauri-apps/plugin-opener';
import type { DocumentFileFormat } from '../types';
import {
  deleteDocumentFileFromDisk,
  isTauriEnvironment,
  loadDocumentFileFromDisk,
  saveDocumentFileToDisk,
} from './storageService';
import { documentMimeType } from '../utils/documentFile';
import { isValidCrossPlatformSegment } from '../utils/platform';

const IDB_DOC_PREFIX = 'doc:';
export const MAX_VIEWER_DOCUMENT_BYTES = 200 * 1024 * 1024;

function idbKey(sectionId: string): string {
  return `${IDB_DOC_PREFIX}${sectionId}`;
}

/**
 * Stores the exact unmodified PDF/DOCX/PPTX bytes without converting them into canvas notes.
 * Desktop (Tauri): ~/Documents/Notebook/<folder>/documents/<fileName>
 * Browser dev mode: IndexedDB (`doc:<sectionId>`)
 */
export async function saveOriginalDocument(
  notebookId: string,
  notebookFolderName: string,
  sectionId: string,
  fileName: string,
  fileOrBlob: Blob
): Promise<boolean> {
  if (fileOrBlob.size > MAX_VIEWER_DOCUMENT_BYTES) {
    throw new Error('Documents are limited to 200 MB.');
  }
  if (isTauriEnvironment()) {
    const bytes = new Uint8Array(await fileOrBlob.arrayBuffer());
    return saveDocumentFileToDisk(notebookFolderName, fileName, bytes, notebookId);
  }
  try {
    await set(idbKey(sectionId), fileOrBlob);
    return true;
  } catch (err) {
    console.warn('[DocumentStorage] Failed to store document in IndexedDB:', err);
    return false;
  }
}

/** Loads the exact unmodified PDF/DOCX/PPTX bytes as a Blob. */
export async function loadOriginalDocument(
  notebookFolderName: string,
  sectionId: string,
  fileName: string,
  format: DocumentFileFormat
): Promise<Blob | null> {
  const mime = documentMimeType(format);
  if (isTauriEnvironment()) {
    const bytes = await loadDocumentFileFromDisk(notebookFolderName, fileName);
    if (!bytes) return null;
    return new Blob([new Uint8Array(bytes)], { type: mime });
  }
  try {
    const stored = await get<Blob>(idbKey(sectionId));
    return stored instanceof Blob ? stored : null;
  } catch (err) {
    console.warn('[DocumentStorage] Failed to load document from IndexedDB:', err);
    return null;
  }
}

export async function deleteOriginalDocument(
  notebookFolderName: string,
  sectionId: string,
  fileName: string,
  notebookId?: string
): Promise<void> {
  if (isTauriEnvironment()) {
    await deleteDocumentFileFromDisk(notebookFolderName, fileName, notebookId);
  } else {
    await del(idbKey(sectionId)).catch(() => undefined);
  }
}

export async function revealDocumentFile(notebookFolderName: string, fileName: string): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  if (!isValidCrossPlatformSegment(notebookFolderName) || !isValidCrossPlatformSegment(fileName)) {
    return false;
  }
  try {
    const docs = await documentDir();
    const fullPath = await join(docs, 'Notebook', notebookFolderName, 'documents', fileName);
    await revealItemInDir(fullPath);
    return true;
  } catch (err) {
    console.warn('[DocumentStorage] Failed to reveal document:', err);
    return false;
  }
}

export async function openDocumentExternally(notebookFolderName: string, fileName: string): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  if (
    !isValidCrossPlatformSegment(notebookFolderName) ||
    !isValidCrossPlatformSegment(fileName) ||
    !/\.(?:pdf|docx|pptx)$/i.test(fileName)
  ) {
    return false;
  }
  try {
    const docs = await documentDir();
    const fullPath = await join(docs, 'Notebook', notebookFolderName, 'documents', fileName);
    await openPath(fullPath);
    return true;
  } catch (err) {
    console.warn('[DocumentStorage] Failed to open document externally:', err);
    return false;
  }
}

export function downloadDocumentBlob(fileName: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
