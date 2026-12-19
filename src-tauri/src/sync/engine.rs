use super::{
    database::Database,
    local::{self, LocalObject, Snapshot},
    model::*,
    provider::{Provider, Source, UploadMeta},
};
use serde::Serialize;
use serde_json::{json, Value};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
};

#[derive(Serialize, Clone)]
pub struct Staged {
    pub object: String,
    pub expected: String,
    pub content: Option<Content>,
    pub heads: BTreeSet<String>,
    pub id: String,
    pub copy: bool,
    #[serde(skip)]
    pub folder_name: Option<String>,
    #[serde(skip)]
    pub generation: Option<String>,
}

#[derive(Clone)]
pub struct Resolution {
    pub object: String,
    pub choice: String,
    pub revision: String,
}

pub struct Cycle<'a, P> {
    pub db: &'a Database,
    pub provider: &'a mut P,
    pub account: &'a str,
    pub device: &'a str,
    pub cache: &'a Path,
}

struct RemoteObject {
    revision: Revision,
}

fn is_blank(obj: &LocalObject) -> bool {
    obj.content.metadata["folders"]
        .as_array()
        .is_some_and(Vec::is_empty)
        && obj.content.metadata["tags"]
            .as_array()
            .is_some_and(Vec::is_empty)
}

fn describe(object: &str, local: Option<&LocalObject>, remote: &RemoteObject) -> Conflict {
    let metadata = remote.revision.content.as_ref().map(|value| &value.metadata);
    let version = ConflictVersion {
        id: remote.revision.id.clone(),
        device: remote.revision.device.clone(),
        timestamp: remote.revision.timestamp,
        name: metadata
            .and_then(|v| v["name"].as_str())
            .unwrap_or(if object == WORKSPACE {
                "Workspace folders and tags"
            } else {
                "Deleted notebook"
            })
            .to_owned(),
        sections: metadata
            .and_then(|v| v["sections"].as_array())
            .map(Vec::len)
            .unwrap_or_default(),
        deleted: metadata.is_none(),
    };
    Conflict {
        object: object.to_owned(),
        name: local
            .and_then(|value| value.content.metadata["name"].as_str())
            .map(str::to_owned)
            .unwrap_or_else(|| version.name.clone()),
        local: local.is_some(),
        local_checksum: checksum(local.map(|entry| &entry.content)),
        revisions: vec![version],
    }
}

fn find_notebook_dir<'a>(
    files: &'a BTreeMap<String, RemoteFile>,
    object: &str,
) -> Option<&'a RemoteFile> {
    files
        .values()
        .find(|f| f.kind == "notebook-dir" && f.key == object && !f.trashed)
}

fn find_asset_dir<'a>(
    files: &'a BTreeMap<String, RemoteFile>,
    object: &str,
    sub: &str,
) -> Option<&'a RemoteFile> {
    files
        .values()
        .find(|f| f.kind == "asset-dir" && f.key == object && f.sub == sub && !f.trashed)
}

fn find_asset_file<'a>(
    files: &'a BTreeMap<String, RemoteFile>,
    object: &str,
    sub: &str,
    name: &str,
) -> Option<&'a RemoteFile> {
    files.values().find(|f| {
        f.kind == "asset" && f.key == object && f.sub == sub && f.name == name && !f.trashed
    })
}

fn find_object_file<'a>(
    files: &'a BTreeMap<String, RemoteFile>,
    object: &str,
) -> Option<&'a RemoteFile> {
    let want_kind = if object == WORKSPACE {
        "workspace"
    } else {
        "notebook"
    };
    files
        .values()
        .find(|f| f.kind == want_kind && f.key == object && (!f.trashed || f.deleted))
}

