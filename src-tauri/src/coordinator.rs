use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use anyhow::{bail, Context, Result};
use chrono::Utc;
use jnr_media::{
    EditedShortExtractor, FfmpegSidecar, MediaRenderer, RenderShortOptions, StudioEditorEngine,
    SyntheticFixtureGenerator, VisionAnalyzer,
};
use jnr_obs::{MockObsConfig, MockObsServer, ObsController};
use jnr_riot::{
    format_youtube_chapters_text, format_youtube_timestamp, generate_chapters_from_flight_log,
    resolve_overlay_skin_theme, RiotPoller, RiotSimulator,
};
use jnr_storage::{new_overlay_alert, OverlayServer, OverlayServerHandle, StorageDb};
use jnr_types::{
    AppSettings, AudioWaveformPeaks, CandidateEvent, ClipFilter, ClipRecord, CoverExportResult,
    DashboardState, DemoSimResult, EditTemplate, EditorAspectMode, EditorExportResult,
    EditorProject, EditorSegment, EditorSegmentFx, MontageRecord, MontageRequest, MusicTrack,
    ObsStatus, OverlayInstantReplay, OverlaySkinTheme, OverlayState, OverlayTransition, PlayTag,
    ProxyMediaResult, RecoveredShortImportResult, RiotLifecycleEvent, StreamChapter,
    StreamChaptersResult,
};
use parking_lot::Mutex;
use tokio::sync::mpsc;
use tracing::{debug, info, warn};
use uuid::Uuid;

pub struct StudioCoordinator {
    pub db: StorageDb,
    pub overlay: OverlayServerHandle,
    pub sidecar: FfmpegSidecar,
    pub library_dir: PathBuf,
    obs: tokio::sync::Mutex<Option<ObsController>>,
    last_flight_log_path: Mutex<Option<String>>,
    app_handle: Mutex<Option<tauri::AppHandle>>,
}

impl StudioCoordinator {
    /// Initializes storage, media sidecar, default demo soundtrack, and the local overlay server.
    pub async fn new(library_dir: PathBuf, overlay_port_override: Option<u16>) -> Result<Arc<Self>> {
        ensure_library_dirs(&library_dir)?;

        let db_path = library_dir.join("clipper.db");
        let db = StorageDb::open(&db_path)?;
        let mut settings = db.get_settings()?;
        settings.library_dir = library_dir.to_string_lossy().to_string();
        db.save_settings(&settings)?;

        let sidecar = FfmpegSidecar::discover(None)?;
        let desired_port = overlay_port_override.unwrap_or(settings.overlay_port);

        let initial_clips = db.list_clips(&ClipFilter::default())?;
        let mut initial_overlay = OverlayState::default();
        initial_overlay.last_played_skin_theme = settings.last_played_skin_theme;
        initial_overlay.last_played_skin_name = settings.last_played_skin_name.clone();
        initial_overlay.overlay_theme = settings.last_played_skin_theme;
        initial_overlay.active_skin_name = settings.last_played_skin_name.clone();

        let overlay = match OverlayServer::start(desired_port, &library_dir, initial_overlay.clone()).await {
            Ok(handle) => handle,
            Err(err) if overlay_port_override.is_none() && desired_port != 0 => {
                warn!("overlay port {desired_port} unavailable ({err:#}), binding ephemeral port");
                OverlayServer::start(0, &library_dir, initial_overlay.clone()).await?
            }
            Err(err) => return Err(err),
        };

        // Seed default serene soundtrack if music locker is empty.
        if db.list_music_tracks()?.is_empty() {
            let wav_rel = "music/serene_sniper_theme.wav";
            let wav_path = library_dir.join(wav_rel);
            if !wav_path.is_file() {
                SyntheticFixtureGenerator::generate_serene_sniper_theme(&sidecar, &wav_path).await?;
            }
            let info = sidecar.probe_media(&wav_path).await?;
            let track = MusicTrack {
                id: "track-serene-sniper-demo".to_string(),
                name: "Serene Sniper Theme (Demo)".to_string(),
                file_path: wav_path.to_string_lossy().to_string(),
                media_url: Some(overlay.media_url_for(wav_rel)),
                category: "Sniper".to_string(),
                duration_sec: info.duration_sec.max(40.0),
                beat_drop_offset_sec: 4.0,
            };
            db.upsert_music_track(&track)?;
        }

        // Populate queue reel URLs from existing clips rebased onto the live overlay port.
        let base_url = overlay.base_url();
        initial_overlay.queue_reel_urls = collect_queue_reel_urls(&base_url, &initial_clips);
        overlay.update_state(|st| {
            st.queue_reel_urls = initial_overlay.queue_reel_urls.clone();
            st.last_played_skin_theme = settings.last_played_skin_theme;
            st.last_played_skin_name = settings.last_played_skin_name.clone();
            st.overlay_theme = settings.last_played_skin_theme;
            st.active_skin_name = settings.last_played_skin_name.clone();
        });

        // Warm encoder detection cache early.
        let _ = sidecar.detect_best_h264_encoder().await;

        Ok(Arc::new(Self {
            db,
            overlay,
            sidecar,
            library_dir,
            obs: tokio::sync::Mutex::new(None),
            last_flight_log_path: Mutex::new(None),
            app_handle: Mutex::new(None),
        }))
    }

    pub fn attach_app_handle(&self, handle: tauri::AppHandle) {
        *self.app_handle.lock() = Some(handle);
    }

    pub fn start_background_tasks(self: &Arc<Self>) {
        // OBS WebSocket health monitor + auto-reconnect loop (Issue #5).
        let obs_this = Arc::clone(self);
        tokio::spawn(async move {
            let mut backoff_sec = 5_u64;
            loop {
                let obs_opt = obs_this.obs.lock().await.clone();
                if let Some(obs) = obs_opt {
                    match tokio::time::timeout(Duration::from_secs(3), obs.status()).await {
                        Ok(Ok(status)) => {
                            backoff_sec = 5;
                            let changed = {
                                let cur = obs_this.overlay.current_state();
                                !cur.obs_connected || cur.obs_recording != status.recording
                            };
                            if changed {
                                obs_this.overlay.update_state(|st| {
                                    st.obs_connected = true;
                                    st.obs_recording = status.recording;
                                });
                                obs_this.emit_overlay_and_dashboard();
                            }
                        }
                        Ok(Err(err)) => {
                            warn!("OBS WebSocket connection lost ({err:#}); will auto-reconnect");
                            *obs_this.obs.lock().await = None;
                            obs_this.overlay.update_state(|st| {
                                st.obs_connected = false;
                                st.obs_recording = false;
                            });
                            obs_this.emit_overlay_and_dashboard();
                        }
                        Err(_) => {
                            warn!("OBS WebSocket status check timed out; dropping stale handle");
                            *obs_this.obs.lock().await = None;
                            obs_this.overlay.update_state(|st| {
                                st.obs_connected = false;
                                st.obs_recording = false;
                            });
                            obs_this.emit_overlay_and_dashboard();
                        }
                    }
                    tokio::time::sleep(Duration::from_secs(5)).await;
                } else {
                    if let Ok(status) = obs_this.connect_obs().await {
                        if status.connected {
                            info!("OBS WebSocket auto-reconnected");
                            backoff_sec = 5;
                            tokio::time::sleep(Duration::from_secs(5)).await;
                            continue;
                        }
                    }
                    tokio::time::sleep(Duration::from_secs(backoff_sec)).await;
                    backoff_sec = (backoff_sec + 5).min(15);
                }
            }
        });

        let this = Arc::clone(self);
        tokio::spawn(async move {
            let settings = match this.db.get_settings() {
                Ok(s) => s,
                Err(_) => AppSettings::default(),
            };

            // Live Riot polling loop (auto-reconnects whenever League opens).
            let flight_path = this.library_dir.join("flights").join("live_latest.jsonl");
            let (tx, mut rx) = mpsc::channel::<RiotLifecycleEvent>(64);
            if let Ok(poller) = RiotPoller::new(
                settings.riot_base_url.clone(),
                Duration::from_millis(250),
                tx,
                if settings.flight_recorder_enabled {
                    Some(flight_path.clone())
                } else {
                    None
                },
            ) {
                let _poller_handle = poller.spawn();
                let mut active_match_id: Option<String> = None;
                let mut active_candidates: Vec<CandidateEvent> = Vec::new();
                let mut adopted_manual_recording = false;
                let mut recording_initial_offset_sec = 0.0_f64;

                while let Some(ev) = rx.recv().await {
                    match ev {
                        RiotLifecycleEvent::MatchStarted {
                            match_id,
                            champion_name,
                            skin_id,
                            skin_name,
                            ..
                        } => {
                            active_match_id = Some(match_id.clone());
                            active_candidates.clear();
                            adopted_manual_recording = false;
                            recording_initial_offset_sec = 0.0;
                            let detected_theme = resolve_overlay_skin_theme(
                                &champion_name,
                                skin_id,
                                skin_name.as_deref(),
                                None,
                            );
                            let log_str = flight_path.to_string_lossy().to_string();
                            *this.last_flight_log_path.lock() = Some(log_str.clone());
                            let _ = this.db.record_match_start(&match_id, Some(&log_str));
                            let mut obs_recording = false;
                            let cur_settings = this.db.get_settings().unwrap_or_default();
                            let obs_opt = this.obs.lock().await.clone();
                            if let Some(obs) = obs_opt {
                                match obs
                                    .start_or_adopt_match_recording(
                                        cur_settings.use_source_record,
                                        cur_settings.source_record_filter_name.as_deref(),
                                    )
                                    .await
                                {
                                    Ok(outcome) => {
                                        obs_recording = true;
                                        if outcome.adopted_existing {
                                            adopted_manual_recording = true;
                                            recording_initial_offset_sec =
                                                outcome.initial_offset_sec;
                                            this.emit_event(
                                                "studio:notice",
                                                &"OBS was already recording manually — Clipper will add chapter markers without stopping it. Leave OBS idle before a match for automatic clip slicing.".to_string(),
                                            );
                                        }
                                    }
                                    Err(err) => {
                                        let msg = format!(
                                            "OBS failed to start match recording: {err:#}"
                                        );
                                        warn!("{msg}");
                                        this.emit_event("studio:notice", &msg);
                                        if obs.status().await.is_err() {
                                            *this.obs.lock().await = None;
                                            this.overlay.update_state(|st| {
                                                st.obs_connected = false;
                                                st.obs_recording = false;
                                            });
                                        }
                                    }
                                }
                            }
                            if detected_theme != OverlaySkinTheme::Default || skin_name.is_some() {
                                let mut updated_settings = cur_settings.clone();
                                updated_settings.last_played_skin_theme = detected_theme;
                                updated_settings.last_played_skin_name = skin_name.clone();
                                let _ = this.db.save_settings(&updated_settings);
                            }

                            this.overlay.update_state(|st| {
                                st.riot_connected = true;
                                st.in_active_match = true;
                                st.obs_recording = obs_recording;
                                st.active_champion = champion_name;
                                st.active_skin_id = skin_id;
                                st.active_skin_name = skin_name.clone();
                                st.overlay_theme = detected_theme;
                                st.last_played_skin_theme = detected_theme;
                                st.last_played_skin_name = skin_name.clone();
                                st.current_kills = 0;
                                st.current_deaths = 0;
                                st.current_assists = 0;
                            });
                            if cur_settings.auto_switch_scenes {
                                let _ = this.trigger_scene_cut("to_game").await;
                            }
                            this.emit_overlay_and_dashboard();
                        }
                        RiotLifecycleEvent::StatsUpdated {
                            kills,
                            deaths,
                            assists,
                            ..
                        } => {
                            this.overlay.update_state(|st| {
                                st.current_kills = kills;
                                st.current_deaths = deaths;
                                st.current_assists = assists;
                            });
                            this.emit_overlay_updated();
                        }
                        RiotLifecycleEvent::CandidateDetected(mut candidate) => {
                            if recording_initial_offset_sec > 0.0 {
                                candidate.recording_offset_sec += recording_initial_offset_sec;
                            }
                            if this.overlay.current_state().obs_recording {
                                if let Some(obs) = this.obs.lock().await.clone() {
                                    let chapter_label = candidate
                                        .victim_champion
                                        .as_deref()
                                        .map(|c| format!("vs {c}"))
                                        .unwrap_or_else(|| "Highlight".to_string());
                                    if let Err(err) =
                                        obs.add_highlight_chapter(&chapter_label).await
                                    {
                                        warn!(%chapter_label, "live OBS CreateRecordChapter failed: {err:#}");
                                    }
                                }
                            }
                            this.handle_candidate_live_effects(&candidate).await;
                            active_candidates.push(candidate);
                        }
                        RiotLifecycleEvent::MatchEnded { match_id, won } => {
                            let _ = this.db.record_match_end(&match_id, won);
                            let mut recording_path: Option<PathBuf> = None;
                            if adopted_manual_recording {
                                this.emit_event(
                                    "studio:notice",
                                    &"Match ended — your pre-existing manual OBS recording was left running with highlight chapter markers added.".to_string(),
                                );
                                adopted_manual_recording = false;
                                recording_initial_offset_sec = 0.0;
                            } else if let Some(obs) = this.obs.lock().await.clone() {
                                let cur_settings = this.db.get_settings().unwrap_or_default();
                                match obs
                                    .stop_match_recording(
                                        cur_settings.use_source_record,
                                        cur_settings.source_record_filter_name.as_deref(),
                                    )
                                    .await
                                {
                                    Ok(p) => recording_path = p,
                                    Err(err) => {
                                        let msg = format!(
                                            "OBS failed to stop match recording: {err:#}"
                                        );
                                        warn!("{msg}");
                                        this.emit_event("studio:notice", &msg);
                                    }
                                }
                            }
                            this.overlay.update_state(|st| {
                                st.in_active_match = false;
                                st.obs_recording = false;
                                match won {
                                    Some(true) => st.session_wins += 1,
                                    Some(false) => st.session_losses += 1,
                                    None => {}
                                }
                            });
                            if let Some(rec_path) = recording_path {
                                let candidates = std::mem::take(&mut active_candidates);
                                let this_proc = Arc::clone(&this);
                                tokio::spawn(async move {
                                    if let Err(err) = this_proc
                                        .process_recorded_match(&match_id, &rec_path, candidates)
                                        .await
                                    {
                                        warn!("failed processing recorded match {match_id}: {err:#}");
                                    }
                                });
                            } else {
                                active_candidates.clear();
                            }
                            active_match_id = None;
                            if this
                                .db
                                .get_settings()
                                .map(|s| s.auto_switch_scenes)
                                .unwrap_or(false)
                            {
                                let _ = this.trigger_scene_cut("to_lobby").await;
                            }
                            let last_log = this.last_flight_log_path.lock().clone();
                            let _ = this.generate_stream_chapters(last_log, None);
                            this.emit_overlay_and_dashboard();
                        }
                    }
                    let _ = &active_match_id;
                }
            }
        });
    }

