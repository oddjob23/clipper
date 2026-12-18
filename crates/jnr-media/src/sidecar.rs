use std::ffi::OsStr;
use std::path::{Path, PathBuf};
use std::process::Stdio;
use std::sync::{Arc, OnceLock};

use anyhow::{Context, Result};
use parking_lot::RwLock;
use serde::{Deserialize, Serialize};
use thiserror::Error;
use tracing::{debug, info, warn};

#[derive(Debug, Error)]
pub enum SidecarError {
    #[error("ffmpeg binary not found in override dir, app dir, homebrew, /usr/local/bin, or PATH")]
    FfmpegNotFound,
    #[error("ffprobe binary not found alongside ffmpeg or in standard search locations")]
    FfprobeNotFound,
    #[error("process `{program}` failed with status {code:?}: {stderr}")]
    ProcessFailed {
        program: String,
        code: Option<i32>,
        stderr: String,
    },
    #[error("no media streams found in `{0}`")]
    NoStreams(PathBuf),
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MediaInfo {
    pub width: u32,
    pub height: u32,
    pub fps: f64,
    pub duration_sec: f64,
    pub has_audio: bool,
    pub audio_stream_count: usize,
}

/// Discovers and wraps `ffmpeg` and `ffprobe` binaries with Windows-safe subprocess flags.
#[derive(Debug, Clone)]
pub struct FfmpegSidecar {
    ffmpeg_path: PathBuf,
    ffprobe_path: PathBuf,
    cached_encoder: Arc<OnceLock<String>>,
    encoder_probe_guard: Arc<RwLock<()>>,
}

/// Creates a `tokio::process::Command` that never flashes console windows on Windows.
pub fn new_command(program: &Path) -> tokio::process::Command {
    let mut cmd = tokio::process::Command::new(program);
    #[cfg(target_os = "windows")]
    {
        // CREATE_NO_WINDOW (0x08000000) keeps League fullscreen focus intact.
        cmd.creation_flags(0x08000000);
    }
    let _ = &mut cmd;
    cmd
}

fn bin_name(base: &str) -> String {
    #[cfg(target_os = "windows")]
    {
        format!("{base}.exe")
    }
    #[cfg(not(target_os = "windows"))]
    {
        base.to_string()
    }
}

fn candidate_dirs(override_dir: Option<&Path>) -> Vec<PathBuf> {
    let mut dirs = Vec::new();
    if let Some(dir) = override_dir {
        dirs.push(dir.to_path_buf());
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(exe_dir) = exe.parent() {
            dirs.push(exe_dir.join("bin"));
            dirs.push(exe_dir.join("resources").join("bin"));
            dirs.push(exe_dir.to_path_buf());
        }
    }
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.push(PathBuf::from("/usr/local/bin"));
    if let Some(path_env) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path_env));
    }
    dirs
}

