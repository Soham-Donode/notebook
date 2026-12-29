use super::model::*;
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet, HashMap},
    fs::{self, File},
    io::{BufReader, Read, Write},
    path::{Path, PathBuf},
    time::SystemTime,
};

#[derive(Clone)]
pub struct LocalObject {
    pub folder: PathBuf,
    pub original: Value,
    pub content: Content,
    pub files: BTreeMap<String, PathBuf>,
}
pub type Snapshot = BTreeMap<String, LocalObject>;

#[derive(Default)]
pub struct LocalScan {
    hashes: HashMap<PathBuf, (Option<SystemTime>, Asset)>,
}

fn read_json(path: &Path) -> Result<Value> {
    if !fs::symlink_metadata(path)?.is_file() {
        return Err(Error::LocalStorage);
    }
    let mut bytes = Vec::new();
    File::open(path)?
        .take(MAX_METADATA + 1)
        .read_to_end(&mut bytes)?;
    if bytes.len() as u64 > MAX_METADATA {
        return Err(Error::LocalStorage);
    }
    serde_json::from_slice(&bytes).map_err(|_| Error::LocalStorage)
}

pub fn asset_path(key: &str) -> Result<PathBuf> {
    let (prefix, tail) = key.split_once(':').ok_or(Error::InvalidRemote)?;
    if tail.len() > 220 || !tail.split(':').all(safe_id) {
        return Err(Error::InvalidRemote);
    }
    let (dir, ext) = match prefix {
        "page" | "img" => ("images", "jpg"),
        "pdftext" => ("images", "json"),
        "audio" if tail.starts_with("m4a:") => ("audio", "m4a"),
        "audio" if tail.starts_with("webm:") => ("audio", "webm"),
        _ => return Err(Error::InvalidRemote),
    };
    Ok(Path::new(dir).join(format!("{}.{}", key.replace(':', "_"), ext)))
}

pub fn asset_parts(key: &str) -> Result<(String, String)> {
    let rel = asset_path(key)?;
    let sub = rel
        .parent()
        .and_then(|p| p.to_str())
        .ok_or(Error::InvalidRemote)?
        .to_owned();
    let name = rel
        .file_name()
        .and_then(|p| p.to_str())
        .ok_or(Error::InvalidRemote)?
        .to_owned();
    Ok((sub, name))
}

pub fn asset_mime(name: &str) -> &'static str {
    if name.ends_with(".json") {
        "application/json"
    } else if name.ends_with(".m4a") {
        "audio/mp4"
    } else if name.ends_with(".webm") {
        "audio/webm"
    } else {
        "image/jpeg"
    }
}

fn is_windows_reserved_name(name: &str) -> bool {
    let stem = name.split('.').next().unwrap_or(name);
    matches!(
        stem.to_ascii_uppercase().as_str(),
        "CON"
            | "PRN"
            | "AUX"
            | "NUL"
            | "COM1"
            | "COM2"
            | "COM3"
            | "COM4"
            | "COM5"
            | "COM6"
            | "COM7"
            | "COM8"
            | "COM9"
            | "LPT1"
            | "LPT2"
            | "LPT3"
            | "LPT4"
            | "LPT5"
            | "LPT6"
            | "LPT7"
            | "LPT8"
            | "LPT9"
    )
}

pub fn safe_folder_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 200
        && !name.starts_with('.')
        && !["images", "audio", "notes", "documents"]
            .iter()
            .any(|reserved| name.eq_ignore_ascii_case(reserved))
        && !is_windows_reserved_name(name)
        && !name.ends_with(['.', ' '])
        && !name.chars().any(|c| {
            matches!(c, '/' | '\\' | ':' | '*' | '?' | '"' | '<' | '>' | '|' | '\0')
                || (c as u32) < 0x20
        })
}

