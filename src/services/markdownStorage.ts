import { del, get, set } from 'idb-keyval';
import { documentDir, join } from '@tauri-apps/api/path';
import { revealItemInDir } from '@tauri-apps/plugin-opener';
import {
  deleteMarkdownFileFromDisk,
  isTauriEnvironment,
  loadMarkdownFileFromDisk,
  renameMarkdownFileOnDisk,
  saveMarkdownFileToDisk,
} from './storageService';
import { isValidCrossPlatformSegment, isWindowsPlatform } from '../utils/platform';
export { buildMarkdownFileName } from '../utils/markdownFile';

const IDB_MD_PREFIX = 'md:';

/** In-memory cache of loaded raw Markdown strings keyed by sectionId. */
const memoryCache = new Map<string, string>();
const listeners = new Map<string, Set<(content: string, sourceId: string) => void>>();

export function getCachedMarkdownContent(sectionId: string): string | undefined {
  return memoryCache.get(sectionId);
}

export function invalidateMarkdownCache(sectionId?: string): void {
  if (sectionId) {
    memoryCache.delete(sectionId);
    window.dispatchEvent(new CustomEvent('notebook-markdown-changed', { detail: { sectionId } }));
  } else {
    memoryCache.clear();
  }
}

export function setCachedMarkdownContent(sectionId: string, content: string, sourceId = 'internal'): void {
  const prev = memoryCache.get(sectionId);
  memoryCache.set(sectionId, content);
  if (prev !== content) {
    const set = listeners.get(sectionId);
    if (set) {
      for (const listener of set) {
        listener(content, sourceId);
      }
    }
    window.dispatchEvent(new CustomEvent('notebook-markdown-changed', { detail: { sectionId } }));
  }
}

export function subscribeMarkdownContent(
  sectionId: string,
  listener: (content: string, sourceId: string) => void
): () => void {
  let set = listeners.get(sectionId);
  if (!set) {
    set = new Set();
    listeners.set(sectionId, set);
  }
  set.add(listener);
  return () => {
    set?.delete(listener);
    if (set && set.size === 0) listeners.delete(sectionId);
  };
}

function idbKey(sectionId: string): string {
  return `${IDB_MD_PREFIX}${sectionId}`;
}

/**
 * Loads the single `.md` file for a markdown section.
 * Desktop (Tauri): reads `~/Documents/Notebook/<folder>/notes/<fileName>` directly.
 * Browser dev mode: reads from IndexedDB (`md:<sectionId>`).
 */
export async function readMarkdownContent(
  notebookFolderName: string,
  sectionId: string,
  fileName: string,
  options?: { forceDisk?: boolean }
): Promise<string> {
  if (!options?.forceDisk && memoryCache.has(sectionId)) {
    return memoryCache.get(sectionId)!;
  }

  let loaded: string | null = null;
  if (isTauriEnvironment()) {
    loaded = await loadMarkdownFileFromDisk(notebookFolderName, fileName);
  }

  if (loaded === null && !isTauriEnvironment()) {
    try {
      const fromIdb = await get<string>(idbKey(sectionId));
      if (typeof fromIdb === 'string') loaded = fromIdb;
    } catch (err) {
      console.warn('[MarkdownStorage] Failed to read markdown from IndexedDB:', err);
    }
  }

  const content = (loaded ?? '').replace(/\r\n?/g, '\n');
  setCachedMarkdownContent(sectionId, content, 'disk');
  return content;
}

/**
 * Saves a markdown section to its single `.md` file ONLY (no sidecar metadata/HTML/JSON).
 */
export async function writeMarkdownContent(
  notebookId: string,
  notebookFolderName: string,
  sectionId: string,
  fileName: string,
  content: string,
  sourceId = 'editor'
): Promise<boolean> {
  setCachedMarkdownContent(sectionId, content, sourceId);

  if (isTauriEnvironment()) {
    return saveMarkdownFileToDisk(notebookFolderName, fileName, content, notebookId);
  }

  try {
    await set(idbKey(sectionId), content);
    return true;
  } catch (err) {
    console.warn('[MarkdownStorage] Failed to save markdown to IndexedDB:', err);
    return false;
  }
}

export async function deleteMarkdownContent(
  notebookFolderName: string,
  sectionId: string,
  fileName: string,
  notebookId?: string
): Promise<void> {
  memoryCache.delete(sectionId);
  if (isTauriEnvironment()) {
    await deleteMarkdownFileFromDisk(notebookFolderName, fileName, notebookId);
  } else {
    await del(idbKey(sectionId)).catch(() => undefined);
  }
}

export async function renameMarkdownContent(
  notebookFolderName: string,
  oldFileName: string,
  newFileName: string,
  notebookId?: string
): Promise<boolean> {
  if (!isTauriEnvironment()) return true;
  return renameMarkdownFileOnDisk(notebookFolderName, oldFileName, newFileName, notebookId);
}

export function getMarkdownDisplayPath(notebookFolderName: string, fileName: string): string {
  if (isWindowsPlatform()) {
    return `Documents\\Notebook\\${notebookFolderName}\\notes\\${fileName}`;
  }
  return `~/Documents/Notebook/${notebookFolderName}/notes/${fileName}`;
}

export async function revealMarkdownFile(notebookFolderName: string, fileName: string): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  if (!isValidCrossPlatformSegment(notebookFolderName) || !isValidCrossPlatformSegment(fileName)) {
    return false;
  }
  try {
    const docs = await documentDir();
    const fullPath = await join(docs, 'Notebook', notebookFolderName, 'notes', fileName);
    await revealItemInDir(fullPath);
    return true;
  } catch (err) {
    console.warn('[MarkdownStorage] Failed to reveal markdown file:', err);
    return false;
  }
}

export function downloadMarkdownFile(fileName: string, content: string): void {
  const safeName = fileName.endsWith('.md') ? fileName : `${fileName}.md`;
  const blob = new Blob([content], { type: 'text/markdown;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeName;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