fn find_binary_in_dirs(dirs: &[PathBuf], base_name: &str) -> Option<PathBuf> {
    let filename = bin_name(base_name);
    for dir in dirs {
        let candidate = dir.join(&filename);
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

impl FfmpegSidecar {
    /// Creates a `tokio::process::Command` with `CREATE_NO_WINDOW` on Windows.
    pub fn new_command(program: &Path) -> tokio::process::Command {
        new_command(program)
    }

    /// Discovers `ffmpeg` and `ffprobe` across:
    /// 1. `override_dir`
    /// 2. `<exe_dir>/bin`
    /// 3. `<exe_dir>`
    /// 4. `/opt/homebrew/bin`
    /// 5. `/usr/local/bin`
    /// 6. `PATH`
    pub fn discover(override_dir: Option<&Path>) -> Result<Self> {
        let dirs = candidate_dirs(override_dir);
        let ffmpeg_path = find_binary_in_dirs(&dirs, "ffmpeg").ok_or(SidecarError::FfmpegNotFound)?;

        // Prefer ffprobe sitting directly beside the discovered ffmpeg binary.
        let mut ffprobe_dirs = Vec::with_capacity(dirs.len() + 1);
        if let Some(parent) = ffmpeg_path.parent() {
            ffprobe_dirs.push(parent.to_path_buf());
        }
        ffprobe_dirs.extend(dirs);

        let ffprobe_path =
            find_binary_in_dirs(&ffprobe_dirs, "ffprobe").ok_or(SidecarError::FfprobeNotFound)?;

        info!(
            ffmpeg = %ffmpeg_path.display(),
            ffprobe = %ffprobe_path.display(),
            "discovered ffmpeg sidecar binaries"
        );

        Ok(Self {
            ffmpeg_path,
            ffprobe_path,
            cached_encoder: Arc::new(OnceLock::new()),
            encoder_probe_guard: Arc::new(RwLock::new(())),
        })
    }

    pub fn ffmpeg_path(&self) -> &Path {
        &self.ffmpeg_path
    }

    pub fn ffprobe_path(&self) -> &Path {
        &self.ffprobe_path
    }

    /// Runs `ffmpeg` with `-hide_banner -nostdin` prepended and asserts success.
    pub async fn run_ffmpeg<I, S>(&self, args: I) -> Result<std::process::Output>
    where
        I: IntoIterator<Item = S>,
        S: AsRef<OsStr>,
    {
        let mut cmd = Self::new_command(&self.ffmpeg_path);
        cmd.arg("-hide_banner")
            .arg("-nostdin")
            .args(args)
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let output = cmd
            .output()
            .await
            .with_context(|| format!("failed to spawn {}", self.ffmpeg_path.display()))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(SidecarError::ProcessFailed {
                program: self.ffmpeg_path.display().to_string(),
                code: output.status.code(),
                stderr,
            }
            .into());
        }
        Ok(output)
    }

    /// Probes resolution, frame rate, duration, and audio presence via `ffprobe`.
    pub async fn probe_media(&self, path: &Path) -> Result<MediaInfo> {
        let mut cmd = Self::new_command(&self.ffprobe_path);
        cmd.args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_format",
            "-show_streams",
        ])
        .arg(path)
        .stdin(Stdio::null())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped());

        let output = cmd
            .output()
            .await
            .with_context(|| format!("failed to spawn {}", self.ffprobe_path.display()))?;

        if !output.status.success() {
            let stderr = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(SidecarError::ProcessFailed {
                program: self.ffprobe_path.display().to_string(),
                code: output.status.code(),
                stderr,
            }
            .into());
        }

        let parsed: FfprobeOutput = serde_json::from_slice(&output.stdout)
            .with_context(|| format!("invalid ffprobe JSON for {}", path.display()))?;

        if parsed.streams.is_empty() {
            return Err(SidecarError::NoStreams(path.to_path_buf()).into());
        }

        let video_stream = parsed
            .streams
            .iter()
            .find(|s| s.codec_type.as_deref() == Some("video"));
        let audio_stream_count = parsed
            .streams
            .iter()
            .filter(|s| s.codec_type.as_deref() == Some("audio"))
            .count();
        let has_audio = audio_stream_count > 0;

        let (width, height, fps) = if let Some(vs) = video_stream {
            let w = vs.width.unwrap_or(0);
            let h = vs.height.unwrap_or(0);
            let avg_fps = vs.avg_frame_rate.as_deref().and_then(parse_rate);
            let r_fps = vs.r_frame_rate.as_deref().and_then(parse_rate);
            let fps = avg_fps
                .filter(|v| *v > 0.0)
                .or_else(|| r_fps.filter(|v| *v > 0.0))
                .unwrap_or(0.0);
            (w, h, fps)
        } else {
            (0, 0, 0.0)
        };

        let duration_sec = parsed
            .format
            .as_ref()
            .and_then(|f| f.duration.as_deref())
            .and_then(|d| d.parse::<f64>().ok())
            .filter(|d| d.is_finite() && *d >= 0.0)
            .or_else(|| {
                parsed
                    .streams
                    .iter()
                    .filter_map(|s| s.duration.as_deref()?.parse::<f64>().ok())
                    .find(|d| d.is_finite() && *d >= 0.0)
            })
            .unwrap_or(0.0);

        Ok(MediaInfo {
            width,
            height,
            fps,
            duration_sec,
            has_audio,
            audio_stream_count,
        })
    }

    /// Detects and caches the fastest working H.264 encoder in preference order:
    /// `h264_nvenc`, `h264_amf`, `h264_qsv`, `h264_videotoolbox`, falling back to `libx264`.
    pub async fn detect_best_h264_encoder(&self) -> String {
        if let Some(enc) = self.cached_encoder.get() {
            return enc.clone();
        }

        let listed = self.list_encoders().await.unwrap_or_default();
        let candidates = [
            "h264_nvenc",
            "h264_amf",
            "h264_qsv",
            "h264_videotoolbox",
        ];

        let mut selected = "libx264".to_string();
        for candidate in candidates {
            if !listed.contains(candidate) {
                continue;
            }
            if self.probe_encoder_nullsrc(candidate).await {
                selected = candidate.to_string();
                break;
            } else {
                warn!(encoder = candidate, "encoder listed by ffmpeg but nullsrc test failed");
            }
        }

        let _guard = self.encoder_probe_guard.write();
        let _ = self.cached_encoder.set(selected.clone());
        let cached = self
            .cached_encoder
            .get()
            .cloned()
            .unwrap_or(selected);
        debug!(encoder = %cached, "selected H.264 encoder");
        cached
    }

    async fn list_encoders(&self) -> Result<String> {
        let mut cmd = Self::new_command(&self.ffmpeg_path);
        cmd.args(["-hide_banner", "-encoders"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());
        let output = cmd.output().await?;
        Ok(String::from_utf8_lossy(&output.stdout).into_owned())
    }

    async fn probe_encoder_nullsrc(&self, encoder: &str) -> bool {
        let mut cmd = Self::new_command(&self.ffmpeg_path);
        cmd.args([
            "-hide_banner",
            "-nostdin",
            "-y",
            "-f",
            "lavfi",
            "-i",
            "nullsrc=s=256x256:d=0.1:r=20",
            "-frames:v",
            "2",
            "-pix_fmt",
            "yuv420p",
            "-c:v",
            encoder,
            "-f",
            "null",
            "-",
        ])
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());

        match cmd.status().await {
            Ok(status) => status.success(),
            Err(_) => false,
        }
    }
}