    pub async fn get_dashboard_state(&self) -> Result<DashboardState> {
        let settings = self.db.get_settings()?;
        let clips = self.db.list_clips(&ClipFilter::default())?;
        let montages = self.db.list_montages()?;
        let encoder = self.sidecar.detect_best_h264_encoder().await;
        Ok(DashboardState {
            settings,
            overlay: self.overlay.current_state(),
            overlay_url: self.overlay.overlay_url(),
            clips_count: clips.len(),
            montages_count: montages.len(),
            ffmpeg_encoder: encoder,
            last_flight_log_path: self.last_flight_log_path.lock().clone(),
        })
    }

    pub fn list_clips(&self, filter: &ClipFilter) -> Result<Vec<ClipRecord>> {
        let base_url = self.overlay.base_url();
        let clips = self
            .db
            .list_clips(filter)?
            .into_iter()
            .map(|c| rebase_clip_urls(&base_url, c))
            .collect();
        Ok(clips)
    }

    pub async fn retrim_clip(
        &self,
        clip_id: &str,
        trim_start_sec: f64,
        trim_end_sec: f64,
    ) -> Result<ClipRecord> {
        let clip = self
            .db
            .get_clip(clip_id)?
            .with_context(|| format!("clip {clip_id} not found"))?;
        let settings = self.db.get_settings()?;
        let raw_path = PathBuf::from(&clip.raw_clip_path);
        let raw_info = self.sidecar.probe_media(&raw_path).await?;
        if !raw_info.duration_sec.is_finite() || raw_info.duration_sec <= 0.1 {
            bail!(
                "source clip duration is invalid ({:.2}s): {}",
                raw_info.duration_sec,
                raw_path.display()
            );
        }
        let max_start = (raw_info.duration_sec - 0.5).max(0.0);
        let safe_start = if trim_start_sec.is_finite() {
            trim_start_sec.max(0.0).min(max_start)
        } else {
            0.0
        };
        let min_end = (safe_start + 0.5).min(raw_info.duration_sec);
        let max_end = raw_info.duration_sec.max(min_end);
        let safe_end = if trim_end_sec.is_finite() {
            trim_end_sec.max(min_end).min(max_end)
        } else {
            max_end
        };

        let short_rel = format!("shorts/{clip_id}.mp4");
        let short_path = self.library_dir.join(&short_rel);
        let music_path = self.pick_music_path(&clip.tags)?;

        let opts = RenderShortOptions {
            trim_start_sec: safe_start,
            trim_end_sec: safe_end,
            pan_keyframes: clip.pan_keyframes.clone(),
            is_curtain_call: clip.tags.contains(&PlayTag::CurtainCall),
            watermark_enabled: settings.watermark_enabled,
            preserve_original_audio: clip.preserve_original_audio,
            music_track_path: if clip.preserve_original_audio && clip.is_recovered_from_short {
                None
            } else {
                music_path
            },
            game_audio_volume: settings.game_audio_volume,
            music_audio_volume: settings.music_audio_volume,
            music_offset_sec: 0.0,
            audio_stream_index: settings.game_audio_track_index,
            edit_template: clip.edit_template,
        };

        let _rendered_dur =
            MediaRenderer::render_single_short(&self.sidecar, &raw_path, &short_path, &opts).await?;
        let cache_bust = unix_ms();
        let media_url = format!("{}?v={cache_bust}", self.overlay.media_url_for(&short_rel));

        self.db.update_clip_trim(
            clip_id,
            safe_start,
            safe_end,
            Some(&short_path.to_string_lossy()),
            Some(&media_url),
            raw_info.duration_sec,
        )?;

        self.refresh_queue_reel_urls()?;
        let updated = self
            .db
            .get_clip(clip_id)?
            .context("clip vanished after retrim")?;
        let updated = rebase_clip_urls(&self.overlay.base_url(), updated);
        self.emit_event("clip:updated", &updated);
        self.emit_overlay_and_dashboard();
        Ok(updated)
    }

    pub async fn apply_clip_template(
        &self,
        clip_id: &str,
        edit_template: EditTemplate,
        music_track_id: Option<String>,
        trim_start_sec: Option<f64>,
        trim_end_sec: Option<f64>,
        music_offset_sec: Option<f64>,
    ) -> Result<ClipRecord> {
        let clip = self
            .db
            .get_clip(clip_id)?
            .with_context(|| format!("clip {clip_id} not found"))?;
        let settings = self.db.get_settings()?;
        let raw_path = PathBuf::from(&clip.raw_clip_path);
        let raw_info = self.sidecar.probe_media(&raw_path).await?;
        if !raw_info.duration_sec.is_finite() || raw_info.duration_sec <= 0.1 {
            bail!(
                "source clip duration is invalid ({:.2}s): {}",
                raw_info.duration_sec,
                raw_path.display()
            );
        }

        let requested_start = trim_start_sec
            .filter(|v| v.is_finite())
            .unwrap_or(clip.trim_start_sec);
        let requested_end = trim_end_sec
            .filter(|v| v.is_finite())
            .unwrap_or(clip.trim_end_sec);

        let max_start = (raw_info.duration_sec - 0.5).max(0.0);
        let safe_start = requested_start.max(0.0).min(max_start);
        let min_end = (safe_start + 0.5).min(raw_info.duration_sec);
        let safe_end = requested_end
            .max(min_end)
            .min(raw_info.duration_sec.max(min_end));

        let short_rel = format!("shorts/{clip_id}.mp4");
        let short_path = self.library_dir.join(&short_rel);

        let (music_track_path, preserve_original_audio, effective_game_vol) =
            match music_track_id.as_deref() {
                Some(tid) if tid.trim().is_empty() => (None, true, settings.game_audio_volume),
                Some(tid) => {
                    let track = self
                        .db
                        .get_music_track(tid.trim())?
                        .with_context(|| format!("audio track `{tid}` not found"))?;
                    let path = PathBuf::from(&track.file_path);
                    if !path.is_file() {
                        bail!("audio track file missing on disk: {}", path.display());
                    }
                    // Muting source audio on recovered Shorts prevents double music stacking.
                    let game_vol = if clip.is_recovered_from_short {
                        0.0
                    } else {
                        settings.game_audio_volume
                    };
                    (Some(path), false, game_vol)
                }
                None => {
                    let default_music =
                        if clip.preserve_original_audio && clip.is_recovered_from_short {
                            None
                        } else {
                            self.pick_music_path(&clip.tags)?
                        };
                    (
                        default_music,
                        clip.preserve_original_audio,
                        settings.game_audio_volume,
                    )
                }
            };

        let opts = RenderShortOptions {
            trim_start_sec: safe_start,
            trim_end_sec: safe_end,
            pan_keyframes: clip.pan_keyframes.clone(),
            is_curtain_call: clip.tags.contains(&PlayTag::CurtainCall),
            watermark_enabled: settings.watermark_enabled,
            preserve_original_audio,
            music_track_path,
            game_audio_volume: effective_game_vol,
            music_audio_volume: settings.music_audio_volume,
            music_offset_sec: music_offset_sec.filter(|v| v.is_finite()).unwrap_or(0.0).max(0.0),
            audio_stream_index: settings.game_audio_track_index,
            edit_template,
        };

        let _rendered_dur =
            MediaRenderer::render_single_short(&self.sidecar, &raw_path, &short_path, &opts).await?;
        let cache_bust = unix_ms();
        let media_url = format!("{}?v={cache_bust}", self.overlay.media_url_for(&short_rel));

        self.db
            .update_clip_preserve_audio(clip_id, preserve_original_audio)?;
        if trim_start_sec.is_some() || trim_end_sec.is_some() {
            self.db.update_clip_trim(
                clip_id,
                safe_start,
                safe_end,
                Some(&short_path.to_string_lossy()),
                Some(&media_url),
                raw_info.duration_sec,
            )?;
        }
        self.db.update_clip_template(
            clip_id,
            edit_template,
            Some(&short_path.to_string_lossy()),
            Some(&media_url),
            raw_info.duration_sec,
        )?;

        self.refresh_queue_reel_urls()?;
        let updated = self
            .db
            .get_clip(clip_id)?
            .context("clip vanished after template update")?;
        let updated = rebase_clip_urls(&self.overlay.base_url(), updated);
        self.emit_event("clip:updated", &updated);
        self.emit_overlay_and_dashboard();
        Ok(updated)
    }

    pub fn update_clip_metadata(
        &self,
        clip_id: &str,
        enemy_champion: Option<String>,
        tags: Vec<PlayTag>,
        suggested_title: String,
    ) -> Result<ClipRecord> {
        let cleaned_champ = enemy_champion
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty());
        let cleaned_title = if suggested_title.trim().is_empty() {
            MediaRenderer::generate_jnr_metadata(&tags, cleaned_champ.as_deref(), None).0
        } else {
            suggested_title.trim().to_string()
        };
        let cleaned_tags = if tags.is_empty() {
            vec![PlayTag::ManualBookmark]
        } else {
            tags
        };

