use std::time::Duration;

use futures_util::StreamExt;
use jnr_storage::{new_overlay_alert, OverlayServer, StorageDb};
use jnr_types::{
    AppSettings, ClipFilter, ClipRecord, MontageRecord, MusicTrack, OverlayState, PanKeyframe,
    PlayTag,
};
use reqwest::header::{CACHE_CONTROL, CONTENT_RANGE, CONTENT_TYPE, RANGE};
use reqwest::StatusCode;
use tempfile::tempdir;
use tokio::time::timeout;
use tokio_tungstenite::tungstenite::Message as WsMessage;

fn sample_clip(
    id: &str,
    match_id: &str,
    created_at: &str,
    tags: Vec<PlayTag>,
    enemy_champion: Option<&str>,
    is_recovered: bool,
) -> ClipRecord {
    ClipRecord {
        id: id.to_string(),
        match_id: match_id.to_string(),
        created_at: created_at.to_string(),
        tags,
        enemy_champion: enemy_champion.map(str::to_string),
        kill_streak: Some(4),
        min_hp_pct: 42.5,
        raw_clip_path: format!("/tmp/{id}_raw.mp4"),
        rendered_short_path: None,
        rendered_media_url: None,
        raw_media_url: Some(format!("http://127.0.0.1:3844/media/{id}_raw.mp4")),
        thumbnail_url: None,
        duration_sec: 14.0,
        trim_start_sec: 1.0,
        trim_end_sec: 13.0,
        pan_keyframes: vec![
            PanKeyframe {
                time_sec: 0.0,
                center_x_norm: 0.5,
            },
            PanKeyframe {
                time_sec: 6.0,
                center_x_norm: 0.62,
            },
        ],
        suggested_title: "FOURTH SHOT CURTAIN CALL SNIPE!".to_string(),
        suggested_hashtags: "#LeagueOfLegends #Jhin #Shorts".to_string(),
        used_in_short: false,
        used_in_montage_id: None,
        is_recovered_from_short: is_recovered,
        preserve_original_audio: false,
        edit_template: Default::default(),
    }
}

