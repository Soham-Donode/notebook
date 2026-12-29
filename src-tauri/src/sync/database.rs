use super::model::*;
use rusqlite::{params, Connection, OptionalExtension};
use serde::{de::DeserializeOwned, Serialize};
use std::{
    fs,
    path::{Path, PathBuf},
};

pub struct Database(PathBuf);
impl Database {
    pub fn new(dir: &Path) -> Result<Self> {
        fs::create_dir_all(dir)?;
        let db = Self(dir.join("drive-sync.sqlite3"));
        let mut connection = db.connection()?;
        let _ = connection.pragma_update(None, "journal_mode", "WAL");
        let transaction =
            connection.transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let version: u32 = transaction.pragma_query_value(None, "user_version", |r| r.get(0))?;
        if version == 2 {
            transaction.commit()?;
            Self::restrict_permissions(&db.0);
            return Ok(db);
        }
        if version > 2 {
            return Err(Error::Incompatible);
        }
        transaction.execute_batch("
            CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS libraries(account TEXT PRIMARY KEY, data TEXT NOT NULL);
            CREATE TABLE IF NOT EXISTS operations(account TEXT NOT NULL, key TEXT NOT NULL, remote_id TEXT NOT NULL,
                PRIMARY KEY(account,key));
            CREATE TABLE IF NOT EXISTS revisions(account TEXT NOT NULL, file TEXT NOT NULL, data TEXT NOT NULL,
                PRIMARY KEY(account,file));
            CREATE TABLE IF NOT EXISTS pending_local(account TEXT NOT NULL, object TEXT NOT NULL,
                kind TEXT NOT NULL, generation TEXT NOT NULL, PRIMARY KEY(account,object));
            DELETE FROM libraries;
            DELETE FROM operations;
            DELETE FROM revisions;
            DELETE FROM pending_local;
            PRAGMA user_version = 2;
        ")?;
        transaction.commit()?;
        Self::restrict_permissions(&db.0);
        Ok(db)
    }

    fn restrict_permissions(path: &Path) {
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            let _ = fs::set_permissions(path, fs::Permissions::from_mode(0o600));
        }
        #[cfg(not(unix))]
        let _ = path;
    }

    fn connection(&self) -> Result<Connection> {
        let conn = Connection::open(&self.0)?;
        conn.busy_timeout(std::time::Duration::from_secs(5))?;
        Ok(conn)
    }

    fn decode<T: DeserializeOwned>(raw: String) -> Result<T> {
        serde_json::from_str(&raw).map_err(|_| Error::LocalStorage)
    }
    fn encode(value: &impl Serialize) -> Result<String> {
        serde_json::to_string(value).map_err(|_| Error::LocalStorage)
    }

    pub fn setting<T: DeserializeOwned>(&self, key: &str) -> Result<Option<T>> {
        self.connection()?
            .query_row("SELECT data FROM settings WHERE key=?1", [key], |r| {
                r.get::<_, String>(0)
            })
            .optional()?
            .filter(|raw| raw.trim() != "null")
            .map(Self::decode)
            .transpose()
    }

    pub fn remove_setting(&self, key: &str) -> Result<()> {
        self.connection()?
            .execute("DELETE FROM settings WHERE key=?1", [key])?;
        Ok(())
    }

    pub fn set_setting(&self, key: &str, data: &impl Serialize) -> Result<()> {
        self.connection()?.execute(
            "INSERT OR REPLACE INTO settings VALUES(?1,?2)",
            params![key, Self::encode(data)?],
        )?;
        Ok(())
    }

    pub fn library(&self, account: &str) -> Result<Library> {
        Ok(self
            .connection()?
            .query_row(
                "SELECT data FROM libraries WHERE account=?1",
                [account],
                |r| r.get(0),
            )
            .optional()?
            .map(Self::decode)
            .transpose()?
            .unwrap_or_default())
    }

    pub fn save(&self, account: &str, library: &Library) -> Result<()> {
        self.connection()?.execute(
            "INSERT OR REPLACE INTO libraries VALUES(?1,?2)",
            params![account, Self::encode(library)?],
        )?;
        Ok(())
    }

    pub fn operation(&self, account: &str, key: &str) -> Result<Option<String>> {
        Ok(self
            .connection()?
            .query_row(
                "SELECT remote_id FROM operations WHERE account=?1 AND key=?2",
                params![account, key],
                |r| r.get(0),
            )
            .optional()?)
    }

    pub fn reserve(&self, account: &str, key: &str, remote: &str) -> Result<()> {
        self.connection()?.execute(
            "INSERT INTO operations VALUES(?1,?2,?3)",
            params![account, key, remote],
        )?;
        Ok(())
    }

    pub fn revision(&self, account: &str, file: &str) -> Result<Option<Revision>> {
        self.connection()?
            .query_row(
                "SELECT data FROM revisions WHERE account=?1 AND file=?2",
                params![account, file],
                |r| r.get(0),
            )
            .optional()?
            .map(Self::decode)
            .transpose()
    }

    pub fn store_revision(&self, account: &str, file: &str, rev: &Revision) -> Result<()> {
        self.connection()?.execute(
            "INSERT OR REPLACE INTO revisions VALUES(?1,?2,?3)",
            params![account, file, Self::encode(rev)?],
        )?;
        Ok(())
    }

    pub fn queued(&self, account: &str, object: &str, kind: &str) -> Result<()> {
        self.connection()?.execute(
            "INSERT OR REPLACE INTO pending_local VALUES(?1,?2,?3,?4)",
            params![account, object, kind, id()],
        )?;
        Ok(())
    }

    pub fn pending(&self, account: &str) -> Result<Vec<(String, (String, String))>> {
        let conn = self.connection()?;
        let mut statement =
            conn.prepare("SELECT object,kind,generation FROM pending_local WHERE account=?1")?;
        let entries =
            statement.query_map([account], |r| Ok((r.get(0)?, (r.get(1)?, r.get(2)?))))?;
        Ok(entries.collect::<rusqlite::Result<_>>()?)
    }

    pub fn acknowledge(&self, account: &str, object: &str, generation: Option<&str>) -> Result<()> {
        if let Some(generation) = generation {
            self.connection()?.execute(
                "DELETE FROM pending_local WHERE account=?1 AND object=?2 AND generation=?3",
                params![account, object, generation],
            )?;
        }
        Ok(())
    }
}
