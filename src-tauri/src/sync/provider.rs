use super::model::*;
use std::{collections::BTreeMap, path::Path};

pub enum Source<'a> {
    Bytes(&'a [u8]),
    File(&'a Path),
}

pub struct UploadMeta<'a> {
    pub id: &'a str,
    pub parent_id: &'a str,
    pub name: &'a str,
    pub mime_type: &'a str,
    pub kind: &'a str,
    pub key: &'a str,
    pub sub: &'a str,
    pub rev: &'a str,
    pub parent_rev: &'a str,
    pub checksum: &'a str,
    pub device: &'a str,
    pub timestamp: u64,
    pub deleted: bool,
    pub existing: bool,
}

// The engine owns reconciliation and local transactions. Providers mirror files inside Notebook/.
pub trait Provider {
    async fn root(&mut self, existing: &str, proposed: Option<&str>) -> Result<Option<String>>;
    async fn allocate(&mut self) -> Result<String>;
    async fn changes(
        &mut self,
        root: &str,
        token: Option<&str>,
        files: &mut BTreeMap<String, RemoteFile>,
    ) -> Result<String>;
    async fn ensure_folder(
        &mut self,
        id: &str,
        parent_id: &str,
        name: &str,
        kind: &str,
        key: &str,
        sub: &str,
        existing: Option<&RemoteFile>,
    ) -> Result<RemoteFile>;
    async fn upload(
        &mut self,
        meta: &UploadMeta<'_>,
        source: Source<'_>,
        asset: &Asset,
    ) -> Result<RemoteFile>;
    async fn trash(&mut self, id: &str, trashed: bool) -> Result<()>;
    async fn metadata(&mut self, file: &RemoteFile) -> Result<Vec<u8>>;
    async fn download(&mut self, file: &RemoteFile, asset: &Asset, cache: &Path) -> Result<()>;
}
