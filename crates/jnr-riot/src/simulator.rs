use std::net::SocketAddr;
use std::path::Path;
use std::sync::{Arc, RwLock};
use std::time::Duration;

use anyhow::{bail, Context, Result};
use axum::extract::State;
use axum::routing::get;
use axum::{Json, Router};
use axum_server::tls_rustls::RustlsConfig;
use serde_json::{json, Value};
use tokio::sync::watch;

use crate::flight_recorder::{FlightFrame, FlightRecorder};

#[derive(Debug, Clone)]
struct SimState {
    current_payload: Arc<RwLock<Value>>,
}

#[derive(Debug)]
pub struct RiotSimulatorHandle {
    port: u16,
    server_handle: axum_server::Handle,
    stop_tx: watch::Sender<bool>,
}

impl RiotSimulatorHandle {
    pub fn port(&self) -> u16 {
        self.port
    }

    pub fn base_url(&self) -> String {
        format!("https://127.0.0.1:{}", self.port)
    }

    pub fn shutdown(&self) {
        let _ = self.stop_tx.send(true);
        self.server_handle.shutdown();
    }
}

impl Drop for RiotSimulatorHandle {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[derive(Debug, Clone, Copy)]
pub struct RiotSimulator;

impl RiotSimulator {
    pub async fn start_demo_jhin_match(
        port: u16,
        step_interval: Duration,
    ) -> Result<RiotSimulatorHandle> {
        let frames = build_demo_jhin_timeline();
        let initial_payload = frames
            .first()
            .map(|(_, p)| p.clone())
            .context("demo timeline unexpectedly empty")?;

        let (handle, current_payload, mut stop_rx) =
            start_https_server(port, initial_payload).await?;

        tokio::spawn(async move {
            for (_, payload) in frames.into_iter().skip(1) {
                tokio::select! {
                    _ = stop_rx.changed() => {
                        if *stop_rx.borrow() {
                            break;
                        }
                    }
                    _ = tokio::time::sleep(step_interval) => {
                        if let Ok(mut guard) = current_payload.write() {
                            *guard = payload;
                        }
                    }
                }
            }
        });

        Ok(handle)
    }

