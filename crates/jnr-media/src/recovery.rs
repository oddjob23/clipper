use std::ffi::OsString;
use std::path::{Path, PathBuf};

use anyhow::{Context, Result};
use jnr_types::PlayTag;
use serde::{Deserialize, Serialize};
use tracing::debug;

use crate::sidecar::{encoder_quality_args, FfmpegSidecar};
use crate::vision::{decode_rgb24_frames, VisionAnalyzer};

const CROP_PROBE_W: u32 = 270;
const CROP_PROBE_H: u32 = 480;
const CROP_PROBE_FPS: f64 = 2.0;

const CUT_PROBE_W: u32 = 160;
const CUT_PROBE_H: u32 = 160;
const CUT_PROBE_FPS: f64 = 15.0;
const MIN_SEGMENT_SEC: f64 = 2.2;

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecoveredSegment {
    pub raw_crop_path: PathBuf,
    pub proxy_16x9_path: PathBuf,
    pub duration_sec: f64,
    pub is_curtain_call: bool,
    pub tags: Vec<PlayTag>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecoveredBatch {
    pub source_path: PathBuf,
    pub crop_y: u32,
    pub crop_h: u32,
    pub segments: Vec<RecoveredSegment>,
}

/// Extracts sharp gameplay clips from existing 9:16 blurred-letterbox edited Shorts.
pub struct EditedShortExtractor;

impl EditedShortExtractor {
    /// Detects the sharp center gameplay band `(crop_y, crop_h)` in original pixel coordinates
    /// by measuring row-wise neighbor gradient energy across middle frames of a 270x480@2fps stream.
    /// Falls back to `(240, 1230)` (scaled to `orig_h` if != 1920) on uniform frames.
    pub async fn detect_sharp_crop_bounds(
        sidecar: &FfmpegSidecar,
        short_path: &Path,
    ) -> Result<(u32, u32)> {
        let info = sidecar.probe_media(short_path).await?;
        let orig_h = info.height.max(2);
        let fallback = fallback_crop_bounds(orig_h);

        let frames = decode_rgb24_frames(
            sidecar,
            short_path,
            CROP_PROBE_W,
            CROP_PROBE_H,
            CROP_PROBE_FPS,
            None,
        )
        .await?;

        if frames.is_empty() {
            return Ok(fallback);
        }

        // Sample middle frames to avoid fade-in / fade-out transitions at the ends.
        let sample_slice = if frames.len() >= 4 {
            let start = frames.len() / 4;
            let end = ((frames.len() * 3) / 4).max(start + 1);
            &frames[start..end]
        } else {
            &frames[..]
        };

        let w = CROP_PROBE_W as usize;
        let h = CROP_PROBE_H as usize;
        let mut row_energy = vec![0.0_f64; h];
        let cols_counted = (w.saturating_sub(2)).max(1) as f64;

        for frame in sample_slice {
            for y in 1..(h - 1) {
                let mut sum = 0.0_f64;
                for x in 1..(w - 1) {
                    let off = (y * w + x) * 3;
                    let off_r = (y * w + x + 1) * 3;
                    let off_d = ((y + 1) * w + x) * 3;

                    for c in 0..3 {
                        let cur = frame[off + c] as i32;
                        let right = frame[off_r + c] as i32;
                        let down = frame[off_d + c] as i32;
                        sum += ((right - cur).abs() + (down - cur).abs()) as f64;
                    }
                }
                row_energy[y] += sum / (cols_counted * 3.0);
            }
        }

        let n_samples = sample_slice.len().max(1) as f64;
        for e in &mut row_energy {
            *e /= n_samples;
        }

        // Estimate blurred letterbox baseline from extreme top/bottom edge rows.
        let mut border_samples = Vec::with_capacity(20);
        border_samples.extend_from_slice(&row_energy[2..12.min(h)]);
        border_samples.extend_from_slice(&row_energy[h.saturating_sub(12)..h.saturating_sub(2)]);
        let low_baseline = median_f64(&border_samples);

        // Smooth row energy with a 3-row box filter to ignore single-row codec ringing.
        let mut smooth_energy = vec![0.0_f64; h];
        for y in 1..(h - 1) {
            smooth_energy[y] = (row_energy[y - 1] + row_energy[y] + row_energy[y + 1]) / 3.0;
        }

        // Scan central 10%..90% (ignoring any top watermark badge in y < 10%).
        let scan_y0 = (h * 10) / 100;
        let scan_y1 = (h * 90) / 100;
        let mut central_vals = smooth_energy[scan_y0..scan_y1].to_vec();
        central_vals.sort_by(|a, b| a.total_cmp(b));
        if central_vals.is_empty() {
            return Ok(fallback);
        }
        let p95 = central_vals[(central_vals.len() * 95 / 100).min(central_vals.len() - 1)];

        if p95 <= low_baseline * 1.45 + 0.5 {
            return Ok(fallback);
        }

        let threshold = (low_baseline + 0.35 * (p95 - low_baseline)).max(low_baseline * 1.75 + 0.4);

        let top_idx = (scan_y0..scan_y1.saturating_sub(2))
            .find(|&y| smooth_energy[y] >= threshold && smooth_energy[y + 1] >= threshold);
        let bot_idx = ((scan_y0 + 2)..scan_y1)
            .rfind(|&y| smooth_energy[y] >= threshold && smooth_energy[y - 1] >= threshold);

        let (Some(y_top), Some(y_bot)) = (top_idx, bot_idx) else {
            return Ok(fallback);
        };
        if y_bot <= y_top + 10 {
            return Ok(fallback);
        }

        let scale_y = (orig_h as f64) / (CROP_PROBE_H as f64);
        let raw_y = ((y_top as f64) * scale_y).round() as u32;
        let raw_h = (((y_bot - y_top + 1) as f64) * scale_y).round() as u32;

        let crop_y = (raw_y & !1).min(orig_h.saturating_sub(2));
        let crop_h = (raw_h & !1).clamp(2, orig_h - crop_y);

        if crop_h < orig_h / 5 {
            return Ok(fallback);
        }

        debug!(
            source = %short_path.display(),
            crop_y,
            crop_h,
            low_baseline,
            p95,
            threshold,
            "detected sharp crop bounds"
        );
        Ok((crop_y, crop_h))
    }

    /// Detects hard-cut segment boundaries `(start_sec, end_sec)` inside the sharp cropped region
    /// by computing 15fps `160x160` RGB24 frame-to-frame L1 pixel diffs.
    pub async fn detect_hard_cut_segments(
        sidecar: &FfmpegSidecar,
        short_path: &Path,
        crop_y: u32,
        crop_h: u32,
    ) -> Result<Vec<(f64, f64)>> {
        let info = sidecar.probe_media(short_path).await?;
        let total_dur = info.duration_sec.max(0.1);

        let vf_prefix = format!("crop=iw:{crop_h}:0:{crop_y}");
        let frames = decode_rgb24_frames(
            sidecar,
            short_path,
            CUT_PROBE_W,
            CUT_PROBE_H,
            CUT_PROBE_FPS,
            Some(&vf_prefix),
        )
        .await?;

        if frames.len() < 2 || total_dur < MIN_SEGMENT_SEC {
            return Ok(vec![(0.0, total_dur)]);
        }

        let pixel_count = (CUT_PROBE_W * CUT_PROBE_H) as f64;
        let mut diffs = Vec::with_capacity(frames.len() - 1);
        for pair in frames.windows(2) {
            let a = &pair[0];
            let b = &pair[1];
            let mut l1_sum: u64 = 0;
            for (pa, pb) in a.iter().zip(b.iter()) {
                l1_sum += (*pa as i32 - *pb as i32).unsigned_abs() as u64;
            }
            diffs.push(l1_sum as f64 / pixel_count);
        }

        let mut cuts = Vec::new();
        let mut last_cut_t = 0.0_f64;

        for (i, &diff) in diffs.iter().enumerate() {
            let win_lo = i.saturating_sub(15);
            let win_hi = (i + 16).min(diffs.len());
            let rolling_median = median_f64(&diffs[win_lo..win_hi]);
            let cutoff = 32.0_f64.max(rolling_median * 3.5);

            if diff > cutoff {
                let cut_t = ((i + 1) as f64) / CUT_PROBE_FPS;
                if cut_t - last_cut_t >= MIN_SEGMENT_SEC
                    && total_dur - cut_t >= MIN_SEGMENT_SEC
                {
                    cuts.push(cut_t);
                    last_cut_t = cut_t;
                }
            }
        }

        let mut segments = Vec::with_capacity(cuts.len() + 1);
        let mut prev = 0.0;
        for c in cuts {
            segments.push((prev, c));
            prev = c;
        }
        segments.push((prev, total_dur));

        debug!(
            source = %short_path.display(),
            ?segments,
            "detected hard-cut recovery segments"
        );
        Ok(segments)
    }

    /// Recovers sharp gameplay segments from an existing 9:16 edited Short, stripping
    /// blurred top/bottom bands, writing `recovered_crop_{i}.mp4` + `1920x1080` proxy
    /// `recovered_16x9_{i}.mp4`, and running `VisionAnalyzer::detect_curtain_call` per segment.
    pub async fn recover_clips_from_edited_short(
        sidecar: &FfmpegSidecar,
        short_path: &Path,
        out_dir: &Path,
        split_cuts: bool,
    ) -> Result<RecoveredBatch> {
        tokio::fs::create_dir_all(out_dir).await?;
        let source_info = sidecar.probe_media(short_path).await?;
        let (crop_y, crop_h) = Self::detect_sharp_crop_bounds(sidecar, short_path).await?;

        let time_ranges = if split_cuts {
            Self::detect_hard_cut_segments(sidecar, short_path, crop_y, crop_h).await?
        } else {
            vec![(0.0, source_info.duration_sec.max(0.1))]
        };

        let encoder = sidecar.detect_best_h264_encoder().await;
        let mut segments = Vec::with_capacity(time_ranges.len());

        for (i, (start_sec, end_sec)) in time_ranges.into_iter().enumerate() {
            let seg_dur = (end_sec - start_sec).max(0.1);
            let raw_crop_path = out_dir.join(format!("recovered_crop_{i}.mp4"));
            let proxy_16x9_path = out_dir.join(format!("recovered_16x9_{i}.mp4"));

            // 1. Extract and strip blurred top/bottom letterbox bands.
            let crop_vf = format!("crop=iw:{crop_h}:0:{crop_y},setsar=1");
            let mut crop_args: Vec<OsString> = vec![
                "-y".into(),
                "-ss".into(),
                format!("{start_sec:.3}").into(),
                "-i".into(),
                short_path.as_os_str().to_os_string(),
                "-t".into(),
                format!("{seg_dur:.3}").into(),
                "-vf".into(),
                crop_vf.into(),
                "-c:v".into(),
                encoder.clone().into(),
            ];
            for q in encoder_quality_args(&encoder) {
                crop_args.push((*q).into());
            }
            crop_args.extend(["-pix_fmt".into(), "yuv420p".into()]);
            if source_info.has_audio {
                crop_args.extend([
                    "-c:a".into(),
                    "aac".into(),
                    "-b:a".into(),
                    "192k".into(),
                    "-ac".into(),
                    "2".into(),
                    "-ar".into(),
                    "48000".into(),
                ]);
            } else {
                crop_args.push("-an".into());
            }
            crop_args.extend(["-movflags".into(), "+faststart".into()]);
            crop_args.push(raw_crop_path.as_os_str().to_os_string());

            sidecar
                .run_ffmpeg(crop_args)
                .await
                .with_context(|| format!("failed writing recovered crop {}", raw_crop_path.display()))?;

            // 2. Write 1920x1080 padded proxy.
            let mut proxy_args: Vec<OsString> = vec![
                "-y".into(),
                "-i".into(),
                raw_crop_path.as_os_str().to_os_string(),
                "-vf".into(),
                "scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2:black,setsar=1"
                    .into(),
                "-c:v".into(),
                encoder.clone().into(),
            ];
            for q in encoder_quality_args(&encoder) {
                proxy_args.push((*q).into());
            }
            proxy_args.extend(["-pix_fmt".into(), "yuv420p".into()]);
            if source_info.has_audio {
                proxy_args.extend(["-c:a".into(), "copy".into()]);
            } else {
                proxy_args.push("-an".into());
            }
            proxy_args.extend(["-movflags".into(), "+faststart".into()]);
            proxy_args.push(proxy_16x9_path.as_os_str().to_os_string());

            sidecar
                .run_ffmpeg(proxy_args)
                .await
                .with_context(|| format!("failed writing 16:9 proxy {}", proxy_16x9_path.display()))?;

            // 3. Classify Curtain Call on the recovered gameplay segment.
            let cc = VisionAnalyzer::detect_curtain_call(sidecar, &raw_crop_path).await?;
            let mut tags = vec![PlayTag::Recovered];
            if cc.is_curtain_call {
                tags.push(PlayTag::CurtainCall);
            }

            let seg_info = sidecar.probe_media(&raw_crop_path).await?;
            segments.push(RecoveredSegment {
                raw_crop_path,
                proxy_16x9_path,
                duration_sec: seg_info.duration_sec,
                is_curtain_call: cc.is_curtain_call,
                tags,
            });
        }

        Ok(RecoveredBatch {
            source_path: short_path.to_path_buf(),
            crop_y,
            crop_h,
            segments,
        })
    }
}

fn fallback_crop_bounds(orig_h: u32) -> (u32, u32) {
    if orig_h == 1920 {
        (240, 1230)
    } else {
        let y = (((orig_h as f64) * 240.0 / 1920.0).round() as u32) & !1;
        let h = (((orig_h as f64) * 1230.0 / 1920.0).round() as u32) & !1;
        let clamped_y = y.min(orig_h.saturating_sub(2));
        let clamped_h = h.clamp(2, orig_h - clamped_y);
        (clamped_y, clamped_h)
    }
}

fn median_f64(vals: &[f64]) -> f64 {
    if vals.is_empty() {
        return 0.0;
    }
    let mut sorted = vals.to_vec();
    sorted.sort_by(|a, b| a.total_cmp(b));
    let mid = sorted.len() / 2;
    if sorted.len() % 2 == 1 {
        sorted[mid]
    } else {
        (sorted[mid - 1] + sorted[mid]) * 0.5
    }
}
