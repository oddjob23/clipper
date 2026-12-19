use std::collections::{HashSet, VecDeque};
use std::path::PathBuf;
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

use anyhow::{Context, Result};
use jnr_types::{CandidateEvent, OverlaySkinTheme, PlayTag, RiotLifecycleEvent};
use serde::Deserialize;
use serde_json::Value;
use thiserror::Error;
use tokio::sync::{mpsc, oneshot};
use tracing::{debug, warn};
use uuid::Uuid;

use crate::flight_recorder::FlightRecorder;

const HP_WINDOW_SEC: f64 = 12.0;
const CLUTCH_LOOKBACK_SEC: f64 = 10.0;
const CLUTCH_HP_THRESHOLD: f64 = 0.20;
const DEFAULT_PRE_ROLL_SEC: f64 = 10.0;
const DEFAULT_POST_ROLL_SEC: f64 = 2.0;
const REQUEST_TIMEOUT_MS: u64 = 2500;
const DEFAULT_OFFLINE_TIMEOUT: Duration = Duration::from_secs(12);
const MIN_OFFLINE_ERRORS: u32 = 2;

#[derive(Debug, Error)]
pub enum RiotPollerError {
    #[error("failed to build HTTP client: {0}")]
    ClientBuild(#[from] reqwest::Error),
    #[error("lifecycle channel closed")]
    ChannelClosed,
}

#[derive(Debug, Clone)]
struct SharedBookmarkContext {
    match_id: Option<String>,
    active_player_name: String,
    latest_game_time_sec: f64,
    match_start_wall: Option<Instant>,
    min_hp_pct_window: f64,
}

impl Default for SharedBookmarkContext {
    fn default() -> Self {
        Self {
            match_id: None,
            active_player_name: "Unknown".to_string(),
            latest_game_time_sec: 0.0,
            match_start_wall: None,
            min_hp_pct_window: 1.0,
        }
    }
}

#[derive(Debug, Clone)]
pub struct ManualBookmarkHandle {
    tx: mpsc::Sender<RiotLifecycleEvent>,
    shared: Arc<Mutex<SharedBookmarkContext>>,
}

impl ManualBookmarkHandle {
    pub async fn trigger(&self) -> Result<CandidateEvent> {
        let candidate = {
            let ctx = self
                .shared
                .lock()
                .map_err(|_| anyhow::anyhow!("bookmark context lock poisoned"))?;
            let match_id = ctx
                .match_id
                .clone()
                .unwrap_or_else(|| "manual-session".to_string());
            let recording_offset_sec = ctx
                .match_start_wall
                .map(|start| start.elapsed().as_secs_f64())
                .unwrap_or_else(|| ctx.latest_game_time_sec.max(0.0));

            CandidateEvent {
                id: Uuid::new_v4().to_string(),
                match_id,
                event_time_sec: ctx.latest_game_time_sec,
                recording_offset_sec,
                pre_roll_sec: DEFAULT_PRE_ROLL_SEC,
                post_roll_sec: DEFAULT_POST_ROLL_SEC,
                tags: vec![PlayTag::ManualBookmark],
                killer_name: ctx.active_player_name.clone(),
                victim_name: None,
                victim_champion: None,
                assisters: Vec::new(),
                kill_streak: None,
                min_hp_pct_window: ctx.min_hp_pct_window,
                is_fourth_kill_milestone: false,
            }
        };

        self.tx
            .send(RiotLifecycleEvent::CandidateDetected(candidate.clone()))
            .await
            .map_err(|_| RiotPollerError::ChannelClosed)?;

        Ok(candidate)
    }
}

#[derive(Debug)]
pub struct RiotPollerHandle {
    shutdown_tx: Option<oneshot::Sender<()>>,
    task: tokio::task::JoinHandle<Result<()>>,
    bookmark: ManualBookmarkHandle,
}

impl RiotPollerHandle {
    pub fn manual_bookmark_handle(&self) -> ManualBookmarkHandle {
        self.bookmark.clone()
    }

