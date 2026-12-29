use super::{
    auth,
    model::*,
    provider::{Provider, Source, UploadMeta},
};
use reqwest::{header, Client, Method, RequestBuilder, Response, Url};
use serde::Deserialize;
use serde_json::json;
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    path::Path,
    sync::atomic::{AtomicBool, Ordering},
};
use tokio::io::{AsyncReadExt, AsyncSeekExt, AsyncWriteExt};

const API: &str = "https://www.googleapis.com/drive/v3";
const UPLOAD: &str = "https://www.googleapis.com/upload/drive/v3/files";
const MARK: &str = "notebookSync";
const MARK_VALUE: &str = "v2";
const FOLDER: &str = "application/vnd.google-apps.folder";
const FIELDS: &str = "id,name,parents,trashed,mimeType,appProperties,size,sha256Checksum";
const CHUNK: usize = 4 * 1024 * 1024;

use tauri::Emitter;

#[derive(Clone, serde::Serialize)]
struct TransferProgress {
    label: &'static str,
    done: u64,
    total: u64,
}

pub struct GoogleDrive<'a> {
    pub client: &'a Client,
    pub account: &'a str,
    pub access: &'a mut Option<auth::Access>,
    pub cancel: &'a AtomicBool,
    pub app: &'a tauri::AppHandle,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct File {
    id: String,
    #[serde(default)]
    name: String,
    #[serde(default)]
    parents: Vec<String>,
    #[serde(default)]
    trashed: bool,
    mime_type: Option<String>,
    #[serde(default)]
    app_properties: BTreeMap<String, String>,
    size: Option<String>,
    sha256_checksum: Option<String>,
}
impl File {
    fn managed(&self) -> bool {
        self.app_properties
            .get(MARK)
            .is_some_and(|s| s == MARK_VALUE)
    }
    fn record(self) -> Result<Option<RemoteFile>> {
        if !self.managed() {
            return Ok(None);
        }
        let kind = match self.app_properties.get("kind").map(String::as_str) {
            Some("root") => return Ok(None),
            Some(k) => k.to_owned(),
            None => return Err(Error::InvalidRemote),
        };
        let key = self
            .app_properties
            .get("key")
            .cloned()
            .ok_or(Error::InvalidRemote)?;
        if !safe_id(&self.id) || !(safe_id(&key) || (kind == "workspace" && key == WORKSPACE)) {
            return Err(Error::InvalidRemote);
        }
        let deleted = self
            .app_properties
            .get("deleted")
            .is_some_and(|v| v == "1");
        if self.trashed && !(kind == "notebook" && deleted) {
            return Ok(None);
        }
        let parent_id = self.parents.first().cloned().unwrap_or_default();
        let sub = self.app_properties.get("sub").cloned().unwrap_or_default();
        let rev = self.app_properties.get("rev").cloned().unwrap_or_default();
        let parent_rev = self
            .app_properties
            .get("parent")
            .cloned()
            .unwrap_or_default();
        let checksum = self
            .app_properties
            .get("checksum")
            .cloned()
            .unwrap_or_default();
        let device = self
            .app_properties
            .get("device")
            .cloned()
            .unwrap_or_default();
        let timestamp = self
            .app_properties
            .get("ts")
            .and_then(|s| s.parse::<u64>().ok())
            .unwrap_or_default();
        let size = match kind.as_str() {
            "notebook-dir" | "asset-dir" => {
                if self.mime_type.as_deref() != Some(FOLDER) {
                    return Err(Error::InvalidRemote);
                }
                if kind == "asset-dir" && !matches!(sub.as_str(), "images" | "audio") {
                    return Err(Error::InvalidRemote);
                }
                0
            }
            "asset" | "notebook" | "workspace" => {
                let parsed = self
                    .size
                    .and_then(|s| s.parse::<u64>().ok())
                    .ok_or(Error::InvalidRemote)?;
                let limit = if kind == "asset" {
                    MAX_ASSET
                } else {
                    MAX_METADATA
                };
                if parsed == 0 || parsed > limit {
                    return Err(Error::InvalidRemote);
                }
                if kind == "asset" && !matches!(sub.as_str(), "images" | "audio") {
                    return Err(Error::InvalidRemote);
                }
                parsed
            }
            _ => return Err(Error::InvalidRemote),
        };
        Ok(Some(RemoteFile {
            id: self.id,
            kind,
            key,
            name: self.name,
            parent_id,
            sub,
            size,
            hash: self.sha256_checksum,
            rev,
            parent_rev,
            checksum,
            device,
            timestamp,
            deleted,
            trashed: self.trashed,
        }))
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Listing {
    #[serde(default)]
    files: Vec<File>,
    next_page_token: Option<String>,
    #[serde(default)]
    incomplete_search: bool,
}

async fn checked(response: Response) -> Result<Response> {
    if response.status().is_success() {
        return Ok(response);
    }
    let error = match response.status().as_u16() {
        401 => Error::Authentication,
        403 => {
            // Drive returns specific quota/rate reasons inside a 403. Do not log this payload.
            let body: serde_json::Value = response.json().await.unwrap_or_default();
            let errors = body["error"]["errors"].as_array();
            if errors
                .is_some_and(|items| items.iter().any(|e| e["reason"] == "storageQuotaExceeded"))
            {
                Error::StorageFull
            } else if errors.is_some_and(|items| {
                items.iter().any(|e| {
                    matches!(
                        e["reason"].as_str(),
                        Some("rateLimitExceeded" | "userRateLimitExceeded" | "dailyLimitExceeded")
                    )
                })
            }) {
                Error::RateLimited
            } else {
                Error::DrivePermission
            }
        }
        429 => Error::RateLimited,
        404 => Error::MissingRoot,
        _ => Error::Transfer,
    };
    Err(error)
}

impl GoogleDrive<'_> {
    fn progress(&self, label: &'static str, done: u64, total: u64) {
        let _ = self.app.emit(
            "notebook-drive-progress",
            TransferProgress { label, done, total },
        );
    }

    async fn send(&mut self, build: impl Fn() -> RequestBuilder) -> Result<Response> {
        if self.cancel.load(Ordering::Acquire) {
            return Err(Error::Cancelled);
        }
        if !self.access.as_ref().is_some_and(auth::Access::valid) {
            *self.access = Some(auth::refresh(self.client, self.account).await?);
        }
        let response = build()
            .bearer_auth(&self.access.as_ref().unwrap().value)
            .send()
            .await?;
        if response.status().as_u16() != 401 {
            return Ok(response);
        }
        *self.access = Some(auth::refresh(self.client, self.account).await?);
        Ok(build()
            .bearer_auth(&self.access.as_ref().unwrap().value)
            .send()
            .await?)
    }
    async fn get_file(&mut self, id: &str) -> Result<Option<File>> {
        if !safe_id(id) {
            return Err(Error::InvalidRemote);
        }
        let client = self.client;
        let r = self
            .send(|| {
                client
                    .get(format!("{API}/files/{id}"))
                    .query(&[("fields", FIELDS)])
            })
            .await?;
        if r.status().as_u16() == 404 {
            return Ok(None);
        }
        Ok(Some(checked(r).await?.json().await?))
    }

    async fn list(&mut self, q: &str) -> Result<Vec<File>> {
        let client = self.client;
        let mut files = Vec::new();
        let mut page = String::new();
        let mut seen = BTreeSet::new();
        loop {
            let fields = format!("nextPageToken,incompleteSearch,files({FIELDS})");
            let listing: Listing = checked(
                self.send(|| {
                    let b = client.get(format!("{API}/files")).query(&[
                        ("q", q),
                        ("fields", &fields),
                        ("pageSize", "1000"),
                        ("spaces", "drive"),
                    ]);
                    if page.is_empty() {
                        b
                    } else {
                        b.query(&[("pageToken", &page)])
                    }
                })
                .await?,
            )
            .await?
            .json()
            .await?;
            if listing.incomplete_search {
                return Err(Error::Transfer);
            }
            files.extend(listing.files);
            if files.len() > 250_000 {
                return Err(Error::InvalidRemote);
            }
            let Some(next) = listing.next_page_token else {
                return Ok(files);
            };
            if !seen.insert(next.clone()) {
                return Err(Error::Transfer);
            }
            page = next;
        }
    }

    async fn full(&mut self, _root: &str) -> Result<BTreeMap<String, RemoteFile>> {
        let query = format!("appProperties has {{ key='{MARK}' and value='{MARK_VALUE}' }}");
        let mut map = BTreeMap::new();
        for file in self.list(&query).await? {
            if let Some(record) = file.record()? {
                map.insert(record.id.clone(), record);
            }
        }
        Ok(map)
    }

    async fn start_token(&mut self) -> Result<String> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Start {
            start_page_token: String,
        }
        let client = self.client;
        Ok(checked(
            self.send(|| client.get(format!("{API}/changes/startPageToken")))
                .await?,
        )
        .await?
        .json::<Start>()
        .await?
        .start_page_token)
    }

