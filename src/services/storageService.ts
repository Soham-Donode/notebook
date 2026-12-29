import {
  BaseDirectory,
  mkdir,
  exists,
  readFile,
  writeFile,
  remove,
  rename,
  readDir,
} from '@tauri-apps/plugin-fs';
import { EditorWorkspaceLayout, Notebook, WorkspaceFolder, WorkspaceTag } from '../types';

const ROOT_DIR = 'Notebook';
const IMAGES_DIR = 'Notebook/images';
const WORKSPACE_PATH = `${ROOT_DIR}/workspace.json`;
const IMPORT_STAGE_PREFIX = '.notebook-import-';

export interface WorkspaceOrganization {
  folders: WorkspaceFolder[];
  tags: WorkspaceTag[];
  expandedGroups: Record<string, boolean>;
  editorLayout?: EditorWorkspaceLayout;
}

async function replaceDocumentFile(path: string, bytes: Uint8Array): Promise<void> {
  const temporaryPath = `${path}.pending-${crypto.randomUUID()}`;
  const baseDir = BaseDirectory.Document;
  try {
    await writeFile(temporaryPath, bytes, { baseDir, createNew: true });
    await rename(temporaryPath, path, { oldPathBaseDir: baseDir, newPathBaseDir: baseDir });
  } catch (error) {
    await remove(temporaryPath, { baseDir }).catch(() => undefined);
    throw error;
  }
}
// Metadata writes remain disabled until the initial scan completes successfully.
// A failed or partial scan must never be followed by an overwrite of disk data.
let metadataWritesEnabled = false;

export function setMetadataWritesEnabled(enabled: boolean): void {
  metadataWritesEnabled = enabled;
}

async function journalDriveDeletion(object: string): Promise<void> {
  // A durable intent can be reconciled if the app exits after filesystem
  // removal but before the successful-write notification reaches Rust.
  const writes: Promise<void>[] = [];
  window.dispatchEvent(new CustomEvent('notebook-drive-delete-intent', {
    detail: { object, waitUntil: (write: Promise<void>) => writes.push(write) },
  }));
  await Promise.allSettled(writes);
}

function notifyDriveWrite(object: string, deleted = false): void {
  window.dispatchEvent(new CustomEvent('notebook-drive-local-write', { detail: { object, deleted } }));
}

let savedOrganization: WorkspaceOrganization | null = null;

export function saveWorkspaceOrganization(data: WorkspaceOrganization): Promise<boolean> {
  if (!isTauriEnvironment() || !metadataWritesEnabled) return Promise.resolve(false);
  const save = metadataWriteQueue.then(() => writeWorkspaceOrganization(data));
  metadataWriteQueue = save.then(() => undefined, () => undefined);
  return save;
}

async function writeWorkspaceOrganization(data: WorkspaceOrganization): Promise<boolean> {
  if (savedOrganization?.folders === data.folders && savedOrganization?.tags === data.tags &&
      savedOrganization?.expandedGroups === data.expandedGroups &&
      savedOrganization?.editorLayout === data.editorLayout) return true;
  try {
    await replaceDocumentFile(WORKSPACE_PATH, new TextEncoder().encode(JSON.stringify(data, null, 2)));
    if (savedOrganization?.folders !== data.folders || savedOrganization?.tags !== data.tags) {
      notifyDriveWrite('@workspace');
    }
    savedOrganization = data;
    return true;
  } catch (error) {
    console.error('[StorageService] Failed to save workspace organization:', error);
    window.dispatchEvent(new CustomEvent('notebook-toast', { detail: 'Could not save the workspace folders.' }));
    return false;
  }
}

export async function loadWorkspaceOrganization(): Promise<WorkspaceOrganization | null> {
  if (!isTauriEnvironment()) return null;
  try {
    if (!(await exists(WORKSPACE_PATH, { baseDir: BaseDirectory.Document }))) return null;
    const raw = new TextDecoder().decode(await readFile(WORKSPACE_PATH, { baseDir: BaseDirectory.Document }));
    const parsed = JSON.parse(raw) as Partial<WorkspaceOrganization>;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) ||
        (parsed.folders !== undefined && (!Array.isArray(parsed.folders) ||
          parsed.folders.some((folder) => !folder || typeof folder.id !== 'string' || typeof folder.name !== 'string'))) ||
        (parsed.tags !== undefined && (!Array.isArray(parsed.tags) ||
          parsed.tags.some((tag) => !tag || typeof tag.id !== 'string' || typeof tag.name !== 'string')))) {
      throw new Error('Invalid workspace organization metadata');
    }
    const organization: WorkspaceOrganization = {
      folders: Array.isArray(parsed.folders) ? parsed.folders : [],
      tags: Array.isArray(parsed.tags) ? parsed.tags : [],
      expandedGroups: parsed.expandedGroups && typeof parsed.expandedGroups === 'object'
        ? parsed.expandedGroups : {},
      ...(parsed.editorLayout && typeof parsed.editorLayout === 'object'
        ? { editorLayout: parsed.editorLayout } : {}),
    };
    savedOrganization = organization;
    return organization;
  } catch (error) {
    console.error('[StorageService] Failed to load workspace organization:', error);
    throw error;
  }
}

export function isTauriEnvironment(): boolean {
  return typeof window !== 'undefined' && Boolean((window as any).__TAURI_INTERNALS__);
}

