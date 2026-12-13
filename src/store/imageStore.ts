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

interface ImageUrlEntry {
  users: number;
  url: Promise<string | null>;
}

const imageUrls = new Map<string, ImageUrlEntry>();
const textLayerCache = new Map<string, PdfPageTextLayer>();
const MAX_TEXT_LAYERS = 32;

function cacheTextLayer(key: string, layer: PdfPageTextLayer) {
  textLayerCache.delete(key);
  textLayerCache.set(key, layer);
  if (textLayerCache.size > MAX_TEXT_LAYERS) {
    const oldest = textLayerCache.keys().next().value;
    if (oldest !== undefined) textLayerCache.delete(oldest);
  }
}

function getAssetNotebookFolder(notebookId?: string): string | undefined {
  try {
    const state = useNotesStore.getState();
    const id = notebookId ?? state.activeNotebookId;
    const notebook = state.notebooks.find((item) => item.id === id) ??
      state.trashedNotebooks.find((item) => item.id === id);
    if (notebook) return getNotebookFolderName(notebook);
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

/** Shares an object URL until all mounted views and exports release it. */
export function acquirePageImageUrl(key: string, notebookId?: string): { url: Promise<string | null>; release: () => void } {
  let entry = imageUrls.get(key);
  if (!entry) {
    entry = {
      users: 0,
      url: getPageBlob(key, notebookId).then((blob) => blob ? URL.createObjectURL(blob) : null).catch((error) => {
        console.warn('[ImageStore] Could not open an image:', error);
        return null;
      }),
    };
    imageUrls.set(key, entry);
  }

  const shared = entry;
  shared.users++;
  let released = false;
  return {
    url: shared.url,
    release: () => {
      if (released) return;
      released = true;
      if (--shared.users > 0) return;
      if (imageUrls.get(key) === shared) imageUrls.delete(key);
      void shared.url.then((url) => { if (url) URL.revokeObjectURL(url); });
    },
  };
}

export async function getPageBlob(key: string, notebookId?: string): Promise<Blob | null> {
  let blob = await get<Blob>(key).catch(() => undefined);
  if (!blob) {
    const folder = getAssetNotebookFolder(notebookId);
    blob = (await loadImageFromDisk(key, folder)) ?? undefined;
    if (blob) {
      await set(key, blob).catch(() => undefined);
    }
  }
  return blob ?? null;
}

export async function deleteCachedPageImage(key: string) {
  imageUrls.delete(key);
  textLayerCache.delete(key);
  await del(key);
}

/** Saves an extracted PDF page text layer JSON sidecar to disk & IndexedDB. */
export async function putPageText(
  key: string,
  layer: PdfPageTextLayer,
  notebookId = useNotesStore.getState().activeNotebookId
) {
  const blob = new Blob([JSON.stringify(layer)], { type: 'application/json' });
  await putPageImage(key, blob, notebookId);
  cacheTextLayer(key, layer);
}

/** Loads and caches a PDF page text layer JSON sidecar. */
export async function getPageText(key: string, notebookId?: string): Promise<PdfPageTextLayer | null> {
  const cached = textLayerCache.get(key);
  if (cached) {
    cacheTextLayer(key, cached);
    return cached;
  }

  const blob = await getPageBlob(key, notebookId);
  if (!blob) return null;

  try {
    const parsed = JSON.parse(await blob.text()) as PdfPageTextLayer;
    if (
      !parsed ||
      !Number.isFinite(parsed.width) || parsed.width <= 0 ||
      !Number.isFinite(parsed.height) || parsed.height <= 0 ||
      !Array.isArray(parsed.spans) || parsed.spans.length > 100_000
    ) {
      return null;
    }
    const spans = parsed.spans.filter((span) =>
      span && typeof span.t === 'string' && typeof span.l === 'string' &&
      typeof span.top === 'string' && typeof span.h === 'string' &&
      typeof span.ff === 'string' && (span.sx === undefined || typeof span.sx === 'string') &&
      (span.rot === undefined || typeof span.rot === 'string')
    );
    if (!spans.length) return null;
    const layer = { ...parsed, spans };
    cacheTextLayer(key, layer);
    return layer;
  } catch {
    return null;
  }
}

export async function deletePageImage(key: string) {
  await deleteCachedPageImage(key);
  const folder = getAssetNotebookFolder();
  await deleteImageFromDisk(key, folder);
}

/** Stores an AI-capture screenshot. IndexedDB only — never mirrored into a notebook folder. */
export async function putAiImage(key: string, blob: Blob) {
  await set(key, blob);
}

/** Audio notes share the asset pipeline: disk mirror + IndexedDB cache. */
export async function putAudioBlob(
  key: string,
  blob: Blob,
  notebookId = useNotesStore.getState().activeNotebookId
) {
  await putPageImage(key, blob, notebookId);
}

export const getAudioBlob = getPageBlob;

export function acquireAudioUrl(key: string, notebookId?: string) {
  return acquirePageImageUrl(key, notebookId);
}

export async function deleteCachedAudio(key: string) {
  await deleteCachedPageImage(key);
}

export async function deleteAudioBlob(key: string) {
  await deletePageImage(key);
}

/** Run once on app start: drop IDB blobs no element references anymore. */
export async function collectGarbage(liveKeys: Set<string>) {
  for (const k of await keys()) {
    if (
      typeof k === 'string' &&
      (k.startsWith('page:') || k.startsWith('img:') || k.startsWith('ai:') ||
        k.startsWith('pdftext:') || k.startsWith('audio:')) &&
      !liveKeys.has(k)
    ) {
      await del(k);
    }
  }
}
