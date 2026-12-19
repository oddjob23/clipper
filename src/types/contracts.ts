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
  | "project"
  | "shan_hai"
  | "empyrean"
  | "soul_fighter"
  | "mythmaker";

export interface OverlayTransition {
  id: string;
  kind: string;
  headline: string;
  subline: string;
  theme: OverlaySkinTheme;
}

export type EditorSegmentFx =
  | "none"
  | "flash_cut"
  | "zoom_punch"
  | "shake_impact"
  | "vignette";

export type EditorCaptionPosition = "top" | "center" | "bottom";

export type EditorAspectMode = "blur_backdrop" | "full_bleed";

export interface EditorSegment {
  id: string;
  clip_id: string;
  source_path: string;
  in_sec: number;
  out_sec: number;
  speed: number;
  fx: EditorSegmentFx;
  pan_x_norm: number;
}

export interface EditorCaption {
  id: string;
  text: string;
  start_sec: number;
  end_sec: number;
  position: EditorCaptionPosition;
}

export interface EditorProject {
  title: string;
  segments: EditorSegment[];
  captions: EditorCaption[];
  music_track_id: string | null;
  music_offset_sec: number;
  audio_stream_index?: number | null;
  game_audio_volume: number;
  music_audio_volume: number;
  fade_out_music: boolean;
  aspect_mode: EditorAspectMode;
  watermark_enabled: boolean;
}

export interface EditorExportResult {
  output_path: string;
  media_url: string;
  duration_sec: number;
  width: number;
  height: number;
  title: string;
}

export interface AudioWaveformPeaks {
  track_id: string;
  duration_sec: number;
  peaks: number[];
}

export interface ProxyMediaResult {
  clip_id: string;
  proxy_url: string;
  duration_sec: number;
}

export type EditTemplate =
  | "jnr_signature"
  | "wide_stage"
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

export interface OverlayInstantReplay {
  id: string;
  clip_id: string;
  video_url: string;
  headline: string;
  subline: string;
  duration_sec: number;
}

export interface CoverExportResult {
  output_path: string;
  media_url: string;
  width: number;
  height: number;
  aspect: string;
  time_sec: number;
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
  last_played_skin_theme: OverlaySkinTheme;
  last_played_skin_name: string | null;
  transition_stinger: OverlayTransition | null;
  instant_replay?: OverlayInstantReplay | null;
  session_wins: number;
  session_losses: number;
  current_kills: number;
  current_deaths: number;
  current_assists: number;
  curtain_call_snipes_today: number;
  show_hud_pill?: boolean;
  show_minimap_cover: boolean;
  show_queue_reel?: boolean;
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
  game_audio_track_index?: number | null;
  music_audio_volume: number;
  watermark_enabled: boolean;
  flight_recorder_enabled: boolean;
  next_sniper_part_number: number;
  auto_switch_scenes: boolean;
  game_scene_name: string | null;
  lobby_scene_name: string | null;
  last_played_skin_theme: OverlaySkinTheme;
  last_played_skin_name: string | null;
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

export interface StreamChapter {
  offset_sec: number;
  timestamp_label: string;
  title: string;
  kind: string;
}

export interface StreamChaptersResult {
  source_flight_log: string;
  output_path: string;
  chapters: StreamChapter[];
  youtube_text: string;
  total_matches: number;
  total_highlights: number;
}
