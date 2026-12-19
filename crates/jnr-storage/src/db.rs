use std::path::Path;
use std::sync::Arc;

use anyhow::{Context, Result};
use chrono::Utc;
use jnr_types::{
    AppSettings, ClipFilter, ClipRecord, EditTemplate, MontageRecord, MusicTrack, PanKeyframe,
    PlayTag,
};
use parking_lot::Mutex;
use rusqlite::{params, Connection, OptionalExtension, Row};
use thiserror::Error;
use tracing::{debug, info};

#[derive(Debug, Error)]
pub enum StorageError {
    #[error("clip not found: {0}")]
    ClipNotFound(String),
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct MatchRecord {
    pub id: String,
    pub started_at: Option<String>,
    pub ended_at: Option<String>,
    pub won: Option<bool>,
    pub flight_log_path: Option<String>,
}

/// Thread-safe SQLite-backed library store for settings, matches, clips, music tracks, and montages.
#[derive(Clone)]
pub struct StorageDb {
    conn: Arc<Mutex<Connection>>,
}

impl StorageDb {
    /// Opens (or creates) the SQLite database at `path`, enables WAL mode, and initializes schema tables.
    pub fn open(path: &Path) -> Result<Self> {
        if let Some(parent) = path.parent() {
            if !parent.as_os_str().is_empty() {
                std::fs::create_dir_all(parent).with_context(|| {
                    format!("failed to create database directory {}", parent.display())
                })?;
            }
        }

        let conn = Connection::open(path)
            .with_context(|| format!("failed to open sqlite db at {}", path.display()))?;

        Self::init_connection(conn, path.display().to_string())
    }

    /// Opens an in-memory SQLite database (primarily for tests).
    pub fn open_in_memory() -> Result<Self> {
        let conn = Connection::open_in_memory().context("failed to open in-memory sqlite db")?;
        Self::init_connection(conn, ":memory:".to_string())
    }

