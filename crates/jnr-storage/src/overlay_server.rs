use std::path::PathBuf;
use std::sync::Arc;

use anyhow::{Context, Result};
use axum::extract::ws::{Message, WebSocket, WebSocketUpgrade};
use axum::extract::State;
use axum::http::{header, HeaderValue, StatusCode};
use axum::response::{Html, IntoResponse};
use axum::routing::get;
use axum::{Json, Router};
use futures_util::{SinkExt, StreamExt};
use jnr_types::{OverlayAlert, OverlayState};
use parking_lot::Mutex;
use tokio::net::TcpListener;
use tokio::sync::{oneshot, watch};
use tokio::task::JoinHandle;
use tower_http::cors::CorsLayer;
use tower_http::services::ServeDir;
use tracing::{debug, info, warn};
use uuid::Uuid;

use crate::overlay_html::OVERLAY_HTML;

pub const DEFAULT_OVERLAY_PORT: u16 = 3844;

const OVERLAY_HUD_EMBLEM_PNG: &[u8] = include_bytes!("../assets/overlay-hud-emblem.png");
const OVERLAY_ALERT_CREST_PNG: &[u8] = include_bytes!("../assets/overlay-alert-crest.png");
const OVERLAY_MINIMAP_SHIELD_PNG: &[u8] = include_bytes!("../assets/overlay-minimap-shield.png");

const THEME_ASSETS: &[(&str, &[u8])] = &[
    (
        "/overlay-assets/themes/high_noon-emblem.png",
        include_bytes!("../assets/themes/high_noon_emblem.png"),
    ),
    (
        "/overlay-assets/themes/high_noon-shield.png",
        include_bytes!("../assets/themes/high_noon_shield.png"),
    ),
    (
        "/overlay-assets/themes/dark_cosmic-emblem.png",
        include_bytes!("../assets/themes/dark_cosmic_emblem.png"),
    ),
    (
        "/overlay-assets/themes/dark_cosmic-shield.png",
        include_bytes!("../assets/themes/dark_cosmic_shield.png"),
    ),
    (
        "/overlay-assets/themes/blood_moon-emblem.png",
        include_bytes!("../assets/themes/blood_moon_emblem.png"),
    ),
    (
        "/overlay-assets/themes/blood_moon-shield.png",
        include_bytes!("../assets/themes/blood_moon_shield.png"),
    ),
    (
        "/overlay-assets/themes/project-emblem.png",
        include_bytes!("../assets/themes/project_emblem.png"),
    ),
    (
        "/overlay-assets/themes/project-shield.png",
        include_bytes!("../assets/themes/project_shield.png"),
    ),
    (
        "/overlay-assets/themes/shan_hai-emblem.png",
        include_bytes!("../assets/themes/shan_hai_emblem.png"),
    ),
    (
        "/overlay-assets/themes/shan_hai-shield.png",
        include_bytes!("../assets/themes/shan_hai_shield.png"),
    ),
    (
        "/overlay-assets/themes/empyrean-emblem.png",
        include_bytes!("../assets/themes/empyrean_emblem.png"),
    ),
    (
        "/overlay-assets/themes/empyrean-shield.png",
        include_bytes!("../assets/themes/empyrean_shield.png"),
    ),
    (
        "/overlay-assets/themes/soul_fighter-emblem.png",
        include_bytes!("../assets/themes/soul_fighter_emblem.png"),
    ),
    (
        "/overlay-assets/themes/soul_fighter-shield.png",
        include_bytes!("../assets/themes/soul_fighter_shield.png"),
    ),
    (
        "/overlay-assets/themes/mythmaker-emblem.png",
        include_bytes!("../assets/themes/mythmaker_emblem.png"),
    ),
    (
        "/overlay-assets/themes/mythmaker-shield.png",
        include_bytes!("../assets/themes/mythmaker_shield.png"),
    ),
];

/// Helper to create a uniquely identified [`OverlayAlert`].
pub fn new_overlay_alert(
    kind: impl Into<String>,
    label: impl Into<String>,
    sublabel: impl Into<String>,
) -> OverlayAlert {
    OverlayAlert {
        id: Uuid::new_v4().to_string(),
        kind: kind.into(),
        label: label.into(),
        sublabel: sublabel.into(),
    }
}

