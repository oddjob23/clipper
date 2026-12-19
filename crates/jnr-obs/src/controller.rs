use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::Duration;

use anyhow::{Context, Result};
use jnr_types::ObsStatus;
use obws::requests::general::CallVendorRequest;
use obws::requests::inputs::{Create, InputId, SetSettings};
use obws::requests::scene_items::{Id as SceneItemIdReq, SetEnabled};
use obws::requests::scenes::SceneId;
use obws::responses::StatusCode;
use obws::responses::general::VendorResponse;
use serde::Serialize;
use tracing::{debug, info, warn};

/// Default OBS input name used for the Jhin Clipper browser source overlay.
pub const JIN_OVERLAY_INPUT_NAME: &str = "Jhin Clipper Overlay";

/// Result of attempting to start or adopt an active OBS match recording.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct RecordingStartOutcome {
    pub adopted_existing: bool,
    pub initial_offset_sec: f64,
}

/// Default timeout to wait for OBS to flush and release a newly stopped recording file.
const DEFAULT_RECORDING_READY_TIMEOUT: Duration = Duration::from_secs(10);

/// Interval between file readiness polls in [`wait_for_recording_ready`].
const RECORDING_POLL_INTERVAL: Duration = Duration::from_millis(100);

/// Domain-specific errors produced by [`ObsController`] and recording readiness checks.
#[derive(Debug, thiserror::Error)]
pub enum ObsError {
    #[error("timed out waiting for recording file '{path}' after {timeout_ms}ms")]
    RecordingReadyTimeout { path: PathBuf, timeout_ms: u64 },
}

#[derive(Debug, Serialize)]
struct BrowserSourceSettings<'a> {
    url: &'a str,
    width: u32,
    height: u32,
    fps: u32,
    reroute_audio: bool,
}

/// Async controller wrapping an `obs-websocket` v5 client (`obws`).
#[derive(Clone)]
pub struct ObsController {
    client: Arc<obws::Client>,
}

impl ObsController {
    /// Connects to an `obs-websocket` v5 server at `host:port` with an optional password.
    pub async fn connect(host: &str, port: u16, password: Option<&str>) -> Result<Self> {
        let client = obws::Client::connect(host, port, password)
            .await
            .with_context(|| format!("failed to connect to OBS WebSocket at {host}:{port}"))?;
        info!(%host, port, "connected to OBS WebSocket v5");
        Ok(Self {
            client: Arc::new(client),
        })
    }

    /// Queries OBS Studio version, recording status, and current program scene.
    pub async fn status(&self) -> Result<ObsStatus> {
        let version = self
            .client
            .general()
            .version()
            .await
            .context("failed to query OBS version")?;
        let rec_status = self
            .client
            .recording()
            .status()
            .await
            .context("failed to query OBS recording status")?;

        let current_scene = match self.client.scenes().current_program_scene().await {
            Ok(scene) => Some(scene.id.name),
            Err(obws::error::Error::Api { .. }) => None,
            Err(err) => {
                return Err(err).context("failed to query OBS current program scene");
            }
        };

        let obs_version = version.obs_studio_version.to_string();
        let websocket_version = version.obs_web_socket_version.to_string();

        Ok(ObsStatus {
            connected: true,
            obs_version: Some(obs_version.clone()),
            websocket_version: Some(websocket_version.clone()),
            recording: rec_status.active,
            current_scene,
            message: format!("Connected to OBS {obs_version} (ws {websocket_version})"),
        })
    }

    /// Lists all scene names configured in OBS Studio.
    pub async fn list_scenes(&self) -> Result<Vec<String>> {
        let response = self
            .client
            .scenes()
            .list()
            .await
            .context("failed to list OBS scenes")?;
        Ok(response.scenes.into_iter().map(|s| s.id.name).collect())
    }