export function sanitizeFolderName(name: string): string {
  // Replace filesystem reserved characters: / \ : * ? " < > |
  const cleaned = [...name.trim().replace(/[/\\:*?"<>|\u0000-\u001f]/g, '_')]
    .slice(0, 48).join('').replace(/[. ]+$/, '');
  if (!cleaned) return 'Untitled_Notebook';
  return /^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(cleaned) ? `_${cleaned}` : cleaned;
}

import { isValidCrossPlatformSegment } from '../utils/platform';

function validFolderSegment(name: string): boolean {
  return isValidCrossPlatformSegment(name);
}

export function getNotebookFolderName(notebook: { name: string; folderName?: string }): string {
  if (notebook.folderName && validFolderSegment(notebook.folderName)) {
    return notebook.folderName;
  }
  return sanitizeFolderName(notebook.name);
}

export function sanitizeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_-]/g, '_');
}

function assetSubdir(key: string): 'images' | 'audio' {
  return key.startsWith('audio:') ? 'audio' : 'images';
}

function assetFileName(key: string): string {
  let ext = 'jpg';
  if (key.startsWith('pdftext:')) ext = 'json';
  else if (key.startsWith('audio:m4a:')) ext = 'm4a';
  else if (key.startsWith('audio:webm:')) ext = 'webm';
  return `${sanitizeKey(key)}.${ext}`;
}

function assetMimeType(key: string): string {
  if (key.startsWith('pdftext:')) return 'application/json';
  if (key.startsWith('audio:m4a:')) return 'audio/mp4';
  if (key.startsWith('audio:webm:')) return 'audio/webm';
  return 'image/jpeg';
}

export interface AvailableNotebookTarget {
  name: string;
  folder: string;
}

/**
 * Picks a display name and disk folder that neither the in-memory notebook list
 * nor ~/Documents/Notebook already uses. Importing the same archive twice should
 * produce two independently deletable notebooks, not overwrite the first copy.
 */
export async function findAvailableNotebookTarget(
  preferredName: string,
  existing: ReadonlyArray<{ name: string; folderName?: string }>
): Promise<AvailableNotebookTarget> {
  const base = preferredName.trim() || 'Untitled Notebook';
  const takenNames = new Set(
    existing.map((notebook) => notebook.name.trim().toLowerCase()).filter(Boolean)
  );
  const takenFolders = new Set(
    existing.map((notebook) => getNotebookFolderName(notebook).toLowerCase())
  );

  for (let index = 1; index < 1000; index++) {
    const name = index === 1 ? base : `${base} (${index})`;
    const folder = index === 1 ? sanitizeFolderName(base) : `${sanitizeFolderName(base)} (${index})`;
    if (takenNames.has(name.toLowerCase()) || takenFolders.has(folder.toLowerCase())) {
      continue;
    }

    if (isTauriEnvironment()) {
      try {
        if (await exists(`${ROOT_DIR}/${folder}`, { baseDir: BaseDirectory.Document })) {
          continue;
        }
      } catch {
        // Never risk overwriting a folder we could not inspect.
        throw new Error('Could not check available notebook folders.');
      }
    }

    return { name, folder };
  }

  throw new Error('Could not find an unused notebook folder.');
}

/**
 * Initializes the ~/Documents/Notebook root directory.
 */
export async function initDocumentsStorage(): Promise<boolean> {
  if (!isTauriEnvironment()) {
    return false;
  }

  try {
    const rootExists = await exists(ROOT_DIR, { baseDir: BaseDirectory.Document });
    if (!rootExists) {
      await mkdir(ROOT_DIR, { baseDir: BaseDirectory.Document, recursive: true });
    }
    return true;
  } catch (err) {
    console.error('[StorageService] Failed to init documents storage:', err);
    return false;
  }
}

/**
 * Migrates legacy monolithic Notebook/notebooks.json and Notebook/images/
 * into isolated per-notebook folders (Notebook/<Name>/notebook.json & Notebook/<Name>/images/).
 */
async function migrateLegacyStorageIfPresent(): Promise<void> {
  if (!isTauriEnvironment()) return;

  try {
    const legacyJsonPath = `${ROOT_DIR}/notebooks.json`;
    const hasLegacyJson = await exists(legacyJsonPath, { baseDir: BaseDirectory.Document });
    if (!hasLegacyJson) return;
    console.log('[StorageService] Found legacy notebooks.json, migrating to per-notebook folders...');
    const bytes = await readFile(legacyJsonPath, { baseDir: BaseDirectory.Document });
    const raw = new TextDecoder().decode(bytes);
    const parsed = JSON.parse(raw);

    if (!parsed || !Array.isArray(parsed.notebooks)) {
      throw new Error('Invalid legacy notebook metadata');
    }
    if (parsed && Array.isArray(parsed.notebooks)) {
      for (const nb of parsed.notebooks as Notebook[]) {
        const folder = getNotebookFolderName(nb);
        const nbDir = `${ROOT_DIR}/${folder}`;
        const imgDir = `${nbDir}/images`;

        if (!(await exists(nbDir, { baseDir: BaseDirectory.Document }))) {
          await mkdir(nbDir, { baseDir: BaseDirectory.Document, recursive: true });
        }
        if (!(await exists(imgDir, { baseDir: BaseDirectory.Document }))) {
          await mkdir(imgDir, { baseDir: BaseDirectory.Document, recursive: true });
        }

        // Never overwrite metadata, even when retrying a partial migration.
        const metadataPath = `${nbDir}/notebook.json`;
        if (await exists(metadataPath, { baseDir: BaseDirectory.Document })) {
          const existing = JSON.parse(new TextDecoder().decode(await readFile(metadataPath, { baseDir: BaseDirectory.Document }))) as Notebook;
          if (existing.id !== nb.id) {
            throw new Error(`Legacy migration folder collision: ${nbDir}`);
          }
        } else {
          const nbData = JSON.stringify(nb, null, 2);
          await replaceDocumentFile(metadataPath, new TextEncoder().encode(nbData));
        }

        // Copy all images referenced by this notebook from legacy images/ to new folder
        for (const sec of nb.sections) {
          for (const el of sec.elements) {
            if ((el.type === 'pdf-page' || el.type === 'image') && el.imageKey) {
              const safeKey = sanitizeKey(el.imageKey);
              const oldImgPath = `${IMAGES_DIR}/${safeKey}.jpg`;
              const newImgPath = `${imgDir}/${safeKey}.jpg`;

              try {
                if (await exists(oldImgPath, { baseDir: BaseDirectory.Document })) {
                  if (!(await exists(newImgPath, { baseDir: BaseDirectory.Document }))) {
                    const imgBytes = await readFile(oldImgPath, { baseDir: BaseDirectory.Document });
                    await replaceDocumentFile(newImgPath, imgBytes);
                  }
                } else if (!(await exists(newImgPath, { baseDir: BaseDirectory.Document }))) {
                  throw new Error(`Missing legacy image ${safeKey}`);
                }
              } catch (imgErr) {
                throw new Error(`Could not migrate image ${safeKey}: ${String(imgErr)}`);
              }
            }
          }
        }
      }

      await remove(legacyJsonPath, { baseDir: BaseDirectory.Document });
      console.log('[StorageService] Completed migration to per-notebook folders!');
    }
  } catch (err) {
    console.warn('[StorageService] Legacy migration notice:', err);
    throw err;
  }
}

