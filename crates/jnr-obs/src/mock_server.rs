use std::path::PathBuf;
use std::sync::Arc;
use std::sync::atomic::{AtomicU64, Ordering};

use anyhow::{Context, Result};
use base64::Engine as _;
use base64::engine::general_purpose::STANDARD as BASE64_STANDARD;
use futures_util::{SinkExt, StreamExt};
use parking_lot::Mutex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use tokio::net::{TcpListener, TcpStream};
use tokio::sync::watch;
use tokio::task::JoinHandle;
use tokio_tungstenite::tungstenite::Message;
use tokio_tungstenite::tungstenite::protocol::CloseFrame;
use tokio_tungstenite::tungstenite::protocol::frame::coding::CloseCode;
use tracing::{debug, warn};

const MOCK_OBS_STUDIO_VERSION: &str = "31.0.0";
const MOCK_OBS_WS_VERSION: &str = "5.5.4";
const MOCK_RPC_VERSION: u32 = 1;
const DEFAULT_SCENE_NAME: &str = "League Gameplay";
const DEFAULT_SCENE_UUID: &str = "11111111-1111-4111-8111-111111111111";
const LOBBY_SCENE_NAME: &str = "Client / Lobby";
const LOBBY_SCENE_UUID: &str = "22222222-2222-4222-8222-222222222222";
const ENDING_SCENE_NAME: &str = "Ending / BRB";
const ENDING_SCENE_UUID: &str = "33333333-3333-4333-8333-333333333333";

const CUT_TRANSITION_UUID: &str = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const FADE_TRANSITION_UUID: &str = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
const STINGER_TRANSITION_UUID: &str = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";

/// Recorded `obs-websocket` v5 request captured by [`MockObsServer`].
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct RecordedObsCommand {
    pub request_type: String,
    pub request_data: Value,
}

/// Stored input entry inside [`MockObsServer`] state.
#[derive(Debug, Clone, PartialEq)]
pub struct MockObsInput {
    pub name: String,
    pub uuid: String,
    pub kind: String,
    pub settings: Value,
}

/// Configuration for launching a [`MockObsServer`].
#[derive(Debug, Clone)]
pub struct MockObsConfig {
    pub password: Option<String>,
    pub fixture_output_path: Option<PathBuf>,
    pub source_record_output_path: Option<PathBuf>,
    pub initial_scene: String,
    pub chapters_supported: bool,
}

impl Default for MockObsConfig {
    fn default() -> Self {
        Self {
            password: None,
            fixture_output_path: None,
            source_record_output_path: None,
            initial_scene: DEFAULT_SCENE_NAME.to_string(),
            chapters_supported: true,
        }
    }
}

#[derive(Debug, Clone)]
struct MockObsScene {
    name: String,
    uuid: String,
}

#[derive(Debug, Clone)]
struct MockObsTransition {
    name: String,
    uuid: String,
    kind: String,
    fixed: bool,
    configurable: bool,
}

struct MockServerState {
    config: MockObsConfig,
    recording: bool,
    current_scene: String,
    current_scene_uuid: String,
    scenes: Vec<MockObsScene>,
    current_transition: String,
    transitions: Vec<MockObsTransition>,
    inputs: Vec<MockObsInput>,
    next_id: u64,
}

/// Real `tokio-tungstenite` WebSocket server speaking the `obs-websocket` v5 JSON protocol.
pub struct MockObsServer {
    port: u16,
    commands: Arc<Mutex<Vec<RecordedObsCommand>>>,
    recorded_requests: Arc<Mutex<Vec<String>>>,
    state: Arc<Mutex<MockServerState>>,
    shutdown_tx: watch::Sender<bool>,
    accept_handle: Mutex<Option<JoinHandle<()>>>,
}

