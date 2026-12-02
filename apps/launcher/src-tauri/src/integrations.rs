//! External stream integrations: TikTok Live + DonationAlerts.
//!
//! Architecture: a single `mpsc` ingest channel carries [`RawStreamEvent`]s
//! from every source (real integrations AND the built-in simulator) to the
//! trigger-mapper task, which turns them into game-ready [`StreamEvent`]s.
//! Games never touch the network — this module is the only internet-facing
//! edge besides the licensing API.
//!
//! ## TikTok
//! Real TikTok LIVE ingestion through a Node.js sidecar
//! (`tools/tiktok-sidecar`) running `tiktok-live-connector` — the actively
//! maintained unofficial webcast client, signed via EulerStream's free
//! tier. The launcher spawns `node index.js <username>` and reads
//! normalized NDJSON events from its stdout (gifts/likes/comments/
//! joins/follows/shares/subs). `EULERSTREAM_API_KEY` raises signing rate
//! limits; the free tier works without it.
//!
//! ## DonationAlerts
//! Implements the community-documented Centrifugo flow:
//! `GET /api/v1/user/oauth` → `GET /api/v1/centrifuge/token` →
//! `wss://centrifugo.donationalerts.com` → subscribe `$alerts:donation_<uid>`.

use futures_util::{SinkExt, StreamExt};
use serde_json::{json, Value};
use std::sync::Arc;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tokio::io::AsyncBufReadExt;
use tokio::sync::{mpsc, Mutex};
use tokio::task::JoinHandle;

use crate::types::{now_ms, IntegrationStatus, RawStreamEvent};
use std::sync::atomic::{AtomicI64, AtomicU64, Ordering};

/// Tauri event emitted whenever an integration's status changes.
pub const STATUS_EVENT: &str = "integration-status";

/// Aggregates both connectors and their task handles.
pub struct IntegrationManager {
    pub tiktok_status: Arc<Mutex<IntegrationStatus>>,
    pub tiktok_username: Arc<Mutex<Option<String>>>,
    /// Unix seconds of the last sidecar heartbeat (ping) or event — the UI
    /// shows "связь жива N сек назад" and offers a reconnect when stale.
    tiktok_last_activity: Arc<Mutex<Option<i64>>>,
    /// Последнее известное число зрителей комнаты (ROOM_USER сайдкара,
    /// throttle 10 с). 0 = данных нет. Читает статистика эфира.
    pub tiktok_viewers: Arc<AtomicI64>,
    tiktok_task: Mutex<Option<JoinHandle<()>>>,
    pub da_status: Arc<Mutex<IntegrationStatus>>,
    da_task: Mutex<Option<JoinHandle<()>>>,
    /// Ingest channel toward the mapper (shared with the simulator).
    raw_tx: mpsc::Sender<RawStreamEvent>,
    /// Pending TikTok account binding `(username, code)` — while set, a
    /// matching `comment` event proves account ownership (the commenter
    /// is logged in as that account) and auto-verifies via the server.
    pub pending_bind: Arc<Mutex<Option<(String, String)>>>,
    /// Connect/disconnect generation counter — bumps on EVERY
    /// `tiktok_connect`/`tiktok_disconnect`. The startup supervisor
    /// compares its captured epoch before each retry and bails when a
    /// manual action (other room, explicit disconnect, session-capture
    /// reconnect) superseded it — otherwise the re-check loop would fight
    /// the user for up to ~3 minutes after boot.
    tiktok_epoch: Arc<AtomicU64>,
    app: AppHandle,
}

impl IntegrationManager {
    pub fn new(raw_tx: mpsc::Sender<RawStreamEvent>, app: AppHandle) -> Self {
        Self {
            tiktok_status: Arc::new(Mutex::new(IntegrationStatus::Disconnected)),
            tiktok_username: Arc::new(Mutex::new(None)),
            tiktok_last_activity: Arc::new(Mutex::new(None)),
            tiktok_viewers: Arc::new(AtomicI64::new(0)),
            tiktok_task: Mutex::new(None),
            da_status: Arc::new(Mutex::new(IntegrationStatus::Disconnected)),
            da_task: Mutex::new(None),
            raw_tx,
            pending_bind: Arc::new(Mutex::new(None)),
            tiktok_epoch: Arc::new(AtomicU64::new(0)),
            app,
        }
    }