/**
 * Saves a single notebook to ~/Documents/Notebook/<folder>/notebook.json
 */
let metadataWriteQueue: Promise<void> = Promise.resolve();
const deletedNotebookIds = new Set<string>();

/** Prevent new filesystem mutations from racing a native download commit. */
export function withExclusiveNotebookStorage<T>(commit: () => Promise<T>): Promise<T> {
  const queued = metadataWriteQueue.then(commit);
  metadataWriteQueue = queued.then(() => undefined, () => undefined);
  return queued;
}
const trashedNotebookIds = new Set<string>();
const externallyRemovedIds = new Set<string>();
const savedSnapshots = new Map<string, Notebook>();

export function saveNotebookToDisk(notebook: Notebook): Promise<boolean> {
  if (deletedNotebookIds.has(notebook.id)) return Promise.resolve(true);
  const save = metadataWriteQueue.then(() =>
    trashedNotebookIds.has(notebook.id) ? true : writeNotebookToDisk(notebook)
  );
  metadataWriteQueue = save.then(() => undefined, () => undefined);
  return save;
}

async function writeNotebookToDisk(notebook: Notebook): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  if (!metadataWritesEnabled) {
    console.error('[StorageService] Metadata save blocked because the startup scan has not succeeded.');
    return false;
  }
  if (savedSnapshots.get(notebook.id) === notebook) return true;

  try {
    if (!(await initDocumentsStorage())) throw new Error('Could not initialize notebook storage');
    const folder = getNotebookFolderName(notebook);
    const nbDir = `${ROOT_DIR}/${folder}`;
    const imgDir = `${nbDir}/images`;
    const wasSaved = savedSnapshots.has(notebook.id);

    if (!(await exists(nbDir, { baseDir: BaseDirectory.Document }))) {
      if (wasSaved || externallyRemovedIds.has(notebook.id)) {
        // The folder was removed externally from ~/Documents/Notebook; do not recreate it.
        savedSnapshots.delete(notebook.id);
        externallyRemovedIds.add(notebook.id);
        window.dispatchEvent(new CustomEvent('notebook-disk-sync-needed'));
        return true;
      }
      await mkdir(nbDir, { baseDir: BaseDirectory.Document, recursive: true });
    } else {
      externallyRemovedIds.delete(notebook.id);
    }
    if (!(await exists(imgDir, { baseDir: BaseDirectory.Document }))) {
      await mkdir(imgDir, { baseDir: BaseDirectory.Document, recursive: true });
    }

    const metadataPath = `${nbDir}/notebook.json`;
    if (await exists(metadataPath, { baseDir: BaseDirectory.Document })) {
      const existing = JSON.parse(new TextDecoder().decode(await readFile(metadataPath, { baseDir: BaseDirectory.Document }))) as Notebook;
      if (existing.id !== notebook.id) {
        throw new Error(`Refusing to overwrite another notebook in ${nbDir}`);
      }
    }
    const data = JSON.stringify(notebook, null, 2);
    const encoded = new TextEncoder().encode(data);
    await replaceDocumentFile(metadataPath, encoded);
    const previous = savedSnapshots.get(notebook.id);
    savedSnapshots.set(notebook.id, notebook);
    if (!previous || previous.updatedAt !== notebook.updatedAt || previous.trashedAt !== notebook.trashedAt) {
      notifyDriveWrite(notebook.id);
    }
    return true;
  } catch (err) {
    console.error(`[StorageService] Failed to save notebook "${notebook.name}" to disk:`, err);
    window.dispatchEvent(new CustomEvent('notebook-toast', {
      detail: `Could not save "${notebook.name}". Check disk access and make a backup.`,
    }));
    return false;
  }
}

/** Preserve the notebook and its assets in place while changing its visibility. */
export function allowNotebookWrites(id: string): void {
  trashedNotebookIds.delete(id);
}

export async function setNotebookTrashed(notebook: Notebook): Promise<boolean> {
  if (!isTauriEnvironment()) return true;
  const { id, trashedAt } = notebook;
  const change = metadataWriteQueue.then(async () => {
    const saved = await writeNotebookToDisk(notebook);
    if (saved) {
      if (trashedAt) trashedNotebookIds.add(id);
      else allowNotebookWrites(id);
    }
    return saved;
  });
  metadataWriteQueue = change.then(() => undefined, () => undefined);
  return change;
}

