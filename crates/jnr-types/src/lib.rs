use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum PlayTag {
    CurtainCall,
    Solo1v1,
    Multikill,
    ClutchLowHp,
    ObjectiveSteal,
    ManualBookmark,
    Recovered,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum ShortFormat {
    SinglePlay,
    SniperMontage,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum OverlaySkinTheme {
    #[default]
    Default,
    HighNoon,
    DarkCosmic,
    BloodMoon,
    Project,
    ShanHai,
    Empyrean,
    SoulFighter,
    Mythmaker,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OverlayTransition {
    pub id: String,
    pub kind: String,
    pub headline: String,
    pub subline: String,
    pub theme: OverlaySkinTheme,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EditorSegmentFx {
    #[default]
    None,
    FlashCut,
    ZoomPunch,
    ShakeImpact,
    Vignette,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EditorCaptionPosition {
    Top,
    Center,
    #[default]
    Bottom,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EditorAspectMode {
    #[default]
    BlurBackdrop,
    FullBleed,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EditorSegment {
    pub id: String,
    pub clip_id: String,
    pub source_path: String,
    pub in_sec: f64,
    pub out_sec: f64,
    pub speed: f64,
    #[serde(default)]
    pub fx: EditorSegmentFx,
    #[serde(default = "default_center_norm")]
    pub pan_x_norm: f64,
}

fn default_center_norm() -> f64 {
    0.5
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EditorCaption {
    pub id: String,
    pub text: String,
    pub start_sec: f64,
    pub end_sec: f64,
    #[serde(default)]
    pub position: EditorCaptionPosition,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EditorProject {
    pub title: String,
    pub segments: Vec<EditorSegment>,
    #[serde(default)]
    pub captions: Vec<EditorCaption>,
    pub music_track_id: Option<String>,
    #[serde(default)]
    pub music_offset_sec: f64,
    #[serde(default)]
    pub audio_stream_index: Option<u32>,
    pub game_audio_volume: f32,
    pub music_audio_volume: f32,
    #[serde(default = "default_true")]
    pub fade_out_music: bool,
    #[serde(default)]
    pub aspect_mode: EditorAspectMode,
    #[serde(default = "default_true")]
    pub watermark_enabled: bool,
}

fn default_true() -> bool {
    true
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct EditorExportResult {
    pub output_path: String,
    pub media_url: String,
    pub duration_sec: f64,
    pub width: u32,
    pub height: u32,
    pub title: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AudioWaveformPeaks {
    pub track_id: String,
    pub duration_sec: f64,
    pub peaks: Vec<f32>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ProxyMediaResult {
    pub clip_id: String,
    pub proxy_url: String,
    pub duration_sec: f64,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum EditTemplate {
    #[default]
    JnrSignature,
    WideStage,
    SniperPunch,
    ClutchImpact,
    CleanVertical,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct PanKeyframe {
    pub time_sec: f64,
    pub center_x_norm: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CandidateEvent {
    pub id: String,
    pub match_id: String,
    pub event_time_sec: f64,
    pub recording_offset_sec: f64,
    pub pre_roll_sec: f64,
    pub post_roll_sec: f64,
    pub tags: Vec<PlayTag>,
    pub killer_name: String,
    pub victim_name: Option<String>,
    pub victim_champion: Option<String>,
    pub assisters: Vec<String>,
    pub kill_streak: Option<u32>,
    pub min_hp_pct_window: f64,
    pub is_fourth_kill_milestone: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(tag = "type", rename_all = "snake_case")]
pub enum RiotLifecycleEvent {
    MatchStarted {
        match_id: String,
        active_player_name: String,
        champion_name: String,
        #[serde(default)]
        skin_id: Option<u32>,
        #[serde(default)]
        skin_name: Option<String>,
    },
    CandidateDetected(CandidateEvent),
    StatsUpdated {
        kills: u32,
        deaths: u32,
        assists: u32,
        current_hp_pct: f64,
    },
    MatchEnded {
        match_id: String,
        won: Option<bool>,
    },
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ClipRecord {
    pub id: String,
    pub match_id: String,
    pub created_at: String,
    pub tags: Vec<PlayTag>,
    pub enemy_champion: Option<String>,
    pub kill_streak: Option<u32>,
    pub min_hp_pct: f64,
    pub raw_clip_path: String,
    pub rendered_short_path: Option<String>,
    pub rendered_media_url: Option<String>,
    pub raw_media_url: Option<String>,
    pub thumbnail_url: Option<String>,
    pub duration_sec: f64,
    pub trim_start_sec: f64,
    pub trim_end_sec: f64,
    pub pan_keyframes: Vec<PanKeyframe>,
    pub suggested_title: String,
    pub suggested_hashtags: String,
    pub used_in_short: bool,
    pub used_in_montage_id: Option<String>,
    pub is_recovered_from_short: bool,
    pub preserve_original_audio: bool,
    #[serde(default)]
    pub edit_template: EditTemplate,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecoveredShortImportResult {
    pub source_path: String,
    pub detected_crop_y: u32,
    pub detected_crop_h: u32,
    pub split_segments_count: usize,
    pub imported_clips: Vec<ClipRecord>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct ClipFilter {
    pub tag: Option<PlayTag>,
    pub enemy_champion: Option<String>,
    pub unused_only: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MusicTrack {
    pub id: String,
    pub name: String,
    pub file_path: String,
    pub media_url: Option<String>,
    pub category: String,
    pub duration_sec: f64,
    pub beat_drop_offset_sec: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MontageRequest {
    pub part_number: u32,
    pub clip_ids: Vec<String>,
    pub music_track_id: Option<String>,
    pub custom_title: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct MontageRecord {
    pub id: String,
    pub part_number: u32,
    pub title: String,
    pub hashtags: String,
    pub clip_ids: Vec<String>,
    pub music_track_id: Option<String>,
    pub output_path: String,
    pub media_url: Option<String>,
    pub duration_sec: f64,
    pub created_at: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OverlayAlert {
    pub id: String,
    pub kind: String,
    pub label: String,
    pub sublabel: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OverlayInstantReplay {
    pub id: String,
    pub clip_id: String,
    pub video_url: String,
    pub headline: String,
    pub subline: String,
    pub duration_sec: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct CoverExportResult {
    pub output_path: String,
    pub media_url: String,
    pub width: u32,
    pub height: u32,
    pub aspect: String,
    pub time_sec: f64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct OverlayState {
    pub in_active_match: bool,
    pub riot_connected: bool,
    pub obs_connected: bool,
    pub obs_recording: bool,
    pub active_champion: String,
    #[serde(default)]
    pub active_skin_id: Option<u32>,
    #[serde(default)]
    pub active_skin_name: Option<String>,
    #[serde(default)]
    pub overlay_theme: OverlaySkinTheme,
    #[serde(default)]
    pub last_played_skin_theme: OverlaySkinTheme,
    #[serde(default)]
    pub last_played_skin_name: Option<String>,
    #[serde(default)]
    pub transition_stinger: Option<OverlayTransition>,
    #[serde(default)]
    pub instant_replay: Option<OverlayInstantReplay>,
    pub session_wins: u32,
    pub session_losses: u32,
    pub current_kills: u32,
    pub current_deaths: u32,
    pub current_assists: u32,
    pub curtain_call_snipes_today: u32,
    #[serde(default = "default_true")]
    pub show_hud_pill: bool,
    pub show_minimap_cover: bool,
    #[serde(default = "default_true")]
    pub show_queue_reel: bool,
    pub queue_reel_urls: Vec<String>,
    pub last_alert: Option<OverlayAlert>,
}

impl Default for OverlayState {
    fn default() -> Self {
        Self {
            in_active_match: false,
            riot_connected: false,
            obs_connected: false,
            obs_recording: false,
            active_champion: "Jhin".to_string(),
            active_skin_id: None,
            active_skin_name: None,
            overlay_theme: OverlaySkinTheme::Default,
            last_played_skin_theme: OverlaySkinTheme::Default,
            last_played_skin_name: None,
            transition_stinger: None,
            instant_replay: None,
            session_wins: 0,
            session_losses: 0,
            current_kills: 0,
            current_deaths: 0,
            current_assists: 0,
            curtain_call_snipes_today: 0,
            show_hud_pill: true,
            show_minimap_cover: true,
            show_queue_reel: true,
            queue_reel_urls: Vec::new(),
            last_alert: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct AppSettings {
    pub obs_host: String,
    pub obs_port: u16,
    pub obs_password: Option<String>,
    pub use_source_record: bool,
    pub source_record_filter_name: Option<String>,
    pub riot_base_url: String,
    pub overlay_port: u16,
    pub library_dir: String,
    pub game_audio_volume: f32,
    #[serde(default)]
    pub game_audio_track_index: Option<u32>,
    pub music_audio_volume: f32,
    pub watermark_enabled: bool,
    pub flight_recorder_enabled: bool,
    pub next_sniper_part_number: u32,
    #[serde(default)]
    pub auto_switch_scenes: bool,
    #[serde(default)]
    pub game_scene_name: Option<String>,
    #[serde(default)]
    pub lobby_scene_name: Option<String>,
    #[serde(default)]
    pub last_played_skin_theme: OverlaySkinTheme,
    #[serde(default)]
    pub last_played_skin_name: Option<String>,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            obs_host: "127.0.0.1".to_string(),
            obs_port: 4455,
            obs_password: None,
            use_source_record: false,
            source_record_filter_name: Some("Source Record".to_string()),
            riot_base_url: "https://127.0.0.1:2999".to_string(),
            overlay_port: 3844,
            library_dir: "./jhin_library".to_string(),
            game_audio_volume: 0.65,
            game_audio_track_index: None,
            music_audio_volume: 0.45,
            watermark_enabled: true,
            flight_recorder_enabled: true,
            next_sniper_part_number: 20,
            auto_switch_scenes: false,
            game_scene_name: None,
            lobby_scene_name: None,
            last_played_skin_theme: OverlaySkinTheme::Default,
            last_played_skin_name: None,
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DashboardState {
    pub settings: AppSettings,
    pub overlay: OverlayState,
    pub overlay_url: String,
    pub clips_count: usize,
    pub montages_count: usize,
    pub ffmpeg_encoder: String,
    pub last_flight_log_path: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct DemoSimResult {
    pub match_id: String,
    pub clips: Vec<ClipRecord>,
    pub flight_log_path: String,
    pub used_real_obs: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct ObsStatus {
    pub connected: bool,
    pub obs_version: Option<String>,
    pub websocket_version: Option<String>,
    pub recording: bool,
    pub current_scene: Option<String>,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StreamChapter {
    pub offset_sec: f64,
    pub timestamp_label: String,
    pub title: String,
    pub kind: String,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct StreamChaptersResult {
    pub source_flight_log: String,
    pub output_path: String,
    pub chapters: Vec<StreamChapter>,
    pub youtube_text: String,
    pub total_matches: usize,
    pub total_highlights: usize,
}
