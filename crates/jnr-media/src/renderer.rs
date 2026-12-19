use std::ffi::OsString;
use std::path::{Path, PathBuf};

use anyhow::{bail, Context, Result};
use image::{Rgba, RgbaImage};
use jnr_types::{EditTemplate, PanKeyframe, PlayTag};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use tracing::debug;

use crate::sidecar::{encoder_quality_args, FfmpegSidecar};

static BADGE_WRITE_LOCK: Mutex<()> = Mutex::new(());

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RenderShortOptions {
    pub trim_start_sec: f64,
    pub trim_end_sec: f64,
    pub pan_keyframes: Vec<PanKeyframe>,
    pub is_curtain_call: bool,
    pub watermark_enabled: bool,
    pub preserve_original_audio: bool,
    pub music_track_path: Option<PathBuf>,
    pub game_audio_volume: f32,
    pub music_audio_volume: f32,
    #[serde(default)]
    pub music_offset_sec: f64,
    #[serde(default)]
    pub audio_stream_index: Option<u32>,
    #[serde(default)]
    pub edit_template: EditTemplate,
}

impl Default for RenderShortOptions {
    fn default() -> Self {
        Self {
            trim_start_sec: 0.0,
            trim_end_sec: 0.0,
            pan_keyframes: Vec::new(),
            is_curtain_call: false,
            watermark_enabled: true,
            preserve_original_audio: true,
            music_track_path: None,
            game_audio_volume: 0.65,
            music_audio_volume: 0.45,
            music_offset_sec: 0.0,
            audio_stream_index: None,
            edit_template: EditTemplate::JnrSignature,
        }
    }
}

/// Renders raw slices, thumbnails, 9:16 Jhin Shorts, and Sniper Montages.
pub struct MediaRenderer;

