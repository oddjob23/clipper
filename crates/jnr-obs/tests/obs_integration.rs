use std::path::PathBuf;
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use jnr_obs::{
    JIN_OVERLAY_INPUT_NAME, MockObsConfig, MockObsServer, ObsController, wait_for_recording_ready,
};
use serde_json::json;

struct TempDirGuard {
    path: PathBuf,
}

impl TempDirGuard {
    fn new(prefix: &str) -> Self {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock after epoch")
            .as_nanos();
        let path = std::env::temp_dir().join(format!("{prefix}-{}-{nanos}", std::process::id()));
        std::fs::create_dir_all(&path).expect("create temp dir");
        Self { path }
    }
}

impl Drop for TempDirGuard {
    fn drop(&mut self) {
        let _ = std::fs::remove_dir_all(&self.path);
    }
}

#[tokio::test]
async fn auth_failure_and_success_with_status() {
    let server = MockObsServer::start_with(Some("super-secret-4444".to_string()), None)
        .await
        .expect("start mock OBS server");

    // Wrong password must fail SHA-256 auth handshake (close code 4009).
    let wrong_err = ObsController::connect("127.0.0.1", server.port(), Some("wrong-password"))
        .await
        .err()
        .expect("wrong password should fail connection");
    assert!(
        wrong_err.chain().any(|c| c.to_string().contains("Authentication failed")
            || c.to_string().contains("4009")
            || c.to_string().contains("closed")
            || c.to_string().contains("handshake")),
        "unexpected error for wrong password: {wrong_err:#}"
    );

    // Missing password when server requires one must also fail.
    assert!(
        ObsController::connect("127.0.0.1", server.port(), None)
            .await
            .is_err(),
        "missing password should fail connection"
    );

    // Correct password succeeds and returns status.
    let controller = ObsController::connect("127.0.0.1", server.port(), Some("super-secret-4444"))
        .await
        .expect("correct password should connect");

    let status = controller.status().await.expect("query status");
    assert!(status.connected);
    assert_eq!(status.obs_version.as_deref(), Some("31.0.0"));
    assert_eq!(status.websocket_version.as_deref(), Some("5.5.4"));
    assert!(!status.recording);
    assert_eq!(status.current_scene.as_deref(), Some("League Gameplay"));

    server.shutdown();
}

#[tokio::test]
async fn recording_lifecycle_with_chapter_and_file_ready_wait() {
    let temp = TempDirGuard::new("jnr-obs-rec");
    let mp4_path = temp.path.join("match_recording.mp4");

    let server = MockObsServer::start_with(Some("jhin-pass".to_string()), Some(mp4_path.clone()))
        .await
        .expect("start mock OBS server");

    let controller = ObsController::connect("127.0.0.1", server.port(), Some("jhin-pass"))
        .await
        .expect("connect");

    controller
        .start_match_recording(false, None)
        .await
        .expect("start recording");

    let mid_status = controller.status().await.expect("status while recording");
    assert!(mid_status.recording);

    controller
        .add_highlight_chapter("Curtain Call Snipe")
        .await
        .expect("add highlight chapter");

    // Simulate OBS writing the MP4 file slightly asynchronously after StopRecord.
    let writer_path = mp4_path.clone();
    tokio::spawn(async move {
        tokio::time::sleep(Duration::from_millis(80)).await;
        tokio::fs::write(&writer_path, b"\x00\x00\x00\x18ftypmp42mock-video-bytes")
            .await
            .expect("write mock mp4");
    });

    let returned_path = controller
        .stop_match_recording(false, None)
        .await
        .expect("stop recording")
        .expect("output path should be returned");
    assert_eq!(returned_path, mp4_path);
    assert!(returned_path.exists());

    let end_status = controller.status().await.expect("status after stop");
    assert!(!end_status.recording);

    let cmds = server.recorded_commands();
    let types: Vec<&str> = cmds.iter().map(|c| c.request_type.as_str()).collect();
    assert!(types.contains(&"StartRecord"));
    assert!(types.contains(&"CreateRecordChapter"));
    assert!(types.contains(&"StopRecord"));

    let chapter_cmd = cmds
        .iter()
        .find(|c| c.request_type == "CreateRecordChapter")
        .expect("CreateRecordChapter recorded");
    assert_eq!(
        chapter_cmd.request_data.get("chapterName"),
        Some(&json!("Curtain Call Snipe"))
    );

    server.shutdown();
}