    fn init_connection(conn: Connection, label: String) -> Result<Self> {
        conn.execute_batch(
            r#"
            PRAGMA journal_mode = WAL;
            PRAGMA synchronous = NORMAL;
            PRAGMA busy_timeout = 5000;
            PRAGMA foreign_keys = ON;

            CREATE TABLE IF NOT EXISTS settings (
                id INTEGER PRIMARY KEY CHECK (id = 1),
                json TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS matches (
                id TEXT PRIMARY KEY,
                started_at TEXT,
                ended_at TEXT,
                won INTEGER,
                flight_log_path TEXT
            );

            CREATE TABLE IF NOT EXISTS clips (
                id TEXT PRIMARY KEY,
                match_id TEXT NOT NULL,
                created_at TEXT NOT NULL,
                tags_json TEXT NOT NULL,
                enemy_champion TEXT,
                kill_streak INTEGER,
                min_hp_pct REAL NOT NULL,
                raw_clip_path TEXT NOT NULL,
                rendered_short_path TEXT,
                rendered_media_url TEXT,
                raw_media_url TEXT,
                thumbnail_url TEXT,
                duration_sec REAL NOT NULL,
                trim_start_sec REAL NOT NULL,
                trim_end_sec REAL NOT NULL,
                pan_keyframes_json TEXT NOT NULL,
                suggested_title TEXT NOT NULL,
                suggested_hashtags TEXT NOT NULL,
                used_in_short INTEGER NOT NULL DEFAULT 0,
                used_in_montage_id TEXT,
                is_recovered_from_short INTEGER NOT NULL DEFAULT 0,
                preserve_original_audio INTEGER NOT NULL DEFAULT 0,
                edit_template TEXT NOT NULL DEFAULT 'jnr_signature'
            );

            CREATE INDEX IF NOT EXISTS idx_clips_match_id ON clips(match_id);
            CREATE INDEX IF NOT EXISTS idx_clips_created_at ON clips(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_clips_montage ON clips(used_in_montage_id);

            CREATE TABLE IF NOT EXISTS music_tracks (
                id TEXT PRIMARY KEY,
                name TEXT NOT NULL,
                file_path TEXT NOT NULL,
                media_url TEXT,
                category TEXT NOT NULL,
                duration_sec REAL NOT NULL,
                beat_drop_offset_sec REAL NOT NULL
            );

            CREATE TABLE IF NOT EXISTS montages (
                id TEXT PRIMARY KEY,
                part_number INTEGER NOT NULL,
                title TEXT NOT NULL,
                hashtags TEXT NOT NULL,
                clip_ids_json TEXT NOT NULL,
                music_track_id TEXT,
                output_path TEXT NOT NULL,
                media_url TEXT,
                duration_sec REAL NOT NULL,
                created_at TEXT NOT NULL
            );
            "#,
        )
        .context("failed to initialize sqlite schema")?;

        // Idempotent migration for existing databases missing edit_template.
        if let Err(err) = conn.execute(
            "ALTER TABLE clips ADD COLUMN edit_template TEXT NOT NULL DEFAULT 'jnr_signature'",
            [],
        ) {
            let msg = err.to_string();
            if !msg.contains("duplicate column name") {
                return Err(err).context("failed migrating clips.edit_template column");
            }
        }

        info!(db = %label, "initialized StorageDb");
        Ok(Self {
            conn: Arc::new(Mutex::new(conn)),
        })
    }

    pub fn get_settings(&self) -> Result<AppSettings> {
        let conn = self.conn.lock();
        Self::get_settings_locked(&conn)
    }

    pub fn save_settings(&self, settings: &AppSettings) -> Result<()> {
        let conn = self.conn.lock();
        Self::save_settings_locked(&conn, settings)
    }

    pub fn increment_sniper_part_number(&self) -> Result<u32> {
        let conn = self.conn.lock();
        let mut settings = Self::get_settings_locked(&conn)?;
        settings.next_sniper_part_number = settings.next_sniper_part_number.saturating_add(1);
        Self::save_settings_locked(&conn, &settings)?;
        debug!(
            next_sniper_part_number = settings.next_sniper_part_number,
            "incremented sniper part number"
        );
        Ok(settings.next_sniper_part_number)
    }

    fn get_settings_locked(conn: &Connection) -> Result<AppSettings> {
        let json: Option<String> = conn
            .query_row("SELECT json FROM settings WHERE id = 1", [], |row| row.get(0))
            .optional()
            .context("failed to query app settings")?;

        match json {
            Some(raw) => serde_json::from_str(&raw).context("failed to deserialize AppSettings"),
            None => Ok(AppSettings::default()),
        }
    }

    fn save_settings_locked(conn: &Connection, settings: &AppSettings) -> Result<()> {
        let json = serde_json::to_string(settings).context("failed to serialize AppSettings")?;
        conn.execute(
            "INSERT INTO settings (id, json) VALUES (1, ?1)
             ON CONFLICT(id) DO UPDATE SET json = excluded.json",
            params![json],
        )
        .context("failed to upsert app settings")?;
        Ok(())
    }

    pub fn record_match_start(&self, match_id: &str, flight_log_path: Option<&str>) -> Result<()> {
        let started_at = Utc::now().to_rfc3339();
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO matches (id, started_at, ended_at, won, flight_log_path)
             VALUES (?1, ?2, NULL, NULL, ?3)
             ON CONFLICT(id) DO UPDATE SET
                started_at = excluded.started_at,
                flight_log_path = COALESCE(excluded.flight_log_path, matches.flight_log_path)",
            params![match_id, started_at, flight_log_path],
        )
        .with_context(|| format!("failed to record match start for {match_id}"))?;
        Ok(())
    }

    pub fn record_match_end(&self, match_id: &str, won: Option<bool>) -> Result<()> {
        let ended_at = Utc::now().to_rfc3339();
        let won_int = won.map(|b| if b { 1i64 } else { 0i64 });
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO matches (id, started_at, ended_at, won, flight_log_path)
             VALUES (?1, ?2, ?2, ?3, NULL)
             ON CONFLICT(id) DO UPDATE SET
                ended_at = excluded.ended_at,
                won = excluded.won",
            params![match_id, ended_at, won_int],
        )
        .with_context(|| format!("failed to record match end for {match_id}"))?;
        Ok(())
    }