/// Returns appropriate quality/preset arguments for the selected H.264 encoder.
pub fn encoder_quality_args(encoder: &str) -> &'static [&'static str] {
    match encoder {
        "h264_nvenc" => &["-preset", "p4", "-cq", "20"],
        "h264_amf" => &["-quality", "balanced"],
        "h264_qsv" => &["-global_quality", "20"],
        "h264_videotoolbox" => &["-q:v", "65"],
        _ => &["-preset", "veryfast", "-crf", "19"],
    }
}

fn parse_rate(rate: &str) -> Option<f64> {
    if let Some((num, den)) = rate.split_once('/') {
        let n = num.trim().parse::<f64>().ok()?;
        let d = den.trim().parse::<f64>().ok()?;
        if d > 0.0 && n.is_finite() && d.is_finite() {
            Some(n / d)
        } else {
            None
        }
    } else {
        rate.trim().parse::<f64>().ok().filter(|v| v.is_finite())
    }
}

#[derive(Deserialize)]
struct FfprobeOutput {
    #[serde(default)]
    streams: Vec<FfprobeStream>,
    format: Option<FfprobeFormat>,
}

#[derive(Deserialize)]
struct FfprobeStream {
    codec_type: Option<String>,
    width: Option<u32>,
    height: Option<u32>,
    avg_frame_rate: Option<String>,
    r_frame_rate: Option<String>,
    duration: Option<String>,
}

#[derive(Deserialize)]
struct FfprobeFormat {
    duration: Option<String>,
}