impl MockObsServer {
    /// Starts a mock OBS WebSocket v5 server bound to `127.0.0.1:0`.
    pub async fn start(config: MockObsConfig) -> Result<Self> {
        let listener = TcpListener::bind("127.0.0.1:0")
            .await
            .context("failed to bind MockObsServer to 127.0.0.1:0")?;
        let port = listener
            .local_addr()
            .context("failed to read MockObsServer local_addr")?
            .port();

        let current_scene = config.initial_scene.clone();
        let mut scenes = vec![MockObsScene {
            name: current_scene.clone(),
            uuid: DEFAULT_SCENE_UUID.to_string(),
        }];
        for (extra_name, extra_uuid) in [
            (LOBBY_SCENE_NAME, LOBBY_SCENE_UUID),
            (ENDING_SCENE_NAME, ENDING_SCENE_UUID),
        ] {
            if !scenes.iter().any(|s| s.name == extra_name) {
                scenes.push(MockObsScene {
                    name: extra_name.to_string(),
                    uuid: extra_uuid.to_string(),
                });
            }
        }
        let transitions = vec![
            MockObsTransition {
                name: "Cut".to_string(),
                uuid: CUT_TRANSITION_UUID.to_string(),
                kind: "cut_transition".to_string(),
                fixed: true,
                configurable: false,
            },
            MockObsTransition {
                name: "Fade".to_string(),
                uuid: FADE_TRANSITION_UUID.to_string(),
                kind: "fade_transition".to_string(),
                fixed: false,
                configurable: false,
            },
            MockObsTransition {
                name: "Stinger".to_string(),
                uuid: STINGER_TRANSITION_UUID.to_string(),
                kind: "obs_stinger_transition".to_string(),
                fixed: false,
                configurable: true,
            },
        ];

        let commands = Arc::new(Mutex::new(Vec::new()));
        let recorded_requests = Arc::new(Mutex::new(Vec::new()));
        let state = Arc::new(Mutex::new(MockServerState {
            config,
            recording: false,
            current_scene,
            current_scene_uuid: DEFAULT_SCENE_UUID.to_string(),
            scenes,
            current_transition: "Cut".to_string(),
            transitions,
            inputs: Vec::new(),
            next_id: 1,
        }));

        let (shutdown_tx, mut shutdown_rx) = watch::channel(false);
        let conn_counter = Arc::new(AtomicU64::new(1));

        let commands_bg = Arc::clone(&commands);
        let recorded_requests_bg = Arc::clone(&recorded_requests);
        let state_bg = Arc::clone(&state);

        let accept_handle = tokio::spawn(async move {
            loop {
                tokio::select! {
                    changed = shutdown_rx.changed() => {
                        if changed.is_err() || *shutdown_rx.borrow() {
                            break;
                        }
                    }
                    accept_res = listener.accept() => {
                        match accept_res {
                            Ok((stream, _addr)) => {
                                let conn_id = conn_counter.fetch_add(1, Ordering::Relaxed);
                                let commands_conn = Arc::clone(&commands_bg);
                                let recorded_requests_conn = Arc::clone(&recorded_requests_bg);
                                let state_conn = Arc::clone(&state_bg);
                                let mut conn_shutdown = shutdown_rx.clone();

                                tokio::spawn(async move {
                                    tokio::select! {
                                        _ = handle_connection(stream, conn_id, commands_conn, recorded_requests_conn, state_conn) => {}
                                        _ = conn_shutdown.changed() => {}
                                    }
                                });
                            }
                            Err(err) => {
                                warn!(?err, "MockObsServer accept error");
                                break;
                            }
                        }
                    }
                }
            }
        });

        Ok(Self {
            port,
            commands,
            recorded_requests,
            state,
            shutdown_tx,
            accept_handle: Mutex::new(Some(accept_handle)),
        })
    }

    /// Convenience constructor with an optional password and `StopRecord` fixture output path.
    pub async fn start_with(
        password: Option<String>,
        fixture_output_path: Option<PathBuf>,
    ) -> Result<Self> {
        Self::start(MockObsConfig {
            password,
            fixture_output_path,
            ..Default::default()
        })
        .await
    }

    /// Returns the ephemeral TCP port this mock server is listening on.
    pub fn port(&self) -> u16 {
        self.port
    }

    /// Returns a snapshot of all recorded `obs-websocket` requests handled by this server.
    pub fn recorded_commands(&self) -> Vec<RecordedObsCommand> {
        self.commands.lock().clone()
    }

    /// Returns a snapshot of formatted request names recorded by this server.
    pub fn recorded_requests(&self) -> Vec<String> {
        self.recorded_requests.lock().clone()
    }