/**
 * Saves multiple notebooks to their respective ~/Documents/Notebook/<folder>/notebook.json files
 */
export async function saveNotebooksToDisk(notebooks: Notebook[]): Promise<boolean> {
  if (!isTauriEnvironment()) return false;

  // Enqueue the entire snapshot together, so another snapshot cannot insert
  // its writes between individual notebooks from this one.
  const results = await Promise.all(notebooks.map(saveNotebookToDisk));
  return results.every(Boolean);
}

/**
 * Loads all notebooks by scanning each subfolder notebook.json
 */
let pendingNotebookScan: Promise<Notebook[]> | null = null;

export function loadAllNotebooksFromDisk(): Promise<Notebook[]> {
  if (!pendingNotebookScan) {
    pendingNotebookScan = scanNotebooksFromDisk().finally(() => {
      pendingNotebookScan = null;
    });
  }
  return pendingNotebookScan;
}

async function readNotebookFromFolder(folderName: string): Promise<Notebook | null> {
  const nbMetaPath = `${ROOT_DIR}/${folderName}/notebook.json`;
  if (!(await exists(nbMetaPath, { baseDir: BaseDirectory.Document }))) {
    return null;
  }
  const bytes = await readFile(nbMetaPath, { baseDir: BaseDirectory.Document });
  const raw = new TextDecoder().decode(bytes);
  const nb = JSON.parse(raw) as Notebook;
  if (!nb || typeof nb.id !== 'string' || !nb.id || typeof nb.name !== 'string' ||
      !Array.isArray(nb.sections) || !nb.sections.every((section) =>
        section && typeof section.id === 'string' && typeof section.name === 'string' &&
        Array.isArray(section.elements) && section.elements.every((item) =>
          item && typeof item.id === 'string' && typeof item.type === 'string'
        )
      )) {
    throw new Error('Invalid notebook metadata');
  }
  // The directory we actually scanned is authoritative, including for
  // old notebooks whose display name has since changed.
  return { ...nb, folderName };
}

async function scanNotebooksFromDisk(): Promise<Notebook[]> {
  if (!isTauriEnvironment()) return [];

  try {
    if (!(await initDocumentsStorage())) throw new Error('Could not initialize notebook storage');
    await migrateLegacyStorageIfPresent();

    const entries = await readDir(ROOT_DIR, { baseDir: BaseDirectory.Document });
    const loadedNotebooks: Notebook[] = [];

    for (const entry of entries) {
      if (!entry.isDirectory || entry.name === 'images' || entry.name === 'audio' || isImportStagingDirectory(entry.name)) continue;

      try {
        const notebook = await readNotebookFromFolder(entry.name);
        if (notebook) loadedNotebooks.push(notebook);
      } catch (err) {
        throw new Error(`Failed to read notebook from ${entry.name}: ${String(err)}`);
      }
    }

    trashedNotebookIds.clear();
    externallyRemovedIds.clear();
    savedSnapshots.clear();
    for (const notebook of loadedNotebooks) {
      if (savedSnapshots.has(notebook.id)) throw new Error('Duplicate notebook IDs in Documents');
      savedSnapshots.set(notebook.id, notebook);
      deletedNotebookIds.delete(notebook.id);
      if (notebook.trashedAt) trashedNotebookIds.add(notebook.id);
    }
    if (loadedNotebooks.length > 0) {
      // Sort most recently updated first
      loadedNotebooks.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
      console.log(`[StorageService] Successfully loaded ${loadedNotebooks.length} notebooks from per-notebook folders`);
      return loadedNotebooks;
    }

    return [];
  } catch (err) {
    console.error('[StorageService] Failed to load notebooks from disk:', err);
    throw err;
  }
}

/** Backward compatibility alias for loadNotebooksFromDisk */
export const loadNotebooksFromDisk = loadAllNotebooksFromDisk;

export interface DiskFolderSyncResult {
  removedIds: string[];
  added: Notebook[];
}

let pendingFolderSync: Promise<DiskFolderSyncResult | null> | null = null;

/**
 * Reconciles the ~/Documents/Notebook directory against known notebooks so folders
 * removed or added back externally (e.g., via Finder) update the app live.
 */
export function syncNotebookFoldersFromDisk(
  knownNotebooks: ReadonlyArray<Notebook>
): Promise<DiskFolderSyncResult | null> {
  if (!isTauriEnvironment() || !metadataWritesEnabled || pendingNotebookScan) {
    return Promise.resolve(null);
  }
  if (!pendingFolderSync) {
    const sync = metadataWriteQueue
      .then(() => scanFolderChangesFromDisk(knownNotebooks))
      .finally(() => {
        if (pendingFolderSync === sync) pendingFolderSync = null;
      });
    metadataWriteQueue = sync.then(() => undefined, () => undefined);
    pendingFolderSync = sync;
  }
  return pendingFolderSync;
}