#[test]
fn sqlite_crud_filtering_montage_marking_and_sniper_part_increment() {
    let dir = tempdir().expect("tempdir");
    let db_path = dir.path().join("nested").join("clipper.db");
    let db = StorageDb::open(&db_path).expect("open StorageDb");

    // Default settings start at part 20 and increment 20 -> 21.
    let initial_settings = db.get_settings().expect("get default settings");
    assert_eq!(initial_settings.next_sniper_part_number, 20);

    let incremented = db
        .increment_sniper_part_number()
        .expect("increment_sniper_part_number");
    assert_eq!(incremented, 21);

    let after_increment = db.get_settings().expect("get settings after increment");
    assert_eq!(after_increment.next_sniper_part_number, 21);

    let custom_settings = AppSettings {
        overlay_port: 3999,
        watermark_enabled: false,
        ..after_increment
    };
    db.save_settings(&custom_settings).expect("save_settings");
    let loaded_settings = db.get_settings().expect("get saved settings");
    assert_eq!(loaded_settings, custom_settings);

    // Match lifecycle
    db.record_match_start("match-101", Some("/tmp/flight_101.jsonl"))
        .expect("record_match_start");
    db.record_match_end("match-101", Some(true))
        .expect("record_match_end");
    let match_rec = db
        .get_match("match-101")
        .expect("get_match")
        .expect("match exists");
    assert_eq!(match_rec.won, Some(true));
    assert_eq!(
        match_rec.flight_log_path.as_deref(),
        Some("/tmp/flight_101.jsonl")
    );

    // Clips CRUD + filtering
    let clip_a = sample_clip(
        "clip-a",
        "match-101",
        "2026-12-17T10:00:00Z",
        vec![PlayTag::CurtainCall],
        Some("Lux"),
        false,
    );
    let clip_b = sample_clip(
        "clip-b",
        "match-101",
        "2026-12-17T10:05:00Z",
        vec![PlayTag::CurtainCall, PlayTag::Recovered],
        Some("Jinx"),
        true,
    );
    let clip_c = sample_clip(
        "clip-c",
        "match-101",
        "2026-12-17T10:10:00Z",
        vec![PlayTag::Recovered, PlayTag::ClutchLowHp],
        Some("Lux"),
        true,
    );

    db.upsert_clip(&clip_a).expect("upsert clip_a");
    db.upsert_clip(&clip_b).expect("upsert clip_b");
    db.upsert_clip(&clip_c).expect("upsert clip_c");

    let fetched_b = db
        .get_clip("clip-b")
        .expect("get_clip")
        .expect("clip-b present");
    assert_eq!(fetched_b, clip_b);

    // Update trim
    db.update_clip_trim(
        "clip-a",
        2.5,
        11.5,
        Some("/tmp/clip-a_short.mp4"),
        Some("http://127.0.0.1:3844/media/clip-a_short.mp4"),
        9.0,
    )
    .expect("update_clip_trim");
    let trimmed_a = db
        .get_clip("clip-a")
        .expect("get trimmed clip")
        .expect("clip-a exists");
    assert!((trimmed_a.trim_start_sec - 2.5).abs() < f64::EPSILON);
    assert!((trimmed_a.trim_end_sec - 11.5).abs() < f64::EPSILON);
    assert!((trimmed_a.duration_sec - 9.0).abs() < f64::EPSILON);
    assert_eq!(
        trimmed_a.rendered_short_path.as_deref(),
        Some("/tmp/clip-a_short.mp4")
    );

    // Filter by PlayTag::Recovered
    let recovered = db
        .list_clips(&ClipFilter {
            tag: Some(PlayTag::Recovered),
            enemy_champion: None,
            unused_only: false,
        })
        .expect("list recovered clips");
    assert_eq!(recovered.len(), 2);
    assert!(recovered.iter().all(|c| c.tags.contains(&PlayTag::Recovered)));

    // Filter by enemy_champion (case-insensitive substring) + PlayTag::Recovered
    let recovered_lux = db
        .list_clips(&ClipFilter {
            tag: Some(PlayTag::Recovered),
            enemy_champion: Some("lu".to_string()),
            unused_only: false,
        })
        .expect("list recovered lux clips via substring");
    assert_eq!(recovered_lux.len(), 1);
    assert_eq!(recovered_lux[0].id, "clip-c");

    // Thumbnail, preserve_original_audio, delete_clip, delete_montage
    db.update_clip_thumbnail("clip-b", "http://127.0.0.1:3844/media/thumbs/custom.png")
        .expect("update_clip_thumbnail");
    db.update_clip_preserve_audio("clip-b", false)
        .expect("update_clip_preserve_audio");
    let updated_b = db.get_clip("clip-b").expect("get_clip").expect("clip-b");
    assert_eq!(
        updated_b.thumbnail_url.as_deref(),
        Some("http://127.0.0.1:3844/media/thumbs/custom.png")
    );
    assert!(!updated_b.preserve_original_audio);

    let clip_to_del = ClipRecord {
        id: "clip-temp-delete".to_string(),
        ..clip_b.clone()
    };
    db.upsert_clip(&clip_to_del).expect("upsert temp clip");
    let deleted_clip = db
        .delete_clip("clip-temp-delete")
        .expect("delete_clip")
        .expect("deleted clip present");
    assert_eq!(deleted_clip.id, "clip-temp-delete");
    assert!(db.get_clip("clip-temp-delete").expect("get deleted").is_none());

    // Music tracks & Montage marking
    let track = MusicTrack {
        id: "track-1".to_string(),
        name: "Jhin Requiem Violin".to_string(),
        file_path: "/tmp/music/requiem.mp3".to_string(),
        media_url: Some("http://127.0.0.1:3844/media/music/requiem.mp3".to_string()),
        category: "dramatic".to_string(),
        duration_sec: 48.0,
        beat_drop_offset_sec: 4.0,
    };
    db.upsert_music_track(&track).expect("upsert_music_track");
    let fetched_track = db
        .get_music_track("track-1")
        .expect("get_music_track")
        .expect("track-1 present");
    assert_eq!(fetched_track, track);
    let tracks = db.list_music_tracks().expect("list_music_tracks");
    assert_eq!(tracks, vec![track.clone()]);

    let temp_track = MusicTrack {
        id: "track-temp-delete".to_string(),
        name: "Temporary Track".to_string(),
        file_path: "/tmp/music/temp.mp3".to_string(),
        media_url: Some("http://127.0.0.1:3844/media/music/temp.mp3".to_string()),
        category: "Phonk".to_string(),
        duration_sec: 15.0,
        beat_drop_offset_sec: 2.5,
    };
    db.upsert_music_track(&temp_track)
        .expect("upsert temp track");
    let deleted_track = db
        .delete_music_track("track-temp-delete")
        .expect("delete_music_track")
        .expect("deleted track returned");
    assert_eq!(deleted_track.id, "track-temp-delete");
    assert!(
        db.get_music_track("track-temp-delete")
            .expect("get deleted track")
            .is_none(),
        "deleted track must not remain in DB"
    );

    let montage = MontageRecord {
        id: "montage-21".to_string(),
        part_number: 21,
        title: "Jhin Sniper Plays Until I Miss Part 21".to_string(),
        hashtags: "#Jhin #CurtainCall #Shorts".to_string(),
        clip_ids: vec!["clip-a".to_string(), "clip-c".to_string()],
        music_track_id: Some("track-1".to_string()),
        output_path: "/tmp/montage_21.mp4".to_string(),
        media_url: Some("http://127.0.0.1:3844/media/montage_21.mp4".to_string()),
        duration_sec: 28.4,
        created_at: "2026-12-17T11:00:00Z".to_string(),
    };
    db.insert_montage(&montage).expect("insert_montage");
    db.mark_clips_used_in_montage(&montage.clip_ids, &montage.id)
        .expect("mark_clips_used_in_montage");

    let montages = db.list_montages().expect("list_montages");
    assert_eq!(montages, vec![montage]);

    // unused_only should now exclude clip-a and clip-c, leaving only clip-b
    let unused = db
        .list_clips(&ClipFilter {
            tag: None,
            enemy_champion: None,
            unused_only: true,
        })
        .expect("list unused clips");
    assert_eq!(unused.len(), 1);
    assert_eq!(unused[0].id, "clip-b");
}

