use super::{
    database::Database,
    engine::{Cycle, Resolution, Staged},
    local,
    model::*,
    provider::{Provider, Source, UploadMeta},
};
use serde_json::{json, Value};
use std::{
    collections::BTreeMap,
    fs,
    future::Future,
    path::{Path, PathBuf},
};

#[derive(Default)]
struct FakeDrive {
    files: BTreeMap<String, (RemoteFile, Vec<u8>)>,
    uploads: usize,
    allocations: usize,
    offline: bool,
    lost_response: bool,
    missing_root: bool,
    frozen: Option<BTreeMap<String, RemoteFile>>,
}
impl Provider for FakeDrive {
    async fn root(&mut self, _: &str, _: Option<&str>) -> Result<Option<String>> {
        if self.missing_root {
            return Err(Error::MissingRoot);
        }
        if self.offline {
            return Err(Error::Offline);
        }
        Ok(Some("root".into()))
    }
    async fn allocate(&mut self) -> Result<String> {
        self.allocations += 1;
        Ok(format!("remote-{}", self.allocations))
    }
    async fn changes(
        &mut self,
        _: &str,
        _: Option<&str>,
        files: &mut BTreeMap<String, RemoteFile>,
    ) -> Result<String> {
        *files = self.frozen.clone().unwrap_or_else(|| {
            self.files
                .iter()
                .map(|(id, (file, _))| (id.clone(), file.clone()))
                .collect()
        });
        Ok("next".into())
    }
    async fn ensure_folder(
        &mut self,
        id: &str,
        parent_id: &str,
        name: &str,
        kind: &str,
        key: &str,
        sub: &str,
        existing: Option<&RemoteFile>,
    ) -> Result<RemoteFile> {
        let folder_id = existing.map(|f| f.id.as_str()).unwrap_or(id);
        let file = RemoteFile {
            id: folder_id.into(),
            kind: kind.into(),
            key: key.into(),
            name: name.into(),
            parent_id: parent_id.into(),
            sub: sub.into(),
            size: 0,
            hash: None,
            rev: String::new(),
            parent_rev: String::new(),
            checksum: String::new(),
            device: String::new(),
            timestamp: 0,
            deleted: false,
            trashed: false,
        };
        self.files.insert(folder_id.into(), (file.clone(), Vec::new()));
        Ok(file)
    }
    async fn trash(&mut self, id: &str, trashed: bool) -> Result<()> {
        if let Some((file, _)) = self.files.get_mut(id) {
            file.trashed = trashed;
        }
        Ok(())
    }
    async fn upload(
        &mut self,
        meta: &UploadMeta<'_>,
        source: Source<'_>,
        asset: &Asset,
    ) -> Result<RemoteFile> {
        if !meta.existing {
            if let Some((file, _)) = self.files.get(meta.id) {
                if file.hash.as_deref() == Some(&asset.hash)
                    && file.deleted == meta.deleted
                    && file.rev == meta.rev
                {
                    return Ok(file.clone());
                }
            }
        }
        let bytes = match source {
            Source::Bytes(b) => b.to_vec(),
            Source::File(p) => fs::read(p)?,
        };
        assert_eq!(digest(&bytes), asset.hash);
        let file = RemoteFile {
            id: meta.id.into(),
            kind: meta.kind.into(),
            key: meta.key.into(),
            name: meta.name.into(),
            parent_id: meta.parent_id.into(),
            sub: meta.sub.into(),
            hash: Some(asset.hash.clone()),
            size: asset.size,
            rev: meta.rev.into(),
            parent_rev: meta.parent_rev.into(),
            checksum: meta.checksum.into(),
            device: meta.device.into(),
            timestamp: meta.timestamp,
            deleted: meta.deleted,
            trashed: false,
        };
        self.files.insert(meta.id.into(), (file.clone(), bytes));
        self.uploads += 1;
        if self.lost_response {
            self.lost_response = false;
            return Err(Error::Offline);
        }
        Ok(file)
    }
    async fn metadata(&mut self, file: &RemoteFile) -> Result<Vec<u8>> {
        let data = self.files[&file.id].1.clone();
        if file.hash.as_deref() != Some(&digest(&data)) {
            return Err(Error::InvalidRemote);
        }
        Ok(data)
    }
    async fn download(&mut self, file: &RemoteFile, asset: &Asset, cache: &Path) -> Result<()> {
        let bytes = &self.files[&file.id].1;
        if digest(bytes) != asset.hash {
            return Err(Error::InvalidRemote);
        }
        fs::write(cache.join(&asset.hash), bytes)?;
        Ok(())
    }
}