pub fn asset_keys(notebook: &Value) -> Result<BTreeSet<String>> {
    let mut keys = BTreeSet::new();
    let sections = notebook["sections"]
        .as_array()
        .ok_or(Error::InvalidRemote)?;
    let mut ids = BTreeSet::new();
    for section in sections {
        if !section["id"].as_str().is_some_and(safe_id) || !section["name"].is_string() {
            return Err(Error::InvalidRemote);
        }
        for element in section["elements"].as_array().ok_or(Error::InvalidRemote)? {
            if !element["id"]
                .as_str()
                .is_some_and(|id| safe_id(id) && ids.insert(id))
            {
                return Err(Error::InvalidRemote);
            }
            let names: &[&str] = match element["type"].as_str() {
                Some("pdf-page") => &["imageKey", "textKey"],
                Some("image") => &["imageKey"],
                Some("audio") => &["audioKey"],
                Some("text" | "ink" | "arrow" | "rect" | "embed" | "resource") => &[],
                _ => return Err(Error::Incompatible),
            };
            for name in names {
                if *name == "textKey" && element[*name].is_null() {
                    continue;
                }
                let key = element[*name].as_str().ok_or(Error::InvalidRemote)?;
                asset_path(key)?;
                keys.insert(key.to_owned());
            }
        }
    }
    let paths: BTreeSet<_> = keys
        .iter()
        .map(|key| asset_path(key))
        .collect::<Result<_>>()?;
    if paths.len() != keys.len() {
        return Err(Error::InvalidRemote);
    }
    Ok(keys)
}

pub fn validate_content(object: &str, content: &Content) -> Result<()> {
    if object == WORKSPACE {
        if !content.assets.is_empty() {
            return Err(Error::InvalidRemote);
        }
        for field in ["folders", "tags"] {
            let mut ids = BTreeSet::new();
            for value in content.metadata[field]
                .as_array()
                .ok_or(Error::InvalidRemote)?
            {
                if !value["id"]
                    .as_str()
                    .is_some_and(|id| safe_id(id) && ids.insert(id))
                    || !value["name"].is_string()
                {
                    return Err(Error::InvalidRemote);
                }
            }
        }
    } else if content.metadata["id"] != object
        || !content.metadata["name"].is_string()
        || asset_keys(&content.metadata)? != content.assets.keys().cloned().collect()
    {
        return Err(Error::InvalidRemote);
    }
    if content
        .assets
        .values()
        .any(|a| a.size == 0 || a.size > MAX_ASSET || !safe_hash(&a.hash))
    {
        return Err(Error::InvalidRemote);
    }
    Ok(())
}

pub fn canonical(mut notebook: Value) -> Result<Value> {
    let data = notebook.as_object_mut().ok_or(Error::LocalStorage)?;
    for field in ["folderName", "folderPath", "updatedAt"] {
        data.remove(field);
    }
    for section in data
        .get_mut("sections")
        .and_then(Value::as_array_mut)
        .ok_or(Error::LocalStorage)?
    {
        let section = section.as_object_mut().ok_or(Error::LocalStorage)?;
        for field in ["viewport", "scrollTop", "activePageId"] {
            section.remove(field);
        }
        if let Some(config) = section.get_mut("a4Config").and_then(Value::as_object_mut) {
            config.remove("fitMode");
        }
    }
    Ok(notebook)
}