    /// Returns a shared handle to the recorded commands audit log.
    pub fn recorded_commands_arc(&self) -> Arc<Mutex<Vec<RecordedObsCommand>>> {
        Arc::clone(&self.commands)
    }

    /// Returns a snapshot of all inputs currently registered in the mock server state.
    pub fn inputs(&self) -> Vec<MockObsInput> {
        self.state.lock().inputs.clone()
    }

    /// Signals the mock server to stop accepting connections and closes active handlers.
    pub fn shutdown(&self) {
        let _ = self.shutdown_tx.send(true);
        if let Some(handle) = self.accept_handle.lock().take() {
            handle.abort();
        }
    }
}

impl Drop for MockObsServer {
    fn drop(&mut self) {
        self.shutdown();
    }
}

#[derive(Debug, Deserialize)]
struct ClientEnvelope {
    op: u8,
    d: Value,
}

#[derive(Debug, Deserialize)]
struct IdentifyPayload {
    #[serde(rename = "rpcVersion")]
    rpc_version: u32,
    #[serde(default)]
    authentication: Option<String>,
}

async fn handle_connection(
    stream: TcpStream,
    conn_id: u64,
    commands: Arc<Mutex<Vec<RecordedObsCommand>>>,
    recorded_requests: Arc<Mutex<Vec<String>>>,
    state: Arc<Mutex<MockServerState>>,
) {
    let ws_stream = match tokio_tungstenite::accept_async(stream).await {
        Ok(ws) => ws,
        Err(err) => {
            warn!(conn_id, ?err, "MockObsServer WebSocket handshake failed");
            return;
        }
    };

    let (mut write, mut read) = ws_stream.split();

    let (password, challenge, salt) = {
        let guard = state.lock();
        let challenge = BASE64_STANDARD.encode(format!("jnr-mock-challenge-{conn_id}"));
        let salt = BASE64_STANDARD.encode(format!("jnr-mock-salt-{conn_id}"));
        (guard.config.password.clone(), challenge, salt)
    };

    let hello_data = if password.is_some() {
        json!({
            "obsWebSocketVersion": MOCK_OBS_WS_VERSION,
            "rpcVersion": MOCK_RPC_VERSION,
            "authentication": {
                "challenge": challenge,
                "salt": salt,
            }
        })
    } else {
        json!({
            "obsWebSocketVersion": MOCK_OBS_WS_VERSION,
            "rpcVersion": MOCK_RPC_VERSION,
        })
    };

    let hello_msg = json!({
        "op": 0,
        "d": hello_data,
    });
    if write
        .send(Message::text(hello_msg.to_string()))
        .await
        .is_err()
    {
        return;
    }

    // Expect OpCode 1 (Identify).
    let Some(Ok(first_msg)) = read.next().await else {
        return;
    };
    let Ok(first_text) = first_msg.into_text() else {
        return;
    };
    let Ok(envelope) = serde_json::from_str::<ClientEnvelope>(&first_text) else {
        return;
    };
    if envelope.op != 1 {
        let _ = write
            .send(Message::Close(Some(CloseFrame {
                code: CloseCode::Library(4007),
                reason: "Expected Identify opcode.".into(),
            })))
            .await;
        return;
    }

    let Ok(identify) = serde_json::from_value::<IdentifyPayload>(envelope.d) else {
        let _ = write
            .send(Message::Close(Some(CloseFrame {
                code: CloseCode::Library(4002),
                reason: "Invalid Identify payload.".into(),
            })))
            .await;
        return;
    };

    if identify.rpc_version != MOCK_RPC_VERSION {
        let _ = write
            .send(Message::Close(Some(CloseFrame {
                code: CloseCode::Library(4010),
                reason: "Unsupported RPC version.".into(),
            })))
            .await;
        return;
    }

    if let Some(ref expected_pw) = password {
        let expected_auth = compute_obs_auth(expected_pw, &salt, &challenge);
        let matches = identify.authentication.as_deref() == Some(expected_auth.as_str());
        if !matches {
            debug!(conn_id, "MockObsServer authentication mismatch; closing 4009");
            let _ = write
                .send(Message::Close(Some(CloseFrame {
                    code: CloseCode::Library(4009),
                    reason: "Authentication failed.".into(),
                })))
                .await;
            let _ = write.flush().await;
            return;
        }
    }

    let identified = json!({
        "op": 2,
        "d": {
            "negotiatedRpcVersion": MOCK_RPC_VERSION,
        }
    });
    if write
        .send(Message::text(identified.to_string()))
        .await
        .is_err()
    {
        return;
    }

    // Request loop.
    while let Some(msg_res) = read.next().await {
        let msg = match msg_res {
            Ok(m) => m,
            Err(_) => break,
        };

        if msg.is_close() {
            break;
        }
        if msg.is_ping() {
            let _ = write.send(Message::Pong(msg.into_data())).await;
            continue;
        }
        let Ok(text) = msg.into_text() else {
            continue;
        };
        let Ok(envelope) = serde_json::from_str::<ClientEnvelope>(&text) else {
            continue;
        };

        match envelope.op {
            3 => {
                // Reidentify
                let _ = write.send(Message::text(identified.to_string())).await;
            }
            6 => {
                // Request
                let request_id = envelope
                    .d
                    .get("requestId")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let request_type = envelope
                    .d
                    .get("requestType")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_string();
                let request_data = envelope
                    .d
                    .get("requestData")
                    .cloned()
                    .unwrap_or_else(|| json!({}));

                commands.lock().push(RecordedObsCommand {
                    request_type: request_type.clone(),
                    request_data: request_data.clone(),
                });

                let response = dispatch_request(
                    &state,
                    &recorded_requests,
                    &request_id,
                    &request_type,
                    &request_data,
                );
                if write
                    .send(Message::text(response.to_string()))
                    .await
                    .is_err()
                {
                    break;
                }
            }
            _ => {}
        }
    }
}

