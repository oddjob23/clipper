use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use anyhow::{bail, Context, Result};
use image::{Rgba, RgbaImage};
use jnr_types::{
    AudioWaveformPeaks, EditorAspectMode, EditorCaptionPosition, EditorProject, EditorSegmentFx,
};
use tracing::debug;

use crate::sidecar::{encoder_quality_args, FfmpegSidecar, MediaInfo};

/// Native GPU/CPU hybrid Shorts Editor engine optimized for modest hardware:
/// lightweight 360p scrubbing proxies, 4kHz PCM waveform peaks, pure-Rust PNG caption overlays,
/// and single-pass FFmpeg EDL export.
pub struct StudioEditorEngine;

impl StudioEditorEngine {
    /// Generates (or reuses cached) a fast low-CPU 360p@30fps silent edit proxy MP4 for responsive timeline scrubbing.
    pub async fn generate_edit_proxy(
        sidecar: &FfmpegSidecar,
        source_video: &Path,
        out_proxy: &Path,
    ) -> Result<MediaInfo> {
        if !source_video.is_file() {
            bail!("source video not found for proxy: {}", source_video.display());
        }
        if let Some(parent) = out_proxy.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }

        if let Ok(meta) = std::fs::metadata(out_proxy) {
            if meta.is_file() && meta.len() > 2048 {
                if let Ok(info) = sidecar.probe_media(out_proxy).await {
                    if info.duration_sec > 0.1 {
                        return Ok(info);
                    }
                }
            }
        }

        let probe = sidecar.probe_media(source_video).await?;
        let mut args: Vec<OsString> = vec![
            "-y".into(),
            "-i".into(),
            source_video.as_os_str().to_os_string(),
            "-vf".into(),
            "scale=360:-2:flags=fast_bilinear,fps=30".into(),
            "-c:v".into(),
            "libx264".into(),
            "-preset".into(),
            "ultrafast".into(),
            "-crf".into(),
            "28".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
        ];
        if probe.has_audio {
            args.extend([
                "-map".into(),
                "0:v:0".into(),
                "-map".into(),
                "0:a:0".into(),
                "-c:a".into(),
                "aac".into(),
                "-b:a".into(),
                "96k".into(),
                "-ac".into(),
                "2".into(),
                "-ar".into(),
                "44100".into(),
            ]);
        } else {
            args.push("-an".into());
        }
        args.extend([
            "-movflags".into(),
            "+faststart".into(),
            out_proxy.as_os_str().to_os_string(),
        ]);