        self.db.update_clip_metadata(
            clip_id,
            cleaned_champ.as_deref(),
            &cleaned_tags,
            &cleaned_title,
        )?;
        let updated = self
            .db
            .get_clip(clip_id)?
            .context("clip vanished after metadata update")?;
        let updated = rebase_clip_urls(&self.overlay.base_url(), updated);
        self.emit_event("clip:updated", &updated);
        self.emit_overlay_and_dashboard();
        Ok(updated)
    }

    pub async fn import_edited_shorts(
        &self,
        paths: Vec<String>,
        split_montage_cuts: bool,
    ) -> Result<Vec<RecoveredShortImportResult>> {
        let settings = self.db.get_settings()?;
        let mut results = Vec::new();

        for raw_src in paths {
            let trimmed = raw_src.trim();
            if trimmed.is_empty() {
                continue;
            }
            let src_path = PathBuf::from(trimmed);
            if !src_path.is_file() {
                bail!("edited Short file does not exist: {}", src_path.display());
            }

            let import_id = format!("rec_{}", &Uuid::new_v4().simple().to_string()[..8]);
            let batch_dir = self.library_dir.join("recovered").join(&import_id);
            let batch = EditedShortExtractor::recover_clips_from_edited_short(
                &self.sidecar,
                &src_path,
                &batch_dir,
                split_montage_cuts,
            )
            .await?;

            let mut imported_clips = Vec::with_capacity(batch.segments.len());
            for (idx, seg) in batch.segments.iter().enumerate() {
                let clip_id = format!("{import_id}_s{}", idx + 1);
                let short_rel = format!("shorts/{clip_id}.mp4");
                let short_path = self.library_dir.join(&short_rel);
                let thumb_rel = format!("thumbs/{clip_id}.png");
                let thumb_path = self.library_dir.join(&thumb_rel);

                // Re-package the sharp recovered crop into 1080x1920 while preserving baked audio.
                let opts = RenderShortOptions {
                    trim_start_sec: 0.0,
                    trim_end_sec: seg.duration_sec,
                    pan_keyframes: Vec::new(),
                    is_curtain_call: seg.is_curtain_call,
                    watermark_enabled: settings.watermark_enabled,
                    preserve_original_audio: true,
                    music_track_path: None,
                    game_audio_volume: 1.0,
                    music_audio_volume: 0.0,
                    music_offset_sec: 0.0,
                    audio_stream_index: None,
                    edit_template: if seg.is_curtain_call {
                        EditTemplate::SniperPunch
                    } else {
                        EditTemplate::JnrSignature
                    },
                };
                let rendered_dur = MediaRenderer::render_single_short(
                    &self.sidecar,
                    &seg.raw_crop_path,
                    &short_path,
                    &opts,
                )
                .await?;
                MediaRenderer::extract_thumbnail(
                    &self.sidecar,
                    &short_path,
                    (rendered_dur * 0.5).max(0.2),
                    &thumb_path,
                )
                .await?;

                let raw_rel = format!("recovered/{import_id}/recovered_crop_{idx}.mp4");
                let (title, hashtags) = MediaRenderer::generate_jnr_metadata(&seg.tags, None, None);

                let edit_template = if seg.is_curtain_call {
                    EditTemplate::SniperPunch
                } else {
                    EditTemplate::JnrSignature
                };

                let clip = ClipRecord {
                    id: clip_id,
                    match_id: format!("RECOVERED_{import_id}"),
                    created_at: Utc::now().to_rfc3339(),
                    tags: seg.tags.clone(),
                    enemy_champion: None,
                    kill_streak: None,
                    min_hp_pct: 100.0,
                    raw_clip_path: seg.raw_crop_path.to_string_lossy().to_string(),
                    rendered_short_path: Some(short_path.to_string_lossy().to_string()),
                    rendered_media_url: Some(self.overlay.media_url_for(&short_rel)),
                    raw_media_url: Some(self.overlay.media_url_for(&raw_rel)),
                    thumbnail_url: Some(self.overlay.media_url_for(&thumb_rel)),
                    duration_sec: rendered_dur,
                    trim_start_sec: 0.0,
                    trim_end_sec: rendered_dur,
                    pan_keyframes: Vec::new(),
                    suggested_title: title,
                    suggested_hashtags: hashtags,
                    used_in_short: false,
                    used_in_montage_id: None,
                    is_recovered_from_short: true,
                    preserve_original_audio: true,
                    edit_template,
                };
                self.db.upsert_clip(&clip)?;
                self.emit_event("clip:created", &clip);
                imported_clips.push(clip);
            }

            results.push(RecoveredShortImportResult {
                source_path: batch.source_path.to_string_lossy().to_string(),
                detected_crop_y: batch.crop_y,
                detected_crop_h: batch.crop_h,
                split_segments_count: batch.segments.len(),
                imported_clips,
            });
        }

        self.refresh_queue_reel_urls()?;
        self.emit_overlay_and_dashboard();
        Ok(results)
    }

    /// Imports raw 16:9 gameplay MP4/MOV/MKV files directly into the Clip Library without pre-cropping.
    pub async fn import_raw_clips(&self, paths: Vec<String>) -> Result<Vec<ClipRecord>> {
        let mut created = Vec::new();
        let base_url = self.overlay.base_url();

        for raw_src in paths {
            let trimmed = raw_src.trim();
            if trimmed.is_empty() {
                continue;
            }
            let src_path = PathBuf::from(trimmed);
            if !src_path.is_file() {
                bail!("gameplay video file does not exist: {}", src_path.display());
            }

            let info = self.sidecar.probe_media(&src_path).await?;
            let clip_id = format!("clip_{}", &Uuid::new_v4().simple().to_string()[..10]);
            let ext = src_path
                .extension()
                .and_then(|s| s.to_str())
                .filter(|s| !s.is_empty() && s.len() <= 8)
                .unwrap_or("mp4");
            let raw_rel = format!("raw/{clip_id}.{ext}");
            let raw_dest = self.library_dir.join(&raw_rel);
            tokio::fs::copy(&src_path, &raw_dest)
                .await
                .with_context(|| format!("failed copying raw clip into {}", raw_dest.display()))?;

            let dur = info.duration_sec.max(0.5);
            let thumb_rel = format!("thumbs/{clip_id}.png");
            let thumb_path = self.library_dir.join(&thumb_rel);
            MediaRenderer::extract_thumbnail(
                &self.sidecar,
                &raw_dest,
                (dur * 0.35).clamp(0.1, 3.0),
                &thumb_path,
            )
            .await?;

            let title = src_path
                .file_stem()
                .and_then(|s| s.to_str())
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Imported Gameplay Clip")
                .to_string();

            let clip = ClipRecord {
                id: clip_id,
                match_id: "IMPORTED_RAW".to_string(),
                created_at: Utc::now().to_rfc3339(),
                tags: Vec::new(),
                enemy_champion: None,
                kill_streak: None,
                min_hp_pct: 100.0,
                raw_clip_path: raw_dest.to_string_lossy().to_string(),
                rendered_short_path: None,
                rendered_media_url: None,
                raw_media_url: Some(self.overlay.media_url_for(&raw_rel)),
                thumbnail_url: Some(self.overlay.media_url_for(&thumb_rel)),
                duration_sec: dur,
                trim_start_sec: 0.0,
                trim_end_sec: dur,
                pan_keyframes: Vec::new(),
                suggested_title: title,
                suggested_hashtags: "#LeagueOfLegends #Jhin #LoLShorts".to_string(),
                used_in_short: false,
                used_in_montage_id: None,
                is_recovered_from_short: false,
                preserve_original_audio: true,
                edit_template: EditTemplate::JnrSignature,
            };

            self.db.upsert_clip(&clip)?;
            let rebased = rebase_clip_urls(&base_url, clip);
            self.emit_event("clip:created", &rebased);
            created.push(rebased);
        }

        if !created.is_empty() {
            self.refresh_queue_reel_urls()?;
            self.emit_overlay_and_dashboard();
        }
        Ok(created)
    }

    /// Replaces a clip's thumbnail card using either a local image file or an exported cover media URL.
    pub async fn set_clip_thumbnail(&self, clip_id: &str, image_path: &str) -> Result<ClipRecord> {
        let _existing = self
            .db
            .get_clip(clip_id)?
            .with_context(|| format!("clip {clip_id} not found"))?;
        let trimmed = image_path.trim();
        if trimmed.is_empty() {
            bail!("select an image path to set as the clip thumbnail");
        }

        let resolved_src = if let Some(rel) = trimmed.split("/media/").nth(1) {
            let clean_rel = rel.split('?').next().unwrap_or(rel);
            self.library_dir.join(clean_rel)
        } else {
            PathBuf::from(trimmed)
        };
        if !resolved_src.is_file() {
            bail!("thumbnail image not found: {}", resolved_src.display());
        }

        let ext = resolved_src
            .extension()
            .and_then(|s| s.to_str())
            .filter(|s| matches!(s.to_ascii_lowercase().as_str(), "png" | "jpg" | "jpeg" | "webp"))
            .unwrap_or("png");
        let ts = unix_ms();
        let thumb_rel = format!("thumbs/{clip_id}_{ts}.{ext}");
        let thumb_dest = self.library_dir.join(&thumb_rel);
        tokio::fs::copy(&resolved_src, &thumb_dest)
            .await
            .with_context(|| format!("failed copying thumbnail to {}", thumb_dest.display()))?;

        let thumb_url = format!("{}?v={ts}", self.overlay.media_url_for(&thumb_rel));
        self.db.update_clip_thumbnail(clip_id, &thumb_url)?;
        let updated = self
            .db
            .get_clip(clip_id)?
            .context("clip vanished after thumbnail update")?;
        let updated = rebase_clip_urls(&self.overlay.base_url(), updated);
        self.emit_event("clip:updated", &updated);
        self.emit_overlay_and_dashboard();
        Ok(updated)
    }

    pub fn delete_clip(&self, clip_id: &str) -> Result<()> {
        if let Some(removed) = self.db.delete_clip(clip_id)? {
            for candidate in [
                Some(removed.raw_clip_path.as_str()),
                removed.rendered_short_path.as_deref(),
            ]
            .into_iter()
            .flatten()
            {
                let p = Path::new(candidate);
                if p.starts_with(&self.library_dir) && p.is_file() {
                    let _ = std::fs::remove_file(p);
                }
            }
            self.refresh_queue_reel_urls()?;
            self.emit_event("clip:deleted", &clip_id);
            self.emit_overlay_and_dashboard();
        }
        Ok(())
    }

    pub fn delete_montage(&self, montage_id: &str) -> Result<()> {
        if let Some(removed) = self.db.delete_montage(montage_id)? {
            let p = Path::new(&removed.output_path);
            if p.starts_with(&self.library_dir) && p.is_file() {
                let _ = std::fs::remove_file(p);
            }
            self.emit_overlay_and_dashboard();
        }
        Ok(())
    }

    pub async fn run_demo_recover_edited_montage(&self) -> Result<Vec<RecoveredShortImportResult>> {
        // Reuse latest montage if present; otherwise synthesize a 2-clip edited 9:16 montage sample.
        let sample_path = if let Some(existing) = self.db.list_montages()?.into_iter().next() {
            let p = PathBuf::from(&existing.output_path);
            if p.is_file() {
                p
            } else {
                self.create_sample_edited_montage_fixture().await?
            }
        } else {
            self.create_sample_edited_montage_fixture().await?
        };

        self.import_edited_shorts(vec![sample_path.to_string_lossy().to_string()], true)
            .await
    }

    /// Downloads a public YouTube Short (e.g. from `@jnrgames1`) via `yt-dlp` into `youtube_imports/`
    /// and passes it straight into `EditedShortExtractor` to strip blurred vertical letterbox bars
    /// and split multi-clip hard-cut montages into reusable Clips.
    pub async fn import_youtube_short(
        &self,
        url: &str,
        split_montage_cuts: bool,
    ) -> Result<Vec<RecoveredShortImportResult>> {
        let trimmed = url.trim();
        if trimmed.is_empty() {
            bail!("Enter a YouTube Short URL to import.");
        }
        let lower = trimmed.to_ascii_lowercase();
        if !(lower.starts_with("https://") || lower.starts_with("http://"))
            || !(lower.contains("youtube.com/") || lower.contains("youtu.be/"))
        {
            bail!("Expected a youtube.com or youtu.be URL, got: {trimmed}");
        }

        let yt_dlp_bin = find_yt_dlp_binary().context(
            "yt-dlp was not found on this machine. Install it with `brew install yt-dlp` (macOS) or `winget install yt-dlp` (Windows).",
        )?;
        let import_dir = self.library_dir.join("youtube_imports");
        tokio::fs::create_dir_all(&import_dir).await?;

        self.emit_sim_progress("download", "Downloading YouTube Short with yt-dlp…", 20);

        let output_template = import_dir.join("%(id)s.%(ext)s");
        let mut cmd = jnr_media::new_command(&yt_dlp_bin);
        if let Some(ffmpeg_dir) = self.sidecar.ffmpeg_path().parent() {
            cmd.arg("--ffmpeg-location").arg(ffmpeg_dir);
        }
        cmd.arg("--no-playlist")
            .arg("--no-progress")
            .args([
                "-f",
                "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b",
                "--merge-output-format",
                "mp4",
                "--print",
                "title:%(title)s",
                "--print",
                "path:%(filepath)s",
                "--print",
                "after_move:path:%(filepath)s",
                "-o",
            ])
            .arg(&output_template)
            .arg(trimmed)
            .stdin(std::process::Stdio::null())
            .stdout(std::process::Stdio::piped())
            .stderr(std::process::Stdio::piped());

        let out = cmd
            .output()
            .await
            .with_context(|| format!("failed to launch {}", yt_dlp_bin.display()))?;

        if !out.status.success() {
            let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
            bail!("yt-dlp failed ({:?}): {stderr}", out.status.code());
        }

        let stdout = String::from_utf8_lossy(&out.stdout);
        let yt_title = stdout
            .lines()
            .find_map(|line| line.trim().strip_prefix("title:"))
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_string);

        let downloaded_path = stdout
            .lines()
            .rev()
            .filter_map(|line| line.trim().strip_prefix("path:"))
            .map(|p| PathBuf::from(p.trim()))
            .find(|p| p.is_file())
            .with_context(|| {
                format!(
                    "yt-dlp finished but did not report a downloaded file (stdout: {})",
                    stdout.trim()
                )
            })?;

        self.emit_sim_progress(
            "recover",
            "Stripping blurred letterbox framing & detecting cuts…",
            65,
        );

        let mut recovered = self
            .import_edited_shorts(
                vec![downloaded_path.to_string_lossy().to_string()],
                split_montage_cuts,
            )
            .await?;

        if let Some(ref title_text) = yt_title {
            let (inferred_champ, inferred_tags, _template_hint, clean_label) =
                infer_youtube_metadata(title_text);
            let total_imported: usize = recovered.iter().map(|b| b.imported_clips.len()).sum();
            let mut global_idx = 0usize;
            for batch in &mut recovered {
                for clip in &mut batch.imported_clips {
                    global_idx += 1;
                    let mut merged_tags = clip.tags.clone();
                    for t in &inferred_tags {
                        if !merged_tags.contains(t) {
                            merged_tags.push(*t);
                        }
                    }
                    let next_champ = clip.enemy_champion.clone().or_else(|| inferred_champ.clone());
                    let next_title = if total_imported > 1 {
                        format!(
                            "{} (Cut {}/{})",
                            clean_label.as_deref().unwrap_or(title_text),
                            global_idx,
                            total_imported
                        )
                    } else {
                        clean_label.clone().unwrap_or_else(|| title_text.clone())
                    };
                    if let Ok(updated) =
                        self.update_clip_metadata(&clip.id, next_champ, merged_tags, next_title)
                    {
                        *clip = updated;
                    }
                }
            }
        }

        self.emit_sim_progress("complete", "YouTube Short recovered into Clip Vault", 100);
        Ok(recovered)
    }

    pub async fn build_sniper_montage(&self, request: MontageRequest) -> Result<MontageRecord> {
        if request.clip_ids.is_empty() {
            bail!("select at least 1 clip for the Sniper Chamber montage");
        }
        let settings = self.db.get_settings()?;

        let mut segments = Vec::with_capacity(request.clip_ids.len());
        for (idx, clip_id) in request.clip_ids.iter().enumerate() {
            let clip = self
                .db
                .get_clip(clip_id)?
                .with_context(|| format!("clip {clip_id} not found"))?;
            let raw_candidate = PathBuf::from(&clip.raw_clip_path);
            let source_path = if raw_candidate.is_file() {
                raw_candidate
            } else if let Some(rendered) = clip
                .rendered_short_path
                .as_deref()
                .map(PathBuf::from)
                .filter(|p| p.is_file())
            {
                rendered
            } else {
                bail!("no source media found on disk for clip {}", clip.id);
            };
            let in_sec = clip.trim_start_sec.max(0.0);
            let out_sec = clip
                .trim_end_sec
                .max(in_sec + 0.5)
                .min(clip.duration_sec.max(in_sec + 0.5));
            segments.push(EditorSegment {
                id: format!("montage_seg_{}", idx + 1),
                clip_id: clip.id.clone(),
                source_path: source_path.to_string_lossy().to_string(),
                in_sec,
                out_sec,
                speed: 1.0,
                fx: EditorSegmentFx::None,
                pan_x_norm: clip
                    .pan_keyframes
                    .first()
                    .map(|k| k.center_x_norm)
                    .unwrap_or(0.5),
            });
        }

        let clean_music_id = request
            .music_track_id
            .clone()
            .filter(|id| !id.trim().is_empty());
        let selected_track = if let Some(ref track_id) = clean_music_id {
            self.db.get_music_track(track_id.trim())?
        } else {
            None
        };
        let music_track_path = selected_track
            .as_ref()
            .map(|t| PathBuf::from(&t.file_path))
            .filter(|p| p.is_file());

        let montage_id = format!(
            "montage_pt{}_{}",
            request.part_number,
            &Uuid::new_v4().simple().to_string()[..6]
        );
        let out_rel = format!("montages/{montage_id}.mp4");
        let out_path = self.library_dir.join(&out_rel);
        let temp_dir = self.library_dir.join("montages").join(format!("tmp_{montage_id}"));

        let project = EditorProject {
            title: request
                .custom_title
                .clone()
                .filter(|s| !s.trim().is_empty())
                .unwrap_or_else(|| format!("Sniper Montage Part {}", request.part_number)),
            segments,
            captions: Vec::new(),
            music_track_id: clean_music_id.clone(),
            music_offset_sec: selected_track
                .as_ref()
                .map(|t| t.beat_drop_offset_sec)
                .unwrap_or(0.0),
            audio_stream_index: settings.game_audio_track_index,
            game_audio_volume: settings.game_audio_volume,
            music_audio_volume: if music_track_path.is_some() {
                settings.music_audio_volume
            } else {
                0.0
            },
            fade_out_music: true,
            aspect_mode: EditorAspectMode::BlurBackdrop,
            watermark_enabled: settings.watermark_enabled,
        };

        let duration_sec = StudioEditorEngine::render_editor_project(
            &self.sidecar,
            &project,
            music_track_path.as_deref(),
            &out_path,
            &temp_dir,
        )
        .await?;
        let _ = std::fs::remove_dir_all(&temp_dir);

        let (_, hashtags) =
            MediaRenderer::generate_jnr_metadata(&[PlayTag::CurtainCall], None, Some(request.part_number));
        let title = request
            .custom_title
            .filter(|s| !s.trim().is_empty())
            .unwrap_or_else(|| {
                format!(
                    "Best SNIPER In LEAGUE! Part {}!🎯🎶 #leagueoflegends #highlights",
                    request.part_number
                )
            });

        let montage = MontageRecord {
            id: montage_id.clone(),
            part_number: request.part_number,
            title,
            hashtags,
            clip_ids: request.clip_ids.clone(),
            music_track_id: request.music_track_id,
            output_path: out_path.to_string_lossy().to_string(),
            media_url: Some(self.overlay.media_url_for(&out_rel)),
            duration_sec,
            created_at: Utc::now().to_rfc3339(),
        };

        self.db.insert_montage(&montage)?;
        self.db
            .mark_clips_used_in_montage(&request.clip_ids, &montage.id)?;

        // Advance next_sniper_part_number cleanly past rendered part.
        let mut updated_settings = self.db.get_settings()?;
        if updated_settings.next_sniper_part_number <= request.part_number {
            updated_settings.next_sniper_part_number = request.part_number + 1;
            self.db.save_settings(&updated_settings)?;
        } else {
            let _ = self.db.increment_sniper_part_number()?;
        }

        self.emit_event("montage:rendered", &montage);
        self.emit_overlay_and_dashboard();
        Ok(montage)
    }

    pub fn list_montages(&self) -> Result<Vec<MontageRecord>> {
        let base_url = self.overlay.base_url();
        let montages = self
            .db
            .list_montages()?
            .into_iter()
            .map(|mut m| {
                m.media_url = rebase_media_url(&base_url, m.media_url);
                m
            })
            .collect();
        Ok(montages)
    }

    pub fn list_music_tracks(&self) -> Result<Vec<MusicTrack>> {
        let base_url = self.overlay.base_url();
        let tracks = self
            .db
            .list_music_tracks()?
            .into_iter()
            .map(|mut t| {
                t.media_url = rebase_media_url(&base_url, t.media_url);
                t
            })
            .collect();
        Ok(tracks)
    }

    pub async fn add_music_track(
        &self,
        name: String,
        file_path: String,
        category: String,
    ) -> Result<MusicTrack> {
        let src = PathBuf::from(file_path.trim());
        if !src.is_file() {
            bail!("music file not found: {}", src.display());
        }
        let info = self.sidecar.probe_media(&src).await?;
        let duration = info.duration_sec.max(0.5);
        let id = format!("track_{}", &Uuid::new_v4().simple().to_string()[..8]);
        let ext = src
            .extension()
            .and_then(|e| e.to_str())
            .filter(|e| !e.is_empty())
            .unwrap_or("mp3");
        let dest_rel = format!("music/{id}.{ext}");
        let dest_path = self.library_dir.join(&dest_rel);
        tokio::fs::copy(&src, &dest_path)
            .await
            .with_context(|| format!("failed copying music track to {}", dest_path.display()))?;

        let beat_drop_offset_sec =
            detect_beat_drop_sec(&self.sidecar, &id, &dest_path, duration).await;

        let track = MusicTrack {
            id,
            name: name.trim().to_string(),
            file_path: dest_path.to_string_lossy().to_string(),
            media_url: Some(self.overlay.media_url_for(&dest_rel)),
            category: if category.trim().is_empty() {
                "Sniper".to_string()
            } else {
                category.trim().to_string()
            },
            duration_sec: duration,
            beat_drop_offset_sec,
        };
        self.db.upsert_music_track(&track)?;
        self.emit_event("tracks:updated", &track);
        Ok(track)
    }

    /// Extracts a clean normalized MP3 track from either a YouTube/media URL (via `yt-dlp`)
    /// or a local video/audio file (e.g. a friend's past montage) and adds it to Audio Library.
    pub async fn extract_audio_from_source(
        &self,
        source: String,
        name: String,
        category: String,
    ) -> Result<MusicTrack> {
        let trimmed = source.trim();
        if trimmed.is_empty() {
            bail!("Provide a YouTube URL or local video/audio file path.");
        }

        let music_dir = self.library_dir.join("music");
        tokio::fs::create_dir_all(&music_dir).await?;
        let id = format!("track_{}", &Uuid::new_v4().simple().to_string()[..8]);

        let lower = trimmed.to_ascii_lowercase();
        let (input_path, temp_download_path, yt_title): (PathBuf, Option<PathBuf>, Option<String>) =
            if lower.starts_with("http://") || lower.starts_with("https://") {
                let yt_dlp_bin = find_yt_dlp_binary().context(
                    "yt-dlp was not found on this machine. Install it with `brew install yt-dlp` (macOS) or `winget install yt-dlp` (Windows).",
                )?;
                let tmp_template = music_dir.join(format!(".tmp_{id}.%(ext)s"));
                let mut cmd = jnr_media::new_command(&yt_dlp_bin);
                if let Some(ffmpeg_dir) = self.sidecar.ffmpeg_path().parent() {
                    cmd.arg("--ffmpeg-location").arg(ffmpeg_dir);
                }
                cmd.arg("--no-playlist")
                    .arg("--no-progress")
                    .args([
                        "-f",
                        "ba/b",
                        "--print",
                        "title:%(title)s",
                        "--print",
                        "path:%(filepath)s",
                        "--print",
                        "after_move:path:%(filepath)s",
                        "-o",
                    ])
                    .arg(&tmp_template)
                    .arg(trimmed)
                    .stdin(std::process::Stdio::null())
                    .stdout(std::process::Stdio::piped())
                    .stderr(std::process::Stdio::piped());

                let out = cmd
                    .output()
                    .await
                    .with_context(|| format!("failed to launch {}", yt_dlp_bin.display()))?;
                if !out.status.success() {
                    let stderr = String::from_utf8_lossy(&out.stderr).trim().to_string();
                    bail!("yt-dlp failed ({:?}): {stderr}", out.status.code());
                }

                let stdout = String::from_utf8_lossy(&out.stdout);
                let title = stdout
                    .lines()
                    .find_map(|line| line.trim().strip_prefix("title:"))
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_string);
                let dl_path = stdout
                    .lines()
                    .rev()
                    .filter_map(|line| line.trim().strip_prefix("path:"))
                    .map(|p| PathBuf::from(p.trim()))
                    .find(|p| p.is_file())
                    .with_context(|| {
                        format!("yt-dlp did not output an audio/video file ({})", stdout.trim())
                    })?;
                (dl_path.clone(), Some(dl_path), title)
            } else {
                let local = PathBuf::from(trimmed);
                if !local.is_file() {
                    bail!("source media file not found: {}", local.display());
                }
                (local, None, None)
            };

        let src_info = self.sidecar.probe_media(&input_path).await?;
        if !src_info.has_audio {
            if let Some(ref tmp) = temp_download_path {
                let _ = tokio::fs::remove_file(tmp).await;
            }
            bail!(
                "source media has no audio stream: {}",
                input_path.display()
            );
        }

        let dest_rel = format!("music/{id}.mp3");
        let dest_path = self.library_dir.join(&dest_rel);
        let extract_result = self
            .sidecar
            .run_ffmpeg([
                "-y",
                "-i",
                &input_path.to_string_lossy(),
                "-vn",
                "-ac",
                "2",
                "-ar",
                "44100",
                "-af",
                "loudnorm=I=-14:TP=-1.5:LRA=11",
                "-c:a",
                "libmp3lame",
                "-b:a",
                "192k",
                &dest_path.to_string_lossy(),
            ])
            .await;

        if let Some(ref tmp) = temp_download_path {
            let _ = tokio::fs::remove_file(tmp).await;
        }
        extract_result
            .with_context(|| format!("failed extracting audio into {}", dest_path.display()))?;

        let info = self.sidecar.probe_media(&dest_path).await?;
        let duration = info.duration_sec.max(0.5);
        let beat_drop_offset_sec =
            detect_beat_drop_sec(&self.sidecar, &id, &dest_path, duration).await;

        let resolved_name = if !name.trim().is_empty() {
            name.trim().to_string()
        } else if let Some(title) = yt_title {
            title.split('#').next().unwrap_or(&title).trim().to_string()
        } else {
            input_path
                .file_stem()
                .and_then(|s| s.to_str())
                .filter(|s| !s.is_empty())
                .unwrap_or("Extracted Track")
                .to_string()
        };

        let track = MusicTrack {
            id,
            name: resolved_name,
            file_path: dest_path.to_string_lossy().to_string(),
            media_url: Some(self.overlay.media_url_for(&dest_rel)),
            category: if category.trim().is_empty() {
                "Extracted".to_string()
            } else {
                category.trim().to_string()
            },
            duration_sec: duration,
            beat_drop_offset_sec,
        };
        self.db.upsert_music_track(&track)?;
        self.emit_event("tracks:updated", &track);
        Ok(track)
    }

    pub fn delete_music_track(&self, track_id: &str) -> Result<()> {
        let removed = self.db.delete_music_track(track_id)?;
        if let Some(track) = removed {
            let music_dir = self.library_dir.join("music");
            let file_path = PathBuf::from(&track.file_path);
            if file_path.starts_with(&music_dir) {
                let _ = std::fs::remove_file(&file_path);
            }
            self.emit_event("tracks:updated", &track_id);
        }
        Ok(())
    }

    pub fn update_settings(&self, settings: AppSettings) -> Result<AppSettings> {
        self.db.save_settings(&settings)?;
        self.emit_overlay_and_dashboard();
        Ok(settings)
    }

    pub async fn connect_obs(&self) -> Result<ObsStatus> {
        let settings = self.db.get_settings()?;
        match ObsController::connect(
            &settings.obs_host,
            settings.obs_port,
            settings.obs_password.as_deref(),
        )
        .await
        {
            Ok(controller) => {
                let status = controller.status().await?;
                *self.obs.lock().await = Some(controller);
                self.overlay.update_state(|st| {
                    st.obs_connected = true;
                    st.obs_recording = status.recording;
                });
                self.emit_overlay_and_dashboard();
                Ok(status)
            }
            Err(err) => {
                *self.obs.lock().await = None;
                self.overlay.update_state(|st| {
                    st.obs_connected = false;
                    st.obs_recording = false;
                });
                self.emit_overlay_and_dashboard();
                Ok(ObsStatus {
                    connected: false,
                    obs_version: None,
                    websocket_version: None,
                    recording: false,
                    current_scene: None,
                    message: format!("OBS offline: {err:#}"),
                })
            }
        }
    }

    pub async fn inject_obs_overlay(&self, scene_name: Option<String>) -> Result<ObsStatus> {
        if self.obs.lock().await.is_none() {
            let status = self.connect_obs().await?;
            if !status.connected {
                return Ok(status);
            }
        }
        let guard = self.obs.lock().await;
        let obs = guard.as_ref().context("OBS is not connected")?;
        let scene = obs
            .inject_jhin_overlay(scene_name.as_deref(), &self.overlay.overlay_url())
            .await?;
        let mut status = obs.status().await?;
        status.message = format!(
            "Injected Browser Source ({}) into scene \"{scene}\"",
            self.overlay.overlay_url()
        );
        Ok(status)
    }

    pub async fn set_obs_overlay_visible(&self, enabled: bool) -> Result<ObsStatus> {
        if self.obs.lock().await.is_none() {
            let status = self.connect_obs().await?;
            if !status.connected {
                return Ok(status);
            }
        }
        let guard = self.obs.lock().await;
        let obs = guard.as_ref().context("OBS is not connected")?;
        let _ = obs.set_jhin_overlay_enabled(None, enabled).await?;
        let mut status = obs.status().await?;
        status.message = if enabled {
            "Overlay Browser Source enabled in OBS scene.".to_string()
        } else {
            "Overlay Browser Source hidden in OBS scene.".to_string()
        };
        Ok(status)
    }

    pub fn trigger_test_overlay_alert(
        &self,
        kind: String,
        label: String,
        sublabel: String,
    ) -> OverlayState {
        let alert = new_overlay_alert(kind, label, sublabel);
        let alert_id = alert.id.clone();
        self.overlay.push_alert(alert);
        self.emit_overlay_updated();
        self.spawn_overlay_clear(Duration::from_secs(5), move |st| {
            if st.last_alert.as_ref().map(|a| a.id.as_str()) == Some(alert_id.as_str()) {
                st.last_alert = None;
            }
        });
        self.overlay.current_state()
    }

    pub fn set_overlay_preview_mode(
        &self,
        in_active_match: bool,
        show_minimap_cover: bool,
        show_hud_pill: Option<bool>,
        show_queue_reel: Option<bool>,
    ) -> OverlayState {
        self.overlay.update_state(|st| {
            st.in_active_match = in_active_match;
            st.show_minimap_cover = show_minimap_cover;
            if let Some(v) = show_hud_pill {
                st.show_hud_pill = v;
            }
            if let Some(v) = show_queue_reel {
                st.show_queue_reel = v;
            }
        });
        self.emit_overlay_and_dashboard();
        self.overlay.current_state()
    }

    pub fn set_overlay_theme(&self, theme: OverlaySkinTheme) -> OverlayState {
        if let Ok(mut settings) = self.db.get_settings() {
            settings.last_played_skin_theme = theme;
            let _ = self.db.save_settings(&settings);
        }
        self.overlay.update_state(|st| {
            st.overlay_theme = theme;
            st.last_played_skin_theme = theme;
        });
        self.emit_overlay_and_dashboard();
        self.overlay.current_state()
    }

    pub async fn list_obs_scenes(&self) -> Result<Vec<String>> {
        let guard = self.obs.lock().await;
        if let Some(obs) = guard.as_ref() {
            obs.list_scenes().await
        } else {
            Ok(vec![
                "League Gameplay".to_string(),
                "Client / Lobby".to_string(),
            ])
        }
    }

    pub async fn trigger_scene_cut(&self, target_mode: &str) -> Result<OverlayState> {
        let settings = self.db.get_settings().unwrap_or_default();
        let is_to_game = target_mode == "to_game";

        let target_scene = if is_to_game {
            settings.game_scene_name.clone()
        } else {
            settings.lobby_scene_name.clone()
        };

        let cur = self.overlay.current_state();
        let stinger_theme = if cur.last_played_skin_theme != OverlaySkinTheme::Default {
            cur.last_played_skin_theme
        } else if cur.overlay_theme != OverlaySkinTheme::Default {
            cur.overlay_theme
        } else {
            settings.last_played_skin_theme
        };

        let skin_label = cur
            .last_played_skin_name
            .clone()
            .or_else(|| cur.active_skin_name.clone())
            .or_else(|| settings.last_played_skin_name.clone())
            .unwrap_or_else(|| "Signature Stage".to_string());

        let (headline, subline) = if is_to_game {
            (
                "The stage is set.".to_string(),
                format!("{skin_label} — Entering Rift"),
            )
        } else {
            (
                "Perfection isn't good enough.".to_string(),
                format!("{skin_label} — Returning to Client"),
            )
        };

        let transition_id = Uuid::new_v4().to_string();
        let transition = OverlayTransition {
            id: transition_id.clone(),
            kind: if is_to_game {
                "to_game".to_string()
            } else {
                "to_lobby".to_string()
            },
            headline,
            subline,
            theme: stinger_theme,
        };

        self.overlay.update_state(|st| {
            st.transition_stinger = Some(transition);
            st.in_active_match = is_to_game;
            if !is_to_game && st.last_played_skin_theme != OverlaySkinTheme::Default {
                st.overlay_theme = st.last_played_skin_theme;
            }
        });
        self.emit_overlay_and_dashboard();
        self.spawn_overlay_clear(Duration::from_secs(2), move |st| {
            if st
                .transition_stinger
                .as_ref()
                .map(|t| t.id.as_str())
                == Some(transition_id.as_str())
            {
                st.transition_stinger = None;
            }
        });

        // Wait ~480ms so the stinger curtain closes completely before cutting the OBS scene behind it.
        if let Some(scene_name) = target_scene.filter(|s| !s.trim().is_empty()) {
            let obs_opt = self.obs.lock().await.clone();
            if let Some(obs) = obs_opt {
                tokio::spawn(async move {
                    tokio::time::sleep(Duration::from_millis(480)).await;
                    if let Err(err) = obs.set_program_scene(&scene_name).await {
                        warn!(scene = %scene_name, error = %err, "OBS auto scene switch failed");
                    }
                });
            }
        }

        Ok(self.overlay.current_state())
    }

    pub async fn prepare_editor_proxy(&self, clip_id: &str) -> Result<ProxyMediaResult> {
        let clip = self
            .db
            .get_clip(clip_id)?
            .with_context(|| format!("clip {clip_id} not found"))?;
        let raw_path = PathBuf::from(&clip.raw_clip_path);
        let source_path = if raw_path.is_file() {
            raw_path
        } else if let Some(rendered) = clip.rendered_short_path.as_deref().map(PathBuf::from).filter(|p| p.is_file()) {
            rendered
        } else {
            bail!("no local media source found for clip {clip_id}");
        };

        let proxy_rel = format!("proxies/{clip_id}_360p_v2.mp4");
        let proxy_path = self.library_dir.join(&proxy_rel);
        let info = StudioEditorEngine::generate_edit_proxy(&self.sidecar, &source_path, &proxy_path).await?;
        Ok(ProxyMediaResult {
            clip_id: clip_id.to_string(),
            proxy_url: self.overlay.media_url_for(&proxy_rel),
            duration_sec: info.duration_sec,
        })
    }

    pub async fn get_audio_waveform(&self, track_id: &str) -> Result<AudioWaveformPeaks> {
        let track = self
            .db
            .list_music_tracks()?
            .into_iter()
            .find(|t| t.id == track_id)
            .with_context(|| format!("music track {track_id} not found"))?;
        let path = PathBuf::from(&track.file_path);
        StudioEditorEngine::extract_audio_peaks(&self.sidecar, track_id, &path, 120).await
    }

    pub async fn render_editor_project(&self, project: EditorProject) -> Result<EditorExportResult> {
        if project.segments.is_empty() {
            bail!("add at least one clip segment to export from Studio Editor");
        }
        let mut project = project;
        if project.audio_stream_index.is_none() {
            if let Ok(settings) = self.db.get_settings() {
                project.audio_stream_index = settings.game_audio_track_index;
            }
        }
        let stem = MediaRenderer::unique_output_stem("editor_short");
        let out_rel = format!("exports/{stem}.mp4");
        let out_path = self.library_dir.join(&out_rel);
        let temp_dir = self.library_dir.join("exports").join(format!("tmp_{stem}"));

        let music_path = if let Some(ref tid) = project.music_track_id {
            self.db
                .list_music_tracks()?
                .into_iter()
                .find(|t| &t.id == tid)
                .map(|t| PathBuf::from(t.file_path))
                .filter(|p| p.is_file())
        } else {
            None
        };

        let duration_sec = StudioEditorEngine::render_editor_project(
            &self.sidecar,
            &project,
            music_path.as_deref(),
            &out_path,
            &temp_dir,
        )
        .await?;
        let _ = std::fs::remove_dir_all(&temp_dir);

        let probed = self.sidecar.probe_media(&out_path).await?;
        let media_url = self.overlay.media_url_for(&out_rel);
        let new_clip_id = format!("clip_{}", &Uuid::new_v4().simple().to_string()[..10]);
        let thumb_rel = format!("thumbs/{new_clip_id}.png");
        let thumb_path = self.library_dir.join(&thumb_rel);
        let _ = MediaRenderer::extract_thumbnail(
            &self.sidecar,
            &out_path,
            (duration_sec * 0.5).max(0.2),
            &thumb_path,
        )
        .await;

        let clip = ClipRecord {
            id: new_clip_id,
            match_id: "STUDIO_EDITOR".to_string(),
            created_at: Utc::now().to_rfc3339(),
            tags: Vec::new(),
            enemy_champion: None,
            kill_streak: None,
            min_hp_pct: 100.0,
            raw_clip_path: out_path.to_string_lossy().to_string(),
            rendered_short_path: Some(out_path.to_string_lossy().to_string()),
            rendered_media_url: Some(media_url.clone()),
            raw_media_url: Some(media_url.clone()),
            thumbnail_url: if thumb_path.is_file() {
                Some(self.overlay.media_url_for(&thumb_rel))
            } else {
                None
            },
            duration_sec,
            trim_start_sec: 0.0,
            trim_end_sec: duration_sec,
            pan_keyframes: Vec::new(),
            suggested_title: project.title.clone(),
            suggested_hashtags: "#LeagueOfLegends #Jhin #LoLShorts".to_string(),
            used_in_short: false,
            used_in_montage_id: None,
            is_recovered_from_short: false,
            preserve_original_audio: project.game_audio_volume > 0.01,
            edit_template: EditTemplate::CleanVertical,
        };
        if let Err(err) = self.db.upsert_clip(&clip) {
            warn!(error = %err, "failed adding Studio Editor export into clip library");
        } else {
            let rebased = rebase_clip_urls(&self.overlay.base_url(), clip);
            self.emit_event("clip:created", &rebased);
            let _ = self.refresh_queue_reel_urls();
            self.emit_overlay_and_dashboard();
        }

        Ok(EditorExportResult {
            output_path: out_path.to_string_lossy().to_string(),
            media_url,
            duration_sec,
            width: probed.width,
            height: probed.height,
            title: project.title,
        })
    }

    /// Exports a crisp thumbnail / cover PNG from the clip at `time_sec` (`"short_9x16"` or `"stream_16x9"`).
    pub async fn export_clip_cover(
        &self,
        clip_id: &str,
        time_sec: f64,
        aspect: &str,
    ) -> Result<CoverExportResult> {
        let clip = self
            .db
            .get_clip(clip_id)?
            .with_context(|| format!("clip {clip_id} not found"))?;
        let settings = self.db.get_settings()?;
        let raw = PathBuf::from(&clip.raw_clip_path);
        let source_path = if raw.is_file() {
            raw
        } else {
            clip.rendered_short_path
                .as_deref()
                .map(PathBuf::from)
                .filter(|p| p.is_file())
                .unwrap_or(raw)
        };

        let cover_rel = format!("covers/cover_{clip_id}_{}.png", unix_ms());
        let cover_path = self.library_dir.join(&cover_rel);
        let (width, height) = MediaRenderer::export_cover_frame(
            &self.sidecar,
            &source_path,
            time_sec,
            aspect,
            settings.watermark_enabled,
            &cover_path,
        )
        .await?;

        Ok(CoverExportResult {
            output_path: cover_path.to_string_lossy().to_string(),
            media_url: self.overlay.media_url_for(&cover_rel),
            width,
            height,
            aspect: aspect.to_string(),
            time_sec: time_sec.max(0.0),
        })
    }

    /// Triggers an on-stream Picture-in-Picture Instant Replay inside `/overlay`.
    pub fn trigger_instant_replay(&self, clip_id: Option<String>) -> Result<OverlayState> {
        let base_url = self.overlay.base_url();
        let clip = if let Some(id) = clip_id.filter(|s| !s.trim().is_empty()) {
            self.db
                .get_clip(id.trim())?
                .with_context(|| format!("clip `{id}` not found"))?
        } else {
            self.db
                .list_clips(&ClipFilter::default())?
                .into_iter()
                .find(|c| c.rendered_media_url.is_some() || c.raw_media_url.is_some())
                .context("no playable highlight clip available for instant replay")?
        };
        let clip = rebase_clip_urls(&base_url, clip);
        let video_url = clip
            .rendered_media_url
            .clone()
            .or_else(|| clip.raw_media_url.clone())
            .with_context(|| format!("clip `{}` has no playable media URL", clip.id))?;
        let headline = clip
            .enemy_champion
            .as_deref()
            .filter(|s| !s.trim().is_empty())
            .map(|c| format!("vs {c}"))
            .unwrap_or_else(|| "Highlight Replay".to_string());
        let subline = clip.suggested_title.clone();
        let duration_sec = (clip.trim_end_sec - clip.trim_start_sec)
            .max(clip.duration_sec)
            .clamp(3.0, 30.0);

        let replay_id = Uuid::new_v4().to_string();
        self.overlay.update_state(|st| {
            st.instant_replay = Some(OverlayInstantReplay {
                id: replay_id.clone(),
                clip_id: clip.id,
                video_url,
                headline,
                subline,
                duration_sec,
            });
        });
        self.emit_overlay_and_dashboard();
        let clear_after = Duration::from_secs_f64((duration_sec + 2.5).clamp(4.0, 35.0));
        self.spawn_overlay_clear(clear_after, move |st| {
            if st.instant_replay.as_ref().map(|r| r.id.as_str()) == Some(replay_id.as_str()) {
                st.instant_replay = None;
            }
        });
        Ok(self.overlay.current_state())
    }

    /// Dismisses any active on-stream Instant Replay PiP card immediately.
    pub fn dismiss_instant_replay(&self) -> OverlayState {
        self.overlay.update_state(|st| {
            st.instant_replay = None;
        });
        self.emit_overlay_and_dashboard();
        self.overlay.current_state()
    }

    /// Feature #9: Parses Riot telemetry `.jsonl` logs (or synthesizes from captured clips) into copy-ready YouTube stream chapters.
    pub fn generate_stream_chapters(
        &self,
        flight_log_path: Option<String>,
        vod_offset_sec: Option<f64>,
    ) -> Result<StreamChaptersResult> {
        let offset = vod_offset_sec.unwrap_or(0.0).max(0.0);
        let flights_dir = self.library_dir.join("flights");
        let resolved_log = resolve_flight_log_candidate(
            flight_log_path.as_deref(),
            self.last_flight_log_path.lock().as_deref(),
            &flights_dir,
        );

        let (chapters, youtube_text, total_matches, total_highlights, source_label) =
            if let Some(ref path) = resolved_log {
                match generate_chapters_from_flight_log(path, offset) {
                    Ok((chaps, text, matches, highlights)) if !chaps.is_empty() => (
                        chaps,
                        text,
                        matches,
                        highlights,
                        path.to_string_lossy().to_string(),
                    ),
                    _ => self.synthesize_chapters_from_clips(offset)?,
                }
            } else {
                self.synthesize_chapters_from_clips(offset)?
            };

        let chapters_dir = self.library_dir.join("chapters");
        std::fs::create_dir_all(&chapters_dir)?;
        let out_file = format!("stream_chapters_{}.txt", Utc::now().format("%Y%m%d_%H%M%S"));
        let out_path = chapters_dir.join(out_file);
        std::fs::write(&out_path, &youtube_text)?;
        let _ = std::fs::write(chapters_dir.join("latest_stream_chapters.txt"), &youtube_text);

        Ok(StreamChaptersResult {
            source_flight_log: source_label,
            output_path: out_path.to_string_lossy().to_string(),
            chapters,
            youtube_text,
            total_matches,
            total_highlights,
        })
    }

    fn synthesize_chapters_from_clips(
        &self,
        vod_offset_sec: f64,
    ) -> Result<(Vec<StreamChapter>, String, usize, usize, String)> {
        let clips = self.db.list_clips(&ClipFilter::default())?;
        let mut chapters = vec![StreamChapter {
            offset_sec: 0.0,
            timestamp_label: format_youtube_timestamp(0.0),
            title: "Stream Start — Lobby".to_string(),
            kind: "lobby".to_string(),
        }];

        let mut cursor = vod_offset_sec.max(15.0);
        let mut ordered: Vec<_> = clips.into_iter().rev().collect();
        if ordered.len() > 24 {
            ordered = ordered.split_off(ordered.len() - 24);
        }

        if !ordered.is_empty() {
            let game_t = cursor;
            chapters.push(StreamChapter {
                offset_sec: game_t,
                timestamp_label: format_youtube_timestamp(game_t),
                title: "Game 1 — Jhin Highlight Session".to_string(),
                kind: "match_start".to_string(),
            });
            cursor += 90.0;
        }

        let highlight_count = ordered.len();
        for clip in &ordered {
            let enemy = clip
                .enemy_champion
                .as_deref()
                .map(str::trim)
                .filter(|s| !s.is_empty())
                .unwrap_or("Enemy");
            let label = if clip.tags.contains(&PlayTag::CurtainCall) {
                format!("Curtain Call Snipe vs {enemy}")
            } else if clip.tags.contains(&PlayTag::ClutchLowHp) {
                format!("Low-HP Clutch vs {enemy}")
            } else if clip.tags.contains(&PlayTag::Multikill) {
                format!("Multikill vs {enemy}")
            } else if clip.tags.contains(&PlayTag::ObjectiveSteal) {
                "Objective Steal".to_string()
            } else {
                format!("1v1 Outplay vs {enemy}")
            };
            chapters.push(StreamChapter {
                offset_sec: cursor,
                timestamp_label: format_youtube_timestamp(cursor),
                title: label,
                kind: "highlight".to_string(),
            });
            cursor += 85.0;
        }

        let youtube_text = format_youtube_chapters_text(&chapters);
        Ok((
            chapters,
            youtube_text,
            usize::from(highlight_count > 0),
            highlight_count,
            "clip_library_fallback".to_string(),
        ))
    }

    pub async fn run_demo_match_simulation(&self) -> Result<DemoSimResult> {
        self.emit_sim_progress(
            "prepare",
            "Preparing 1080p60 synthetic match fixture…",
            10,
        );
        let fixture_mp4 = self.ensure_demo_fixture_mp4().await?;
        self.emit_sim_progress(
            "telemetry",
            "Starting local Riot TLS simulator & Flight Recorder…",
            22,
        );
        let sim = RiotSimulator::start_demo_jhin_match(0, Duration::from_millis(120)).await?;
        let flight_log_path = self
            .library_dir
            .join("flights")
            .join(format!("sim_{}.jsonl", unix_ms()));

        let result = self
            .run_simulated_session(&sim.base_url(), &fixture_mp4, &flight_log_path)
            .await;
        sim.shutdown();
        result
    }

    pub async fn replay_flight_recording(&self, jsonl_path: &str) -> Result<DemoSimResult> {
        let path = PathBuf::from(jsonl_path.trim());
        if !path.is_file() {
            bail!("flight recording file not found: {}", path.display());
        }
        self.emit_sim_progress("prepare", "Loading Flight Recorder snapshot log…", 10);
        let fixture_mp4 = self.ensure_demo_fixture_mp4().await?;
        self.emit_sim_progress(
            "telemetry",
            "Replaying saved TLS telemetry frames…",
            22,
        );
        let sim = RiotSimulator::start_from_flight_log(&path, 0, 25.0).await?;
        let replay_log_copy = self
            .library_dir
            .join("flights")
            .join(format!("replay_{}.jsonl", unix_ms()));

        let result = self
            .run_simulated_session(&sim.base_url(), &fixture_mp4, &replay_log_copy)
            .await;
        sim.shutdown();
        result
    }

    async fn run_simulated_session(
        &self,
        riot_base_url: &str,
        fixture_mp4: &Path,
        flight_log_path: &Path,
    ) -> Result<DemoSimResult> {
        // Always run simulated/replayed sessions against an isolated MockObsServer backed by the
        // 22s 1080p60 synthetic match fixture — never hijack a live connected OBS instance (which
        // would only record ~1.1s of a blank local scene during an accelerated simulation).
        let real_obs_connected = self.obs.lock().await.is_some();
        let mock = MockObsServer::start(MockObsConfig {
            password: Some("jhin4".to_string()),
            fixture_output_path: Some(fixture_mp4.to_path_buf()),
            source_record_output_path: Some(fixture_mp4.to_path_buf()),
            initial_scene: "League Gameplay".to_string(),
            chapters_supported: true,
        })
        .await?;
        let obs_ctrl = ObsController::connect("127.0.0.1", mock.port(), Some("jhin4")).await?;
        let used_real_obs = false;

        self.emit_sim_progress(
            "events",
            "Capturing kills, <20% HP clutch & chapters…",
            40,
        );

        let (tx, mut rx) = mpsc::channel::<RiotLifecycleEvent>(64);
        let poller = RiotPoller::new(
            riot_base_url.to_string(),
            Duration::from_millis(40),
            tx,
            Some(flight_log_path.to_path_buf()),
        )?;
        let poller_handle = poller.spawn();

        let mut match_id = String::new();
        let mut raw_candidates: Vec<CandidateEvent> = Vec::new();
        let mut match_won: Option<bool> = None;

        let loop_res: Result<Option<PathBuf>> = tokio::time::timeout(Duration::from_secs(30), async {
            let mut recording_path: Option<PathBuf> = None;
            while let Some(ev) = rx.recv().await {
                match ev {
                    RiotLifecycleEvent::MatchStarted {
                        match_id: mid,
                        champion_name,
                        skin_id,
                        skin_name,
                        ..
                    } => {
                        match_id = mid.clone();
                        let detected_theme = resolve_overlay_skin_theme(
                            &champion_name,
                            skin_id,
                            skin_name.as_deref(),
                            None,
                        );
                        let log_str = flight_log_path.to_string_lossy().to_string();
                        *self.last_flight_log_path.lock() = Some(log_str.clone());
                        self.db.record_match_start(&mid, Some(&log_str))?;
                        let _ = obs_ctrl.start_match_recording(false, None).await;
                        self.overlay.update_state(|st| {
                            st.riot_connected = true;
                            st.obs_connected = true;
                            st.obs_recording = true;
                            st.in_active_match = true;
                            st.active_champion = champion_name;
                            st.active_skin_id = skin_id;
                            st.active_skin_name = skin_name;
                            st.overlay_theme = detected_theme;
                            st.current_kills = 0;
                            st.current_deaths = 0;
                            st.current_assists = 0;
                        });
                        self.emit_overlay_updated();
                    }
                    RiotLifecycleEvent::StatsUpdated {
                        kills,
                        deaths,
                        assists,
                        ..
                    } => {
                        self.overlay.update_state(|st| {
                            st.current_kills = kills;
                            st.current_deaths = deaths;
                            st.current_assists = assists;
                        });
                        self.emit_overlay_updated();
                    }
                    RiotLifecycleEvent::CandidateDetected(candidate) => {
                        let chapter_label = candidate
                            .victim_champion
                            .as_deref()
                            .map(|c| format!("vs {c}"))
                            .unwrap_or_else(|| "Highlight".to_string());
                        let _ = obs_ctrl.add_highlight_chapter(&chapter_label).await;
                        self.handle_candidate_live_effects(&candidate).await;
                        raw_candidates.push(candidate);
                    }
                    RiotLifecycleEvent::MatchEnded { match_id: mid, won } => {
                        match_id = mid.clone();
                        match_won = won;
                        self.db.record_match_end(&mid, won)?;
                        recording_path = obs_ctrl.stop_match_recording(false, None).await?;
                        self.overlay.update_state(|st| {
                            st.in_active_match = false;
                            st.obs_recording = false;
                            match won {
                                Some(true) => st.session_wins += 1,
                                Some(false) => st.session_losses += 1,
                                None => {}
                            }
                        });
                        break;
                    }
                }
            }
            Ok(recording_path)
        })
        .await
        .context("timed out waiting for simulated Riot match session to finish")?;

        let _ = poller_handle.shutdown().await;
        mock.shutdown();

        // Restore live hardware LEDs back to real connected OBS/Riot status after simulation finishes.
        self.overlay.update_state(|st| {
            st.riot_connected = false;
            st.obs_connected = real_obs_connected;
            st.obs_recording = false;
            st.in_active_match = false;
        });
        self.emit_overlay_and_dashboard();

        let recording_path = loop_res?.unwrap_or_else(|| fixture_mp4.to_path_buf());
        let final_source = if recording_path.is_file() {
            recording_path
        } else {
            fixture_mp4.to_path_buf()
        };

        if match_id.is_empty() {
            bail!("simulated match ended without MatchStarted event");
        }
        let _ = match_won;

        let clips = self
            .process_recorded_match(&match_id, &final_source, raw_candidates)
            .await?;

        let flight_log_str = flight_log_path.to_string_lossy().to_string();
        let _ = self.generate_stream_chapters(Some(flight_log_str.clone()), None);

        self.emit_sim_progress("complete", "Simulation finished — Shorts ready", 100);

        Ok(DemoSimResult {
            match_id,
            clips,
            flight_log_path: flight_log_str,
            used_real_obs,
        })
    }

    async fn handle_candidate_live_effects(&self, candidate: &CandidateEvent) {
        if candidate.is_fourth_kill_milestone {
            let sublabel = candidate
                .victim_champion
                .as_deref()
                .map(|c| format!("Curtain Call Finale vs {c}"))
                .unwrap_or_else(|| "Quadra Kill Execution".to_string());
            self.overlay
                .push_alert(new_overlay_alert("four", "In carnage, I bloom.", sublabel));
            self.emit_overlay_updated();
        } else if candidate.tags.contains(&PlayTag::ClutchLowHp) {
            let sublabel = candidate
                .victim_champion
                .as_deref()
                .map(|c| {
                    format!(
                        "{:.0}% HP 1v1 Survival vs {c}",
                        candidate.min_hp_pct_window * 100.0
                    )
                })
                .unwrap_or_else(|| "Low HP 1v1 Survival".to_string());
            self.overlay.push_alert(new_overlay_alert(
                "clutch",
                "Art requires a certain cruelty.",
                sublabel,
            ));
            self.emit_overlay_updated();
        } else if candidate.tags.contains(&PlayTag::Multikill) {
            let sublabel = candidate
                .victim_champion
                .as_deref()
                .map(|c| format!("Multikill vs {c}"))
                .unwrap_or_else(|| "Rapid Multikill".to_string());
            self.overlay.push_alert(new_overlay_alert(
                "multikill",
                "Smile! Everyone is watching.",
                sublabel,
            ));
            self.emit_overlay_updated();
        }
    }

    async fn process_recorded_match(
        &self,
        match_id: &str,
        recording_path: &Path,
        raw_candidates: Vec<CandidateEvent>,
    ) -> Result<Vec<ClipRecord>> {
        let settings = self.db.get_settings()?;
        let video_info = self.sidecar.probe_media(recording_path).await?;
        if !video_info.duration_sec.is_finite() || video_info.duration_sec < 0.5 {
            bail!(
                "recorded match video is too short to slice ({:.2}s): {}",
                video_info.duration_sec,
                recording_path.display()
            );
        }
        let candidates = coalesce_candidates(raw_candidates);

        // Determine if timeline was accelerated (e.g. demo simulator / flight replay) vs real-time OBS recording.
        let max_event_time = candidates
            .iter()
            .map(|c| c.event_time_sec)
            .fold(0.0_f64, f64::max);
        let max_rec_offset = candidates
            .iter()
            .map(|c| c.recording_offset_sec)
            .fold(0.0_f64, f64::max);
        let use_event_time =
            max_event_time > (max_rec_offset * 1.8).max(0.5) && max_event_time <= video_info.duration_sec + 2.0;

        let mut created_clips = Vec::with_capacity(candidates.len());
        let mut new_curtain_calls = 0_u32;
        let total_candidates = candidates.len().max(1);

        for (idx, ev) in candidates.into_iter().enumerate() {
            let pct = 50 + (((idx + 1) * 45) / total_candidates) as u8;
            let vs_label = ev.victim_champion.as_deref().unwrap_or("target");
            self.emit_sim_progress(
                "rendering",
                &format!(
                    "Slicing & rendering Short {}/{} (vs {vs_label})…",
                    idx + 1,
                    total_candidates
                ),
                pct,
            );

            let anchor = if use_event_time {
                ev.event_time_sec
            } else {
                ev.recording_offset_sec
            };

            let safe_anchor = if anchor.is_finite() {
                anchor.max(0.0)
            } else {
                0.0
            };
            let max_start = (video_info.duration_sec - 3.5).max(0.0);
            let slice_start = (safe_anchor - 4.5).max(0.0).min(max_start);
            let min_end = (slice_start + 3.0).min(video_info.duration_sec);
            let slice_end = (safe_anchor + 2.5)
                .max(min_end)
                .min(video_info.duration_sec);
            let slice_dur = (slice_end - slice_start).max(0.5);

            let clip_id = format!("clip_{}", &Uuid::new_v4().simple().to_string()[..10]);
            let raw_rel = format!("raw/{clip_id}.mp4");
            let raw_path = self.library_dir.join(&raw_rel);
            let short_rel = format!("shorts/{clip_id}.mp4");
            let short_path = self.library_dir.join(&short_rel);
            let thumb_rel = format!("thumbs/{clip_id}.png");
            let thumb_path = self.library_dir.join(&thumb_rel);

            MediaRenderer::extract_raw_slice(
                &self.sidecar,
                recording_path,
                slice_start,
                slice_dur,
                &raw_path,
            )
            .await?;

            let cc_analysis = VisionAnalyzer::detect_curtain_call(&self.sidecar, &raw_path).await?;
            let mut tags = ev.tags.clone();
            if cc_analysis.is_curtain_call && !tags.contains(&PlayTag::CurtainCall) {
                tags.push(PlayTag::CurtainCall);
                new_curtain_calls += 1;
            }

            let pan_keyframes =
                VisionAnalyzer::compute_jhin_pan_keyframes(&self.sidecar, &raw_path).await?;

            let music_path = self.pick_music_path(&tags)?;
            let edit_template = recommend_template_for_tags(&tags, ev.min_hp_pct_window);
            let opts = RenderShortOptions {
                trim_start_sec: 0.0,
                trim_end_sec: slice_dur,
                pan_keyframes: pan_keyframes.clone(),
                is_curtain_call: cc_analysis.is_curtain_call,
                watermark_enabled: settings.watermark_enabled,
                preserve_original_audio: true,
                music_track_path: music_path,
                game_audio_volume: settings.game_audio_volume,
                music_audio_volume: settings.music_audio_volume,
                music_offset_sec: 0.0,
                audio_stream_index: settings.game_audio_track_index,
                edit_template,
            };

            let rendered_dur =
                MediaRenderer::render_single_short(&self.sidecar, &raw_path, &short_path, &opts)
                    .await?;
            MediaRenderer::extract_thumbnail(
                &self.sidecar,
                &short_path,
                (rendered_dur * 0.5).max(0.2),
                &thumb_path,
            )
            .await?;

            let (suggested_title, suggested_hashtags) =
                MediaRenderer::generate_jnr_metadata(&tags, ev.victim_champion.as_deref(), None);

            let clip = ClipRecord {
                id: clip_id,
                match_id: match_id.to_string(),
                created_at: Utc::now().to_rfc3339(),
                tags,
                enemy_champion: ev.victim_champion.clone(),
                kill_streak: ev.kill_streak,
                min_hp_pct: (ev.min_hp_pct_window * 100.0).round(),
                raw_clip_path: raw_path.to_string_lossy().to_string(),
                rendered_short_path: Some(short_path.to_string_lossy().to_string()),
                rendered_media_url: Some(self.overlay.media_url_for(&short_rel)),
                raw_media_url: Some(self.overlay.media_url_for(&raw_rel)),
                thumbnail_url: Some(self.overlay.media_url_for(&thumb_rel)),
                duration_sec: rendered_dur,
                trim_start_sec: 0.0,
                trim_end_sec: rendered_dur,
                pan_keyframes,
                suggested_title,
                suggested_hashtags,
                used_in_short: false,
                used_in_montage_id: None,
                is_recovered_from_short: false,
                preserve_original_audio: true,
                edit_template,
            };

            self.db.upsert_clip(&clip)?;
            self.emit_event("clip:created", &clip);
            created_clips.push(clip);
        }

        if new_curtain_calls > 0 {
            self.overlay.update_state(|st| {
                st.curtain_call_snipes_today = st.curtain_call_snipes_today.saturating_add(new_curtain_calls);
            });
        }
        self.refresh_queue_reel_urls()?;
        self.emit_overlay_and_dashboard();

        info!(
            match_id = %match_id,
            clips = created_clips.len(),
            curtain_calls = new_curtain_calls,
            "processed match highlights"
        );
        Ok(created_clips)
    }

    async fn ensure_demo_fixture_mp4(&self) -> Result<PathBuf> {
        let fixture_mp4 = self.library_dir.join("fixtures").join("demo_jhin_match.mp4");
        if !fixture_mp4.is_file() {
            SyntheticFixtureGenerator::generate_jhin_match_fixture(&self.sidecar, &fixture_mp4)
                .await?;
        }
        Ok(fixture_mp4)
    }

    async fn create_sample_edited_montage_fixture(&self) -> Result<PathBuf> {
        let fixture_mp4 = self.ensure_demo_fixture_mp4().await?;
        let tmp_dir = self.library_dir.join("fixtures");
        let seg1_raw = tmp_dir.join("sample_seg1_raw.mp4");
        let seg2_raw = tmp_dir.join("sample_seg2_raw.mp4");
        let seg1_short = tmp_dir.join("sample_seg1_short.mp4");
        let seg2_short = tmp_dir.join("sample_seg2_short.mp4");
        let sample_montage = tmp_dir.join("sample_edited_montage.mp4");

        MediaRenderer::extract_raw_slice(&self.sidecar, &fixture_mp4, 3.0, 4.5, &seg1_raw).await?;
        MediaRenderer::extract_raw_slice(&self.sidecar, &fixture_mp4, 14.0, 4.5, &seg2_raw).await?;

        let music = self.pick_music_path(&[PlayTag::CurtainCall])?;
        let opts1 = RenderShortOptions {
            is_curtain_call: false,
            watermark_enabled: true,
            ..Default::default()
        };
        let opts2 = RenderShortOptions {
            is_curtain_call: true,
            watermark_enabled: true,
            ..Default::default()
        };
        MediaRenderer::render_single_short(&self.sidecar, &seg1_raw, &seg1_short, &opts1).await?;
        MediaRenderer::render_single_short(&self.sidecar, &seg2_raw, &seg2_short, &opts2).await?;

        MediaRenderer::render_sniper_montage(
            &self.sidecar,
            &[seg1_short, seg2_short],
            music.as_deref(),
            &sample_montage,
            0.65,
            0.45,
            true,
        )
        .await?;
        Ok(sample_montage)
    }

    fn pick_music_path(&self, tags: &[PlayTag]) -> Result<Option<PathBuf>> {
        let tracks = self.db.list_music_tracks()?;
        if tracks.is_empty() {
            return Ok(None);
        }
        let want_sniper = tags.contains(&PlayTag::CurtainCall);
        let picked = tracks
            .iter()
            .find(|t| {
                let p = Path::new(&t.file_path);
                p.is_file()
                    && (!want_sniper || t.category.to_ascii_lowercase().contains("sniper"))
            })
            .or_else(|| tracks.iter().find(|t| Path::new(&t.file_path).is_file()));
        Ok(picked.map(|t| PathBuf::from(&t.file_path)))
    }

    fn refresh_queue_reel_urls(&self) -> Result<()> {
        let clips = self.db.list_clips(&ClipFilter::default())?;
        let urls = collect_queue_reel_urls(&self.overlay.base_url(), &clips);
        self.overlay.update_state(|st| {
            st.queue_reel_urls = urls;
        });
        Ok(())
    }

    fn emit_overlay_updated(&self) {
        let st = self.overlay.current_state();
        self.emit_event("overlay:updated", &st);
    }

    fn spawn_overlay_clear(
        &self,
        delay: Duration,
        mutate: impl FnOnce(&mut OverlayState) + Send + 'static,
    ) {
        let overlay = self.overlay.clone();
        let handle = self.app_handle.lock().clone();
        tokio::spawn(async move {
            tokio::time::sleep(delay).await;
            overlay.update_state(mutate);
            if let Some(app) = handle {
                use tauri::Emitter;
                let _ = app.emit("overlay:updated", overlay.current_state());
            }
        });
    }

    fn emit_overlay_and_dashboard(&self) {
        self.emit_overlay_updated();
        if let Some(handle) = self.app_handle.lock().as_ref() {
            use tauri::Emitter;
            if let (Ok(settings), Ok(clips), Ok(montages)) = (
                self.db.get_settings(),
                self.db.list_clips(&ClipFilter::default()),
                self.db.list_montages(),
            ) {
                let dash = DashboardState {
                    settings,
                    overlay: self.overlay.current_state(),
                    overlay_url: self.overlay.overlay_url(),
                    clips_count: clips.len(),
                    montages_count: montages.len(),
                    ffmpeg_encoder: "auto".to_string(),
                    last_flight_log_path: self.last_flight_log_path.lock().clone(),
                };
                let _ = handle.emit("dashboard:updated", dash);
            }
        }
    }

    fn emit_sim_progress(&self, stage: &str, detail: &str, percent: u8) {
        self.emit_event(
            "simulation:progress",
            &serde_json::json!({
                "stage": stage,
                "detail": detail,
                "percent": percent,
            }),
        );
    }

    fn emit_event<T: serde::Serialize + Clone>(&self, event_name: &str, payload: &T) {
        if let Some(handle) = self.app_handle.lock().as_ref() {
            use tauri::Emitter;
            if let Err(err) = handle.emit(event_name, payload.clone()) {
                debug!("failed emitting tauri event {event_name}: {err}");
            }
        }
    }
}

