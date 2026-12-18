use std::collections::{HashMap, HashSet};
use std::path::Path;

use anyhow::Result;
use jnr_types::{OverlaySkinTheme, StreamChapter};
use serde::Deserialize;
use serde_json::Value;

use crate::flight_recorder::{FlightFrame, FlightRecorder};
use crate::poller::resolve_overlay_skin_theme;

const MIN_YOUTUBE_CHAPTER_GAP_SEC: f64 = 10.0;

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct TelemetryPayload {
    #[serde(default)]
    active_player: ActivePlayerSnap,
    #[serde(default)]
    all_players: Vec<PlayerSnap>,
    #[serde(default)]
    events: EventsSnap,
    #[serde(default)]
    game_data: GameDataSnap,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ActivePlayerSnap {
    #[serde(default)]
    summoner_name: Option<String>,
    #[serde(default)]
    riot_id: Option<String>,
    #[serde(default)]
    riot_id_game_name: Option<String>,
    #[serde(default)]
    champion_stats: ChampStatsSnap,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct ChampStatsSnap {
    #[serde(default)]
    current_health: f64,
    #[serde(default)]
    max_health: f64,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct PlayerSnap {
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
}

#[derive(Debug, Default, Deserialize)]
struct EventsSnap {
    #[serde(rename = "Events", default)]
    events: Vec<EventSnap>,
}

#[derive(Debug, Deserialize)]
struct EventSnap {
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
    #[serde(rename = "DragonType", default)]
    dragon_type: Option<String>,
    #[serde(rename = "Result", default)]
    result: Option<String>,
}

#[derive(Debug, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct GameDataSnap {
    #[serde(default)]
    game_time: f64,
}

#[derive(Debug, Clone)]
struct CandidateChapter {
    offset_sec: f64,
    title: String,
    kind: String,
    priority: u8,
}

/// Formats VOD elapsed seconds as YouTube chapter syntax (`MM:SS` under 1h, `H:MM:SS` at 1h+).
pub fn format_youtube_timestamp(offset_sec: f64) -> String {
    let total = offset_sec.max(0.0).round() as u64;
    let hours = total / 3600;
    let mins = (total % 3600) / 60;
    let secs = total % 60;
    if hours > 0 {
        format!("{hours}:{mins:02}:{secs:02}")
    } else {
        format!("{mins:02}:{secs:02}")
    }
}

/// Generates chronological YouTube Stream Chapters from an in-memory sequence of Riot telemetry frames.
/// Returns `(chapters, total_matches, total_highlights)`.
pub fn generate_chapters_from_frames(
    frames: &[FlightFrame],
    vod_offset_sec: f64,
) -> (Vec<StreamChapter>, usize, usize) {
    if frames.is_empty() {
        return (Vec::new(), 0, 0);
    }

    let base_offset = vod_offset_sec.max(0.0);
    let mut parsed: Vec<(&FlightFrame, TelemetryPayload)> = Vec::with_capacity(frames.len());
    for frame in frames {
        if let Ok(payload) = serde_json::from_value::<TelemetryPayload>(frame.payload.clone()) {
            parsed.push((frame, payload));
        }
    }
    if parsed.is_empty() {
        return (Vec::new(), 0, 0);
    }

    let matches = split_into_match_slices(&parsed);
    let total_matches = matches.len();
    let first_recorded_ms = parsed[0].0.recorded_at_ms;
    let mut sim_cursor_sec = base_offset;
    let mut candidates: Vec<CandidateChapter> = Vec::new();

    if base_offset >= MIN_YOUTUBE_CHAPTER_GAP_SEC {
        candidates.push(CandidateChapter {
            offset_sec: 0.0,
            title: "Stream Start — Lobby".to_string(),
            kind: "lobby".to_string(),
            priority: 10,
        });
    }

    for (match_idx, slice) in matches.iter().enumerate() {
        let match_num = match_idx + 1;
        let first_frame = slice[0].0;
        let last_frame = slice[slice.len() - 1].0;
        let wall_span_sec =
            ((last_frame.recorded_at_ms - first_recorded_ms).max(0) as f64) / 1000.0;
        let match_wall_dur_sec =
            ((last_frame.recorded_at_ms - first_frame.recorded_at_ms).max(0) as f64) / 1000.0;
        let min_gt = slice
            .iter()
            .map(|(f, p)| resolved_game_time(f, p))
            .fold(f64::INFINITY, f64::min);
        let max_gt = slice
            .iter()
            .map(|(f, p)| resolved_game_time(f, p))
            .fold(0.0_f64, f64::max);
        let game_span_sec = (max_gt - min_gt).max(1.0);
        let is_real_time = total_matches == 1
            && match_wall_dur_sec >= 0.5 * game_span_sec
            || (total_matches > 1 && match_wall_dur_sec >= 0.5 * game_span_sec);

        let match_start_offset = if is_real_time {
            let match_rel = ((first_frame.recorded_at_ms - first_recorded_ms).max(0) as f64) / 1000.0;
            if match_idx == 0 {
                base_offset
            } else {
                base_offset + match_rel
            }
        } else {
            sim_cursor_sec
        };

        let _ = wall_span_sec;

        let to_vod_offset = |frame: &FlightFrame, event_game_time: f64| -> f64 {
            if is_real_time {
                let rel_wall =
                    ((frame.recorded_at_ms - first_recorded_ms).max(0) as f64) / 1000.0;
                base_offset + rel_wall
            } else {
                match_start_offset + (event_game_time - min_gt).max(0.0)
            }
        };

        let (_, first_payload) = &slice[0];
        let hero_label = format_hero_skin_label(first_payload);
        candidates.push(CandidateChapter {
            offset_sec: match_start_offset,
            title: format!("Game {match_num} — {hero_label}"),
            kind: "match_start".to_string(),
            priority: 10,
        });

        let mut seen_events: HashSet<i64> = HashSet::new();
        let mut kill_counter: u32 = 0;
        let mut hp_history: Vec<(f64, f64)> = Vec::new();
        let mut match_end_added = false;
        let mut kill_event_offsets: HashMap<i64, CandidateChapter> = HashMap::new();

        for (frame, payload) in slice.iter() {
            let gt = resolved_game_time(frame, payload);
            let hp_pct = active_hp_pct(payload);
            hp_history.push((gt, hp_pct));

            let active_names = collect_active_names(payload);

            for ev in &payload.events.events {
                if !seen_events.insert(ev.event_id) {
                    continue;
                }
                let ev_vod_offset = to_vod_offset(frame, ev.event_time.max(gt));
                let name = ev.event_name.as_str();

                if name.eq_ignore_ascii_case("ChampionKill")
                    && ev
                        .killer_name
                        .as_deref()
                        .is_some_and(|k| matches_name_list(k, &active_names))
                {
                    kill_counter += 1;
                    let enemy = ev
                        .victim_name
                        .as_deref()
                        .and_then(|v| resolve_victim_champ(v, &payload.all_players))
                        .or_else(|| ev.victim_name.clone())
                        .unwrap_or_else(|| "Enemy".to_string());
                    let min_hp = min_hp_near(&hp_history, ev.event_time, hp_pct);
                    let is_fourth = kill_counter % 4 == 0;
                    let is_clutch = min_hp <= 0.25;
                    let is_solo = ev.assisters.is_empty();

                    let (title, kind, priority) = if is_fourth {
                        (
                            format!("4th-Shot Curtain Call vs {enemy}"),
                            "highlight".to_string(),
                            7,
                        )
                    } else if is_clutch {
                        (
                            format!("Low-HP Clutch vs {enemy} ({}% HP)", (min_hp * 100.0).round() as u32),
                            "highlight".to_string(),
                            6,
                        )
                    } else if is_solo {
                        (
                            format!("1v1 Outplay vs {enemy}"),
                            "highlight".to_string(),
                            5,
                        )
                    } else {
                        (
                            format!("Highlight Kill vs {enemy}"),
                            "highlight".to_string(),
                            4,
                        )
                    };

                    kill_event_offsets.insert(
                        ev.event_id,
                        CandidateChapter {
                            offset_sec: ev_vod_offset,
                            title,
                            kind,
                            priority,
                        },
                    );
                } else if name.eq_ignore_ascii_case("Multikill")
                    && ev
                        .killer_name
                        .as_deref()
                        .is_some_and(|k| matches_name_list(k, &active_names))
                {
                    let streak = ev.kill_streak.unwrap_or(2);
                    if streak >= 2 {
                        let label = match streak {
                            2 => "Double Kill",
                            3 => "Triple Kill",
                            4 => "Quadra Kill",
                            _ => "Pentakill",
                        };
                        candidates.push(CandidateChapter {
                            offset_sec: ev_vod_offset,
                            title: format!("{label} Highlight"),
                            kind: "multikill".to_string(),
                            priority: 9,
                        });
                    }
                } else if (name.eq_ignore_ascii_case("DragonKill")
                    || name.eq_ignore_ascii_case("BaronKill")
                    || name.eq_ignore_ascii_case("HeraldKill")
                    || name.eq_ignore_ascii_case("HordeKill"))
                    && is_stolen_flag(ev.stolen.as_ref())
                    && ev
                        .killer_name
                        .as_deref()
                        .is_some_and(|k| matches_name_list(k, &active_names))
                {
                    let obj = if let Some(dragon) = ev.dragon_type.as_deref() {
                        format!("{dragon} Drake Steal")
                    } else if name.eq_ignore_ascii_case("BaronKill") {
                        "Baron Steal".to_string()
                    } else {
                        "Objective Steal".to_string()
                    };
                    candidates.push(CandidateChapter {
                        offset_sec: ev_vod_offset,
                        title: obj,
                        kind: "objective_steal".to_string(),
                        priority: 9,
                    });
                } else if name.eq_ignore_ascii_case("GameEnd") && !match_end_added {
                    match_end_added = true;
                    let outcome = match ev.result.as_deref().map(str::trim) {
                        Some(r) if r.eq_ignore_ascii_case("win") => "Victory",
                        Some(r) if !r.is_empty() => "Defeat",
                        _ => "Match End",
                    };
                    candidates.push(CandidateChapter {
                        offset_sec: ev_vod_offset,
                        title: format!("Game {match_num} — {outcome}"),
                        kind: "match_end".to_string(),
                        priority: 8,
                    });
                }
            }
        }

        candidates.extend(kill_event_offsets.into_values());

        if !is_real_time {
            sim_cursor_sec = match_start_offset + game_span_sec + 25.0;
        }
    }

    candidates.sort_by(|a, b| {
        a.offset_sec
            .total_cmp(&b.offset_sec)
            .then_with(|| b.priority.cmp(&a.priority))
    });

    if let Some(first) = candidates.first_mut() {
        first.offset_sec = 0.0;
    }

    let mut filtered: Vec<CandidateChapter> = Vec::with_capacity(candidates.len());
    for cand in candidates {
        if let Some(prev) = filtered.last_mut() {
            if cand.offset_sec - prev.offset_sec < MIN_YOUTUBE_CHAPTER_GAP_SEC {
                // Keep higher priority chapter within YouTube's 10-second minimum spacing rule.
                if cand.priority > prev.priority && prev.offset_sec > 0.0 {
                    *prev = cand;
                }
                continue;
            }
        }
        filtered.push(cand);
    }

    let total_highlights = filtered
        .iter()
        .filter(|c| {
            matches!(
                c.kind.as_str(),
                "highlight" | "multikill" | "objective_steal"
            )
        })
        .count();

    let chapters = filtered
        .into_iter()
        .map(|c| {
            let rounded = if (c.offset_sec - 0.0).abs() < 0.01 {
                0.0
            } else {
                (c.offset_sec * 10.0).round() / 10.0
            };
            StreamChapter {
                offset_sec: rounded,
                timestamp_label: format_youtube_timestamp(rounded),
                title: c.title,
                kind: c.kind,
            }
        })
        .collect();

    (chapters, total_matches, total_highlights)
}

/// Reads a `.jsonl` flight log from disk and returns YouTube chapters + ready-to-paste description text.
pub fn generate_chapters_from_flight_log(
    jsonl_path: &Path,
    vod_offset_sec: f64,
) -> Result<(Vec<StreamChapter>, String, usize, usize)> {
    let frames = FlightRecorder::load_snapshots(jsonl_path)?;
    let (chapters, total_matches, total_highlights) =
        generate_chapters_from_frames(&frames, vod_offset_sec);
    let youtube_text = format_youtube_chapters_text(&chapters);
    Ok((chapters, youtube_text, total_matches, total_highlights))
}

pub fn format_youtube_chapters_text(chapters: &[StreamChapter]) -> String {
    chapters
        .iter()
        .map(|c| format!("{} {}", c.timestamp_label, c.title))
        .collect::<Vec<_>>()
        .join("\n")
}

fn split_into_match_slices<'a>(
    parsed: &'a [(&'a FlightFrame, TelemetryPayload)],
) -> Vec<&'a [(&'a FlightFrame, TelemetryPayload)]> {
    let mut slices = Vec::new();
    let mut start = 0usize;
    let mut prev_gt = resolved_game_time(parsed[0].0, &parsed[0].1);
    let mut saw_game_end = has_game_end(&parsed[0].1);

    for i in 1..parsed.len() {
        let gt = resolved_game_time(parsed[i].0, &parsed[i].1);
        let ended = has_game_end(&parsed[i].1);
        let game_reset = gt + 15.0 < prev_gt || (saw_game_end && !ended);
        if game_reset {
            slices.push(&parsed[start..i]);
            start = i;
        }
        prev_gt = gt;
        saw_game_end = ended;
    }
    slices.push(&parsed[start..]);
    slices
}

