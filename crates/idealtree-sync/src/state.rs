use std::path::Path;

use chrono::{DateTime, Utc};
use idealtree_core::{NodeId, Record};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct PeerState {
    pub node_id: NodeId,
    pub last_synced_at: DateTime<Utc>,
}

/// Persistent sync state for a local node.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncState {
    pub node_id: NodeId,
    pub last_push_at: DateTime<Utc>,
    pub last_pull_at: DateTime<Utc>,
    pub peers: Vec<PeerState>,
}

impl SyncState {
    pub fn new(node_id: NodeId) -> Self {
        let now = Utc::now();
        Self {
            node_id,
            last_push_at: now,
            last_pull_at: now,
            peers: Vec::new(),
        }
    }

    pub fn load(path: impl AsRef<Path>, node_id: NodeId) -> Result<Self, std::io::Error> {
        let path = path.as_ref();
        if !path.exists() {
            return Ok(Self::new(node_id));
        }

        let contents = std::fs::read_to_string(path)?;
        serde_json::from_str(&contents).map_err(std::io::Error::other)
    }

    pub fn save(&self, path: impl AsRef<Path>) -> Result<(), std::io::Error> {
        let contents = serde_json::to_string_pretty(self)
            .map_err(std::io::Error::other)?;
        std::fs::write(path, contents)
    }

    pub fn peer_last_sync(&self, node_id: NodeId) -> Option<DateTime<Utc>> {
        self.peers
            .iter()
            .find(|peer| peer.node_id == node_id)
            .map(|peer| peer.last_synced_at)
    }

    pub fn mark_peer_synced(&mut self, node_id: NodeId, at: DateTime<Utc>) {
        if let Some(peer) = self.peers.iter_mut().find(|peer| peer.node_id == node_id) {
            peer.last_synced_at = at;
        } else {
            self.peers.push(PeerState {
                node_id,
                last_synced_at: at,
            });
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncBatch {
    pub from: NodeId,
    pub records: Vec<Record>,
    pub exported_at: DateTime<Utc>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct SyncReport {
    pub pushed: usize,
    pub pulled: usize,
    pub applied: usize,
    pub skipped: usize,
}
