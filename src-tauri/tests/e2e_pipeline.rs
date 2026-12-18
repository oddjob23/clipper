use std::path::Path;

use clipper_lib::coordinator::StudioCoordinator;
use jnr_types::{ClipFilter, MontageRequest, PlayTag};
use reqwest::header::RANGE;
use reqwest::StatusCode;
use tempfile::tempdir;

#[tokio::test]
async fn full_e2e_jhin_pipeline_montage_and_edited_short_recovery() {
    let dir = tempdir().expect("tempdir");
    let coordinator = StudioCoordinator::new(dir.path().to_path_buf(), Some(0))
        .await
        .expect("initialize StudioCoordinator");

    // 1. Verify default seeded serene soundtrack and initial dashboard state.
    let initial_dash = coordinator
        .get_dashboard_state()
        .await
        .expect("get_dashboard_state");
    assert_eq!(initial_dash.settings.next_sniper_part_number, 20);
    let tracks = coordinator
        .list_music_tracks()
        .expect("list_music_tracks");
    assert!(!tracks.is_empty(), "expected seeded demo music track");

    // 2. Run full simulated Jhin match (TLS RiotSimulator + FlightRecorder + MockObsServer + FFmpeg + Vision).
    let sim_res = coordinator
        .run_demo_match_simulation()
        .await
        .expect("run_demo_match_simulation");

    assert!(
        Path::new(&sim_res.flight_log_path).is_file(),
        "flight log .jsonl must exist"
    );
    let flight_log_len = std::fs::metadata(&sim_res.flight_log_path)
        .expect("flight log metadata")
        .len();
    assert!(flight_log_len > 100, "flight log must be non-empty");
    assert!(
        sim_res.clips.len() >= 3,
        "expected >= 3 extracted clips, got {}",
        sim_res.clips.len()
    );

    // Verify Caitlyn 1v1 + ClutchLowHp clip with rightward pan keyframes.
    let cait_clip = sim_res
        .clips
        .iter()
        .find(|c| c.enemy_champion.as_deref() == Some("Caitlyn"))
        .expect("expected Caitlyn 1v1 clip");
    assert!(cait_clip.tags.contains(&PlayTag::Solo1v1));
    assert!(cait_clip.tags.contains(&PlayTag::ClutchLowHp));
    assert!(cait_clip.min_hp_pct <= 20.0);
    assert_eq!(cait_clip.edit_template, jnr_types::EditTemplate::ClutchImpact);
    assert!(
        cait_clip
            .pan_keyframes
            .iter()
            .any(|k| k.center_x_norm > 0.56),
        "expected rightward HP-bar pan keyframe > 0.56, got {:?}",
        cait_clip.pan_keyframes
    );

    // Verify apply_clip_template (CleanVertical with music_offset_sec) & update_clip_metadata round-trip.
    let recut = coordinator
        .apply_clip_template(
            &cait_clip.id,
            jnr_types::EditTemplate::CleanVertical,
            None,
            None,
            None,
            Some(1.2),
        )
        .await
        .expect("apply CleanVertical template");
    assert_eq!(recut.edit_template, jnr_types::EditTemplate::CleanVertical);
    let recut_info = coordinator
        .sidecar
        .probe_media(Path::new(recut.rendered_short_path.as_deref().expect("recut path")))
        .await
        .expect("probe CleanVertical recut");
    assert_eq!(recut_info.width, 1080);
    assert_eq!(recut_info.height, 1920);

    let updated_meta = coordinator
        .update_clip_metadata(
            &cait_clip.id,
            Some("Caitlyn".to_string()),
            vec![PlayTag::Solo1v1, PlayTag::ClutchLowHp],
            "14% HP 1v1 Outplay vs Caitlyn".to_string(),
        )
        .expect("update_clip_metadata");
    assert_eq!(updated_meta.suggested_title, "14% HP 1v1 Outplay vs Caitlyn");

    // Verify skin theme switching & last-played skin stinger transitions.
    let themed = coordinator.set_overlay_theme(jnr_types::OverlaySkinTheme::DarkCosmic);
    assert_eq!(themed.overlay_theme, jnr_types::OverlaySkinTheme::DarkCosmic);
    assert_eq!(themed.last_played_skin_theme, jnr_types::OverlaySkinTheme::DarkCosmic);

    let stinger_state = coordinator
        .trigger_scene_cut("to_lobby")
        .await
        .expect("trigger_scene_cut");
    assert_eq!(
        stinger_state
            .transition_stinger
            .as_ref()
            .map(|t| t.kind.as_str()),
        Some("to_lobby")
    );

    // Verify low-CPU proxy generation & audio waveform extraction.
    let proxy = coordinator
        .prepare_editor_proxy(&cait_clip.id)
        .await
        .expect("prepare_editor_proxy");
    assert!(proxy.proxy_url.contains("_360p_v2.mp4"));
    let tracks_for_wave = coordinator.list_music_tracks().expect("list_music_tracks");
    let wave = coordinator
        .get_audio_waveform(&tracks_for_wave[0].id)
        .await
        .expect("get_audio_waveform");
    assert_eq!(wave.peaks.len(), 120);

    // Verify extract_audio_from_source (from local MP4) + delete_music_track round-trip.
    let cait_rendered = recut
        .rendered_short_path
        .as_deref()
        .expect("recut path")
        .to_string();
    let extracted_track = coordinator
        .extract_audio_from_source(
            cait_rendered,
            "Extracted Test Cut".to_string(),
            "Extracted".to_string(),
        )
        .await
        .expect("extract_audio_from_source");
    assert!(Path::new(&extracted_track.file_path).is_file());
    assert!(extracted_track.duration_sec > 0.5);
    coordinator
        .delete_music_track(&extracted_track.id)
        .expect("delete_music_track");
    assert!(
        coordinator
            .db
            .get_music_track(&extracted_track.id)
            .expect("get deleted extracted track")
            .is_none(),
        "extracted track should be removed after delete_music_track"
    );

    // Verify #7 Cover Frame export & #8 On-Stream Instant Replay trigger/dismiss.
    let cover_short = coordinator
        .export_clip_cover(&cait_clip.id, 2.0, "short_9x16")
        .await
        .expect("export 9:16 cover");
    assert_eq!((cover_short.width, cover_short.height), (1080, 1920));
    assert!(Path::new(&cover_short.output_path).is_file());

    let cover_wide = coordinator
        .export_clip_cover(&cait_clip.id, 2.0, "stream_16x9")
        .await
        .expect("export 16:9 cover");
    assert_eq!((cover_wide.width, cover_wide.height), (1920, 1080));
    assert!(Path::new(&cover_wide.output_path).is_file());

    let replay_state = coordinator
        .trigger_instant_replay(Some(cait_clip.id.clone()))
        .expect("trigger_instant_replay");
    assert_eq!(
        replay_state.instant_replay.as_ref().map(|r| r.clip_id.as_str()),
        Some(cait_clip.id.as_str())
    );
    let cleared_state = coordinator.dismiss_instant_replay();
    assert!(cleared_state.instant_replay.is_none());

    // Verify #9 Auto YouTube Stream Chapters generation from recorded flight telemetry.
    let chapters_res = coordinator
        .generate_stream_chapters(None, Some(180.0))
        .expect("generate_stream_chapters");
    assert!(chapters_res.total_matches >= 1);
    assert!(chapters_res.chapters.len() >= 3);
    assert!(
        chapters_res.youtube_text.starts_with("00:00"),
        "YouTube chapters must start at 00:00: {}",
        chapters_res.youtube_text
    );
    assert!(Path::new(&chapters_res.output_path).is_file());

    // Verify Curtain Call detection upgraded Ezreal/Thresh clips.
    let curtain_clips: Vec<_> = sim_res
        .clips
        .iter()
        .filter(|c| c.tags.contains(&PlayTag::CurtainCall))
        .collect();
    assert!(
        !curtain_clips.is_empty(),
        "expected at least 1 clip upgraded to CurtainCall by VisionAnalyzer"
    );

    // Verify rendered Shorts via ffprobe: 1080x1920 + audio + >3s.
    for clip in &sim_res.clips {
        let short_path = clip
            .rendered_short_path
            .as_deref()
            .expect("rendered_short_path");
        let info = coordinator
            .sidecar
            .probe_media(Path::new(short_path))
            .await
            .expect("probe rendered short");
        assert_eq!(info.width, 1080);
        assert_eq!(info.height, 1920);
        assert!(info.has_audio, "rendered Short must include AAC audio");
        assert!(info.duration_sec > 3.0);
    }

    // 3. Build Part 20 Sniper Montage from distinct scenes (1v1 duel + Curtain Call ult).
    let last_curtain_id = curtain_clips
        .last()
        .expect("at least one curtain call clip")
        .id
        .clone();
    let montage_clip_ids: Vec<String> = if cait_clip.id != last_curtain_id {
        vec![cait_clip.id.clone(), last_curtain_id]
    } else {
        sim_res.clips.iter().take(2).map(|c| c.id.clone()).collect()
    };
    let montage = coordinator
        .build_sniper_montage(MontageRequest {
            part_number: 20,
            clip_ids: montage_clip_ids.clone(),
            music_track_id: Some(tracks[0].id.clone()),
            custom_title: None,
        })
        .await
        .expect("build_sniper_montage");

    assert!(montage.title.contains("Part 20"));
    let montage_info = coordinator
        .sidecar
        .probe_media(Path::new(&montage.output_path))
        .await
        .expect("probe montage");
    assert_eq!(montage_info.width, 1080);
    assert_eq!(montage_info.height, 1920);
    assert!(montage_info.has_audio);
    assert!(montage_info.duration_sec > 7.0);

    // Verify clips marked used_in_short and part number incremented 20 -> 21.
    for id in &montage_clip_ids {
        let updated = coordinator
            .db
            .get_clip(id)
            .expect("get_clip")
            .expect("clip exists");
        assert!(updated.used_in_short, "clip {id} should be marked used_in_short");
        assert_eq!(updated.used_in_montage_id.as_deref(), Some(montage.id.as_str()));
    }
    let dash_after_montage = coordinator
        .get_dashboard_state()
        .await
        .expect("dashboard after montage");
    assert_eq!(dash_after_montage.settings.next_sniper_part_number, 21);

    // 4. Fried-HDD Recovery E2E: Feed rendered 9:16 blurred-letterbox montage back into EditedShortExtractor.
    let recovery = coordinator
        .import_edited_shorts(vec![montage.output_path.clone()], true)
        .await
        .expect("import_edited_shorts");
    assert_eq!(recovery.len(), 1);
    let batch = &recovery[0];
    assert!(
        batch.detected_crop_h < 1920,
        "expected sharp crop height < 1920 (letterbox stripped), got {}",
        batch.detected_crop_h
    );
    assert!(
        batch.split_segments_count >= 2,
        "expected hard-cut montage split into >= 2 clips, got {}",
        batch.split_segments_count
    );

    let recovered_clips = coordinator
        .list_clips(&ClipFilter {
            tag: Some(PlayTag::Recovered),
            enemy_champion: None,
            unused_only: false,
        })
        .expect("list recovered clips");
    assert!(recovered_clips.len() >= 2);
    assert!(recovered_clips.iter().all(|c| c.is_recovered_from_short));

    // 5. Verify OverlayServer HTTP /overlay (200 OK) and /media/* Range byte-seeking (206 Partial Content).
    let client = reqwest::Client::new();
    let overlay_resp = client
        .get(&dash_after_montage.overlay_url)
        .send()
        .await
        .expect("GET /overlay");
    assert_eq!(overlay_resp.status(), StatusCode::OK);
    let overlay_html = overlay_resp.text().await.expect("overlay html");
    assert!(overlay_html.contains("background: transparent"));
    assert!(overlay_html.contains("/overlay-assets/hud-emblem.png"));

    let media_url = montage.media_url.as_deref().expect("montage media_url");
    let media_resp = client
        .get(media_url)
        .header(RANGE, "bytes=0-1023")
        .send()
        .await
        .expect("GET /media range");
    assert_eq!(media_resp.status(), StatusCode::PARTIAL_CONTENT);

    // 6. Verify v0.1.1 fixes: import_raw_clips, Keep Original Audio + trim duration preservation,
    //    set_clip_thumbnail, set_obs_overlay_visible, delete_clip, delete_montage.
    let imported_raw = coordinator
        .import_raw_clips(vec![cait_clip.raw_clip_path.clone()])
        .await
        .expect("import_raw_clips");
    assert_eq!(imported_raw.len(), 1);
    let raw_item = &imported_raw[0];
    assert_eq!(raw_item.match_id, "IMPORTED_RAW");
    assert!(raw_item.rendered_short_path.is_none());
    let orig_dur = raw_item.duration_sec;

    let rendered_orig_audio = coordinator
        .apply_clip_template(
            &raw_item.id,
            jnr_types::EditTemplate::CleanVertical,
            Some("".to_string()),
            Some(0.2),
            Some((orig_dur - 0.5).max(1.2)),
            None,
        )
        .await
        .expect("apply_clip_template Keep Original Audio");
    assert!(rendered_orig_audio.preserve_original_audio);
    assert!(rendered_orig_audio.rendered_short_path.is_some());
    assert!(
        (rendered_orig_audio.duration_sec - orig_dur).abs() < 0.2,
        "source duration_sec must stay {orig_dur:.2}s after trim, got {:.2}s",
        rendered_orig_audio.duration_sec
    );

    let cover = coordinator
        .export_clip_cover(&raw_item.id, 0.8, "short_9x16")
        .await
        .expect("export_clip_cover");
    let updated_thumb = coordinator
        .set_clip_thumbnail(&raw_item.id, &cover.output_path)
        .await
        .expect("set_clip_thumbnail");
    assert!(updated_thumb.thumbnail_url.is_some());

    let mock_obs = jnr_obs::MockObsServer::start(jnr_obs::MockObsConfig::default())
        .await
        .expect("start isolated MockObsServer");
    let mut obs_settings = coordinator.db.get_settings().expect("get_settings");
    obs_settings.obs_port = mock_obs.port();
    obs_settings.obs_password = None;
    coordinator
        .update_settings(obs_settings)
        .expect("point coordinator at isolated MockObsServer");

    let inject_res = coordinator
        .inject_obs_overlay(None)
        .await
        .expect("inject_obs_overlay");
    assert!(inject_res.connected);
    let vis_res = coordinator
        .set_obs_overlay_visible(false)
        .await
        .expect("set_obs_overlay_visible(false)");
    assert!(vis_res.connected);
    let show_res = coordinator
        .set_obs_overlay_visible(true)
        .await
        .expect("set_obs_overlay_visible(true)");
    assert!(show_res.connected);
    mock_obs.shutdown();

    coordinator
        .delete_clip(&raw_item.id)
        .expect("delete_clip");
    assert!(
        coordinator
            .db
            .get_clip(&raw_item.id)
            .expect("check deleted clip")
            .is_none()
    );

    coordinator
        .delete_montage(&montage.id)
        .expect("delete_montage");
    assert!(
        !coordinator
            .list_montages()
            .expect("list_montages after delete")
            .iter()
            .any(|m| m.id == montage.id)
    );
}

