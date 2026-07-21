use std::path::Path;

use chrono::Utc;
use idealtree_core::{
    ChangeOperation, Error as CoreError, NodeId, Record, VectorClock,
};
use rusqlite::{params, Connection};
use serde_json;
use uuid::Uuid;

#[derive(Debug, thiserror::Error)]
pub enum DbError {
    #[error(transparent)]
    Core(#[from] CoreError),

    #[error(transparent)]
    Sqlite(#[from] rusqlite::Error),

    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

pub type Result<T> = std::result::Result<T, DbError>;

/// SQLite-backed local database with an append-only change log.
pub struct LocalDatabase {
    conn: Connection,
    node_id: NodeId,
    clock: VectorClock,
}

impl LocalDatabase {
    pub fn open(path: impl AsRef<Path>, node_id: NodeId) -> Result<Self> {
        let conn = Connection::open(path)?;
        let mut db = Self {
            conn,
            node_id,
            clock: VectorClock::default(),
        };
        db.migrate()?;
        db.load_clock()?;
        Ok(db)
    }

    pub fn node_id(&self) -> NodeId {
        self.node_id
    }

    pub fn vector_clock(&self) -> &VectorClock {
        &self.clock
    }

    pub fn put(
        &mut self,
        collection: &str,
        key: &str,
        value: &[u8],
    ) -> Result<Record> {
        let mut clock = self.clock.clone();
        clock.increment(self.node_id);

        let record = Record::put(
            Uuid::new_v4(),
            collection,
            key,
            value.to_vec(),
            clock.clone(),
            self.node_id,
        );

        self.write_record(&record)?;
        self.clock = clock;
        self.persist_clock()?;
        Ok(record)
    }

    pub fn get(&self, collection: &str, key: &str) -> Result<Record> {
        let mut stmt = self.conn.prepare(
            "SELECT payload, tombstone FROM records
             WHERE collection = ?1 AND key = ?2
             ORDER BY updated_at DESC
             LIMIT 1",
        )?;

        let result = stmt.query_row(params![collection, key], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        });

        match result {
            Ok((payload, tombstone)) if tombstone == 0 => {
                serde_json::from_str(&payload).map_err(DbError::from)
            }
            Ok(_) => Err(CoreError::RecordNotFound {
                collection: collection.to_string(),
                key: key.to_string(),
            }
            .into()),
            Err(rusqlite::Error::QueryReturnedNoRows) => Err(CoreError::RecordNotFound {
                collection: collection.to_string(),
                key: key.to_string(),
            }
            .into()),
            Err(error) => Err(error.into()),
        }
    }

    pub fn delete(&mut self, collection: &str, key: &str) -> Result<Record> {
        let mut clock = self.clock.clone();
        clock.increment(self.node_id);

        let record = Record::delete(
            Uuid::new_v4(),
            collection,
            key,
            clock.clone(),
            self.node_id,
        );

        self.write_record(&record)?;
        self.clock = clock;
        self.persist_clock()?;
        Ok(record)
    }

    pub fn list(&self, collection: &str) -> Result<Vec<Record>> {
        let mut stmt = self.conn.prepare(
            "SELECT payload, tombstone FROM records
             WHERE collection = ?1
             ORDER BY key ASC, updated_at DESC",
        )?;

        let rows = stmt.query_map(params![collection], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, i64>(1)?))
        })?;

        let mut seen = std::collections::HashSet::new();
        let mut records = Vec::new();
        for row in rows {
            let (payload, tombstone) = row?;
            let record: Record = serde_json::from_str(&payload)?;
            if !seen.insert(record.key.clone()) {
                continue;
            }
            if tombstone == 0 {
                records.push(record);
            }
        }

        records.sort_by(|a, b| a.key.cmp(&b.key));
        Ok(records)
    }

    pub fn changes_since(&self, since: chrono::DateTime<Utc>) -> Result<Vec<Record>> {
        let mut stmt = self.conn.prepare(
            "SELECT payload FROM change_log
             WHERE changed_at > ?1
             ORDER BY changed_at ASC",
        )?;

        let rows = stmt.query_map(params![since.to_rfc3339()], |row| row.get::<_, String>(0))?;
        let mut records = Vec::new();
        for row in rows {
            records.push(serde_json::from_str(&row?)?);
        }
        Ok(records)
    }

    pub fn apply_remote(&mut self, record: Record) -> Result<bool> {
        let existing = self
            .get(&record.collection, &record.key)
            .ok();

        let should_apply = match existing {
            None => true,
            Some(current) => record.clock.dominates(&current.clock)
                || (!current.clock.dominates(&record.clock)
                    && record.updated_at >= current.updated_at),
        };

        if should_apply {
            self.write_record(&record)?;
            self.clock.merge(&record.clock);
            self.persist_clock()?;
        }

        Ok(should_apply)
    }

    fn write_record(&self, record: &Record) -> Result<()> {
        let payload = serde_json::to_string(record)?;
        let tombstone = matches!(record.operation, ChangeOperation::Delete);

        self.conn.execute(
            "INSERT INTO records (id, collection, key, payload, tombstone, updated_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                record.id.to_string(),
                record.collection,
                record.key,
                payload,
                tombstone as i64,
                record.updated_at.to_rfc3339(),
            ],
        )?;

        self.conn.execute(
            "INSERT INTO change_log (record_id, payload, changed_at)
             VALUES (?1, ?2, ?3)",
            params![
                record.id.to_string(),
                payload,
                record.updated_at.to_rfc3339(),
            ],
        )?;

        Ok(())
    }

    fn migrate(&self) -> Result<()> {
        self.conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS records (
                id TEXT PRIMARY KEY,
                collection TEXT NOT NULL,
                key TEXT NOT NULL,
                payload TEXT NOT NULL,
                tombstone INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
             );
             CREATE INDEX IF NOT EXISTS idx_records_collection_key
                ON records(collection, key);
             CREATE TABLE IF NOT EXISTS change_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                record_id TEXT NOT NULL,
                payload TEXT NOT NULL,
                changed_at TEXT NOT NULL
             );
             CREATE TABLE IF NOT EXISTS metadata (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
             );",
        )?;
        Ok(())
    }

    fn load_clock(&mut self) -> Result<()> {
        let mut stmt = self
            .conn
            .prepare("SELECT value FROM metadata WHERE key = 'vector_clock'")?;

        let clock = match stmt.query_row([], |row| row.get::<_, String>(0)) {
            Ok(value) => serde_json::from_str(&value)?,
            Err(rusqlite::Error::QueryReturnedNoRows) => VectorClock::default(),
            Err(error) => return Err(error.into()),
        };

        self.clock = clock;
        Ok(())
    }

    fn persist_clock(&self) -> Result<()> {
        let value = serde_json::to_string(&self.clock)?;
        self.conn.execute(
            "INSERT INTO metadata (key, value) VALUES ('vector_clock', ?1)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![value],
        )?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn put_get_delete_records() {
        let dir = tempdir().unwrap();
        let path = dir.path().join("test.db");
        let node_id = NodeId::new();
        let mut db = LocalDatabase::open(&path, node_id).unwrap();

        db.put("users", "alice", b"{}").unwrap();
        let record = db.get("users", "alice").unwrap();
        assert_eq!(record.key, "alice");

        db.delete("users", "alice").unwrap();
        assert!(db.get("users", "alice").is_err());
    }
}
