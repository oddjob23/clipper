pub mod db;
pub mod overlay_html;
pub mod overlay_server;

pub use db::{MatchRecord, StorageDb, StorageError};
pub use overlay_html::OVERLAY_HTML;
pub use overlay_server::{
    new_overlay_alert, OverlayServer, OverlayServerHandle, DEFAULT_OVERLAY_PORT,
};

pub fn crate_ready() -> &'static str {
    "jnr-storage"
}