impl LocalScan {
    pub fn scan(&mut self, root: &Path) -> Result<Snapshot> {
        match fs::symlink_metadata(root) {
            Ok(meta) if meta.is_dir() => {}
            Err(err) if err.kind() == std::io::ErrorKind::NotFound => {
                fs::create_dir_all(root)?;
            }
            _ => return Err(Error::LocalStorage),
        }
        let mut snapshot = BTreeMap::new();
        let folder = root.join("workspace.json");
        let original = if folder.exists() {
            read_json(&folder)?
        } else {
            json!({})
        };
        let content = Content {
            metadata: json!({"folders": original.get("folders").cloned().unwrap_or(json!([])),
                "tags": original.get("tags").cloned().unwrap_or(json!([]))}),
            assets: BTreeMap::new(),
        };
        validate_content(WORKSPACE, &content).map_err(|_| Error::LocalStorage)?;
        snapshot.insert(
            WORKSPACE.to_owned(),
            LocalObject {
                folder,
                original,
                content,
                files: BTreeMap::new(),
            },
        );
        for entry in fs::read_dir(root)? {
            let entry = entry?;
            let name = entry.file_name();
            let name = name.to_string_lossy();
            if name.starts_with(".notebook-import-")
                || name.starts_with(".notebook-sync-")
                || !entry.file_type()?.is_dir()
            {
                continue;
            }
            let folder = entry.path();
            let path = folder.join("notebook.json");
            if !path.try_exists()? {
                continue;
            }
            let original = read_json(&path)?;
            let notebook_id = original["id"]
                .as_str()
                .filter(|id| safe_id(id))
                .ok_or(Error::LocalStorage)?
                .to_owned();
            let mut files = BTreeMap::new();
            let mut assets = BTreeMap::new();
            for key in asset_keys(&original).map_err(|_| Error::LocalStorage)? {
                let relative = asset_path(&key)?;
                let path = if folder.join(&relative).try_exists()? {
                    folder.join(&relative)
                } else {
                    root.join(&relative)
                };
                if !fs::symlink_metadata(path.parent().ok_or(Error::LocalStorage)?)?.is_dir() {
                    return Err(Error::LocalStorage);
                }
                let stat = fs::symlink_metadata(&path)?;
                if !stat.is_file() || stat.len() == 0 || stat.len() > MAX_ASSET {
                    return Err(Error::LocalStorage);
                }
                let modified = stat.modified().ok();
                let asset = if let Some((_mtime, cached)) =
                    self.hashes.get(&path).filter(|(mtime, cached)| {
                        mtime.is_some() && *mtime == modified && cached.size == stat.len()
                    }) {
                    cached.clone()
                } else {
                    let mut sha = Sha256::new();
                    std::io::copy(&mut BufReader::new(File::open(&path)?), &mut sha)?;
                    let asset = Asset {
                        hash: format!("{:x}", sha.finalize()),
                        size: stat.len(),
                    };
                    self.hashes.insert(path.clone(), (modified, asset.clone()));
                    asset
                };
                files.insert(key.clone(), path);
                assets.insert(key, asset);
            }
            let content = Content {
                metadata: canonical(original.clone())?,
                assets,
            };
            if snapshot
                .insert(
                    notebook_id,
                    LocalObject {
                        folder,
                        original,
                        content,
                        files,
                    },
                )
                .is_some()
            {
                return Err(Error::LocalStorage);
            }
        }
        let used: BTreeSet<_> = snapshot
            .values()
            .flat_map(|object| object.files.values().cloned())
            .collect();
        self.hashes.retain(|path, _| used.contains(path));
        Ok(snapshot)
    }
}

fn atomic_json(path: &Path, value: &Value) -> Result<()> {
    let dir = path.parent().ok_or(Error::LocalStorage)?;
    let mut file = tempfile::NamedTempFile::new_in(dir)?;
    serde_json::to_writer_pretty(file.as_file_mut(), value).map_err(|_| Error::LocalStorage)?;
    file.flush()?;
    file.as_file().sync_all()?;
    file.persist(path).map_err(|_| Error::LocalStorage)?;
    durable_dir(dir)
}

fn durable_dir(path: &Path) -> Result<()> {
    #[cfg(unix)]
    File::open(path)?.sync_all()?;
    #[cfg(not(unix))]
    let _ = path;
    Ok(())
}