struct OverlayShared {
    state: Mutex<OverlayState>,
    tx: watch::Sender<OverlayState>,
}

struct OverlayServerInner {
    port: u16,
    media_root: PathBuf,
    shared: Arc<OverlayShared>,
    shutdown_tx: Mutex<Option<oneshot::Sender<()>>>,
    task: Mutex<Option<JoinHandle<()>>>,
}

/// Handle to a running [`OverlayServer`] providing live state updates, alert pushes, and URL helpers.
#[derive(Clone)]
pub struct OverlayServerHandle {
    inner: Arc<OverlayServerInner>,
}

/// Local HTTP + WebSocket server hosting the OBS Browser Source overlay and `/media` byte-range files.
pub struct OverlayServer;

impl OverlayServer {
    /// Binds `127.0.0.1:{port}` (passing `0` selects an ephemeral port), ensures `media_root` exists,
    /// and starts serving `/overlay`, `/api/state`, `/ws`, and `/media`.
    pub async fn start(
        port: u16,
        media_root: impl Into<PathBuf>,
        initial_state: OverlayState,
    ) -> Result<OverlayServerHandle> {
        let media_root = media_root.into();
        std::fs::create_dir_all(&media_root).with_context(|| {
            format!(
                "failed to create overlay media root directory {}",
                media_root.display()
            )
        })?;

        let listener = TcpListener::bind(("127.0.0.1", port))
            .await
            .with_context(|| format!("failed to bind overlay server on 127.0.0.1:{port}"))?;
        let bound_port = listener
            .local_addr()
            .context("failed to read overlay server local_addr")?
            .port();

        let (tx, _rx) = watch::channel(initial_state.clone());
        let shared = Arc::new(OverlayShared {
            state: Mutex::new(initial_state),
            tx,
        });

        let mut app = Router::new()
            .route("/overlay", get(overlay_page_handler))
            .route("/api/state", get(api_state_handler))
            .route("/ws", get(ws_handler))
            .route("/overlay-assets/hud-emblem.png", get(hud_emblem_handler))
            .route("/overlay-assets/alert-crest.png", get(alert_crest_handler))
            .route(
                "/overlay-assets/minimap-shield.png",
                get(minimap_shield_handler),
            );

        for &(route, bytes) in THEME_ASSETS {
            app = app.route(route, get(move || async move { png_asset_response(bytes) }));
        }

        let app = app
            .nest_service("/media", ServeDir::new(&media_root))
            .layer(CorsLayer::permissive())
            .with_state(Arc::clone(&shared));

        let (shutdown_tx, shutdown_rx) = oneshot::channel::<()>();

        let task = tokio::spawn(async move {
            let server = axum::serve(listener, app).with_graceful_shutdown(async move {
                let _ = shutdown_rx.await;
            });
            if let Err(err) = server.await {
                warn!(error = %err, "overlay server exited with error");
            }
        });

        info!(
            port = bound_port,
            media_root = %media_root.display(),
            "OverlayServer started"
        );

        Ok(OverlayServerHandle {
            inner: Arc::new(OverlayServerInner {
                port: bound_port,
                media_root,
                shared,
                shutdown_tx: Mutex::new(Some(shutdown_tx)),
                task: Mutex::new(Some(task)),
            }),
        })
    }
}

impl OverlayServerHandle {
    pub fn port(&self) -> u16 {
        self.inner.port
    }

    pub fn media_root(&self) -> &PathBuf {
        &self.inner.media_root
    }

    pub fn base_url(&self) -> String {
        format!("http://127.0.0.1:{}", self.inner.port)
    }

    pub fn overlay_url(&self) -> String {
        format!("{}/overlay", self.base_url())
    }

    pub fn media_url_for(&self, rel_path: &str) -> String {
        let normalized = rel_path
            .replace('\\', "/")
            .trim_start_matches("./")
            .trim_start_matches('/')
            .to_string();

        let encoded = normalized
            .split('/')
            .filter(|seg| !seg.is_empty())
            .map(encode_path_segment)
            .collect::<Vec<_>>()
            .join("/");

        format!("{}/media/{}", self.base_url(), encoded)
    }

