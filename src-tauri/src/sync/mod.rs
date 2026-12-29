mod auth;
mod database;
mod engine;
mod google_drive;
mod local;
mod model;
mod provider;
#[cfg(test)]
mod tests;

use database::Database;
use engine::{Cycle, Resolution, Staged};
use google_drive::GoogleDrive;
use model::*;
use serde::Serialize;
use serde_json::Value;
use std::{
    collections::BTreeMap,
    path::PathBuf,
    sync::atomic::{AtomicBool, Ordering},
};
use tauri::{AppHandle, Manager, State};
use tauri_plugin_opener::OpenerExt;
use tokio::sync::Mutex;

#[derive(Default)]
pub struct SyncState {
    runtime: Mutex<Option<Runtime>>,
    cancel_auth: AtomicBool,
    last_status: std::sync::Mutex<Option<Value>>,
}

struct Runtime {
    db: Database,
    root: PathBuf,
    cache: PathBuf,
    client: reqwest::Client,
    app: AppHandle,
    access: Option<auth::Access>,
    local: local::LocalScan,
    stage: Option<(String, Staged)>,
    resolution: Option<Resolution>,
    error: Option<Error>,
    preview: Option<Preview>,
}

#[derive(Serialize)]
struct Status {
    configured: bool,
    account: Option<Account>,
    root: String,
    approved: bool,
    paused: bool,
    automatic: bool,
    last_sync: Option<u64>,
    pending: usize,
    conflicts: Vec<Conflict>,
    preview: Option<Preview>,
    error: Option<Error>,
    staged: Option<Staged>,
}

#[derive(serde::Deserialize)]
pub struct ApplyData {
    id: String,
    metadata: Option<Value>,
    copy_keys: Option<BTreeMap<String, String>>,
}

impl Runtime {
    fn setting_key() -> String {
        format!("account:{}", digest(auth::CLIENT_ID.as_bytes()))
    }
    fn account(&self) -> Result<Option<Account>> {
        self.db.setting(&Self::setting_key())
    }
    fn namespace(account: &Account) -> String {
        digest(format!("{}/{}", auth::CLIENT_ID, account.id).as_bytes())
    }

    fn status(&self) -> Result<Status> {
        let account = self.account()?;
        let (library, pending) = match &account {
            Some(account) => {
                let key = Self::namespace(account);
                (self.db.library(&key)?, self.db.pending(&key)?.len())
            }
            None => (Library::default(), 0),
        };
        Ok(Status {
            configured: auth::configured(),
            account,
            root: library.root,
            approved: library.approved,
            paused: library.paused,
            automatic: library.automatic,
            last_sync: library.last_sync,
            pending,
            conflicts: library.conflicts,
            preview: self.preview.clone(),
            error: self.error,
            staged: self.stage.as_ref().map(|(_, stage)| stage.clone()),
        })
    }