struct Device {
    _temp: tempfile::TempDir,
    root: PathBuf,
    cache: PathBuf,
    db: Database,
    library: Library,
    name: String,
}
impl Device {
    fn new(name: &str) -> Self {
        let temp = tempfile::tempdir().unwrap();
        let root = temp.path().join("Notebook");
        let cache = temp.path().join("cache");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&cache).unwrap();
        Self {
            db: Database::new(temp.path()).unwrap(),
            _temp: temp,
            root,
            cache,
            library: Library {
                approved: true,
                ..Default::default()
            },
            name: name.into(),
        }
    }
    fn write(&self, data: &Value) {
        let folder = self.root.join(data["id"].as_str().unwrap());
        fs::create_dir_all(folder.join("images")).unwrap();
        fs::write(
            folder.join("notebook.json"),
            serde_json::to_vec(&data).unwrap(),
        )
        .unwrap();
    }
    fn snapshot(&self) -> local::Snapshot {
        local::LocalScan::default().scan(&self.root).unwrap()
    }
    fn request(
        &mut self,
        drive: &mut FakeDrive,
        resolve: Option<&Resolution>,
    ) -> Result<(Preview, Option<Staged>)> {
        let snap = self.snapshot();
        block(
            Cycle {
                db: &self.db,
                provider: drive,
                account: "account-a",
                device: &self.name,
                cache: &self.cache,
            }
            .run(&mut self.library, &snap, resolve),
        )
    }
    fn cycle(&mut self, drive: &mut FakeDrive) -> Result<()> {
        let (_, stage) = self.request(drive, None)?;
        if let Some(stage) = stage {
            self.apply(stage)?;
        }
        Ok(())
    }
    fn apply(&mut self, stage: Staged) -> Result<()> {
        let snap = self.snapshot();
        let old = snap.get(&stage.object);
        assert_eq!(checksum(old.map(|o| &o.content)), stage.expected);
        let sum = local::apply(
            &self.root,
            &stage.object,
            old,
            stage.content.as_ref(),
            &self.cache,
            None,
            stage.folder_name.as_deref(),
        )?;
        self.library.bases.insert(
            stage.object,
            Base {
                checksum: sum,
                heads: stage.heads,
            },
        );
        Ok(())
    }
}

fn block<T>(work: impl Future<Output = T>) -> T {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()
        .unwrap()
        .block_on(work)
}

fn notebook(id: &str, name: &str) -> Value {
    json!({"id":id,"name":name,"updatedAt":1,"createdAt":1,
    "sections":[{"id":"section","name":"Section","viewport":{"x":0,"y":0,"zoom":1},"elements":[
        {"id":"text","type":"text","x":0,"y":0,"content":"<p><a href=\"notebook://section/section/text\">Link</a></p>"}
    ]}]})
}

