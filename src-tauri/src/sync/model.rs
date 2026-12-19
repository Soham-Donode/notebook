use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, BTreeSet};

pub const FORMAT: u32 = 2;
pub const NOTEBOOK_SCHEMA: u32 = 14;
pub const MAX_METADATA: u64 = 24 * 1024 * 1024;
pub const MAX_ASSET: u64 = 64 * 1024 * 1024;
pub const WORKSPACE: &str = "@workspace";
pub type Result<T> = std::result::Result<T, Error>;

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Error {
    Configuration,
    Credentials,
    Authentication,
    Cancelled,
    Offline,
    RateLimited,
    StorageFull,
    DrivePermission,
    MissingRoot,
    InvalidRemote,
    Incompatible,
    LocalStorage,
    LocalChanged,
    ConflictChanged,
    Busy,
    Transfer,
}
impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        Self::LocalStorage
    }
}
impl From<rusqlite::Error> for Error {
    fn from(_: rusqlite::Error) -> Self {
        Self::LocalStorage
    }
}
impl From<reqwest::Error> for Error {
    fn from(error: reqwest::Error) -> Self {
        if error.is_timeout() || error.is_connect() {
            Self::Offline
        } else {
            Self::Transfer
        }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
pub struct Account {
    pub id: String,
    pub label: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Asset {
    pub hash: String,
    pub size: u64,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq, Eq)]
pub struct Content {
    pub metadata: Value,
    pub assets: BTreeMap<String, Asset>,
}
impl Content {
    pub fn checksum(&self) -> String {
        digest(&serde_json::to_vec(self).expect("serializable content"))
    }
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Revision {
    pub format: u32,
    pub schema: u32,
    pub id: String,
    pub object: String,
    pub parents: BTreeSet<String>,
    pub device: String,
    pub timestamp: u64,
    // None is an explicit permanent-deletion tombstone. Trash remains metadata.
    pub content: Option<Content>,
    pub checksum: String,
}

pub fn digest(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
pub fn checksum(content: Option<&Content>) -> String {
    content
        .map(Content::checksum)
        .unwrap_or_else(|| digest(b"Notebook deletion v1"))
}
pub fn safe_id(s: &str) -> bool {
    !s.is_empty()
        && s.len() <= 128
        && s.bytes()
            .all(|c| c.is_ascii_alphanumeric() || c == b'_' || c == b'-')
}
pub fn safe_hash(s: &str) -> bool {
    s.len() == 64
        && s.bytes()
            .all(|b| b.is_ascii_digit() || (b'a'..=b'f').contains(&b))
}
pub fn timestamp() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}
pub fn id() -> String {
    uuid::Uuid::new_v4().to_string()
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Base {
    pub checksum: String,
    pub heads: BTreeSet<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct Conflict {
    pub object: String,
    pub name: String,
    pub local: bool,
    pub local_checksum: String,
    pub revisions: Vec<ConflictVersion>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
pub struct ConflictVersion {
    pub id: String,
    pub device: String,
    pub timestamp: u64,
    pub name: String,
    pub sections: usize,
    pub deleted: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq, Eq)]
#[serde(default)]
pub struct RemoteFile {
    pub id: String,
    /// "notebook-dir" | "asset-dir" | "notebook" | "workspace" | "asset"
    pub kind: String,
    /// Notebook ID, "@workspace", or owning notebook ID for assets/folders.
    pub key: String,
    /// Actual file or folder name on Google Drive.
    pub name: String,
    /// Parent Google Drive folder ID.
    pub parent_id: String,
    /// Subdirectory under the notebook folder ("images" | "audio").
    pub sub: String,
    pub size: u64,
    pub hash: Option<String>,
    /// Revision metadata stored in Drive appProperties on notebook.json / workspace.json.
    pub rev: String,
    pub parent_rev: String,
    pub checksum: String,
    pub device: String,
    pub timestamp: u64,
    pub deleted: bool,
    pub trashed: bool,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
pub struct Library {
    pub root: String,
    pub approved: bool,
    pub paused: bool,
    pub automatic: bool,
    pub token: Option<String>,
    pub files: BTreeMap<String, RemoteFile>,
    pub bases: BTreeMap<String, Base>,
    pub conflicts: Vec<Conflict>,
    pub last_sync: Option<u64>,
    pub attempts: u32,
    pub retry_at: u64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct Preview {
    pub local_notebooks: usize,
    pub cloud_notebooks: usize,
    pub upload_bytes: u64,
    pub possible_conflicts: usize,
}