pub fn apply(
    root: &Path,
    object: &str,
    old: Option<&LocalObject>,
    content: Option<&Content>,
    cache: &Path,
    sanitized: Option<Value>,
    folder_name: Option<&str>,
) -> Result<String> {
    let Some(content) = content else {
        if object == WORKSPACE {
            return Err(Error::InvalidRemote);
        }
        if let Some(old) = old {
            // Preserve the entire deleted folder for recovery without exposing it to the editor.
            let recovery = root.join(format!(".notebook-sync-recovery-{}", id()));
            fs::rename(&old.folder, recovery)?;
            durable_dir(root)?;
        }
        return Ok(checksum(None));
    };
    let mut content = content.clone();
    if let Some(data) = sanitized {
        content.metadata = data;
    }
    validate_content(object, &content)?;
    if object == WORKSPACE {
        let mut metadata = old.map(|o| o.original.clone()).unwrap_or(json!({}));
        metadata["folders"] = content.metadata["folders"].clone();
        metadata["tags"] = content.metadata["tags"].clone();
        atomic_json(&root.join("workspace.json"), &metadata)?;
        return Ok(content.checksum());
    }
    let folder = old.map(|o| o.folder.clone()).unwrap_or_else(|| {
        if let Some(name) = folder_name.filter(|name| safe_folder_name(name)) {
            let candidate = root.join(name);
            if !candidate.exists() {
                return candidate;
            }
        }
        root.join(format!("synced-{}", id()))
    });
    let stage = if old.is_none() {
        Some(
            tempfile::Builder::new()
                .prefix(".notebook-sync-stage-")
                .tempdir_in(root)?,
        )
    } else {
        None
    };
    let target = match &stage {
        Some(stage) => stage.path(),
        None => &folder,
    };
    for (key, asset) in &content.assets {
        let rel = asset_path(key)?;
        if let Some(previous) = old.and_then(|o| o.content.assets.get(key)) {
            if previous != asset {
                return Err(Error::InvalidRemote);
            }
            if target.join(&rel).exists() {
                continue;
            }
        }
        let path = target.join(rel);
        let parent = path.parent().ok_or(Error::LocalStorage)?;
        fs::create_dir_all(parent)?;
        if !fs::symlink_metadata(parent)?.is_dir() {
            return Err(Error::LocalStorage);
        }
        let mut temp = tempfile::NamedTempFile::new_in(parent)?;
        let cached = cache.join(&asset.hash);
        let source = if cached.is_file() {
            cached
        } else {
            old.and_then(|value| value.files.get(key))
                .cloned()
                .ok_or(Error::LocalStorage)?
        };
        let mut input = File::open(source)?;
        let mut sha = Sha256::new();
        let mut block = [0; 32768];
        let mut size = 0;
        loop {
            let count = input.read(&mut block)?;
            if count == 0 {
                break;
            }
            size += count as u64;
            if size > asset.size {
                return Err(Error::InvalidRemote);
            }
            sha.update(&block[..count]);
            temp.write_all(&block[..count])?;
        }
        if size != asset.size || format!("{:x}", sha.finalize()) != asset.hash {
            return Err(Error::InvalidRemote);
        }
        temp.as_file().sync_all()?;
        // An unreferenced file at this path may terminate an earlier apply. Never replace an existing
        // referenced asset with different bytes. Metadata is published only after the assets.
        temp.persist(&path).map_err(|_| Error::LocalStorage)?;
        durable_dir(parent)?;
    }
    content.metadata = canonical(content.metadata)?;
    let mut data = content.metadata.clone();
    data["updatedAt"] = json!(timestamp());
    data["folderName"] = json!(folder
        .file_name()
        .ok_or(Error::LocalStorage)?
        .to_string_lossy());
    for section in data["sections"]
        .as_array_mut()
        .ok_or(Error::InvalidRemote)?
    {
        let before = old
            .and_then(|o| o.original["sections"].as_array())
            .and_then(|sections| sections.iter().find(|s| s["id"] == section["id"]));
        section["viewport"] = before
            .and_then(|s| s.get("viewport").cloned())
            .unwrap_or(json!({"x":0,"y":0,"zoom":1}));
        if let Some(before) = before {
            for key in ["scrollTop", "activePageId"] {
                if let Some(value) = before.get(key) {
                    section[key] = value.clone();
                }
            }
            if section["a4Config"].is_object() {
                if let Some(mode) = before["a4Config"].get("fitMode") {
                    section["a4Config"]["fitMode"] = mode.clone();
                }
            }
        }
    }
    atomic_json(&target.join("notebook.json"), &data)?;
    if let Some(stage) = stage {
        fs::rename(stage.path(), &folder)?;
        durable_dir(root)?;
    }
    Ok(content.checksum())
}