#[test]
fn incremental_round_trip_preserves_pdf_sidecars_a4_links_and_local_viewport() {
    let mut drive = FakeDrive::default();
    let mut a = Device::new("device-a");
    let mut b = Device::new("device-b");
    let mut doc = notebook("research", "Research");
    doc["sections"][0]["kind"] = json!("a4-pages");
    doc["sections"][0]["a4Pages"] = json!([{"id":"p-one","pageStyle":"ruled"}]);
    doc["sections"][0]["elements"]
        .as_array_mut()
        .unwrap()
        .push(json!({
            "id":"page","type":"pdf-page","imageKey":"page:docs:1","textKey":"pdftext:docs:1"
        }));
    a.write(&doc);
    fs::write(
        a.root.join("research/images/page_docs_1.jpg"),
        b"synthetic image",
    )
    .unwrap();
    fs::write(
        a.root.join("research/images/pdftext_docs_1.json"),
        b"synthetic text layer",
    )
    .unwrap();
    a.library.approved = false;
    let (preview, staged) = a.request(&mut drive, None).unwrap();
    assert_eq!(preview.local_notebooks, 1);
    assert!(preview.upload_bytes > 50 && staged.is_none() && drive.files.is_empty());
    a.library.approved = true;
    a.cycle(&mut drive).unwrap();
    assert_eq!(drive.uploads, 3);
    // Verify Drive stores the exact local folder layout (Notebook/<folder>/notebook.json & images/).
    let nb_dir = drive
        .files
        .values()
        .find(|(f, _)| f.kind == "notebook-dir" && f.key == "research")
        .unwrap()
        .0
        .clone();
    assert_eq!(nb_dir.parent_id, "root");
    assert_eq!(nb_dir.name, "research");
    let img_dir = drive
        .files
        .values()
        .find(|(f, _)| f.kind == "asset-dir" && f.key == "research" && f.sub == "images")
        .unwrap()
        .0
        .clone();
    assert_eq!(img_dir.parent_id, nb_dir.id);
    let nb_file = drive
        .files
        .values()
        .find(|(f, _)| f.kind == "notebook" && f.key == "research")
        .unwrap();
    assert_eq!(nb_file.0.parent_id, nb_dir.id);
    assert_eq!(nb_file.0.name, "notebook.json");
    let parsed: Value = serde_json::from_slice(&nb_file.1).unwrap();
    assert_eq!(parsed["id"], "research");
    assert!(drive.files.values().any(|(f, _)| f.kind == "asset"
        && f.parent_id == img_dir.id
        && f.name == "page_docs_1.jpg"));
    assert!(drive.files.values().any(|(f, _)| f.kind == "asset"
        && f.parent_id == img_dir.id
        && f.name == "pdftext_docs_1.json"));
    b.cycle(&mut drive).unwrap();
    assert_eq!(
        a.snapshot()["research"].content,
        b.snapshot()["research"].content
    );
    doc["sections"][0]["viewport"] = json!({"x":300,"y":100,"zoom":2});
    doc["updatedAt"] = json!(29);
    a.write(&doc);
    a.cycle(&mut drive).unwrap();
    assert_eq!(drive.uploads, 3);
    doc["name"] = json!("Renamed");
    doc["folderId"] = json!("folder-a");
    doc["trashedAt"] = json!(90);
    a.write(&doc);
    a.cycle(&mut drive).unwrap();
    b.cycle(&mut drive).unwrap();
    assert_eq!(drive.uploads, 4);
    assert_eq!(b.snapshot()["research"].original["trashedAt"], 90);
    doc.as_object_mut().unwrap().remove("trashedAt");
    a.write(&doc);
    a.cycle(&mut drive).unwrap();
    b.cycle(&mut drive).unwrap();
    assert!(b.snapshot()["research"].original["trashedAt"].is_null());
    assert_eq!(
        b.snapshot()["research"].original["sections"][0]["viewport"]["zoom"],
        1
    );
    assert_eq!(drive.uploads, 5);
}

#[test]
fn first_merge_and_concurrent_revisions_keep_each_branch() {
    let mut drive = FakeDrive::default();
    let mut a = Device::new("device-a");
    let mut b = Device::new("device-b");
    let mut doc = notebook("shared", "Original");
    a.write(&doc);
    b.write(&notebook("different", "Other"));
    a.cycle(&mut drive).unwrap();
    b.cycle(&mut drive).unwrap();
    a.cycle(&mut drive).unwrap();
    assert!(a.snapshot().contains_key("different"));
    assert!(b.snapshot().contains_key("shared"));
    let frozen = drive
        .files
        .iter()
        .map(|(id, (file, _))| (id.clone(), file.clone()))
        .collect();
    drive.frozen = Some(frozen);
    doc["name"] = json!("Device A");
    a.write(&doc);
    let local_b = b.snapshot()["shared"].clone();
    doc["name"] = json!("Device B");
    fs::write(
        local_b.folder.join("notebook.json"),
        serde_json::to_vec(&doc).unwrap(),
    )
    .unwrap();
    b.cycle(&mut drive).unwrap();
    drive.frozen = None;
    a.cycle(&mut drive).unwrap();
    assert_eq!(a.library.conflicts.len(), 1);
    assert_eq!(a.library.conflicts[0].revisions.len(), 1);
    let conflict = a.library.conflicts[0].clone();
    let cloud = &conflict.revisions[0];
    assert_eq!(cloud.name, "Device B");
    let (_, staged) = a
        .request(
            &mut drive,
            Some(&Resolution {
                object: "shared".into(),
                choice: "cloud".into(),
                revision: cloud.id.clone(),
            }),
        )
        .unwrap();
    a.apply(staged.unwrap()).unwrap();
    assert_eq!(a.snapshot()["shared"].content.metadata["name"], "Device B");
}