    pub async fn shutdown(mut self) -> Result<()> {
        if let Some(tx) = self.shutdown_tx.take() {
            let _ = tx.send(());
        }
        match self.task.await {
            Ok(res) => res,
            Err(err) => Err(anyhow::anyhow!("poller task panicked: {err}")),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum MatchPhase {
    Idle,
    Active,
    Ended,
}

#[derive(Debug)]
pub struct RiotPoller {
    base_url: String,
    poll_interval: Duration,
    client: reqwest::Client,
    tx: mpsc::Sender<RiotLifecycleEvent>,
    flight_recorder: Option<FlightRecorder>,
    shared: Arc<Mutex<SharedBookmarkContext>>,
    phase: MatchPhase,
    current_match_id: Option<String>,
    match_start_wall: Option<Instant>,
    hp_window: VecDeque<(f64, f64)>,
    seen_event_ids: HashSet<i64>,
    match_kill_count: u32,
    last_stats: Option<(u32, u32, u32)>,
    last_hp_pct: Option<f64>,
    last_game_time_sec: f64,
    consecutive_errors: u32,
    offline_since: Option<Instant>,
    offline_timeout: Duration,
}

impl RiotPoller {
    pub fn new(
        base_url: String,
        poll_interval: Duration,
        tx: mpsc::Sender<RiotLifecycleEvent>,
        flight_log_path: Option<PathBuf>,
    ) -> Result<Self> {
        let _ = rustls::crypto::ring::default_provider().install_default();

        let client = reqwest::Client::builder()
            .danger_accept_invalid_certs(true)
            .timeout(Duration::from_millis(REQUEST_TIMEOUT_MS))
            .build()
            .map_err(RiotPollerError::from)?;

        let flight_recorder = match flight_log_path {
            Some(path) => Some(FlightRecorder::new(path)?),
            None => None,
        };

        Ok(Self {
            base_url: base_url.trim_end_matches('/').to_string(),
            poll_interval,
            client,
            tx,
            flight_recorder,
            shared: Arc::new(Mutex::new(SharedBookmarkContext::default())),
            phase: MatchPhase::Idle,
            current_match_id: None,
            match_start_wall: None,
            hp_window: VecDeque::new(),
            seen_event_ids: HashSet::new(),
            match_kill_count: 0,
            last_stats: None,
            last_hp_pct: None,
            last_game_time_sec: 0.0,
            consecutive_errors: 0,
            offline_since: None,
            offline_timeout: DEFAULT_OFFLINE_TIMEOUT,
        })
    }

    pub fn with_offline_timeout(mut self, timeout: Duration) -> Self {
        self.offline_timeout = timeout;
        self
    }

    pub fn manual_bookmark_handle(&self) -> ManualBookmarkHandle {
        ManualBookmarkHandle {
            tx: self.tx.clone(),
            shared: Arc::clone(&self.shared),
        }
    }

    pub async fn trigger_manual_bookmark(&self) -> Result<CandidateEvent> {
        self.manual_bookmark_handle().trigger().await
    }

    pub fn spawn(mut self) -> RiotPollerHandle {
        let bookmark = self.manual_bookmark_handle();
        let (shutdown_tx, shutdown_rx) = oneshot::channel();
        let task = tokio::spawn(async move { self.run_until(shutdown_rx).await });
        RiotPollerHandle {
            shutdown_tx: Some(shutdown_tx),
            task,
            bookmark,
        }
    }

    pub async fn run(&mut self) -> Result<()> {
        let (_tx, rx) = oneshot::channel::<()>();
        self.run_until(rx).await
    }

    pub async fn run_until(&mut self, mut shutdown: oneshot::Receiver<()>) -> Result<()> {
        let mut interval = tokio::time::interval(self.poll_interval);
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);

        loop {
            tokio::select! {
                _ = &mut shutdown => {
                    debug!("RiotPoller received shutdown signal");
                    break;
                }
                _ = interval.tick() => {
                    if self.tx.is_closed() {
                        debug!("RiotPoller stopping because lifecycle channel closed");
                        break;
                    }
                    if let Err(err) = self.poll_once().await {
                        if matches!(err.downcast_ref::<RiotPollerError>(), Some(RiotPollerError::ChannelClosed)) {
                            break;
                        }
                        warn!("RiotPoller poll error: {err:#}");
                    }
                }
            }
        }

        Ok(())
    }

    pub async fn poll_once(&mut self) -> Result<()> {
        let poll_started = Instant::now();
        let url = format!("{}/liveclientdata/allgamedata", self.base_url);
        let response = match self.client.get(&url).send().await {
            Ok(resp) => resp,
            Err(err) => {
                self.handle_poll_failure(err.is_connect(), poll_started)
                    .await?;
                return Ok(());
            }
        };

        if !response.status().is_success() {
            let status = response.status();
            debug!("Riot endpoint returned non-success status: {status}");
            self.handle_poll_failure(false, poll_started).await?;
            return Ok(());
        }

        let payload: Value = match response.json().await {
            Ok(val) => val,
            Err(err) => {
                debug!("Failed to parse Riot payload JSON: {err}");
                self.handle_poll_failure(false, poll_started).await?;
                return Ok(());
            }
        };

        self.consecutive_errors = 0;
        self.offline_since = None;
        self.process_payload(payload).await
    }

    async fn handle_poll_failure(
        &mut self,
        _is_connect_error: bool,
        failure_started_at: Instant,
    ) -> Result<()> {
        self.consecutive_errors = self.consecutive_errors.saturating_add(1);
        let first_err_at = *self.offline_since.get_or_insert(failure_started_at);
        let sustained_offline = self.consecutive_errors >= MIN_OFFLINE_ERRORS
            && first_err_at.elapsed() >= self.offline_timeout;

        if self.phase == MatchPhase::Active && sustained_offline {
            if let Some(match_id) = self.current_match_id.take() {
                self.emit(RiotLifecycleEvent::MatchEnded {
                    match_id,
                    won: None,
                })
                .await?;
            }
            self.reset_match_state(MatchPhase::Idle);
        } else if self.phase == MatchPhase::Ended && sustained_offline {
            self.reset_match_state(MatchPhase::Idle);
        }

        Ok(())
    }

    async fn process_payload(&mut self, raw_payload: Value) -> Result<()> {
        let data: AllGameData = serde_json::from_value(raw_payload.clone())
            .context("failed to deserialize /liveclientdata/allgamedata")?;

        let game_time = data.game_data.game_time;

        // Detect a fresh match starting after a previous match ended
        if self.phase == MatchPhase::Ended && game_time + 1.0 < self.last_game_time_sec {
            self.reset_match_state(MatchPhase::Idle);
        }

        if self.phase == MatchPhase::Ended {
            self.last_game_time_sec = game_time;
            return Ok(());
        }

        if let Some(ref err_msg) = data.active_player.error {
            debug!(error = %err_msg, game_time, "ignoring transient activePlayer.error during loading");
            return Ok(());
        }

        let active_info = resolve_active_player(&data);
        if self.phase == MatchPhase::Idle
            && active_info.champion_name == "Unknown"
            && data.all_players.is_empty()
        {
            debug!(game_time, "waiting for player roster before emitting MatchStarted");
            return Ok(());
        }
        let events = &data.events.events;
        let has_new_events = events
            .iter()
            .any(|evt| !self.seen_event_ids.contains(&evt.event_id));

        if let Some(recorder) = self.flight_recorder.as_mut() {
            if let Err(err) = recorder.record_if_needed(game_time, has_new_events, &raw_payload) {
                warn!("FlightRecorder failed to write snapshot: {err:#}");
            }
        }

        // Start match when GameStart appears or game becomes active
        if self.phase == MatchPhase::Idle {
            let match_id = format!("match-{}", Uuid::new_v4());
            let now = Instant::now();
            self.phase = MatchPhase::Active;
            self.current_match_id = Some(match_id.clone());
            self.match_start_wall = Some(now);
            self.last_game_time_sec = game_time;

            {
                if let Ok(mut ctx) = self.shared.lock() {
                    ctx.match_id = Some(match_id.clone());
                    ctx.active_player_name = active_info.display_name.clone();
                    ctx.latest_game_time_sec = game_time;
                    ctx.match_start_wall = Some(now);
                    ctx.min_hp_pct_window = active_info.current_hp_pct;
                }
            }

            self.emit(RiotLifecycleEvent::MatchStarted {
                match_id,
                active_player_name: active_info.display_name.clone(),
                champion_name: active_info.champion_name.clone(),
                skin_id: active_info.skin_id,
                skin_name: active_info.skin_name.clone(),
            })
            .await?;
        }

        // Update 12-second rolling HP window
        self.hp_window
            .push_back((game_time, active_info.current_hp_pct));
        while let Some(&(ts, _)) = self.hp_window.front() {
            if ts < game_time - HP_WINDOW_SEC {
                self.hp_window.pop_front();
            } else {
                break;
            }
        }
        self.last_game_time_sec = game_time;

        let rolling_min_hp = self
            .hp_window
            .iter()
            .map(|&(_, hp)| hp)
            .fold(active_info.current_hp_pct, f64::min);

        if let Ok(mut ctx) = self.shared.lock() {
            ctx.active_player_name = active_info.display_name.clone();
            ctx.latest_game_time_sec = game_time;
            ctx.min_hp_pct_window = rolling_min_hp;
        }

        // Emit StatsUpdated when KDA or HP changed
        let current_stats = (active_info.kills, active_info.deaths, active_info.assists);
        let hp_changed = self
            .last_hp_pct
            .map_or(true, |prev| (prev - active_info.current_hp_pct).abs() > 0.001);
        if self.last_stats != Some(current_stats) || hp_changed {
            self.last_stats = Some(current_stats);
            self.last_hp_pct = Some(active_info.current_hp_pct);
            self.emit(RiotLifecycleEvent::StatsUpdated {
                kills: active_info.kills,
                deaths: active_info.deaths,
                assists: active_info.assists,
                current_hp_pct: active_info.current_hp_pct,
            })
            .await?;
        }

        // Process unseen events in chronological order
        let mut sorted_events: Vec<&GameEvent> = events
            .iter()
            .filter(|e| !self.seen_event_ids.contains(&e.event_id))
            .collect();
        sorted_events.sort_by_key(|e| e.event_id);

        for event in sorted_events {
            self.seen_event_ids.insert(event.event_id);
            self.handle_event(event, &active_info, &data.all_players)
                .await?;
            if self.phase == MatchPhase::Ended {
                break;
            }
        }

        Ok(())
    }

    async fn handle_event(
        &mut self,
        event: &GameEvent,
        active_info: &ActivePlayerInfo,
        all_players: &[PlayerEntry],
    ) -> Result<()> {
        let match_id = match self.current_match_id.clone() {
            Some(id) => id,
            None => return Ok(()),
        };

        match event.event_name.as_str() {
            "GameStart" => {
                // MatchStarted already emitted when entering Active phase.
            }
            "ChampionKill" => {
                let Some(killer) = event.killer_name.as_deref() else {
                    return Ok(());
                };
                if !matches_active_player(killer, active_info) {
                    return Ok(());
                }

                self.match_kill_count = self.match_kill_count.saturating_add(1);
                let is_fourth_kill_milestone =
                    self.match_kill_count > 0 && self.match_kill_count % 4 == 0;

                let min_hp_pct_window = self.min_hp_in_window(
                    event.event_time,
                    active_info.current_hp_pct,
                );

                let mut tags = Vec::new();
                if event.assisters.is_empty() {
                    tags.push(PlayTag::Solo1v1);
                }
                if min_hp_pct_window < CLUTCH_HP_THRESHOLD {
                    tags.push(PlayTag::ClutchLowHp);
                }

                let victim_champion = event
                    .victim_name
                    .as_deref()
                    .and_then(|v| resolve_victim_champion(v, all_players));

                let candidate = CandidateEvent {
                    id: Uuid::new_v4().to_string(),
                    match_id,
                    event_time_sec: event.event_time,
                    recording_offset_sec: self.compute_recording_offset(event.event_time),
                    pre_roll_sec: DEFAULT_PRE_ROLL_SEC,
                    post_roll_sec: DEFAULT_POST_ROLL_SEC,
                    tags,
                    killer_name: killer.to_string(),
                    victim_name: event.victim_name.clone(),
                    victim_champion,
                    assisters: event.assisters.clone(),
                    kill_streak: None,
                    min_hp_pct_window,
                    is_fourth_kill_milestone,
                };
                self.emit(RiotLifecycleEvent::CandidateDetected(candidate))
                    .await?;
            }
            "Multikill" => {
                let Some(killer) = event.killer_name.as_deref() else {
                    return Ok(());
                };
                if !matches_active_player(killer, active_info) {
                    return Ok(());
                }
                let Some(streak) = event.kill_streak else {
                    return Ok(());
                };
                if streak < 2 {
                    return Ok(());
                }

                let min_hp_pct_window = self.min_hp_in_window(
                    event.event_time,
                    active_info.current_hp_pct,
                );

                let candidate = CandidateEvent {
                    id: Uuid::new_v4().to_string(),
                    match_id,
                    event_time_sec: event.event_time,
                    recording_offset_sec: self.compute_recording_offset(event.event_time),
                    pre_roll_sec: DEFAULT_PRE_ROLL_SEC,
                    post_roll_sec: DEFAULT_POST_ROLL_SEC,
                    tags: vec![PlayTag::Multikill],
                    killer_name: killer.to_string(),
                    victim_name: None,
                    victim_champion: None,
                    assisters: Vec::new(),
                    kill_streak: Some(streak),
                    min_hp_pct_window,
                    is_fourth_kill_milestone: streak == 4,
                };
                self.emit(RiotLifecycleEvent::CandidateDetected(candidate))
                    .await?;
            }
            "DragonKill" | "BaronKill" => {
                let Some(killer) = event.killer_name.as_deref() else {
                    return Ok(());
                };
                if !matches_active_player(killer, active_info) || !is_stolen(event.stolen.as_ref())
                {
                    return Ok(());
                }

                let min_hp_pct_window = self.min_hp_in_window(
                    event.event_time,
                    active_info.current_hp_pct,
                );

                let candidate = CandidateEvent {
                    id: Uuid::new_v4().to_string(),
                    match_id,
                    event_time_sec: event.event_time,
                    recording_offset_sec: self.compute_recording_offset(event.event_time),
                    pre_roll_sec: DEFAULT_PRE_ROLL_SEC,
                    post_roll_sec: DEFAULT_POST_ROLL_SEC,
                    tags: vec![PlayTag::ObjectiveSteal],
                    killer_name: killer.to_string(),
                    victim_name: None,
                    victim_champion: None,
                    assisters: event.assisters.clone(),
                    kill_streak: None,
                    min_hp_pct_window,
                    is_fourth_kill_milestone: false,
                };
                self.emit(RiotLifecycleEvent::CandidateDetected(candidate))
                    .await?;
            }
            "GameEnd" => {
                let won = match event.result.as_deref() {
                    Some(res) if res.eq_ignore_ascii_case("Win") => Some(true),
                    Some(res) if res.eq_ignore_ascii_case("Lose") => Some(false),
                    _ => None,
                };
                self.emit(RiotLifecycleEvent::MatchEnded { match_id, won })
                    .await?;
                self.reset_match_state(MatchPhase::Ended);
            }
            _ => {}
        }

        Ok(())
    }

    fn min_hp_in_window(&self, event_time_sec: f64, fallback_hp: f64) -> f64 {
        let lower_bound = event_time_sec - CLUTCH_LOOKBACK_SEC;
        let upper_bound = event_time_sec + 1.0;

        let mut min_hp: Option<f64> = None;
        for &(ts, hp) in &self.hp_window {
            if ts >= lower_bound && ts <= upper_bound {
                min_hp = Some(min_hp.map_or(hp, |curr| curr.min(hp)));
            }
        }

        if let Some(val) = min_hp {
            return val;
        }

        let mut fallback_window_min: Option<f64> = None;
        for &(ts, hp) in &self.hp_window {
            if ts >= lower_bound {
                fallback_window_min = Some(fallback_window_min.map_or(hp, |curr| curr.min(hp)));
            }
        }

        fallback_window_min.unwrap_or(fallback_hp)
    }

    fn compute_recording_offset(&self, event_time_sec: f64) -> f64 {
        self.match_start_wall
            .map(|start| start.elapsed().as_secs_f64())
            .unwrap_or_else(|| event_time_sec.max(0.0))
    }

    fn reset_match_state(&mut self, next_phase: MatchPhase) {
        self.phase = next_phase;
        self.current_match_id = None;
        self.match_start_wall = None;
        self.hp_window.clear();
        self.seen_event_ids.clear();
        self.match_kill_count = 0;
        self.last_stats = None;
        self.last_hp_pct = None;
        self.consecutive_errors = 0;
        self.offline_since = None;

        if let Ok(mut ctx) = self.shared.lock() {
            ctx.match_id = None;
            ctx.match_start_wall = None;
        }
    }

    async fn emit(&self, event: RiotLifecycleEvent) -> Result<()> {
        self.tx
            .send(event)
            .await
            .map_err(|_| RiotPollerError::ChannelClosed)?;
        Ok(())
    }
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct AllGameData {
    #[serde(default)]
    active_player: ActivePlayerData,
    #[serde(default)]
    all_players: Vec<PlayerEntry>,
    #[serde(default)]
    events: EventsContainer,
    #[serde(default)]
    game_data: GameData,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActivePlayerData {
    #[serde(default)]
    error: Option<String>,
    #[serde(default)]
    summoner_name: Option<String>,
    #[serde(default)]
    riot_id: Option<String>,
    #[serde(default)]
    riot_id_game_name: Option<String>,
    #[serde(default)]
    champion_stats: ChampionStats,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChampionStats {
    #[serde(default)]
    current_health: f64,
    #[serde(default)]
    max_health: f64,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlayerEntry {
    #[serde(default)]
    champion_name: String,
    #[serde(rename = "skinID", default)]
    skin_id: Option<u32>,
    #[serde(default)]
    skin_name: Option<String>,
    #[serde(default)]
    raw_skin_name: Option<String>,
    #[serde(default)]
    summoner_name: Option<String>,
    #[serde(default)]
    riot_id: Option<String>,
    #[serde(default)]
    riot_id_game_name: Option<String>,
    #[serde(default)]
    scores: PlayerScores,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlayerScores {
    #[serde(default)]
    kills: u32,
    #[serde(default)]
    deaths: u32,
    #[serde(default)]
    assists: u32,
}

#[derive(Debug, Default, Deserialize)]
struct EventsContainer {
    #[serde(rename = "Events", default)]
    events: Vec<GameEvent>,
}

#[derive(Debug, Deserialize)]
struct GameEvent {
    #[serde(rename = "EventID", default)]
    event_id: i64,
    #[serde(rename = "EventName", default)]
    event_name: String,
    #[serde(rename = "EventTime", default)]
    event_time: f64,
    #[serde(rename = "KillerName", default)]
    killer_name: Option<String>,
    #[serde(rename = "VictimName", default)]
    victim_name: Option<String>,
    #[serde(rename = "Assisters", default)]
    assisters: Vec<String>,
    #[serde(rename = "KillStreak", default)]
    kill_streak: Option<u32>,
    #[serde(rename = "Stolen", default)]
    stolen: Option<Value>,
    #[serde(rename = "Result", default)]
    result: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GameData {
    #[serde(default)]
    game_time: f64,
}

#[derive(Debug)]
struct ActivePlayerInfo {
    display_name: String,
    champion_name: String,
    skin_id: Option<u32>,
    skin_name: Option<String>,
    candidate_names: Vec<String>,
    kills: u32,
    deaths: u32,
    assists: u32,
    current_hp_pct: f64,
}

fn push_unique_name(list: &mut Vec<String>, value: Option<&str>) {
    if let Some(raw) = value {
        let trimmed = raw.trim();
        if !trimmed.is_empty() && !list.iter().any(|existing| existing == trimmed) {
            list.push(trimmed.to_string());
        }
        if let Some((prefix, _)) = trimmed.split_once('#') {
            let prefix = prefix.trim();
            if !prefix.is_empty() && !list.iter().any(|existing| existing == prefix) {
                list.push(prefix.to_string());
            }
        }
    }
}

fn player_matches_any_name(player: &PlayerEntry, names: &[String]) -> bool {
    let player_names = [
        player.summoner_name.as_deref(),
        player.riot_id_game_name.as_deref(),
        player.riot_id.as_deref(),
    ];

    for p_name in player_names.into_iter().flatten() {
        let trimmed = p_name.trim();
        if trimmed.is_empty() {
            continue;
        }
        if names.iter().any(|n| n == trimmed) {
            return true;
        }
        if let Some((prefix, _)) = trimmed.split_once('#') {
            if names.iter().any(|n| n == prefix.trim()) {
                return true;
            }
        }
    }
    false
}

fn resolve_active_player(data: &AllGameData) -> ActivePlayerInfo {
    let mut candidate_names = Vec::new();
    push_unique_name(&mut candidate_names, data.active_player.summoner_name.as_deref());
    push_unique_name(
        &mut candidate_names,
        data.active_player.riot_id_game_name.as_deref(),
    );
    push_unique_name(&mut candidate_names, data.active_player.riot_id.as_deref());

    let matched_player = data
        .all_players
        .iter()
        .find(|p| player_matches_any_name(p, &candidate_names));

    if let Some(player) = matched_player {
        push_unique_name(&mut candidate_names, player.summoner_name.as_deref());
        push_unique_name(&mut candidate_names, player.riot_id_game_name.as_deref());
        push_unique_name(&mut candidate_names, player.riot_id.as_deref());
    }

    let display_name = data
        .active_player
        .summoner_name
        .as_deref()
        .filter(|s| !s.trim().is_empty())
        .or_else(|| {
            data.active_player
                .riot_id
                .as_deref()
                .filter(|s| !s.trim().is_empty())
        })
        .or_else(|| {
            data.active_player
                .riot_id_game_name
                .as_deref()
                .filter(|s| !s.trim().is_empty())
        })
        .or_else(|| candidate_names.first().map(String::as_str))
        .unwrap_or("Unknown")
        .to_string();

    let champion_name = matched_player
        .map(|p| p.champion_name.clone())
        .filter(|s| !s.trim().is_empty())
        .unwrap_or_else(|| "Unknown".to_string());

    let skin_id = matched_player.and_then(|p| p.skin_id.or_else(|| parse_skin_id_from_raw(p.raw_skin_name.as_deref())));
    let skin_name = matched_player
        .and_then(|p| p.skin_name.clone())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    let (kills, deaths, assists) = matched_player
        .map(|p| (p.scores.kills, p.scores.deaths, p.scores.assists))
        .unwrap_or((0, 0, 0));

    let max_health = data.active_player.champion_stats.max_health;
    let current_health = data.active_player.champion_stats.current_health;
    let current_hp_pct = if max_health > 0.0 {
        (current_health / max_health).clamp(0.0, 1.0)
    } else {
        1.0
    };

    ActivePlayerInfo {
        display_name,
        champion_name,
        skin_id,
        skin_name,
        candidate_names,
        kills,
        deaths,
        assists,
        current_hp_pct,
    }
}

fn parse_skin_id_from_raw(raw_skin_name: Option<&str>) -> Option<u32> {
    let raw = raw_skin_name?.trim();
    raw.rsplit('_').next()?.parse::<u32>().ok()
}

/// Maps Riot Live Client `skinName` / `rawSkinName` / `skinID` to a synced OBS overlay theme.
/// Supports all 14 Jhin Data Dragon skin indices (`0` Base, `1` High Noon, `2` Blood Moon,
/// `3` SKT T1, `4` PROJECT, `5` Dark Cosmic, `14` Shan Hai Scrolls, `23` DWG, `25` Empyrean,
/// `36` Soul Fighter, `37` Dark Cosmic Erasure, `47` Mythmaker, `55` Arcana, `64` Broken Covenant)
/// and universal skin-line keyword matching across any champion.
pub fn resolve_overlay_skin_theme(
    champion_name: &str,
    skin_id: Option<u32>,
    skin_name: Option<&str>,
    raw_skin_name: Option<&str>,
) -> OverlaySkinTheme {
    if let Some(name) = skin_name {
        let lower = name.to_ascii_lowercase();
        if lower.contains("shan hai") {
            return OverlaySkinTheme::ShanHai;
        }
        if lower.contains("empyrean") {
            return OverlaySkinTheme::Empyrean;
        }
        if lower.contains("soul fighter") {
            return OverlaySkinTheme::SoulFighter;
        }
        if lower.contains("mythmaker") {
            return OverlaySkinTheme::Mythmaker;
        }
        if lower.contains("high noon") {
            return OverlaySkinTheme::HighNoon;
        }
        if lower.contains("dark cosmic")
            || lower.contains("cosmic")
            || lower.contains("dark star")
            || lower.contains("erasure")
        {
            return OverlaySkinTheme::DarkCosmic;
        }
        if lower.contains("blood moon")
            || lower.contains("arcana")
            || lower.contains("broken covenant")
            || lower.contains("skt")
        {
            return OverlaySkinTheme::BloodMoon;
        }
        if lower.contains("project") || lower.contains("pulsefire") || lower.contains("cyber") {
            return OverlaySkinTheme::Project;
        }
    }

    let resolved_id = skin_id.or_else(|| parse_skin_id_from_raw(raw_skin_name));
    if champion_name.eq_ignore_ascii_case("Jhin") {
        match resolved_id {
            Some(1) => return OverlaySkinTheme::HighNoon,
            Some(2 | 3 | 55 | 64) => return OverlaySkinTheme::BloodMoon,
            Some(4) => return OverlaySkinTheme::Project,
            Some(5 | 37) => return OverlaySkinTheme::DarkCosmic,
            Some(14) => return OverlaySkinTheme::ShanHai,
            Some(25) => return OverlaySkinTheme::Empyrean,
            Some(36) => return OverlaySkinTheme::SoulFighter,
            Some(47) => return OverlaySkinTheme::Mythmaker,
            _ => {}
        }
    }

    OverlaySkinTheme::Default
}

fn matches_active_player(name: &str, active: &ActivePlayerInfo) -> bool {
    let trimmed = name.trim();
    if trimmed.is_empty() {
        return false;
    }
    if active.candidate_names.iter().any(|n| n == trimmed) {
        return true;
    }
    if let Some((prefix, _)) = trimmed.split_once('#') {
        return active.candidate_names.iter().any(|n| n == prefix.trim());
    }
    false
}

fn resolve_victim_champion(victim_name: &str, all_players: &[PlayerEntry]) -> Option<String> {
    let trimmed = victim_name.trim();
    if trimmed.is_empty() {
        return None;
    }
    let mut names = Vec::new();
    push_unique_name(&mut names, Some(trimmed));

    all_players
        .iter()
        .find(|p| player_matches_any_name(p, &names))
        .map(|p| p.champion_name.clone())
        .filter(|c| !c.trim().is_empty())
}

fn is_stolen(stolen: Option<&Value>) -> bool {
    match stolen {
        Some(Value::String(s)) => s.trim().eq_ignore_ascii_case("true"),
        Some(Value::Bool(b)) => *b,
        _ => false,
    }
}
