use std::path::PathBuf;
use std::time::Duration;

use jnr_riot::{FlightFrame, FlightRecorder, RiotPoller, RiotSimulator};
use jnr_types::{PlayTag, RiotLifecycleEvent};
use serde_json::json;
use tokio::sync::mpsc;
use uuid::Uuid;

fn temp_test_dir(prefix: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("{prefix}-{}", Uuid::new_v4()));
    std::fs::create_dir_all(&dir).expect("create temp test dir");
    dir
}

#[tokio::test]
async fn demo_jhin_match_and_flight_log_replay() {
    let temp_dir = temp_test_dir("jnr-riot-demo");
    let flight_log_path = temp_dir.join("match_telemetry.jsonl");

    // 1. Start TLS simulator with scripted Jhin timeline
    let sim = RiotSimulator::start_demo_jhin_match(0, Duration::from_millis(60))
        .await
        .expect("start demo simulator");
    let base_url = sim.base_url();
    assert!(base_url.starts_with("https://127.0.0.1:"));

    let (tx, mut rx) = mpsc::channel::<RiotLifecycleEvent>(128);
    let poller = RiotPoller::new(
        base_url,
        Duration::from_millis(25),
        tx,
        Some(flight_log_path.clone()),
    )
    .expect("create RiotPoller");
    let bookmark_handle = poller.manual_bookmark_handle();
    let poller_handle = poller.spawn();

    let mut events = Vec::new();
    let mut triggered_bookmark = false;

    let collect_result = tokio::time::timeout(Duration::from_secs(10), async {
        while let Some(evt) = rx.recv().await {
            let is_end = matches!(evt, RiotLifecycleEvent::MatchEnded { .. });
            if !triggered_bookmark && matches!(evt, RiotLifecycleEvent::MatchStarted { .. }) {
                triggered_bookmark = true;
                bookmark_handle
                    .trigger()
                    .await
                    .expect("trigger manual bookmark");
            }
            events.push(evt);
            if is_end {
                break;
            }
        }
    })
    .await;

    assert!(
        collect_result.is_ok(),
        "timed out waiting for scripted demo match lifecycle events"
    );

    poller_handle.shutdown().await.expect("shutdown poller");
    sim.shutdown();

    // Verify MatchStarted
    let started = events
        .iter()
        .find_map(|e| match e {
            RiotLifecycleEvent::MatchStarted {
                match_id,
                active_player_name,
                champion_name,
                skin_id,
                skin_name,
            } => Some((
                match_id.clone(),
                active_player_name.clone(),
                champion_name.clone(),
                *skin_id,
                skin_name.clone(),
            )),
            _ => None,
        })
        .expect("expected MatchStarted event");
    assert!(!started.0.is_empty());
    assert_eq!(started.1, "JNR#EUW");
    assert_eq!(started.2, "Jhin");
    assert_eq!(started.3, Some(1));
    assert_eq!(started.4.as_deref(), Some("High Noon Jhin"));
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme(&started.2, started.3, started.4.as_deref(), None),
        jnr_types::OverlaySkinTheme::HighNoon
    );
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme("Jhin", Some(5), None, None),
        jnr_types::OverlaySkinTheme::DarkCosmic
    );
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme("Jhin", Some(2), None, None),
        jnr_types::OverlaySkinTheme::BloodMoon
    );
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme("Jhin", Some(4), None, None),
        jnr_types::OverlaySkinTheme::Project
    );
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme("Jhin", Some(14), None, None),
        jnr_types::OverlaySkinTheme::ShanHai
    );
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme("Jhin", Some(25), None, None),
        jnr_types::OverlaySkinTheme::Empyrean
    );
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme("Jhin", Some(36), None, None),
        jnr_types::OverlaySkinTheme::SoulFighter
    );
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme("Jhin", Some(37), None, None),
        jnr_types::OverlaySkinTheme::DarkCosmic
    );
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme("Jhin", Some(47), None, None),
        jnr_types::OverlaySkinTheme::Mythmaker
    );
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme("Jhin", Some(55), None, None),
        jnr_types::OverlaySkinTheme::BloodMoon
    );
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme("Jhin", Some(64), None, None),
        jnr_types::OverlaySkinTheme::BloodMoon
    );
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme("Jhin", Some(0), None, None),
        jnr_types::OverlaySkinTheme::Default
    );
    assert_eq!(
        jnr_riot::resolve_overlay_skin_theme("Jhin", Some(23), None, None),
        jnr_types::OverlaySkinTheme::Default
    );

    // Verify StatsUpdated
    assert!(
        events
            .iter()
            .any(|e| matches!(e, RiotLifecycleEvent::StatsUpdated { .. })),
        "expected at least one StatsUpdated event"
    );

    let candidates: Vec<_> = events
        .iter()
        .filter_map(|e| match e {
            RiotLifecycleEvent::CandidateDetected(c) => Some(c.clone()),
            _ => None,
        })
        .collect();

    // Verify Solo1v1 + ClutchLowHp vs Caitlyn
    let cait_clutch = candidates
        .iter()
        .find(|c| c.victim_champion.as_deref() == Some("Caitlyn"))
        .expect("expected Caitlyn solo kill candidate");
    assert!(cait_clutch.tags.contains(&PlayTag::Solo1v1));
    assert!(cait_clutch.tags.contains(&PlayTag::ClutchLowHp));
    assert!(
        cait_clutch.min_hp_pct_window < 0.20,
        "expected min_hp_pct_window < 0.20, got {}",
        cait_clutch.min_hp_pct_window
    );
    assert_eq!(cait_clutch.pre_roll_sec, 10.0);
    assert_eq!(cait_clutch.post_roll_sec, 2.0);
    assert!(!cait_clutch.is_fourth_kill_milestone);

    // Verify Ezreal kill + Multikill(2)
    assert!(
        candidates
            .iter()
            .any(|c| c.victim_champion.as_deref() == Some("Ezreal")),
        "expected Ezreal kill candidate"
    );
    let multikill = candidates
        .iter()
        .find(|c| c.tags.contains(&PlayTag::Multikill))
        .expect("expected Multikill candidate");
    assert_eq!(multikill.kill_streak, Some(2));

    // Verify 4th kill milestone
    assert!(
        candidates.iter().any(|c| c.is_fourth_kill_milestone),
        "expected 4th kill milestone candidate"
    );

    // Verify ManualBookmark
    assert!(
        candidates
            .iter()
            .any(|c| c.tags.contains(&PlayTag::ManualBookmark)),
        "expected ManualBookmark candidate"
    );

    // Verify MatchEnded { won: Some(true) }
    let ended_won = events.iter().find_map(|e| match e {
        RiotLifecycleEvent::MatchEnded { won, .. } => Some(*won),
        _ => None,
    });
    assert_eq!(ended_won, Some(Some(true)));

    // 2. Verify FlightRecorder wrote valid JSONL frames and replay them
    let frames = FlightRecorder::load_snapshots(&flight_log_path)
        .expect("load recorded flight snapshots");
    assert!(
        frames.len() >= 5,
        "expected multiple recorded frames, got {}",
        frames.len()
    );

    let replay_sim = RiotSimulator::start_from_flight_log(&flight_log_path, 0, 2.5)
        .await
        .expect("start flight log replay simulator");
    let (rtx, mut rrx) = mpsc::channel::<RiotLifecycleEvent>(128);
    let replay_poller = RiotPoller::new(
        replay_sim.base_url(),
        Duration::from_millis(20),
        rtx,
        None,
    )
    .expect("create replay RiotPoller");
    let replay_poller_handle = replay_poller.spawn();

    let mut replay_events = Vec::new();
    let replay_result = tokio::time::timeout(Duration::from_secs(10), async {
        while let Some(evt) = rrx.recv().await {
            let is_end = matches!(evt, RiotLifecycleEvent::MatchEnded { .. });
            replay_events.push(evt);
            if is_end {
                break;
            }
        }
    })
    .await;

    assert!(
        replay_result.is_ok(),
        "timed out waiting for flight log replay events"
    );

    replay_poller_handle
        .shutdown()
        .await
        .expect("shutdown replay poller");
    replay_sim.shutdown();

    let replay_candidates: Vec<_> = replay_events
        .iter()
        .filter_map(|e| match e {
            RiotLifecycleEvent::CandidateDetected(c) => Some(c.clone()),
            _ => None,
        })
        .collect();

    assert!(replay_candidates.iter().any(|c| {
        c.victim_champion.as_deref() == Some("Caitlyn")
            && c.tags.contains(&PlayTag::Solo1v1)
            && c.tags.contains(&PlayTag::ClutchLowHp)
    }));
    assert!(replay_candidates
        .iter()
        .any(|c| c.tags.contains(&PlayTag::Multikill)));
    assert_eq!(
        replay_events.iter().find_map(|e| match e {
            RiotLifecycleEvent::MatchEnded { won, .. } => Some(*won),
            _ => None,
        }),
        Some(Some(true))
    );

    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[tokio::test]
