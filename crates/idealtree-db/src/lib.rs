//! Local SQLite database with change tracking for offline-first replication.

pub mod database;

pub use database::{DbError, LocalDatabase};