fn resolved_game_time(frame: &FlightFrame, payload: &TelemetryPayload) -> f64 {
    if payload.game_data.game_time > 0.0 {
        payload.game_data.game_time
    } else {
        frame.game_time_sec.max(0.0)
    }
}

fn has_game_end(payload: &TelemetryPayload) -> bool {
    payload
        .events
        .events
        .iter()
        .any(|e| e.event_name.eq_ignore_ascii_case("GameEnd"))
}

fn collect_active_names(payload: &TelemetryPayload) -> Vec<String> {
    let mut names = Vec::new();
    for val in [
        payload.active_player.summoner_name.as_deref(),
        payload.active_player.riot_id_game_name.as_deref(),
        payload.active_player.riot_id.as_deref(),
    ]
    .into_iter()
    .flatten()
    {
        let trimmed = val.trim();
        if !trimmed.is_empty() && !names.iter().any(|n| n == trimmed) {
            names.push(trimmed.to_string());
        }
        if let Some((prefix, _)) = trimmed.split_once('#') {
            let p = prefix.trim();
            if !p.is_empty() && !names.iter().any(|n| n == p) {
                names.push(p.to_string());
            }
        }
    }
    names
}

fn matches_name_list(candidate: &str, active_names: &[String]) -> bool {
    let trimmed = candidate.trim();
    if trimmed.is_empty() {
        return false;
    }
    if active_names.iter().any(|n| n == trimmed) {
        return true;
    }
    if let Some((prefix, _)) = trimmed.split_once('#') {
        return active_names.iter().any(|n| n == prefix.trim());
    }
    false
}

