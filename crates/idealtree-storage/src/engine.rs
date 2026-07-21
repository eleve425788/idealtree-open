use std::fs;
use std::path::{Path, PathBuf};

use chrono::Utc;
use idealtree_core::Error as CoreError;
use serde::{Deserialize, Serialize};

use crate::object::{ObjectId, StoredObject};

#[derive(Debug, thiserror::Error)]
pub enum StorageError {
    #[error(transparent)]
    Core(#[from] CoreError),

    #[error(transparent)]
    Io(#[from] std::io::Error),

    #[error(transparent)]
    Json(#[from] serde_json::Error),
}

pub type Result<T> = std::result::Result<T, StorageError>;

#[derive(Debug, Clone, Serialize, Deserialize)]
struct ObjectIndexEntry {
    id: ObjectId,
    key: String,
    size: u64,
    content_type: Option<String>,
    created_at: chrono::DateTime<Utc>,
    updated_at: chrono::DateTime<Utc>,
    blob_path: PathBuf,
}

/// Filesystem-backed storage engine with a content-addressable blob store.
pub struct StorageEngine {
    root: PathBuf,
    index_path: PathBuf,
    blobs_dir: PathBuf,
    index: Vec<ObjectIndexEntry>,
}

impl StorageEngine {
    pub fn open(root: impl AsRef<Path>) -> Result<Self> {
        let root = root.as_ref().to_path_buf();
        fs::create_dir_all(&root)?;
        fs::create_dir_all(root.join("blobs"))?;

        let index_path = root.join("index.json");
        let index = if index_path.exists() {
            let contents = fs::read_to_string(&index_path)?;
            serde_json::from_str(&contents)?
        } else {
            Vec::new()
        };

        Ok(Self {
            blobs_dir: root.join("blobs"),
            index_path,
            root,
            index,
        })
    }

    pub fn put(
        &mut self,
        key: impl Into<String>,
        data: Vec<u8>,
        content_type: Option<String>,
    ) -> Result<StoredObject> {
        let key = key.into();
        let object = StoredObject::new(key.clone(), data, content_type);
        let blob_path = self.blob_path(&object.id);

        if let Some(parent) = blob_path.parent() {
            fs::create_dir_all(parent)?;
        }
        fs::write(&blob_path, &object.data)?;

        let entry = ObjectIndexEntry {
            id: object.id.clone(),
            key: key.clone(),
            size: object.size,
            content_type: object.content_type.clone(),
            created_at: object.created_at,
            updated_at: object.updated_at,
            blob_path,
        };

        if let Some(existing) = self.index.iter_mut().find(|item| item.key == key) {
            *existing = entry;
        } else {
            self.index.push(entry);
        }

        self.persist_index()?;
        Ok(object)
    }

    pub fn get(&self, key: &str) -> Result<StoredObject> {
        let entry = self
            .index
            .iter()
            .find(|item| item.key == key)
            .ok_or_else(|| CoreError::ObjectNotFound(key.to_string()))?;

        let data = fs::read(&entry.blob_path)?;
        Ok(StoredObject {
            id: entry.id.clone(),
            key: entry.key.clone(),
            size: entry.size,
            content_type: entry.content_type.clone(),
            created_at: entry.created_at,
            updated_at: entry.updated_at,
            data,
        })
    }

    pub fn delete(&mut self, key: &str) -> Result<()> {
        let position = self
            .index
            .iter()
            .position(|item| item.key == key)
            .ok_or_else(|| CoreError::ObjectNotFound(key.to_string()))?;

        let entry = self.index.remove(position);
        if entry.blob_path.exists() {
            fs::remove_file(entry.blob_path)?;
        }

        self.persist_index()?;
        Ok(())
    }

    pub fn list(&self) -> Vec<StoredObject> {
        self.index
            .iter()
            .filter_map(|entry| self.get(&entry.key).ok())
            .collect()
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    fn blob_path(&self, id: &ObjectId) -> PathBuf {
        let hash = id.as_str();
        self.blobs_dir.join(&hash[..2]).join(hash)
    }

    fn persist_index(&self) -> Result<()> {
        let contents = serde_json::to_string_pretty(&self.index)?;
        fs::write(&self.index_path, contents)?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn put_get_delete_roundtrip() {
        let dir = tempdir().unwrap();
        let mut engine = StorageEngine::open(dir.path()).unwrap();

        let object = engine
            .put("avatar.png", b"binary-data".to_vec(), Some("image/png".into()))
            .unwrap();
        assert_eq!(object.key, "avatar.png");

        let loaded = engine.get("avatar.png").unwrap();
        assert_eq!(loaded.data, b"binary-data");

        engine.delete("avatar.png").unwrap();
        assert!(engine.get("avatar.png").is_err());
    }
}
