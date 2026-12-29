import { useEffect, useState } from 'react';
import { ExternalLink, Loader2, Pause, Play, RotateCw } from '../Common/Icons';
import { isTauriEnvironment } from '../../services/storageService';
import { cancelConnect, refreshSyncStatus, syncAction, useSyncStore } from '../../store/useSyncStore';
import type { SyncConflict } from '../../services/syncService';

function GoogleDriveLogo({ size = 22 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={Math.round((size * 78) / 87.3)}
      viewBox="0 0 87.3 78"
      fill="none"
      aria-hidden="true"
    >
      <path
        d="M6.6 66.85l3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5z"
        fill="#0066DA"
      />
      <path
        d="M43.65 25L29.9 1.2c-1.35.8-2.5 1.9-3.3 3.3l-25.4 44A9.06 9.06 0 0 0 0 53h27.5z"
        fill="#00AC47"
      />
      <path
        d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H59.8l5.85 11.5z"
        fill="#EA4335"
      />
      <path d="M43.65 25L57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2z" fill="#00832D" />
      <path d="M59.8 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2z" fill="#2684FC" />
      <path
        d="M73.4 26.5l-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25l16.15 28h27.45c0-1.55-.4-3.1-1.2-4.5z"
        fill="#FFBA00"
      />
    </svg>
  );
}

const messages: Record<string, string> = {
  configuration: 'Configure a Google desktop OAuth client to enable Drive sync in this build.',
  credentials: 'Notebook could not access the system credential store. Unlock it and try again.',
  authentication:
    'Reconnect Google Drive to continue. If Google does not issue offline access, choose Reauthorize.',
  offline: 'Waiting for a connection to Google Drive. Your changes are saved locally.',
  rateLimited: 'Google Drive is limiting requests. Notebook will wait before retrying.',
  storageFull: 'Google Drive is full. Free up space, then select Sync now.',
  drivePermission: 'Google Drive denied access. Check the account permissions and reconnect.',
  missingRoot:
    'The Notebook folder is unavailable or more than one managed folder exists. Restore the original folder and retry.',
  invalidRemote:
    'Notebook detected missing, changed, or invalid cloud data. Check the Drive folder before retrying.',
  incompatible: 'This sync data requires a newer version of Notebook.',
  localStorage: 'Notebook could not read or save local data. Check available space and Documents access.',
  localChanged: 'A notebook changed while sync was running. Your local edit was preserved.',
  conflictChanged: 'This conflict changed since it was opened. Refresh sync before resolving it.',
  transfer: 'Google Drive did not finish the request. You can retry safely.',
  busy: 'Google Drive sync is busy. Try again in a moment.',
  cancelled: 'The Drive operation was cancelled or timed out.',
};

export function syncLabel(status = useSyncStore.getState().status, busy?: string) {
  if (busy === 'connect' || busy === 'reauthorize') return 'Connecting';
  if (busy) return 'Synchronizing';
  if (!status?.account) return 'Disconnected';
  if (status.error === 'authentication') return 'Authentication required';
  if (status.error === 'offline') return 'Offline';
  if (status.error === 'storageFull') return 'Storage full';
  if (status.error && status.error !== 'localChanged') return 'Sync error';
  if (!status.approved) return 'Preparing';
  if (status.paused) return 'Paused';
  if (status.conflicts?.length) return 'Conflict detected';
  if (status.pending) return 'Pending changes';
  return status.last_sync ? 'Synced' : 'Ready to sync';
}

export function SyncIndicator({ descriptionId }: { descriptionId: string }) {
  const status = useSyncStore((state) => state.status);
  const busy = useSyncStore((state) => state.busy);
  const label = status?.account ? syncLabel(status, busy) : null;
  const description = label ? `Google Drive sync: ${label}` : '';
  return (
    <>
      {label && (
        <span
          aria-hidden="true"
          className="sync-status ml-auto grid size-6 shrink-0 place-items-center"
          data-tone={statusTone(label)}
          title={description}
        >
          <span className="sync-status-dot" />
        </span>
      )}
      <span id={descriptionId} className="sr-only">{description}</span>
    </>
  );
}

const control =
  'app-control inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--ui-line)] bg-[var(--ui-fill)]/55 px-3 py-1.5 text-xs font-medium text-[var(--ui-ink)] hover:bg-[var(--ui-fill)] disabled:cursor-default disabled:opacity-45';