fn resolve_victim_champ(victim_name: &str, players: &[PlayerSnap]) -> Option<String> {
    let trimmed = victim_name.trim();
    let short = trimmed.split('#').next().unwrap_or(trimmed).trim();
    players
        .iter()
        .find(|p| {
            [
                p.summoner_name.as_deref(),
                p.riot_id_game_name.as_deref(),
                p.riot_id.as_deref(),
            ]
            .into_iter()
            .flatten()
            .any(|pn| {
                let pt = pn.trim();
                pt == trimmed || pt.split('#').next().unwrap_or(pt).trim() == short
            })
        })
        .map(|p| p.champion_name.trim().to_string())
        .filter(|c| !c.is_empty())
}

fn active_hp_pct(payload: &TelemetryPayload) -> f64 {
    let max_hp = payload.active_player.champion_stats.max_health;
    if max_hp > 0.0 {
        (payload.active_player.champion_stats.current_health / max_hp).clamp(0.0, 1.0)
    } else {
        1.0
    }
}

fn min_hp_near(history: &[(f64, f64)], event_time: f64, fallback: f64) -> f64 {
    let min_val = history
        .iter()
        .filter(|&&(t, _)| t >= event_time - 10.0 && t <= event_time + 1.0)
        .map(|&(_, hp)| hp)
        .fold(f64::INFINITY, f64::min);
    if min_val.is_finite() {
        min_val
    } else {
        fallback
    }
}

