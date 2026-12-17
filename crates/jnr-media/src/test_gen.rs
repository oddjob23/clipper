use std::ffi::OsString;
use std::path::Path;

use anyhow::{Context, Result};
use tracing::debug;

use crate::sidecar::{encoder_quality_args, FfmpegSidecar};

/// Generates deterministic synthetic League/Jhin video and audio fixtures via `ffmpeg -f lavfi`.
pub struct SyntheticFixtureGenerator;

impl SyntheticFixtureGenerator {
    /// Synthesizes a 22s `1920x1080@60fps` MP4 + stereo audio:
    /// - `t=3..11s`: 1v1 duel with bright self-green HP bar (`R=30, G=235, B=50`) moving right to `x=1420`
    /// - `t=13..20s`: darkened top corners + bright cyan/violet Curtain Call channel bar in HUD ROI (`x=760..1160, y=820..845`)
    pub async fn generate_jhin_match_fixture(
        sidecar: &FfmpegSidecar,
        out_mp4: &Path,
    ) -> Result<()> {
        if let Some(parent) = out_mp4.parent() {
            if !parent.as_os_str().is_empty() {
                tokio::fs::create_dir_all(parent).await?;
            }
        }

        let encoder = sidecar.detect_best_h264_encoder().await;

        let filter_complex = [
            // Base lane terrain with sharp grid texture for realistic edge gradients.
            "[0:v]drawgrid=w=160:h=160:t=2:c=#48705e@0.65[lane]",
            // 1v1 self-green HP bar (R=30, G=235, B=50) panning right toward x=1420 during t=3..11s.
            "[lane][1:v]overlay=x='900+460*min(1\\,max(0\\,(t-3)/8))':y=480:enable='between(t,3,11)'[duel]",
            // Curtain Call twilight scene shift + darkened top corners + cyan/violet HUD cast bar during t=13..20s.
            "[duel]drawbox=x=0:y=0:w=1920:h=1080:color=#141a2e@0.85:t=fill:enable='between(t,13,20)',\
             drawgrid=w=240:h=240:t=2:c=#28345a@0.70:enable='between(t,13,20)',\
             drawbox=x=0:y=0:w=300:h=180:color=#04050a@1.0:t=fill:enable='between(t,13,20)',\
             drawbox=x=1620:y=0:w=300:h=180:color=#04050a@1.0:t=fill:enable='between(t,13,20)',\
             drawbox=x=760:y=820:w=220:h=25:color=#18d8f0@1.0:t=fill:enable='between(t,13,20)',\
             drawbox=x=980:y=820:w=180:h=25:color=#8844ff@1.0:t=fill:enable='between(t,13,20)',\
             fps=60,format=yuv420p[vout]",
        ]
        .join(";");

        let mut args: Vec<OsString> = vec![
            "-y".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "color=c=#2e4b3e:s=1920x1080:r=60:d=22".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "color=c=#1eeb32:s=120x18:r=60:d=22".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            "aevalsrc=0.08*sin(2*PI*220*t)+0.04*sin(2*PI*330*t)|0.08*sin(2*PI*220*t)+0.04*sin(2*PI*440*t):s=48000:d=22"
                .into(),
            "-filter_complex".into(),
            filter_complex.into(),
            "-map".into(),
            "[vout]".into(),
            "-map".into(),
            "2:a".into(),
            "-c:v".into(),
            encoder.clone().into(),
        ];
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
            out_mp4.as_os_str().to_os_string(),
        ]);

        debug!(out = %out_mp4.display(), "generating synthetic Jhin match fixture");
        sidecar
            .run_ffmpeg(args)
            .await
            .with_context(|| format!("failed generating match fixture {}", out_mp4.display()))?;
        Ok(())
    }

    /// Synthesizes a 40s gentle chord progression WAV (`serene_sniper_theme.wav`) at 48kHz stereo.
    pub async fn generate_serene_sniper_theme(
        sidecar: &FfmpegSidecar,
        out_wav: &Path,
    ) -> Result<()> {
        if let Some(parent) = out_wav.parent() {
            if !parent.as_os_str().is_empty() {
                tokio::fs::create_dir_all(parent).await?;
            }
        }

        // 4-chord ambient progression (Cmaj7 -> Am7 -> Fmaj7 -> G6) cycling every 16s.
        let expr_l = "0.10*(0.5+0.5*sin(2*PI*t/4))*(sin(2*PI*261.63*t)*lt(mod(t\\,16)\\,4)+sin(2*PI*220.00*t)*between(mod(t\\,16)\\,4\\,8)+sin(2*PI*174.61*t)*between(mod(t\\,16)\\,8\\,12)+sin(2*PI*196.00*t)*gte(mod(t\\,16)\\,12))+0.07*sin(2*PI*329.63*t)+0.05*sin(2*PI*392.00*t)";
        let expr_r = "0.10*(0.5+0.5*cos(2*PI*t/4))*(sin(2*PI*261.63*t)*lt(mod(t\\,16)\\,4)+sin(2*PI*220.00*t)*between(mod(t\\,16)\\,4\\,8)+sin(2*PI*174.61*t)*between(mod(t\\,16)\\,8\\,12)+sin(2*PI*196.00*t)*gte(mod(t\\,16)\\,12))+0.07*sin(2*PI*493.88*t)+0.05*sin(2*PI*392.00*t)";
        let lavfi = format!("aevalsrc={expr_l}|{expr_r}:s=48000:d=40");

        let args: Vec<OsString> = vec![
            "-y".into(),
            "-f".into(),
            "lavfi".into(),
            "-i".into(),
            lavfi.into(),
            "-c:a".into(),
            "pcm_s16le".into(),
            "-ar".into(),
            "48000".into(),
            "-ac".into(),
            "2".into(),
            out_wav.as_os_str().to_os_string(),
        ];

        debug!(out = %out_wav.display(), "generating serene sniper theme WAV");
        sidecar
            .run_ffmpeg(args)
            .await
            .with_context(|| format!("failed generating audio fixture {}", out_wav.display()))?;
        Ok(())
    }
}