#[test]
fn offline_retry_missing_root_and_deletion_conflict_do_not_overwrite_local() {
    let mut drive = FakeDrive::default();
    let mut a = Device::new("device-a");
    let mut b = Device::new("device-b");
    a.write(&notebook("shared", "Initial"));
    drive.lost_response = true;
    assert!(matches!(a.cycle(&mut drive), Err(Error::Offline)));
    a.library = a.db.library("account-a").unwrap();
    a.cycle(&mut drive).unwrap();
    assert_eq!(
        drive
            .files
            .values()
            .filter(|(f, _)| f.kind == "notebook" && f.key == "shared")
            .count(),
        1
    );
    b.cycle(&mut drive).unwrap();
    fs::remove_dir_all(&a.snapshot()["shared"].folder).unwrap();
    a.db.queued("account-a", "shared", "delete").unwrap();
    a.cycle(&mut drive).unwrap();
    let path = b.snapshot()["shared"].folder.join("notebook.json");
    fs::write(
        &path,
        serde_json::to_vec(&notebook("shared", "Offline edit")).unwrap(),
    )
    .unwrap();
    drive.offline = true;
    assert!(matches!(b.cycle(&mut drive), Err(Error::Offline)));
    drive.offline = false;
    drive.missing_root = true;
    assert!(matches!(b.cycle(&mut drive), Err(Error::MissingRoot)));
    drive.missing_root = false;
    b.cycle(&mut drive).unwrap();
    assert_eq!(b.library.conflicts[0].name, "Offline edit");
    assert_eq!(b.library.conflicts[0].revisions[0].name, "Deleted notebook");
    assert!(path.exists());
    assert!(a.db.pending("account-b").unwrap().is_empty());
}

#[test]
fn downloaded_revision_and_attachment_corruption_are_rejected_before_publish() {
    let mut drive = FakeDrive::default();
    let mut a = Device::new("device-a");
    let mut b = Device::new("device-b");
    a.write(&notebook("research", "Research"));
    a.cycle(&mut drive).unwrap();
    drive
        .files
        .values_mut()
        .find(|(f, _)| f.kind == "notebook")
        .unwrap()
        .1[0] = b'x';
    assert!(matches!(b.cycle(&mut drive), Err(Error::InvalidRemote)));
    assert_eq!(b.snapshot().len(), 1);
    assert!(local::asset_path("img:../../malicious").is_err());
    assert!(local::asset_path("img:a.b").is_err());
    let mut bad = BTreeMap::new();
    bad.insert(
        "img:photo".into(),
        Asset {
            hash: digest(b"bytes"),
            size: 5,
        },
    );
    let mut doc = notebook("research", "Research");
    doc["sections"][0]["elements"]
        .as_array_mut()
        .unwrap()
        .push(json!({"id":"image","type":"image","imageKey":"img:photo"}));
    fs::write(b.cache.join(digest(b"bytes")), b"wrong").unwrap();
    assert!(local::apply(
        &b.root,
        "research",
        None,
        Some(&Content {
            metadata: doc,
            assets: bad
        }),
        &b.cache,
        None,
        None,
    )
    .is_err());
    assert_eq!(b.snapshot().len(), 1);
}

#[test]
fn queue_acknowledgment_never_loses_a_newer_delete_or_crosses_accounts() {
    let device = Device::new("device");
    device.db.queued("account-a", "shared", "save").unwrap();
    let queue = device.db.pending("account-a").unwrap();
    device.db.queued("account-a", "shared", "delete").unwrap();
    device.db.queued("account-b", "shared", "save").unwrap();
    device
        .db
        .acknowledge("account-a", "shared", Some(&queue[0].1 .1))
        .unwrap();
    let latest = device.db.pending("account-a").unwrap();
    assert_eq!(latest[0].1 .0, "delete");
    device
        .db
        .acknowledge("account-a", "shared", Some(&latest[0].1 .1))
        .unwrap();
    assert!(device.db.pending("account-a").unwrap().is_empty());
    assert_eq!(device.db.pending("account-b").unwrap().len(), 1);
}