    async fn replay(
        &mut self,
        root: &str,
        start: &str,
        files: &mut BTreeMap<String, RemoteFile>,
    ) -> Result<Option<String>> {
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Changes {
            changes: Vec<Change>,
            next_page_token: Option<String>,
            new_start_page_token: Option<String>,
        }
        #[derive(Deserialize)]
        #[serde(rename_all = "camelCase")]
        struct Change {
            file_id: String,
            #[serde(default)]
            removed: bool,
            file: Option<File>,
        }
        let client = self.client;
        let mut page = start.to_owned();
        let mut seen = BTreeSet::new();
        loop {
            let fields =
                format!("nextPageToken,newStartPageToken,changes(fileId,removed,file({FIELDS}))");
            let response = self
                .send(|| {
                    client.get(format!("{API}/changes")).query(&[
                        ("pageToken", page.as_str()),
                        ("fields", fields.as_str()),
                        ("pageSize", "1000"),
                        ("spaces", "drive"),
                        ("includeRemoved", "true"),
                    ])
                })
                .await?;
            if matches!(response.status().as_u16(), 400 | 410) {
                return Ok(None);
            }
            let data: Changes = checked(response).await?.json().await?;
            for change in data.changes {
                if change.file_id == root {
                    if change.removed || change.file.is_some_and(|f| f.trashed || !f.managed()) {
                        return Err(Error::MissingRoot);
                    }
                    continue;
                }
                let record = match change.file {
                    Some(file) if !change.removed => file.record()?,
                    _ => None,
                };
                if let Some(record) = record {
                    files.insert(record.id.clone(), record);
                } else {
                    files.remove(&change.file_id);
                }
            }
            if let Some(next) = data.next_page_token {
                if !seen.insert(next.clone()) {
                    return Err(Error::Transfer);
                }
                page = next;
            } else {
                return data.new_start_page_token.map(Some).ok_or(Error::Transfer);
            }
        }
    }