#[tokio::test]
async fn unsupported_chapter_container_error_is_ignored_gracefully() {
    let server = MockObsServer::start(MockObsConfig {
        chapters_supported: false,
        ..Default::default()
    })
    .await
    .expect("start mock server");

    let controller = ObsController::connect("127.0.0.1", server.port(), None)
        .await
        .expect("connect without password");

    controller
        .start_match_recording(false, None)
        .await
        .expect("start recording");
    controller
        .add_highlight_chapter("4th Shot Solo Kill")
        .await
        .expect("unsupported chapter error should be ignored gracefully");

    assert!(
        server
            .recorded_commands()
            .iter()
            .any(|c| c.request_type == "CreateRecordChapter")
    );

    server.shutdown();
}

#[tokio::test]
async fn inject_jhin_overlay_creates_then_updates_settings() {
    let server = MockObsServer::start(MockObsConfig::default())
        .await
        .expect("start mock server");

    let controller = ObsController::connect("127.0.0.1", server.port(), None)
        .await
        .expect("connect");

    // First call: input does not exist -> CreateInput.
    let scene_first = controller
        .inject_jhin_overlay(None, "http://127.0.0.1:3844/overlay?v=1")
        .await
        .expect("first inject");
    assert_eq!(scene_first, "League Gameplay");

    // Second call: input already exists -> SetInputSettings.
    let scene_second = controller
        .inject_jhin_overlay(None, "http://127.0.0.1:3844/overlay?v=2")
        .await
        .expect("second inject");
    assert_eq!(scene_second, "League Gameplay");

    let cmds = server.recorded_commands();
    let create_cmds: Vec<_> = cmds
        .iter()
        .filter(|c| c.request_type == "CreateInput")
        .collect();
    let update_cmds: Vec<_> = cmds
        .iter()
        .filter(|c| c.request_type == "SetInputSettings")
        .collect();

    assert_eq!(create_cmds.len(), 1);
    assert_eq!(update_cmds.len(), 1);

    let create_data = &create_cmds[0].request_data;
    assert_eq!(create_data["sceneName"], json!("League Gameplay"));
    assert_eq!(create_data["inputName"], json!(JIN_OVERLAY_INPUT_NAME));
    assert_eq!(create_data["inputKind"], json!("browser_source"));
    assert_eq!(
        create_data["inputSettings"],
        json!({
            "url": "http://127.0.0.1:3844/overlay?v=1",
            "width": 1920,
            "height": 1080,
            "fps": 60,
            "reroute_audio": false,
        })
    );

    let update_data = &update_cmds[0].request_data;
    assert_eq!(update_data["inputName"], json!(JIN_OVERLAY_INPUT_NAME));
    assert_eq!(
        update_data["inputSettings"]["url"],
        json!("http://127.0.0.1:3844/overlay?v=2")
    );

    let inputs = server.inputs();
    assert_eq!(inputs.len(), 1);
    assert_eq!(inputs[0].name, JIN_OVERLAY_INPUT_NAME);
    assert_eq!(
        inputs[0].settings["url"],
        json!("http://127.0.0.1:3844/overlay?v=2")
    );

    // Toggle scene item visibility off then back on and verify SetSceneItemEnabled dispatch.
    assert!(
        !controller
            .set_jhin_overlay_enabled(None, false)
            .await
            .expect("hide overlay")
    );
    assert!(
        controller
            .set_jhin_overlay_enabled(None, true)
            .await
            .expect("show overlay")
    );
    let all_cmds = server.recorded_commands();
    let vis_cmds: Vec<_> = all_cmds
        .iter()
        .filter(|c| c.request_type == "SetSceneItemEnabled")
        .collect();
    assert_eq!(vis_cmds.len(), 2);
    assert_eq!(vis_cmds[0].request_data["sceneItemEnabled"], json!(false));
    assert_eq!(vis_cmds[1].request_data["sceneItemEnabled"], json!(true));

    server.shutdown();
}