    pub fn get_match(&self, match_id: &str) -> Result<Option<MatchRecord>> {
        let conn = self.conn.lock();
        conn.query_row(
            "SELECT id, started_at, ended_at, won, flight_log_path FROM matches WHERE id = ?1",
            params![match_id],
            |row| {
                let won_int: Option<i64> = row.get(3)?;
                Ok(MatchRecord {
                    id: row.get(0)?,
                    started_at: row.get(1)?,
                    ended_at: row.get(2)?,
                    won: won_int.map(|v| v != 0),
                    flight_log_path: row.get(4)?,
                })
            },
        )
        .optional()
        .with_context(|| format!("failed to query match {match_id}"))
    }

    pub fn upsert_clip(&self, clip: &ClipRecord) -> Result<()> {
        let tags_json = serde_json::to_string(&clip.tags).context("failed to serialize tags")?;
        let pan_keyframes_json = serde_json::to_string(&clip.pan_keyframes)
            .context("failed to serialize pan_keyframes")?;
        let kill_streak = clip.kill_streak.map(i64::from);

        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO clips (
                id, match_id, created_at, tags_json, enemy_champion, kill_streak, min_hp_pct,
                raw_clip_path, rendered_short_path, rendered_media_url, raw_media_url, thumbnail_url,
                duration_sec, trim_start_sec, trim_end_sec, pan_keyframes_json,
                suggested_title, suggested_hashtags, used_in_short, used_in_montage_id,
                is_recovered_from_short, preserve_original_audio, edit_template
             ) VALUES (
                ?1, ?2, ?3, ?4, ?5, ?6, ?7,
                ?8, ?9, ?10, ?11, ?12,
                ?13, ?14, ?15, ?16,
                ?17, ?18, ?19, ?20,
                ?21, ?22, ?23
             )
             ON CONFLICT(id) DO UPDATE SET
                match_id = excluded.match_id,
                created_at = excluded.created_at,
                tags_json = excluded.tags_json,
                enemy_champion = excluded.enemy_champion,
                kill_streak = excluded.kill_streak,
                min_hp_pct = excluded.min_hp_pct,
                raw_clip_path = excluded.raw_clip_path,
                rendered_short_path = excluded.rendered_short_path,
                rendered_media_url = excluded.rendered_media_url,
                raw_media_url = excluded.raw_media_url,
                thumbnail_url = excluded.thumbnail_url,
                duration_sec = excluded.duration_sec,
                trim_start_sec = excluded.trim_start_sec,
                trim_end_sec = excluded.trim_end_sec,
                pan_keyframes_json = excluded.pan_keyframes_json,
                suggested_title = excluded.suggested_title,
                suggested_hashtags = excluded.suggested_hashtags,
                used_in_short = excluded.used_in_short,
                used_in_montage_id = excluded.used_in_montage_id,
                is_recovered_from_short = excluded.is_recovered_from_short,
                preserve_original_audio = excluded.preserve_original_audio,
                edit_template = excluded.edit_template",
            params![
                clip.id,
                clip.match_id,
                clip.created_at,
                tags_json,
                clip.enemy_champion,
                kill_streak,
                clip.min_hp_pct,
                clip.raw_clip_path,
                clip.rendered_short_path,
                clip.rendered_media_url,
                clip.raw_media_url,
                clip.thumbnail_url,
                clip.duration_sec,
                clip.trim_start_sec,
                clip.trim_end_sec,
                pan_keyframes_json,
                clip.suggested_title,
                clip.suggested_hashtags,
                bool_to_int(clip.used_in_short),
                clip.used_in_montage_id,
                bool_to_int(clip.is_recovered_from_short),
                bool_to_int(clip.preserve_original_audio),
                edit_template_to_str(clip.edit_template),
            ],
        )
        .with_context(|| format!("failed to upsert clip {}", clip.id))?;
        Ok(())
    }