async function scanFolderChangesFromDisk(
  knownNotebooks: ReadonlyArray<Notebook>
): Promise<DiskFolderSyncResult | null> {
  if (!isTauriEnvironment() || !metadataWritesEnabled || pendingNotebookScan) return null;

  try {
    const rootPresent = await exists(ROOT_DIR, { baseDir: BaseDirectory.Document });
    const diskFolders = new Set<string>();
    if (rootPresent) {
      const entries = await readDir(ROOT_DIR, { baseDir: BaseDirectory.Document });
      for (const entry of entries) {
        if (!entry.isDirectory || entry.name === 'images' || entry.name === 'audio' || isImportStagingDirectory(entry.name)) {
          continue;
        }
        diskFolders.add(entry.name);
      }
    }

    const removedIds: string[] = [];
    const knownFolders = new Set<string>();
    const survivingIds = new Set<string>();

    for (const nb of knownNotebooks) {
      const folder = getNotebookFolderName(nb);
      if (!diskFolders.has(folder) && (savedSnapshots.has(nb.id) || externallyRemovedIds.has(nb.id))) {
        removedIds.push(nb.id);
      } else {
        knownFolders.add(folder);
        survivingIds.add(nb.id);
      }
    }

    for (const id of removedIds) {
      savedSnapshots.delete(id);
      trashedNotebookIds.delete(id);
      externallyRemovedIds.delete(id);
    }

    const added: Notebook[] = [];
    for (const folder of diskFolders) {
      if (knownFolders.has(folder)) continue;
      try {
        const notebook = await readNotebookFromFolder(folder);
        if (!notebook || survivingIds.has(notebook.id)) continue;
        survivingIds.add(notebook.id);
        savedSnapshots.set(notebook.id, notebook);
        deletedNotebookIds.delete(notebook.id);
        externallyRemovedIds.delete(notebook.id);
        if (notebook.trashedAt) trashedNotebookIds.add(notebook.id);
        else trashedNotebookIds.delete(notebook.id);
        added.push(notebook);
      } catch (err) {
        // Ignore transient partial copies or unrelated broken folders during live checks.
        console.warn(`[StorageService] Skipping unreadable notebook folder "${folder}":`, err);
      }
    }

    if (removedIds.length === 0 && added.length === 0) return null;
    added.sort((a, b) => (b.updatedAt || b.createdAt) - (a.updatedAt || a.createdAt));
    return { removedIds, added };
  } catch (err) {
    console.warn('[StorageService] Failed to check Documents/Notebook folders:', err);
    return null;
  }
}

/**
 * Deletes a notebook's directory from disk: ~/Documents/Notebook/<folder>/
 */
export async function deleteNotebookFromDisk(notebook: Notebook, { onlyIfTrashed = false } = {}): Promise<boolean> {
  if (!isTauriEnvironment()) return true;
  deletedNotebookIds.add(notebook.id);
  const deletion = metadataWriteQueue.then(() => removeNotebookDirectory(notebook, onlyIfTrashed));
  metadataWriteQueue = deletion.then(() => undefined, () => undefined);
  const deleted = await deletion;
  if (deleted) {
    savedSnapshots.delete(notebook.id);
    notifyDriveWrite(notebook.id, true);
  } else {
    deletedNotebookIds.delete(notebook.id);
    notifyDriveWrite(notebook.id);
  }
  return deleted;
}

async function removeNotebookDirectory(notebook: Notebook, onlyIfTrashed: boolean): Promise<boolean> {
  try {
    const folder = getNotebookFolderName(notebook);
    if (folder === '.' || folder === '..') throw new Error('Invalid notebook folder');
    const nbDir = `${ROOT_DIR}/${folder}`;
    if (await exists(nbDir, { baseDir: BaseDirectory.Document })) {
      const metadataPath = `${nbDir}/notebook.json`;
      if (!(await exists(metadataPath, { baseDir: BaseDirectory.Document }))) {
        throw new Error('Notebook metadata is missing; refusing to delete the directory');
      }
      const existing = JSON.parse(new TextDecoder().decode(await readFile(metadataPath, { baseDir: BaseDirectory.Document }))) as Notebook;
      if (existing.id !== notebook.id) {
        throw new Error('Notebook directory belongs to a different notebook');
      }
      if (onlyIfTrashed && !existing.trashedAt) {
        throw new Error('Notebook is no longer in Trash');
      }
      await journalDriveDeletion(notebook.id);
      await remove(nbDir, { baseDir: BaseDirectory.Document, recursive: true });
      console.log(`[StorageService] Deleted notebook directory ~/Documents/${nbDir}`);
    }
    return true;
  } catch (err) {
    console.warn(`[StorageService] Failed to delete notebook directory for "${notebook.name}":`, err);
    return false;
  }
}

function isImportStagingDirectory(name: string): boolean {
  if (/^\.notebook-sync-(?:stage|recovery)-[A-Za-z0-9_-]+$/.test(name)) return true;
  return name.startsWith(IMPORT_STAGE_PREFIX) &&
    /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(name.slice(IMPORT_STAGE_PREFIX.length));
}

/** Publish an archive only after all of its assets and metadata have been written. */
export function saveImportedNotebook(
  notebook: Notebook,
  assets: ReadonlyMap<string, Blob>,
  markdownNotes?: ReadonlyMap<string, string>,
  documents?: ReadonlyMap<string, Blob>
): Promise<void> {
  const save = metadataWriteQueue.then(async () => {
    if (!isTauriEnvironment() || !metadataWritesEnabled || !(await initDocumentsStorage())) {
      throw new Error('Notebook storage is unavailable.');
    }
    const baseDir = BaseDirectory.Document;
    const stagingFolder = IMPORT_STAGE_PREFIX + crypto.randomUUID();
    const stagingPath = `${ROOT_DIR}/${stagingFolder}`;
    const finalPath = `${ROOT_DIR}/${getNotebookFolderName(notebook)}`;
    await mkdir(stagingPath, { baseDir });
    try {
      for (const [key, blob] of assets) {
        if (!(await writeImageToDisk(key, blob, stagingFolder))) {
          throw new Error('Could not write the notebook images to Documents.');
        }
      }
      if (markdownNotes && markdownNotes.size > 0) {
        await writeStagingMarkdownNotes(stagingFolder, markdownNotes);
      }
      if (documents && documents.size > 0) {
        await writeStagingDocuments(stagingFolder, documents);
      }
      const data = new TextEncoder().encode(JSON.stringify(notebook, null, 2));
      await replaceDocumentFile(`${stagingPath}/notebook.json`, data);
      if (await exists(finalPath, { baseDir })) throw new Error('The notebook destination already exists.');
      await rename(stagingPath, finalPath, { oldPathBaseDir: baseDir, newPathBaseDir: baseDir });
      savedSnapshots.set(notebook.id, notebook);
      notifyDriveWrite(notebook.id);
    } catch (error) {
      await remove(stagingPath, { baseDir, recursive: true }).catch((cleanupError) => {
        console.warn('[StorageService] Could not remove an incomplete import:', cleanupError);
      });
      throw error;
    }
  });
  metadataWriteQueue = save.then(() => undefined, () => undefined);
  return save;
}

