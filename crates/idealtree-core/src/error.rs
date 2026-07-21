use std::io;
use std::path::PathBuf;

use serde_json::Error as JsonError;

#[derive(Debug, thiserror::Error)]
pub enum Error {
    #[error("node is not initialized at {0}")]
    NotInitialized(PathBuf),

    #[error("configuration error: {0}")]
    Config(String),

    #[error("record not found: {collection}/{key}")]
    RecordNotFound { collection: String, key: String },

    #[error("object not found: {0}")]
    ObjectNotFound(String),

    #[error(transparent)]
    Io(#[from] io::Error),

    #[error(transparent)]
    Json(#[from] JsonError),
}

pub type Result<T> = std::result::Result<T, Error>;