#[tokio::test]
#[ignore = "requires live local OBS Studio with obs-websocket on 127.0.0.1:4455"]
async fn live_local_obs_websocket_smoke_check() {
    let controller = jnr_obs::ObsController::connect("127.0.0.1", 4455, None)
        .await
        .expect("connect to local OBS Studio on 127.0.0.1:4455");
    let status = controller.status().await.expect("query OBS status");
    assert!(status.connected);
    println!("Live OBS status: {status:?}");

    let scene = controller
        .inject_jhin_overlay(None, "http://127.0.0.1:3844/overlay")
        .await
        .expect("inject browser_source overlay into live OBS");
    println!("Injected Clipper Browser Source Overlay into live OBS scene: {scene}");
}

#[tokio::test]
#[ignore = "processes downloaded @jnrgames1 YouTube Shorts into ~/Movies/ClipperJhinLibrary"]
async fn recreate_real_jnrgames1_youtube_shorts_into_library() {
    let lib_dir = dirs::video_dir()
        .expect("video_dir")
        .join("ClipperJhinLibrary");
    let imports_dir = lib_dir.join("youtube_imports");
    let solo_short = imports_dir.join("zY3m8PwAUCk.mp4");
    let montage_short = imports_dir.join("EcnEpwbLquE.mp4");
    assert!(solo_short.is_file(), "missing {}", solo_short.display());
    assert!(montage_short.is_file(), "missing {}", montage_short.display());

    let coordinator = StudioCoordinator::new(lib_dir, Some(0))
        .await
        .expect("open ClipperJhinLibrary coordinator");

    let recovered = coordinator
        .import_edited_shorts(
            vec![
                solo_short.to_string_lossy().to_string(),
                montage_short.to_string_lossy().to_string(),
            ],
            true,
        )
        .await
        .expect("recover clips from real @jnrgames1 YouTube Shorts");

    let mut all_clip_ids = Vec::new();
    for batch in &recovered {
        println!(
            "RECOVERED source={} crop_y={} crop_h={} split_segments={}",
            batch.source_path,
            batch.detected_crop_y,
            batch.detected_crop_h,
            batch.split_segments_count
        );
        for c in &batch.imported_clips {
            let short_path = c.rendered_short_path.as_deref().expect("rendered short");
            let info = coordinator
                .sidecar
                .probe_media(Path::new(short_path))
                .await
                .expect("probe recreated short");
            println!(
                "  CLIP id={} dur={:.2}s size={}x{} audio={} url={:?}",
                c.id, info.duration_sec, info.width, info.height, info.has_audio, c.rendered_media_url
            );
            assert_eq!(info.width, 1080);
            assert_eq!(info.height, 1920);
            all_clip_ids.push(c.id.clone());
        }
    }

    assert!(!all_clip_ids.is_empty(), "expected recovered clips");
    let montage_clips: Vec<String> = all_clip_ids.into_iter().take(4).collect();
    let tracks = coordinator.list_music_tracks().expect("list_music_tracks");
    let part = coordinator
        .get_dashboard_state()
        .await
        .expect("dashboard")
        .settings
        .next_sniper_part_number;

    let recreated_montage = coordinator
        .build_sniper_montage(MontageRequest {
            part_number: part,
            clip_ids: montage_clips,
            music_track_id: tracks.first().map(|t| t.id.clone()),
            custom_title: Some(format!(
                "Recreated @jnrgames1 Highlights Montage (Part {part})"
            )),
        })
        .await
        .expect("build recreated montage from @jnrgames1 Shorts");
    let m_info = coordinator
        .sidecar
        .probe_media(Path::new(&recreated_montage.output_path))
        .await
        .expect("probe recreated montage");
    println!(
        "RECREATED_MONTAGE id={} path={} dur={:.2}s size={}x{} audio={}",
        recreated_montage.id,
        recreated_montage.output_path,
        m_info.duration_sec,
        m_info.width,
        m_info.height,
        m_info.has_audio
    );
    assert_eq!(m_info.width, 1080);
    assert_eq!(m_info.height, 1920);
    assert!(m_info.has_audio);
}

