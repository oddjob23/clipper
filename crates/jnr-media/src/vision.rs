use std::path::Path;

use anyhow::{Context, Result};
use jnr_types::PanKeyframe;
use serde::{Deserialize, Serialize};
use tracing::debug;

use crate::sidecar::FfmpegSidecar;

const VISION_W: u32 = 480;
const VISION_H: u32 = 270;
const VISION_FPS: f64 = 5.0;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CurtainCallAnalysis {
    pub is_curtain_call: bool,
    pub confidence: f64,
    pub channel_start_sec: Option<f64>,
}

/// Computer-vision heuristics over downscaled FFmpeg RGB24 frames for Jhin plays.
pub struct VisionAnalyzer;

impl VisionAnalyzer {
    /// Detects Jhin's Curtain Call (R) channel by checking the bottom-center HUD cast bar ROI
    /// (`x: 36%..64%`, `y: 72%..83%`) for sustained cyan/blue/violet horizontal runs
    /// (`H: 175..305 deg`, `S > 0.42`, `V > 0.50`) across >= 3 frames (>= 0.6s at 5fps)
    /// combined with darkened top-left / top-right corners (`y < 14%`, `x < 14% || x > 86%`).
    pub async fn detect_curtain_call(
        sidecar: &FfmpegSidecar,
        clip_path: &Path,
    ) -> Result<CurtainCallAnalysis> {
        let frames =
            decode_rgb24_frames(sidecar, clip_path, VISION_W, VISION_H, VISION_FPS, None).await?;
        if frames.is_empty() {
            return Ok(CurtainCallAnalysis {
                is_curtain_call: false,
                confidence: 0.0,
                channel_start_sec: None,
            });
        }

        let w = VISION_W as usize;
        let h = VISION_H as usize;
        let roi_x0 = (w * 30) / 100;
        let roi_x1 = (w * 70) / 100;
        let roi_y0 = (h * 60) / 100;
        let roi_y1 = (h * 84) / 100;

        let vig_y1 = (h * 14) / 100;
        let vig_x_left = (w * 14) / 100;
        let vig_x_right = (w * 86) / 100;

        let mut current_streak_start: Option<usize> = None;
        let mut current_streak_len: usize = 0;
        let mut best_streak_start: Option<usize> = None;
        let mut best_streak_len: usize = 0;
        let mut best_max_run: usize = 0;
        let mut best_corner_luma_sum: f64 = 0.0;

        for (frame_idx, frame) in frames.iter().enumerate() {
            // 1. Check horizontal cyan/blue/violet runs inside HUD cast-bar ROI.
            let mut frame_max_run = 0usize;
            for y in roi_y0..roi_y1 {
                let mut run = 0usize;
                for x in roi_x0..roi_x1 {
                    let off = (y * w + x) * 3;
                    let (hue, sat, val) = rgb_to_hsv(frame[off], frame[off + 1], frame[off + 2]);
                    if (148.0..=305.0).contains(&hue) && sat > 0.38 && val > 0.48 {
                        run += 1;
                        if run > frame_max_run {
                            frame_max_run = run;
                        }
                    } else {
                        run = 0;
                    }
                }
            }

            // 2. Check top-corner dark vignette luminance.
            let mut luma_sum = 0.0f64;
            let mut luma_count = 0usize;
            for y in 0..vig_y1 {
                for x in 0..vig_x_left {
                    let off = (y * w + x) * 3;
                    luma_sum += pixel_luma(frame[off], frame[off + 1], frame[off + 2]);
                    luma_count += 1;
                }
                for x in vig_x_right..w {
                    let off = (y * w + x) * 3;
                    luma_sum += pixel_luma(frame[off], frame[off + 1], frame[off + 2]);
                    luma_count += 1;
                }
            }
            let corner_luma = if luma_count > 0 {
                luma_sum / luma_count as f64
            } else {
                1.0
            };

            let frame_matches = frame_max_run >= 12 && corner_luma < 0.25;
            if frame_matches {
                if current_streak_start.is_none() {
                    current_streak_start = Some(frame_idx);
                    current_streak_len = 0;
                }
                current_streak_len += 1;
                if frame_max_run > best_max_run {
                    best_max_run = frame_max_run;
                }
                if current_streak_len > best_streak_len {
                    best_streak_len = current_streak_len;
                    best_streak_start = current_streak_start;
                }
                best_corner_luma_sum += corner_luma;
            } else {
                current_streak_start = None;
                current_streak_len = 0;
            }
        }

        let is_curtain_call = best_streak_len >= 3;
        let channel_start_sec = if is_curtain_call {
            best_streak_start.map(|idx| idx as f64 / VISION_FPS)
        } else {
            None
        };

        let confidence = if is_curtain_call {
            let dur_score = (best_streak_len as f64 / 6.0).clamp(0.0, 1.0);
            let bar_score = (best_max_run as f64 / 50.0).clamp(0.0, 1.0);
            let avg_luma = best_corner_luma_sum / (best_streak_len.max(1) as f64);
            let vignette_score = ((0.28 - avg_luma) / 0.25).clamp(0.0, 1.0);
            (0.45 * dur_score + 0.35 * bar_score + 0.20 * vignette_score).clamp(0.0, 1.0)
        } else {
            0.0
        };

        debug!(
            clip = %clip_path.display(),
            is_curtain_call,
            best_streak_len,
            best_max_run,
            confidence,
            ?channel_start_sec,
            "curtain call vision analysis complete"
        );

        Ok(CurtainCallAnalysis {
            is_curtain_call,
            confidence,
            channel_start_sec,
        })
    }