        sidecar
            .run_ffmpeg(args)
            .await
            .with_context(|| format!("failed generating 360p edit proxy {}", out_proxy.display()))?;
        sidecar.probe_media(out_proxy).await
    }

    /// Computes normalized waveform amplitude bars (`0.0..=1.0`) via a fast 4kHz mono PCM pipe.
    pub async fn extract_audio_peaks(
        sidecar: &FfmpegSidecar,
        track_id: &str,
        audio_path: &Path,
        num_bars: usize,
    ) -> Result<AudioWaveformPeaks> {
        if !audio_path.is_file() {
            bail!("audio file not found: {}", audio_path.display());
        }
        let info = sidecar.probe_media(audio_path).await?;
        let bars = num_bars.clamp(16, 400);

        let mut cmd = FfmpegSidecar::new_command(sidecar.ffmpeg_path());
        cmd.args(["-hide_banner", "-nostdin", "-v", "error", "-i"])
            .arg(audio_path)
            .args(["-vn", "-ac", "1", "-ar", "4000", "-f", "s16le", "pipe:1"])
            .stdin(Stdio::null())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        let out = cmd
            .output()
            .await
            .with_context(|| format!("failed reading audio waveform for {}", audio_path.display()))?;
        if !out.status.success() {
            let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
            bail!("ffmpeg waveform pipe failed: {err}");
        }

        let samples: Vec<f32> = out
            .stdout
            .chunks_exact(2)
            .map(|b| (i16::from_le_bytes([b[0], b[1]]) as f32 / 32768.0).abs())
            .collect();

        let peaks = if samples.is_empty() {
            vec![0.08; bars]
        } else {
            let bucket_len = (samples.len() / bars).max(1);
            let mut raw_bars = Vec::with_capacity(bars);
            for i in 0..bars {
                let start = (i * samples.len()) / bars;
                let end = (((i + 1) * samples.len()) / bars).max(start + 1).min(samples.len());
                let chunk = &samples[start..end];
                let peak = chunk.iter().copied().fold(0.0_f32, f32::max);
                let mean = chunk.iter().sum::<f32>() / (chunk.len().max(1) as f32);
                let _ = bucket_len;
                raw_bars.push(0.65 * peak + 0.35 * mean);
            }
            let max_peak = raw_bars.iter().copied().fold(0.001_f32, f32::max);
            raw_bars
                .into_iter()
                .map(|p| (p / max_peak).clamp(0.05, 1.0))
                .collect()
        };

        Ok(AudioWaveformPeaks {
            track_id: track_id.to_string(),
            duration_sec: info.duration_sec,
            peaks,
        })
    }

    /// Renders a crisp pure-Rust RGBA caption banner PNG without relying on FFmpeg `drawtext`/`libfreetype`.
    pub fn render_caption_png(text: &str, out_png: &Path) -> Result<()> {
        if let Some(parent) = out_png.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let cleaned = text.trim().to_ascii_uppercase();
        let display: String = cleaned.chars().take(36).collect();
        let chars: Vec<char> = if display.is_empty() {
            " ".chars().collect()
        } else {
            display.chars().collect()
        };

        let scale = 4u32;
        let glyph_w = 5u32 * scale;
        let glyph_h = 7u32 * scale;
        let spacing = 2u32 * scale;
        let pad_x = 28u32;
        let pad_y = 18u32;

        let text_w =
            (chars.len() as u32) * glyph_w + (chars.len().saturating_sub(1) as u32) * spacing;
        let width = (text_w + pad_x * 2).min(1020);
        let height = glyph_h + pad_y * 2;
        let radius = (height as f32) * 0.34;

        let mut img = RgbaImage::from_pixel(width, height, Rgba([0, 0, 0, 0]));

        // Rounded obsidian pill with crisp Linear-inspired hairline border.
        for y in 0..height {
            for x in 0..width {
                let d = rounded_rect_sdf(
                    x as f32 + 0.5,
                    y as f32 + 0.5,
                    width as f32,
                    height as f32,
                    radius,
                );
                if d <= 0.0 {
                    if d >= -2.0 {
                        img.put_pixel(x, y, Rgba([94, 106, 210, 235]));
                    } else {
                        img.put_pixel(x, y, Rgba([8, 10, 18, 215]));
                    }
                }
            }
        }

        // Draw drop shadow + bright foreground glyphs.
        for (idx, ch) in chars.iter().enumerate() {
            let ox = pad_x + (idx as u32) * (glyph_w + spacing);
            if ox + glyph_w + pad_x > width {
                break;
            }
            let bits = glyph_5x7_full(*ch);
            for (row_i, row_bits) in bits.iter().enumerate() {
                for col_i in 0..5u32 {
                    if (row_bits >> (4 - col_i)) & 1 == 1 {
                        for sy in 0..scale {
                            for sx in 0..scale {
                                let px = ox + col_i * scale + sx;
                                let py = pad_y + (row_i as u32) * scale + sy;
                                if px + 2 < width && py + 2 < height {
                                    img.put_pixel(px + 2, py + 2, Rgba([0, 0, 0, 180]));
                                }
                                if px < width && py < height {
                                    img.put_pixel(px, py, Rgba([248, 250, 252, 255]));
                                }
                            }
                        }
                    }
                }
            }
        }

        img.save_with_format(out_png, image::ImageFormat::Png)
            .with_context(|| format!("failed saving caption PNG to {}", out_png.display()))?;
        Ok(())
    }

    /// Exports a multi-segment `EditorProject` EDL to a `1080x1920@60fps` MP4 in a single FFmpeg pass.
    pub async fn render_editor_project(
        sidecar: &FfmpegSidecar,
        project: &EditorProject,
        music_path: Option<&Path>,
        out_path: &Path,
        temp_dir: &Path,
    ) -> Result<f64> {
        if project.segments.is_empty() {
            bail!("editor timeline requires at least one video segment");
        }
        if let Some(parent) = out_path.parent() {
            tokio::fs::create_dir_all(parent).await?;
        }
        tokio::fs::create_dir_all(temp_dir).await?;

        let mut args: Vec<OsString> = vec!["-y".into()];
        let mut infos: Vec<(MediaInfo, f64, f64, f64)> = Vec::with_capacity(project.segments.len());
        let mut total_timeline_dur = 0.0_f64;

        // 1. Add each trimmed segment as an independent fast-seek input.
        for seg in &project.segments {
            let src = PathBuf::from(&seg.source_path);
            if !src.is_file() {
                bail!("segment source not found: {}", src.display());
            }
            let info = sidecar.probe_media(&src).await?;
            if info.width == 0 || info.height == 0 || info.duration_sec <= 0.1 {
                bail!("invalid segment media: {}", src.display());
            }
            let max_in = (info.duration_sec - 0.3).max(0.0);
            let safe_in = seg.in_sec.max(0.0).min(max_in);
            let safe_out = seg
                .out_sec
                .max(safe_in + 0.3)
                .min(info.duration_sec.max(safe_in + 0.3));
            let slice_dur = (safe_out - safe_in).max(0.25);
            let speed = if seg.speed.is_finite() {
                seg.speed.clamp(0.5, 2.0)
            } else {
                1.0
            };
            total_timeline_dur += slice_dur / speed;

            args.extend([
                "-ss".into(),
                format!("{safe_in:.3}").into(),
                "-t".into(),
                format!("{slice_dur:.3}").into(),
                "-i".into(),
                src.as_os_str().to_os_string(),
            ]);
            infos.push((info, slice_dur, speed, seg.pan_x_norm.clamp(0.15, 0.85)));
        }

        // 2. Add caption PNG inputs.
        let mut next_idx = project.segments.len();
        let mut caption_inputs: Vec<(usize, f64, f64, u32)> = Vec::new();
        for (i, cap) in project.captions.iter().enumerate() {
            if cap.text.trim().is_empty() {
                continue;
            }
            let cap_png = temp_dir.join(format!("cap_{i}.png"));
            Self::render_caption_png(&cap.text, &cap_png)?;
            args.extend(["-i".into(), cap_png.into_os_string()]);
            let y_px = match cap.position {
                EditorCaptionPosition::Top => 230,
                EditorCaptionPosition::Center => 890,
                EditorCaptionPosition::Bottom => 1430,
            };
            let s = cap.start_sec.max(0.0);
            let e = cap.end_sec.max(s + 0.25);
            caption_inputs.push((next_idx, s, e, y_px));
            next_idx += 1;
        }

        // 3. Optional watermark pill badge.
        let watermark_idx = if project.watermark_enabled {
            let wm_png = temp_dir.join("editor_watermark.png");
            Self::render_caption_png("@JNRGAMES1", &wm_png)?;
            args.extend(["-i".into(), wm_png.into_os_string()]);
            let idx = next_idx;
            next_idx += 1;
            Some(idx)
        } else {
            None
        };

        // 4. Optional music track input with beat offset.
        let music_idx = if let Some(m_path) = music_path.filter(|p| p.is_file()) {
            let m_off = project.music_offset_sec.max(0.0);
            if m_off > 0.0 {
                args.extend(["-ss".into(), format!("{m_off:.3}").into()]);
            }
            args.extend([
                "-stream_loop".into(),
                "-1".into(),
                "-i".into(),
                m_path.as_os_str().to_os_string(),
            ]);
            Some(next_idx)
        } else {
            None
        };

        // 5. Build single-pass filter_complex graph.
        let mut filter_parts = Vec::new();
        let mut concat_inputs = String::new();

        for (i, ((info, slice_dur, speed, pan_x_norm), seg)) in
            infos.iter().zip(project.segments.iter()).enumerate()
        {
            let iw = info.width;
            let ih_even = (info.height & !1).max(2);
            let raw_crop_w = match (project.aspect_mode, seg.fx) {
                (EditorAspectMode::FullBleed, EditorSegmentFx::ZoomPunch) => {
                    ((info.height as f64) * (9.0 / 16.0) * 0.84).round() as u32
                }
                (EditorAspectMode::FullBleed, _) => {
                    ((info.height as f64) * (9.0 / 16.0)).round() as u32
                }
                (EditorAspectMode::BlurBackdrop, EditorSegmentFx::ZoomPunch) => {
                    ((info.height as f64) * 0.72).round() as u32
                }
                (EditorAspectMode::BlurBackdrop, _) => ((info.height as f64) * 0.84).round() as u32,
            };
            let crop_h = match (project.aspect_mode, seg.fx) {
                (EditorAspectMode::FullBleed, EditorSegmentFx::ZoomPunch) => {
                    (((info.height as f64) * 0.84).round() as u32 & !1)
                        .min(ih_even)
                        .max(2)
                }
                _ => ih_even,
            };
            let crop_y = ih_even.saturating_sub(crop_h) / 2;
            let crop_w = if iw <= raw_crop_w {
                (iw & !1).max(2)
            } else {
                (raw_crop_w & !1).min(iw & !1).max(2)
            };
            let max_x = iw.saturating_sub(crop_w) as f64;
            let crop_x = (pan_x_norm * (iw as f64) - (crop_w as f64) * 0.5).clamp(0.0, max_x);

            let speed_vf = if (*speed - 1.0).abs() > 0.01 {
                format!(",setpts=PTS/{speed:.3}")
            } else {
                String::new()
            };

            let fx_vf = match seg.fx {
                EditorSegmentFx::None => ",eq=contrast=1.05:saturation=1.10".to_string(),
                EditorSegmentFx::FlashCut => {
                    ",eq=contrast=1.07:saturation=1.12,fade=t=in:st=0:d=0.16:color=white".to_string()
                }
                EditorSegmentFx::ZoomPunch => {
                    ",eq=contrast=1.09:saturation=1.16,vignette=PI/6".to_string()
                }
                EditorSegmentFx::ShakeImpact => {
                    ",scale=1120:-2,crop=1080:ih-16:20+10*sin(t*44):8+6*cos(t*38),eq=contrast=1.08:saturation=1.14".to_string()
                }
                EditorSegmentFx::Vignette => ",eq=contrast=1.06:saturation=1.12,vignette=PI/5".to_string(),
            };

            let v_label = format!("v{i}");
            match project.aspect_mode {
                EditorAspectMode::FullBleed => {
                    if matches!(seg.fx, EditorSegmentFx::ShakeImpact) {
                        filter_parts.push(format!(
                            "[{i}:v]crop={crop_w}:{crop_h}:{crop_x:.1}:{crop_y},scale=1120:1992,crop=1080:1920:20+10*sin(t*44):36+12*cos(t*38),eq=contrast=1.08:saturation=1.14{speed_vf},fps=60,setsar=1,format=yuv420p[{v_label}]"
                        ));
                    } else {
                        filter_parts.push(format!(
                            "[{i}:v]crop={crop_w}:{crop_h}:{crop_x:.1}:{crop_y},scale=1080:1920{fx_vf}{speed_vf},fps=60,setsar=1,format=yuv420p[{v_label}]"
                        ));
                    }
                }
                EditorAspectMode::BlurBackdrop => {
                    filter_parts.push(format!(
                        "[{i}:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=20:2,eq=brightness=-0.08,setsar=1[bg{i}]"
                    ));
                    if matches!(seg.fx, EditorSegmentFx::ShakeImpact) {
                        filter_parts.push(format!(
                            "[{i}:v]crop={crop_w}:{crop_h}:{crop_x:.1}:{crop_y},scale=1120:-2,crop=1080:ih-16:20+10*sin(t*44):8+6*cos(t*38),eq=contrast=1.08:saturation=1.14,setsar=1[fg{i}]"
                        ));
                    } else {
                        filter_parts.push(format!(
                            "[{i}:v]crop={crop_w}:{crop_h}:{crop_x:.1}:{crop_y},scale=1080:-2{fx_vf},setsar=1[fg{i}]"
                        ));
                    }
                    filter_parts.push(format!(
                        "[bg{i}][fg{i}]overlay=(W-w)/2:(H-h)/2{speed_vf},fps=60,format=yuv420p[{v_label}]"
                    ));
                }
            }

            let a_label = format!("a{i}");
            let eff_seg_dur = (*slice_dur / *speed).max(0.1);
            if info.has_audio {
                let a_idx = project
                    .audio_stream_index
                    .filter(|&idx| (idx as usize) < info.audio_stream_count)
                    .unwrap_or(0);
                let tempo = build_atempo_chain(*speed);
                if tempo.is_empty() {
                    filter_parts.push(format!(
                        "[{i}:a:{a_idx}]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[{a_label}]"
                    ));
                } else {
                    filter_parts.push(format!(
                        "[{i}:a:{a_idx}]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS,{tempo}[{a_label}]"
                    ));
                }
            } else {
                filter_parts.push(format!(
                    "aevalsrc=0:c=stereo:s=48000:d={eff_seg_dur:.3}[{a_label}]"
                ));
            }
            concat_inputs.push_str(&format!("[{v_label}][{a_label}]"));
        }

        let k = project.segments.len();
        filter_parts.push(format!("{concat_inputs}concat=n={k}:v=1:a=1[vcat][acat]"));

        let mut cur_v = "vcat".to_string();
        if let Some(wm_idx) = watermark_idx {
            filter_parts.push(format!(
                "[{cur_v}][{wm_idx}:v]overlay=(W-w)/2:72[vwm]"
            ));
            cur_v = "vwm".to_string();
        }
        for (idx, (cap_idx, s, e, y_px)) in caption_inputs.iter().enumerate() {
            let next_v = format!("vc{idx}");
            filter_parts.push(format!(
                "[{cur_v}][{cap_idx}:v]overlay=(W-w)/2:{y_px}:enable='between(t,{s:.3},{e:.3})'[{next_v}]"
            ));
            cur_v = next_v;
        }
        filter_parts.push(format!("[{cur_v}]format=yuv420p[vout]"));

        let g_vol = project.game_audio_volume.max(0.0);
        if let Some(m_idx) = music_idx {
            let m_vol = project.music_audio_volume.max(0.0);
            let total_d = total_timeline_dur.max(0.5);
            let fade_in = 0.20_f64.min(total_d * 0.15);
            let fade_clause = if project.fade_out_music {
                let fd = 1.20_f64.min(total_d * 0.25);
                let fst = (total_d - fd).max(0.0);
                format!(",afade=t=in:st=0:d={fade_in:.3},afade=t=out:st={fst:.3}:d={fd:.3}")
            } else {
                format!(",afade=t=in:st=0:d={fade_in:.3}")
            };
            filter_parts.push(format!(
                "[{m_idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:{total_d:.3},asetpts=PTS-STARTPTS,volume={m_vol:.3}{fade_clause}[mus]"
            ));
            if g_vol > 0.001 {
                filter_parts.push(format!("[acat]volume={g_vol:.3}[gam]"));
                filter_parts.push(
                    "[gam][mus]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]"
                        .to_string(),
                );
            } else {
                filter_parts.push("[acat]anullsink".to_string());
                filter_parts.push("[mus]anull[aout]".to_string());
            }
        } else {
            filter_parts.push(format!("[acat]volume={g_vol:.3}[aout]"));
        }

        let filter_complex = filter_parts.join(";");
        let encoder = sidecar.detect_best_h264_encoder().await;

        args.extend([
            "-filter_complex".into(),
            filter_complex.into(),
            "-map".into(),
            "[vout]".into(),
            "-map".into(),
            "[aout]".into(),
            "-c:v".into(),
            encoder.clone().into(),
        ]);
        for q in encoder_quality_args(&encoder) {
            args.push((*q).into());
        }
        args.extend([
            "-pix_fmt".into(),
            "yuv420p".into(),
            "-r".into(),
            "60".into(),
            "-c:a".into(),
            "aac".into(),
            "-b:a".into(),
            "192k".into(),
            "-ac".into(),
            "2".into(),
            "-ar".into(),
            "48000".into(),
            "-movflags".into(),
            "+faststart".into(),
            out_path.as_os_str().to_os_string(),
        ]);

        debug!(out = %out_path.display(), segments = k, encoder = %encoder, "exporting Studio Editor EDL");
        sidecar
            .run_ffmpeg(args)
            .await
            .with_context(|| format!("failed exporting studio editor project to {}", out_path.display()))?;

        let exported = sidecar.probe_media(out_path).await?;
        Ok(exported.duration_sec)
    }
}