fn compute_obs_auth(password: &str, salt: &str, challenge: &str) -> String {
    let mut hasher = Sha256::new();
    hasher.update(password.as_bytes());
    hasher.update(salt.as_bytes());
    let secret = BASE64_STANDARD.encode(hasher.finalize_reset());

    hasher.update(secret.as_bytes());
    hasher.update(challenge.as_bytes());
    BASE64_STANDARD.encode(hasher.finalize())
}

fn ok_response(request_id: &str, request_type: &str, response_data: Option<Value>) -> Value {
    let mut d = json!({
        "requestType": request_type,
        "requestId": request_id,
        "requestStatus": {
            "result": true,
            "code": 100,
        }
    });
    if let Some(data) = response_data {
        d.as_object_mut()
            .expect("d is object")
            .insert("responseData".to_string(), data);
    }
    json!({
        "op": 7,
        "d": d,
    })
}

fn err_response(request_id: &str, request_type: &str, code: u16, comment: &str) -> Value {
    json!({
        "op": 7,
        "d": {
            "requestType": request_type,
            "requestId": request_id,
            "requestStatus": {
                "result": false,
                "code": code,
                "comment": comment,
            }
        }
    })
}

fn dispatch_request(
    state: &Arc<Mutex<MockServerState>>,
    recorded_requests: &Arc<Mutex<Vec<String>>>,
    request_id: &str,
    request_type: &str,
    request_data: &Value,
) -> Value {
    let mut guard = state.lock();

    if request_type != "SetCurrentProgramScene" {
        recorded_requests.lock().push(request_type.to_string());
    }

    match request_type {
        "GetVersion" => ok_response(
            request_id,
            request_type,
            Some(json!({
                "obsStudioVersion": MOCK_OBS_STUDIO_VERSION,
                "obsWebSocketVersion": MOCK_OBS_WS_VERSION,
                "rpcVersion": MOCK_RPC_VERSION,
                "availableRequests": [
                    "GetVersion",
                    "GetRecordStatus",
                    "StartRecord",
                    "StopRecord",
                    "CreateRecordChapter",
                    "GetCurrentProgramScene",
                    "GetSceneList",
                    "SetCurrentProgramScene",
                    "GetSceneTransitionList",
                    "SetCurrentSceneTransition",
                    "GetInputList",
                    "CreateInput",
                    "SetInputSettings",
                    "GetSceneItemId",
                    "SetSceneItemEnabled",
                    "CallVendorRequest"
                ],
                "supportedImageFormats": ["png", "jpg"],
                "platform": "windows",
                "platformDescription": "Windows 11"
            })),
        ),
        "GetRecordStatus" => {
            let active = guard.recording;
            ok_response(
                request_id,
                request_type,
                Some(json!({
                    "outputActive": active,
                    "outputPaused": false,
                    "outputTimecode": if active { "00:00:12.345" } else { "00:00:00.000" },
                    "outputDuration": if active { 12345 } else { 0 },
                    "outputBytes": if active { 2_048_576 } else { 0 }
                })),
            )
        }
        "StartRecord" => {
            guard.recording = true;
            ok_response(request_id, request_type, None)
        }
        "StopRecord" => {
            guard.recording = false;
            let output_path = guard
                .config
                .fixture_output_path
                .as_ref()
                .map(|p| p.to_string_lossy().to_string())
                .unwrap_or_default();
            ok_response(
                request_id,
                request_type,
                Some(json!({ "outputPath": output_path })),
            )
        }
        "CreateRecordChapter" => {
            if guard.config.chapters_supported {
                ok_response(request_id, request_type, None)
            } else {
                err_response(
                    request_id,
                    request_type,
                    701,
                    "Chapters are only supported with Hybrid MP4",
                )
            }
        }
        "GetCurrentProgramScene" => ok_response(
            request_id,
            request_type,
            Some(json!({
                "sceneName": guard.current_scene,
                "sceneUuid": guard.current_scene_uuid,
            })),
        ),
        "GetSceneList" => {
            let scenes: Vec<Value> = guard
                .scenes
                .iter()
                .enumerate()
                .map(|(index, scene)| {
                    json!({
                        "sceneName": scene.name,
                        "sceneUuid": scene.uuid,
                        "sceneIndex": index
                    })
                })
                .collect();
            ok_response(
                request_id,
                request_type,
                Some(json!({
                    "currentProgramSceneName": guard.current_scene,
                    "currentProgramSceneUuid": guard.current_scene_uuid,
                    "scenes": scenes
                })),
            )
        }
        "SetCurrentProgramScene" => {
            let scene_name = request_data.get("sceneName").and_then(Value::as_str);
            let scene_uuid = request_data.get("sceneUuid").and_then(Value::as_str);

            let Some(found) = guard
                .scenes
                .iter()
                .find(|s| {
                    scene_name.is_some_and(|n| s.name == n)
                        || scene_uuid.is_some_and(|u| s.uuid == u)
                })
                .cloned()
            else {
                return err_response(request_id, request_type, 600, "Scene not found");
            };

            guard.current_scene = found.name.clone();
            guard.current_scene_uuid = found.uuid;
            recorded_requests
                .lock()
                .push(format!("SetCurrentProgramScene:{}", found.name));

            ok_response(request_id, request_type, None)
        }
        "GetSceneTransitionList" => {
            let current_transition = guard
                .transitions
                .iter()
                .find(|t| t.name == guard.current_transition)
                .cloned();
            let transitions: Vec<Value> = guard
                .transitions
                .iter()
                .map(|t| {
                    json!({
                        "transitionName": t.name,
                        "transitionUuid": t.uuid,
                        "transitionKind": t.kind,
                        "transitionFixed": t.fixed,
                        "transitionConfigurable": t.configurable,
                    })
                })
                .collect();

            ok_response(
                request_id,
                request_type,
                Some(json!({
                    "currentSceneTransitionName": current_transition.as_ref().map(|t| t.name.as_str()),
                    "currentSceneTransitionUuid": current_transition.as_ref().map(|t| t.uuid.as_str()),
                    "currentSceneTransitionKind": current_transition.as_ref().map(|t| t.kind.as_str()),
                    "transitions": transitions,
                })),
            )
        }
        "SetCurrentSceneTransition" => {
            let Some(transition_name) = request_data.get("transitionName").and_then(Value::as_str)
            else {
                return err_response(request_id, request_type, 300, "Missing transitionName");
            };

            let Some(found) = guard
                .transitions
                .iter()
                .find(|t| t.name == transition_name)
                .cloned()
            else {
                return err_response(request_id, request_type, 600, "Transition not found");
            };

            guard.current_transition = found.name;
            ok_response(request_id, request_type, None)
        }
        "GetInputList" => {
            let filter_kind = request_data.get("inputKind").and_then(Value::as_str);
            let inputs: Vec<Value> = guard
                .inputs
                .iter()
                .filter(|input| filter_kind.is_none_or(|k| input.kind == k))
                .map(|input| {
                    json!({
                        "inputName": input.name,
                        "inputUuid": input.uuid,
                        "inputKind": input.kind,
                        "unversionedInputKind": input.kind,
                    })
                })
                .collect();
            ok_response(request_id, request_type, Some(json!({ "inputs": inputs })))
        }
        "CreateInput" => {
            let Some(input_name) = request_data.get("inputName").and_then(Value::as_str) else {
                return err_response(request_id, request_type, 300, "Missing inputName");
            };
            let Some(input_kind) = request_data.get("inputKind").and_then(Value::as_str) else {
                return err_response(request_id, request_type, 300, "Missing inputKind");
            };
            if guard.inputs.iter().any(|i| i.name == input_name) {
                return err_response(request_id, request_type, 601, "Input already exists");
            }

            let id = guard.next_id;
            guard.next_id += 1;
            let input_uuid = format!("00000000-0000-4000-8000-{id:012x}");
            let settings = request_data
                .get("inputSettings")
                .cloned()
                .unwrap_or_else(|| json!({}));

            guard.inputs.push(MockObsInput {
                name: input_name.to_string(),
                uuid: input_uuid.clone(),
                kind: input_kind.to_string(),
                settings,
            });

            ok_response(
                request_id,
                request_type,
                Some(json!({
                    "inputUuid": input_uuid,
                    "sceneItemId": id as i64,
                })),
            )
        }
        "SetInputSettings" => {
            let input_name = request_data.get("inputName").and_then(Value::as_str);
            let input_uuid = request_data.get("inputUuid").and_then(Value::as_str);
            let overlay = request_data
                .get("overlay")
                .and_then(Value::as_bool)
                .unwrap_or(true);
            let new_settings = request_data
                .get("inputSettings")
                .cloned()
                .unwrap_or_else(|| json!({}));

            let found = guard.inputs.iter_mut().find(|i| {
                input_name.is_some_and(|n| i.name == n)
                    || input_uuid.is_some_and(|u| i.uuid == u)
            });

            let Some(existing) = found else {
                return err_response(request_id, request_type, 600, "Input not found");
            };

            if overlay {
                if let (Some(dst), Some(src)) =
                    (existing.settings.as_object_mut(), new_settings.as_object())
                {
                    for (k, v) in src {
                        dst.insert(k.clone(), v.clone());
                    }
                } else {
                    existing.settings = new_settings;
                }
            } else {
                existing.settings = new_settings;
            }

            ok_response(request_id, request_type, None)
        }
        "GetSceneItemId" => {
            let source_name = request_data
                .get("sourceName")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let idx = guard
                .inputs
                .iter()
                .position(|i| i.name == source_name)
                .map(|i| (i as i64) + 1);
            if let Some(scene_item_id) = idx {
                ok_response(
                    request_id,
                    request_type,
                    Some(json!({ "sceneItemId": scene_item_id })),
                )
            } else {
                err_response(request_id, request_type, 600, "Scene item not found")
            }
        }
        "SetSceneItemEnabled" => ok_response(request_id, request_type, None),
        "CallVendorRequest" => {
            let vendor_name = request_data
                .get("vendorName")
                .and_then(Value::as_str)
                .unwrap_or_default();
            let vendor_request_type = request_data
                .get("requestType")
                .and_then(Value::as_str)
                .unwrap_or_default();

            let response_data =
                if vendor_name == "source-record" && vendor_request_type == "record_stop" {
                    if let Some(ref p) = guard.config.source_record_output_path {
                        json!({ "outputPath": p.to_string_lossy() })
                    } else {
                        json!({})
                    }
                } else {
                    json!({})
                };

            ok_response(
                request_id,
                request_type,
                Some(json!({
                    "vendorName": vendor_name,
                    "requestType": vendor_request_type,
                    "responseData": response_data,
                })),
            )
        }
        _ => err_response(
            request_id,
            request_type,
            204,
            &format!("Unknown request type: {request_type}"),
        ),
    }
}