    /// Tracks Jhin's self-green or colorblind-gold HP bar centroid in `y: 10%..76%`,
    /// smooths with two-pass EMA (`alpha = 0.25`), clamps to `[0.25, 0.75]`,
    /// and emits 5 evenly spaced `PanKeyframe` points (defaulting to `0.5` if none found).
    pub async fn compute_jhin_pan_keyframes(
        sidecar: &FfmpegSidecar,
        clip_path: &Path,
    ) -> Result<Vec<PanKeyframe>> {
        let frames =
            decode_rgb24_frames(sidecar, clip_path, VISION_W, VISION_H, VISION_FPS, None).await?;
        let probed_dur = sidecar
            .probe_media(clip_path)
            .await
            .map(|m| m.duration_sec)
            .unwrap_or(0.0);

        let frame_dur = if frames.is_empty() {
            probed_dur
        } else {
            (frames.len() as f64 / VISION_FPS).max(probed_dur)
        };

        if frames.is_empty() {
            return Ok(constant_keyframes(frame_dur, 0.5));
        }

        let w = VISION_W as usize;
        let h = VISION_H as usize;
        let y0 = (h * 10) / 100;
        let y1 = (h * 76) / 100;
        const BIN_W: usize = 16;
        let num_bins = w.div_ceil(BIN_W);

        let mut raw_centroids: Vec<Option<f64>> = Vec::with_capacity(frames.len());
        let mut any_found = false;

        let peak_centroid = |counts: &[usize], x_sums: &[usize]| -> Option<f64> {
            let peak_bin = counts
                .iter()
                .enumerate()
                .max_by_key(|&(_, count)| count)
                .map(|(idx, _)| idx)
                .unwrap_or(0);
            let lo = peak_bin.saturating_sub(3);
            let hi = (peak_bin + 3).min(num_bins - 1);
            let mut cluster_count = 0usize;
            let mut cluster_x_sum = 0usize;
            for b in lo..=hi {
                cluster_count += counts[b];
                cluster_x_sum += x_sums[b];
            }
            if cluster_count >= 4 {
                Some((cluster_x_sum as f64) / (cluster_count as f64 * w as f64))
            } else {
                None
            }
        };

        for (frame_idx, frame) in frames.iter().enumerate() {
            let mut self_counts = vec![0usize; num_bins];
            let mut self_x_sums = vec![0usize; num_bins];
            let mut enemy_counts = vec![0usize; num_bins];
            let mut enemy_x_sums = vec![0usize; num_bins];

            for y in y0..y1 {
                for x in 0..w {
                    let off = (y * w + x) * 3;
                    let r = frame[off];
                    let g = frame[off + 1];
                    let b = frame[off + 2];

                    let is_self_green =
                        g > 180 && (g as f64) > (r as f64) * 1.4 && (g as f64) > (b as f64) * 1.4;
                    let is_gold_cb = r > 200 && g > 165 && b < 95;
                    let is_enemy_red = r > 175
                        && (r as f64) > (g as f64) * 1.8
                        && (r as f64) > (b as f64) * 1.8
                        && g < 95
                        && b < 95;

                    let bin = x / BIN_W;
                    if is_self_green || is_gold_cb {
                        self_counts[bin] += 1;
                        self_x_sums[bin] += x;
                    } else if is_enemy_red {
                        enemy_counts[bin] += 1;
                        enemy_x_sums[bin] += x;
                    }
                }
            }

            let self_cx = peak_centroid(&self_counts, &self_x_sums);
            let enemy_cx = peak_centroid(&enemy_counts, &enemy_x_sums);
            let target_cx = match (self_cx, enemy_cx) {
                (Some(s), Some(e)) => {
                    let time_from_end = (frame_dur - (frame_idx as f64 / VISION_FPS)).max(0.0);
                    let enemy_weight = if time_from_end <= 2.5 { 0.65 } else { 0.45 };
                    Some(s * (1.0 - enemy_weight) + e * enemy_weight)
                }
                (None, Some(e)) => Some(e),
                (Some(s), None) => Some(s),
                (None, None) => None,
            };

            if let Some(cx) = target_cx {
                any_found = true;
                raw_centroids.push(Some(cx));
            } else {
                raw_centroids.push(None);
            }
        }

        if !any_found {
            return Ok(constant_keyframes(frame_dur, 0.5));
        }

        // Fill missing frames with last known centroid (or first known if leading frames are empty).
        let first_known = raw_centroids.iter().flatten().copied().next().unwrap_or(0.5);
        let mut series = Vec::with_capacity(raw_centroids.len());
        let mut last = first_known;
        for c in raw_centroids {
            if let Some(val) = c {
                last = val;
            }
            series.push(last);
        }

        // Two-pass EMA (forward + backward) with alpha = 0.25.
        let alpha = 0.25_f64;
        let n = series.len();
        let mut fwd = vec![0.0_f64; n];
        fwd[0] = series[0];
        for i in 1..n {
            fwd[i] = alpha * series[i] + (1.0 - alpha) * fwd[i - 1];
        }
        let mut smoothed = vec![0.0_f64; n];
        smoothed[n - 1] = fwd[n - 1];
        for i in (0..n.saturating_sub(1)).rev() {
            smoothed[i] = alpha * fwd[i] + (1.0 - alpha) * smoothed[i + 1];
        }
        for v in &mut smoothed {
            *v = v.clamp(0.18, 0.82);
        }

        let total_dur = if frame_dur > 0.0 {
            frame_dur
        } else {
            (n as f64) / VISION_FPS
        };

        let mut keyframes = Vec::with_capacity(5);
        for i in 0..5 {
            let frac = (i as f64) / 4.0;
            let time_sec = (total_dur * frac * 1000.0).round() / 1000.0;
            let pos = frac * (n.saturating_sub(1) as f64);
            let idx0 = (pos.floor() as usize).min(n - 1);
            let idx1 = (idx0 + 1).min(n - 1);
            let t_lerp = pos - (idx0 as f64);
            let val = smoothed[idx0] * (1.0 - t_lerp) + smoothed[idx1] * t_lerp;
            keyframes.push(PanKeyframe {
                time_sec,
                center_x_norm: val.clamp(0.25, 0.75),
            });
        }

        debug!(
            clip = %clip_path.display(),
            ?keyframes,
            "computed Jhin pan keyframes"
        );
        Ok(keyframes)
    }
}