#[tokio::test]
async fn overlay_server_html_state_websocket_and_media_byte_range() {
    let media_dir = tempdir().expect("tempdir");
    let sample_bytes: Vec<u8> = (0..2048).map(|i| (i % 251) as u8).collect();
    std::fs::write(media_dir.path().join("sample.mp4"), &sample_bytes).expect("write sample.mp4");

    let initial_state = OverlayState {
        in_active_match: false,
        riot_connected: true,
        obs_connected: true,
        obs_recording: false,
        active_champion: "Jhin".to_string(),
        active_skin_id: None,
        active_skin_name: None,
        overlay_theme: Default::default(),
        session_wins: 2,
        session_losses: 1,
        current_kills: 4,
        current_deaths: 0,
        current_assists: 4,
        curtain_call_snipes_today: 3,
        show_minimap_cover: true,
        queue_reel_urls: vec!["/media/sample.mp4".to_string()],
        last_alert: None,
        ..OverlayState::default()
    };

    let handle = OverlayServer::start(0, media_dir.path(), initial_state.clone())
        .await
        .expect("start OverlayServer");
    assert_ne!(handle.port(), 0);
    assert_eq!(
        handle.media_url_for("sample.mp4"),
        format!("http://127.0.0.1:{}/media/sample.mp4", handle.port())
    );

    let client = reqwest::Client::builder()
        .no_proxy()
        .build()
        .expect("reqwest client");

    // 1. GET /overlay returns 200 OK HTML with all OBS source features
    let overlay_resp = client
        .get(handle.overlay_url())
        .send()
        .await
        .expect("GET /overlay");
    assert_eq!(overlay_resp.status(), StatusCode::OK);
    let html = overlay_resp.text().await.expect("overlay html body");
    assert!(html.contains("background: transparent"));
    assert!(!html.contains("JHIN OTP"));
    assert!(!html.contains("dot-riot"));
    assert!(!html.contains("dot-obs"));
    assert!(!html.contains(">CLIPS<"));
    assert!(!html.contains("id=\"reel-counter\""));
    assert!(html.contains(">HIGHLIGHTS<"));
    assert!(html.contains("/overlay-assets/hud-emblem.png"));
    assert!(html.contains("/overlay-assets/alert-crest.png"));
    assert!(html.contains("/overlay-assets/minimap-shield.png"));
    assert!(html.contains("id=\"hud-emblem-img\""));
    assert!(html.contains("id=\"minimap-bg\""));
    assert!(html.contains("id=\"instant-replay\""));
    assert!(html.contains("id=\"instant-replay-video\""));
    assert!(html.contains("[data-theme=\"high_noon\"]"));
    assert!(html.contains("[data-theme=\"dark_cosmic\"]"));
    assert!(html.contains("[data-theme=\"blood_moon\"]"));
    assert!(html.contains("[data-theme=\"project\"]"));
    assert!(html.contains("[data-theme=\"shan_hai\"]"));
    assert!(html.contains("[data-theme=\"empyrean\"]"));
    assert!(html.contains("[data-theme=\"soul_fighter\"]"));
    assert!(html.contains("[data-theme=\"mythmaker\"]"));
    assert!(!html.contains("IV — FOUR!"));
    assert!(html.contains("In carnage, I bloom."));
    assert!(html.contains("scene-stinger"));
    assert!(html.contains("The stage is set."));
    assert!(html.contains("last_played_skin_theme"));
    assert!(html.contains("@jnrgames1"));
    assert!(html.contains("QUEUE HIGHLIGHTS REEL"));
    assert!(html.contains("tabular-nums"));

    // 1b. Embedded PNG overlay assets return 200 OK, image/png, Cache-Control, and valid PNG bytes
    const PNG_MAGIC: &[u8; 8] = b"\x89PNG\r\n\x1a\n";
    for asset_path in [
        "/overlay-assets/hud-emblem.png",
        "/overlay-assets/alert-crest.png",
        "/overlay-assets/minimap-shield.png",
        "/overlay-assets/themes/high_noon-emblem.png",
        "/overlay-assets/themes/high_noon-shield.png",
        "/overlay-assets/themes/dark_cosmic-emblem.png",
        "/overlay-assets/themes/dark_cosmic-shield.png",
        "/overlay-assets/themes/blood_moon-emblem.png",
        "/overlay-assets/themes/blood_moon-shield.png",
        "/overlay-assets/themes/project-emblem.png",
        "/overlay-assets/themes/project-shield.png",
        "/overlay-assets/themes/shan_hai-emblem.png",
        "/overlay-assets/themes/shan_hai-shield.png",
        "/overlay-assets/themes/empyrean-emblem.png",
        "/overlay-assets/themes/empyrean-shield.png",
        "/overlay-assets/themes/soul_fighter-emblem.png",
        "/overlay-assets/themes/soul_fighter-shield.png",
        "/overlay-assets/themes/mythmaker-emblem.png",
        "/overlay-assets/themes/mythmaker-shield.png",
    ] {
        let asset_resp = client
            .get(format!("{}{}", handle.base_url(), asset_path))
            .send()
            .await
            .unwrap_or_else(|e| panic!("GET {asset_path}: {e}"));
        assert_eq!(asset_resp.status(), StatusCode::OK, "{asset_path} status");
        assert_eq!(
            asset_resp
                .headers()
                .get(CONTENT_TYPE)
                .and_then(|v| v.to_str().ok()),
            Some("image/png"),
            "{asset_path} Content-Type"
        );
        assert_eq!(
            asset_resp
                .headers()
                .get(CACHE_CONTROL)
                .and_then(|v| v.to_str().ok()),
            Some("public, max-age=3600"),
            "{asset_path} Cache-Control"
        );
        let bytes = asset_resp.bytes().await.expect("asset PNG bytes");
        assert!(bytes.len() > PNG_MAGIC.len(), "{asset_path} non-empty");
        assert_eq!(
            &bytes[..PNG_MAGIC.len()],
            PNG_MAGIC,
            "{asset_path} PNG magic header"
        );
    }

    // 2. GET /api/state returns JSON OverlayState
    let state_resp = client
        .get(format!("{}/api/state", handle.base_url()))
        .send()
        .await
        .expect("GET /api/state");
    assert_eq!(state_resp.status(), StatusCode::OK);
    let fetched_state: OverlayState = state_resp.json().await.expect("parse OverlayState");
    assert_eq!(fetched_state, initial_state);

    // 3. WebSocket /ws sends initial state + live pushed updates
    let ws_url = format!("ws://127.0.0.1:{}/ws", handle.port());
    let (mut ws_stream, _) = tokio_tungstenite::connect_async(&ws_url)
        .await
        .expect("connect /ws");

    let first_msg = timeout(Duration::from_secs(3), ws_stream.next())
        .await
        .expect("ws initial timeout")
        .expect("ws stream open")
        .expect("ws text frame");
    let WsMessage::Text(first_text) = first_msg else {
        panic!("expected text frame for initial state");
    };
    let ws_initial: OverlayState = serde_json::from_str(&first_text).expect("parse ws initial");
    assert_eq!(ws_initial, initial_state);

    // Push state update + alert + HUD/Queue visibility flags
    handle.update_state(|s| {
        s.in_active_match = true;
        s.curtain_call_snipes_today = 4;
        s.show_hud_pill = false;
        s.show_queue_reel = false;
    });
    let hidden_state: OverlayState = client
        .get(format!("{}/api/state", handle.base_url()))
        .send()
        .await
        .expect("GET /api/state hidden flags")
        .json()
        .await
        .expect("parse hidden OverlayState");
    assert!(!hidden_state.show_hud_pill);
    assert!(!hidden_state.show_queue_reel);
    let alert = new_overlay_alert("curtain_call", "IV — FOUR!", "CURTAIN CALL SNIPE ON LUX");
    handle.push_alert(alert.clone());

    // Read until we observe the updated state with the alert
    let mut observed_alert = false;
    for _ in 0..4 {
        let msg = timeout(Duration::from_secs(3), ws_stream.next())
            .await
            .expect("ws update timeout")
            .expect("ws stream open")
            .expect("ws frame");
        if let WsMessage::Text(text) = msg {
            let updated: OverlayState = serde_json::from_str(&text).expect("parse ws update");
            if updated.last_alert.as_ref().map(|a| &a.id) == Some(&alert.id) {
                assert!(updated.in_active_match);
                assert_eq!(updated.curtain_call_snipes_today, 4);
                observed_alert = true;
                break;
            }
        }
    }
    assert!(observed_alert, "did not observe pushed alert over /ws");

    // 4. GET /media/sample.mp4 with Range: bytes=0-511 returns 206 Partial Content
    let media_resp = client
        .get(handle.media_url_for("sample.mp4"))
        .header(RANGE, "bytes=0-511")
        .send()
        .await
        .expect("GET /media/sample.mp4");
    assert_eq!(media_resp.status(), StatusCode::PARTIAL_CONTENT);
    let content_range = media_resp
        .headers()
        .get(CONTENT_RANGE)
        .expect("Content-Range header")
        .to_str()
        .expect("valid header string")
        .to_string();
    assert_eq!(content_range, "bytes 0-511/2048");

    let chunk = media_resp.bytes().await.expect("partial body bytes");
    assert_eq!(chunk.len(), 512);
    assert_eq!(chunk.as_ref(), &sample_bytes[0..512]);

    handle.shutdown_and_wait().await;
}