    pub async fn start_from_flight_log(
        jsonl_path: &Path,
        port: u16,
        speed_multiplier: f64,
    ) -> Result<RiotSimulatorHandle> {
        if !speed_multiplier.is_finite() || speed_multiplier <= 0.0 {
            bail!("speed_multiplier must be finite and > 0.0, got {speed_multiplier}");
        }

        let frames = FlightRecorder::load_snapshots(jsonl_path)?;
        if frames.is_empty() {
            bail!("flight log is empty: {}", jsonl_path.display());
        }

        let initial_payload = frames[0].payload.clone();
        let (handle, current_payload, mut stop_rx) =
            start_https_server(port, initial_payload).await?;

        tokio::spawn(async move {
            for window in frames.windows(2) {
                let prev = &window[0];
                let next = &window[1];
                let delay = compute_replay_delay(prev, next, speed_multiplier);

                tokio::select! {
                    _ = stop_rx.changed() => {
                        if *stop_rx.borrow() {
                            break;
                        }
                    }
                    _ = tokio::time::sleep(delay) => {
                        if let Ok(mut guard) = current_payload.write() {
                            *guard = next.payload.clone();
                        }
                    }
                }
            }
        });

        Ok(handle)
    }
}

async fn start_https_server(
    port: u16,
    initial_payload: Value,
) -> Result<(RiotSimulatorHandle, Arc<RwLock<Value>>, watch::Receiver<bool>)> {
    let _ = rustls::crypto::ring::default_provider().install_default();

    let cert = rcgen::generate_simple_self_signed(vec![
        "localhost".to_string(),
        "127.0.0.1".to_string(),
    ])
    .context("failed to generate self-signed TLS certificate")?;

    let cert_pem = cert.cert.pem();
    let key_pem = cert.key_pair.serialize_pem();
    let tls_config = RustlsConfig::from_pem(cert_pem.into_bytes(), key_pem.into_bytes())
        .await
        .context("failed to build rustls config from generated PEM")?;

    let current_payload = Arc::new(RwLock::new(initial_payload));
    let state = SimState {
        current_payload: Arc::clone(&current_payload),
    };

    let app = Router::new()
        .route("/liveclientdata/allgamedata", get(get_all_game_data))
        .with_state(state);

    let server_handle = axum_server::Handle::new();
    let bind_handle = server_handle.clone();
    let addr = SocketAddr::from(([127, 0, 0, 1], port));

    tokio::spawn(async move {
        let server = axum_server::bind_rustls(addr, tls_config)
            .handle(bind_handle)
            .serve(app.into_make_service());
        if let Err(err) = server.await {
            tracing::debug!("RiotSimulator server stopped: {err}");
        }
    });

    let actual_addr = server_handle
        .listening()
        .await
        .context("RiotSimulator failed to bind TLS socket")?;

    let (stop_tx, stop_rx) = watch::channel(false);
    let handle = RiotSimulatorHandle {
        port: actual_addr.port(),
        server_handle,
        stop_tx,
    };

    Ok((handle, current_payload, stop_rx))
}

async fn get_all_game_data(State(state): State<SimState>) -> Json<Value> {
    let payload = state
        .current_payload
        .read()
        .map(|guard| guard.clone())
        .unwrap_or_else(|_| json!({}));
    Json(payload)
}

fn compute_replay_delay(prev: &FlightFrame, next: &FlightFrame, speed_multiplier: f64) -> Duration {
    let wall_delta_ms = next.recorded_at_ms.saturating_sub(prev.recorded_at_ms);
    let base_ms = if wall_delta_ms > 0 {
        wall_delta_ms as f64
    } else {
        ((next.game_time_sec - prev.game_time_sec).max(0.01)) * 1000.0
    };
    let scaled_ms = (base_ms / speed_multiplier).max(1.0);
    Duration::from_secs_f64(scaled_ms / 1000.0)
}

fn build_demo_jhin_timeline() -> Vec<(f64, Value)> {
    let max_hp = 1500.0;
    let game_start = json!({
        "EventID": 0,
        "EventName": "GameStart",
        "EventTime": 0.0
    });
    let kill_1_cait = json!({
        "EventID": 1,
        "EventName": "ChampionKill",
        "EventTime": 6.0,
        "KillerName": "JNR",
        "VictimName": "CaitlynBot",
        "Assisters": []
    });
    let kill_2_lux = json!({
        "EventID": 2,
        "EventName": "ChampionKill",
        "EventTime": 12.5,
        "KillerName": "JNR",
        "VictimName": "LuxBot",
        "Assisters": ["NautilusSupp"]
    });
    let kill_3_ezreal = json!({
        "EventID": 3,
        "EventName": "ChampionKill",
        "EventTime": 15.0,
        "KillerName": "JNR",
        "VictimName": "EzrealBot#EUW",
        "Assisters": []
    });
    let multikill_double = json!({
        "EventID": 4,
        "EventName": "Multikill",
        "EventTime": 15.0,
        "KillerName": "JNR",
        "KillStreak": 2
    });
    let kill_4_thresh = json!({
        "EventID": 5,
        "EventName": "ChampionKill",
        "EventTime": 17.5,
        "KillerName": "JNR",
        "VictimName": "ThreshBot",
        "Assisters": []
    });
    let game_end = json!({
        "EventID": 6,
        "EventName": "GameEnd",
        "EventTime": 18.5,
        "Result": "Win"
    });

    let steps: Vec<(f64, f64, u32, Vec<Value>)> = vec![
        // t=0..2s: GameStart, full HP
        (0.5, 1.00, 0, vec![game_start.clone()]),
        (1.8, 1.00, 0, vec![game_start.clone()]),
        // t=3..7s: 1v1 duel vs Caitlyn, HP drops to 0.14, solo kill around t=6.0s
        (3.5, 0.55, 0, vec![game_start.clone()]),
        (4.5, 0.14, 0, vec![game_start.clone()]),
        (5.2, 0.14, 0, vec![game_start.clone()]),
        (
            6.0,
            0.16,
            1,
            vec![game_start.clone(), kill_1_cait.clone()],
        ),
        // t=10..18s: Curtain Call / Double Kill vs Ezreal + Multikill + 4th kill milestone -> Win
        (10.0, 0.90, 1, vec![game_start.clone(), kill_1_cait.clone()]),
        (
            12.5,
            0.95,
            2,
            vec![game_start.clone(), kill_1_cait.clone(), kill_2_lux.clone()],
        ),
        (
            15.0,
            0.88,
            3,
            vec![
                game_start.clone(),
                kill_1_cait.clone(),
                kill_2_lux.clone(),
                kill_3_ezreal.clone(),
                multikill_double.clone(),
            ],
        ),
        (
            17.5,
            0.84,
            4,
            vec![
                game_start.clone(),
                kill_1_cait.clone(),
                kill_2_lux.clone(),
                kill_3_ezreal.clone(),
                multikill_double.clone(),
                kill_4_thresh.clone(),
            ],
        ),
        (
            18.5,
            0.84,
            4,
            vec![
                game_start,
                kill_1_cait,
                kill_2_lux,
                kill_3_ezreal,
                multikill_double,
                kill_4_thresh,
                game_end,
            ],
        ),
    ];

    steps
        .into_iter()
        .map(|(game_time, hp_pct, kills, events)| {
            let payload = make_snapshot(game_time, hp_pct * max_hp, max_hp, kills, events);
            (game_time, payload)
        })
        .collect()
}

fn make_snapshot(
    game_time: f64,
    current_health: f64,
    max_health: f64,
    jhin_kills: u32,
    events: Vec<Value>,
) -> Value {
    let cait_deaths = u32::from(jhin_kills >= 1);
    let lux_deaths = u32::from(jhin_kills >= 2);
    let ezreal_deaths = u32::from(jhin_kills >= 3);
    let thresh_deaths = u32::from(jhin_kills >= 4);

    json!({
        "activePlayer": {
            "championStats": {
                "currentHealth": current_health,
                "maxHealth": max_health
            },
            "riotId": "JNR#EUW",
            "riotIdGameName": "JNR",
            "riotIdTagLine": "EUW",
            "summonerName": "JNR#EUW"
        },
        "allPlayers": [
            {
                "championName": "Jhin",
                "skinID": 1,
                "skinName": "High Noon Jhin",
                "rawSkinName": "game_character_skin_displayname_Jhin_1",
                "riotId": "JNR#EUW",
                "riotIdGameName": "JNR",
                "summonerName": "JNR#EUW",
                "team": "ORDER",
                "scores": {
                    "kills": jhin_kills,
                    "deaths": 0,
                    "assists": 0
                }
            },
            {
                "championName": "Caitlyn",
                "riotId": "CaitlynBot#EUW",
                "riotIdGameName": "CaitlynBot",
                "summonerName": "CaitlynBot#EUW",
                "team": "CHAOS",
                "scores": {
                    "kills": 0,
                    "deaths": cait_deaths,
                    "assists": 0
                }
            },
            {
                "championName": "Lux",
                "riotId": "LuxBot#EUW",
                "riotIdGameName": "LuxBot",
                "summonerName": "LuxBot#EUW",
                "team": "CHAOS",
                "scores": {
                    "kills": 0,
                    "deaths": lux_deaths,
                    "assists": 0
                }
            },
            {
                "championName": "Ezreal",
                "riotId": "EzrealBot#EUW",
                "riotIdGameName": "EzrealBot",
                "summonerName": "EzrealBot#EUW",
                "team": "CHAOS",
                "scores": {
                    "kills": 0,
                    "deaths": ezreal_deaths,
                    "assists": 0
                }
            },
            {
                "championName": "Thresh",
                "riotId": "ThreshBot#EUW",
                "riotIdGameName": "ThreshBot",
                "summonerName": "ThreshBot#EUW",
                "team": "CHAOS",
                "scores": {
                    "kills": 0,
                    "deaths": thresh_deaths,
                    "assists": 0
                }
            }
        ],
        "events": {
            "Events": events
        },
        "gameData": {
            "gameMode": "CLASSIC",
            "gameTime": game_time,
            "mapName": "Map11",
            "mapNumber": 11
        }
    })
}
