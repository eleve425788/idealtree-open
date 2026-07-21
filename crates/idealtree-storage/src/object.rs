use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};

/// Content-addressable identifier for stored blobs.
#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize, Deserialize)]
pub struct ObjectId(String);

impl ObjectId {
    pub fn from_hash(hash: &[u8; 32]) -> Self {
        Self(hex::encode(hash))
    }

    pub fn as_str(&self) -> &str {
        &self.0
    }
}

/// Metadata and payload for a stored object.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredObject {
    pub id: ObjectId,
    pub key: String,
    pub size: u64,
    pub content_type: Option<String>,
    pub created_at: DateTime<Utc>,
    pub updated_at: DateTime<Utc>,
    pub data: Vec<u8>,
}

impl StoredObject {
    pub fn new(key: impl Into<String>, data: Vec<u8>, content_type: Option<String>) -> Self {
        let hash = blake3::hash(&data);
        let now = Utc::now();
        Self {
            id: ObjectId::from_hash(hash.as_bytes()),
            key: key.into(),
            size: data.len() as u64,
            content_type,
            created_at: now,
            updated_at: now,
            data,
        }
    }

    pub fn with_data(mut self, data: Vec<u8>) -> Self {
        let hash = blake3::hash(&data);
        self.id = ObjectId::from_hash(hash.as_bytes());
        self.size = data.len() as u64;
        self.updated_at = Utc::now();
        self.data = data;
        self
    }
}
