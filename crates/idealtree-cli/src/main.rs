use std::path::PathBuf;

use anyhow::{Context, Result};
use clap::{Parser, Subcommand};
use idealtree_core::NodeConfig;
use idealtree_db::LocalDatabase;
use idealtree_storage::StorageEngine;
use idealtree_sync::SyncEngine;
use tracing_subscriber::EnvFilter;

#[derive(Parser)]
#[command(
    name = "idealtree",
    version,
    about = "IdealTree Open — edge infrastructure CLI"
)]
struct Cli {
    #[arg(long, global = true)]
    data_dir: Option<PathBuf>,

    #[command(subcommand)]
    command: Commands,
}

#[derive(Subcommand)]
enum Commands {
    /// Initialize a new local IdealTree node
    Init,
    /// Show node status and paths
    Status,
    /// Blob storage operations
    Storage {
        #[command(subcommand)]
        command: StorageCommands,
    },
    /// Local database operations
    Db {
        #[command(subcommand)]
        command: DbCommands,
    },
    /// Synchronization operations
    Sync {
        #[command(subcommand)]
        command: SyncCommands,
    },
}

#[derive(Subcommand)]
enum StorageCommands {
    Put {
        key: String,
        #[arg(long)]
        file: PathBuf,
        #[arg(long)]
        content_type: Option<String>,
    },
    Get {
        key: String,
        #[arg(long)]
        output: Option<PathBuf>,
    },
    List,
    Delete {
        key: String,
    },
}

#[derive(Subcommand)]
enum DbCommands {
    Put {
        collection: String,
        key: String,
        value: String,
    },
    Get {
        collection: String,
        key: String,
    },
    List {
        collection: String,
    },
    Delete {
        collection: String,
        key: String,
    },
}

#[derive(Subcommand)]
enum SyncCommands {
    Export {
        #[arg(long)]
        output: PathBuf,
    },
    Import {
        #[arg(long)]
        input: PathBuf,
    },
}

fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(EnvFilter::from_default_env())
        .init();

    let cli = Cli::parse();

    match cli.command {
        Commands::Init => cmd_init(cli.data_dir),
        Commands::Status => cmd_status(cli.data_dir),
        Commands::Storage { command } => cmd_storage(cli.data_dir, command),
        Commands::Db { command } => cmd_db(cli.data_dir, command),
        Commands::Sync { command } => cmd_sync(cli.data_dir, command),
    }
}

fn load_config(data_dir: Option<PathBuf>) -> Result<NodeConfig> {
    let data_dir = data_dir.unwrap_or_else(|| NodeConfig::default_data_dir().expect("data dir"));
    NodeConfig::load(&data_dir).with_context(|| format!("node not initialized at {}", data_dir.display()))
}

fn cmd_init(data_dir: Option<PathBuf>) -> Result<()> {
    let config = NodeConfig::init(data_dir).context("failed to initialize node")?;
    std::fs::create_dir_all(config.storage_dir())?;

    println!("IdealTree node initialized");
    println!("  node id: {}", config.node_id);
    println!("  data dir: {}", config.data_dir.display());
    Ok(())
}

fn cmd_status(data_dir: Option<PathBuf>) -> Result<()> {
    let config = load_config(data_dir)?;
    let storage = StorageEngine::open(config.storage_dir())?;
    let db = LocalDatabase::open(config.database_path(), config.node_id)?;
    let sync = SyncEngine::open(config.clone())?;

    println!("IdealTree node status");
    println!("  node id: {}", config.node_id);
    println!("  version: {}", config.version);
    println!("  data dir: {}", config.data_dir.display());
    println!("  storage objects: {}", storage.list().len());
    println!("  vector clock entries: {}", db.vector_clock().get(config.node_id));
    println!("  peers tracked: {}", sync.state().peers.len());
    Ok(())
}

fn cmd_storage(data_dir: Option<PathBuf>, command: StorageCommands) -> Result<()> {
    let config = load_config(data_dir)?;
    let mut storage = StorageEngine::open(config.storage_dir())?;

    match command {
        StorageCommands::Put {
            key,
            file,
            content_type,
        } => {
            let data = std::fs::read(&file)
                .with_context(|| format!("failed to read {}", file.display()))?;
            let object = storage.put(key, data, content_type)?;
            println!("stored {} ({})", object.key, object.id.as_str());
        }
        StorageCommands::Get { key, output } => {
            let object = storage.get(&key)?;
            match output {
                Some(path) => {
                    std::fs::write(&path, &object.data)?;
                    println!("wrote {} bytes to {}", object.size, path.display());
                }
                None => {
                    let text = String::from_utf8_lossy(&object.data);
                    print!("{text}");
                }
            }
        }
        StorageCommands::List => {
            for object in storage.list() {
                println!("{}  {} bytes", object.key, object.size);
            }
        }
        StorageCommands::Delete { key } => {
            storage.delete(&key)?;
            println!("deleted {key}");
        }
    }

    Ok(())
}

fn cmd_db(data_dir: Option<PathBuf>, command: DbCommands) -> Result<()> {
    let config = load_config(data_dir)?;
    let mut db = LocalDatabase::open(config.database_path(), config.node_id)?;

    match command {
        DbCommands::Put {
            collection,
            key,
            value,
        } => {
            let record = db.put(&collection, &key, value.as_bytes())?;
            println!("stored {}/{} ({})", record.collection, record.key, record.id);
        }
        DbCommands::Get { collection, key } => {
            let record = db.get(&collection, &key)?;
            let value = record
                .value
                .map(|bytes| String::from_utf8_lossy(&bytes).to_string())
                .unwrap_or_default();
            println!("{value}");
        }
        DbCommands::List { collection } => {
            for record in db.list(&collection)? {
                println!("{}/{}", record.collection, record.key);
            }
        }
        DbCommands::Delete { collection, key } => {
            db.delete(&collection, &key)?;
            println!("deleted {collection}/{key}");
        }
    }

    Ok(())
}

fn cmd_sync(data_dir: Option<PathBuf>, command: SyncCommands) -> Result<()> {
    let config = load_config(data_dir)?;
    let mut sync = SyncEngine::open(config)?;

    match command {
        SyncCommands::Export { output } => {
            let since = chrono::DateTime::from_timestamp(0, 0).unwrap();
            let batch = sync.export_changes(since)?;
            sync.write_batch_file(&output, &batch)?;
            println!(
                "exported {} records to {}",
                batch.records.len(),
                output.display()
            );
        }
        SyncCommands::Import { input } => {
            let batch = SyncEngine::read_batch_file(&input)?;
            let report = sync.import_batch(batch)?;
            println!(
                "imported {} records (applied: {}, skipped: {})",
                report.pulled, report.applied, report.skipped
            );
        }
    }

    Ok(())
}