/**
 * Saves an image/PDF page blob to ~/Documents/Notebook/<folder>/images/<key>.jpg
 */
export async function saveImageToDisk(key: string, blob: Blob, notebookFolderName?: string, notebookId?: string): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  if (!metadataWritesEnabled || (notebookFolderName && !validFolderSegment(notebookFolderName))) return false;
  const save = metadataWriteQueue.then(async () => {
    if (
      notebookId &&
      (trashedNotebookIds.has(notebookId) ||
        deletedNotebookIds.has(notebookId) ||
        externallyRemovedIds.has(notebookId))
    ) {
      return false;
    }
    if (
      notebookId &&
      notebookFolderName &&
      savedSnapshots.has(notebookId) &&
      !(await exists(`${ROOT_DIR}/${notebookFolderName}`, { baseDir: BaseDirectory.Document }))
    ) {
      savedSnapshots.delete(notebookId);
      externallyRemovedIds.add(notebookId);
      window.dispatchEvent(new CustomEvent('notebook-disk-sync-needed'));
      return false;
    }
    return writeImageToDisk(key, blob, notebookFolderName).then(saved => {
      if (saved && notebookId) notifyDriveWrite(notebookId);
      return saved;
    });
  });
  metadataWriteQueue = save.then(() => undefined, () => undefined);
  return save;
}

async function writeImageToDisk(key: string, blob: Blob, notebookFolderName?: string): Promise<boolean> {
  try {
    await initDocumentsStorage();
    const safeName = assetFileName(key);
    const subdir = assetSubdir(key);

    let targetDir = `${ROOT_DIR}/${subdir}`;
    if (notebookFolderName) {
      targetDir = `${ROOT_DIR}/${notebookFolderName}/${subdir}`;
    }

    if (!(await exists(targetDir, { baseDir: BaseDirectory.Document }))) {
      await mkdir(targetDir, { baseDir: BaseDirectory.Document, recursive: true });
    }

    const targetPath = `${targetDir}/${safeName}`;
    const arrayBuffer = await blob.arrayBuffer();
    await replaceDocumentFile(targetPath, new Uint8Array(arrayBuffer));
    return true;
  } catch (err) {
    console.error(`[StorageService] Failed to save image ${key} to disk:`, err);
    return false;
  }
}

/**
 * Loads an image from ~/Documents/Notebook/<folder>/images/<key>.jpg
 * If notebookFolderName is not passed, searches all notebook folders.
 */
export async function loadImageFromDisk(key: string, notebookFolderName?: string): Promise<Blob | null> {
  if (!isTauriEnvironment()) return null;

  try {
    const safeName = assetFileName(key);
    const mimeType = assetMimeType(key);
    const subdir = assetSubdir(key);

    // 1. Direct path if notebook folder name provided
    if (notebookFolderName && validFolderSegment(notebookFolderName)) {
      const p = `${ROOT_DIR}/${notebookFolderName}/${subdir}/${safeName}`;
      if (await exists(p, { baseDir: BaseDirectory.Document })) {
        const bytes = await readFile(p, { baseDir: BaseDirectory.Document });
        return new Blob([bytes], { type: mimeType });
      }
    }

    // 2. Search across all notebook asset directories
    try {
      const entries = await readDir(ROOT_DIR, { baseDir: BaseDirectory.Document });
      for (const entry of entries) {
        if (!entry.isDirectory || entry.name === 'images' || entry.name === 'audio' || isImportStagingDirectory(entry.name)) continue;
        const candidatePath = `${ROOT_DIR}/${entry.name}/${subdir}/${safeName}`;
        if (await exists(candidatePath, { baseDir: BaseDirectory.Document })) {
          const bytes = await readFile(candidatePath, { baseDir: BaseDirectory.Document });
          return new Blob([bytes], { type: mimeType });
        }
      }
    } catch {
      // Ignored
    }

    // 3. Fallback to the legacy root asset dir
    const legacyPath = `${ROOT_DIR}/${subdir}/${safeName}`;
    if (await exists(legacyPath, { baseDir: BaseDirectory.Document })) {
      const bytes = await readFile(legacyPath, { baseDir: BaseDirectory.Document });
      return new Blob([bytes], { type: mimeType });
    }

    return null;
  } catch (err) {
    console.error(`[StorageService] Failed to load asset ${key} from disk:`, err);
    return null;
  }
}

/**
 * Deletes an image file from ~/Documents/Notebook/<folder>/images/<key>.jpg
 */
