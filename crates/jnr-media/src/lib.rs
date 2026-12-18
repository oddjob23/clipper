pub mod editor;
pub mod recovery;
pub mod renderer;
pub mod sidecar;
pub mod test_gen;
pub mod vision;

pub use editor::StudioEditorEngine;
pub use recovery::{EditedShortExtractor, RecoveredBatch, RecoveredSegment};
pub use renderer::{MediaRenderer, RenderShortOptions};
pub use sidecar::{new_command, FfmpegSidecar, MediaInfo, SidecarError};
pub use test_gen::SyntheticFixtureGenerator;
pub use vision::{CurtainCallAnalysis, VisionAnalyzer};

pub fn crate_ready() -> &'static str {
    "jnr-media"
}
