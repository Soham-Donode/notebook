import { invoke } from '@tauri-apps/api/core';
import { isTauriEnvironment, withExclusiveNotebookStorage } from './storageService';
import { flushNotebookStorage, useNotesStore } from '../store/useNotesStore';
import { isRecord, readCanvasElement } from '../utils/elementInput';
import { parseExternalUrl } from '../utils/resourceUrl';
import type { Notebook } from '../types';

export interface ConflictVersion {
  id: string;
  name: string;
  device: string;
  timestamp: number;
  sections: number;
  deleted: boolean;
}

export interface SyncConflict {
  object: string;
  name: string;
  local: boolean;
  revisions: ConflictVersion[];
}

interface Stage {
  id: string;
  object: string;
  copy: boolean;
  content?: { metadata: unknown };
}

export interface SyncStatus {
  configured: boolean;
  account?: { label: string };
  root?: string;
  approved?: boolean;
  paused?: boolean;
  automatic?: boolean;
  last_sync?: number;
  pending?: number;
  conflicts?: SyncConflict[];
  preview?: {
    local_notebooks: number;
    cloud_notebooks: number;
    upload_bytes: number;
    possible_conflicts: number;
  };
  error?: string;
  staged?: Stage;
}

const safeIdentifier = (value: unknown): value is string =>
  typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(value);

async function cleanStage(stage: Stage) {
  if (!stage.content) return { id: stage.id };
  const data = stage.content.metadata;
  if (!isRecord(data)) throw new Error('Invalid sync metadata');
  if (stage.object === '@workspace') return { id: stage.id };
  if (data.id !== stage.object || !Array.isArray(data.sections)) throw new Error('Invalid notebook');
  const ids = new Set<string>();
  for (const section of data.sections) {
    if (
      !isRecord(section) ||
      !safeIdentifier(section.id) ||
      ids.has(section.id) ||
      typeof section.name !== 'string' ||
      !Array.isArray(section.elements)
    )
      throw new Error('Invalid section');
    ids.add(section.id);
    section.elements = section.elements.map((item) => {
      const validated = readCanvasElement(item);
      if (!validated) throw new Error('Invalid canvas item');
      return validated;
    });
    if (
      section.a4Pages !== undefined &&
      (!Array.isArray(section.a4Pages) ||
        section.a4Pages.some((page) => !isRecord(page) || !safeIdentifier(page.id)))
    )
      throw new Error('Invalid A4 metadata');
    if (
      section.a4Config !== undefined &&
      (!isRecord(section.a4Config) || !isRecord(section.a4Config.marginMm))
    ) {
      throw new Error('Invalid A4 configuration');
    }
  }
  if (
    data.resources !== undefined &&
    (!Array.isArray(data.resources) ||
      data.resources.some(
        (resource) =>
          !isRecord(resource) ||
          !safeIdentifier(resource.id) ||
          typeof resource.url !== 'string' ||
          !parseExternalUrl(resource.url)
      ))
  )
    throw new Error('Invalid notebook resource');

  if (!stage.copy) return { id: stage.id, metadata: data };
  const { regenerateNotebookIds } = await import('../utils/notebookArchive');
  const { notebook, imageKeyMap } = regenerateNotebookIds(data as unknown as Notebook);
  notebook.name += ' (cloud copy)';
  delete notebook.trashedAt;
  return { id: stage.id, metadata: notebook, copyKeys: Object.fromEntries(imageKeyMap) };
}

export function readSyncStatus(): Promise<SyncStatus> {
  return isTauriEnvironment() ? invoke('drive_sync_status') : Promise.resolve({ configured: false });
}

export function performSyncAction(
  action: string,
  args?: { object: string; choice: string; revision: string }
) {
  return invoke<SyncStatus>('drive_sync_action', { action, ...args });
}

export function recordSyncWrite(object: string, deleted: boolean, intent = false) {
  return invoke<void>('drive_sync_dirty', { object, deleted, intent });
}

export function cancelDriveConnection() {
  return invoke<void>('drive_sync_cancel');
}

export async function applySyncStage(stage: Stage): Promise<SyncStatus> {
  let apply: Awaited<ReturnType<typeof cleanStage>>;
  try {
    apply = await cleanStage(stage);
  } catch {
    return performSyncAction('discard-stage');
  }
  if (document.querySelector('dialog[open]:not(.settings-dialog)')) return readSyncStatus();
  // The guard covers only the local commit. Downloading and hashing never
  // interrupt editing. Native code also compares the expected disk checksum.
  const dialog = document.createElement('dialog');
  dialog.className = 'app-sheet m-auto rounded-xl px-5 py-4 text-sm text-[var(--ui-ink)]';
  dialog.textContent = 'Updating your local notebooks…';
  dialog.addEventListener('cancel', (event) => event.preventDefault());
  document.body.appendChild(dialog);
  dialog.showModal();
  try {
    if (!(await flushNotebookStorage())) throw 'localStorage';
    return await withExclusiveNotebookStorage(async () => {
      const status = await invoke<SyncStatus>('drive_sync_action', { action: 'apply', apply });
      if (!status.error && !(await useNotesStore.getState().hydrateFromDisk(stage.object)))
        throw 'localStorage';
      return status;
    });
  } finally {
    dialog.close();
    dialog.remove();
  }
}