    pub fn get_clip(&self, id: &str) -> Result<Option<ClipRecord>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT
                id, match_id, created_at, tags_json, enemy_champion, kill_streak, min_hp_pct,
                raw_clip_path, rendered_short_path, rendered_media_url, raw_media_url, thumbnail_url,
                duration_sec, trim_start_sec, trim_end_sec, pan_keyframes_json,
                suggested_title, suggested_hashtags, used_in_short, used_in_montage_id,
                is_recovered_from_short, preserve_original_audio, edit_template
             FROM clips WHERE id = ?1",
        )?;

        let row = stmt
            .query_row(params![id], row_to_clip)
            .optional()
            .with_context(|| format!("failed to fetch clip {id}"))?;

        match row {
            Some(res) => Ok(Some(res?)),
            None => Ok(None),
        }
    }

    pub fn list_clips(&self, filter: &ClipFilter) -> Result<Vec<ClipRecord>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT
                id, match_id, created_at, tags_json, enemy_champion, kill_streak, min_hp_pct,
                raw_clip_path, rendered_short_path, rendered_media_url, raw_media_url, thumbnail_url,
                duration_sec, trim_start_sec, trim_end_sec, pan_keyframes_json,
                suggested_title, suggested_hashtags, used_in_short, used_in_montage_id,
                is_recovered_from_short, preserve_original_audio, edit_template
             FROM clips
             ORDER BY created_at DESC, id ASC",
        )?;

        let rows = stmt.query_map([], row_to_clip)?;
        let mut clips = Vec::new();
        for row_res in rows {
            let clip = row_res??;
            if filter.unused_only && (clip.used_in_short || clip.used_in_montage_id.is_some()) {
                continue;
            }
            if let Some(ref champ) = filter.enemy_champion {
                let target = champ.trim().to_ascii_lowercase();
                if !target.is_empty() {
                    let matches_champ = clip
                        .enemy_champion
                        .as_deref()
                        .map(|c| c.to_ascii_lowercase().contains(&target))
                        .unwrap_or(false);
                    if !matches_champ {
                        continue;
                    }
                }
            }
            if let Some(tag) = filter.tag {
                if !clip.tags.contains(&tag) {
                    continue;
                }
            }
            clips.push(clip);
        }

        Ok(clips)
    }

    pub fn update_clip_trim(
        &self,
        id: &str,
        trim_start_sec: f64,
        trim_end_sec: f64,
        rendered_short_path: Option<&str>,
        rendered_media_url: Option<&str>,
        duration_sec: f64,
    ) -> Result<()> {
        let conn = self.conn.lock();
        let affected = conn
            .execute(
                "UPDATE clips
                 SET trim_start_sec = ?2,
                     trim_end_sec = ?3,
                     rendered_short_path = ?4,
                     rendered_media_url = ?5,
                     duration_sec = ?6
                 WHERE id = ?1",
                params![
                    id,
                    trim_start_sec,
                    trim_end_sec,
                    rendered_short_path,
                    rendered_media_url,
                    duration_sec,
                ],
            )
            .with_context(|| format!("failed to update trim for clip {id}"))?;

        if affected == 0 {
            return Err(StorageError::ClipNotFound(id.to_string()).into());
        }
        Ok(())
    }

    pub fn update_clip_metadata(
        &self,
        id: &str,
        enemy_champion: Option<&str>,
        tags: &[PlayTag],
        suggested_title: &str,
    ) -> Result<()> {
        let tags_json = serde_json::to_string(tags).context("failed to serialize tags")?;
        let conn = self.conn.lock();
        let affected = conn
            .execute(
                "UPDATE clips
                 SET enemy_champion = ?2,
                     tags_json = ?3,
                     suggested_title = ?4
                 WHERE id = ?1",
                params![id, enemy_champion, tags_json, suggested_title],
            )
            .with_context(|| format!("failed to update metadata for clip {id}"))?;
        if affected == 0 {
            return Err(StorageError::ClipNotFound(id.to_string()).into());
        }
        Ok(())
    }

    pub fn update_clip_template(
        &self,
        id: &str,
        template: EditTemplate,
        rendered_short_path: Option<&str>,
        rendered_media_url: Option<&str>,
        duration_sec: f64,
    ) -> Result<()> {
        let conn = self.conn.lock();
        let affected = conn
            .execute(
                "UPDATE clips
                 SET edit_template = ?2,
                     rendered_short_path = ?3,
                     rendered_media_url = ?4,
                     duration_sec = ?5
                 WHERE id = ?1",
                params![
                    id,
                    edit_template_to_str(template),
                    rendered_short_path,
                    rendered_media_url,
                    duration_sec,
                ],
            )
            .with_context(|| format!("failed to update template for clip {id}"))?;
        if affected == 0 {
            return Err(StorageError::ClipNotFound(id.to_string()).into());
        }
        Ok(())
    }

    pub fn update_clip_thumbnail(&self, id: &str, thumbnail_url: &str) -> Result<()> {
        let conn = self.conn.lock();
        let affected = conn
            .execute(
                "UPDATE clips SET thumbnail_url = ?2 WHERE id = ?1",
                params![id, thumbnail_url],
            )
            .with_context(|| format!("failed to update thumbnail for clip {id}"))?;
        if affected == 0 {
            return Err(StorageError::ClipNotFound(id.to_string()).into());
        }
        Ok(())
    }

    pub fn update_clip_preserve_audio(&self, id: &str, preserve_original_audio: bool) -> Result<()> {
        let conn = self.conn.lock();
        let affected = conn
            .execute(
                "UPDATE clips SET preserve_original_audio = ?2 WHERE id = ?1",
                params![id, bool_to_int(preserve_original_audio)],
            )
            .with_context(|| format!("failed to update preserve_original_audio for clip {id}"))?;
        if affected == 0 {
            return Err(StorageError::ClipNotFound(id.to_string()).into());
        }
        Ok(())
    }

    pub fn delete_clip(&self, id: &str) -> Result<Option<ClipRecord>> {
        let existing = self.get_clip(id)?;
        if existing.is_some() {
            let conn = self.conn.lock();
            conn.execute("DELETE FROM clips WHERE id = ?1", params![id])
                .with_context(|| format!("failed to delete clip {id}"))?;
        }
        Ok(existing)
    }

    pub fn mark_clips_used_in_montage(&self, clip_ids: &[String], montage_id: &str) -> Result<()> {
        let mut conn = self.conn.lock();
        let tx = conn
            .transaction()
            .context("failed to begin transaction for marking montage clips")?;
        {
            let mut stmt =
                tx.prepare("UPDATE clips SET used_in_montage_id = ?1, used_in_short = 1 WHERE id = ?2")?;
            for clip_id in clip_ids {
                stmt.execute(params![montage_id, clip_id]).with_context(|| {
                    format!("failed to mark clip {clip_id} in montage {montage_id}")
                })?;
            }
        }
        tx.commit()
            .context("failed to commit transaction for marking montage clips")?;
        Ok(())
    }

    pub fn list_music_tracks(&self) -> Result<Vec<MusicTrack>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, file_path, media_url, category, duration_sec, beat_drop_offset_sec
             FROM music_tracks
             ORDER BY name ASC, id ASC",
        )?;
        let rows = stmt.query_map([], |row| {
            Ok(MusicTrack {
                id: row.get(0)?,
                name: row.get(1)?,
                file_path: row.get(2)?,
                media_url: row.get(3)?,
                category: row.get(4)?,
                duration_sec: row.get(5)?,
                beat_drop_offset_sec: row.get(6)?,
            })
        })?;

        let mut tracks = Vec::new();
        for row in rows {
            tracks.push(row?);
        }
        Ok(tracks)
    }

    pub fn get_music_track(&self, id: &str) -> Result<Option<MusicTrack>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, name, file_path, media_url, category, duration_sec, beat_drop_offset_sec
             FROM music_tracks
             WHERE id = ?1",
        )?;
        let mut rows = stmt.query_map(params![id], |row| {
            Ok(MusicTrack {
                id: row.get(0)?,
                name: row.get(1)?,
                file_path: row.get(2)?,
                media_url: row.get(3)?,
                category: row.get(4)?,
                duration_sec: row.get(5)?,
                beat_drop_offset_sec: row.get(6)?,
            })
        })?;
        match rows.next() {
            Some(row) => Ok(Some(row?)),
            None => Ok(None),
        }
    }

    pub fn delete_music_track(&self, id: &str) -> Result<Option<MusicTrack>> {
        let existing = self.get_music_track(id)?;
        if existing.is_some() {
            let conn = self.conn.lock();
            conn.execute("DELETE FROM music_tracks WHERE id = ?1", params![id])
                .with_context(|| format!("failed to delete music track {id}"))?;
        }
        Ok(existing)
    }

    pub fn upsert_music_track(&self, track: &MusicTrack) -> Result<()> {
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO music_tracks (
                id, name, file_path, media_url, category, duration_sec, beat_drop_offset_sec
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
             ON CONFLICT(id) DO UPDATE SET
                name = excluded.name,
                file_path = excluded.file_path,
                media_url = excluded.media_url,
                category = excluded.category,
                duration_sec = excluded.duration_sec,
                beat_drop_offset_sec = excluded.beat_drop_offset_sec",
            params![
                track.id,
                track.name,
                track.file_path,
                track.media_url,
                track.category,
                track.duration_sec,
                track.beat_drop_offset_sec,
            ],
        )
        .with_context(|| format!("failed to upsert music track {}", track.id))?;
        Ok(())
    }

    pub fn insert_montage(&self, montage: &MontageRecord) -> Result<()> {
        let clip_ids_json =
            serde_json::to_string(&montage.clip_ids).context("failed to serialize clip_ids")?;
        let conn = self.conn.lock();
        conn.execute(
            "INSERT INTO montages (
                id, part_number, title, hashtags, clip_ids_json,
                music_track_id, output_path, media_url, duration_sec, created_at
             ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
             ON CONFLICT(id) DO UPDATE SET
                part_number = excluded.part_number,
                title = excluded.title,
                hashtags = excluded.hashtags,
                clip_ids_json = excluded.clip_ids_json,
                music_track_id = excluded.music_track_id,
                output_path = excluded.output_path,
                media_url = excluded.media_url,
                duration_sec = excluded.duration_sec,
                created_at = excluded.created_at",
            params![
                montage.id,
                i64::from(montage.part_number),
                montage.title,
                montage.hashtags,
                clip_ids_json,
                montage.music_track_id,
                montage.output_path,
                montage.media_url,
                montage.duration_sec,
                montage.created_at,
            ],
        )
        .with_context(|| format!("failed to insert montage {}", montage.id))?;
        Ok(())
    }

    pub fn list_montages(&self) -> Result<Vec<MontageRecord>> {
        let conn = self.conn.lock();
        let mut stmt = conn.prepare(
            "SELECT id, part_number, title, hashtags, clip_ids_json,
                    music_track_id, output_path, media_url, duration_sec, created_at
             FROM montages
             ORDER BY part_number DESC, created_at DESC",
        )?;

        let rows = stmt.query_map([], |row| {
            let part_i64: i64 = row.get(1)?;
            let clip_ids_json: String = row.get(4)?;
            Ok((
                row.get::<_, String>(0)?,
                part_i64,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
                clip_ids_json,
                row.get::<_, Option<String>>(5)?,
                row.get::<_, String>(6)?,
                row.get::<_, Option<String>>(7)?,
                row.get::<_, f64>(8)?,
                row.get::<_, String>(9)?,
            ))
        })?;

        let mut montages = Vec::new();
        for row in rows {
            let (
                id,
                part_i64,
                title,
                hashtags,
                clip_ids_json,
                music_track_id,
                output_path,
                media_url,
                duration_sec,
                created_at,
            ) = row?;
            let clip_ids: Vec<String> =
                serde_json::from_str(&clip_ids_json).context("failed to deserialize clip_ids")?;
            let part_number = u32::try_from(part_i64).unwrap_or(0);
            montages.push(MontageRecord {
                id,
                part_number,
                title,
                hashtags,
                clip_ids,
                music_track_id,
                output_path,
                media_url,
                duration_sec,
                created_at,
            });
        }
        Ok(montages)
    }

    pub fn delete_montage(&self, id: &str) -> Result<Option<MontageRecord>> {
        let existing = self.list_montages()?.into_iter().find(|m| m.id == id);
        if existing.is_some() {
            let mut conn = self.conn.lock();
            let tx = conn.transaction()?;
            tx.execute(
                "UPDATE clips SET used_in_montage_id = NULL WHERE used_in_montage_id = ?1",
                params![id],
            )?;
            tx.execute("DELETE FROM montages WHERE id = ?1", params![id])?;
            tx.commit()?;
        }
        Ok(existing)
    }
}