    /// Current connect epoch — the supervisor snapshots this right after
    /// its own `tiktok_connect`; any later bump means a manual action won.
    pub fn tiktok_epoch(&self) -> Arc<AtomicU64> {
        self.tiktok_epoch.clone()
    }

    /// Mirrors the server's pending binding so the sidecar watcher can
    /// spot the proof comment. `None` clears it (verified / unbound).
    pub async fn set_pending_bind(&self, pending: Option<(String, String)>) {
        *self.pending_bind.lock().await = pending;
    }

    /// Sets a status and notifies the frontend.
    async fn set_status(&self, which: &str, st: IntegrationStatus) {
        let (target, is_tiktok) = match which {
            "tiktok" => (&self.tiktok_status, true),
            _ => (&self.da_status, false),
        };
        *target.lock().await = st.clone();
        let username: Option<String> = if is_tiktok {
            self.tiktok_username.lock().await.clone()
        } else {
            None
        };
        let _ = self.app.emit(
            STATUS_EVENT,
            json!({
                "integration": which,
                "status": st,
                "username": username,
            }),
        );
    }

    /// Connects to a public TikTok Live room by username via the
    /// `tiktoklive` webcast client (gifts/likes/chat/joins/follows).
    /// `bootstrap` — optional launcher → sidecar config routed over stdin
    /// (sign-proxy URL+JWT, TikTok session cookie): when our backend runs
    /// the sign proxy, the paid EulerStream key stays server-side; the
    /// session cookie enables an authenticated WebSocket that bypasses
    /// anonymous-device DEVICE_BLOCKED waves.
    pub async fn tiktok_connect(
        &self,
        username: String,
        bootstrap: Option<SidecarBootstrap>,
    ) -> Result<(), String> {
        self.tiktok_disconnect().await;
        let username = username.trim().trim_start_matches('@').to_string();
        if username.is_empty() {
            return Err("пустой username".into());
        }
        *self.tiktok_username.lock().await = Some(username.clone());
        self.tiktok_epoch.fetch_add(1, Ordering::SeqCst);
        self.set_status("tiktok", IntegrationStatus::Connecting)
            .await;

        let status = self.tiktok_status.clone();
        let app = self.app.clone();
        let raw_tx = self.raw_tx.clone();
        let last_activity = self.tiktok_last_activity.clone();
        let pending_bind = self.pending_bind.clone();
        let viewers = self.tiktok_viewers.clone();
        let handle = tokio::spawn(async move {
            run_tiktok(
                username,
                raw_tx,
                status,
                app,
                bootstrap,
                last_activity,
                pending_bind,
                viewers,
            )
            .await;
        });
        *self.tiktok_task.lock().await = Some(handle);
        Ok(())
    }

    /// Disconnects TikTok (kills the sidecar task).
    pub async fn tiktok_disconnect(&self) {
        self.tiktok_epoch.fetch_add(1, Ordering::SeqCst);
        if let Some(h) = self.tiktok_task.lock().await.take() {
            h.abort();
        }
        *self.tiktok_last_activity.lock().await = None;
        self.tiktok_viewers.store(0, Ordering::SeqCst);
        self.set_status("tiktok", IntegrationStatus::Disconnected)
            .await;
    }

    /// Connects DonationAlerts realtime donations via Centrifugo.
    /// `token` is the streamer's OAuth access token; `coins_per_rub`
    /// converts donation value into the coin currency the earn limit
    /// counts (0 = donations are "free" events for the limit).
    pub async fn da_connect(&self, token: String, coins_per_rub: f32) -> Result<(), String> {
        self.da_disconnect().await;
        self.set_status("da", IntegrationStatus::Connecting).await;

        let status = self.da_status.clone();
        let app = self.app.clone();
        let raw_tx = self.raw_tx.clone();
        let handle = tokio::spawn(async move {
            if let Err(e) = run_da(token, raw_tx, status.clone(), app.clone(), coins_per_rub).await
            {
                *status.lock().await = IntegrationStatus::Error(e.clone());
                let _ = app.emit(
                    STATUS_EVENT,
                    json!({"integration":"donationalerts",
                           "status":IntegrationStatus::Error(e)}),
                );
            }
        });
        *self.da_task.lock().await = Some(handle);
        Ok(())
    }