export async function deleteImageFromDisk(key: string, notebookFolderName?: string): Promise<void> {
  if (!isTauriEnvironment()) return;

  const op = metadataWriteQueue.then(async () => {
    try {
      const safeName = assetFileName(key);
      const subdir = assetSubdir(key);
      if (notebookFolderName && !validFolderSegment(notebookFolderName)) return;
      if (notebookFolderName) {
        const targetPath = `${ROOT_DIR}/${notebookFolderName}/${subdir}/${safeName}`;
        if (await exists(targetPath, { baseDir: BaseDirectory.Document })) {
          await remove(targetPath, { baseDir: BaseDirectory.Document });
        }
        return;
      }

      const legacyPath = `${ROOT_DIR}/${subdir}/${safeName}`;
      if (await exists(legacyPath, { baseDir: BaseDirectory.Document })) {
        await remove(legacyPath, { baseDir: BaseDirectory.Document });
      }
    } catch (err) {
      console.warn(`[StorageService] Failed to delete asset ${key} from disk:`, err);
    }
  });
  metadataWriteQueue = op.then(() => undefined, () => undefined);
  return op;
}

function validRelativeNotePath(fileName: string): boolean {
  return isValidCrossPlatformSegment(fileName) && /\.md$/i.test(fileName);
}

/**
 * Writes a single UTF-8 `.md` file atomically inside ~/Documents/Notebook/<folder>/notes/<fileName>.
 */
export async function saveMarkdownFileToDisk(
  notebookFolderName: string,
  fileName: string,
  content: string,
  notebookId?: string
): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  if (!metadataWritesEnabled || !validFolderSegment(notebookFolderName) || !validRelativeNotePath(fileName)) {
    return false;
  }
  const save = metadataWriteQueue.then(async () => {
    if (
      notebookId &&
      (trashedNotebookIds.has(notebookId) ||
        deletedNotebookIds.has(notebookId) ||
        externallyRemovedIds.has(notebookId))
    ) {
      return false;
    }
    const nbDir = `${ROOT_DIR}/${notebookFolderName}`;
    if (
      notebookId &&
      savedSnapshots.has(notebookId) &&
      !(await exists(nbDir, { baseDir: BaseDirectory.Document }))
    ) {
      savedSnapshots.delete(notebookId);
      externallyRemovedIds.add(notebookId);
      window.dispatchEvent(new CustomEvent('notebook-disk-sync-needed'));
      return false;
    }
    try {
      await initDocumentsStorage();
      const notesDir = `${nbDir}/notes`;
      if (!(await exists(notesDir, { baseDir: BaseDirectory.Document }))) {
        await mkdir(notesDir, { baseDir: BaseDirectory.Document, recursive: true });
      }
      await replaceDocumentFile(`${notesDir}/${fileName}`, new TextEncoder().encode(content));
      if (notebookId) notifyDriveWrite(notebookId);
      return true;
    } catch (err) {
      console.error(`[StorageService] Failed to save markdown "${fileName}" to disk:`, err);
      return false;
    }
  });
  metadataWriteQueue = save.then(() => undefined, () => undefined);
  return save;
}

/**
 * Reads a single UTF-8 `.md` file from ~/Documents/Notebook/<folder>/notes/<fileName>.
 * Returns `null` if the file does not yet exist.
 */
export async function loadMarkdownFileFromDisk(
  notebookFolderName: string,
  fileName: string
): Promise<string | null> {
  if (!isTauriEnvironment()) return null;
  if (!validFolderSegment(notebookFolderName) || !validRelativeNotePath(fileName)) return null;
  try {
    const path = `${ROOT_DIR}/${notebookFolderName}/notes/${fileName}`;
    if (!(await exists(path, { baseDir: BaseDirectory.Document }))) {
      return null;
    }
    const bytes = await readFile(path, { baseDir: BaseDirectory.Document });
    return new TextDecoder().decode(bytes);
  } catch (err) {
    console.warn(`[StorageService] Failed to load markdown "${fileName}" from disk:`, err);
    return null;
  }
}

/**
 * Deletes a single `.md` file from ~/Documents/Notebook/<folder>/notes/<fileName>.
 */
export async function deleteMarkdownFileFromDisk(
  notebookFolderName: string,
  fileName: string,
  notebookId?: string
): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  if (!validFolderSegment(notebookFolderName) || !validRelativeNotePath(fileName)) return false;
  const del = metadataWriteQueue.then(async () => {
    try {
      const path = `${ROOT_DIR}/${notebookFolderName}/notes/${fileName}`;
      if (await exists(path, { baseDir: BaseDirectory.Document })) {
        await remove(path, { baseDir: BaseDirectory.Document });
        if (notebookId) notifyDriveWrite(notebookId);
      }
      return true;
    } catch (err) {
      console.warn(`[StorageService] Failed to delete markdown "${fileName}" from disk:`, err);
      return false;
    }
  });
  metadataWriteQueue = del.then(() => undefined, () => undefined);
  return del;
}

/**
 * Renames a `.md` file inside ~/Documents/Notebook/<folder>/notes/.
 */
export async function renameMarkdownFileOnDisk(
  notebookFolderName: string,
  oldFileName: string,
  newFileName: string,
  notebookId?: string
): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  if (
    !validFolderSegment(notebookFolderName) ||
    !validRelativeNotePath(oldFileName) ||
    !validRelativeNotePath(newFileName) ||
    oldFileName === newFileName
  ) {
    return false;
  }
  const op = metadataWriteQueue.then(async () => {
    try {
      const baseDir = BaseDirectory.Document;
      const notesDir = `${ROOT_DIR}/${notebookFolderName}/notes`;
      const oldPath = `${notesDir}/${oldFileName}`;
      const newPath = `${notesDir}/${newFileName}`;
      const isCaseOnlyRename = oldFileName.toLowerCase() === newFileName.toLowerCase();
      if (!(await exists(oldPath, { baseDir }))) return true;
      if (!isCaseOnlyRename && (await exists(newPath, { baseDir }))) return false;
      if (isCaseOnlyRename) {
        const hopPath = `${notesDir}/.rename-${crypto.randomUUID()}.md`;
        await rename(oldPath, hopPath, { oldPathBaseDir: baseDir, newPathBaseDir: baseDir });
        await rename(hopPath, newPath, { oldPathBaseDir: baseDir, newPathBaseDir: baseDir });
      } else {
        await rename(oldPath, newPath, { oldPathBaseDir: baseDir, newPathBaseDir: baseDir });
      }
      if (notebookId) notifyDriveWrite(notebookId);
      return true;
    } catch (err) {
      console.warn(`[StorageService] Failed to rename markdown "${oldFileName}" -> "${newFileName}":`, err);
      return false;
    }
  });
  metadataWriteQueue = op.then(() => undefined, () => undefined);
  return op;
}