    async fn run_cycle(&mut self, force: bool, cancel: &AtomicBool) -> Result<bool> {
        if self.stage.is_some() {
            return Ok(false);
        }
        let account = self.account()?.ok_or(Error::Authentication)?;
        let namespace = Self::namespace(&account);
        let mut library = self.db.library(&namespace)?;
        if !force
            && (library.paused
                || !library.automatic
                || !library.approved
                || timestamp() < library.retry_at
                || library.attempts >= 8)
        {
            return Ok(false);
        }
        let device = match self.db.setting::<String>("device")? {
            Some(device) => device,
            None => {
                let device = id();
                self.db.set_setting("device", &device)?;
                device
            }
        };
        let root = self.root.clone();
        let mut scanner = std::mem::take(&mut self.local);
        let (scanner, snapshot) = tokio::task::spawn_blocking(move || {
            let res = scanner.scan(&root);
            (scanner, res)
        })
        .await
        .map_err(|_| Error::LocalStorage)?;
        self.local = scanner;
        let snapshot = snapshot?;
        let mut provider = GoogleDrive {
            client: &self.client,
            account: &account.id,
            access: &mut self.access,
            cancel,
            app: &self.app,
        };
        let mut cycle = Cycle {
            db: &self.db,
            provider: &mut provider,
            account: &namespace,
            device: &device,
            cache: &self.cache,
        };
        let outcome = cycle
            .run(&mut library, &snapshot, self.resolution.as_ref())
            .await;
        match outcome {
            Ok((preview, stage)) => {
                if library.approved {
                    self.preview = None;
                } else {
                    self.preview = Some(preview);
                }
                self.stage = stage.map(|stage| (namespace.clone(), stage));
                if self.stage.is_none() {
                    self.resolution = None;
                    if library.approved {
                        library.last_sync = Some(timestamp());
                    }
                    prune_cache(&self.cache);
                }
                library.attempts = 0;
                library.retry_at = 0;
                self.db.save(&namespace, &library)?;
                Ok(true)
            }
            Err(Error::Cancelled) => {
                self.resolution = None;
                Err(Error::Cancelled)
            }
            Err(error) => {
                // Do not commit a partially processed Changes page. Reload the
                // last durable state before recording retry metadata.
                let mut saved = self.db.library(&namespace)?;
                saved.attempts = saved.attempts.saturating_add(1);
                let jitter = uuid::Uuid::new_v4().as_bytes()[0] as u64 * 12;
                saved.retry_at = timestamp() + (5_000u64 << saved.attempts.min(7)) + jitter;
                if matches!(
                    error,
                    Error::MissingRoot
                        | Error::InvalidRemote
                        | Error::Authentication
                        | Error::Incompatible
                        | Error::DrivePermission
                ) {
                    saved.paused = true;
                }
                self.db.save(&namespace, &saved)?;
                self.resolution = None;
                Err(error)
            }
        }
    }

    fn apply(&mut self, input: ApplyData) -> Result<()> {
        let Some((namespace, staged)) = self.stage.as_ref() else {
            return Err(Error::LocalChanged);
        };
        if staged.id != input.id
            || self.account()?.as_ref().map(Self::namespace) != Some(namespace.clone())
        {
            return Err(Error::LocalChanged);
        }
        let (namespace, staged) = self.stage.take().ok_or(Error::LocalChanged)?;
        let mut library = self.db.library(&namespace)?;
        let snap = self.local.scan(&self.root)?;
        let old = snap.get(&staged.object);
        if checksum(old.map(|o| &o.content)) != staged.expected {
            self.resolution = None;
            return Err(Error::LocalChanged);
        }
        if staged.copy {
            let metadata = input.metadata.ok_or(Error::InvalidRemote)?;
            let copy_id = metadata["id"]
                .as_str()
                .filter(|id| safe_id(id) && !snap.contains_key(*id))
                .ok_or(Error::InvalidRemote)?
                .to_owned();
            let mut content = staged.content.ok_or(Error::InvalidRemote)?;
            let mut assets = BTreeMap::new();
            let names = input.copy_keys.ok_or(Error::InvalidRemote)?;
            if names.len() != content.assets.len() {
                return Err(Error::InvalidRemote);
            }
            for (old_key, asset) in content.assets {
                let key = names.get(&old_key).ok_or(Error::InvalidRemote)?;
                if assets.insert(key.clone(), asset).is_some() {
                    return Err(Error::InvalidRemote);
                }
            }
            content.assets = assets;
            content.metadata = metadata;
            local::apply(
                &self.root,
                &copy_id,
                None,
                Some(&content),
                &self.cache,
                None,
                None,
            )?;
            // The copy is durable before resolving the original. A process
            // exit here leaves the conflict open and both versions recoverable.
            if let Some(resolve) = self.resolution.as_mut() {
                resolve.choice = "local".to_owned();
            }
        } else {
            let sum = local::apply(
                &self.root,
                &staged.object,
                old,
                staged.content.as_ref(),
                &self.cache,
                input.metadata,
                staged.folder_name.as_deref(),
            )?;
            library.bases.insert(
                staged.object.clone(),
                Base {
                    checksum: sum,
                    heads: staged.heads,
                },
            );
            library.conflicts.retain(|c| c.object != staged.object);
            self.db.save(&namespace, &library)?;
            self.db
                .acknowledge(&namespace, &staged.object, staged.generation.as_deref())?;
            self.resolution = None;
        }
        Ok(())
    }
}