fn bool_to_int(val: bool) -> i64 {
    if val {
        1
    } else {
        0
    }
}

fn edit_template_to_str(template: EditTemplate) -> &'static str {
    match template {
        EditTemplate::JnrSignature => "jnr_signature",
        EditTemplate::WideStage => "wide_stage",
        EditTemplate::SniperPunch => "sniper_punch",
        EditTemplate::ClutchImpact => "clutch_impact",
        EditTemplate::CleanVertical => "clean_vertical",
    }
}

fn str_to_edit_template(raw: &str) -> EditTemplate {
    match raw.trim() {
        "wide_stage" => EditTemplate::WideStage,
        "sniper_punch" => EditTemplate::SniperPunch,
        "clutch_impact" => EditTemplate::ClutchImpact,
        "clean_vertical" => EditTemplate::CleanVertical,
        _ => EditTemplate::JnrSignature,
    }
}

fn row_to_clip(row: &Row<'_>) -> rusqlite::Result<Result<ClipRecord>> {
    let tags_json: String = row.get(3)?;
    let kill_streak_i64: Option<i64> = row.get(5)?;
    let pan_keyframes_json: String = row.get(15)?;
    let used_in_short_i64: i64 = row.get(18)?;
    let is_recovered_i64: i64 = row.get(20)?;
    let preserve_audio_i64: i64 = row.get(21)?;
    let edit_template_raw: String = row
        .get::<_, Option<String>>(22)?
        .unwrap_or_else(|| "jnr_signature".to_string());

    let parsed = (|| -> Result<ClipRecord> {
        let tags: Vec<PlayTag> =
            serde_json::from_str(&tags_json).context("failed to deserialize clip tags")?;
        let pan_keyframes: Vec<PanKeyframe> = serde_json::from_str(&pan_keyframes_json)
            .context("failed to deserialize pan_keyframes")?;
        Ok(ClipRecord {
            id: row.get(0)?,
            match_id: row.get(1)?,
            created_at: row.get(2)?,
            tags,
            enemy_champion: row.get(4)?,
            kill_streak: kill_streak_i64.and_then(|v| u32::try_from(v).ok()),
            min_hp_pct: row.get(6)?,
            raw_clip_path: row.get(7)?,
            rendered_short_path: row.get(8)?,
            rendered_media_url: row.get(9)?,
            raw_media_url: row.get(10)?,
            thumbnail_url: row.get(11)?,
            duration_sec: row.get(12)?,
            trim_start_sec: row.get(13)?,
            trim_end_sec: row.get(14)?,
            pan_keyframes,
            suggested_title: row.get(16)?,
            suggested_hashtags: row.get(17)?,
            used_in_short: used_in_short_i64 != 0,
            used_in_montage_id: row.get(19)?,
            is_recovered_from_short: is_recovered_i64 != 0,
            preserve_original_audio: preserve_audio_i64 != 0,
            edit_template: str_to_edit_template(&edit_template_raw),
        })
    })();

    Ok(parsed)
}