#[test]
fn cloud_tombstone_moves_local_data_out_of_the_active_library() {
    let mut drive = FakeDrive::default();
    let mut a = Device::new("device-a");
    let mut b = Device::new("device-b");
    a.write(&notebook("shared", "Research"));
    a.cycle(&mut drive).unwrap();
    b.cycle(&mut drive).unwrap();
    let last = a.snapshot()["shared"].folder.clone();
    fs::remove_dir_all(last).unwrap();
    a.db.queued("account-a", "shared", "delete").unwrap();
    a.cycle(&mut drive).unwrap();
    b.cycle(&mut drive).unwrap();
    assert!(!b.snapshot().contains_key("shared"));
    assert!(fs::read_dir(&b.root).unwrap().flatten().any(|entry| entry
        .file_name()
        .to_string_lossy()
        .starts_with(".notebook-sync-recovery-")));
    // Verify trashing a v2 notebook marks the remote notebook.json deleted and hides its folder.
    assert!(drive
        .files
        .values()
        .any(|(f, _)| f.kind == "notebook-dir" && f.key == "shared" && f.trashed));
    assert!(drive
        .files
        .values()
        .any(|(f, _)| f.kind == "notebook" && f.key == "shared" && f.deleted));
    b.cycle(&mut drive).unwrap();
    assert_eq!(drive.uploads, 2);
}

#[test]
fn disconnected_null_account_setting_reads_as_none_and_can_be_removed() {
    let device = Device::new("device");
    let account = Account {
        id: "acct-1".into(),
        label: "user@example.com".into(),
    };
    device.db.set_setting("account:test", &account).unwrap();
    assert_eq!(
        device.db.setting::<Account>("account:test").unwrap(),
        Some(account)
    );

    // Simulate legacy disconnect rows that stored JSON "null".
    device
        .db
        .set_setting("account:test", &Option::<Account>::None)
        .unwrap();
    assert_eq!(device.db.setting::<Account>("account:test").unwrap(), None);

    device.db.remove_setting("account:test").unwrap();
    assert_eq!(device.db.setting::<Account>("account:test").unwrap(), None);
}

#[test]
fn database_upgrade_from_v1_resets_layout_state_and_keeps_account() {
    let temp = tempfile::tempdir().unwrap();
    let db_path = temp.path().join("drive-sync.sqlite3");
    {
        let conn = rusqlite::Connection::open(&db_path).unwrap();
        conn.execute_batch(
            "CREATE TABLE settings(key TEXT PRIMARY KEY, data TEXT NOT NULL);
             CREATE TABLE libraries(account TEXT PRIMARY KEY, data TEXT NOT NULL);
             CREATE TABLE operations(account TEXT NOT NULL, key TEXT NOT NULL, remote_id TEXT NOT NULL, PRIMARY KEY(account,key));
             CREATE TABLE revisions(account TEXT NOT NULL, file TEXT NOT NULL, data TEXT NOT NULL, PRIMARY KEY(account,file));
             CREATE TABLE pending_local(account TEXT NOT NULL, object TEXT NOT NULL, kind TEXT NOT NULL, generation TEXT NOT NULL, PRIMARY KEY(account,object));
             INSERT INTO settings VALUES('device', '\"dev-1\"');
             INSERT INTO libraries VALUES('acct', '{\"root\":\"old-v1-root\"}');
             INSERT INTO operations VALUES('acct', 'root', 'old-v1-root');
             PRAGMA user_version = 1;",
        )
        .unwrap();
    }
    let db = Database::new(temp.path()).unwrap();
    assert_eq!(db.setting::<String>("device").unwrap().as_deref(), Some("dev-1"));
    assert!(db.library("acct").unwrap().root.is_empty());
    assert!(db.operation("acct", "root").unwrap().is_none());
}
