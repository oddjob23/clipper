use std::path::Path;

use jnr_media::{
    EditedShortExtractor, FfmpegSidecar, MediaRenderer, RenderShortOptions, StudioEditorEngine,
    SyntheticFixtureGenerator, VisionAnalyzer,
};
use jnr_types::{
    EditTemplate, EditorAspectMode, EditorCaption, EditorCaptionPosition, EditorProject,
    EditorSegment, EditorSegmentFx, PlayTag,
};
use tempfile::tempdir;

async fn ffprobe_codecs(sidecar: &FfmpegSidecar, path: &Path) -> (String, String, u32) {
    let out = FfmpegSidecar::new_command(sidecar.ffprobe_path())
        .args([
            "-v",
            "error",
            "-print_format",
            "json",
            "-show_streams",
        ])
        .arg(path)
        .output()
        .await
        .expect("ffprobe failed");
    assert!(out.status.success(), "ffprobe exited non-zero");

    let json: serde_json::Value = serde_json::from_slice(&out.stdout).expect("valid json");
    let streams = json["streams"].as_array().expect("streams array");

    let video_codec = streams
        .iter()
        .find(|s| s["codec_type"] == "video")
        .and_then(|s| s["codec_name"].as_str())
        .unwrap_or("")
        .to_string();

    let audio_stream = streams
        .iter()
        .find(|s| s["codec_type"] == "audio")
        .expect("expected audio stream");
    let audio_codec = audio_stream["codec_name"]
        .as_str()
        .unwrap_or("")
        .to_string();
    let channels = audio_stream["channels"].as_u64().unwrap_or(0) as u32;

    (video_codec, audio_codec, channels)
}