fn recommend_template_for_tags(tags: &[PlayTag], min_hp_pct_window: f64) -> EditTemplate {
    if tags.contains(&PlayTag::CurtainCall) {
        EditTemplate::SniperPunch
    } else if tags.contains(&PlayTag::ClutchLowHp) || min_hp_pct_window < 0.25 {
        EditTemplate::ClutchImpact
    } else {
        EditTemplate::JnrSignature
    }
}

fn infer_youtube_metadata(
    raw_title: &str,
) -> (Option<String>, Vec<PlayTag>, EditTemplate, Option<String>) {
    let lower = raw_title.to_ascii_lowercase();
    let champ_aliases: &[(&str, &str)] = &[
        ("caitlyn", "Caitlyn"),
        ("cait", "Caitlyn"),
        ("ezreal", "Ezreal"),
        ("thresh", "Thresh"),
        ("lux", "Lux"),
        ("syndra", "Syndra"),
        ("miss fortune", "Miss Fortune"),
        ("ashe", "Ashe"),
        ("jinx", "Jinx"),
        ("draven", "Draven"),
        ("lucian", "Lucian"),
        ("kai'sa", "Kai'Sa"),
        ("kaisa", "Kai'Sa"),
        ("vayne", "Vayne"),
        ("samira", "Samira"),
        ("tristana", "Tristana"),
        ("xerath", "Xerath"),
        ("yasuo", "Yasuo"),
        ("zed", "Zed"),
        ("blitzcrank", "Blitzcrank"),
        ("nautilus", "Nautilus"),
    ];

    let enemy = champ_aliases
        .iter()
        .find(|(needle, _)| lower.contains(needle))
        .map(|(_, canonical)| (*canonical).to_string());

    let mut tags = vec![PlayTag::Recovered];
    if lower.contains("1v1") || lower.contains("wanted") {
        tags.push(PlayTag::Solo1v1);
    }
    if lower.contains("chasing") || lower.contains("run") || lower.contains("clutch") {
        tags.push(PlayTag::ClutchLowHp);
    }
    if lower.contains("sniper") || lower.contains("ult") {
        tags.push(PlayTag::CurtainCall);
    }

    let template = if tags.contains(&PlayTag::ClutchLowHp) {
        EditTemplate::ClutchImpact
    } else if tags.contains(&PlayTag::CurtainCall) {
        EditTemplate::SniperPunch
    } else {
        EditTemplate::JnrSignature
    };

    let clean_label = raw_title
        .split('#')
        .next()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_string);

    (enemy, tags, template, clean_label)
}