    /// Disconnects DonationAlerts.
    pub async fn da_disconnect(&self) {
        if let Some(h) = self.da_task.lock().await.take() {
            h.abort();
        }
        self.set_status("da", IntegrationStatus::Disconnected).await;
    }

    /// Current status snapshot for the UI bootstrap.
    pub async fn snapshot(&self) -> Value {
        json!({
            "tiktok": *self.tiktok_status.lock().await,
            "tiktok_username": *self.tiktok_username.lock().await,
            "tiktok_last_activity": *self.tiktok_last_activity.lock().await,
            "tiktok_viewers": self.tiktok_viewers.load(Ordering::SeqCst),
            "donationalerts": *self.da_status.lock().await,
        })
    }
}

/// DonationAlerts Centrifugo session — community-documented flow.
async fn run_da(
    token: String,
    raw_tx: mpsc::Sender<RawStreamEvent>,
    status: Arc<Mutex<IntegrationStatus>>,
    app: AppHandle,
    coins_per_rub: f32,
) -> Result<(), String> {
    // Bound the HTTP leg — a hung API otherwise leaves the badge on
    // «Подключение…» until the user gives up.
    let http = reqwest::Client::builder()
        .timeout(Duration::from_secs(20))
        .build()
        .map_err(|e| e.to_string())?;

    // 1) Resolve the user id for the token.
    let user: Value = http
        .get("https://www.donationalerts.com/api/v1/user/oauth")
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("oauth lookup: {e}"))?
        .json()
        .await
        .map_err(|e| format!("oauth parse: {e}"))?;
    let user_id = user["data"]["id"]
        .as_i64()
        .ok_or_else(|| "oauth: no user id".to_string())?;

    // 2) Fetch the Centrifugo socket token.
    let tok: Value = http
        .get("https://www.donationalerts.com/api/v1/centrifuge/token")
        .bearer_auth(&token)
        .send()
        .await
        .map_err(|e| format!("centrifuge token: {e}"))?
        .json()
        .await
        .map_err(|e| format!("centrifuge token parse: {e}"))?;
    let socket_token = tok["data"]["token"]
        .as_str()
        .ok_or_else(|| "centrifuge: no socket token".to_string())?
        .to_string();

    // 3) Open the Centrifugo socket and handshake.
    let (ws, _) = tokio_tungstenite::connect_async(
        "wss://centrifugo.donationalerts.com/connection/websocket",
    )
    .await
    .map_err(|e| format!("ws connect: {e}"))?;
    let (mut tx, mut rx) = ws.split();

    tx.send(
        json!({"params":{"token":socket_token,"name":"js"},"id":1})
            .to_string()
            .into(),
    )
    .await
    .map_err(|e| e.to_string())?;

    // 4) Subscribe to the donation alerts channel.
    let channel = format!("$alerts:donation_{user_id}");
    tx.send(
        json!({"params":{"channel":channel},"id":2})
            .to_string()
            .into(),
    )
    .await
    .map_err(|e| e.to_string())?;

    // 5) Forward alerts into the ingest channel. Watchdog: Centrifugo
    // pings roughly every 25 s — 150 s of silence means a stale socket,
    // so we surface an error instead of a zombie «Подключено» badge.
    let mut handshake_checked = false;
    loop {
        let msg = match tokio::time::timeout(Duration::from_secs(150), rx.next()).await {
            Ok(m) => m,
            Err(_) => return Err("centrifugo: нет сообщений 150с — сокет завис".into()),
        };
        let Some(msg) = msg else { break };
        let Ok(tokio_tungstenite::tungstenite::Message::Text(text)) = msg else {
            continue;
        };
        let Ok(v) = serde_json::from_str::<Value>(&text) else {
            continue;
        };
        // Centrifugo server ping → client must answer `{}` or the socket
        // gets reaped as stale.
        if v.get("ping").is_some() {
            let _ = tx.send("{}".into()).await;
            continue;
        }
        // Command replies: id 1 = connect, id 2 = subscribe — surface
        // errors instead of declaring Live on a dead session.
        if let Some(id) = v["id"].as_i64() {
            if let Some(err) = v.get("error") {
                let code = err["code"].as_i64().unwrap_or(0);
                let msg = err["message"].as_str().unwrap_or("centrifugo error");
                return Err(format!("centrifugo {code}: {msg}"));
            }
            if id == 1 && !handshake_checked {
                handshake_checked = true;
                *status.lock().await = IntegrationStatus::Live;
                // The mutex alone never reached the UI — emit the same
                // event tiktok sends, or the badge stays «Подключение…».
                let _ = app.emit(
                    STATUS_EVENT,
                    json!({"integration":"donationalerts",
                           "status":IntegrationStatus::Live}),
                );
            }
            continue;
        }
        // Centrifugo push → {"result":{"channel":…,"data":{"data":{…}}}}
        let data = &v["result"]["data"]["data"];
        if data.is_null() {
            continue;
        }
        let username = data["username"].as_str().unwrap_or("donor").to_string();
        let amount = data["amount_main"]
            .as_f64()
            .or_else(|| data["amount"].as_f64())
            .unwrap_or(0.0);
        let message = data["message"].as_str().unwrap_or("").to_string();
        let _ = raw_tx
            .send(RawStreamEvent {
                source: "donationalerts".into(),
                event_kind: "donation".into(),
                user: username,
                unique_id: String::new(),
                avatar_url: String::new(),
                raw_name: message,
                amount: (amount * 100.0) as i32, // minor units
                count: 1,
                coins: (amount * coins_per_rub.max(0.0) as f64) as i64,
                gift_id: None,
                vip: false,
                like_total: 0,
                fan_level: 0,
                is_moderator: false,
                is_superfan: false,
                reply_to: String::new(),
                ts_ms: now_ms(),
                // DA alert id is stable across Centrifugo re-deliveries.
                event_id: data["id"]
                    .as_i64()
                    .map(|i| i.to_string())
                    .or_else(|| data["id"].as_str().map(str::to_string))
                    .unwrap_or_default(),
            })
            .await;
    }
    Err("socket closed".into())
}