    async fn media(&mut self, file: &RemoteFile) -> Result<Response> {
        if !safe_id(&file.id) {
            return Err(Error::InvalidRemote);
        }
        let client = self.client;
        let response = checked(
            self.send(|| {
                client
                    .get(format!("{API}/files/{}", file.id))
                    .query(&[("alt", "media")])
            })
            .await?,
        )
        .await?;
        if response.content_length().is_some_and(|n| n != file.size) {
            return Err(Error::InvalidRemote);
        }
        Ok(response)
    }
}

impl Provider for GoogleDrive<'_> {
    async fn root(&mut self, existing: &str, proposed: Option<&str>) -> Result<Option<String>> {
        let root_ok = |f: &File| {
            !f.trashed
                && f.managed()
                && f.mime_type.as_deref() == Some(FOLDER)
                && f.app_properties.get("kind").is_some_and(|v| v == "root")
        };
        let q = format!("trashed=false and mimeType='{FOLDER}' and appProperties has {{ key='{MARK}' and value='{MARK_VALUE}' }} and appProperties has {{ key='kind' and value='root' }}");
        let roots = self.list(&q).await?;
        if !existing.is_empty() {
            // Drive has no atomic create-by-name. Refuse to upload if two
            // installations created different roots at the same time.
            if roots.len() != 1 || roots[0].id != existing || !root_ok(&roots[0]) {
                return Err(Error::MissingRoot);
            }
            return Ok(Some(existing.to_owned()));
        }
        match roots.as_slice() {
            [root] if root_ok(root) => return Ok(Some(root.id.clone())),
            [] => {}
            _ => return Err(Error::MissingRoot),
        }
        let Some(id) = proposed else { return Ok(None) };
        let client = self.client;
        let data = json!({"id":id,"name":"Notebook","mimeType":FOLDER,"appProperties":{"notebookSync":MARK_VALUE,"kind":"root"}});
        let response = self
            .send(|| {
                client
                    .post(format!("{API}/files"))
                    .query(&[("fields", FIELDS)])
                    .json(&data)
            })
            .await?;
        if response.status().as_u16() == 409 {
            return self
                .get_file(id)
                .await?
                .filter(root_ok)
                .map(|f| Some(f.id))
                .ok_or(Error::MissingRoot);
        }
        let file: File = checked(response).await?.json().await?;
        root_ok(&file)
            .then_some(Some(file.id))
            .ok_or(Error::InvalidRemote)
    }

    async fn allocate(&mut self) -> Result<String> {
        #[derive(Deserialize)]
        struct Ids {
            ids: Vec<String>,
        }
        let client = self.client;
        checked(
            self.send(|| {
                client
                    .get(format!("{API}/files/generateIds"))
                    .query(&[("count", "1"), ("space", "drive")])
            })
            .await?,
        )
        .await?
        .json::<Ids>()
        .await?
        .ids
        .into_iter()
        .find(|id| safe_id(id))
        .ok_or(Error::Transfer)
    }

    async fn changes(
        &mut self,
        root: &str,
        token: Option<&str>,
        files: &mut BTreeMap<String, RemoteFile>,
    ) -> Result<String> {
        if !safe_id(root) {
            return Err(Error::InvalidRemote);
        }
        if let Some(token) = token {
            if let Some(next) = self.replay(root, token, files).await? {
                return Ok(next);
            }
        }
        let token = self.start_token().await?;
        let mut full = self.full(root).await?;
        let next = self
            .replay(root, &token, &mut full)
            .await?
            .ok_or(Error::Transfer)?;
        *files = full;
        Ok(next)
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
        if !safe_id(id) || !safe_id(parent_id) || !safe_id(key) {
            return Err(Error::LocalStorage);
        }
        if key.len() > 118 {
            return Err(Error::LocalStorage);
        }
        if let Some(folder) = existing {
            if !folder.trashed && folder.name == name && folder.parent_id == parent_id {
                return Ok(folder.clone());
            }
            let client = self.client;
            let body = json!({ "name": name, "trashed": false });
            let response = checked(
                self.send(|| {
                    client
                        .patch(format!("{API}/files/{}", folder.id))
                        .query(&[("fields", FIELDS)])
                        .json(&body)
                })
                .await?,
            )
            .await?;
            let file: File = response.json().await?;
            return file.record()?.ok_or(Error::InvalidRemote);
        }
        if let Some(file) = self.get_file(id).await? {
            if file.trashed || file.name != name {
                let client = self.client;
                let body = json!({ "name": name, "trashed": false });
                let updated: File = checked(
                    self.send(|| {
                        client
                            .patch(format!("{API}/files/{id}"))
                            .query(&[("fields", FIELDS)])
                            .json(&body)
                    })
                    .await?,
                )
                .await?
                .json()
                .await?;
                return updated.record()?.ok_or(Error::InvalidRemote);
            }
            return file.record()?.ok_or(Error::InvalidRemote);
        }
        let mut props = serde_json::Map::new();
        props.insert(MARK.into(), json!(MARK_VALUE));
        props.insert("kind".into(), json!(kind));
        props.insert("key".into(), json!(key));
        if !sub.is_empty() {
            props.insert("sub".into(), json!(sub));
        }
        let data = json!({
            "id": id,
            "name": name,
            "mimeType": FOLDER,
            "parents": [parent_id],
            "appProperties": props,
        });
        let client = self.client;
        let response = self
            .send(|| {
                client
                    .post(format!("{API}/files"))
                    .query(&[("fields", FIELDS)])
                    .json(&data)
            })
            .await?;
        if response.status().as_u16() == 409 {
            return self
                .get_file(id)
                .await?
                .ok_or(Error::Transfer)?
                .record()?
                .ok_or(Error::InvalidRemote);
        }
        let file: File = checked(response).await?.json().await?;
        file.record()?.ok_or(Error::InvalidRemote)
    }

    async fn trash(&mut self, id: &str, trashed: bool) -> Result<()> {
        if !safe_id(id) {
            return Err(Error::InvalidRemote);
        }
        let client = self.client;
        let body = json!({ "trashed": trashed });
        let response = self
            .send(|| client.patch(format!("{API}/files/{id}")).json(&body))
            .await?;
        if trashed && response.status().as_u16() == 404 {
            return Ok(());
        }
        checked(response).await?;
        Ok(())
    }

    async fn upload(
        &mut self,
        meta: &UploadMeta<'_>,
        source: Source<'_>,
        asset: &Asset,
    ) -> Result<RemoteFile> {
        if meta.key.len() > 118 {
            return Err(Error::LocalStorage);
        }
        let validate = |file: File| -> Result<RemoteFile> {
            let file = file.record()?.ok_or(Error::InvalidRemote)?;
            if file.kind != meta.kind
                || file.key != meta.key
                || file.size != asset.size
                || file.hash.as_deref() != Some(&asset.hash)
            {
                return Err(Error::InvalidRemote);
            }
            Ok(file)
        };
        let mut update_existing = meta.existing;
        if !update_existing {
            if let Some(existing) = self.get_file(meta.id).await? {
                let same_rev = !matches!(meta.kind, "notebook" | "workspace")
                    || existing.app_properties.get("rev").map(String::as_str) == Some(meta.rev);
                let same_deleted = !matches!(meta.kind, "notebook" | "workspace")
                    || existing.app_properties.get("deleted").map(String::as_str)
                        == Some(if meta.deleted { "1" } else { "0" });
                if same_rev
                    && same_deleted
                    && existing.sha256_checksum.as_deref() == Some(&asset.hash)
                    && existing
                        .size
                        .as_deref()
                        .and_then(|s| s.parse::<u64>().ok())
                        == Some(asset.size)
                    && !existing.trashed
                {
                    return validate(existing);
                }
                update_existing = true;
            }
        }
        let mut props = serde_json::Map::new();
        props.insert(MARK.into(), json!(MARK_VALUE));
        props.insert("kind".into(), json!(meta.kind));
        props.insert("key".into(), json!(meta.key));
        if !meta.sub.is_empty() {
            props.insert("sub".into(), json!(meta.sub));
        }
        if matches!(meta.kind, "notebook" | "workspace") {
            props.insert("rev".into(), json!(meta.rev));
            props.insert("parent".into(), json!(meta.parent_rev));
            props.insert("checksum".into(), json!(meta.checksum));
            props.insert("device".into(), json!(meta.device));
            props.insert("ts".into(), json!(meta.timestamp.to_string()));
            props.insert("deleted".into(), json!(if meta.deleted { "1" } else { "0" }));
        }
        let client = self.client;
        let response = if update_existing {
            let data = json!({
                "name": meta.name,
                "mimeType": meta.mime_type,
                "trashed": false,
                "appProperties": props,
            });
            self.send(|| {
                client
                    .patch(format!("{UPLOAD}/{}", meta.id))
                    .query(&[("uploadType", "resumable"), ("fields", FIELDS)])
                    .header("X-Upload-Content-Type", meta.mime_type)
                    .header("X-Upload-Content-Length", asset.size)
                    .json(&data)
            })
            .await?
        } else {
            let data = json!({
                "id": meta.id,
                "name": meta.name,
                "mimeType": meta.mime_type,
                "parents": [meta.parent_id],
                "appProperties": props,
            });
            self.send(|| {
                client
                    .post(UPLOAD)
                    .query(&[("uploadType", "resumable"), ("fields", FIELDS)])
                    .header("X-Upload-Content-Type", meta.mime_type)
                    .header("X-Upload-Content-Length", asset.size)
                    .json(&data)
            })
            .await?
        };
        if response.status().as_u16() == 409 {
            return validate(self.get_file(meta.id).await?.ok_or(Error::Transfer)?);
        }
        let response = checked(response).await?;
        let location = response
            .headers()
            .get(header::LOCATION)
            .and_then(|h| h.to_str().ok())
            .and_then(|url| Url::parse(url).ok())
            .filter(|url| {
                url.scheme() == "https"
                    && url.host_str() == Some("www.googleapis.com")
                    && url.port().is_none()
                    && url.username().is_empty()
                    && url.password().is_none()
            })
            .ok_or(Error::Transfer)?;
        let mut file = match source {
            Source::File(p) => Some(tokio::fs::File::open(p).await?),
            _ => None,
        };
        let mut offset = 0u64;
        let mut same_offset_retries = 0u32;
        self.progress("Uploading", 0, asset.size);
        let mut sha = Sha256::new();
        while offset < asset.size {
            let len = (asset.size - offset).min(CHUNK as u64) as usize;
            let mut bytes = vec![0; len];
            if let Some(file) = file.as_mut() {
                file.seek(std::io::SeekFrom::Start(offset)).await?;
                file.read_exact(&mut bytes).await?;
            } else if let Source::Bytes(content) = source {
                bytes.copy_from_slice(
                    content
                        .get(offset as usize..offset as usize + len)
                        .ok_or(Error::LocalChanged)?,
                );
            }
            let end = offset + len as u64;
            if end == asset.size {
                let mut complete = sha.clone();
                complete.update(&bytes);
                if format!("{:x}", complete.finalize()) != asset.hash {
                    return Err(Error::LocalChanged);
                }
            }
            self.progress("Uploading", offset, asset.size);
            let range = format!("bytes {}-{}/{}", offset, end - 1, asset.size);
            let chunk = hyper::body::Bytes::from(bytes);
            let sent = self
                .send(|| {
                    client
                        .request(Method::PUT, location.clone())
                        .header(header::CONTENT_RANGE, &range)
                        .body(chunk.clone())
                })
                .await;
            let response = match sent {
                Ok(response) => response,
                Err(Error::Offline | Error::Transfer) => {
                    let probe = format!("bytes */{}", asset.size);
                    self.send(|| {
                        client
                            .put(location.clone())
                            .header(header::CONTENT_RANGE, &probe)
                            .header(header::CONTENT_LENGTH, 0)
                    })
                    .await?
                }
                Err(error) => return Err(error),
            };
            if response.status().as_u16() == 308 {
                let stored = response
                    .headers()
                    .get(header::RANGE)
                    .and_then(|v| v.to_str().ok())
                    .and_then(|v| v.strip_prefix("bytes=0-"))
                    .and_then(|v| v.parse::<u64>().ok());
                let next = stored
                    .and_then(|position| position.checked_add(1))
                    .unwrap_or(0);
                if next < offset || next > end {
                    return Err(Error::Transfer);
                }
                if next == offset {
                    same_offset_retries += 1;
                    if same_offset_retries > 3 {
                        return Err(Error::Transfer);
                    }
                    continue;
                }
                same_offset_retries = 0;
                sha.update(&chunk[..(next - offset) as usize]);
                offset = next;
            } else if matches!(response.status().as_u16(), 404 | 409) {
                return validate(self.get_file(meta.id).await?.ok_or(Error::Transfer)?);
            } else {
                return validate(checked(response).await?.json().await?);
            }
        }
        Err(Error::Transfer)
    }

    async fn metadata(&mut self, file: &RemoteFile) -> Result<Vec<u8>> {
        let mut response = self.media(file).await?;
        let mut data = Vec::new();
        while let Some(bytes) = response.chunk().await? {
            if self.cancel.load(Ordering::Acquire) {
                return Err(Error::Cancelled);
            }
            if data
                .len()
                .checked_add(bytes.len())
                .is_none_or(|total| total as u64 > file.size)
            {
                return Err(Error::InvalidRemote);
            }
            data.extend_from_slice(&bytes);
        }
        if data.len() != file.size as usize || file.hash.as_deref() != Some(&digest(&data)) {
            return Err(Error::InvalidRemote);
        }
        Ok(data)
    }

    async fn download(&mut self, file: &RemoteFile, asset: &Asset, cache: &Path) -> Result<()> {
        if file.size != asset.size || file.hash.as_deref() != Some(&asset.hash) {
            return Err(Error::InvalidRemote);
        }
        let mut response = self.media(file).await?;
        let (std_file, temp_path) = tempfile::NamedTempFile::new_in(cache)?.into_parts();
        let mut output = tokio::fs::File::from_std(std_file);
        let mut length = 0;
        let mut last_progress = std::time::Instant::now();
        self.progress("Downloading", 0, asset.size);
        let mut hash = Sha256::new();
        while let Some(bytes) = response.chunk().await? {
            if self.cancel.load(Ordering::Acquire) {
                return Err(Error::Cancelled);
            }
            length += bytes.len() as u64;
            if length > asset.size {
                return Err(Error::InvalidRemote);
            }
            hash.update(&bytes);
            output.write_all(&bytes).await?;
            if last_progress.elapsed() >= std::time::Duration::from_millis(120) || length == asset.size {
                self.progress("Downloading", length, asset.size);
                last_progress = std::time::Instant::now();
            }
        }
        if length != asset.size || format!("{:x}", hash.finalize()) != asset.hash {
            return Err(Error::InvalidRemote);
        }
        output.sync_all().await?;
        drop(output);
        temp_path
            .persist(cache.join(&asset.hash))
            .map_err(|_| Error::LocalStorage)?;
        Ok(())
    }
}