impl MediaRenderer {
    /// Extracts a raw slice `[start_sec, start_sec + duration_sec]` into `out_path`,
    /// preferring lossless fast `-c copy` before falling back to a bitrate-capped re-encode.
    pub async fn extract_raw_slice(
        sidecar: &FfmpegSidecar,
        match_video: &Path,
        start_sec: f64,
        duration_sec: f64,
        out_path: &Path,
    ) -> Result<()> {
        if duration_sec <= 0.0 {
            bail!("extract_raw_slice requires duration_sec > 0, got {duration_sec}");
        }
        ensure_parent_dir(out_path).await?;
        let probe = sidecar.probe_media(match_video).await?;
        let start = start_sec.max(0.0);

        let mut copy_args: Vec<OsString> = vec![
            "-y".into(),
            "-ss".into(),
            format!("{start:.3}").into(),
            "-i".into(),
            match_video.as_os_str().to_os_string(),
            "-t".into(),
            format!("{duration_sec:.3}").into(),
            "-map".into(),
            "0:v:0".into(),
        ];
        if probe.has_audio {
            copy_args.extend(["-map".into(), "0:a?".into()]);
        } else {
            copy_args.push("-an".into());
        }
        copy_args.extend([
            "-c".into(),
            "copy".into(),
            "-avoid_negative_ts".into(),
            "make_zero".into(),
            "-movflags".into(),
            "+faststart".into(),
            out_path.as_os_str().to_os_string(),
        ]);

        if sidecar.run_ffmpeg(copy_args).await.is_ok() {
            if let Ok(out_info) = sidecar.probe_media(out_path).await {
                if out_info.width > 0
                    && out_info.height > 0
                    && (out_info.duration_sec - duration_sec).abs() <= 0.5
                {
                    return Ok(());
                }
            }
        }

        let encoder = sidecar.detect_best_h264_encoder().await;
        let mut args: Vec<OsString> = vec![
            "-y".into(),
            "-ss".into(),
            format!("{start:.3}").into(),
            "-i".into(),
            match_video.as_os_str().to_os_string(),
            "-t".into(),
            format!("{duration_sec:.3}").into(),
            "-c:v".into(),
            encoder.clone().into(),
        ];
        for q in encoder_quality_args(&encoder) {
            args.push((*q).into());
        }
        args.extend([
            "-b:v".into(),
            "6M".into(),
            "-maxrate".into(),
            "8M".into(),
            "-bufsize".into(),
            "16M".into(),
            "-map".into(),
            "0:v:0".into(),
            "-pix_fmt".into(),
            "yuv420p".into(),
        ]);
        if probe.has_audio {
            args.extend([
                "-map".into(),
                "0:a?".into(),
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
            args.push("-an".into());
        }
        args.extend(["-movflags".into(), "+faststart".into()]);
        args.push(out_path.as_os_str().to_os_string());

        sidecar
            .run_ffmpeg(args)
            .await
            .with_context(|| format!("failed extracting slice to {}", out_path.display()))?;
        Ok(())
    }

    /// Extracts a single PNG thumbnail at `time_sec` from `video`.
    pub async fn extract_thumbnail(
        sidecar: &FfmpegSidecar,
        video: &Path,
        time_sec: f64,
        out_png: &Path,
    ) -> Result<()> {
        ensure_parent_dir(out_png).await?;
        let ts = time_sec.max(0.0);
        let args: Vec<OsString> = vec![
            "-y".into(),
            "-ss".into(),
            format!("{ts:.3}").into(),
            "-i".into(),
            video.as_os_str().to_os_string(),
            "-frames:v".into(),
            "1".into(),
            "-q:v".into(),
            "2".into(),
            out_png.as_os_str().to_os_string(),
        ];
        sidecar
            .run_ffmpeg(args)
            .await
            .with_context(|| format!("failed extracting thumbnail to {}", out_png.display()))?;
        Ok(())
    }

    /// Exports a crisp full-resolution cover image (`1080x1920` Shorts cover or `1920x1080` stream thumbnail).
    pub async fn export_cover_frame(
        sidecar: &FfmpegSidecar,
        source_video: &Path,
        time_sec: f64,
        aspect: &str,
        watermark_enabled: bool,
        out_png: &Path,
    ) -> Result<(u32, u32)> {
        if !source_video.is_file() {
            bail!("source video not found for cover export: {}", source_video.display());
        }
        ensure_parent_dir(out_png).await?;
        let probe = sidecar.probe_media(source_video).await?;
        if probe.width == 0 || probe.height == 0 {
            bail!("invalid source dimensions for cover export: {}", source_video.display());
        }
        let max_ts = (probe.duration_sec - 0.05).max(0.0);
        let ts = if time_sec.is_finite() {
            time_sec.clamp(0.0, max_ts)
        } else {
            0.0
        };

        let mut args: Vec<OsString> = vec![
            "-y".into(),
            "-ss".into(),
            format!("{ts:.3}").into(),
            "-i".into(),
            source_video.as_os_str().to_os_string(),
        ];

        if aspect == "stream_16x9" {
            args.extend([
                "-vf".into(),
                "scale=1920:1080:force_original_aspect_ratio=increase,crop=1920:1080,eq=contrast=1.08:saturation=1.15,setsar=1"
                    .into(),
                "-frames:v".into(),
                "1".into(),
                out_png.as_os_str().to_os_string(),
            ]);
            sidecar
                .run_ffmpeg(args)
                .await
                .with_context(|| format!("failed exporting 16:9 cover frame {}", out_png.display()))?;
            return Ok((1920, 1080));
        }

        let is_already_vertical = probe.height > probe.width;
        if watermark_enabled {
            let badge_path = ensure_watermark_badge_png()?;
            args.extend(["-i".into(), badge_path.into_os_string()]);
        }

        let filter_complex = if is_already_vertical {
            if watermark_enabled {
                "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,eq=contrast=1.08:saturation=1.15,setsar=1[base];[base][1:v]overlay=(W-w)/2:72[vout]".to_string()
            } else {
                "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,eq=contrast=1.08:saturation=1.15,setsar=1[vout]".to_string()
            }
        } else {
            let iw = probe.width;
            let ih_even = (probe.height & !1).max(2);
            let crop_w = (((probe.height as f64) * 0.84).round() as u32 & !1)
                .min(iw & !1)
                .max(2);
            if watermark_enabled {
                format!(
                    "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:3,eq=brightness=-0.08,setsar=1[bg];[0:v]crop={crop_w}:{ih_even}:(iw-ow)/2:0,scale=1080:-2,eq=contrast=1.08:saturation=1.15,setsar=1[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2[base];[base][1:v]overlay=(W-w)/2:72[vout]"
                )
            } else {
                format!(
                    "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:3,eq=brightness=-0.08,setsar=1[bg];[0:v]crop={crop_w}:{ih_even}:(iw-ow)/2:0,scale=1080:-2,eq=contrast=1.08:saturation=1.15,setsar=1[fg];[bg][fg]overlay=(W-w)/2:(H-h)/2[vout]"
                )
            }
        };

        args.extend([
            "-filter_complex".into(),
            filter_complex.into(),
            "-map".into(),
            "[vout]".into(),
            "-frames:v".into(),
            "1".into(),
            out_png.as_os_str().to_os_string(),
        ]);
        sidecar
            .run_ffmpeg(args)
            .await
            .with_context(|| format!("failed exporting 9:16 cover frame {}", out_png.display()))?;
        Ok((1080, 1920))
    }

    /// Renders a single `1080x1920@60fps` vertical Short with blurred letterbox background,
    /// HUD-preserving dynamic pan crop (or centered crop for Curtain Call), optional watermark badge,
    /// and AAC stereo audio mixing. Returns the rendered duration in seconds.
    pub async fn render_single_short(
        sidecar: &FfmpegSidecar,
        raw_clip: &Path,
        out_path: &Path,
        opts: &RenderShortOptions,
    ) -> Result<f64> {
        ensure_parent_dir(out_path).await?;
        let probe = sidecar.probe_media(raw_clip).await?;
        if probe.width == 0 || probe.height == 0 {
            bail!("cannot render short from video with zero dimensions: {}", raw_clip.display());
        }

        let trim_start = opts.trim_start_sec.max(0.0);
        let has_trim_end = opts.trim_end_sec > trim_start;
        let eff_dur = if has_trim_end {
            (opts.trim_end_sec - trim_start)
                .min((probe.duration_sec - trim_start).max(0.1))
                .max(0.1)
        } else if trim_start > 0.0 {
            (probe.duration_sec - trim_start).max(0.1)
        } else {
            probe.duration_sec.max(0.1)
        };

        let iw = probe.width;
        let ih_even = (probe.height & !1).max(2);
        let template = opts.edit_template;
        let crop_w = match template {
            EditTemplate::CleanVertical => {
                // Full-bleed 9:16 edge-to-edge slice of source video.
                let target = ((probe.height as f64) * (9.0 / 16.0)).round() as u32;
                (target & !1).min(iw & !1).max(2)
            }
            EditTemplate::WideStage => {
                // Full 16:9 battlefield width over blurred 9:16 backdrop.
                (iw & !1).max(2)
            }
            EditTemplate::SniperPunch => {
                // Wide sniper framing (~100% height aspect ratio) + vignette punch.
                if (iw as f64) <= (probe.height as f64) * 1.03 {
                    (iw & !1).max(2)
                } else {
                    let target = ((probe.height as f64) * 1.00).round() as u32;
                    (target & !1).min(iw & !1).max(2)
                }
            }
            EditTemplate::ClutchImpact => {
                // Wide duel framing (~105% height aspect ratio) + final-beat slow-mo.
                if (iw as f64) <= (probe.height as f64) * 1.08 {
                    (iw & !1).max(2)
                } else {
                    let target = ((probe.height as f64) * 1.05).round() as u32;
                    (target & !1).min(iw & !1).max(2)
                }
            }
            EditTemplate::JnrSignature => {
                // Wide center stage (~115% height aspect ratio) over blurred backdrop.
                if (iw as f64) <= (probe.height as f64) * 1.18 {
                    (iw & !1).max(2)
                } else {
                    let target = ((probe.height as f64) * 1.15).round() as u32;
                    (target & !1).min(iw & !1).max(2)
                }
            }
        };

        // Shift keyframe timestamps relative to trim_start when `-ss` precedes `-i`.
        let shifted_kfs: Vec<PanKeyframe> = opts
            .pan_keyframes
            .iter()
            .map(|k| PanKeyframe {
                time_sec: (k.time_sec - trim_start).max(0.0),
                center_x_norm: k.center_x_norm,
            })
            .collect();

        let use_center_lock = shifted_kfs.is_empty() || crop_w >= iw;
        let crop_x_expr = if use_center_lock {
            "(iw-ow)/2".to_string()
        } else {
            build_piecewise_pan_x_expr(&shifted_kfs, iw, crop_w)
        };

        let mut args: Vec<OsString> = vec!["-y".into()];
        if trim_start > 0.0 {
            args.extend(["-ss".into(), format!("{trim_start:.3}").into()]);
        }
        if has_trim_end {
            args.extend(["-t".into(), format!("{eff_dur:.3}").into()]);
        }
        args.extend(["-i".into(), raw_clip.as_os_str().to_os_string()]);

        let mut next_input_idx: usize = 1;
        let watermark_idx = if opts.watermark_enabled {
            let badge_path = ensure_watermark_badge_png()?;
            args.extend(["-i".into(), badge_path.into_os_string()]);
            let idx = next_input_idx;
            next_input_idx += 1;
            Some(idx)
        } else {
            None
        };

        let music_idx = if let Some(ref music_path) = opts.music_track_path {
            let m_off = opts.music_offset_sec.max(0.0);
            if m_off > 0.0 {
                args.extend(["-ss".into(), format!("{m_off:.3}").into()]);
            }
            args.extend([
                "-stream_loop".into(),
                "-1".into(),
                "-i".into(),
                music_path.as_os_str().to_os_string(),
            ]);
            let idx = next_input_idx;
            next_input_idx += 1;
            Some(idx)
        } else {
            None
        };

        let need_silence = !probe.has_audio && music_idx.is_none();
        let silence_idx = if need_silence {
            args.extend([
                "-f".into(),
                "lavfi".into(),
                "-i".into(),
                "anullsrc=r=48000:cl=stereo".into(),
            ]);
            let idx = next_input_idx;
            Some(idx)
        } else {
            None
        };

        let apply_slowmo = template == EditTemplate::ClutchImpact && eff_dur >= 3.2;
        let split_t = (eff_dur - 1.3).max(1.0);
        let mut filter_parts = Vec::new();

        let v_grade = match template {
            EditTemplate::JnrSignature => "eq=contrast=1.06:saturation=1.12",
            EditTemplate::WideStage => "eq=contrast=1.05:saturation=1.10",
            EditTemplate::SniperPunch => "eq=contrast=1.09:saturation=1.16,vignette=PI/6",
            EditTemplate::ClutchImpact => "eq=contrast=1.08:saturation=1.14,vignette=PI/5",
            EditTemplate::CleanVertical => "eq=contrast=1.05:saturation=1.10",
        };

        if template == EditTemplate::CleanVertical {
            filter_parts.push(format!(
                "[0:v]crop={crop_w}:{ih_even}:'{crop_x_expr}':0,scale=1080:1920,{v_grade},setsar=1[fg]"
            ));
            if let Some(wm_idx) = watermark_idx {
                filter_parts.push(format!(
                    "[fg][{wm_idx}:v]overlay=(W-w)/2:72,fps=60,format=yuv420p[vout]"
                ));
            } else {
                filter_parts.push("[fg]fps=60,format=yuv420p[vout]".to_string());
            }
        } else {
            filter_parts.push(
                "[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,boxblur=24:3,eq=brightness=-0.08,setsar=1[bg]"
                    .to_string(),
            );
            filter_parts.push(format!(
                "[0:v]crop={crop_w}:{ih_even}:'{crop_x_expr}':0,scale=1080:-2,{v_grade},setsar=1[fg]"
            ));

            if let Some(wm_idx) = watermark_idx {
                filter_parts.push("[bg][fg]overlay=(W-w)/2:(H-h)/2[base]".to_string());
                if apply_slowmo {
                    filter_parts.push(format!(
                        "[base][{wm_idx}:v]overlay=(W-w)/2:72,fps=60[vraw]"
                    ));
                } else {
                    filter_parts.push(format!(
                        "[base][{wm_idx}:v]overlay=(W-w)/2:72,fps=60,format=yuv420p[vout]"
                    ));
                }
            } else if apply_slowmo {
                filter_parts.push("[bg][fg]overlay=(W-w)/2:(H-h)/2,fps=60[vraw]".to_string());
            } else {
                filter_parts.push(
                    "[bg][fg]overlay=(W-w)/2:(H-h)/2,fps=60,format=yuv420p[vout]".to_string(),
                );
            }
        }

        if apply_slowmo {
            filter_parts.push(format!(
                "[vraw]split=2[vp1][vp2];[vp1]trim=start=0:end={split_t:.3},setpts=PTS-STARTPTS[v1];[vp2]trim=start={split_t:.3},setpts=(PTS-STARTPTS)/0.78[v2];[v1][v2]concat=n=2:v=1:a=0,fps=60,format=yuv420p[vout]"
            ));
        }

        // Audio graph construction.
        let src_audio_idx = opts
            .audio_stream_index
            .filter(|&i| (i as usize) < probe.audio_stream_count)
            .unwrap_or(0);
        let fade_in_dur = 0.20_f64.min(eff_dur * 0.15);
        let fade_dur = 1.20_f64.min(eff_dur * 0.25);
        let fade_start = (eff_dur - fade_dur).max(0.0);
        let audio_dest = if apply_slowmo { "[araw]" } else { "[aout]" };
        if let Some(m_idx) = music_idx {
            let m_vol = opts.music_audio_volume.max(0.0);
            filter_parts.push(format!(
                "[{m_idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:{eff_dur:.3},asetpts=PTS-STARTPTS,volume={m_vol:.3},afade=t=in:st=0:d={fade_in_dur:.3},afade=t=out:st={fade_start:.3}:d={fade_dur:.3}[mus]"
            ));
            let g_vol = opts.game_audio_volume.max(0.0);
            if probe.has_audio && g_vol > 0.001 {
                filter_parts.push(format!(
                    "[0:a:{src_audio_idx}]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS,volume={g_vol:.3}[gam]"
                ));
                filter_parts.push(format!(
                    "[gam][mus]amix=inputs=2:duration=first:dropout_transition=2:normalize=0{audio_dest}"
                ));
            } else {
                filter_parts.push(format!("[mus]anull{audio_dest}"));
            }
        } else if probe.has_audio && opts.preserve_original_audio {
            filter_parts.push(format!(
                "[0:a:{src_audio_idx}]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS{audio_dest}"
            ));
        } else if probe.has_audio {
            let g_vol = opts.game_audio_volume.max(0.0);
            filter_parts.push(format!(
                "[0:a:{src_audio_idx}]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS,volume={g_vol:.3}{audio_dest}"
            ));
        } else if let Some(s_idx) = silence_idx {
            filter_parts.push(format!(
                "[{s_idx}:a]atrim=0:{eff_dur:.3},asetpts=PTS-STARTPTS{audio_dest}"
            ));
        }

        if apply_slowmo {
            filter_parts.push(format!(
                "[araw]asplit=2[ap1][ap2];[ap1]atrim=start=0:end={split_t:.3},asetpts=PTS-STARTPTS[a1];[ap2]atrim=start={split_t:.3},asetpts=PTS-STARTPTS,atempo=0.78[a2];[a1][a2]concat=n=2:v=0:a=1[aout]"
            ));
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

        debug!(out = %out_path.display(), encoder = %encoder, "rendering single 9:16 short");
        sidecar
            .run_ffmpeg(args)
            .await
            .with_context(|| format!("failed rendering short to {}", out_path.display()))?;

        let rendered_info = sidecar.probe_media(out_path).await?;
        Ok(rendered_info.duration_sec)
    }

    /// Concatenates 2..6 clips into a `1080x1920@60fps` Sniper Montage with hard cuts
    /// and a continuous music bed mixed over game SFX. Returns final duration in seconds.
    pub async fn render_sniper_montage(
        sidecar: &FfmpegSidecar,
        clip_paths: &[PathBuf],
        music_track_path: Option<&Path>,
        out_path: &Path,
        game_vol: f32,
        music_vol: f32,
        watermark_enabled: bool,
    ) -> Result<f64> {
        if clip_paths.is_empty() {
            bail!("render_sniper_montage requires at least 1 clip");
        }
        ensure_parent_dir(out_path).await?;

        let mut infos = Vec::with_capacity(clip_paths.len());
        let mut total_dur = 0.0_f64;
        for p in clip_paths {
            let info = sidecar.probe_media(p).await?;
            total_dur += info.duration_sec.max(0.1);
            infos.push(info);
        }

        let mut args: Vec<OsString> = vec!["-y".into()];
        for p in clip_paths {
            args.extend(["-i".into(), p.as_os_str().to_os_string()]);
        }

        let mut next_idx = clip_paths.len();
        let watermark_idx = if watermark_enabled {
            let badge_path = ensure_watermark_badge_png()?;
            args.extend(["-i".into(), badge_path.into_os_string()]);
            let idx = next_idx;
            next_idx += 1;
            Some(idx)
        } else {
            None
        };

        let music_idx = if let Some(m_path) = music_track_path {
            args.extend([
                "-stream_loop".into(),
                "-1".into(),
                "-i".into(),
                m_path.as_os_str().to_os_string(),
            ]);
            let idx = next_idx;
            Some(idx)
        } else {
            None
        };

        let mut filter_parts = Vec::new();
        let mut concat_inputs = String::new();

        for (i, info) in infos.iter().enumerate() {
            if info.width == 1080 && info.height == 1920 {
                filter_parts.push(format!(
                    "[{i}:v]fps=60,setsar=1,format=yuv420p[v{i}]"
                ));
            } else {
                filter_parts.push(format!(
                    "[{i}:v]scale=1080:1920:force_original_aspect_ratio=decrease,pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,fps=60,setsar=1,format=yuv420p[v{i}]"
                ));
            }

            if info.has_audio {
                filter_parts.push(format!(
                    "[{i}:a]aformat=sample_rates=48000:channel_layouts=stereo,asetpts=PTS-STARTPTS[a{i}]"
                ));
            } else {
                let d = info.duration_sec.max(0.1);
                filter_parts.push(format!(
                    "aevalsrc=0:c=stereo:s=48000:d={d:.3}[a{i}]"
                ));
            }
            concat_inputs.push_str(&format!("[v{i}][a{i}]"));
        }

        let k = clip_paths.len();
        filter_parts.push(format!("{concat_inputs}concat=n={k}:v=1:a=1[vcat][acat]"));

        if let Some(wm_idx) = watermark_idx {
            filter_parts.push(format!(
                "[vcat][{wm_idx}:v]overlay=(W-w)/2:72,format=yuv420p[vout]"
            ));
        } else {
            filter_parts.push("[vcat]format=yuv420p[vout]".to_string());
        }

        let g_vol = game_vol.max(0.0);
        if let Some(m_idx) = music_idx {
            let m_vol = music_vol.max(0.0);
            let fade_dur = 0.7_f64.min(total_dur * 0.5);
            let fade_start = (total_dur - fade_dur).max(0.0);
            filter_parts.push(format!(
                "[{m_idx}:a]aformat=sample_rates=48000:channel_layouts=stereo,atrim=0:{total_dur:.3},asetpts=PTS-STARTPTS,volume={m_vol:.3},afade=t=out:st={fade_start:.3}:d={fade_dur:.3}[mus]"
            ));
            filter_parts.push(format!("[acat]volume={g_vol:.3}[gam]"));
            filter_parts.push(
                "[gam][mus]amix=inputs=2:duration=first:dropout_transition=2:normalize=0[aout]"
                    .to_string(),
            );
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

        debug!(
            out = %out_path.display(),
            clips = k,
            encoder = %encoder,
            "rendering sniper montage"
        );
        sidecar
            .run_ffmpeg(args)
            .await
            .with_context(|| format!("failed rendering montage to {}", out_path.display()))?;

        let rendered_info = sidecar.probe_media(out_path).await?;
        Ok(rendered_info.duration_sec)
    }

    /// Generates `@jnrgames1` YouTube Shorts / TikTok titles and hashtag sets.
    pub fn generate_jnr_metadata(
        tags: &[PlayTag],
        enemy_champion: Option<&str>,
        part_number: Option<u32>,
    ) -> (String, String) {
        let target = enemy_champion
            .filter(|s| !s.trim().is_empty())
            .map(|s| format!(" on {}", s.trim()))
            .unwrap_or_default();

        let title = if let Some(part) = part_number {
            format!("Jhin Sniper Montage Pt. {part} | Curtain Call Snipes | @jnrgames1")
        } else if tags.contains(&PlayTag::CurtainCall) && tags.contains(&PlayTag::Multikill) {
            format!("4th Shot Curtain Call Multikill{target} | @jnrgames1")
        } else if tags.contains(&PlayTag::CurtainCall) {
            format!("4th Shot Curtain Call Snipe{target} | @jnrgames1")
        } else if tags.contains(&PlayTag::ClutchLowHp) {
            format!("1 HP Jhin Outplay{target} | Four! | @jnrgames1")
        } else if tags.contains(&PlayTag::ObjectiveSteal) {
            format!("Jhin Long-Range Objective Steal | @jnrgames1")
        } else if tags.contains(&PlayTag::Solo1v1) {
            format!("Clean Jhin 1v1 Outplay{target} | @jnrgames1")
        } else if tags.contains(&PlayTag::Multikill) {
            format!("Jhin Quartet Multikill{target} | @jnrgames1")
        } else if tags.contains(&PlayTag::Recovered) {
            format!("Jhin Sniper Archive{target} | @jnrgames1")
        } else {
            format!("Jhin Highlights{target} | Four! | @jnrgames1")
        };

        let mut hashtags = vec![
            "#LeagueOfLegends",
            "#Jhin",
            "#JhinMains",
            "#LoLShorts",
            "#jnrgames1",
        ];
        if tags.contains(&PlayTag::CurtainCall) || part_number.is_some() {
            hashtags.push("#CurtainCall");
            hashtags.push("#SniperMontage");
        }
        if tags.contains(&PlayTag::Solo1v1) {
            hashtags.push("#Outplay");
        }
        if tags.contains(&PlayTag::Multikill) {
            hashtags.push("#Pentakill");
        }
        if tags.contains(&PlayTag::ClutchLowHp) {
            hashtags.push("#Clutch");
        }
        if let Some(champ) = enemy_champion.filter(|s| !s.trim().is_empty()) {
            let clean: String = champ.chars().filter(|c| c.is_alphanumeric()).collect();
            if !clean.is_empty() {
                let mut tag_str = hashtags.join(" ");
                tag_str.push_str(&format!(" #{clean}"));
                return (title, tag_str);
            }
        }

        (title, hashtags.join(" "))
    }

    /// Builds a collision-free filename stem using UTC timestamp and short UUID.
    pub fn unique_output_stem(prefix: &str) -> String {
        let ts = chrono::Utc::now().format("%Y%m%d_%H%M%S");
        let short_id = &uuid::Uuid::new_v4().simple().to_string()[..8];
        format!("{prefix}_{ts}_{short_id}")
    }
}

async fn ensure_parent_dir(path: &Path) -> Result<()> {
    if let Some(parent) = path.parent() {
        if !parent.as_os_str().is_empty() {
            tokio::fs::create_dir_all(parent).await?;
        }
    }
    Ok(())
}

/// Builds a piecewise-linear FFmpeg `crop` `x` expression from `PanKeyframe`s.
fn build_piecewise_pan_x_expr(keyframes: &[PanKeyframe], iw: u32, crop_w: u32) -> String {
    let max_x = (iw.saturating_sub(crop_w)) as f64;
    let to_crop_x = |center_x_norm: f64| -> f64 {
        (center_x_norm * (iw as f64) - (crop_w as f64) * 0.5).clamp(0.0, max_x)
    };

    let mut pts: Vec<(f64, f64)> = keyframes
        .iter()
        .map(|k| (k.time_sec.max(0.0), to_crop_x(k.center_x_norm)))
        .collect();
    pts.sort_by(|a, b| a.0.total_cmp(&b.0));

    if pts.len() == 1 {
        return format!("{:.1}", pts[0].1);
    }

    // Build nested `if(lt(t\,t_next)\,lerp_expr\,...)` right-to-left.
    let last_x = pts.last().map(|p| p.1).unwrap_or(max_x * 0.5);
    let mut expr = format!("{last_x:.1}");
    for win in pts.windows(2).rev() {
        let (t0, x0) = win[0];
        let (t1, x1) = win[1];
        let dt = t1 - t0;
        let seg_expr = if dt <= 0.001 {
            format!("{x1:.1}")
        } else {
            let dx = x1 - x0;
            format!("{x0:.1}+({dx:.1})*(t-{t0:.3})/{dt:.3}")
        };
        expr = format!("if(lt(t\\,{t1:.3})\\,{seg_expr}\\,{expr})");
    }

    if pts[0].0 > 0.001 {
        let (t0, x0) = pts[0];
        expr = format!("if(lt(t\\,{t0:.3})\\,{x0:.1}\\,{expr})");
    }
    expr
}

/// Generates and caches `"@JNRGAMES1"` RGBA PNG badge in `std::env::temp_dir()`.
fn ensure_watermark_badge_png() -> Result<PathBuf> {
    let dir = std::env::temp_dir();
    let badge_path = dir.join("jnr_watermark_badge_v2.png");

    let _guard = BADGE_WRITE_LOCK.lock();
    if badge_path.is_file() {
        return Ok(badge_path);
    }

    let img = render_watermark_badge_image();
    let tmp = tempfile::NamedTempFile::new_in(&dir)
        .context("failed creating temp file for watermark badge")?;
    img.save_with_format(tmp.path(), image::ImageFormat::Png)
        .context("failed encoding watermark badge PNG")?;
    tmp.persist(&badge_path)
        .map_err(|e| anyhow::anyhow!("failed persisting watermark badge: {e}"))?;

    Ok(badge_path)
}

fn render_watermark_badge_image() -> RgbaImage {
    let text = "@JNRGAMES1";
    let chars: Vec<char> = text.chars().collect();
    let scale = 3u32;
    let glyph_w = 5u32 * scale;
    let glyph_h = 7u32 * scale;
    let spacing = 2u32 * scale;
    let pad_x = 18u32;
    let pad_y = 12u32;

    let text_w = (chars.len() as u32) * glyph_w + (chars.len().saturating_sub(1) as u32) * spacing;
    let width = text_w + pad_x * 2;
    let height = glyph_h + pad_y * 2;

    let mut img = RgbaImage::from_pixel(width, height, Rgba([0, 0, 0, 0]));
    let radius = (height as f32) * 0.45;

    // Draw dark translucent pill background with subtle gold border.
    for y in 0..height {
        for x in 0..width {
            let dist = pill_signed_distance(x as f32 + 0.5, y as f32 + 0.5, width as f32, height as f32, radius);
            if dist <= 0.0 {
                if dist >= -1.8 {
                    img.put_pixel(x, y, Rgba([212, 175, 55, 215]));
                } else {
                    img.put_pixel(x, y, Rgba([10, 14, 22, 175]));
                }
            }
        }
    }

    // Draw crisp 5x7 bitmap glyphs.
    for (idx, ch) in chars.iter().enumerate() {
        let bitmap = glyph_5x7(*ch);
        let color = if *ch == '@' {
            Rgba([242, 204, 102, 250])
        } else {
            Rgba([244, 247, 252, 245])
        };

        let ox = pad_x + (idx as u32) * (glyph_w + spacing);
        let oy = pad_y;
        for (row_i, row_bits) in bitmap.iter().enumerate() {
            for col_i in 0..5u32 {
                if (row_bits >> (4 - col_i)) & 1 == 1 {
                    for sy in 0..scale {
                        for sx in 0..scale {
                            let px = ox + col_i * scale + sx;
                            let py = oy + (row_i as u32) * scale + sy;
                            if px < width && py < height {
                                img.put_pixel(px, py, color);
                            }
                        }
                    }
                }
            }
        }
    }

    img
}

fn pill_signed_distance(x: f32, y: f32, w: f32, h: f32, r: f32) -> f32 {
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

fn glyph_5x7(ch: char) -> [u8; 7] {
    match ch {
        'I' => [0b11111, 0b00100, 0b00100, 0b00100, 0b00100, 0b00100, 0b11111],
        'V' => [0b10001, 0b10001, 0b10001, 0b10001, 0b10001, 0b01010, 0b00100],
        '•' => [0b00000, 0b00000, 0b01110, 0b01110, 0b01110, 0b00000, 0b00000],
        '@' => [0b01110, 0b10001, 0b10111, 0b10101, 0b10111, 0b10000, 0b01110],
        'J' => [0b00111, 0b00010, 0b00010, 0b00010, 0b10010, 0b10010, 0b01100],
        'N' => [0b10001, 0b11001, 0b10101, 0b10011, 0b10001, 0b10001, 0b10001],
        'R' => [0b11110, 0b10001, 0b10001, 0b11110, 0b10100, 0b10010, 0b10001],
        'G' => [0b01110, 0b10001, 0b10000, 0b10111, 0b10001, 0b10001, 0b01110],
        'A' => [0b01110, 0b10001, 0b10001, 0b11111, 0b10001, 0b10001, 0b10001],
        'M' => [0b10001, 0b11011, 0b10101, 0b10101, 0b10001, 0b10001, 0b10001],
        'E' => [0b11111, 0b10000, 0b10000, 0b11110, 0b10000, 0b10000, 0b11111],
        'S' => [0b01111, 0b10000, 0b10000, 0b01110, 0b00001, 0b00001, 0b11110],
        '1' => [0b00100, 0b01100, 0b00100, 0b00100, 0b00100, 0b00100, 0b01110],
        _ => [0b00000; 7],
    }
}