fn build_atempo_chain(speed: f64) -> String {
    if (speed - 1.0).abs() <= 0.01 {
        return String::new();
    }
    let clamped = speed.clamp(0.5, 2.0);
    format!("atempo={clamped:.3}")
}

fn rounded_rect_sdf(x: f32, y: f32, w: f32, h: f32, r: f32) -> f32 {
    let cx = w * 0.5;
    let cy = h * 0.5;
    let hx = (w * 0.5 - r).max(0.0);
    let hy = (h * 0.5 - r).max(0.0);
    let dx = (x - cx).abs() - hx;
    let dy = (y - cy).abs() - hy;
    let outside = (dx.max(0.0).powi(2) + dy.max(0.0).powi(2)).sqrt();
    let inside = dx.max(dy).min(0.0);
    outside + inside - r
}

fn glyph_5x7_full(ch: char) -> [u8; 7] {
    match ch {
        'A' => [0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
        'B' => [0b11110, 0b10001, 0b10001, 0b11110, 0b10001, 0b10001, 0b11110],
        'C' => [0b01110, 0b10001, 0b10000, 0b10000, 0b10000, 0b10001, 0b01110],
        'D' => [0b11100, 0b10010, 0b10001, 0b10001, 0b10001, 0b10010, 0b11100],
        'E' => [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b11111],
        'F' => [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b10000],
        'G' => [0b01110, 0b10001, 0b10000, 0b10111, 0b10001, 0b10001, 0b01110],
        'H' => [0b10001, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
        'I' => [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b11111],
        'J' => [0b00111, 0b00010, 0b00010, 0b00010, 0b10010, 0b10010, 0b01100],
        'K' => [0b10001, 0b10010, 0b10100, 0b11000, 0b10100, 0b10010, 0b10001],
        'L' => [0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b10000, 0b11111],
        'M' => [0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001],
        'N' => [0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001],
        'O' => [0b01110, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
        'P' => [0b11110, 0b10001, 0b10001, 0b11110, 0b10000, 0b10000, 0b10000],
        'Q' => [0b01110, 0b10001, 0b10001, 0b10001, 0b10101, 0b10010, 0b01101],
        'R' => [0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001],
        'S' => [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
        'T' => [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100],
        'U' => [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01110],
        'V' => [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100],
        'W' => [0b10001, 0b10001, 0b10001, 0b10101, 0b10101, 0b11011, 0b10001],
        'X' => [0b10001, 0b10001, 0b01010, 0b00100, 0b01010, 0b10001, 0b10001],
        'Y' => [0b10001, 0b10001, 0b01010, 0b00100, 0b00100, 0b00100, 0b00100],
        'Z' => [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b10000, 0b11111],
        '0' => [0b01110, 0b10001, 0b10011, 0b10101, 0b11001, 0b10001, 0b01110],
        '1' => [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
        '2' => [0b01110, 0b10001, 0b00001, 0b00110, 0b01000, 0b10000, 0b11111],
        '3' => [0b11110, 0b00001, 0b00001, 0b01110, 0b00001, 0b00001, 0b11110],
        '4' => [0b00010, 0b00110, 0b01010, 0b10010, 0b11111, 0b00010, 0b00010],
        '5' => [0b11111, 0b10000, 0b11110, 0b00001, 0b00001, 0b10001, 0b01110],
        '6' => [0b01110, 0b10000, 0b11110, 0b10001, 0b10001, 0b10001, 0b01110],
        '7' => [0b11111, 0b00001, 0b00010, 0b00100, 0b01000, 0b01000, 0b01000],
        '8' => [0b01110, 0b10001, 0b10001, 0b01110, 0b10001, 0b10001, 0b01110],
        '9' => [0b01110, 0b10001, 0b10001, 0b01111, 0b00001, 0b00001, 0b01110],
        '@' => [0b01110, 0b10001, 0b10111, 0b10101, 0b10111, 0b10000, 0b01110],
        '!' => [0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b00000, 0b00100],
        '.' => [0b00000, 0b00000, 0b00000, 0b00000, 0b00000, 0b01100, 0b01100],
        ',' => [0b00000, 0b00000, 0b00000, 0b00000, 0b00100, 0b00100, 0b01000],
        ':' => [0b00000, 0b00100, 0b00100, 0b00000, 0b00100, 0b00100, 0b00000],
        '-' => [0b00000, 0b00000, 0b00000, 0b11111, 0b00000, 0b00000, 0b00000],
        '\'' => [0b00100, 0b00100, 0b01000, 0b00000, 0b00000, 0b00000, 0b00000],
        '%' => [0b11001, 0b11010, 0b00010, 0b00100, 0b01000, 0b01011, 0b10011],
        '?' => [0b01110, 0b10001, 0b00010, 0b00100, 0b00100, 0b00000, 0b00100],
        '•' => [0b00000, 0b00000, 0b01110, 0b01110, 0b01110, 0b00000, 0b00000],
        _ => [0b00000; 7],
    }
}