#[tokio::test]
async fn end_to_end_media_vision_render_montage_and_recovery() {
    let sidecar = FfmpegSidecar::discover(None).expect("ffmpeg and ffprobe must be discoverable");
    let encoder_first = sidecar.detect_best_h264_encoder().await;
    let encoder_cached = sidecar.detect_best_h264_encoder().await;
    assert_eq!(encoder_first, encoder_cached);
    assert!(!encoder_first.is_empty());

    let dir = tempdir().expect("create tempdir");
    let root = dir.path();

    // 1. Generate synthetic 22s match fixture + 40s serene sniper theme WAV.
    let match_mp4 = root.join("synthetic_match.mp4");
    let theme_wav = root.join("serene_sniper_theme.wav");

    SyntheticFixtureGenerator::generate_jhin_match_fixture(&sidecar, &match_mp4)
        .await
        .expect("generate match fixture");
    SyntheticFixtureGenerator::generate_serene_sniper_theme(&sidecar, &theme_wav)
        .await
        .expect("generate serene sniper theme");

    let match_info = sidecar.probe_media(&match_mp4).await.expect("probe match");
    assert_eq!(match_info.width, 1920);
    assert_eq!(match_info.height, 1080);
    assert!((match_info.fps - 60.0).abs() < 1.0);
    assert!((match_info.duration_sec - 22.0).abs() < 0.5);
    assert!(match_info.has_audio);

    let wav_info = sidecar.probe_media(&theme_wav).await.expect("probe wav");
    assert!(wav_info.has_audio);
    assert!((wav_info.duration_sec - 40.0).abs() < 0.5);

    // 2. Extract 1v1 slice (t=3..11s) and Curtain Call slice (t=13..20s) + thumbnail.
    let duel_slice = root.join("slice_1v1.mp4");
    let ult_slice = root.join("slice_ult.mp4");
    let thumb_png = root.join("thumb.png");

    MediaRenderer::extract_raw_slice(&sidecar, &match_mp4, 3.0, 8.0, &duel_slice)
        .await
        .expect("extract 1v1 slice");
    MediaRenderer::extract_raw_slice(&sidecar, &match_mp4, 13.0, 7.0, &ult_slice)
        .await
        .expect("extract ult slice");
    MediaRenderer::extract_thumbnail(&sidecar, &ult_slice, 2.0, &thumb_png)
        .await
        .expect("extract thumbnail");
    assert!(thumb_png.is_file());

    // 3. Vision: Curtain Call detection.
    let cc_duel = VisionAnalyzer::detect_curtain_call(&sidecar, &duel_slice)
        .await
        .expect("vision duel");
    assert!(
        !cc_duel.is_curtain_call,
        "1v1 slice should NOT trigger Curtain Call, got {cc_duel:?}"
    );

    let cc_ult = VisionAnalyzer::detect_curtain_call(&sidecar, &ult_slice)
        .await
        .expect("vision ult");
    assert!(
        cc_ult.is_curtain_call,
        "ult slice SHOULD trigger Curtain Call, got {cc_ult:?}"
    );
    assert!(cc_ult.confidence > 0.3);
    assert!(cc_ult.channel_start_sec.is_some());

    // 4. Vision: Jhin HP bar pan keyframes on 1v1 slice.
    let pan_kfs = VisionAnalyzer::compute_jhin_pan_keyframes(&sidecar, &duel_slice)
        .await
        .expect("compute pan keyframes");
    assert_eq!(pan_kfs.len(), 5);
    let max_cx = pan_kfs
        .iter()
        .map(|k| k.center_x_norm)
        .fold(0.0_f64, f64::max);
    assert!(
        max_cx > 0.58,
        "expected rightward shift max center_x_norm > 0.58, got {pan_kfs:?}"
    );

    // 5. Render two 9:16 single Shorts (1v1 dynamic pan + Curtain Call centered).
    let short_1v1 = root.join("short_1v1.mp4");
    let short_ult = root.join("short_ult.mp4");

    let dur_1v1 = MediaRenderer::render_single_short(
        &sidecar,
        &duel_slice,
        &short_1v1,
        &RenderShortOptions {
            trim_start_sec: 0.0,
            trim_end_sec: 0.0,
            pan_keyframes: pan_kfs,
            is_curtain_call: false,
            watermark_enabled: true,
            preserve_original_audio: false,
            music_track_path: Some(theme_wav.clone()),
            game_audio_volume: 0.65,
            music_audio_volume: 0.45,
            edit_template: EditTemplate::JnrSignature,
            ..Default::default()
        },
    )
    .await
    .expect("render 1v1 short");
    assert!((dur_1v1 - 8.0).abs() < 0.6);

    let short_1v1_info = sidecar.probe_media(&short_1v1).await.expect("probe 1v1 short");
    assert_eq!(short_1v1_info.width, 1080);
    assert_eq!(short_1v1_info.height, 1920);
    assert!((short_1v1_info.fps - 60.0).abs() < 1.0);
    assert!(short_1v1_info.has_audio);
    let (vcodec, acodec, channels) = ffprobe_codecs(&sidecar, &short_1v1).await;
    assert_eq!(vcodec, "h264");
    assert_eq!(acodec, "aac");
    assert_eq!(channels, 2);

    let dur_ult = MediaRenderer::render_single_short(
        &sidecar,
        &ult_slice,
        &short_ult,
        &RenderShortOptions {
            trim_start_sec: 0.0,
            trim_end_sec: 0.0,
            pan_keyframes: Vec::new(),
            is_curtain_call: true,
            watermark_enabled: true,
            preserve_original_audio: true,
            music_track_path: None,
            game_audio_volume: 0.65,
            music_audio_volume: 0.45,
            edit_template: EditTemplate::JnrSignature,
            ..Default::default()
        },
    )
    .await
    .expect("render ult short");
    assert!((dur_ult - 7.0).abs() < 0.6);

    // Verify metadata generator.
    let (title, hashtags) =
        MediaRenderer::generate_jnr_metadata(&[PlayTag::CurtainCall], Some("Lux"), Some(20));
    assert!(title.contains("@jnrgames1"));
    assert!(title.contains("Pt. 20"));
    assert!(hashtags.contains("#jnrgames1"));

    // 6. Render 2-clip Sniper Montage (1080x1920, H.264, AAC stereo).
    let montage_mp4 = root.join("sniper_montage_pt20.mp4");
    let montage_dur = MediaRenderer::render_sniper_montage(
        &sidecar,
        &[short_1v1.clone(), short_ult.clone()],
        Some(&theme_wav),
        &montage_mp4,
        0.65,
        0.45,
        true,
    )
    .await
    .expect("render sniper montage");
    assert!((montage_dur - 15.0).abs() < 0.8);

    let montage_info = sidecar.probe_media(&montage_mp4).await.expect("probe montage");
    assert_eq!(montage_info.width, 1080);
    assert_eq!(montage_info.height, 1920);
    assert!(montage_info.has_audio);
    let (mv, ma, mc) = ffprobe_codecs(&sidecar, &montage_mp4).await;
    assert_eq!(mv, "h264");
    assert_eq!(ma, "aac");
    assert_eq!(mc, 2);

    // 7. Round-trip Fried-HDD Recovery test on the 2-clip 9:16 blurred-letterbox Sniper Montage.
    let recovery_dir = root.join("recovered");
    let batch = EditedShortExtractor::recover_clips_from_edited_short(
        &sidecar,
        &montage_mp4,
        &recovery_dir,
        true,
    )
    .await
    .expect("recover clips from montage");

    assert!(
        batch.crop_y >= 400 && batch.crop_y <= 560,
        "expected detected crop_y to strip top blur band (~490) for widened JnrSignature, got {}",
        batch.crop_y
    );
    assert!(
        batch.crop_h >= 840 && batch.crop_h <= 1040,
        "expected detected sharp center crop_h (~940) for widened JnrSignature, got {}",
        batch.crop_h
    );
    assert_eq!(
        batch.segments.len(),
        2,
        "expected montage to split back into 2 sharp clips, got {:?}",
        batch.segments
    );

    assert!(batch.segments[0].tags.contains(&PlayTag::Recovered));
    assert!(!batch.segments[0].is_curtain_call);
    assert!(batch.segments[1].tags.contains(&PlayTag::Recovered));
    assert!(batch.segments[1].is_curtain_call);
    assert!(batch.segments[1].tags.contains(&PlayTag::CurtainCall));

    for seg in &batch.segments {
        assert!(seg.raw_crop_path.is_file());
        assert!(seg.proxy_16x9_path.is_file());
        let crop_info = sidecar.probe_media(&seg.raw_crop_path).await.unwrap();
        assert_eq!(crop_info.width, 1080);
        assert_eq!(crop_info.height, batch.crop_h);
        let proxy_info = sidecar.probe_media(&seg.proxy_16x9_path).await.unwrap();
        assert_eq!(proxy_info.width, 1920);
        assert_eq!(proxy_info.height, 1080);
    }

    // 8. Verify silent video input + trim_start/trim_end synthesizes valid AAC stereo.
    let silent_src = root.join("silent_src.mp4");
    let status = FfmpegSidecar::new_command(sidecar.ffmpeg_path())
        .args([
            "-y",
            "-f",
            "lavfi",
            "-i",
            "color=c=#1e2b3c:s=1280x720:r=30:d=5",
            "-c:v",
            "libx264",
            "-pix_fmt",
            "yuv420p",
        ])
        .arg(&silent_src)
        .status()
        .await
        .expect("create silent video");
    assert!(status.success());

    let trimmed_short = root.join("trimmed_silent_short.mp4");
    let trimmed_dur = MediaRenderer::render_single_short(
        &sidecar,
        &silent_src,
        &trimmed_short,
        &RenderShortOptions {
            trim_start_sec: 1.0,
            trim_end_sec: 3.5,
            pan_keyframes: Vec::new(),
            is_curtain_call: false,
            watermark_enabled: false,
            preserve_original_audio: true,
            music_track_path: None,
            game_audio_volume: 0.65,
            music_audio_volume: 0.45,
            edit_template: EditTemplate::JnrSignature,
            ..Default::default()
        },
    )
    .await
    .expect("render trimmed silent short");
    assert!((trimmed_dur - 2.5).abs() < 0.4);
    let (sv, sa, sc) = ffprobe_codecs(&sidecar, &trimmed_short).await;
    assert_eq!(sv, "h264");
    assert_eq!(sa, "aac");
    assert_eq!(sc, 2);

    // Uniform silent frame crop detection falls back to (240, 1230).
    let (fb_y, fb_h) = EditedShortExtractor::detect_sharp_crop_bounds(&sidecar, &trimmed_short)
        .await
        .expect("fallback crop bounds");
    assert_eq!((fb_y, fb_h), (240, 1230));

    // 9. Verify ClutchImpact slow-mo finale & CleanVertical full-bleed 9:16 templates.
    let clutch_out = root.join("template_clutch.mp4");
    let clutch_dur = MediaRenderer::render_single_short(
        &sidecar,
        &duel_slice,
        &clutch_out,
        &RenderShortOptions {
            trim_start_sec: 0.0,
            trim_end_sec: 4.0,
            edit_template: EditTemplate::ClutchImpact,
            ..Default::default()
        },
    )
    .await
    .expect("render ClutchImpact template");
    assert!(
        clutch_dur > 4.0,
        "expected slow-mo impact finale > 4.0s, got {clutch_dur}"
    );

    let clean_out = root.join("template_clean_vertical.mp4");
    let clean_dur = MediaRenderer::render_single_short(
        &sidecar,
        &duel_slice,
        &clean_out,
        &RenderShortOptions {
            trim_start_sec: 0.0,
            trim_end_sec: 3.0,
            edit_template: EditTemplate::CleanVertical,
            ..Default::default()
        },
    )
    .await
    .expect("render CleanVertical template");
    assert!((clean_dur - 3.0).abs() < 0.5);

    // 10. Verify StudioEditorEngine low-CPU proxy, audio waveform peaks, and EDL multi-segment export.
    let proxy_mp4 = root.join("editor_proxy_360p.mp4");
    let proxy_info = StudioEditorEngine::generate_edit_proxy(&sidecar, &duel_slice, &proxy_mp4)
        .await
        .expect("generate 360p edit proxy");
    assert_eq!(proxy_info.width, 360);
    assert!(proxy_info.duration_sec > 7.0);

    let wave = StudioEditorEngine::extract_audio_peaks(&sidecar, "demo", &theme_wav, 64)
        .await
        .expect("extract audio waveform peaks");
    assert_eq!(wave.peaks.len(), 64);
    assert!(wave.peaks.iter().all(|&p| (0.0..=1.0).contains(&p)));

    let editor_out = root.join("studio_editor_export.mp4");
    let edl_tmp = root.join("editor_tmp");
    let edl = EditorProject {
        title: "Jhin Duel & Curtain Montage".to_string(),
        segments: vec![
            EditorSegment {
                id: "seg-1".to_string(),
                clip_id: "c1".to_string(),
                source_path: duel_slice.to_string_lossy().to_string(),
                in_sec: 0.5,
                out_sec: 3.0,
                speed: 1.0,
                fx: EditorSegmentFx::FlashCut,
                pan_x_norm: 0.52,
            },
            EditorSegment {
                id: "seg-2".to_string(),
                clip_id: "c2".to_string(),
                source_path: ult_slice.to_string_lossy().to_string(),
                in_sec: 0.5,
                out_sec: 3.0,
                speed: 1.25,
                fx: EditorSegmentFx::ZoomPunch,
                pan_x_norm: 0.50,
            },
        ],
        captions: vec![EditorCaption {
            id: "cap-1".to_string(),
            text: "IN CARNAGE I BLOOM".to_string(),
            start_sec: 0.3,
            end_sec: 2.2,
            position: EditorCaptionPosition::Bottom,
        }],
        music_track_id: Some("demo".to_string()),
        music_offset_sec: 1.0,
        audio_stream_index: Some(1), // Graceful fallback when source has 1 audio stream
        game_audio_volume: 0.6,
        music_audio_volume: 0.4,
        fade_out_music: true,
        aspect_mode: EditorAspectMode::BlurBackdrop,
        watermark_enabled: true,
    };
    let edl_dur = StudioEditorEngine::render_editor_project(
        &sidecar,
        &edl,
        Some(&theme_wav),
        &editor_out,
        &edl_tmp,
    )
    .await
    .expect("export StudioEditorEngine project");
    assert!(edl_dur > 3.8, "expected exported EDL > 3.8s, got {edl_dur}");
    let edl_info = sidecar.probe_media(&editor_out).await.expect("probe EDL export");
    assert_eq!(edl_info.width, 1080);
    assert_eq!(edl_info.height, 1920);
    assert!(edl_info.has_audio);

    // 11. Verify Cover Frame Exporter (9:16 Shorts cover + 16:9 stream thumbnail) & music_offset_sec.
    let cover_9x16 = root.join("cover_short.png");
    let (cw1, ch1) = MediaRenderer::export_cover_frame(
        &sidecar,
        &duel_slice,
        2.5,
        "short_9x16",
        true,
        &cover_9x16,
    )
    .await
    .expect("export 9:16 cover PNG");
    assert_eq!((cw1, ch1), (1080, 1920));
    let cover1_info = sidecar.probe_media(&cover_9x16).await.expect("probe 9:16 cover PNG");
    assert_eq!(cover1_info.width, 1080);
    assert_eq!(cover1_info.height, 1920);

    let cover_16x9 = root.join("cover_thumb.png");
    let (cw2, ch2) = MediaRenderer::export_cover_frame(
        &sidecar,
        &duel_slice,
        2.5,
        "stream_16x9",
        false,
        &cover_16x9,
    )
    .await
    .expect("export 16:9 cover PNG");
    assert_eq!((cw2, ch2), (1920, 1080));
    let cover2_info = sidecar.probe_media(&cover_16x9).await.expect("probe 16:9 cover PNG");
    assert_eq!(cover2_info.width, 1920);
    assert_eq!(cover2_info.height, 1080);

    // 12. Verify proxy keeps AAC audio + FullBleed with ShakeImpact & ZoomPunch stays exact 1080x1920.
    let proxy_with_audio = root.join("duel_proxy_v2.mp4");
    let proxy_info = StudioEditorEngine::generate_edit_proxy(&sidecar, &duel_slice, &proxy_with_audio)
        .await
        .expect("generate edit proxy with audio");
    assert!(proxy_info.has_audio, "edit proxy must preserve source audio stream");

    let full_bleed_out = root.join("editor_full_bleed_fx.mp4");
    let full_bleed_tmp = root.join("editor_full_bleed_tmp");
    let full_bleed_project = EditorProject {
        title: "FullBleed Shake + ZoomPunch Check".to_string(),
        segments: vec![
            EditorSegment {
                id: "fb-1".to_string(),
                clip_id: "c1".to_string(),
                source_path: duel_slice.to_string_lossy().to_string(),
                in_sec: 0.2,
                out_sec: 2.0,
                speed: 1.0,
                fx: EditorSegmentFx::ShakeImpact,
                pan_x_norm: 0.50,
            },
            EditorSegment {
                id: "fb-2".to_string(),
                clip_id: "c2".to_string(),
                source_path: ult_slice.to_string_lossy().to_string(),
                in_sec: 0.2,
                out_sec: 2.0,
                speed: 1.0,
                fx: EditorSegmentFx::ZoomPunch,
                pan_x_norm: 0.45,
            },
        ],
        captions: Vec::new(),
        music_track_id: None,
        music_offset_sec: 0.0,
        audio_stream_index: None,
        game_audio_volume: 1.0,
        music_audio_volume: 0.0,
        fade_out_music: true,
        aspect_mode: EditorAspectMode::FullBleed,
        watermark_enabled: false,
    };
    StudioEditorEngine::render_editor_project(
        &sidecar,
        &full_bleed_project,
        None,
        &full_bleed_out,
        &full_bleed_tmp,
    )
    .await
    .expect("render FullBleed ShakeImpact + ZoomPunch");
    let fb_info = sidecar.probe_media(&full_bleed_out).await.expect("probe FullBleed FX output");
    assert_eq!(fb_info.width, 1080, "FullBleed ShakeImpact/ZoomPunch width must be 1080");
    assert_eq!(fb_info.height, 1920, "FullBleed ShakeImpact/ZoomPunch height must be 1920");

    // 13. Issue #1 checks: WideStage renders exact 1080x1920 and SniperPunch honors enemy pan keyframes.
    let wide_out = root.join("short_wide_stage.mp4");
    MediaRenderer::render_single_short(
        &sidecar,
        &duel_slice,
        &wide_out,
        &RenderShortOptions {
            trim_start_sec: 0.0,
            trim_end_sec: 2.0,
            pan_keyframes: Vec::new(),
            is_curtain_call: true,
            watermark_enabled: false,
            preserve_original_audio: false,
            music_track_path: None,
            game_audio_volume: 1.0,
            music_audio_volume: 0.0,
            edit_template: EditTemplate::WideStage,
            ..Default::default()
        },
    )
    .await
    .expect("render WideStage short");
    let wide_info = sidecar.probe_media(&wide_out).await.expect("probe WideStage short");
    assert_eq!((wide_info.width, wide_info.height), (1080, 1920));

    let sniper_out = root.join("short_sniper_panned.mp4");
    MediaRenderer::render_single_short(
        &sidecar,
        &duel_slice,
        &sniper_out,
        &RenderShortOptions {
            trim_start_sec: 0.0,
            trim_end_sec: 2.0,
            pan_keyframes: vec![
                jnr_types::PanKeyframe {
                    time_sec: 0.0,
                    center_x_norm: 0.5,
                },
                jnr_types::PanKeyframe {
                    time_sec: 2.0,
                    center_x_norm: 0.8,
                },
            ],
            is_curtain_call: true,
            watermark_enabled: false,
            preserve_original_audio: false,
            music_track_path: None,
            game_audio_volume: 1.0,
            music_audio_volume: 0.0,
            edit_template: EditTemplate::SniperPunch,
            ..Default::default()
        },
    )
    .await
    .expect("render SniperPunch with pan keyframes");
    let sniper_info = sidecar.probe_media(&sniper_out).await.expect("probe SniperPunch");
    assert_eq!((sniper_info.width, sniper_info.height), (1080, 1920));
}