impl<P: Provider> Cycle<'_, P> {
    async fn reserve(&mut self, key: &str) -> Result<String> {
        if let Some(id) = self.db.operation(self.account, key)? {
            return Ok(id);
        }
        let id = self.provider.allocate().await?;
        self.db.reserve(self.account, key, &id)?;
        Ok(id)
    }

    async fn load_remote_object(
        &mut self,
        files: &BTreeMap<String, RemoteFile>,
        file: &RemoteFile,
    ) -> Result<RemoteObject> {
        if file.deleted {
            if file.kind == "workspace" {
                return Err(Error::InvalidRemote);
            }
            let revision = Revision {
                format: FORMAT,
                schema: NOTEBOOK_SCHEMA,
                id: file.rev.clone(),
                object: file.key.clone(),
                parents: if file.parent_rev.is_empty() {
                    BTreeSet::new()
                } else {
                    BTreeSet::from([file.parent_rev.clone()])
                },
                device: file.device.clone(),
                timestamp: file.timestamp,
                content: None,
                checksum: checksum(None),
            };
            return Ok(RemoteObject {
                revision,
            });
        }
        if !safe_id(&file.rev) || !safe_hash(&file.checksum) {
            return Err(Error::InvalidRemote);
        }
        let cache_key = format!("meta:{}:{}", file.id, file.rev);
        let content = if let Some(cached) = self.db.revision(self.account, &cache_key)? {
            if cached.checksum != file.checksum {
                return Err(Error::InvalidRemote);
            }
            let content = cached.content.ok_or(Error::InvalidRemote)?;
            if file.kind == "notebook" {
                for (key, asset) in &content.assets {
                    let (sub, name) = local::asset_parts(key)?;
                    let Some(remote_asset) = find_asset_file(files, &file.key, &sub, &name) else {
                        return Err(Error::InvalidRemote);
                    };
                    if remote_asset.size != asset.size
                        || remote_asset.hash.as_deref() != Some(&asset.hash)
                    {
                        return Err(Error::InvalidRemote);
                    }
                }
            }
            content
        } else {
            let bytes = self.provider.metadata(file).await?;
            let parsed: Value =
                serde_json::from_slice(&bytes).map_err(|_| Error::InvalidRemote)?;
            let content = if file.kind == "workspace" {
                let value = Content {
                    metadata: json!({
                        "folders": parsed.get("folders").cloned().unwrap_or(json!([])),
                        "tags": parsed.get("tags").cloned().unwrap_or(json!([]))
                    }),
                    assets: BTreeMap::new(),
                };
                local::validate_content(WORKSPACE, &value)?;
                value
            } else {
                if parsed["id"].as_str() != Some(&file.key) {
                    return Err(Error::InvalidRemote);
                }
                let mut assets = BTreeMap::new();
                for key in local::asset_keys(&parsed)? {
                    let (sub, name) = local::asset_parts(&key)?;
                    let remote_asset = find_asset_file(files, &file.key, &sub, &name)
                        .ok_or(Error::InvalidRemote)?;
                    let hash = remote_asset
                        .hash
                        .clone()
                        .filter(|h| safe_hash(h))
                        .ok_or(Error::InvalidRemote)?;
                    if remote_asset.size == 0 || remote_asset.size > MAX_ASSET {
                        return Err(Error::InvalidRemote);
                    }
                    assets.insert(
                        key,
                        Asset {
                            hash,
                            size: remote_asset.size,
                        },
                    );
                }
                let value = Content {
                    metadata: local::canonical(parsed)?,
                    assets,
                };
                local::validate_content(&file.key, &value)?;
                value
            };
            if content.checksum() != file.checksum {
                return Err(Error::InvalidRemote);
            }
            let revision = Revision {
                format: FORMAT,
                schema: NOTEBOOK_SCHEMA,
                id: file.rev.clone(),
                object: file.key.clone(),
                parents: if file.parent_rev.is_empty() {
                    BTreeSet::new()
                } else {
                    BTreeSet::from([file.parent_rev.clone()])
                },
                device: file.device.clone(),
                timestamp: file.timestamp,
                content: Some(content.clone()),
                checksum: file.checksum.clone(),
            };
            self.db.store_revision(self.account, &cache_key, &revision)?;
            content
        };
        let revision = Revision {
            format: FORMAT,
            schema: NOTEBOOK_SCHEMA,
            id: file.rev.clone(),
            object: file.key.clone(),
            parents: if file.parent_rev.is_empty() {
                BTreeSet::new()
            } else {
                BTreeSet::from([file.parent_rev.clone()])
            },
            device: file.device.clone(),
            timestamp: file.timestamp,
            content: Some(content),
            checksum: file.checksum.clone(),
        };
        Ok(RemoteObject {
            revision,
        })
    }

    async fn discover(&mut self, library: &mut Library) -> Result<BTreeMap<String, RemoteObject>> {
        if library.root.is_empty() {
            library.root = if let Some(root) = self.provider.root("", None).await? {
                root
            } else {
                let id = self.reserve("root").await?;
                self.provider
                    .root("", Some(&id))
                    .await?
                    .ok_or(Error::MissingRoot)?
            };
            self.db.save(self.account, library)?;
        }
        self.provider.root(&library.root, None).await?;
        let token = self
            .provider
            .changes(&library.root, library.token.as_deref(), &mut library.files)
            .await?;
        let candidates: Vec<RemoteFile> = library
            .files
            .values()
            .filter(|file| {
                matches!(file.kind.as_str(), "notebook" | "workspace")
                    && (!file.trashed || file.deleted)
            })
            .cloned()
            .collect();
        let mut by_key: BTreeMap<String, RemoteFile> = BTreeMap::new();
        for file in candidates {
            if let Some(existing) = by_key.get(&file.key) {
                if !existing.trashed && !file.trashed {
                    return Err(Error::InvalidRemote);
                }
                if file.timestamp >= existing.timestamp {
                    by_key.insert(file.key.clone(), file);
                }
            } else {
                by_key.insert(file.key.clone(), file);
            }
        }
        let mut objects = BTreeMap::new();
        for (key, file) in by_key {
            let remote = self.load_remote_object(&library.files, &file).await?;
            objects.insert(key, remote);
        }
        library.token = Some(token);
        self.db.save(self.account, library)?;
        Ok(objects)
    }

    async fn publish(
        &mut self,
        library: &mut Library,
        object: &str,
        local: Option<&LocalObject>,
        parent_rev: &str,
    ) -> Result<()> {
        let content = local.map(|o| &o.content);
        let sum = checksum(content);
        let rev_full = digest(
            &serde_json::to_vec(&(self.device, object, parent_rev, &sum))
                .map_err(|_| Error::LocalStorage)?,
        );
        let rev = &rev_full[..32];
        let ts = timestamp();

        if object == WORKSPACE {
            let Some(local) = local else {
                return Err(Error::InvalidRemote);
            };
            let bytes =
                serde_json::to_vec_pretty(&local.content.metadata).map_err(|_| Error::LocalStorage)?;
            if bytes.len() as u64 > MAX_METADATA {
                return Err(Error::LocalStorage);
            }
            let asset = Asset {
                hash: digest(&bytes),
                size: bytes.len() as u64,
            };
            let existing = find_object_file(&library.files, WORKSPACE).cloned();
            let file_id = match &existing {
                Some(file) => file.id.clone(),
                None => self.reserve(&format!("file:{WORKSPACE}")).await?,
            };
            let meta = UploadMeta {
                id: &file_id,
                parent_id: &library.root,
                name: "workspace.json",
                mime_type: "application/json",
                kind: "workspace",
                key: WORKSPACE,
                sub: "",
                rev,
                parent_rev,
                checksum: &sum,
                device: self.device,
                timestamp: ts,
                deleted: false,
                existing: existing.is_some(),
            };
            let uploaded = self
                .provider
                .upload(&meta, Source::Bytes(&bytes), &asset)
                .await?;
            let revision = Revision {
                format: FORMAT,
                schema: NOTEBOOK_SCHEMA,
                id: rev.to_owned(),
                object: WORKSPACE.to_owned(),
                parents: if parent_rev.is_empty() {
                    BTreeSet::new()
                } else {
                    BTreeSet::from([parent_rev.to_owned()])
                },
                device: self.device.to_owned(),
                timestamp: ts,
                content: Some(local.content.clone()),
                checksum: sum.clone(),
            };
            self.db
                .store_revision(self.account, &format!("meta:{file_id}:{rev}"), &revision)?;
            library.files.insert(file_id, uploaded);
            library.bases.insert(
                WORKSPACE.to_owned(),
                Base {
                    checksum: sum,
                    heads: BTreeSet::from([rev.to_owned()]),
                },
            );
            self.db.save(self.account, library)?;
            return Ok(());
        }

        // Permanent deletion: write a tombstone to notebook.json and trash the subfolder on Drive.
        let Some(local) = local else {
            let existing_file = find_object_file(&library.files, object).cloned();
            let existing_dir = find_notebook_dir(&library.files, object).cloned();
            let dir_id = existing_dir
                .as_ref()
                .map(|d| d.id.clone())
                .or_else(|| existing_file.as_ref().map(|f| f.parent_id.clone()));
            if let Some(file) = existing_file {
                let bytes = serde_json::to_vec_pretty(&json!({ "id": object, "deleted": true }))
                    .map_err(|_| Error::LocalStorage)?;
                let asset = Asset {
                    hash: digest(&bytes),
                    size: bytes.len() as u64,
                };
                let meta = UploadMeta {
                    id: &file.id,
                    parent_id: &file.parent_id,
                    name: "notebook.json",
                    mime_type: "application/json",
                    kind: "notebook",
                    key: object,
                    sub: "",
                    rev,
                    parent_rev,
                    checksum: &sum,
                    device: self.device,
                    timestamp: ts,
                    deleted: true,
                    existing: true,
                };
                let mut uploaded = self
                    .provider
                    .upload(&meta, Source::Bytes(&bytes), &asset)
                    .await?;
                uploaded.deleted = true;
                library.files.insert(uploaded.id.clone(), uploaded);
            }
            if let Some(dir_id) = dir_id.filter(|id| !id.is_empty() && id != &library.root) {
                self.provider.trash(&dir_id, true).await?;
            }
            library.files.retain(|_, f| {
                !(f.key == object
                    && matches!(f.kind.as_str(), "notebook-dir" | "asset-dir" | "asset"))
            });
            library.bases.insert(
                object.to_owned(),
                Base {
                    checksum: sum,
                    heads: BTreeSet::from([rev.to_owned()]),
                },
            );
            self.db.save(self.account, library)?;
            return Ok(());
        };

        // Ensure the visible notebook subfolder inside Drive/Notebook/.
        let base_folder_name = local
            .folder
            .file_name()
            .and_then(|n| n.to_str())
            .filter(|n| local::safe_folder_name(n))
            .map(str::to_owned)
            .unwrap_or_else(|| format!("notebook-{}", &object[..object.len().min(8)]));
        let name_taken = library.files.values().any(|f| {
            f.kind == "notebook-dir"
                && !f.trashed
                && f.key != object
                && f.name.eq_ignore_ascii_case(&base_folder_name)
        });
        let folder_name = if name_taken {
            format!("{}-{}", base_folder_name, &object[..object.len().min(8)])
        } else {
            base_folder_name
        };

        let existing_file = find_object_file(&library.files, object).cloned();
        let existing_dir = find_notebook_dir(&library.files, object).cloned();
        let dir_id = match (&existing_dir, &existing_file) {
            (Some(dir), _) => dir.id.clone(),
            (None, Some(file)) if !file.parent_id.is_empty() && file.parent_id != library.root => {
                file.parent_id.clone()
            }
            _ => self.reserve(&format!("dir:{object}")).await?,
        };
        let dir = self
            .provider
            .ensure_folder(
                &dir_id,
                &library.root,
                &folder_name,
                "notebook-dir",
                object,
                "",
                existing_dir.as_ref(),
            )
            .await?;
        library.files.insert(dir.id.clone(), dir.clone());
        self.db.save(self.account, library)?;

        // Ensure needed images/ and audio/ subfolders and upload new/changed assets first.
        let mut needed_subs = BTreeSet::new();
        let mut needed_assets = BTreeSet::new();
        for key in local.content.assets.keys() {
            let (sub, name) = local::asset_parts(key)?;
            needed_subs.insert(sub.clone());
            needed_assets.insert((sub, name));
        }

        let mut sub_dirs: BTreeMap<String, RemoteFile> = BTreeMap::new();
        for sub in &needed_subs {
            let existing_sub = find_asset_dir(&library.files, object, sub).cloned();
            let sub_id = match &existing_sub {
                Some(folder) => folder.id.clone(),
                None => self.reserve(&format!("asset-dir:{object}:{sub}")).await?,
            };
            let folder = self
                .provider
                .ensure_folder(
                    &sub_id,
                    &dir.id,
                    sub,
                    "asset-dir",
                    object,
                    sub,
                    existing_sub.as_ref(),
                )
                .await?;
            library.files.insert(folder.id.clone(), folder.clone());
            sub_dirs.insert(sub.clone(), folder);
        }

        for (key, asset) in &local.content.assets {
            let (sub, name) = local::asset_parts(key)?;
            if let Some(remote_asset) = find_asset_file(&library.files, object, &sub, &name) {
                if remote_asset.size == asset.size
                    && remote_asset.hash.as_deref() == Some(&asset.hash)
                {
                    continue;
                }
            }
            let existing_asset = find_asset_file(&library.files, object, &sub, &name).cloned();
            let asset_id = match &existing_asset {
                Some(file) => file.id.clone(),
                None => {
                    self.reserve(&format!("asset:{object}:{sub}:{name}:{}", asset.hash))
                        .await?
                }
            };
            let sub_dir = &sub_dirs[&sub];
            let source = local.files.get(key).ok_or(Error::LocalStorage)?;
            let meta = UploadMeta {
                id: &asset_id,
                parent_id: &sub_dir.id,
                name: &name,
                mime_type: local::asset_mime(&name),
                kind: "asset",
                key: object,
                sub: &sub,
                rev: "",
                parent_rev: "",
                checksum: "",
                device: "",
                timestamp: 0,
                deleted: false,
                existing: existing_asset.is_some(),
            };
            let uploaded = self
                .provider
                .upload(&meta, Source::File(source), asset)
                .await?;
            library.files.insert(uploaded.id.clone(), uploaded);
            self.db.save(self.account, library)?;
        }

        // Upload notebook.json LAST so other devices never observe references to missing assets.
        let bytes =
            serde_json::to_vec_pretty(&local.content.metadata).map_err(|_| Error::LocalStorage)?;
        if bytes.len() as u64 > MAX_METADATA {
            return Err(Error::LocalStorage);
        }
        let meta_asset = Asset {
            hash: digest(&bytes),
            size: bytes.len() as u64,
        };
        let file_id = match &existing_file {
            Some(file) => file.id.clone(),
            None => self.reserve(&format!("file:{object}")).await?,
        };
        let meta = UploadMeta {
            id: &file_id,
            parent_id: &dir.id,
            name: "notebook.json",
            mime_type: "application/json",
            kind: "notebook",
            key: object,
            sub: "",
            rev,
            parent_rev,
            checksum: &sum,
            device: self.device,
            timestamp: ts,
            deleted: false,
            existing: existing_file.is_some(),
        };
        let uploaded = self
            .provider
            .upload(&meta, Source::Bytes(&bytes), &meta_asset)
            .await?;
        let revision = Revision {
            format: FORMAT,
            schema: NOTEBOOK_SCHEMA,
            id: rev.to_owned(),
            object: object.to_owned(),
            parents: if parent_rev.is_empty() {
                BTreeSet::new()
            } else {
                BTreeSet::from([parent_rev.to_owned()])
            },
            device: self.device.to_owned(),
            timestamp: ts,
            content: Some(local.content.clone()),
            checksum: sum.clone(),
        };
        self.db
            .store_revision(self.account, &format!("meta:{file_id}:{rev}"), &revision)?;
        library.files.insert(file_id, uploaded);
        library.bases.insert(
            object.to_owned(),
            Base {
                checksum: sum,
                heads: BTreeSet::from([rev.to_owned()]),
            },
        );
        self.db.save(self.account, library)?;

        // Clean up assets and empty asset folders no longer referenced by notebook.json.
        let obsolete_assets: Vec<String> = library
            .files
            .values()
            .filter(|f| {
                f.kind == "asset"
                    && f.key == object
                    && !f.trashed
                    && !needed_assets.contains(&(f.sub.clone(), f.name.clone()))
            })
            .map(|f| f.id.clone())
            .collect();
        for id in obsolete_assets {
            let _ = self.provider.trash(&id, true).await;
            library.files.remove(&id);
        }
        let obsolete_dirs: Vec<String> = library
            .files
            .values()
            .filter(|f| {
                f.kind == "asset-dir"
                    && f.key == object
                    && !f.trashed
                    && !needed_subs.contains(&f.sub)
            })
            .map(|f| f.id.clone())
            .collect();
        for id in obsolete_dirs {
            let _ = self.provider.trash(&id, true).await;
            library.files.remove(&id);
        }
        self.db.save(self.account, library)?;
        Ok(())
    }

    async fn stage(
        &mut self,
        library: &Library,
        object: &str,
        local: Option<&LocalObject>,
        remote: &RemoteObject,
        copy: bool,
    ) -> Result<Staged> {
        if let Some(content) = &remote.revision.content {
            for (key, asset) in &content.assets {
                if !copy && local.and_then(|o| o.content.assets.get(key)) == Some(asset) {
                    continue;
                }
                if self.cache.join(&asset.hash).is_file() {
                    continue;
                }
                let (sub, name) = local::asset_parts(key)?;
                let file = find_asset_file(&library.files, object, &sub, &name)
                    .ok_or(Error::InvalidRemote)?;
                self.provider.download(file, asset, self.cache).await?;
            }
        }
        let folder_name = (object != WORKSPACE)
            .then(|| find_notebook_dir(&library.files, object).map(|d| d.name.clone()))
            .flatten();
        Ok(Staged {
            object: object.to_owned(),
            content: remote.revision.content.clone(),
            expected: checksum(local.map(|o| &o.content)),
            heads: BTreeSet::from([remote.revision.id.clone()]),
            id: id(),
            copy,
            folder_name,
            generation: None,
        })
    }

    pub async fn run(
        &mut self,
        library: &mut Library,
        snapshot: &Snapshot,
        resolution: Option<&Resolution>,
    ) -> Result<(Preview, Option<Staged>)> {
        let remotes = self.discover(library).await?;
        let queued: BTreeMap<_, _> = self.db.pending(self.account)?.into_iter().collect();
        let objects: BTreeSet<_> = remotes
            .keys()
            .chain(snapshot.keys())
            .chain(library.bases.keys())
            .cloned()
            .collect();
        let mut preview = Preview {
            local_notebooks: snapshot.len().saturating_sub(1),
            ..Default::default()
        };
        let mut new_conflicts = Vec::new();
        let mut downloads = None;
        let mut handled_resolution = false;
        for object in objects {
            let local = snapshot.get(&object);
            let operation = queued.get(&object);
            let generation = operation
                .filter(|(kind, _)| kind != "delete-intent" || local.is_none())
                .map(|(_, token)| token.as_str());
            let ack = || self.db.acknowledge(self.account, &object, generation);
            let previous = library.bases.get(&object).cloned();
            let remote = remotes.get(&object);
            let parent_rev = remote.map(|r| r.revision.id.as_str()).unwrap_or("");
            let parent_ids = if parent_rev.is_empty() {
                BTreeSet::new()
            } else {
                BTreeSet::from([parent_rev.to_owned()])
            };
            let local_sum = checksum(local.map(|o| &o.content));
            let local_changed = previous
                .as_ref()
                .is_none_or(|base| base.checksum != local_sum);
            let remote_changed = previous
                .as_ref()
                .is_none_or(|base| base.heads != parent_ids);
            if object != WORKSPACE {
                if remote.is_some_and(|v| v.revision.content.is_some()) {
                    preview.cloud_notebooks += 1;
                }
                if let Some(local) = local {
                    preview.upload_bytes += serde_json::to_vec(&local.content.metadata)
                        .map(|v| v.len() as u64)
                        .unwrap_or(0);
                    preview.upload_bytes += local
                        .content
                        .assets
                        .iter()
                        .filter(|(key, asset)| {
                            local::asset_parts(key)
                                .ok()
                                .and_then(|(sub, name)| {
                                    find_asset_file(&library.files, &object, &sub, &name)
                                })
                                .is_none_or(|f| {
                                    f.size != asset.size || f.hash.as_deref() != Some(&asset.hash)
                                })
                        })
                        .map(|(_, a)| a.size)
                        .sum::<u64>();
                }
                if let Some(remote) = remote {
                    if local.is_some()
                        && local_changed
                        && remote_changed
                        && remote.revision.checksum != local_sum
                    {
                        preview.possible_conflicts += 1;
                    }
                }
            }
            if !library.approved {
                continue;
            }
            if let Some(resolution) = resolution.filter(|r| r.object == object) {
                let expected = library
                    .conflicts
                    .iter()
                    .find(|conflict| conflict.object == object)
                    .ok_or(Error::ConflictChanged)?;
                if expected.local_checksum != local_sum
                    || expected
                        .revisions
                        .iter()
                        .map(|r| r.id.clone())
                        .collect::<BTreeSet<_>>()
                        != parent_ids
                {
                    return Err(Error::ConflictChanged);
                }
                let selected = remote
                    .filter(|r| r.revision.id == resolution.revision)
                    .ok_or(Error::ConflictChanged)?;
                match resolution.choice.as_str() {
                    "local" => {
                        self.publish(library, &object, local, parent_rev).await?;
                        ack()?;
                    }
                    "cloud" | "both" => {
                        let copy = resolution.choice == "both";
                        if copy && (object == WORKSPACE || selected.revision.content.is_none()) {
                            return Err(Error::ConflictChanged);
                        }
                        if !copy && selected.revision.content.is_none() && object == WORKSPACE {
                            return Err(Error::InvalidRemote);
                        }
                        downloads = Some(self.stage(library, &object, local, selected, copy).await?);
                        new_conflicts.push(expected.clone());
                    }
                    _ => return Err(Error::ConflictChanged),
                }
                handled_resolution = true;
                continue;
            }
            let Some(remote) = remote else {
                if previous.is_some() {
                    return Err(Error::InvalidRemote);
                }
                if local.is_some_and(|value| object != WORKSPACE || !is_blank(value)) {
                    self.publish(library, &object, local, parent_rev).await?;
                }
                ack()?;
                continue;
            };
            if remote.revision.checksum == local_sum || (!local_changed && !remote_changed) {
                library.bases.insert(
                    object.clone(),
                    Base {
                        checksum: local_sum,
                        heads: parent_ids,
                    },
                );
                ack()?;
                continue;
            }
            // An absent local folder alone is never interpreted as deletion.
            let explicit_delete = operation
                .is_some_and(|(kind, _)| matches!(kind.as_str(), "delete" | "delete-intent"));
            if local.is_none()
                && previous.is_some()
                && remote.revision.content.is_some()
                && !explicit_delete
            {
                if downloads.is_none() && resolution.is_none() {
                    downloads = Some(self.stage(library, &object, local, remote, false).await?);
                }
            } else if (explicit_delete && local.is_none() && previous.is_none())
                || (local_changed && remote_changed && previous.is_some())
                || (previous.is_none()
                    && local.is_some_and(|o| object != WORKSPACE || !is_blank(o)))
            {
                new_conflicts.push(describe(&object, local, remote));
            } else if local_changed && !remote_changed {
                self.publish(library, &object, local, parent_rev).await?;
                ack()?;
            } else if downloads.is_none() && resolution.is_none() {
                downloads = Some(self.stage(library, &object, local, remote, false).await?);
            }
        }
        if resolution.is_some() && !handled_resolution {
            return Err(Error::ConflictChanged);
        }
        if let Some(stage) = downloads.as_mut() {
            stage.generation = queued.get(&stage.object).map(|(_, token)| token.clone());
        }
        library.conflicts = new_conflicts;
        self.db.save(self.account, library)?;
        Ok((preview, downloads))
    }
}