    /// Switches the active OBS program scene to `scene_name`.
    pub async fn set_program_scene(&self, scene_name: &str) -> Result<()> {
        self.client
            .scenes()
            .set_current_program_scene(SceneId::Name(scene_name))
            .await
            .with_context(|| format!("failed to switch OBS program scene to '{scene_name}'"))?;
        debug!(%scene_name, "switched OBS program scene");
        Ok(())
    }

    /// Lists all scene transition names configured in OBS Studio.
    pub async fn list_transitions(&self) -> Result<Vec<String>> {
        let response = self
            .client
            .transitions()
            .list()
            .await
            .context("failed to list OBS scene transitions")?;
        Ok(response
            .transitions
            .into_iter()
            .map(|t| t.id.name)
            .collect())
    }

    /// Sets the active OBS scene transition to `transition_name`.
    pub async fn set_current_transition(&self, transition_name: &str) -> Result<()> {
        self.client
            .transitions()
            .set_current(transition_name)
            .await
            .with_context(|| format!("failed to set OBS scene transition to '{transition_name}'"))?;
        debug!(%transition_name, "updated OBS current scene transition");
        Ok(())
    }

    /// Starts recording a match, adopting an already-active manual recording when standard
    /// recording is enabled, and retrying briefly if OBS is still finalizing a prior recording.
    pub async fn start_or_adopt_match_recording(
        &self,
        use_source_record: bool,
        filter_name: Option<&str>,
    ) -> Result<RecordingStartOutcome> {
        if !use_source_record {
            let status = self
                .client
                .recording()
                .status()
                .await
                .context("failed to query OBS recording status before match start")?;
            if status.active {
                let offset = status.duration.as_seconds_f64().max(0.0);
                info!(initial_offset_sec = offset, "adopting pre-existing manual OBS recording");
                return Ok(RecordingStartOutcome {
                    adopted_existing: true,
                    initial_offset_sec: offset,
                });
            }
        }

        let delays_ms = [500_u64, 1000_u64];
        let mut last_err = None;
        for attempt in 0..=delays_ms.len() {
            match self.start_match_recording(use_source_record, filter_name).await {
                Ok(()) => {
                    return Ok(RecordingStartOutcome {
                        adopted_existing: false,
                        initial_offset_sec: 0.0,
                    });
                }
                Err(err) => {
                    let msg = format!("{err:#}").to_ascii_lowercase();
                    let retryable = msg.contains("outputrunning")
                        || msg.contains("outputactive")
                        || msg.contains("already active")
                        || msg.contains("already running")
                        || msg.contains("busy");
                    last_err = Some(err);
                    if !retryable || attempt >= delays_ms.len() {
                        break;
                    }
                    let delay = delays_ms[attempt];
                    warn!(attempt = attempt + 1, delay_ms = delay, "OBS recording busy/finalizing; retrying StartRecord");
                    tokio::time::sleep(Duration::from_millis(delay)).await;
                }
            }
        }

        Err(last_err.unwrap_or_else(|| anyhow::anyhow!("failed to start OBS recording")))
    }

    /// Starts recording a match, either via standard `StartRecord` or the `source-record` plugin.
    pub async fn start_match_recording(
        &self,
        use_source_record: bool,
        filter_name: Option<&str>,
    ) -> Result<()> {
        if use_source_record {
            self.call_source_record("record_start", filter_name).await?;
            debug!(?filter_name, "started source-record match recording");
        } else {
            self.client
                .recording()
                .start()
                .await
                .context("failed to start OBS recording")?;
            debug!("started standard OBS match recording");
        }
        Ok(())
    }