// ---------------------------------------------------------------------------
// TikTok LIVE — Node sidecar running tiktok-live-connector.
// ---------------------------------------------------------------------------
//
// The unofficial webcast API requires request signing, which EulerStream
// provides (free rate-limited tier; `EULERSTREAM_API_KEY` raises limits).
// Rather than embedding an abandoned Rust port that targets a dead sign
// endpoint, the launcher spawns `node index.js <username>` from the
// sidecar directory and consumes its NDJSON stdout stream.

/// Locates the sidecar directory. Order: env override → alongside the exe
/// (`resources/tiktok-sidecar`, then `tiktok-sidecar`) → the dev path
/// (`<manifest>/../../tools/tiktok-sidecar`).
/// Launcher → sidecar bootstrap written as one JSON line on stdin.
/// `sign_url`+`token` enable the server-side sign proxy; `session`
/// (`sessionid[;tt-target-idc]`) switches to an authenticated WebSocket.
#[derive(Clone)]
pub struct SidecarBootstrap {
    pub sign_url: Option<String>,
    pub token: Option<String>,
    pub session: Option<String>,
}

fn sidecar_dir(app: &AppHandle) -> Option<std::path::PathBuf> {
    let candidates: Vec<std::path::PathBuf> = {
        let mut v = Vec::new();
        if let Ok(p) = std::env::var("CHLAUNCHER_SIDECAR_DIR") {
            v.push(p.into());
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(d) = exe.parent() {
                v.push(d.join("resources").join("tiktok-sidecar"));
                v.push(d.join("tiktok-sidecar"));
            }
        }
        if let Ok(d) = app.path().app_data_dir() {
            v.push(d.join("tiktok-sidecar"));
        }
        // Dev layout: <repo>/apps/launcher/src-tauri → <repo>/tools/tiktok-sidecar
        v.push(
            std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("../../../tools/tiktok-sidecar"),
        );
        v
    };
    candidates.into_iter().find(|p| sidecar_script(p).is_some())
}

