//! Local distributed storage engine with content-addressable blob support.

pub mod engine;
pub mod object;

pub use engine::StorageEngine;
pub use object::{ObjectId, StoredObject};