    pub fn current_state(&self) -> OverlayState {
        self.inner.shared.state.lock().clone()
    }

    pub fn update_state(&self, f: impl FnOnce(&mut OverlayState)) {
        let snapshot = {
            let mut guard = self.inner.shared.state.lock();
            f(&mut guard);
            guard.clone()
        };
        let _ = self.inner.shared.tx.send(snapshot);
        debug!("updated OverlayState");
    }

    pub fn push_alert(&self, alert: OverlayAlert) {
        self.update_state(|state| {
            state.last_alert = Some(alert);
        });
    }

    /// Triggers graceful shutdown of the HTTP/WebSocket server.
    pub fn shutdown(&self) {
        if let Some(tx) = self.inner.shutdown_tx.lock().take() {
            let _ = tx.send(());
        }
    }

    /// Triggers graceful shutdown and awaits server task completion.
    pub async fn shutdown_and_wait(&self) {
        self.shutdown();
        let handle = self.inner.task.lock().take();
        if let Some(task) = handle {
            let _ = task.await;
        }
    }
}

async fn overlay_page_handler() -> Html<&'static str> {
    Html(OVERLAY_HTML)
}

fn png_asset_response(bytes: &'static [u8]) -> impl IntoResponse {
    (
        StatusCode::OK,
        [
            (header::CONTENT_TYPE, HeaderValue::from_static("image/png")),
            (
                header::CACHE_CONTROL,
                HeaderValue::from_static("public, max-age=3600"),
            ),
        ],
        bytes,
    )
}

async fn hud_emblem_handler() -> impl IntoResponse {
    png_asset_response(OVERLAY_HUD_EMBLEM_PNG)
}

async fn alert_crest_handler() -> impl IntoResponse {
    png_asset_response(OVERLAY_ALERT_CREST_PNG)
}

async fn minimap_shield_handler() -> impl IntoResponse {
    png_asset_response(OVERLAY_MINIMAP_SHIELD_PNG)
}

async fn api_state_handler(State(shared): State<Arc<OverlayShared>>) -> Json<OverlayState> {
    let snapshot = shared.state.lock().clone();
    Json(snapshot)
}

async fn ws_handler(
    ws: WebSocketUpgrade,
    State(shared): State<Arc<OverlayShared>>,
) -> impl IntoResponse {
    ws.on_upgrade(move |socket| handle_ws(socket, shared))
}

async fn handle_ws(socket: WebSocket, shared: Arc<OverlayShared>) {
    let (mut sender, mut receiver) = socket.split();
    let mut rx = shared.tx.subscribe();

    let initial = rx.borrow_and_update().clone();
    if let Ok(json) = serde_json::to_string(&initial) {
        if sender.send(Message::Text(json.into())).await.is_err() {
            return;
        }
    }

    loop {
        tokio::select! {
            changed = rx.changed() => {
                if changed.is_err() {
                    break;
                }
                let state = rx.borrow_and_update().clone();
                if let Ok(json) = serde_json::to_string(&state) {
                    if sender.send(Message::Text(json.into())).await.is_err() {
                        break;
                    }
                }
            }
            incoming = receiver.next() => {
                match incoming {
                    Some(Ok(Message::Close(_))) | None => break,
                    Some(Ok(Message::Ping(payload))) => {
                        if sender.send(Message::Pong(payload)).await.is_err() {
                            break;
                        }
                    }
                    Some(Ok(_)) => {}
                    Some(Err(_)) => break,
                }
            }
        }
    }
}

fn encode_path_segment(segment: &str) -> String {
    let mut out = String::with_capacity(segment.len());
    for byte in segment.as_bytes() {
        let is_unreserved =
            byte.is_ascii_alphanumeric() || matches!(byte, b'-' | b'_' | b'.' | b'~');
        if is_unreserved {
            out.push(*byte as char);
        } else {
            out.push_str(&format!("%{:02X}", byte));
        }
    }
    out
}