fn find_yt_dlp_binary() -> Option<PathBuf> {
    let bin_name = if cfg!(target_os = "windows") {
        "yt-dlp.exe"
    } else {
        "yt-dlp"
    };
    let mut dirs = Vec::new();
    if let Ok(exe) = std::env::current_exe() {
        if let Some(parent) = exe.parent() {
            dirs.push(parent.join("bin"));
            dirs.push(parent.join("resources").join("bin"));
            dirs.push(parent.to_path_buf());
        }
    }
    dirs.push(PathBuf::from("/opt/homebrew/bin"));
    dirs.push(PathBuf::from("/usr/local/bin"));
    if let Some(path_env) = std::env::var_os("PATH") {
        dirs.extend(std::env::split_paths(&path_env));
    }
    dirs.into_iter()
        .map(|d| d.join(bin_name))
        .find(|p| p.is_file())
}

fn ensure_library_dirs(root: &Path) -> Result<()> {
    for sub in [
        "raw",
        "shorts",
        "thumbs",
        "montages",
        "recovered",
        "youtube_imports",
        "proxies",
        "exports",
        "covers",
        "chapters",
        "music",
        "flights",
        "fixtures",
    ] {
        std::fs::create_dir_all(root.join(sub))?;
    }
    Ok(())
}