/// Pipes raw RGB24 frames from `ffmpeg` for a target resolution and frame rate.
pub(crate) async fn decode_rgb24_frames(
    sidecar: &FfmpegSidecar,
    clip_path: &Path,
    width: u32,
    height: u32,
    fps: f64,
    vf_prefix: Option<&str>,
) -> Result<Vec<Vec<u8>>> {
    let vf = match vf_prefix {
        Some(prefix) if !prefix.is_empty() => {
            format!("{prefix},scale={width}:{height},fps={fps}")
        }
        _ => format!("scale={width}:{height},fps={fps}"),
    };

    let clip_os = clip_path.as_os_str();
    let args = [
        std::ffi::OsStr::new("-v"),
        std::ffi::OsStr::new("error"),
        std::ffi::OsStr::new("-i"),
        clip_os,
        std::ffi::OsStr::new("-vf"),
        std::ffi::OsStr::new(&vf),
        std::ffi::OsStr::new("-f"),
        std::ffi::OsStr::new("rawvideo"),
        std::ffi::OsStr::new("-pix_fmt"),
        std::ffi::OsStr::new("rgb24"),
        std::ffi::OsStr::new("pipe:1"),
    ];

    let output = sidecar
        .run_ffmpeg(args)
        .await
        .with_context(|| format!("failed decoding rgb24 frames from {}", clip_path.display()))?;

    let frame_bytes = (width as usize) * (height as usize) * 3;
    if frame_bytes == 0 {
        return Ok(Vec::new());
    }

    Ok(output
        .stdout
        .chunks_exact(frame_bytes)
        .map(|chunk| chunk.to_vec())
        .collect())
}

fn constant_keyframes(duration_sec: f64, center_x_norm: f64) -> Vec<PanKeyframe> {
    let dur = duration_sec.max(0.0);
    (0..5)
        .map(|i| PanKeyframe {
            time_sec: ((dur * (i as f64) / 4.0) * 1000.0).round() / 1000.0,
            center_x_norm,
        })
        .collect()
}

fn pixel_luma(r: u8, g: u8, b: u8) -> f64 {
    (0.2126 * (r as f64) + 0.7152 * (g as f64) + 0.0722 * (b as f64)) / 255.0
}

fn rgb_to_hsv(r: u8, g: u8, b: u8) -> (f64, f64, f64) {
    let rf = r as f64 / 255.0;
    let gf = g as f64 / 255.0;
    let bf = b as f64 / 255.0;

    let max = rf.max(gf).max(bf);
    let min = rf.min(gf).min(bf);
    let delta = max - min;

    let val = max;
    let sat = if max > 0.0 { delta / max } else { 0.0 };
    let hue = if delta <= 1e-9 {
        0.0
    } else if (max - rf).abs() < 1e-9 {
        60.0 * (((gf - bf) / delta).rem_euclid(6.0))
    } else if (max - gf).abs() < 1e-9 {
        60.0 * ((bf - rf) / delta + 2.0)
    } else {
        60.0 * ((rf - gf) / delta + 4.0)
    };

    (hue, sat, val)
}