#[tokio::test]
#[ignore = "enriches ~/Movies/ClipperJhinLibrary with diverse @jnrgames1 play types & High Noon skin demo"]
async fn seed_diverse_real_jnrgames1_library() {
    let lib_dir = dirs::video_dir()
        .expect("video_dir")
        .join("ClipperJhinLibrary");
    let coordinator = StudioCoordinator::new(lib_dir, Some(0))
        .await
        .expect("open ClipperJhinLibrary coordinator");

    // 1. Clean up any existing "Unknown" enemy labels / titles on earlier recovered Shorts.
    let existing = coordinator.list_clips(&ClipFilter::default()).expect("list_clips");
    let mut sniper_idx = 0usize;
    let part19_targets = [
        ("Syndra", vec![PlayTag::CurtainCall, PlayTag::Recovered], "Curtain Call Snipe — Drag Pit Combo vs Syndra"),
        ("Thresh", vec![PlayTag::CurtainCall, PlayTag::Recovered], "Curtain Call Flash Execute vs Thresh"),
        ("Ashe", vec![PlayTag::CurtainCall, PlayTag::Recovered], "Curtain Call 4th Shot Prediction vs Ashe"),
        ("Miss Fortune", vec![PlayTag::CurtainCall, PlayTag::Recovered], "Double Snipe Setup — Miss Fortune Execute"),
        ("Lux", vec![PlayTag::CurtainCall, PlayTag::Recovered], "Final Shot Through Fog — Curtain Call vs Lux"),
    ];
    for clip in &existing {
        if clip.raw_clip_path.contains("rec_324f5bb4") {
            let _ = coordinator.update_clip_metadata(
                &clip.id,
                Some("Caitlyn".to_string()),
                vec![PlayTag::Solo1v1, PlayTag::ClutchLowHp, PlayTag::Recovered],
                "Cait WANTED to 1v1?! — Low-HP Bot Duel".to_string(),
            );
            let _ = coordinator
                .apply_clip_template(&clip.id, jnr_types::EditTemplate::ClutchImpact, None, None, None, None)
                .await;
        } else if clip.raw_clip_path.contains("rec_c009c839") {
            let (enemy, tags, title) = &part19_targets[sniper_idx.min(part19_targets.len() - 1)];
            sniper_idx += 1;
            let _ = coordinator.update_clip_metadata(
                &clip.id,
                Some((*enemy).to_string()),
                tags.clone(),
                (*title).to_string(),
            );
        }
    }

    // 2. Download & recover 2 more diverse real @jnrgames1 Shorts (1v1 outplay vs Ezreal + Clutch chase outplay).
    for url in [
        "https://www.youtube.com/shorts/6i454cIe-1Y",
        "https://www.youtube.com/shorts/gKiPRJmPRf0",
    ] {
        let imported = coordinator
            .import_youtube_short(url, true)
            .await
            .unwrap_or_else(|e| panic!("import_youtube_short {url}: {e:#}"));
        println!("YOUTUBE_IMPORT url={url} batches={}", imported.len());
    }

    // 3. Run 1 High Noon Jhin simulated match to add native 1v1, <20% HP clutch, Curtain Call, and Multikill examples.
    let sim = coordinator
        .run_demo_match_simulation()
        .await
        .expect("run High Noon Jhin simulated match");
    println!("SIM_MATCH id={} clips={}", sim.match_id, sim.clips.len());

    // Ensure at least one clip uses CleanVertical so all 4 EditTemplates exist in DB.
    if let Some(last) = sim.clips.last() {
        let _ = coordinator
            .apply_clip_template(&last.id, jnr_types::EditTemplate::CleanVertical, None, None, None, None)
            .await;
    }

    let final_clips = coordinator.list_clips(&ClipFilter::default()).expect("final list_clips");
    println!("TOTAL_CLIPS={}", final_clips.len());
    assert!(final_clips.len() >= 10, "expected >= 10 diverse clips");
    assert!(
        final_clips.iter().any(|c| c.tags.contains(&PlayTag::Solo1v1))
            && final_clips.iter().any(|c| c.tags.contains(&PlayTag::ClutchLowHp))
            && final_clips.iter().any(|c| c.tags.contains(&PlayTag::Multikill))
            && final_clips.iter().any(|c| c.tags.contains(&PlayTag::CurtainCall)),
        "expected diverse play types in library"
    );
}