    /// Inserts a chapter marker into the active recording.
    ///
    /// OBS only supports chapter markers for Hybrid MP4 recordings; unsupported container errors
    /// are logged as warnings and ignored gracefully.
    pub async fn add_highlight_chapter(&self, label: &str) -> Result<()> {
        match self.client.recording().create_chapter(Some(label)).await {
            Ok(()) => {
                debug!(%label, "added OBS highlight chapter");
                Ok(())
            }
            Err(obws::error::Error::Api { code, message })
                if is_unsupported_chapter_error(code, message.as_deref()) =>
            {
                warn!(
                    ?code,
                    ?message,
                    %label,
                    "ignoring unsupported OBS chapter marker error"
                );
                Ok(())
            }
            Err(err) => Err(err).with_context(|| format!("failed to add OBS chapter '{label}'")),
        }
    }

    /// Stops recording a match and waits for any returned recording file to finish flushing to disk.
    pub async fn stop_match_recording(
        &self,
        use_source_record: bool,
        filter_name: Option<&str>,
    ) -> Result<Option<PathBuf>> {
        let maybe_path = if use_source_record {
            let resp = self.call_source_record("record_stop", filter_name).await?;
            extract_output_path(&resp.response_data)
        } else {
            let output_path = self
                .client
                .recording()
                .stop()
                .await
                .context("failed to stop OBS recording")?;
            if output_path.trim().is_empty() {
                None
            } else {
                Some(PathBuf::from(output_path))
            }
        };

        if let Some(ref path) = maybe_path {
            wait_for_recording_ready(path, DEFAULT_RECORDING_READY_TIMEOUT).await?;
            debug!(path = %path.display(), "OBS recording stopped and ready");
        } else {
            debug!(use_source_record, "OBS recording stopped with no output path");
        }

        Ok(maybe_path)
    }

    /// Injects or updates the `"Jhin Clipper Overlay"` browser source in the target or active scene.
    pub async fn inject_jhin_overlay(
        &self,
        scene_name: Option<&str>,
        overlay_url: &str,
    ) -> Result<String> {
        let target_scene = match scene_name {
            Some(name) if !name.trim().is_empty() => name.trim().to_string(),
            _ => self
                .client
                .scenes()
                .current_program_scene()
                .await
                .context("failed to resolve current OBS program scene")?
                .id
                .name,
        };

        let settings = BrowserSourceSettings {
            url: overlay_url,
            width: 1920,
            height: 1080,
            fps: 60,
            reroute_audio: false,
        };

        let existing_inputs = self
            .client
            .inputs()
            .list(None)
            .await
            .context("failed to list OBS inputs")?;

        if existing_inputs
            .iter()
            .any(|input| input.id.name == JIN_OVERLAY_INPUT_NAME)
        {
            self.client
                .inputs()
                .set_settings(SetSettings {
                    input: InputId::Name(JIN_OVERLAY_INPUT_NAME),
                    settings: &settings,
                    overlay: Some(true),
                })
                .await
                .context("failed to update Jhin Clipper Overlay browser source settings")?;
            info!(
                scene = %target_scene,
                %overlay_url,
                "updated existing Jhin Clipper Overlay browser source"
            );
        } else {
            self.client
                .inputs()
                .create(Create {
                    scene: SceneId::Name(&target_scene),
                    input: JIN_OVERLAY_INPUT_NAME,
                    kind: "browser_source",
                    settings: Some(settings),
                    enabled: Some(true),
                })
                .await
                .context("failed to create Jhin Clipper Overlay browser source")?;
            info!(
                scene = %target_scene,
                %overlay_url,
                "created Jhin Clipper Overlay browser source"
            );
        }

        Ok(target_scene)
    }

