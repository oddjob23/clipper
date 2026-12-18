export type PlayTag =
  | "curtain_call"
  | "solo1v1"
  | "multikill"
  | "clutch_low_hp"
  | "objective_steal"
  | "manual_bookmark"
  | "recovered";

export type ShortFormat = "single_play" | "sniper_montage";

export type OverlaySkinTheme =
  | "default"
  | "high_noon"
  | "dark_cosmic"
  | "blood_moon"
  | "project";

export type EditTemplate =
  | "jnr_signature"
  | "sniper_punch"
  | "clutch_impact"
  | "clean_vertical";

export interface PanKeyframe {
  time_sec: number;
  center_x_norm: number;
}

export interface ClipRecord {
  id: string;
  match_id: string;
  created_at: string;
  tags: PlayTag[];
  enemy_champion: string | null;
  kill_streak: number | null;
  min_hp_pct: number;
  raw_clip_path: string;
  rendered_short_path: string | null;
  rendered_media_url: string | null;
  raw_media_url: string | null;
  thumbnail_url: string | null;
  duration_sec: number;
  trim_start_sec: number;
  trim_end_sec: number;
  pan_keyframes: PanKeyframe[];
  suggested_title: string;
  suggested_hashtags: string;
  used_in_short: boolean;
  used_in_montage_id: string | null;
  is_recovered_from_short: boolean;
  preserve_original_audio: boolean;
  edit_template: EditTemplate;
}

export interface RecoveredShortImportResult {
  source_path: string;
  detected_crop_y: number;
  detected_crop_h: number;
  split_segments_count: number;
  imported_clips: ClipRecord[];
}

export interface ClipFilter {
  tag?: PlayTag | null;
  enemy_champion?: string | null;
  unused_only: boolean;
}

export interface MusicTrack {
  id: string;
  name: string;
  file_path: string;
  media_url: string | null;
  category: string;
  duration_sec: number;
  beat_drop_offset_sec: number;
}

export interface MontageRequest {
  part_number: number;
  clip_ids: string[];
  music_track_id: string | null;
  custom_title: string | null;
}

export interface MontageRecord {
  id: string;
  part_number: number;
  title: string;
  hashtags: string;
  clip_ids: string[];
  music_track_id: string | null;
  output_path: string;
  media_url: string | null;
  duration_sec: number;
  created_at: string;
}

export interface OverlayAlert {
  id: string;
  kind: string;
  label: string;
  sublabel: string;
}

export interface OverlayState {
  in_active_match: boolean;
  riot_connected: boolean;
  obs_connected: boolean;
  obs_recording: boolean;
  active_champion: string;
  active_skin_id: number | null;
  active_skin_name: string | null;
  overlay_theme: OverlaySkinTheme;
  session_wins: number;
  session_losses: number;
  current_kills: number;
  current_deaths: number;
  current_assists: number;
  curtain_call_snipes_today: number;
  show_minimap_cover: boolean;
  queue_reel_urls: string[];
  last_alert: OverlayAlert | null;
}

export interface AppSettings {
  obs_host: string;
  obs_port: number;
  obs_password: string | null;
  use_source_record: boolean;
  source_record_filter_name: string | null;
  riot_base_url: string;
  overlay_port: number;
  library_dir: string;
  game_audio_volume: number;
  music_audio_volume: number;
  watermark_enabled: boolean;
  flight_recorder_enabled: boolean;
  next_sniper_part_number: number;
}

export interface DashboardState {
  settings: AppSettings;
  overlay: OverlayState;
  overlay_url: string;
  clips_count: number;
  montages_count: number;
  ffmpeg_encoder: string;
  last_flight_log_path: string | null;
}

export interface DemoSimResult {
  match_id: string;
  clips: ClipRecord[];
  flight_log_path: string;
  used_real_obs: boolean;
}

export interface ObsStatus {
  connected: boolean;
  obs_version: string | null;
  websocket_version: string | null;
  recording: boolean;
  current_scene: string | null;
  message: string;
}