/**
 * Writes markdown notes map inside saveImportedNotebook staging folder.
 */
export async function writeStagingMarkdownNotes(
  stagingFolder: string,
  notes: ReadonlyMap<string, string>
): Promise<void> {
  if (!notes.size) return;
  const baseDir = BaseDirectory.Document;
  const notesDir = `${ROOT_DIR}/${stagingFolder}/notes`;
  if (!(await exists(notesDir, { baseDir }))) {
    await mkdir(notesDir, { baseDir, recursive: true });
  }
  const encoder = new TextEncoder();
  for (const [fileName, content] of notes) {
    if (!validRelativeNotePath(fileName)) continue;
    await replaceDocumentFile(`${notesDir}/${fileName}`, encoder.encode(content));
  }
}

function validRelativeDocPath(fileName: string): boolean {
  return isValidCrossPlatformSegment(fileName) && /\.(?:pdf|docx|pptx)$/i.test(fileName);
}

/**
 * Writes an unmodified original PDF/DOCX/PPTX file atomically to
 * ~/Documents/Notebook/<folder>/documents/<fileName>.
 */
export async function saveDocumentFileToDisk(
  notebookFolderName: string,
  fileName: string,
  bytes: Uint8Array,
  notebookId?: string
): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  if (!metadataWritesEnabled || !validFolderSegment(notebookFolderName) || !validRelativeDocPath(fileName)) {
    return false;
  }
  const save = metadataWriteQueue.then(async () => {
    if (
      notebookId &&
      (trashedNotebookIds.has(notebookId) ||
        deletedNotebookIds.has(notebookId) ||
        externallyRemovedIds.has(notebookId))
    ) {
      return false;
    }
    try {
      await initDocumentsStorage();
      const nbDir = `${ROOT_DIR}/${notebookFolderName}`;
      if (
        notebookId &&
        savedSnapshots.has(notebookId) &&
        !(await exists(nbDir, { baseDir: BaseDirectory.Document }))
      ) {
        externallyRemovedIds.add(notebookId);
        return false;
      }
      const docsDir = `${nbDir}/documents`;
      if (!(await exists(docsDir, { baseDir: BaseDirectory.Document }))) {
        await mkdir(docsDir, { baseDir: BaseDirectory.Document, recursive: true });
      }
      await replaceDocumentFile(`${docsDir}/${fileName}`, bytes);
      if (notebookId) notifyDriveWrite(notebookId);
      return true;
    } catch (err) {
      console.error(`[StorageService] Failed to save document "${fileName}" to disk:`, err);
      return false;
    }
  });
  metadataWriteQueue = save.then(() => undefined, () => undefined);
  return save;
}

/** Reads an unmodified original PDF/DOCX/PPTX file from disk. */
export async function loadDocumentFileFromDisk(
  notebookFolderName: string,
  fileName: string
): Promise<Uint8Array | null> {
  if (!isTauriEnvironment()) return null;
  if (!validFolderSegment(notebookFolderName) || !validRelativeDocPath(fileName)) return null;
  try {
    const path = `${ROOT_DIR}/${notebookFolderName}/documents/${fileName}`;
    if (!(await exists(path, { baseDir: BaseDirectory.Document }))) return null;
    return await readFile(path, { baseDir: BaseDirectory.Document });
  } catch (err) {
    console.warn(`[StorageService] Failed to load document "${fileName}" from disk:`, err);
    return null;
  }
}

/** Deletes an original document file from ~/Documents/Notebook/<folder>/documents/. */
export async function deleteDocumentFileFromDisk(
  notebookFolderName: string,
  fileName: string,
  notebookId?: string
): Promise<boolean> {
  if (!isTauriEnvironment()) return false;
  if (!validFolderSegment(notebookFolderName) || !validRelativeDocPath(fileName)) return false;
  const del = metadataWriteQueue.then(async () => {
    try {
      const path = `${ROOT_DIR}/${notebookFolderName}/documents/${fileName}`;
      if (await exists(path, { baseDir: BaseDirectory.Document })) {
        await remove(path, { baseDir: BaseDirectory.Document });
        if (notebookId) notifyDriveWrite(notebookId);
      }
      return true;
    } catch (err) {
      console.warn(`[StorageService] Failed to delete document "${fileName}" from disk:`, err);
      return false;
    }
  });
  metadataWriteQueue = del.then(() => undefined, () => undefined);
  return del;
}

/** Writes unmodified document files inside saveImportedNotebook staging folder. */
export async function writeStagingDocuments(
  stagingFolder: string,
  documents: ReadonlyMap<string, Blob>
): Promise<void> {
  if (!documents.size) return;
  const baseDir = BaseDirectory.Document;
  const docsDir = `${ROOT_DIR}/${stagingFolder}/documents`;
  if (!(await exists(docsDir, { baseDir }))) {
    await mkdir(docsDir, { baseDir, recursive: true });
  }
  for (const [fileName, blob] of documents) {
    if (!validRelativeDocPath(fileName)) continue;
    await replaceDocumentFile(`${docsDir}/${fileName}`, new Uint8Array(await blob.arrayBuffer()));
  }
}
