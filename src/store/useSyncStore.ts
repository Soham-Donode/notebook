import { useEffect } from 'react';
import { listen } from '@tauri-apps/api/event';
import { create } from 'zustand';
import { isTauriEnvironment } from '../services/storageService';
import {
  applySyncStage,
  cancelDriveConnection,
  performSyncAction,
  readSyncStatus,
  recordSyncWrite,
  type SyncStatus,
} from '../services/syncService';

export const useSyncStore = create<{
  status?: SyncStatus;
  busy?: string;
  error?: string;
  progress?: { label: string; done: number; total: number };
}>(() => ({}));

let active: Promise<void> | undefined;
let statusRequest: Promise<SyncStatus> | undefined;

export async function refreshSyncStatus(reportBusy = true): Promise<SyncStatus | undefined> {
  if (active) return useSyncStore.getState().status;
  statusRequest ??= readSyncStatus().finally(() => {
    statusRequest = undefined;
  });
  try {
    const status = await statusRequest;
    useSyncStore.setState((state) => ({
      status,
      error: active ? state.error : undefined,
    }));
    return status;
  } catch (error) {
    console.error('[DriveSync] Failed to read sync status:', error);
    const code = typeof error === 'string' ? error : 'transfer';
    if (code !== 'busy' || reportBusy) {
      useSyncStore.setState({ error: code });
    }
    return undefined;
  }
}

export function syncAction(action: string, args?: { object: string; choice: string; revision: string }) {
  if (active) return active;
  useSyncStore.setState({ busy: action, error: undefined, progress: undefined });
  active = (async () => {
    try {
      let status = await performSyncAction(action, args);
      // Apply one staged notebook at a time. Release the editor between
      // commits and never publish notebook metadata before its assets.
      if (
        ['cycle', 'auto-cycle', 'approve', 'resolve', 'resume', 'connect', 'reauthorize'].includes(action)
      ) {
        while (status.staged) {
          const previous = status.staged.id;
          useSyncStore.setState({ status: { ...status, staged: undefined } });
          status = await applySyncStage(status.staged);
          if (status.error || status.staged?.id === previous) break;
          status = await performSyncAction('cycle');
        }
      }
      useSyncStore.setState({ status });
    } catch (error) {
      useSyncStore.setState({ error: typeof error === 'string' ? error : 'transfer' });
    } finally {
      active = undefined;
      useSyncStore.setState({ busy: undefined, progress: undefined });
    }
  })();
  return active;
}

export function cancelConnect() {
  void cancelDriveConnection().catch(() => useSyncStore.setState({ error: 'transfer' }));
}

export function useDriveSync(ready: boolean) {
  useEffect(() => {
    if (!ready || !isTauriEnvironment()) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let lastStarted = 0;
    let mounted = true;
    const unlisten = listen<{ label: string; done: number; total: number }>(
      'notebook-drive-progress',
      (event) => {
        if (mounted && useSyncStore.getState().busy) useSyncStore.setState({ progress: event.payload });
      }
    ).catch(() => undefined);
    let writes = Promise.resolve();
    const cycle = () => {
      const { status } = useSyncStore.getState();
      if (
        !status?.account ||
        !status.approved ||
        !status.automatic ||
        status.paused ||
        document.visibilityState === 'hidden' ||
        active
      )
        return;
      lastStarted = Date.now();
      void syncAction('auto-cycle');
    };
    let retryTimer: ReturnType<typeof setTimeout> | undefined;
    let retries = 0;
    const loadStatus = () => {
      void refreshSyncStatus(retries >= 10).then((status) => {
        if (!mounted) return;
        if (status) {
          retries = 0;
          cycle();
        } else if (retries < 10 && !useSyncStore.getState().error) {
          retries++;
          retryTimer = setTimeout(loadStatus, 400);
        }
      });
    };
    loadStatus();
    const changed = (event: Event) => {
      if (!useSyncStore.getState().status?.account) return;
      const { object, deleted } = (event as CustomEvent<{ object: string; deleted: boolean }>).detail;
      writes = writes
        .then(() => recordSyncWrite(object, deleted))
        .then(() => {
          if (mounted)
            useSyncStore.setState((state) =>
              state.status
                ? {
                    status: { ...state.status, pending: Math.max(1, state.status.pending ?? 0) },
                  }
                : {}
            );
        })
        .catch((error) => {
          console.error('[DriveSync] Failed to record local change:', error);
          if (mounted) {
            useSyncStore.setState({ error: typeof error === 'string' ? error : 'localStorage' });
          }
        });
      clearTimeout(timer);
      timer = setTimeout(() => {
        void writes.then(cycle);
      }, 5000);
    };
    const deleting = (event: Event) => {
      if (!useSyncStore.getState().status?.account) return;
      const { object, waitUntil } = (
        event as CustomEvent<{
          object: string;
          waitUntil: (write: Promise<void>) => void;
        }>
      ).detail;
      writes = writes
        .then(() => recordSyncWrite(object, true, true))
        .catch((error) => {
          console.error('[DriveSync] Failed to record delete intent:', error);
          if (mounted) {
            useSyncStore.setState({ error: typeof error === 'string' ? error : 'localStorage' });
          }
        });
      waitUntil(writes);
    };
    const focus = () => {
      if (Date.now() - lastStarted > 10_000) cycle();
    };
    const interval = setInterval(cycle, 60_000);
    window.addEventListener('notebook-drive-local-write', changed);
    window.addEventListener('notebook-drive-delete-intent', deleting);
    window.addEventListener('focus', focus);
    window.addEventListener('online', focus);
    return () => {
      mounted = false;
      clearTimeout(timer);
      clearTimeout(retryTimer);
      clearInterval(interval);
      void unlisten.then((stop) => stop?.());
      window.removeEventListener('notebook-drive-local-write', changed);
      window.removeEventListener('notebook-drive-delete-intent', deleting);
      window.removeEventListener('focus', focus);
      window.removeEventListener('online', focus);
    };
  }, [ready]);
}
