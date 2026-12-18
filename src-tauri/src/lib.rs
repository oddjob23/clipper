pub mod coordinator;

use std::path::PathBuf;
use std::sync::Arc;

use coordinator::StudioCoordinator;
use jnr_types::{
    AppSettings, AudioWaveformPeaks, ClipFilter, ClipRecord, CoverExportResult, DashboardState,
    DemoSimResult, EditTemplate, EditorExportResult, EditorProject, MontageRecord, MontageRequest,
    MusicTrack, ObsStatus, OverlaySkinTheme, OverlayState, PlayTag, ProxyMediaResult,
    RecoveredShortImportResult, StreamChaptersResult,
};
use tauri::State;

#[derive(Clone)]
pub struct AppState {
    pub coordinator: Arc<StudioCoordinator>,
}

fn to_cmd_err(err: anyhow::Error) -> String {
    format!("{err:#}")
}

#[tauri::command]
async fn get_dashboard_state(state: State<'_, AppState>) -> Result<DashboardState, String> {
    state
        .coordinator
        .get_dashboard_state()
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
fn list_clips(state: State<'_, AppState>, filter: ClipFilter) -> Result<Vec<ClipRecord>, String> {
    state.coordinator.list_clips(&filter).map_err(to_cmd_err)
}

#[tauri::command]
async fn retrim_clip(
    state: State<'_, AppState>,
    clip_id: String,
    trim_start_sec: f64,
    trim_end_sec: f64,
) -> Result<ClipRecord, String> {
    state
        .coordinator
        .retrim_clip(&clip_id, trim_start_sec, trim_end_sec)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn import_edited_shorts(
    state: State<'_, AppState>,
    paths: Vec<String>,
    split_montage_cuts: bool,
) -> Result<Vec<RecoveredShortImportResult>, String> {
    state
        .coordinator
        .import_edited_shorts(paths, split_montage_cuts)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn import_raw_clips(
    state: State<'_, AppState>,
    paths: Vec<String>,
) -> Result<Vec<ClipRecord>, String> {
    state
        .coordinator
        .import_raw_clips(paths)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn set_clip_thumbnail(
    state: State<'_, AppState>,
    clip_id: String,
    image_path: String,
) -> Result<ClipRecord, String> {
    state
        .coordinator
        .set_clip_thumbnail(&clip_id, &image_path)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
fn delete_clip(state: State<'_, AppState>, clip_id: String) -> Result<(), String> {
    state
        .coordinator
        .delete_clip(&clip_id)
        .map_err(to_cmd_err)
}

#[tauri::command]
fn delete_montage(state: State<'_, AppState>, montage_id: String) -> Result<(), String> {
    state
        .coordinator
        .delete_montage(&montage_id)
        .map_err(to_cmd_err)
}

#[tauri::command]
fn open_in_file_manager(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
    path: String,
) -> Result<(), String> {
    use tauri_plugin_opener::OpenerExt;
    let trimmed = path.trim();
    let target = if let Some(rel) = trimmed.split("/media/").nth(1) {
        let clean_rel = rel.split('?').next().unwrap_or(rel);
        state.coordinator.library_dir.join(clean_rel)
    } else if trimmed.is_empty() {
        state.coordinator.library_dir.clone()
    } else {
        PathBuf::from(trimmed)
    };
    if !target.exists() {
        return Err(format!("Path does not exist on disk: {}", target.display()));
    }
    if target.is_file() {
        app.opener()
            .reveal_item_in_dir(&target)
            .map_err(|e| format!("Failed opening file location: {e}"))
    } else {
        app.opener()
            .open_path(target.to_string_lossy(), None::<&str>)
            .map_err(|e| format!("Failed opening folder: {e}"))
    }
}

#[tauri::command]
async fn import_youtube_short(
    state: State<'_, AppState>,
    url: String,
    split_montage_cuts: bool,
) -> Result<Vec<RecoveredShortImportResult>, String> {
    state
        .coordinator
        .import_youtube_short(&url, split_montage_cuts)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn run_demo_recover_edited_montage(
    state: State<'_, AppState>,
) -> Result<Vec<RecoveredShortImportResult>, String> {
    state
        .coordinator
        .run_demo_recover_edited_montage()
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn build_sniper_montage(
    state: State<'_, AppState>,
    request: MontageRequest,
) -> Result<MontageRecord, String> {
    state
        .coordinator
        .build_sniper_montage(request)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
fn list_montages(state: State<'_, AppState>) -> Result<Vec<MontageRecord>, String> {
    state.coordinator.list_montages().map_err(to_cmd_err)
}

#[tauri::command]
fn list_music_tracks(state: State<'_, AppState>) -> Result<Vec<MusicTrack>, String> {
    state.coordinator.list_music_tracks().map_err(to_cmd_err)
}

#[tauri::command]
async fn add_music_track(
    state: State<'_, AppState>,
    name: String,
    file_path: String,
    category: String,
) -> Result<MusicTrack, String> {
    state
        .coordinator
        .add_music_track(name, file_path, category)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn extract_audio_from_source(
    state: State<'_, AppState>,
    source: String,
    name: String,
    category: String,
) -> Result<MusicTrack, String> {
    state
        .coordinator
        .extract_audio_from_source(source, name, category)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
fn delete_music_track(state: State<'_, AppState>, track_id: String) -> Result<(), String> {
    state
        .coordinator
        .delete_music_track(&track_id)
        .map_err(to_cmd_err)
}

#[tauri::command]
fn update_settings(
    state: State<'_, AppState>,
    settings: AppSettings,
) -> Result<AppSettings, String> {
    state
        .coordinator
        .update_settings(settings)
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn connect_obs(state: State<'_, AppState>) -> Result<ObsStatus, String> {
    state.coordinator.connect_obs().await.map_err(to_cmd_err)
}

#[tauri::command]
async fn inject_obs_overlay(
    state: State<'_, AppState>,
    scene_name: Option<String>,
) -> Result<ObsStatus, String> {
    state
        .coordinator
        .inject_obs_overlay(scene_name)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn apply_clip_template(
    state: State<'_, AppState>,
    clip_id: String,
    edit_template: EditTemplate,
    music_track_id: Option<String>,
    trim_start_sec: Option<f64>,
    trim_end_sec: Option<f64>,
    music_offset_sec: Option<f64>,
) -> Result<ClipRecord, String> {
    state
        .coordinator
        .apply_clip_template(
            &clip_id,
            edit_template,
            music_track_id,
            trim_start_sec,
            trim_end_sec,
            music_offset_sec,
        )
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
fn update_clip_metadata(
    state: State<'_, AppState>,
    clip_id: String,
    enemy_champion: Option<String>,
    tags: Vec<PlayTag>,
    suggested_title: String,
) -> Result<ClipRecord, String> {
    state
        .coordinator
        .update_clip_metadata(&clip_id, enemy_champion, tags, suggested_title)
        .map_err(to_cmd_err)
}

#[tauri::command]
fn set_overlay_theme(state: State<'_, AppState>, theme: OverlaySkinTheme) -> OverlayState {
    state.coordinator.set_overlay_theme(theme)
}

#[tauri::command]
async fn list_obs_scenes(state: State<'_, AppState>) -> Result<Vec<String>, String> {
    state.coordinator.list_obs_scenes().await.map_err(to_cmd_err)
}

#[tauri::command]
async fn trigger_scene_cut(
    state: State<'_, AppState>,
    target_mode: String,
) -> Result<OverlayState, String> {
    state
        .coordinator
        .trigger_scene_cut(&target_mode)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn prepare_editor_proxy(
    state: State<'_, AppState>,
    clip_id: String,
) -> Result<ProxyMediaResult, String> {
    state
        .coordinator
        .prepare_editor_proxy(&clip_id)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn get_audio_waveform(
    state: State<'_, AppState>,
    track_id: String,
) -> Result<AudioWaveformPeaks, String> {
    state
        .coordinator
        .get_audio_waveform(&track_id)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn render_editor_project(
    state: State<'_, AppState>,
    project: EditorProject,
) -> Result<EditorExportResult, String> {
    state
        .coordinator
        .render_editor_project(project)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn export_clip_cover(
    state: State<'_, AppState>,
    clip_id: String,
    time_sec: f64,
    aspect: String,
) -> Result<CoverExportResult, String> {
    state
        .coordinator
        .export_clip_cover(&clip_id, time_sec, &aspect)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
fn trigger_instant_replay(
    state: State<'_, AppState>,
    clip_id: Option<String>,
) -> Result<OverlayState, String> {
    state
        .coordinator
        .trigger_instant_replay(clip_id)
        .map_err(to_cmd_err)
}

#[tauri::command]
fn dismiss_instant_replay(state: State<'_, AppState>) -> OverlayState {
    state.coordinator.dismiss_instant_replay()
}

#[tauri::command]
fn generate_stream_chapters(
    state: State<'_, AppState>,
    flight_log_path: Option<String>,
    vod_offset_sec: Option<f64>,
) -> Result<StreamChaptersResult, String> {
    state
        .coordinator
        .generate_stream_chapters(flight_log_path, vod_offset_sec)
        .map_err(to_cmd_err)
}

#[tauri::command]
fn trigger_test_overlay_alert(
    state: State<'_, AppState>,
    kind: String,
    label: String,
    sublabel: String,
) -> OverlayState {
    state
        .coordinator
        .trigger_test_overlay_alert(kind, label, sublabel)
}

#[tauri::command]
async fn set_obs_overlay_visible(
    state: State<'_, AppState>,
    enabled: bool,
) -> Result<ObsStatus, String> {
    state
        .coordinator
        .set_obs_overlay_visible(enabled)
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
fn set_overlay_preview_mode(
    state: State<'_, AppState>,
    in_active_match: bool,
    show_minimap_cover: bool,
    show_hud_pill: Option<bool>,
    show_queue_reel: Option<bool>,
) -> OverlayState {
    state.coordinator.set_overlay_preview_mode(
        in_active_match,
        show_minimap_cover,
        show_hud_pill,
        show_queue_reel,
    )
}

#[tauri::command]
async fn run_demo_match_simulation(state: State<'_, AppState>) -> Result<DemoSimResult, String> {
    state
        .coordinator
        .run_demo_match_simulation()
        .await
        .map_err(to_cmd_err)
}

#[tauri::command]
async fn replay_flight_recording(
    state: State<'_, AppState>,
    jsonl_path: String,
) -> Result<DemoSimResult, String> {
    state
        .coordinator
        .replay_flight_recording(&jsonl_path)
        .await
        .map_err(to_cmd_err)
}

fn default_library_dir() -> PathBuf {
    dirs::video_dir()
        .or_else(dirs::data_local_dir)
        .unwrap_or_else(std::env::temp_dir)
        .join("ClipperJhinLibrary")
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let _ = tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "clipper=info,jnr_riot=info,jnr_obs=info,jnr_media=info".into()),
        )
        .try_init();

    let rt = tokio::runtime::Builder::new_multi_thread()
        .enable_all()
        .build()
        .expect("failed to build Tokio runtime");

    let library_dir = default_library_dir();
    let coordinator = rt
        .block_on(StudioCoordinator::new(library_dir, None))
        .expect("failed to initialize StudioCoordinator");

    let _rt_guard = rt.enter();

    tauri::Builder::default()
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(tauri_plugin_process::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .manage(AppState {
            coordinator: Arc::clone(&coordinator),
        })
        .setup(move |app| {
            coordinator.attach_app_handle(app.handle().clone());
            coordinator.start_background_tasks();
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            get_dashboard_state,
            list_clips,
            retrim_clip,
            apply_clip_template,
            update_clip_metadata,
            import_edited_shorts,
            import_raw_clips,
            set_clip_thumbnail,
            delete_clip,
            delete_montage,
            open_in_file_manager,
            import_youtube_short,
            run_demo_recover_edited_montage,
            build_sniper_montage,
            list_montages,
            list_music_tracks,
            add_music_track,
            extract_audio_from_source,
            delete_music_track,
            update_settings,
            connect_obs,
            inject_obs_overlay,
            set_obs_overlay_visible,
            trigger_test_overlay_alert,
            set_overlay_preview_mode,
            set_overlay_theme,
            list_obs_scenes,
            trigger_scene_cut,
            prepare_editor_proxy,
            get_audio_waveform,
            render_editor_project,
            export_clip_cover,
            trigger_instant_replay,
            dismiss_instant_replay,
            generate_stream_chapters,
            run_demo_match_simulation,
            replay_flight_recording,
        ])
        .run(tauri::generate_context!())
        .expect("error while running Clipper Tauri application");
}
