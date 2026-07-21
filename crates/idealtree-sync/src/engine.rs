use std::path::Path;

use chrono::Utc;
use idealtree_core::{NodeConfig, NodeId};
use idealtree_db::LocalDatabase;

use crate::state::{SyncBatch, SyncReport, SyncState};

#[derive(Debug, thiserror::Error)]
pub enum SyncError {
    #[error(transparent)]
    Core(#[from] idealtree_core::Error),

    #[error(transparent)]
    Db(#[from] idealtree_db::DbError),

    #[error(transparent)]
    Io(#[from] std::io::Error),

    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

pub type Result<T> = std::result::Result<T, SyncError>;

/// Coordinates offline-first synchronization between IdealTree nodes.
pub struct SyncEngine {
    config: NodeConfig,
    state: SyncState,
}

impl SyncEngine {
    pub fn open(config: NodeConfig) -> Result<Self> {
        let state = SyncState::load(config.sync_state_path(), config.node_id)?;
        Ok(Self { config, state })
    }

    pub fn state(&self) -> &SyncState {
        &self.state
    }

    pub fn export_changes(&self, since: chrono::DateTime<Utc>) -> Result<SyncBatch> {
        let db = LocalDatabase::open(self.config.database_path(), self.config.node_id)?;
        let records = db.changes_since(since)?;
        Ok(SyncBatch {
            from: self.config.node_id,
            records,
            exported_at: Utc::now(),
        })
    }

    pub fn import_batch(&mut self, batch: SyncBatch) -> Result<SyncReport> {
        let mut db = LocalDatabase::open(self.config.database_path(), self.config.node_id)?;
        let mut applied = 0;
        let mut skipped = 0;

        for record in batch.records {
            if db.apply_remote(record)? {
                applied += 1;
            } else {
                skipped += 1;
            }
        }

        let now = Utc::now();
        self.state.mark_peer_synced(batch.from, now);
        self.state.last_pull_at = now;
        self.state.save(self.config.sync_state_path())?;

        Ok(SyncReport {
            pushed: 0,
            pulled: applied + skipped,
            applied,
            skipped,
        })
    }

    pub fn sync_with_peer(
        &mut self,
        peer_id: NodeId,
        peer_batch: SyncBatch,
    ) -> Result<(SyncBatch, SyncReport)> {
        let since = self
            .state
            .peer_last_sync(peer_id)
            .unwrap_or_else(|| chrono::DateTime::from_timestamp(0, 0).unwrap());

        let outgoing = self.export_changes(since)?;
        let report = self.import_batch(peer_batch)?;

        let now = Utc::now();
        self.state.last_push_at = now;
        self.state.save(self.config.sync_state_path())?;

        Ok((outgoing, report))
    }

    pub fn write_batch_file(&self, path: impl AsRef<Path>, batch: &SyncBatch) -> Result<()> {
        let contents = serde_json::to_string_pretty(batch)?;
        std::fs::write(path, contents)?;
        Ok(())
    }

    pub fn read_batch_file(path: impl AsRef<Path>) -> Result<SyncBatch> {
        let contents = std::fs::read_to_string(path)?;
        Ok(serde_json::from_str(&contents)?)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use idealtree_core::NodeConfig;
    use tempfile::tempdir;

    #[test]
    fn sync_between_two_nodes() {
        let dir_a = tempdir().unwrap();
        let dir_b = tempdir().unwrap();

        let config_a = NodeConfig::init(Some(dir_a.path().to_path_buf())).unwrap();
        let config_b = NodeConfig::init(Some(dir_b.path().to_path_buf())).unwrap();

        let mut db_a = LocalDatabase::open(config_a.database_path(), config_a.node_id).unwrap();
        db_a.put("notes", "welcome", b"hello from a").unwrap();

        let sync_a = SyncEngine::open(config_a.clone()).unwrap();
        let mut sync_b = SyncEngine::open(config_b.clone()).unwrap();

        let batch_a = sync_a
            .export_changes(chrono::DateTime::from_timestamp(0, 0).unwrap())
            .unwrap();
        let report_b = sync_b.import_batch(batch_a).unwrap();
        assert_eq!(report_b.applied, 1);

        let db_b = LocalDatabase::open(config_b.database_path(), config_b.node_id).unwrap();
        let record = db_b.get("notes", "welcome").unwrap();
        assert_eq!(record.value, Some(b"hello from a".to_vec()));
    }
}