/// Resolves the entry script inside a sidecar dir. Prefer the bundled
/// single-file build (`sidecar.js`, produced by `npm run bundle` — no
/// node_modules required) over the dev entry `index.js`. In packaged
/// builds the bundled file sits at the top level; in the repo it lives
/// under `dist/`.
fn sidecar_script(dir: &std::path::Path) -> Option<std::path::PathBuf> {
    ["sidecar.js", "dist/sidecar.js", "index.js"]
        .iter()
        .map(|rel| dir.join(rel))
        .find(|p| p.is_file())
}

/// Locates a Node.js executable: `node` on PATH first, then a bundled
/// `node.exe` inside the sidecar dir (portable distribution).
fn node_bin(sidecar: &std::path::Path) -> Option<String> {
    let bundled = sidecar.join("node.exe");
    if bundled.is_file() {
        return Some(bundled.to_string_lossy().into_owned());
    }
    // `Command::new("node")` resolves PATH at spawn; we just check it works
    // implicitly — if spawn fails the caller surfaces the error.
    Some("node".into())
}

/// Runs one TikTok sidecar session: spawn → read NDJSON lines → push
/// events/status. Returns a human-readable error on setup/connect failure.
#[allow(clippy::too_many_arguments)]
async fn run_tiktok(
    username: String,
    raw_tx: mpsc::Sender<RawStreamEvent>,
    status: Arc<Mutex<IntegrationStatus>>,
    app: AppHandle,
    bootstrap: Option<SidecarBootstrap>,
    last_activity: Arc<Mutex<Option<i64>>>,
    pending_bind: Arc<Mutex<Option<(String, String)>>>,
    viewers: Arc<AtomicI64>,
) {
    let unix_now = || {
        std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_secs() as i64)
            .unwrap_or(0)
    };
    let touch = |last_activity: &Arc<Mutex<Option<i64>>>| {
        let la = last_activity.clone();
        async move {
            *la.lock().await = Some(unix_now());
        }
    };
    let finish = |st: IntegrationStatus| {
        let status = status.clone();
        let app = app.clone();
        let username = username.clone();
        async move {
            *status.lock().await = st.clone();
            let _ = app.emit(
                STATUS_EVENT,
                json!({"integration":"tiktok","status":st,"username":username}),
            );
        }
    };

    let Some(dir) = sidecar_dir(&app) else {
        finish(IntegrationStatus::Error(
            "tiktok-sidecar не найден (ни рядом с exe, ни в tools/)".into(),
        ))
        .await;
        return;
    };
    let Some(node) = node_bin(&dir) else {
        finish(IntegrationStatus::Error("node.exe не найден".into())).await;
        return;
    };
    let Some(script) = sidecar_script(&dir) else {
        finish(IntegrationStatus::Error(
            "tiktok-sidecar: нет entry-скрипта".into(),
        ))
        .await;
        return;
    };

    let mut cmd = tokio::process::Command::new(node);
    cmd.arg(&script)
        .arg(&username)
        .current_dir(&dir)
        .stdout(std::process::Stdio::piped())
        .stderr(std::process::Stdio::null())
        .stdin(if bootstrap.is_some() {
            std::process::Stdio::piped()
        } else {
            std::process::Stdio::null()
        })
        .env("EULERSTREAM_API_KEY", eulerstream_key(&app))
        .kill_on_drop(true);

    #[cfg(windows)]
    cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW — hide console for GUI launches

    let mut child = match cmd.spawn() {
        Ok(c) => c,
        Err(e) => {
            finish(IntegrationStatus::Error(format!(
                "не удалось запустить node: {e} — нужен Node.js в PATH или node.exe рядом с сайдкаром"
            )))
            .await;
            return;
        }
    };

    // Launcher → sidecar bootstrap: one JSON line with the sign-proxy URL
    // and the user's JWT, then close stdin. The JWT travels over a pipe —
    // never in argv, never in env — so it doesn't show up in process
    // listings. Without a line the sidecar hits EOF and goes direct.
    if let (Some(b), Some(mut stdin)) = (bootstrap, child.stdin.take()) {
        use tokio::io::AsyncWriteExt;
        let line = serde_json::json!({
            "sign_url": b.sign_url,
            "token": b.token,
            "session": b.session,
        })
        .to_string()
            + "\n";
        let _ = stdin.write_all(line.as_bytes()).await;
        drop(stdin); // close → sidecar proceeds
    }

    let Some(stdout) = child.stdout.take() else {
        finish(IntegrationStatus::Error("sidecar: нет stdout".into())).await;
        return;
    };

    let mut lines = tokio::io::BufReader::new(stdout).lines();
    let mut last_ping = std::time::Instant::now();

    // Read NDJSON until the sidecar dies or the task is aborted.
    loop {
        let line = match tokio::time::timeout(Duration::from_secs(45), lines.next_line()).await {
            Ok(Ok(Some(l))) => l,
            Ok(Ok(None)) => break, // EOF — process exited
            Ok(Err(e)) => {
                finish(IntegrationStatus::Error(format!("sidecar read: {e}"))).await;
                return;
            }
            Err(_) => {
                // No output for 45s — probe aliveness.
                if last_ping.elapsed() > Duration::from_secs(60) {
                    let _ = child.kill().await;
                    finish(IntegrationStatus::Error("sidecar не отвечает".into())).await;
                    return;
                }
                continue;
            }
        };

        let Ok(v) = serde_json::from_str::<Value>(&line) else {
            continue;
        };
        match v["type"].as_str().unwrap_or("") {
            "ping" => {
                last_ping = std::time::Instant::now();
                touch(&last_activity).await;
                // The heartbeat is process-level — a silently dead socket
                // still pings. `connected:false` is the sidecar's socket
                // truth: downgrade a stale «В эфире» badge until the
                // supervisor re-verifies and pushes a real status.
                if v["connected"] == false {
                    let mut st = status.lock().await;
                    if *st == IntegrationStatus::Live {
                        *st = IntegrationStatus::Connecting;
                        let _ = app.emit(
                            STATUS_EVENT,
                            json!({"integration":"tiktok","status":IntegrationStatus::Connecting,
                                   "username":username,
                                   "message":"Сокет молчит — перепроверка связи…"}),
                        );
                    }
                }
            }
            "viewers" => {
                // ROOM_USER totals — минутная детализация статистике не
                // нужна, сайдкар уже троттлит до раза в 10 с.
                touch(&last_activity).await;
                let n = v["count"].as_i64().unwrap_or(0);
                viewers.store(n.max(0), Ordering::SeqCst);
            }
            "status" => {
                // Unknown status strings (e.g. "sign_proxy") are
                // informational only — never flip the UI state on them.
                let st = match v["status"].as_str() {
                    Some("live") => Some(IntegrationStatus::Live),
                    Some("disconnected") => Some(IntegrationStatus::Disconnected),
                    // Sidecar supervisor waiting on an offline room or
                    // retrying a failed connect — the badge keeps
                    // «Подключение…» until the stream goes live.
                    Some("offline" | "connecting" | "waiting") => {
                        Some(IntegrationStatus::Connecting)
                    }
                    _ => None,
                };
                if let Some(st) = st {
                    *status.lock().await = st.clone();
                    let msg = v["message"].as_str().unwrap_or_default();
                    let _ = app.emit(
                        STATUS_EVENT,
                        json!({"integration":"tiktok","status":st,"username":username,"message":msg}),
                    );
                }
            }
            "warn" => {
                // Informational (retry notices, connector warnings) —
                // counts as a sign of life for the activity watchdog.
                touch(&last_activity).await;
            }
            "event" => {
                touch(&last_activity).await;
                let ev = RawStreamEvent {
                    source: "tiktok".into(),
                    event_kind: v["event_kind"].as_str().unwrap_or("other").into(),
                    user: v["user"].as_str().unwrap_or("viewer").into(),
                    unique_id: v["unique_id"].as_str().unwrap_or_default().into(),
                    avatar_url: v["avatar_url"].as_str().unwrap_or_default().into(),
                    raw_name: v["raw_name"].as_str().unwrap_or_default().into(),
                    amount: v["amount"].as_i64().unwrap_or(0) as i32,
                    count: v["count"].as_i64().unwrap_or(1).max(1) as i32,
                    coins: v["coins"].as_i64().unwrap_or(0),
                    gift_id: v["gift_id"].as_i64(),
                    vip: v["vip"].as_bool().unwrap_or(false),
                    like_total: v["like_total"].as_i64().unwrap_or(0),
                    fan_level: v["fan_level"].as_i64().unwrap_or(0),
                    is_moderator: v["is_moderator"].as_bool().unwrap_or(false),
                    is_superfan: v["is_superfan"].as_bool().unwrap_or(false),
                    reply_to: v["reply_to"].as_str().unwrap_or_default().into(),
                    ts_ms: now_ms(),
                    event_id: v["event_id"].as_str().unwrap_or_default().into(),
                };
                // Account-binding proof: the pending bind's owner posted the
                // code in this chat — only possible from their own account.
                let ev_kind = ev.event_kind.clone();
                if ev_kind == "comment" {
                    let pending = pending_bind.lock().await.clone();
                    if let Some((bind_user, code)) = pending {
                        if (ev.unique_id.eq_ignore_ascii_case(&bind_user)
                            || ev.user.eq_ignore_ascii_case(&bind_user))
                            && ev.raw_name.contains(&code)
                        {
                            let app2 = app.clone();
                            let pending_bind = pending_bind.clone();
                            tokio::spawn(async move {
                                let state = app2.state::<crate::AppState>();
                                let token = state.settings.lock().await.data.auth_token.clone();
                                let Some(token) = token else { return };
                                if state.api.tiktok_verify_comment(&token, &code).await.is_ok() {
                                    *pending_bind.lock().await = None;
                                    let _ = app2.emit(
                                        "tiktok-bind-verified",
                                        json!({"username": bind_user}),
                                    );
                                }
                            });
                        }
                    }
                }
                // Ingest backpressure: `send().await` inside this read
                // loop stalls line parsing, which freezes the ping
                // watchdog and eventually kills a perfectly healthy
                // sidecar. Noisy kinds (like/join floods can top the
                // mapper's drain rate) drop on a full queue; important
                // kinds wait up to 10 s — enough for transient bursts,
                // not enough to starve the watchdog forever.
                let noisy = matches!(
                    ev_kind.as_str(),
                    "like" | "join" | "share" | "follow" | "gift_tick"
                );
                if noisy {
                    // Full queue or closed channel — the mapper owns the
                    // deficit; dropping a like/join loses nothing.
                    let _ = raw_tx.try_send(ev);
                } else {
                    let sent = tokio::time::timeout(Duration::from_secs(10), raw_tx.send(ev)).await;
                    if sent.is_err() || matches!(sent, Ok(Err(_))) {
                        tracing::warn!(kind = %ev_kind, "ingest queue congested — event dropped");
                    }
                }
            }
            "error" => {
                let msg = v["message"].as_str().unwrap_or("sidecar error");
                finish(IntegrationStatus::Error(msg.into())).await;
                let _ = child.kill().await;
                return;
            }
            _ => {}
        }
    }

    // EOF: the sidecar is designed to run forever, so any exit is
    // abnormal — distinguish a crash (non-zero exit) from a clean
    // shutdown instead of always reporting a benign «Disconnected».
    let status_out = match child.try_wait() {
        Ok(Some(s)) if !s.success() => IntegrationStatus::Error(format!(
            "tiktok-sidecar завершился (код {})",
            s.code()
                .map(|c| c.to_string())
                .unwrap_or_else(|| "сигнал".into())
        )),
        _ => IntegrationStatus::Disconnected,
    };
    let _ = child.kill().await;
    finish(status_out).await;
}

/// EulerStream signing key: `EULERSTREAM_API_KEY` env var first, then an
/// `eulerstream.key` file in the app-data dir (GUI apps rarely inherit env).
/// Empty string = anonymous free tier of the public sign endpoint.
fn eulerstream_key(app: &AppHandle) -> String {
    if let Ok(k) = std::env::var("EULERSTREAM_API_KEY") {
        let k = k.trim().to_string();
        if !k.is_empty() {
            return k;
        }
    }
    app.path()
        .app_data_dir()
        .ok()
        .and_then(|d| std::fs::read_to_string(d.join("eulerstream.key")).ok())
        .map(|k| k.trim().to_string())
        .unwrap_or_default()
}