async fn objective_steal_and_offline_match_end_from_flight_log() {
    let temp_dir = temp_test_dir("jnr-riot-steal");
    let jsonl_path = temp_dir.join("steal_match.jsonl");

    let mut recorder = FlightRecorder::new(&jsonl_path).expect("create recorder");
    let frame1 = FlightFrame {
        recorded_at_ms: 1_000,
        game_time_sec: 1.0,
        payload: json!({
            "activePlayer": {
                "championStats": { "currentHealth": 1000.0, "maxHealth": 1000.0 },
                "riotId": "JNR#EUW",
                "riotIdGameName": "JNR",
                "summonerName": "JNR#EUW"
            },
            "allPlayers": [
                {
                    "championName": "Jhin",
                    "riotId": "JNR#EUW",
                    "riotIdGameName": "JNR",
                    "summonerName": "JNR#EUW",
                    "scores": { "kills": 0, "deaths": 0, "assists": 0 }
                }
            ],
            "events": {
                "Events": [
                    { "EventID": 0, "EventName": "GameStart", "EventTime": 0.0 }
                ]
            },
            "gameData": { "gameTime": 1.0 }
        }),
    };
    let frame2 = FlightFrame {
        recorded_at_ms: 1_100,
        game_time_sec: 120.0,
        payload: json!({
            "activePlayer": {
                "championStats": { "currentHealth": 800.0, "maxHealth": 1000.0 },
                "riotId": "JNR#EUW",
                "riotIdGameName": "JNR",
                "summonerName": "JNR#EUW"
            },
            "allPlayers": [
                {
                    "championName": "Jhin",
                    "riotId": "JNR#EUW",
                    "riotIdGameName": "JNR",
                    "summonerName": "JNR#EUW",
                    "scores": { "kills": 0, "deaths": 0, "assists": 0 }
                }
            ],
            "events": {
                "Events": [
                    { "EventID": 0, "EventName": "GameStart", "EventTime": 0.0 },
                    {
                        "EventID": 1,
                        "EventName": "DragonKill",
                        "EventTime": 120.0,
                        "KillerName": "JNR",
                        "DragonType": "Fire",
                        "Stolen": "True",
                        "Assisters": []
                    }
                ]
            },
            "gameData": { "gameTime": 120.0 }
        }),
    };
    recorder.append_frame(&frame1).expect("append frame1");
    recorder.append_frame(&frame2).expect("append frame2");

    let sim = RiotSimulator::start_from_flight_log(&jsonl_path, 0, 2.0)
        .await
        .expect("start steal replay");
    let (tx, mut rx) = mpsc::channel::<RiotLifecycleEvent>(64);
    let poller = RiotPoller::new(sim.base_url(), Duration::from_millis(20), tx, None)
        .expect("create poller")
        .with_offline_timeout(Duration::from_millis(250));
    let poller_handle = poller.spawn();

    let mut saw_steal = false;
    tokio::time::timeout(Duration::from_secs(5), async {
        while let Some(evt) = rx.recv().await {
            if let RiotLifecycleEvent::CandidateDetected(c) = evt {
                if c.tags.contains(&PlayTag::ObjectiveSteal) {
                    saw_steal = true;
                    break;
                }
            }
        }
    })
    .await
    .expect("wait for ObjectiveSteal");
    assert!(saw_steal);

    // Shut down simulator while match is active -> expect MatchEnded { won: None }
    sim.shutdown();

    let mut offline_end = None;
    tokio::time::timeout(Duration::from_secs(12), async {
        while let Some(evt) = rx.recv().await {
            if let RiotLifecycleEvent::MatchEnded { won, .. } = evt {
                offline_end = Some(won);
                break;
            }
        }
    })
    .await
    .expect("wait for offline MatchEnded");
    assert_eq!(offline_end, Some(None));

    poller_handle.shutdown().await.expect("shutdown poller");
    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn generates_youtube_stream_chapters_with_vod_offset() {
    let temp_dir = temp_test_dir("jnr-riot-chapters");
    let jsonl_path = temp_dir.join("stream_telemetry.jsonl");
    let mut recorder = FlightRecorder::new(&jsonl_path).expect("open flight recorder");

    let base_ms = 1_735_000_000_000_i64;
    let make_payload = |gt: f64, hp: f64, events: serde_json::Value| {
        json!({
            "activePlayer": {
                "championStats": { "currentHealth": hp, "maxHealth": 1000.0 },
                "riotId": "JNR#EUW",
                "riotIdGameName": "JNR",
                "summonerName": "JNR#EUW"
            },
            "allPlayers": [
                {
                    "championName": "Jhin",
                    "skinID": 1,
                    "skinName": "High Noon Jhin",
                    "riotId": "JNR#EUW",
                    "riotIdGameName": "JNR",
                    "summonerName": "JNR#EUW",
                    "scores": { "kills": 1, "deaths": 0, "assists": 0 }
                },
                {
                    "championName": "Caitlyn",
                    "summonerName": "CaitBot"
                }
            ],
            "events": { "Events": events },
            "gameData": { "gameTime": gt }
        })
    };

    recorder
        .append_frame(&FlightFrame {
            recorded_at_ms: base_ms,
            game_time_sec: 12.0,
            payload: make_payload(
                12.0,
                1000.0,
                json!([{ "EventID": 0, "EventName": "GameStart", "EventTime": 0.0 }]),
            ),
        })
        .expect("append start frame");
    recorder
        .append_frame(&FlightFrame {
            recorded_at_ms: base_ms + 95_000,
            game_time_sec: 107.0,
            payload: make_payload(
                107.0,
                180.0,
                json!([
                    {
                        "EventID": 1,
                        "EventName": "ChampionKill",
                        "EventTime": 107.0,
                        "KillerName": "JNR#EUW",
                        "VictimName": "CaitBot",
                        "Assisters": []
                    }
                ]),
            ),
        })
        .expect("append kill frame");
    recorder
        .append_frame(&FlightFrame {
            recorded_at_ms: base_ms + 160_000,
            game_time_sec: 172.0,
            payload: make_payload(
                172.0,
                950.0,
                json!([
                    {
                        "EventID": 2,
                        "EventName": "GameEnd",
                        "EventTime": 172.0,
                        "Result": "Win"
                    }
                ]),
            ),
        })
        .expect("append end frame");

    let (chapters, youtube_text, total_matches, total_highlights) =
        jnr_riot::generate_chapters_from_flight_log(&jsonl_path, 180.0)
            .expect("generate chapters from log");

    assert_eq!(total_matches, 1);
    assert_eq!(total_highlights, 1);
    assert!(chapters.len() >= 4, "expected Lobby + MatchStart + Kill + Victory");
    assert_eq!(chapters[0].timestamp_label, "00:00");
    assert!(chapters[0].title.contains("Lobby"));
    assert_eq!(chapters[1].timestamp_label, "03:00");
    assert!(chapters[1].title.contains("High Noon Jhin"));
    assert!(youtube_text.contains("Low-HP Clutch vs Caitlyn"));
    assert!(youtube_text.contains("Game 1 — Victory"));

    for win in chapters.windows(2) {
        assert!(
            win[1].offset_sec - win[0].offset_sec >= 10.0,
            "YouTube chapters must be spaced >= 10s apart"
        );
    }

    let _ = std::fs::remove_dir_all(&temp_dir);
}

#[test]
fn compact_flight_payload_strips_large_static_fields() {
    let raw = json!({
        "activePlayer": {
            "abilities": { "Q": { "displayName": "Dancing Grenade" } },
            "fullRunes": { "keystone": { "id": 8021 } },
            "championStats": {
                "currentHealth": 420.0,
                "maxHealth": 980.0,
                "attackDamage": 180.0,
                "armor": 55.0
            },
            "riotId": "JNR#EUW",
            "summonerName": "JNR#EUW"
        },
        "allPlayers": [
            {
                "championName": "Jhin",
                "skinID": 1,
                "skinName": "High Noon Jhin",
                "items": [{ "itemID": 6676 }],
                "runes": { "primaryRuneTree": {} },
                "scores": { "kills": 4, "deaths": 0, "assists": 2, "creepScore": 120 }
            }
        ],
        "events": {
            "Events": [{ "EventID": 0, "EventName": "GameStart", "EventTime": 0.0 }]
        },
        "gameData": { "gameTime": 12.5, "mapName": "Map11" }
    });

    let compact = jnr_riot::compact_flight_payload(&raw);
    assert!(compact["activePlayer"].get("abilities").is_none());
    assert!(compact["activePlayer"].get("fullRunes").is_none());
    assert!(compact["activePlayer"]["championStats"].get("attackDamage").is_none());
    assert_eq!(compact["activePlayer"]["championStats"]["currentHealth"], json!(420.0));
    assert!(compact["allPlayers"][0].get("items").is_none());
    assert_eq!(compact["allPlayers"][0]["skinName"], json!("High Noon Jhin"));
    assert_eq!(compact["allPlayers"][0]["scores"]["kills"], json!(4));
    assert_eq!(compact["gameData"]["gameTime"], json!(12.5));
    assert_eq!(compact["events"]["Events"].as_array().unwrap().len(), 1);
}

#[tokio::test]
async fn poller_ignores_loading_error_and_survives_brief_hitch() {
    use axum::{routing::get, Json, Router};
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::sync::Arc;

    let req_count = Arc::new(AtomicUsize::new(0));
    let count_clone = Arc::clone(&req_count);
    let app = Router::new().route(
        "/liveclientdata/allgamedata",
        get(move || {
            let n = count_clone.fetch_add(1, Ordering::SeqCst);
            async move {
                if n == 0 {
                    (
                        axum::http::StatusCode::OK,
                        Json(json!({
                            "activePlayer": { "error": "Spectator mode doesn't currently support this feature" },
                            "allPlayers": [],
                            "events": { "Events": [] },
                            "gameData": { "gameTime": 0.0 }
                        })),
                    )
                } else if n == 1 || n == 2 {
                    (
                        axum::http::StatusCode::OK,
                        Json(json!({
                            "activePlayer": {
                                "riotId": "JNR#EUW",
                                "championStats": { "currentHealth": 650.0, "maxHealth": 650.0 }
                            },
                            "allPlayers": [{
                                "championName": "Jhin",
                                "riotId": "JNR#EUW",
                                "scores": { "kills": 0, "deaths": 0, "assists": 0 }
                            }],
                            "events": { "Events": [{ "EventID": 0, "EventName": "GameStart", "EventTime": 0.0 }] },
                            "gameData": { "gameTime": 1.0 }
                        })),
                    )
                } else if n == 3 || n == 4 {
                    (
                        axum::http::StatusCode::SERVICE_UNAVAILABLE,
                        Json(json!({ "error": "hitch" })),
                    )
                } else {
                    (
                        axum::http::StatusCode::OK,
                        Json(json!({
                            "activePlayer": {
                                "riotId": "JNR#EUW",
                                "championStats": { "currentHealth": 640.0, "maxHealth": 650.0 }
                            },
                            "allPlayers": [{
                                "championName": "Jhin",
                                "riotId": "JNR#EUW",
                                "scores": { "kills": 1, "deaths": 0, "assists": 0 }
                            }],
                            "events": { "Events": [{ "EventID": 0, "EventName": "GameStart", "EventTime": 0.0 }] },
                            "gameData": { "gameTime": 4.0 }
                        })),
                    )
                }
            }
        }),
    );

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
        .await
        .expect("bind test server");
    let port = listener.local_addr().unwrap().port();
    let server_task = tokio::spawn(async move {
        let _ = axum::serve(listener, app).await;
    });

    let (tx, mut rx) = mpsc::channel::<RiotLifecycleEvent>(64);
    let mut poller = RiotPoller::new(
        format!("http://127.0.0.1:{port}"),
        Duration::from_millis(20),
        tx,
        None,
    )
    .expect("create poller");

    for _ in 0..6 {
        poller.poll_once().await.expect("poll_once");
    }

    let mut events = Vec::new();
    while let Ok(evt) = rx.try_recv() {
        events.push(evt);
    }

    let started: Vec<_> = events
        .iter()
        .filter_map(|e| match e {
            RiotLifecycleEvent::MatchStarted { champion_name, .. } => Some(champion_name.as_str()),
            _ => None,
        })
        .collect();
    assert_eq!(started, vec!["Jhin"], "loading error tick must not emit MatchStarted");
    assert!(
        !events.iter().any(|e| matches!(e, RiotLifecycleEvent::MatchEnded { .. })),
        "brief 2-tick hitch must not emit MatchEnded"
    );

    server_task.abort();
}
