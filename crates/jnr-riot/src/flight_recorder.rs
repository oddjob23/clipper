use std::fs::{self, File, OpenOptions};
use std::io::{BufRead, BufReader, BufWriter, Write};
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use serde_json::Value;

const DEFAULT_SNAPSHOT_INTERVAL: Duration = Duration::from_millis(500);

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct FlightFrame {
    pub recorded_at_ms: i64,
    pub game_time_sec: f64,
    pub payload: Value,
}

#[derive(Debug)]
pub struct FlightRecorder {
    path: PathBuf,
    writer: BufWriter<File>,
    last_write_at: Option<Instant>,
    snapshot_interval: Duration,
}

impl FlightRecorder {
    pub fn new(path: impl Into<PathBuf>) -> Result<Self> {
        let input_path = path.into();
        let resolved_path = if input_path.is_dir() {
            input_path.join("match_telemetry.jsonl")
        } else {
            input_path
        };

        if let Some(parent) = resolved_path.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).with_context(|| {
                    format!("failed to create flight recorder dir: {}", parent.display())
                })?;
            }
        }

        let file = OpenOptions::new()
            .create(true)
            .append(true)
            .open(&resolved_path)
            .with_context(|| {
                format!(
                    "failed to open flight recorder file: {}",
                    resolved_path.display()
                )
            })?;

        Ok(Self {
            path: resolved_path,
            writer: BufWriter::new(file),
            last_write_at: None,
            snapshot_interval: DEFAULT_SNAPSHOT_INTERVAL,
        })
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn record_if_needed(
        &mut self,
        game_time_sec: f64,
        has_new_events: bool,
        payload: &Value,
    ) -> Result<bool> {
        let interval_elapsed = self
            .last_write_at
            .map_or(true, |last| last.elapsed() >= self.snapshot_interval);

        if !has_new_events && !interval_elapsed {
            return Ok(false);
        }

        let frame = FlightFrame {
            recorded_at_ms: Utc::now().timestamp_millis(),
            game_time_sec,
            payload: payload.clone(),
        };
        self.append_frame(&frame)?;
        Ok(true)
    }

    pub fn append_frame(&mut self, frame: &FlightFrame) -> Result<()> {
        let line = serde_json::to_string(frame).context("failed to serialize flight frame")?;
        writeln!(self.writer, "{line}").context("failed to write flight frame")?;
        self.writer
            .flush()
            .context("failed to flush flight frame")?;
        self.last_write_at = Some(Instant::now());
        Ok(())
    }

    pub fn load_snapshots(path: &Path) -> Result<Vec<FlightFrame>> {
        let file = File::open(path)
            .with_context(|| format!("failed to open flight log: {}", path.display()))?;
        let reader = BufReader::new(file);
        let mut frames = Vec::new();

        for (idx, line) in reader.lines().enumerate() {
            let line = line.with_context(|| {
                format!(
                    "failed to read line {} from {}",
                    idx + 1,
                    path.display()
                )
            })?;
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let frame: FlightFrame = serde_json::from_str(trimmed).with_context(|| {
                format!(
                    "failed to parse flight frame at line {} in {}",
                    idx + 1,
                    path.display()
                )
            })?;
            frames.push(frame);
        }

        Ok(frames)
    }
}