    /// Shows or hides `"Jhin Clipper Overlay"` inside the current or specified OBS scene.
    pub async fn set_jhin_overlay_enabled(
        &self,
        scene_name: Option<&str>,
        enabled: bool,
    ) -> Result<bool> {
        let target_scene = match scene_name {
            Some(name) if !name.trim().is_empty() => name.trim().to_string(),
            _ => self
                .client
                .scenes()
                .current_program_scene()
                .await
                .context("failed to resolve current OBS program scene")?
                .id
                .name,
        };

        let item_id = self
            .client
            .scene_items()
            .id(SceneItemIdReq {
                scene: SceneId::Name(&target_scene),
                source: JIN_OVERLAY_INPUT_NAME,
                search_offset: None,
            })
            .await
            .context(
                "Jhin Clipper Overlay is not in the active OBS scene yet (click Inject Overlay first)",
            )?;

        self.client
            .scene_items()
            .set_enabled(SetEnabled {
                scene: SceneId::Name(&target_scene),
                item_id,
                enabled,
            })
            .await
            .context("failed to update Jhin Clipper Overlay visibility in OBS")?;

        Ok(enabled)
    }

    /// Polls `path` until the recording file exists, has a stable non-zero size, and opens cleanly.
    pub async fn wait_for_recording_ready(path: &Path, timeout: Duration) -> Result<()> {
        wait_for_recording_ready(path, timeout).await
    }

    async fn call_source_record(
        &self,
        request_type: &str,
        filter_name: Option<&str>,
    ) -> Result<VendorResponse<serde_json::Value>> {
        let request_data = match filter_name {
            Some(filter) if !filter.trim().is_empty() => {
                serde_json::json!({ "filter": filter.trim() })
            }
            _ => serde_json::json!({}),
        };

        let response: VendorResponse<serde_json::Value> = self
            .client
            .general()
            .call_vendor_request(CallVendorRequest {
                vendor_name: "source-record",
                request_type,
                request_data: &request_data,
            })
            .await
            .with_context(|| {
                format!("failed to call source-record vendor request '{request_type}'")
            })?;

        Ok(response)
    }
}

/// Polls every 100ms until `path` exists, has a non-zero byte size stable across two consecutive
/// polls, and opens cleanly for reading (avoiding Windows NTFS locks immediately after `StopRecord`).
pub async fn wait_for_recording_ready(path: &Path, timeout: Duration) -> Result<()> {
    let deadline = tokio::time::Instant::now() + timeout;
    let mut previous_size: Option<u64> = None;

    loop {
        if let Ok(meta) = tokio::fs::metadata(path).await {
            if meta.is_file() {
                let len = meta.len();
                if len > 0 {
                    if previous_size == Some(len) {
                        if tokio::fs::File::open(path).await.is_ok() {
                            return Ok(());
                        }
                    } else {
                        previous_size = Some(len);
                    }
                } else {
                    previous_size = None;
                }
            } else {
                previous_size = None;
            }
        } else {
            previous_size = None;
        }

        let now = tokio::time::Instant::now();
        if now >= deadline {
            return Err(ObsError::RecordingReadyTimeout {
                path: path.to_path_buf(),
                timeout_ms: timeout.as_millis() as u64,
            }
            .into());
        }

        let sleep_for = (deadline - now).min(RECORDING_POLL_INTERVAL);
        tokio::time::sleep(sleep_for).await;
    }
}

fn is_unsupported_chapter_error(code: StatusCode, message: Option<&str>) -> bool {
    if matches!(
        code,
        StatusCode::ResourceActionFailed
            | StatusCode::RequestProcessingFailed
            | StatusCode::CannotAct
            | StatusCode::GenericError
            | StatusCode::UnknownRequestType
    ) {
        return true;
    }

    if let Some(msg) = message {
        let lower = msg.to_ascii_lowercase();
        return lower.contains("hybrid")
            || lower.contains("chapter")
            || lower.contains("container")
            || lower.contains("format")
            || lower.contains("unsupported");
    }

    false
}

fn extract_output_path(value: &serde_json::Value) -> Option<PathBuf> {
    let obj = value.as_object()?;
    for key in ["outputPath", "output_path", "path"] {
        if let Some(raw) = obj.get(key).and_then(|v| v.as_str()) {
            let trimmed = raw.trim();
            if !trimmed.is_empty() {
                return Some(PathBuf::from(trimmed));
            }
        }
    }
    None
}