/// Rewrites any stored `http://127.0.0.1:<old_port>/media/...` URL to the active overlay server base URL.
fn rebase_media_url(base_url: &str, url: Option<String>) -> Option<String> {
    url.map(|raw| {
        if let Some(idx) = raw.find("/media/") {
            format!("{}{}", base_url.trim_end_matches('/'), &raw[idx..])
        } else {
            raw
        }
    })
}

fn rebase_clip_urls(base_url: &str, mut clip: ClipRecord) -> ClipRecord {
    clip.rendered_media_url = rebase_media_url(base_url, clip.rendered_media_url);
    clip.raw_media_url = rebase_media_url(base_url, clip.raw_media_url);
    clip.thumbnail_url = rebase_media_url(base_url, clip.thumbnail_url);
    clip
}

fn collect_queue_reel_urls(base_url: &str, clips: &[ClipRecord]) -> Vec<String> {
    clips
        .iter()
        .filter_map(|c| rebase_media_url(base_url, c.rendered_media_url.clone()))
        .take(8)
        .collect()
}

fn coalesce_candidates(raw: Vec<CandidateEvent>) -> Vec<CandidateEvent> {
    let mut merged: Vec<CandidateEvent> = Vec::new();
    for ev in raw {
        // Merge Multikill emitted within 2.0s of an existing ChampionKill at the same fight moment.
        if let Some(prev) = merged
            .iter_mut()
            .find(|p| (p.event_time_sec - ev.event_time_sec).abs() <= 2.0)
        {
            for tag in ev.tags {
                if !prev.tags.contains(&tag) {
                    prev.tags.push(tag);
                }
            }
            if prev.victim_champion.is_none() {
                prev.victim_champion = ev.victim_champion;
            }
            if let Some(ks) = ev.kill_streak {
                prev.kill_streak = Some(prev.kill_streak.map_or(ks, |cur| cur.max(ks)));
            }
            prev.min_hp_pct_window = prev.min_hp_pct_window.min(ev.min_hp_pct_window);
            prev.is_fourth_kill_milestone |= ev.is_fourth_kill_milestone;
        } else {
            merged.push(ev);
        }
    }
    merged
}

