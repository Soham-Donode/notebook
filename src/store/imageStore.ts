import { get, set, del, keys } from 'idb-keyval';
import {
  saveImageToDisk,
  loadImageFromDisk,
  deleteImageFromDisk,
  getNotebookFolderName,
  isTauriEnvironment,
} from '../services/storageService';
import { useNotesStore } from './useNotesStore';
import type { PdfPageTextLayer } from '../types';

const urlCache = new Map<string, string>();
const textLayerCache = new Map<string, PdfPageTextLayer>();

function getActiveNotebookFolderName(): string | undefined {
  try {
    const state = useNotesStore.getState();
    const activeNb = state.notebooks.find((n) => n.id === state.activeNotebookId);
    if (activeNb) {
      return getNotebookFolderName(activeNb);
    }
  } catch {
    // Store might not be ready yet
  }
  return undefined;
}

export async function putPageImage(key: string, blob: Blob, notebookId = useNotesStore.getState().activeNotebookId) {
  if (isTauriEnvironment()) {
    const notebook = useNotesStore.getState().notebooks.find((item) => item.id === notebookId);
    if (!notebook || !(await saveImageToDisk(key, blob, getNotebookFolderName(notebook), notebook.id))) {
      throw new Error('Could not save the image to the notebook.');
    }
    // IndexedDB is a cache on desktop. A full cache must not discard a disk save.
    await set(key, blob).catch((error) => console.warn('[ImageStore] Could not cache image:', error));
  } else {
    await set(key, blob);
  }
}

/**
 * Caches an imported image in IndexedDB only. The archive importer writes the
 * disk copy into the imported notebook's own folder, so it must not go through
 * putPageImage (which targets the currently active notebook).
 */
export async function cachePageImage(key: string, blob: Blob) {
  await set(key, blob);
}

/** Returns an object URL, memoised. Safe to call during render via useEffect. */
export async function getPageImageUrl(key: string): Promise<string | null> {
  const cached = urlCache.get(key);
  if (cached) return cached;

  const blob = await getPageBlob(key);
  if (!blob) return null;
  // Concurrent views of the same asset can finish their read together.
  const existing = urlCache.get(key);
  if (existing) return existing;
  const url = URL.createObjectURL(blob);
  urlCache.set(key, url);
  return url;
}

export async function getPageBlob(key: string): Promise<Blob | null> {
  let blob = await get<Blob>(key).catch(() => undefined);
  if (!blob) {
    const folder = getActiveNotebookFolderName();
    blob = (await loadImageFromDisk(key, folder)) ?? undefined;
    if (blob) {
      await set(key, blob).catch(() => undefined);
    }
  }
  return blob ?? null;
}

export async function deleteCachedPageImage(key: string) {
  const url = urlCache.get(key);
  if (url) {
    URL.revokeObjectURL(url);
    urlCache.delete(key);
  }
  textLayerCache.delete(key);
  await del(key);
}

/** Saves an extracted PDF page text layer JSON sidecar to disk & IndexedDB. */
export async function putPageText(
  key: string,
  layer: PdfPageTextLayer,
  notebookId = useNotesStore.getState().activeNotebookId
) {
  textLayerCache.set(key, layer);
  const blob = new Blob([JSON.stringify(layer)], { type: 'application/json' });
  await putPageImage(key, blob, notebookId);
}

/** Loads and caches a PDF page text layer JSON sidecar. */
export async function getPageText(key: string): Promise<PdfPageTextLayer | null> {
  const cached = textLayerCache.get(key);
  if (cached) return cached;

  const blob = await getPageBlob(key);
  if (!blob) return null;

  try {
    const parsed = JSON.parse(await blob.text()) as PdfPageTextLayer;
    if (
      !parsed ||
      typeof parsed.width !== 'number' ||
      typeof parsed.height !== 'number' ||
      !Array.isArray(parsed.spans)
    ) {
      return null;
    }
    textLayerCache.set(key, parsed);
    return parsed;
  } catch {
    return null;
  }
}

export async function deletePageImage(key: string) {
  await deleteCachedPageImage(key);
  const folder = getActiveNotebookFolderName();
  await deleteImageFromDisk(key, folder);
}

/** Stores an AI-capture screenshot. IndexedDB only — never mirrored into a notebook folder. */
export async function putAiImage(key: string, blob: Blob) {
  await set(key, blob);
}

/** Run once on app start: drop IDB blobs no element references anymore. */
export async function collectGarbage(liveKeys: Set<string>) {
  for (const k of await keys()) {
    if (
      typeof k === 'string' &&
      (k.startsWith('page:') || k.startsWith('img:') || k.startsWith('ai:') || k.startsWith('pdftext:')) &&
      !liveKeys.has(k)
    ) {
      await del(k);
    }
  }
}

export function revokeAllCachedUrls() {
  for (const [, url] of urlCache) {
    URL.revokeObjectURL(url);
  }
  urlCache.clear();
}
