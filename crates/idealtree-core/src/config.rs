use std::path::{Path, PathBuf};

use directories::ProjectDirs;
use serde::{Deserialize, Serialize};

use crate::error::{Error, Result};
use crate::node::NodeId;

/// Configuration for a local IdealTree node.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct NodeConfig {
    pub node_id: NodeId,
    pub data_dir: PathBuf,
    pub version: String,
}

impl NodeConfig {
    pub const VERSION: &'static str = env!("CARGO_PKG_VERSION");

    pub fn new(node_id: NodeId, data_dir: impl Into<PathBuf>) -> Self {
        Self {
            node_id,
            data_dir: data_dir.into(),
            version: Self::VERSION.to_string(),
        }
    }

    pub fn default_data_dir() -> Result<PathBuf> {
        let dirs = ProjectDirs::from("org", "idealtree", "idealtree-open")
            .ok_or_else(|| Error::Config("unable to resolve default data directory".into()))?;
        Ok(dirs.data_dir().to_path_buf())
    }

    pub fn init(data_dir: Option<PathBuf>) -> Result<Self> {
        let data_dir = match data_dir {
            Some(path) => path,
            None => Self::default_data_dir()?,
        };
        std::fs::create_dir_all(&data_dir)?;

        let config_path = Self::config_path(&data_dir);
        if config_path.exists() {
            let contents = std::fs::read_to_string(&config_path)?;
            return serde_json::from_str(&contents).map_err(Error::from);
        }

        let config = Self::new(NodeId::new(), data_dir);
        config.save()?;
        Ok(config)
    }

    pub fn load(data_dir: impl AsRef<Path>) -> Result<Self> {
        let data_dir = data_dir.as_ref().to_path_buf();
        let config_path = Self::config_path(&data_dir);
        if !config_path.exists() {
            return Err(Error::NotInitialized(data_dir));
        }

        let contents = std::fs::read_to_string(config_path)?;
        serde_json::from_str(&contents).map_err(Error::from)
    }

    pub fn save(&self) -> Result<()> {
        std::fs::create_dir_all(&self.data_dir)?;
        let contents = serde_json::to_string_pretty(self)?;
        std::fs::write(Self::config_path(&self.data_dir), contents)?;
        Ok(())
    }

    pub fn storage_dir(&self) -> PathBuf {
        self.data_dir.join("storage")
    }

    pub fn database_path(&self) -> PathBuf {
        self.data_dir.join("local.db")
    }

    pub fn sync_state_path(&self) -> PathBuf {
        self.data_dir.join("sync-state.json")
    }

    fn config_path(data_dir: &Path) -> PathBuf {
        data_dir.join("node.json")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use tempfile::tempdir;

    #[test]
    fn init_and_load_roundtrip() {
        let dir = tempdir().unwrap();
        let config = NodeConfig::init(Some(dir.path().to_path_buf())).unwrap();
        let loaded = NodeConfig::load(dir.path()).unwrap();
        assert_eq!(config.node_id, loaded.node_id);
        assert_eq!(config.data_dir, loaded.data_dir);
    }

    #[test]
    fn load_missing_node_returns_error() {
        let dir = tempdir().unwrap();
        let err = NodeConfig::load(dir.path()).unwrap_err();
        assert!(matches!(err, Error::NotInitialized(_)));
    }
}