#[tokio::test]
async fn source_record_vendor_requests_dispatched() {
    let temp = TempDirGuard::new("jnr-obs-sr");
    let sr_mp4 = temp.path.join("source_record_clip.mp4");
    std::fs::write(&sr_mp4, b"source-record-mp4-bytes").expect("write source-record fixture");

    let server = MockObsServer::start(MockObsConfig {
        source_record_output_path: Some(sr_mp4.clone()),
        ..Default::default()
    })
    .await
    .expect("start mock server");

    let controller = ObsController::connect("127.0.0.1", server.port(), None)
        .await
        .expect("connect");

    controller
        .start_match_recording(true, Some("Jhin Source Record"))
        .await
        .expect("start source-record");

    let stopped = controller
        .stop_match_recording(true, Some("Jhin Source Record"))
        .await
        .expect("stop source-record");
    assert_eq!(stopped, Some(sr_mp4));

    let vendor_cmds: Vec<_> = server
        .recorded_commands()
        .into_iter()
        .filter(|c| c.request_type == "CallVendorRequest")
        .collect();
    assert_eq!(vendor_cmds.len(), 2);

    assert_eq!(vendor_cmds[0].request_data["vendorName"], json!("source-record"));
    assert_eq!(vendor_cmds[0].request_data["requestType"], json!("record_start"));
    assert_eq!(
        vendor_cmds[0].request_data["requestData"],
        json!({ "filter": "Jhin Source Record" })
    );

    assert_eq!(vendor_cmds[1].request_data["vendorName"], json!("source-record"));
    assert_eq!(vendor_cmds[1].request_data["requestType"], json!("record_stop"));
    assert_eq!(
        vendor_cmds[1].request_data["requestData"],
        json!({ "filter": "Jhin Source Record" })
    );

    server.shutdown();
}

#[tokio::test]
async fn wait_for_recording_ready_times_out_for_missing_file() {
    let temp = TempDirGuard::new("jnr-obs-timeout");
    let missing = temp.path.join("never_written.mp4");

    let err = wait_for_recording_ready(&missing, Duration::from_millis(250))
        .await
        .expect_err("missing file should time out");
    assert!(err.to_string().contains("timed out waiting for recording file"));
}

#[tokio::test]
async fn scene_listing_program_switching_and_transition_controls() {
    let server = MockObsServer::start(MockObsConfig::default())
        .await
        .expect("start mock server");

    let controller = ObsController::connect("127.0.0.1", server.port(), None)
        .await
        .expect("connect");

    let scenes = controller.list_scenes().await.expect("list scenes");
    assert_eq!(
        scenes,
        vec![
            "League Gameplay".to_string(),
            "Client / Lobby".to_string(),
            "Ending / BRB".to_string(),
        ]
    );

    controller
        .set_program_scene("Client / Lobby")
        .await
        .expect("switch to Client / Lobby");
    let lobby_status = controller.status().await.expect("query status in lobby");
    assert_eq!(lobby_status.current_scene, Some("Client / Lobby".into()));

    controller
        .set_program_scene("League Gameplay")
        .await
        .expect("switch back to League Gameplay");
    let gameplay_status = controller.status().await.expect("query status in gameplay");
    assert_eq!(
        gameplay_status.current_scene,
        Some("League Gameplay".into())
    );

    let transitions = controller
        .list_transitions()
        .await
        .expect("list transitions");
    assert_eq!(
        transitions,
        vec![
            "Cut".to_string(),
            "Fade".to_string(),
            "Stinger".to_string(),
        ]
    );

    controller
        .set_current_transition("Fade")
        .await
        .expect("set current transition to Fade");

    let recorded_requests = server.recorded_requests();
    assert!(recorded_requests.contains(&"SetCurrentProgramScene:Client / Lobby".to_string()));
    assert!(recorded_requests.contains(&"SetCurrentProgramScene:League Gameplay".to_string()));

    let cmds = server.recorded_commands();
    assert!(cmds.iter().any(|c| {
        c.request_type == "SetCurrentSceneTransition"
            && c.request_data.get("transitionName") == Some(&json!("Fade"))
    }));

    server.shutdown();
}

#[tokio::test]
async fn start_or_adopt_match_recording_adopts_active_manual_recording() {
    let server = MockObsServer::start(MockObsConfig::default())
        .await
        .expect("start mock OBS server");
    let controller = ObsController::connect("127.0.0.1", server.port(), None)
        .await
        .expect("connect");

    // Pre-start a manual OBS recording first.
    controller
        .start_match_recording(false, None)
        .await
        .expect("manual start");
    let before_starts = server
        .recorded_commands()
        .iter()
        .filter(|c| c.request_type == "StartRecord")
        .count();
    assert_eq!(before_starts, 1);

    // Calling start_or_adopt_match_recording must adopt instead of sending a second StartRecord.
    let outcome = controller
        .start_or_adopt_match_recording(false, None)
        .await
        .expect("adopt active recording");
    assert!(outcome.adopted_existing);
    assert!(outcome.initial_offset_sec > 0.0);

    let after_starts = server
        .recorded_commands()
        .iter()
        .filter(|c| c.request_type == "StartRecord")
        .count();
    assert_eq!(after_starts, 1, "must not issue a duplicate StartRecord when adopting");

    server.shutdown();
}