fn prune_cache(cache: &std::path::Path) {
    if let Ok(entries) = std::fs::read_dir(cache) {
        for entry in entries.flatten() {
            if entry.file_type().is_ok_and(|t| t.is_file()) {
                let _ = std::fs::remove_file(entry.path());
            }
        }
    }
}

fn runtime<'a>(app: &AppHandle, slot: &'a mut Option<Runtime>) -> Result<&'a mut Runtime> {
    if slot.is_none() {
        let data = app
            .path()
            .app_local_data_dir()
            .map_err(|err| {
                eprintln!("[DriveSync] Could not resolve app_local_data_dir: {err}");
                Error::LocalStorage
            })?
            .join("drive-sync");
        let cache = data.join("staging");
        std::fs::create_dir_all(&cache).map_err(|err| {
            eprintln!("[DriveSync] Could not create staging dir {}: {err}", cache.display());
            Error::LocalStorage
        })?;
        let root = app
            .path()
            .document_dir()
            .map_err(|err| {
                eprintln!("[DriveSync] Could not resolve document_dir: {err}");
                Error::LocalStorage
            })?
            .join("Notebook");
        let db = Database::new(&data).map_err(|err| {
            eprintln!("[DriveSync] Could not open sync database in {}: {err:?}", data.display());
            err
        })?;
        *slot = Some(Runtime {
            db,
            root,
            cache,
            client: auth::client()?,
            app: app.clone(),
            access: None,
            local: local::LocalScan::default(),
            stage: None,
            resolution: None,
            error: None,
            preview: None,
        });
    }
    slot.as_mut().ok_or(Error::LocalStorage)
}

#[tauri::command]
pub async fn drive_sync_status(app: AppHandle, state: State<'_, SyncState>) -> Result<Value> {
    if !auth::configured() {
        return Ok(serde_json::json!({"configured":false}));
    }
    let mut slot = match state.runtime.try_lock() {
        Ok(slot) => slot,
        Err(_) => {
            if let Some(cached) = state.last_status.lock().ok().and_then(|s| s.clone()) {
                return Ok(cached);
            }
            return Err(Error::Busy);
        }
    };
    let status = runtime(&app, &mut slot)
        .and_then(|sync| sync.status())
        .and_then(|status| serde_json::to_value(status).map_err(|_| Error::LocalStorage))?;
    if let Ok(mut cached) = state.last_status.lock() {
        *cached = Some(status.clone());
    }
    Ok(status)
}

#[tauri::command]
pub async fn drive_sync_cancel(state: State<'_, SyncState>) -> Result<()> {
    state.cancel_auth.store(true, Ordering::Release);
    Ok(())
}

#[tauri::command(async)]
pub fn drive_sync_dirty(
    app: AppHandle,
    object: String,
    deleted: bool,
    intent: bool,
) -> Result<()> {
    if !auth::configured() {
        return Ok(());
    }
    if !safe_id(&object) && object != WORKSPACE {
        return Err(Error::LocalStorage);
    }
    let dir = app
        .path()
        .app_local_data_dir()
        .map_err(|_| Error::LocalStorage)?
        .join("drive-sync");
    let db = Database::new(&dir)?;
    if let Some(account) = db.setting::<Account>(&Runtime::setting_key())? {
        db.queued(
            &Runtime::namespace(&account),
            &object,
            if intent {
                "delete-intent"
            } else if deleted {
                "delete"
            } else {
                "save"
            },
        )?;
    }
    Ok(())
}

