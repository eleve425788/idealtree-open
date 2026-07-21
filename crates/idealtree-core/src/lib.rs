//! Shared types and utilities for the IdealTree Open platform.

pub mod config;
pub mod error;
pub mod node;
pub mod record;

pub use config::NodeConfig;
pub use error::{Error, Result};
pub use node::NodeId;
pub use record::{ChangeOperation, Record, RecordId, VectorClock};