#[tokio::test]
#[ignore = "generates playable raw-to-short and studio-editor demos with @jnrgames1 audio"]
async fn generate_raw_and_editor_demos() {
    use jnr_media::{FfmpegSidecar, MediaRenderer, RenderShortOptions, StudioEditorEngine};
    use jnr_types::{
        EditTemplate, EditorAspectMode, EditorCaption, EditorCaptionPosition, EditorProject,
        EditorSegment, EditorSegmentFx, PanKeyframe,
    };
    use std::path::PathBuf;

    let demos_dir = PathBuf::from(
        "/Users/milos-dev/.gemini/antigravity/brain/6b2988e6-5b0e-4c13-af8c-a70a3c0a4312/demos",
    );
    let exports_dir = dirs::video_dir()
        .expect("video_dir")
        .join("ClipperJhinLibrary/exports");
    let raw_clip = demos_dir.join("demo_0_raw_gameplay.mp4");
    assert!(raw_clip.is_file(), "demo_0_raw_gameplay.mp4 missing");

    let track1 = PathBuf::from(
        "/Users/milos-dev/Movies/ClipperJhinLibrary/music/jnr_track_5_cait_1v1.mp3",
    );
    let track2 = PathBuf::from(
        "/Users/milos-dev/Movies/ClipperJhinLibrary/music/jnr_track_6_chasing_clutch.mp3",
    );
    assert!(track1.is_file() && track2.is_file(), "extracted music tracks missing");

    let sidecar = FfmpegSidecar::discover(None).expect("discover ffmpeg");

    // Demo 1: Raw 16:9 clip -> Auto-Edited Ready-to-Publish 9:16 Short (MediaRenderer)
    let demo1_out = demos_dir.join("demo_1_auto_ready_short.mp4");
    let dur1 = MediaRenderer::render_single_short(
        &sidecar,
        &raw_clip,
        &demo1_out,
        &RenderShortOptions {
            trim_start_sec: 0.0,
            trim_end_sec: 10.8,
            pan_keyframes: vec![
                PanKeyframe {
                    time_sec: 0.0,
                    center_x_norm: 0.5,
                },
                PanKeyframe {
                    time_sec: 5.5,
                    center_x_norm: 0.5,
                },
            ],
            is_curtain_call: true,
            watermark_enabled: true,
            preserve_original_audio: false,
            music_track_path: Some(track1),
            game_audio_volume: 0.0,
            music_audio_volume: 0.92,
            edit_template: EditTemplate::SniperPunch,
            ..Default::default()
        },
    )
    .await
    .expect("render demo 1 auto ready short");
    std::fs::copy(&demo1_out, exports_dir.join("demo_1_auto_ready_short.mp4"))
        .expect("copy demo 1 to exports");
    println!("DEMO_1={:?} dur={:.2}s", demo1_out, dur1);

    // Demo 2: Same Raw clip -> Edited through Studio Editor 3-segment timeline + clean opener title hook + Track 6
    let demo2_out = demos_dir.join("demo_2_studio_editor_short.mp4");
    let raw_src = raw_clip.to_string_lossy().to_string();
    let project = EditorProject {
        title: "Caitlyn 1v1 Studio Edit (@jnrgames1)".to_string(),
        segments: vec![
            EditorSegment {
                id: "seg-1".to_string(),
                clip_id: "demo-raw-caitlyn".to_string(),
                source_path: raw_src.clone(),
                in_sec: 0.2,
                out_sec: 3.8,
                speed: 1.0,
                fx: EditorSegmentFx::Vignette,
                pan_x_norm: 0.5,
            },
            EditorSegment {
                id: "seg-2".to_string(),
                clip_id: "demo-raw-caitlyn".to_string(),
                source_path: raw_src.clone(),
                in_sec: 3.8,
                out_sec: 7.4,
                speed: 0.85,
                fx: EditorSegmentFx::ZoomPunch,
                pan_x_norm: 0.5,
            },
            EditorSegment {
                id: "seg-3".to_string(),
                clip_id: "demo-raw-caitlyn".to_string(),
                source_path: raw_src,
                in_sec: 7.4,
                out_sec: 10.8,
                speed: 1.2,
                fx: EditorSegmentFx::FlashCut,
                pan_x_norm: 0.5,
            },
        ],
        captions: vec![EditorCaption {
            id: "cap-1".to_string(),
            text: "CAIT WANTED TO 1V1".to_string(),
            start_sec: 0.2,
            end_sec: 2.2,
            position: EditorCaptionPosition::Top,
        }],
        music_track_id: Some("jnr-track-chasing-clutch".to_string()),
        music_offset_sec: 1.8,
        audio_stream_index: None,
        game_audio_volume: 0.0,
        music_audio_volume: 0.92,
        fade_out_music: true,
        aspect_mode: EditorAspectMode::BlurBackdrop,
        watermark_enabled: true,
    };

    let work_dir = demos_dir.join(".tmp_render");
    let dur2 = StudioEditorEngine::render_editor_project(
        &sidecar,
        &project,
        Some(&track2),
        &demo2_out,
        &work_dir,
    )
    .await
    .expect("render demo 2 studio editor short");
    let _ = std::fs::remove_dir_all(&work_dir);
    std::fs::copy(&demo2_out, exports_dir.join("demo_2_studio_editor_short.mp4"))
        .expect("copy demo 2 to exports");
    println!("DEMO_2={:?} dur={:.2}s", demo2_out, dur2);
}