#[tauri::command]
pub async fn drive_sync_action(
    app: AppHandle,
    state: State<'_, SyncState>,
    action: String,
    object: Option<String>,
    choice: Option<String>,
    revision: Option<String>,
    apply: Option<ApplyData>,
) -> Result<Value> {
    if !auth::configured() {
        return Err(Error::Configuration);
    }
    let mut slot = state.runtime.try_lock().map_err(|_| Error::Busy)?;
    let sync = runtime(&app, &mut slot)?;
    state.cancel_auth.store(false, Ordering::Release);
    match action.as_str() {
        "connect" | "reauthorize" => {
            let previous = sync.account()?;
            let (account, access) = auth::connect(
                &app,
                &sync.client,
                &state.cancel_auth,
                action == "reauthorize",
                previous.as_ref().map(|account| account.id.as_str()),
            )
            .await?;
            let namespace = Runtime::namespace(&account);
            let mut library = sync.db.library(&namespace)?;
            if previous
                .as_ref()
                .is_none_or(|previous| previous.id != account.id)
            {
                library.approved = false;
            }
            library.paused = false;
            library.automatic = true;
            sync.db.save(&namespace, &library)?;
            sync.db.set_setting(&Runtime::setting_key(), &account)?;
            sync.stage = None;
            sync.resolution = None;
            sync.preview = None;
            sync.access = Some(access);
            sync.error = sync.run_cycle(true, &state.cancel_auth).await.err();
        }
        "discard-stage" => {
            sync.stage = None;
            sync.resolution = None;
            sync.error = Some(Error::InvalidRemote);
        }
        "apply" => {
            sync.error = sync.apply(apply.ok_or(Error::LocalChanged)?).err();
        }
        "auto-cycle" | "cycle" => {
            if action == "cycle" {
                sync.error = sync.run_cycle(true, &state.cancel_auth).await.err();
            } else if sync.error.is_none_or(|e| {
                !matches!(
                    e,
                    Error::InvalidRemote
                        | Error::MissingRoot
                        | Error::Incompatible
                        | Error::Authentication
                        | Error::DrivePermission
                )
            }) {
                sync.error = match sync.run_cycle(false, &state.cancel_auth).await {
                    Ok(true) => None,
                    Ok(false) => sync.error,
                    Err(err) => Some(err),
                };
            }
        }
        "open-folder" => {
            let root = sync.status()?.root;
            if !safe_id(&root) {
                return Err(Error::MissingRoot);
            }
            app.opener()
                .open_url(
                    format!("https://drive.google.com/drive/folders/{root}"),
                    None::<&str>,
                )
                .map_err(|_| Error::Transfer)?;
        }
        "approve" | "pause" | "resume" | "automatic-on" | "automatic-off" | "disconnect"
        | "resolve" => {
            let account = sync.account()?.ok_or(Error::Authentication)?;
            let namespace = Runtime::namespace(&account);
            let mut library = sync.db.library(&namespace)?;
            match action.as_str() {
                "approve" => {
                    library.approved = true;
                    library.paused = false;
                }
                "pause" => library.paused = true,
                "resume" => {
                    library.paused = false;
                    library.attempts = 0;
                    library.retry_at = 0;
                }
                "automatic-on" => library.automatic = true,
                "automatic-off" => library.automatic = false,
                "disconnect" => {
                    // Always clear local session even if the OS keyring daemon is unavailable (e.g. minimal Linux WMs).
                    let _ = auth::forget(&account.id);
                    sync.db.remove_setting(&Runtime::setting_key())?;
                    sync.stage = None;
                    sync.resolution = None;
                    sync.preview = None;
                    sync.access = None;
                    sync.error = None;
                    prune_cache(&sync.cache);
                }
                "resolve" => {
                    sync.resolution = Some(Resolution {
                        object: object.ok_or(Error::ConflictChanged)?,
                        choice: choice.ok_or(Error::ConflictChanged)?,
                        revision: revision.ok_or(Error::ConflictChanged)?,
                    })
                }
                _ => unreachable!(),
            }
            if action != "disconnect" {
                sync.db.save(&namespace, &library)?;
            }
            if matches!(action.as_str(), "approve" | "resume" | "resolve") {
                sync.error = sync.run_cycle(true, &state.cancel_auth).await.err();
            }
        }
        _ => return Err(Error::Configuration),
    }
    let status = serde_json::to_value(sync.status()?).map_err(|_| Error::LocalStorage)?;
    if let Ok(mut cached) = state.last_status.lock() {
        *cached = Some(status.clone());
    }
    Ok(status)
}