fn format_hero_skin_label(payload: &TelemetryPayload) -> String {
    let active_names = collect_active_names(payload);
    let matched = payload.all_players.iter().find(|p| {
        [
            p.summoner_name.as_deref(),
            p.riot_id_game_name.as_deref(),
            p.riot_id.as_deref(),
        ]
        .into_iter()
        .flatten()
        .any(|pn| matches_name_list(pn, &active_names))
    });

    if let Some(player) = matched {
        let champ = if player.champion_name.trim().is_empty() {
            "Jhin"
        } else {
            player.champion_name.trim()
        };
        if let Some(skin) = player
            .skin_name
            .as_deref()
            .map(str::trim)
            .filter(|s| !s.is_empty())
        {
            return skin.to_string();
        }
        let theme = resolve_overlay_skin_theme(
            champ,
            player.skin_id,
            player.skin_name.as_deref(),
            player.raw_skin_name.as_deref(),
        );
        if theme != OverlaySkinTheme::Default {
            let prefix = match theme {
                OverlaySkinTheme::HighNoon => "High Noon",
                OverlaySkinTheme::DarkCosmic => "Dark Cosmic",
                OverlaySkinTheme::BloodMoon => "Blood Moon",
                OverlaySkinTheme::Project => "PROJECT",
                OverlaySkinTheme::ShanHai => "Shan Hai Scrolls",
                OverlaySkinTheme::Empyrean => "Empyrean",
                OverlaySkinTheme::SoulFighter => "Soul Fighter",
                OverlaySkinTheme::Mythmaker => "Mythmaker",
                OverlaySkinTheme::Default => "",
            };
            return format!("{prefix} {champ}");
        }
        return champ.to_string();
    }
    "Jhin".to_string()
}

fn is_stolen_flag(stolen: Option<&Value>) -> bool {
    match stolen {
        Some(Value::String(s)) => s.trim().eq_ignore_ascii_case("true"),
        Some(Value::Bool(b)) => *b,
        _ => false,
    }
}
