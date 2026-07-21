use std::collections::BTreeMap;

use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

use crate::node::NodeId;

pub type RecordId = Uuid;

/// Logical vector clock for tracking distributed changes.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct VectorClock {
    entries: BTreeMap<NodeId, u64>,
}

impl VectorClock {
    pub fn increment(&mut self, node_id: NodeId) -> u64 {
        let counter = self.entries.entry(node_id).or_insert(0);
        *counter += 1;
        *counter
    }

    pub fn merge(&mut self, other: &VectorClock) {
        for (node_id, counter) in &other.entries {
            let current = self.entries.entry(*node_id).or_insert(0);
            *current = (*current).max(*counter);
        }
    }

    pub fn get(&self, node_id: NodeId) -> u64 {
        self.entries.get(&node_id).copied().unwrap_or(0)
    }

    pub fn dominates(&self, other: &VectorClock) -> bool {
        let mut strictly_greater = false;

        for (node_id, counter) in &other.entries {
            if self.get(*node_id) < *counter {
                return false;
            }
            if self.get(*node_id) > *counter {
                strictly_greater = true;
            }
        }

        for (node_id, counter) in &self.entries {
            if other.get(*node_id) < *counter {
                strictly_greater = true;
            }
        }

        strictly_greater
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ChangeOperation {
    Put,
    Delete,
}

/// A replicated record stored in the local database.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Record {
    pub id: RecordId,
    pub collection: String,
    pub key: String,
    pub value: Option<Vec<u8>>,
    pub operation: ChangeOperation,
    pub clock: VectorClock,
    pub updated_at: DateTime<Utc>,
    pub updated_by: NodeId,
}

impl Record {
    pub fn put(
        id: RecordId,
        collection: impl Into<String>,
        key: impl Into<String>,
        value: Vec<u8>,
        clock: VectorClock,
        updated_by: NodeId,
    ) -> Self {
        Self {
            id,
            collection: collection.into(),
            key: key.into(),
            value: Some(value),
            operation: ChangeOperation::Put,
            clock,
            updated_at: Utc::now(),
            updated_by,
        }
    }

    pub fn delete(
        id: RecordId,
        collection: impl Into<String>,
        key: impl Into<String>,
        clock: VectorClock,
        updated_by: NodeId,
    ) -> Self {
        Self {
            id,
            collection: collection.into(),
            key: key.into(),
            value: None,
            operation: ChangeOperation::Delete,
            clock,
            updated_at: Utc::now(),
            updated_by,
        }
    }
}