const primaryControl =
  'app-action inline-flex items-center justify-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold shadow-xs disabled:cursor-default disabled:opacity-50';

const quietControl =
  'app-control inline-flex items-center justify-center gap-1.5 rounded-md px-2 py-1.5 text-xs font-medium text-[var(--ui-muted)] hover:bg-[var(--ui-fill)] hover:text-[var(--ui-ink)] disabled:cursor-default disabled:opacity-45';

function statusTone(label: string): string {
  switch (label) {
    case 'Synced':
      return 'positive';
    case 'Offline':
    case 'Pending changes':
    case 'Conflict detected':
      return 'attention';
    case 'Authentication required':
    case 'Storage full':
    case 'Sync error':
      return 'error';
    case 'Synchronizing':
    case 'Connecting':
      return 'active';
    default:
      return 'neutral';
  }
}

function ConflictRow({ conflict, disabled }: { conflict: SyncConflict; disabled: boolean }) {
  const [review, setReview] = useState(false);
  const [selection, setSelection] = useState('');
  const version = conflict.revisions.find((r) => r.id === selection) ?? conflict.revisions[0];
  const resolve = (choice: string) => {
    if (version) void syncAction('resolve', { object: conflict.object, choice, revision: version.id });
  };
  return (
    <div className="rounded-lg border border-[var(--settings-divider)] bg-[var(--ui-surface)]/70 p-3 dark:bg-white/[0.03]">
      <div className="flex items-center justify-between gap-3 text-xs font-semibold text-[var(--ui-ink)]">
        <span className="truncate">{conflict.name}</span>
        {!review && (
          <button type="button" className={control} onClick={() => setReview(true)}>
            Review
          </button>
        )}
      </div>
      {review && version && (
        <div className="mt-2.5 space-y-2.5">
          <label className="flex flex-col gap-1 text-xs text-[var(--ui-muted)]">
            Cloud version
            <select
              className="app-control rounded-lg border border-[var(--ui-line)] bg-[var(--ui-fill)] px-2.5 py-1.5 text-xs text-[var(--ui-ink)]"
              value={version.id}
              onChange={(event) => setSelection(event.target.value)}
            >
              {conflict.revisions.map((row) => (
                <option key={row.id} value={row.id}>
                  {row.deleted ? 'Deleted' : row.name} · {new Date(row.timestamp).toLocaleString()}
                </option>
              ))}
            </select>
          </label>
          <p className="text-xs text-[var(--ui-muted)]">
            {version.deleted ? 'Deleted on another device' : `${version.sections} sections in this revision`}{' '}
            · Device {version.device.slice(0, 8)}
          </p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={control} disabled={disabled} onClick={() => resolve('local')}>
              Keep local
            </button>
            <button type="button" className={control} disabled={disabled} onClick={() => resolve('cloud')}>
              Keep cloud
            </button>
            {conflict.object !== '@workspace' && !version.deleted && (
              <button type="button" className={control} disabled={disabled} onClick={() => resolve('both')}>
                Keep both
              </button>
            )}
            <button type="button" className={control} onClick={() => setReview(false)}>
              Review later
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

export function SyncSettings() {
  const status = useSyncStore((state) => state.status);
  const busy = useSyncStore((state) => state.busy);
  const requestError = useSyncStore((state) => state.error);
  const progress = useSyncStore((state) => state.progress);
  const error = requestError ?? status?.error;
  const [confirm, setConfirm] = useState(false);
  const [review, setReview] = useState(false);
  useEffect(() => {
    if (!isTauriEnvironment()) return;
    const state = useSyncStore.getState();
    if (!state.status && !state.busy) void refreshSyncStatus();
  }, []);
  if (!isTauriEnvironment()) return null;

  const connected = Boolean(status?.account);
  const authorizing = busy === 'connect' || busy === 'reauthorize';
  const preview = status?.preview;
  const label = syncLabel(status, busy);
  const pending = status?.pending ?? 0;
  const lastSync = status?.last_sync ? new Date(status.last_sync) : undefined;
  const formattedSync = lastSync?.toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const progressPct = progress
    ? Math.max(0, Math.min(100, Math.round((progress.done / Math.max(1, progress.total)) * 100)))
    : 0;

  return (
    <section className="mt-5 border-t border-[var(--settings-divider)] pt-4" aria-labelledby="settings-cloud">
      <div className="settings-group-heading">
        <h3 className="settings-group-title" id="settings-cloud">
          Cloud Sync
        </h3>
      </div>

      <div className="cloud-sync-card">
        <div className="cloud-sync-account">
          <div className="cloud-sync-service" aria-hidden="true">
            <GoogleDriveLogo size={22} />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold leading-tight text-[var(--ui-ink)]">Google Drive</div>
            <p className="mt-0.5 truncate text-xs text-[var(--ui-muted)]" title={status?.account?.label}>
              {status?.account?.label ?? 'Sync your notebooks across devices'}
            </p>
          </div>
          {connected ? (
            <button
              type="button"
              className={quietControl}
              disabled={!status?.root || Boolean(busy)}
              aria-label="Open Drive folder"
              onClick={() => void syncAction('open-folder')}
            >
              <span>Open Drive</span>
              <ExternalLink size={13} />
            </button>
          ) : (
            <span role="status" className="shrink-0 text-xs text-[var(--ui-muted)]">
              {label}
            </span>
          )}
        </div>

        {connected && (
          <div className="cloud-sync-activity sync-status" data-tone={statusTone(label)}>
            <div className="min-w-0 flex-1">
              <div role="status" className="cloud-sync-state">
                <span className="sync-status-dot" aria-hidden="true" />
                {label}
              </div>
              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--ui-muted)]">
                {pending > 0 && (
                  <span className="tabular-nums">
                    {pending} {pending === 1 ? 'change' : 'changes'} waiting
                  </span>
                )}
                {pending > 0 && <span aria-hidden="true">·</span>}
                <span title={lastSync?.toLocaleString()}>
                  {formattedSync ? `Last synced ${formattedSync}` : 'Waiting for first sync'}
                </span>
              </div>
            </div>
            <button
              type="button"
              className={primaryControl}
              disabled={Boolean(busy)}
              onClick={() => void syncAction('cycle')}
            >
              <RotateCw size={13} className={busy && !authorizing ? 'motion-safe:animate-spin' : ''} />
              <span>{status?.approved ? 'Sync now' : 'Refresh preview'}</span>
            </button>
          </div>
        )}

        {busy && progress && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-xs text-[var(--ui-muted)]">
              <span className="truncate">{progress.label}</span>
              <span className="tabular-nums">{progressPct}%</span>
            </div>
            <div
              role="progressbar"
              aria-label={progress.label}
              aria-valuemin={0}
              aria-valuemax={progress.total}
              aria-valuenow={progress.done}
              className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--ui-fill)]"
            >
              <div
                className="h-full rounded-full bg-[var(--ui-accent)] transition-[width] duration-200"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        {error && (
          <p
            className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-3 py-2 text-xs leading-relaxed text-amber-800 dark:text-amber-200"
            role="status"
          >
            {messages[error] ?? messages.transfer}
          </p>
        )}

        {!connected && (
          <p className="text-xs leading-relaxed text-[var(--ui-muted)]">
            Optional. Notebook keeps a local copy and only accesses its own Drive files.
          </p>
        )}

        {status?.configured === false && (
          <p className="rounded-lg border border-[var(--settings-divider)] bg-[var(--ui-fill)] px-3 py-2 text-xs leading-relaxed text-[var(--ui-muted)]">
            {messages.configuration}
          </p>
        )}

        {(!connected || busy) && (
          <div className="flex flex-wrap items-center gap-2 pt-0.5">
            {!connected && (
              <button
                type="button"
                className={primaryControl}
                disabled={!status?.configured || Boolean(busy)}
                aria-label={error === 'authentication' ? 'Authorize offline access' : 'Connect Google Drive'}
                onClick={() => void syncAction(error === 'authentication' ? 'reauthorize' : 'connect')}
              >
                {authorizing ? (
                  <>
                    <Loader2 size={13} className="animate-spin" />
                    <span>Waiting for sign-in…</span>
                  </>
                ) : error === 'authentication' ? (
                  'Authorize offline access'
                ) : (
                  'Connect Google Drive'
                )}
              </button>
            )}
            {!status && error && !busy && (
              <button type="button" className={control} onClick={() => void refreshSyncStatus()}>
                Retry
              </button>
            )}
            {busy && (
              <button type="button" className={control} onClick={cancelConnect}>
                {authorizing ? 'Cancel connection' : 'Cancel sync'}
              </button>
            )}
          </div>
        )}

        {connected && !status?.approved && preview && (
          <div className="space-y-2 rounded-lg border border-[var(--settings-divider)] bg-[var(--ui-surface)]/70 p-3 text-xs dark:bg-white/[0.03]">
            <p className="font-semibold text-[var(--ui-ink)]">
              {preview.cloud_notebooks
                ? preview.local_notebooks
                  ? 'Merge libraries'
                  : 'Download your cloud library'
                : 'Upload your local library'}
            </p>
            <p className="text-[var(--ui-muted)]">
              {preview.local_notebooks} on this device · {preview.cloud_notebooks} in Drive ·{' '}
              {(preview.upload_bytes / 1024 ** 2).toFixed(1)} MB to check for upload
            </p>
            {preview.possible_conflicts > 0 && (
              <p className="text-amber-700 dark:text-amber-300">
                {preview.possible_conflicts} notebooks may need review. Both revisions will be kept.
              </p>
            )}
            <div className="pt-0.5">
              <button
                type="button"
                className={primaryControl}
                disabled={Boolean(busy)}
                onClick={() => void syncAction('approve')}
              >
                Begin synchronization
              </button>
            </div>
          </div>
        )}

        {connected && (
          <>
            {status?.approved && (
              <label className="cloud-sync-preference">
                <span className="min-w-0">
                  <span className="block text-xs font-semibold text-[var(--ui-ink)]">Automatic sync</span>
                  <span className="mt-0.5 block text-[11px] text-[var(--ui-muted)]">
                    Sync local changes while Notebook is open.
                  </span>
                </span>
                <span className="settings-switch">
                  <input
                    type="checkbox"
                    role="switch"
                    aria-label="Sync automatically"
                    checked={Boolean(status.automatic)}
                    disabled={Boolean(busy)}
                    onChange={(event) =>
                      void syncAction(event.target.checked ? 'automatic-on' : 'automatic-off')
                    }
                  />
                  <span aria-hidden="true" />
                </span>
              </label>
            )}

            <div className="cloud-sync-actions">
              {status?.approved && (
                <button
                  type="button"
                  className={quietControl}
                  disabled={Boolean(busy)}
                  onClick={() => void syncAction(status.paused ? 'resume' : 'pause')}
                >
                  {status.paused ? <Play size={13} /> : <Pause size={13} />}
                  <span>{status.paused ? 'Resume sync' : 'Pause sync'}</span>
                </button>
              )}
              {error === 'authentication' && (
                <button
                  type="button"
                  className={control}
                  disabled={Boolean(busy)}
                  onClick={() => void syncAction('reauthorize')}
                >
                  Reauthorize
                </button>
              )}
              {!!status?.conflicts?.length && (
                <button
                  type="button"
                  className={control}
                  aria-expanded={review}
                  onClick={() => setReview(!review)}
                >
                  Manage conflicts ({status.conflicts.length})
                </button>
              )}
              <button
                type="button"
                className={`${quietControl} cloud-sync-disconnect`}
                disabled={Boolean(busy)}
                aria-expanded={confirm}
                onClick={() => setConfirm(!confirm)}
              >
                Disconnect
              </button>
            </div>

            {confirm && (
              <div className="space-y-2.5 rounded-lg border border-red-500/20 bg-red-500/[0.07] p-3 text-xs">
                <p className="leading-relaxed text-[var(--ui-ink)]">
                  Disconnect this device? Your local and Drive notebooks will be kept. Other devices stay
                  connected.
                </p>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    className="app-control inline-flex items-center justify-center rounded-lg bg-red-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-45"
                    disabled={Boolean(busy)}
                    onClick={() => {
                      setConfirm(false);
                      void syncAction('disconnect');
                    }}
                  >
                    Disconnect this device
                  </button>
                  <button type="button" className={control} onClick={() => setConfirm(false)}>
                    Cancel
                  </button>
                </div>
              </div>
            )}

            {review &&
              status?.conflicts?.map((conflict) => (
                <ConflictRow key={conflict.object} conflict={conflict} disabled={Boolean(busy)} />
              ))}
          </>
        )}
      </div>
    </section>
  );
}