fn unix_ms() -> u128 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis()
}

fn resolve_flight_log_candidate(
    explicit: Option<&str>,
    last_known: Option<&str>,
    flights_dir: &Path,
) -> Option<PathBuf> {
    for raw in [explicit, last_known].into_iter().flatten() {
        let trimmed = raw.trim();
        if !trimmed.is_empty() {
            let p = PathBuf::from(trimmed);
            if p.is_file() {
                return Some(p);
            }
        }
    }
    let entries = std::fs::read_dir(flights_dir).ok()?;
    let mut candidates: Vec<(SystemTime, PathBuf)> = entries
        .filter_map(|res| res.ok())
        .map(|e| e.path())
        .filter(|p| p.is_file() && p.extension().and_then(|s| s.to_str()) == Some("jsonl"))
        .map(|p| {
            let mtime = std::fs::metadata(&p)
                .and_then(|m| m.modified())
                .unwrap_or(UNIX_EPOCH);
            (mtime, p)
        })
        .collect();
    candidates.sort_by(|a, b| b.0.cmp(&a.0));
    candidates.into_iter().next().map(|(_, p)| p)
}

async fn detect_beat_drop_sec(
    sidecar: &FfmpegSidecar,
    track_id: &str,
    path: &Path,
    duration_sec: f64,
) -> f64 {
    match StudioEditorEngine::extract_audio_peaks(sidecar, track_id, path, 40).await {
        Ok(wave) if wave.peaks.len() >= 6 => {
            let start_idx = (wave.peaks.len() / 10).max(1);
            let end_idx = ((wave.peaks.len() * 45) / 100).max(start_idx + 1);
            let mut best_idx = start_idx;
            let mut best_jump = 0.0_f32;
            for i in start_idx..end_idx.min(wave.peaks.len()) {
                let jump = wave.peaks[i] - wave.peaks[i - 1];
                if jump > best_jump {
                    best_jump = jump;
                    best_idx = i;
                }
            }
            let raw_sec = (best_idx as f64 / wave.peaks.len() as f64) * duration_sec;
            raw_sec.clamp(1.0, (duration_sec * 0.45).max(1.0))
        }
        _ => 2.5_f64.min((duration_sec * 0.45).max(0.5)),
    }
}
