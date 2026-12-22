//! Tauri command surface — every function callable from the React frontend
//! via `invoke()`.
//!
//! Conventions: commands return `Result<T, String>` where the error string
//! is already user-presentable (server codes like `SUBSCRIPTION_REQUIRED`
//! pass through verbatim so the UI can localize them).

use serde::Serialize;
use serde_json::{json, Value};
use std::sync::Arc;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::sync::Mutex;

use crate::api::ApiClient;
use crate::downloads;
use crate::events::{EventHub, TriggerMapper};
use crate::forwarder::Forwarder;
use crate::game_ws::GameServer;
use crate::integrations::IntegrationManager;
use crate::overlay::{overlay_page, overlay_url};
use crate::process::ProcessManager;
use crate::settings::SettingsStore;
use crate::types::*;

/// How long `play_game` waits for the game to complete the WS handshake
/// before declaring the launch failed.
const HANDSHAKE_TIMEOUT: std::time::Duration = std::time::Duration::from_secs(15);
/// Grace period for a graceful shutdown (WS `shutdown` frame) before the
/// process is force-killed.
const SHUTDOWN_GRACE: std::time::Duration = std::time::Duration::from_secs(5);

/// Shared application state managed by Tauri.
pub struct AppState {
    pub data_dir: std::path::PathBuf,
    pub settings: Arc<Mutex<SettingsStore>>,
    pub api: ApiClient,
    /// `None` when the OS refuses a machine id — register/login then fail
    /// with `HWID_UNAVAILABLE` instead of sending a fake sentinel.
    pub hwid: Option<String>,
    pub hub: Arc<EventHub>,
    pub game_server: Arc<GameServer>,
    pub processes: ProcessManager,
    pub integrations: Arc<IntegrationManager>,
    /// HTTP-forward to the cloud relay (Roblox games).
    pub forwarder: Arc<Forwarder>,
    /// Embedded relay for Roblox Studio (developer mode).
    pub roblox: Arc<crate::roblox_bridge::RobloxBridge>,
    /// Ingest channel for raw events (integrations + simulator).
    pub raw_tx: tokio::sync::mpsc::Sender<RawStreamEvent>,
    /// Slug whose trigger profile currently maps events (last played/selected).
    /// Shared with the mapper forwarder task.
    pub active_game_slug: Arc<Mutex<Option<String>>>,
    /// Action scheduler — cooldowns/queue/alerts engine (parity spec §2).
    pub scheduler: Arc<crate::scheduler::ActionScheduler>,
    /// Broadcast of overlay frames (alerts/spinner/progress/takeover).
    pub overlay_tx: tokio::sync::broadcast::Sender<OverlayFrame>,
    /// Chat-to-speech service (§6) — queue, filters, SAPI engine, mute.
    pub tts: Arc<crate::tts::Tts>,
    /// Earn-limit meter + entitlements cache (§8).
    pub usage: Arc<crate::usage::UsageMeter>,
    /// Stream-goal counters («Цели стрима») — raw events accrue here,
    /// `/goals.json` + `/overlay/goals` render progress.
    pub goals: Arc<crate::goals::GoalTracker>,
    /// Chat polls («Голосования») — votes counted on raw comments, the
    /// winner re-entering the pipeline as a `poll` event.
    pub polls: Arc<crate::polls::PollTracker>,
    /// Subathon countdown — paid events extend the clock (§S2E parity).
    pub subathon: Arc<crate::subathon::Subathon>,
    /// EFIR-style timer engine — see efirtimer.rs (`timer` WS channel).
    pub efirtimer: Arc<crate::efirtimer::EfirTimer>,
    /// EFIR node-движок (архивная реализация) — виджеты/пульт на 127.0.0.1.
    pub efir_node: Arc<crate::efir_node::EfirNode>,
    /// «Лавка слов» — node-игра угадывания слов (word_game.rs).
    pub word_game: Arc<crate::word_game::WordGame>,
    /// Viewer queue (!join) — `queue_next` injects a `queue` event.
    pub queue: Arc<crate::queue::ViewerQueue>,
    /// Hype meter - sliding-window coins for /overlay/hype.
    pub hype: Arc<crate::hype::HypeTracker>,
    /// Viewer points + !buy shop - see `points.rs`.
    pub points: Arc<crate::points::ViewerPoints>,
    /// Built-in interactive games — session registry + results ledger.
    pub games: Arc<crate::builtin_games::BuiltinGames>,
    /// Per-minute stream statistics («Статистика» page).
    pub stats: Arc<crate::stream_stats::StreamStats>,
    /// Long-term viewer profiles («Зрители» tab).
    pub viewer_book: Arc<crate::viewers::ViewerBook>,
    /// Managed Paper server lifecycle (§9).
    pub mc: Arc<crate::minecraft::MinecraftManager>,
    /// Shared adapter key for `hello_adapter` validation (§10.1).
    pub adapter_key: Arc<std::sync::RwLock<String>>,
    /// Live overlay access token — the overlay server reads this cell
    /// per request, so `rotate_overlay_token` must update it.
    pub overlay_token: Arc<std::sync::RwLock<String>>,
    /// Write-scope overlay token (`?w=` / `X-Overlay-Token`) — rotated
    /// together with `overlay_token`.
    pub overlay_write_token: Arc<std::sync::RwLock<String>>,
    /// Last seen slug→version snapshot for catalog-change detection (§6.3).
    pub catalog_seen: Arc<Mutex<Option<std::collections::BTreeMap<String, String>>>>,
    /// Actual OS-assigned overlay port (None until bound / on bind failure).
    pub overlay_port: Mutex<Option<u16>>,
    /// Startup error for a local service that failed to bind — surfaced in
    /// bootstrap so the UI can warn instead of silently degrading.
    pub service_error: Mutex<Option<String>>,
}

/// One row of the library view: catalog + local + runtime merged.
#[derive(Serialize)]
struct LibraryEntry {
    slug: String,
    title: String,
    description: String,
    version: String,
    executable_name: String,
    installed: Option<InstalledGame>,
    update_available: bool,
    running: bool,
    connected_clients: usize,
    /// Free-tier launchable without a subscription (§8.3).
    is_free: bool,
    /// `paid_games` entitlement — UI shows a lock badge on paid titles
    /// for Free accounts (server still enforces on download/launch).
    paid_games_allowed: bool,
    /// `"game"` or `"adapter"` (external mod, §10.3).
    kind: String,
    /// Adapter action manifest JSON blob — parsed client-side.
    adapter_manifest: String,
}

/// Slug boundary check: `^[a-z0-9][a-z0-9_-]{0,63}$`. Rejects `..`,
/// separators, absolute paths and encoded traversal before anything
/// touches the filesystem or a URL path segment.
fn valid_slug(slug: &str) -> bool {
    let b = slug.as_bytes();
    if b.is_empty() || b.len() > 64 || !(b[0].is_ascii_lowercase() || b[0].is_ascii_digit()) {
        return false;
    }
    b.iter()
        .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || *c == b'_' || *c == b'-')
}

/// Helper: usable hardware id or `HWID_UNAVAILABLE` — never a sentinel.
fn require_hwid(state: &AppState) -> Result<&str, String> {
    state
        .hwid
        .as_deref()
        .ok_or_else(|| "HWID_UNAVAILABLE".to_string())
}

/// Helper: current auth token or an error the UI sends back to login.
async fn token(state: &AppState) -> Result<String, String> {
    state
        .settings
        .lock()
        .await
        .data
        .auth_token
        .clone()
        .ok_or_else(|| "NOT_AUTHENTICATED".to_string())
}

// ---------------------------------------------------------------------------
// Bootstrap & session
// ---------------------------------------------------------------------------

/// Aggregated snapshot consumed by the frontend once at startup.
#[tauri::command]
pub async fn get_bootstrap(state: State<'_, AppState>) -> Result<Value, String> {
    let settings = state.settings.lock().await.data.clone();
    let authed = settings.auth_token.is_some();
    let subscription = if let Some(t) = settings.auth_token.as_deref() {
        state.api.subscription(t).await.ok()
    } else {
        None
    };
    Ok(json!({
        "authed": authed,
        "email": settings.email,
        "role": settings.role,
        "dev_mode": crate::roblox_bridge::dev_mode(settings.role.as_deref()),
        "hwid": state.hwid,
        "subscription": subscription,
        "streamer_mode": settings.streamer_mode,
        "window_options": settings.window_options,
        "tiktok_username": settings.tiktok_username,
        "has_tiktok_session": settings.tiktok_session.is_some(),
        "tiktok_autoconnect": settings.tiktok_autoconnect.unwrap_or(true),
        "integrations": state.integrations.snapshot().await,
        "running": state.processes.running_slugs(),
        "overlay_url": state.overlay_port.lock().await.map(|p| {
            overlay_url(p, &settings.overlay_token)
        }),
        "overlay_pages": state.overlay_port.lock().await.map(|p| {
            let t = &settings.overlay_token;
            json!({
                "main": overlay_page(p, t, "/overlay"),
                "alerts": overlay_page(p, t, "/overlay/alerts"),
                "preset": overlay_page(p, t, "/overlay/preset"),
                "spinner": overlay_page(p, t, "/overlay/spinner"),
                "tts": overlay_page(p, t, "/overlay/tts"),
                "progress": overlay_page(p, t, "/overlay/progress"),
                "leaderboard": overlay_page(p, t, "/overlay/leaderboard"),
                "goals": overlay_page(p, t, "/overlay/goals"),
                "poll": overlay_page(p, t, "/overlay/poll"),
                "subathon": overlay_page(p, t, "/overlay/subathon"),
                "queue": overlay_page(p, t, "/overlay/queue"),
                "hype": overlay_page(p, t, "/overlay/hype"),
                // Editable widget library (public/widgets served at /widgets).
                "widgets": overlay_page(p, t, "/widgets/gallery.html"),
            })
        }),
        "game_ws_port": state.game_server.port(),
        "service_error": state.service_error.lock().await.clone(),
        "server_url": state.api.base(),
        "forward": {
            "enabled": settings.forward.enabled,
            "forward_url": settings.forward.forward_url,
            "stream_key": settings.forward.stream_key,
            "has_admin_secret": settings.forward.relay_admin_secret.is_some(),
            "roblox_place_id": settings.forward.roblox_place_id,
            "official_place_id": official_place_id(),
            "status": state.forwarder.snapshot().await,
        },
    }))
}

/// `POST /api/auth/register` → stores JWT.
#[tauri::command]
pub async fn register_account(
    email: String,
    password: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let res = state
        .api
        .register(&email, &password, require_hwid(&state)?)
        .await
        .map_err(|e| e.to_string())?;
    {
        let mut s = state.settings.lock().await;
        s.data.auth_token = Some(res.token.clone());
        s.data.email = Some(res.user.email.clone());
        s.data.role = res.user.role.clone();
        let _ = s.save();
    }
    Ok(json!({"user": res.user, "subscription": res.subscription}))
}

/// `POST /api/account/change-password` → replaces the stored session
/// token (server bumps token_version — every other session dies).
#[tauri::command]
pub async fn change_password(
    current: String,
    new_password: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let res = state
        .api
        .change_password(&token(&state).await?, &current, &new_password)
        .await
        .map_err(|e| e.to_string())?;
    if let Some(t) = res.get("token").and_then(|t| t.as_str()) {
        let mut s = state.settings.lock().await;
        s.data.auth_token = Some(t.to_string());
        let _ = s.save();
    }
    Ok(res)
}

/// `POST /api/auth/login` → stores JWT.
#[tauri::command]
pub async fn login(
    email: String,
    password: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let res = state
        .api
        .login(&email, &password, require_hwid(&state)?)
        .await
        .map_err(|e| e.to_string())?;
    {
        let mut s = state.settings.lock().await;
        s.data.auth_token = Some(res.token.clone());
        s.data.email = Some(res.user.email.clone());
        s.data.role = res.user.role.clone();
        let _ = s.save();
    }
    Ok(json!({"user": res.user, "subscription": res.subscription}))
}

/// Clears the stored session. Best-effort server-side invalidation first —
/// a JWT issued before this call stops authorizing on the server (Task 5).
/// Local logout always succeeds even when the server is unreachable.
#[tauri::command]
pub async fn logout(state: State<'_, AppState>) -> Result<(), String> {
    if let Some(t) = state.settings.lock().await.data.auth_token.clone() {
        let _ = state.api.logout(&t).await; // best-effort; never blocks logout
    }
    let mut s = state.settings.lock().await;
    s.data.auth_token = None;
    s.data.email = None;
    s.data.role = None;
    // §P0.5/P1: logout clears the OS-stored credential too — the marker
    // in settings.json must not resolve back to a live token.
    crate::secrets::delete("auth_token");
    crate::secrets::delete("tiktok_session");
    s.data.tiktok_session = None;
    let _ = s.save();
    Ok(())
}

// ---------------------------------------------------------------------------
// Subscription / billing
// ---------------------------------------------------------------------------

/// Fresh subscription status (lazy-expired server-side).
#[tauri::command]
pub async fn get_subscription(state: State<'_, AppState>) -> Result<Subscription, String> {
    state
        .api
        .subscription(&token(&state).await?)
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/billing/checkout` → `{payment_id, checkout_url}` for the UI
/// to open in the system browser. The YooKassa webhook extends the
/// subscription; the UI refreshes on the `chlauncher://` deep-link return.
#[tauri::command]
pub async fn billing_checkout(
    plan_code: Option<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .checkout(&token(&state).await?, plan_code.as_deref().unwrap_or("pro"))
        .await
        .map_err(|e| e.to_string())
}

/// `GET /api/billing/providers` — configured payment rails + Tribute
/// product links per plan.
#[tauri::command]
pub async fn billing_providers(state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .billing_providers(&token(&state).await?)
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/tg/link-code` → `{code, bot_url}` — the UI opens the
/// deep link so the bind-bot can attach this account to a Telegram id.
#[tauri::command]
pub async fn tg_link_code(
    plan_code: Option<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .tg_link_code(&token(&state).await?, plan_code.as_deref())
        .await
        .map_err(|e| e.to_string())
}

/// `GET /api/tg/status` → `{bound, telegram_username?}` for the UI.
#[tauri::command]
pub async fn tg_status(state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .tg_status(&token(&state).await?)
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/tg/unbind` — detaches Telegram from this account.
#[tauri::command]
pub async fn tg_unbind(state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .tg_unbind(&token(&state).await?)
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/promo/redeem` — promo code → subscription days.
#[tauri::command]
pub async fn promo_redeem(code: String, state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .promo_redeem(&token(&state).await?, &code)
        .await
        .map_err(|e| e.to_string())
}

/// `GET /api/referrals` — my referral code + stats.
#[tauri::command]
pub async fn get_referrals(state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .referrals(&token(&state).await?)
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/referrals/apply` — apply someone's referral code once.
#[tauri::command]
pub async fn referral_apply(code: String, state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .referral_apply(&token(&state).await?, &code)
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/auth/telegram-start` — begins a Telegram login flow.
/// Returns {code, url} — the UI opens `url` and polls tg_login_status.
#[tauri::command]
pub async fn tg_login_start(state: State<'_, AppState>) -> Result<Value, String> {
    state.api.tg_login_start().await.map_err(|e| e.to_string())
}

/// `POST /api/auth/telegram-status` — polls the code; on claim installs
/// the returned session like a normal login (same HWID rules).
#[tauri::command]
pub async fn tg_login_status(code: String, state: State<'_, AppState>) -> Result<Value, String> {
    let res = state
        .api
        .tg_login_status(&code, require_hwid(&state)?)
        .await
        .map_err(|e| e.to_string())?;
    if res.get("status").and_then(|s| s.as_str()) == Some("ready") {
        // Install the issued session exactly like /login does.
        let token = res
            .get("token")
            .and_then(|t| t.as_str())
            .ok_or("telegram login: server returned no token")?;
        let email = res
            .pointer("/user/email")
            .and_then(|e| e.as_str())
            .unwrap_or_default()
            .to_string();
        let role = res
            .pointer("/user/role")
            .and_then(|r| r.as_str())
            .unwrap_or("user")
            .to_string();
        {
            let mut s = state.settings.lock().await;
            s.data.auth_token = Some(token.to_string());
            s.data.email = Some(email);
            s.data.role = Some(role);
            let _ = s.save();
        }
    }
    Ok(res)
}

/// Renders `text` as a QR in SVG — a single dark-module path over a
/// light background, viewBox-scaled so any CSS size works.
fn qr_svg(text: &str) -> Result<String, String> {
    let code = qrcode::QrCode::new(text.as_bytes()).map_err(|e| e.to_string())?;
    let w = code.width();
    let mut path = String::with_capacity(w * w * 4);
    for (i, c) in code.to_colors().iter().enumerate() {
        if *c == qrcode::Color::Dark {
            path.push_str(&format!("M{} {}h1v1h-1z", i % w, i / w));
        }
    }
    Ok(format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"-1 -1 {v} {v}\">\
         <rect x=\"-1\" y=\"-1\" width=\"{v}\" height=\"{v}\" fill=\"#fff\"/>\
         <path d=\"{path}\" fill=\"#000\"/></svg>",
        v = w + 2,
        path = path
    ))
}

/// `POST /api/auth/pair-start` → `{code, url}` plus the rendered QR
/// (SVG string the UI drops into an <img>/div). The phone page offers
/// Telegram login (same bot) and a sessionid handoff.
#[tauri::command]
pub async fn pair_login_start(state: State<'_, AppState>) -> Result<Value, String> {
    let res = state.api.pair_start().await.map_err(|e| e.to_string())?;
    let url = res
        .get("url")
        .and_then(|u| u.as_str())
        .ok_or("pair: server returned no url")?;
    Ok(json!({
        "code": res.get("code"),
        "url": url,
        "qr_svg": qr_svg(url)?,
    }))
}

/// `POST /api/auth/pair-status` — polls a pairing code. On
/// `{status:'ready'}` installs the issued JWT (never clobbering an
/// existing session — a paired TikTok session still applies), on
/// `{status:'session'}` (or a ready response carrying one) stores the
/// verified cookie pair for the next LIVE connect.
#[tauri::command]
pub async fn pair_login_status(
    code: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let res = state
        .api
        .pair_status(&code, state.hwid.as_deref().unwrap_or(""))
        .await
        .map_err(|e| e.to_string())?;
    let status = res.get("status").and_then(|s| s.as_str());
    if status == Some("ready") || status == Some("session") {
        let mut s = state.settings.lock().await;
        if status == Some("ready") && s.data.auth_token.is_none() {
            if let Some(t) = res.get("token").and_then(|t| t.as_str()) {
                s.data.auth_token = Some(t.to_string());
                s.data.email = res
                    .pointer("/user/email")
                    .and_then(|e| e.as_str())
                    .map(String::from);
                s.data.role = res
                    .pointer("/user/role")
                    .and_then(|r| r.as_str())
                    .map(String::from);
            }
        }
        let sess = res
            .pointer("/tiktok_session/sessionid")
            .and_then(|v| v.as_str());
        if let Some(sid) = sess {
            let idc = res
                .pointer("/tiktok_session/idc")
                .and_then(|v| v.as_str())
                .unwrap_or("");
            s.data.tiktok_session = Some(if idc.is_empty() {
                sid.to_string()
            } else {
                format!("{};{}", sid, idc)
            });
            let _ = s.save();
            drop(s);
            let _ = app.emit("tiktok-session-captured", true);
            // Same automation as the embedded login window: a fresh session
            // retries an in-flight or WAF-blocked connect by itself.
            let st = state.integrations.tiktok_status.lock().await.clone();
            if matches!(
                st,
                IntegrationStatus::Connecting | IntegrationStatus::Error(_)
            ) {
                if let Some(u) = state.integrations.tiktok_username.lock().await.clone() {
                    let bs = sidecar_bootstrap(&state.settings, &state.api.base()).await;
                    let _ = state.integrations.tiktok_connect(u, bs).await;
                }
            }
            return Ok(res);
        }
        let _ = s.save();
    }
    Ok(res)
}

/// `GET /api/support/tickets` — my tickets.
#[tauri::command]
pub async fn support_tickets(state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .support_tickets(&token(&state).await?)
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/support/tickets` — {subject, body} → new ticket id.
#[tauri::command]
pub async fn support_ticket_create(
    subject: String,
    body: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .support_ticket_create(&token(&state).await?, &subject, &body)
        .await
        .map_err(|e| e.to_string())
}

/// `GET /api/support/tickets/:id` — the full thread.
#[tauri::command]
pub async fn support_ticket(id: i64, state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .support_ticket(&token(&state).await?, id)
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/support/tickets/:id/messages` — user reply.
#[tauri::command]
pub async fn support_reply(
    id: i64,
    body: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .support_reply(&token(&state).await?, id, &body)
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/support/tickets/:id/close` — closes my ticket.
#[tauri::command]
pub async fn support_close(id: i64, state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .support_close(&token(&state).await?, id)
        .await
        .map_err(|e| e.to_string())
}

/// Syncs the sidecar's pending-bind watcher with a bind-status payload:
/// set while `{bound, !verified, code}` — cleared otherwise (verified or
/// unbound). Lets the watcher spot the proof comment in LIVE chat.
async fn sync_pending_bind(state: &AppState, v: &Value) {
    let pending = if v["bound"].as_bool() == Some(true) && v["verified"].as_bool() != Some(true) {
        match (v["username"].as_str(), v["code"].as_str()) {
            (Some(u), Some(c)) => Some((u.to_string(), c.to_string())),
            _ => None,
        }
    } else {
        None
    };
    state.integrations.set_pending_bind(pending).await;
}

/// `POST /api/tiktok/bind` — starts binding, returns the bio code.
#[tauri::command]
pub async fn tiktok_bind(username: String, state: State<'_, AppState>) -> Result<Value, String> {
    let v = state
        .api
        .tiktok_bind(&token(&state).await?, &username)
        .await
        .map_err(|e| e.to_string())?;
    sync_pending_bind(&state, &v).await;
    Ok(v)
}

/// `POST /api/tiktok/verify` — server fetches the profile bio.
#[tauri::command]
pub async fn tiktok_verify(state: State<'_, AppState>) -> Result<Value, String> {
    let v = state
        .api
        .tiktok_verify(&token(&state).await?)
        .await
        .map_err(|e| e.to_string())?;
    sync_pending_bind(&state, &v).await;
    Ok(v)
}

/// `GET /api/tiktok/bind` — binding status for the UI.
#[tauri::command]
pub async fn tiktok_bind_status(state: State<'_, AppState>) -> Result<Value, String> {
    let v = state
        .api
        .tiktok_bind_status(&token(&state).await?)
        .await
        .map_err(|e| e.to_string())?;
    sync_pending_bind(&state, &v).await;
    Ok(v)
}

/// `GET /api/tiktok/oauth/url` — Login Kit authorize URL for the browser.
#[tauri::command]
pub async fn tiktok_oauth_url(state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .tiktok_oauth_url(&token(&state).await?)
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/tiktok/unbind` — detaches TikTok from this account.
#[tauri::command]
pub async fn tiktok_unbind(state: State<'_, AppState>) -> Result<Value, String> {
    let v = state
        .api
        .tiktok_unbind(&token(&state).await?)
        .await
        .map_err(|e| e.to_string())?;
    sync_pending_bind(&state, &v).await;
    Ok(v)
}

/// Built-in game catalogue + live session + per-game cfg + plan
/// allow-list — the Games page renders straight from this.
#[tauri::command]
pub async fn builtin_games(state: State<'_, AppState>) -> Result<Value, String> {
    let ent = state.usage.entitlements().await;
    let mut s = state.settings.lock().await;
    Ok(crate::builtin_games::catalog_view(
        &mut s,
        &ent,
        &state.games,
        &state.data_dir,
    ))
}

/// Starts a built-in game session. The plan's `interactive_games`
/// allow-list is enforced here (client-side commands can't be trusted —
/// see spec §12.2).
#[tauri::command]
pub async fn game_start(game_id: String, state: State<'_, AppState>) -> Result<Value, String> {
    if !crate::builtin_games::exists(&game_id, &state.data_dir) {
        return Err("UNKNOWN_GAME".into());
    }
    // Remote link-packs (e.g. the published Roblox place) have no overlay
    // page — they launch through their own command path (ticket/deep-link).
    if crate::game_packs::find(&game_id, &state.data_dir)
        .map(|p| p.is_remote())
        .unwrap_or(false)
    {
        return Err("REMOTE_GAME".into());
    }
    let ent = state.usage.entitlements().await;
    let allowed = crate::builtin_games::allowed_games(&ent, &state.data_dir);
    if !allowed.contains(&game_id) {
        return Err("SUBSCRIPTION_REQUIRED".into());
    }
    // Only one capture window per stream — starting a second game
    // replaces the first session.
    let session = state.games.start(&game_id);
    Ok(json!({ "session": session }))
}

#[tauri::command]
pub async fn game_pause(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!({ "session": state.games.pause() }))
}

#[tauri::command]
pub async fn game_resume(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!({ "session": state.games.resume() }))
}

#[tauri::command]
pub async fn game_stop(state: State<'_, AppState>, app: AppHandle) -> Result<Value, String> {
    let session = state.games.stop();
    // Stopping a session must also drop its capture window — frameless
    // always-on-top windows have no chrome, and "stop that leaves the
    // window" reads as "can't close it" to the streamer.
    if let Some(info) = &session {
        let label = format!("overlay-overlay-game-{}", info.game_id);
        if let Some(w) = app.get_webview_window(&label) {
            let _ = w.close();
        }
    }
    Ok(json!({ "session": session }))
}

/// Reads the per-game cfg blob (seeded with defaults on first call).
#[tauri::command]
pub async fn game_cfg(game_id: String, state: State<'_, AppState>) -> Result<Value, String> {
    if !crate::builtin_games::exists(&game_id, &state.data_dir) {
        return Err("UNKNOWN_GAME".into());
    }
    let mut s = state.settings.lock().await;
    Ok(json!({ "cfg": crate::builtin_games::cfg_for(&mut s, &game_id, &state.data_dir) }))
}

/// Saves a streamer-edited cfg (rules table, round length, antiflood).
#[tauri::command]
pub async fn game_set_cfg(
    game_id: String,
    cfg: Value,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    if !crate::builtin_games::exists(&game_id, &state.data_dir) {
        return Err("UNKNOWN_GAME".into());
    }
    crate::builtin_games::validate_cfg(&cfg)?;
    let parsed: crate::types::BuiltinGameCfg =
        serde_json::from_value(cfg).map_err(|e| e.to_string())?;
    let mut s = state.settings.lock().await;
    s.data.builtin_games.insert(game_id.clone(), parsed.clone());
    let _ = s.save();
    Ok(json!({ "cfg": parsed }))
}

/// Result history for the Games page (newest first).
#[tauri::command]
pub async fn game_results(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(crate::builtin_games::results_view(&state.games))
}

/// List of stream sessions for the «Статистика» page — newest first,
/// including the still-open one (marked live).
#[tauri::command]
pub async fn stream_stats_list(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!(state.stats.list().await))
}

/// One session in full + per-game summary. The id is validated strictly —
/// it becomes a file path inside stream_stats/.
#[tauri::command]
pub async fn stream_stats_get(id: String, state: State<'_, AppState>) -> Result<Value, String> {
    if !crate::stream_stats::valid_session_id(&id) {
        return Err("INVALID_ID".into());
    }
    let (session, games) = state.stats.get(&id).await.ok_or("NOT_FOUND")?;
    Ok(json!({ "session": session, "games": games }))
}

/// Top viewer profiles for the «Зрители» tab. `by` is one of
/// coins/streams/streak/recent; limit is capped at 200.
#[tauri::command]
pub async fn viewers_top(by: String, limit: u32, state: State<'_, AppState>) -> Result<Value, String> {
    if !matches!(by.as_str(), "coins" | "streams" | "streak" | "recent") || limit == 0 || limit > 200 {
        return Err("INVALID_ARG".into());
    }
    Ok(json!(state.viewer_book.top(&by, limit as usize).await))
}

/// Total number of viewer profiles.
#[tauri::command]
pub async fn viewers_count(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!(state.viewer_book.count().await))
}

/// Stream health report for the header dot — pure evaluation over
/// already-known state, deliberately no HTTP/TCP probes (the dot polls
/// every 5 s; probing on that cadence would be self-inflicted load).
#[tauri::command]
pub async fn stream_health(state: State<'_, AppState>, app: tauri::AppHandle) -> Result<Value, String> {
    let snap = state.integrations.snapshot().await;
    let tiktok: crate::types::IntegrationStatus =
        serde_json::from_value(snap["tiktok"].clone()).unwrap_or_default();
    let last_activity = snap["tiktok_last_activity"].as_i64();
    let active = state.games.status().active;
    let window_present = match &active {
        Some(info) => {
            let label = format!("overlay-overlay-game-{}", info.game_id);
            app.get_webview_window(&label).is_some()
        }
        None => false,
    };
    let inputs = crate::health::HealthInputs {
        tiktok,
        tiktok_last_activity_s: last_activity,
        last_event_ms: state.stats.last_event_ms().await,
        overlay_port_up: state.overlay_port.lock().await.is_some(),
        service_error: state.service_error.lock().await.clone(),
        tts_muted: state.tts.is_muted(),
        tts_error: state.tts.last_error(),
        game_session_active: active.is_some(),
        game_window_present: window_present,
    };
    let now_s = crate::types::now_ms() as i64 / 1000;
    Ok(json!(crate::health::evaluate(&inputs, now_s)))
}

/// Effective manifest of a pack for the library's manifest editor —
/// `{id, dir_name, user_pack, overridden, manifest}` where `manifest` is
/// the merged view (user patch over bundled defaults).
#[tauri::command]
pub async fn pack_manifest(game_id: String, state: State<'_, AppState>) -> Result<Value, String> {
    require_admin(state.inner()).await?;
    // find_any: hidden packs are editable too (the panel un-hides them).
    let pack = crate::game_packs::find_any(&game_id, &state.data_dir).ok_or("UNKNOWN_GAME")?;
    Ok(json!({
        "id": pack.id,
        "dir_name": pack.dir_name,
        "user_pack": pack.user,
        "overridden": pack.overridden,
        "manifest": crate::game_packs::manifest_json(&pack),
    }))
}

/// Admin gate for the manifest-editor family: the role must come from
/// the CACHED server entitlements response — never from `settings.role`,
/// which a local edit could forge. Fail-closed when the server has never
/// answered (fresh install, always offline).
async fn require_admin(state: &AppState) -> Result<(), String> {
    let is_admin = state
        .usage
        .cached_response()
        .await
        .and_then(|r| r.role)
        .is_some_and(|r| r == "admin");
    if is_admin {
        Ok(())
    } else {
        Err("FORBIDDEN".into())
    }
}

/// Admin catalogue — every pack on disk INCLUDING hidden ones, for the
/// section-distribution panel (AdminPage «Каталог»). Gated server-side:
/// `require_admin` reads the role from the cached entitlements response.
#[tauri::command]
pub async fn pack_admin_list(state: State<'_, AppState>) -> Result<Value, String> {
    require_admin(state.inner()).await?;
    Ok(crate::builtin_games::admin_catalog(&state.data_dir))
}

/// Type/shape checks for an editor-supplied manifest before it is
/// persisted. `id` is excluded — it is force-bound to the pack on save.
fn validate_pack_manifest(v: &Value) -> Result<(), String> {
    let o = v.as_object().ok_or("manifest must be a JSON object")?;
    let str_cap = |k: &str, max: usize| -> Result<(), String> {
        match o.get(k) {
            None | Some(Value::Null) => Ok(()),
            Some(s) if s.is_string() && s.as_str().unwrap().chars().count() <= max => Ok(()),
            _ => Err(format!("{k}: string ≤ {max} chars")),
        }
    };
    str_cap("title", 120)?;
    str_cap("desc", 500)?;
    str_cap("page", 128)?;
    str_cap("icon", 128)?;
    str_cap("tts", 64)?;
    str_cap("section", 64)?;
    match o.get("type") {
        None | Some(Value::Null) => {}
        Some(s) if s.as_str() == Some("pack") || s.as_str() == Some("remote") => {}
        _ => return Err("type: \"pack\" | \"remote\"".into()),
    }
    for k in ["hidden", "afk", "free"] {
        if let Some(b) = o.get(k) {
            if !b.is_boolean() && !b.is_null() {
                return Err(format!("{k}: boolean"));
            }
        }
    }
    if let Some(w) = o.get("window") {
        let w = w.as_object().ok_or("window: object {w,h}")?;
        for k in ["w", "h"] {
            if let Some(n) = w.get(k) {
                if !n.is_number() {
                    return Err(format!("window.{k}: number"));
                }
            }
        }
    }
    if let Some(n) = o.get("round_sec") {
        if !n.is_u64() {
            return Err("round_sec: non-negative integer".into());
        }
    }
    if let Some(n) = o.get("volume") {
        if !n.is_number() {
            return Err("volume: number".into());
        }
    }
    if let Some(l) = o.get("launch") {
        if !l.is_object() {
            return Err("launch: object".into());
        }
    }
    if let Some(r) = o.get("rules") {
        crate::builtin_games::validate_cfg(&json!({ "rules": r }))?;
    }
    Ok(())
}

/// Saves an edited manifest. For shipped packs (`!pack.user`), catalog
/// section fields (`title`, `desc`, `section`, `afk`, `free`, `hidden`,
/// `icon`) are pushed to `/api/admin/packs/:id` on the host (owner-gated
/// by TG id) so every launcher user receives the updated section layout;
/// local dev-only fields (`rules`, `window`, `page`, …) or user drop-in
/// folders fall back to `<data>/games/<dir_name>/game.json`.
#[tauri::command]
pub async fn save_pack_manifest(
    game_id: String,
    manifest: Value,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    require_admin(state.inner()).await?;
    // find_any: saving `hidden:false` must work on a hidden pack.
    let pack = crate::game_packs::find_any(&game_id, &state.data_dir).ok_or("UNKNOWN_GAME")?;
    validate_pack_manifest(&manifest)?;

    let auth_tok = {
        let s = state.settings.lock().await;
        s.data.auth_token.clone().filter(|t| !t.is_empty())
    };

    const HOST_KEYS: &[&str] = &["title", "desc", "section", "afk", "free", "hidden", "icon"];
    const LOCAL_KEYS: &[&str] = &["type", "page", "window", "round_sec", "volume", "tts", "launch", "rules"];

    let mut synced_host = false;
    if !pack.user {
        if let Some(tok) = &auth_tok {
            let mut host_patch = serde_json::Map::new();
            if let Some(obj) = manifest.as_object() {
                for k in HOST_KEYS {
                    if let Some(v) = obj.get(*k) {
                        host_patch.insert((*k).to_string(), v.clone());
                    }
                }
            }
            match state
                .api
                .admin_json(
                    reqwest::Method::PUT,
                    &format!("/api/admin/packs/{}", pack.id),
                    tok,
                    Some(Value::Object(host_patch)),
                )
                .await
            {
                Ok(res) => {
                    if let Some(ov) = res.get("overrides").and_then(|v| v.as_object()) {
                        let map: std::collections::HashMap<String, Value> =
                            ov.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
                        crate::game_packs::set_server_overrides(map.clone());
                        let mut s = state.settings.lock().await;
                        s.data.pack_overrides = map;
                        let _ = s.save();
                    }
                    synced_host = true;
                }
                Err(crate::api::ApiError::Server { code, .. })
                    if code == "FORBIDDEN" || code == "OWNER_ONLY" =>
                {
                    return Err(code);
                }
                Err(e) => {
                    tracing::warn!(error = %e, id = %pack.id, "host pack override failed, saving local fallback");
                }
            }
        }
    }

    // Check whether local dev fields differ from the bundled base; if all
    // changes live on the host, clean up any stale local game.json so it
    // doesn't shadow future host updates.
    let bundled_base = crate::game_packs::bundled_dir()
        .and_then(|d| {
            let p = d.join(&pack.dir_name).join("game.json");
            std::fs::read_to_string(p).ok()
        })
        .and_then(|t| serde_json::from_str::<Value>(&t).ok());
    let has_local_diff = pack.user
        || !synced_host
        || manifest.as_object().is_some_and(|obj| {
            LOCAL_KEYS.iter().any(|k| {
                obj.get(*k) != bundled_base.as_ref().and_then(|b| b.get(*k))
            })
        });

    let mut local_path = String::new();
    if has_local_diff {
        let mut m = manifest;
        m["id"] = json!(pack.id);
        let path = crate::game_packs::write_user_manifest(&state.data_dir, &pack.dir_name, &m)
            .map_err(|e| e.to_string())?;
        local_path = path.to_string_lossy().into_owned();
    } else {
        let _ = crate::game_packs::reset_user_manifest(&state.data_dir, &pack.id);
    }

    let _ = app.emit("catalog-changed", ());
    Ok(json!({ "ok": true, "synced_host": synced_host, "path": local_path }))
}

/// Deletes host + local manifest overrides patching `game_id` — shipped
/// defaults are restored across all clients.
#[tauri::command]
pub async fn reset_pack_manifest(
    game_id: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    require_admin(state.inner()).await?;
    let auth_tok = {
        let s = state.settings.lock().await;
        s.data.auth_token.clone().filter(|t| !t.is_empty())
    };
    let mut host_deleted = false;
    if let Some(tok) = &auth_tok {
        match state
            .api
            .admin_json(
                reqwest::Method::DELETE,
                &format!("/api/admin/packs/{game_id}"),
                tok,
                None,
            )
            .await
        {
            Ok(res) => {
                host_deleted = res.get("deleted").and_then(|v| v.as_bool()).unwrap_or(false);
                if let Some(ov) = res.get("overrides").and_then(|v| v.as_object()) {
                    let map: std::collections::HashMap<String, Value> =
                        ov.iter().map(|(k, v)| (k.clone(), v.clone())).collect();
                    crate::game_packs::set_server_overrides(map.clone());
                    let mut s = state.settings.lock().await;
                    s.data.pack_overrides = map;
                    let _ = s.save();
                }
            }
            Err(crate::api::ApiError::Server { code, .. })
                if code == "FORBIDDEN" || code == "OWNER_ONLY" =>
            {
                return Err(code);
            }
            Err(e) => {
                tracing::warn!(error = %e, id = %game_id, "host pack reset failed");
            }
        }
    }
    let local_deleted = crate::game_packs::reset_user_manifest(&state.data_dir, &game_id);
    if !host_deleted && !local_deleted {
        return Err("NO_OVERRIDE".into());
    }
    let _ = app.emit("catalog-changed", ());
    Ok(json!({ "ok": true, "synced_host": host_deleted }))
}

/// TEST billing: grants/extends one billing period of `plan_code`.
#[tauri::command]
pub async fn mock_pay(
    plan_code: Option<String>,
    state: State<'_, AppState>,
) -> Result<Subscription, String> {
    state
        .api
        .mock_pay(&token(&state).await?, plan_code.as_deref().unwrap_or("pro"))
        .await
        .map_err(|e| e.to_string())
}

/// `GET /api/plans` — tariff catalog for the pricing table.
#[tauri::command]
pub async fn get_plans(state: State<'_, AppState>) -> Result<Vec<crate::types::Plan>, String> {
    state.api.plans().await.map_err(|e| e.to_string())
}

/// `GET /api/account/entitlements` — effective plan + limits + usage.
/// Falls back to the cached snapshot when the backend is unreachable so
/// the UI never flickers between plans on a network blip.
#[tauri::command]
pub async fn get_entitlements(
    state: State<'_, AppState>,
) -> Result<crate::types::EntitlementsResponse, String> {
    let token = token(&state).await?;
    match state.api.entitlements(&token).await {
        Ok(res) => {
            state.usage.update_from_server(&res).await;
            Ok(res)
        }
        Err(e) => state
            .usage
            .cached_response()
            .await
            .ok_or_else(|| e.to_string()),
    }
}

/// TEST billing: forces expiry (for lockout testing).
#[tauri::command]
pub async fn mock_expire(state: State<'_, AppState>) -> Result<Subscription, String> {
    state
        .api
        .mock_expire(&token(&state).await?)
        .await
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// Library: catalog, install, launch, kill
// ---------------------------------------------------------------------------

/// Merged catalog + installed + running view for the library grid.
#[tauri::command]
pub async fn list_games(state: State<'_, AppState>) -> Result<Value, String> {
    let catalog = state
        .api
        .games(&token(&state).await?)
        .await
        .map_err(|e| e.to_string())?;
    let installed: std::collections::HashMap<String, InstalledGame> =
        downloads::all_installed(&state.data_dir)
            .into_iter()
            .collect();
    let running = state.processes.running_slugs();
    let paid_games_allowed = state.usage.entitlements().await.paid_games;

    let mut entries = Vec::new();
    for g in catalog {
        let inst = installed.get(&g.slug);
        let update_available = inst
            .map(|i| semver_gt(&g.version, &i.version))
            .unwrap_or(false);
        entries.push(LibraryEntry {
            connected_clients: state.game_server.client_count(&g.slug).await,
            running: running.contains(&g.slug),
            slug: g.slug,
            title: g.title,
            description: g.description,
            version: g.version,
            executable_name: g.executable_name,
            installed: inst.cloned(),
            update_available,
            is_free: g.is_free,
            paid_games_allowed,
            kind: g.kind,
            adapter_manifest: g.adapter_manifest,
        });
    }
    Ok(json!({"games": entries}))
}

/// Whether catalog version `a` is strictly newer than installed `b`
/// (semver when parseable; falls back to plain inequality for odd tags).
fn semver_gt(a: &str, b: &str) -> bool {
    match (semver::Version::parse(a), semver::Version::parse(b)) {
        (Ok(va), Ok(vb)) => va > vb,
        _ => a != b,
    }
}

/// Downloads + extracts a game (subscription-gated server-side).
#[tauri::command]
pub async fn download_game(slug: String, state: State<'_, AppState>) -> Result<Value, String> {
    if !valid_slug(&slug) {
        return Err("INVALID_SLUG".to_string());
    }
    if state.processes.running_slugs().contains(&slug) {
        // A running game holds file locks — the UI must stop it first.
        return Err("GAME_RUNNING".to_string());
    }
    let token = token(&state).await?;
    let catalog = state.api.games(&token).await.map_err(|e| e.to_string())?;
    let game = catalog
        .iter()
        .find(|g| g.slug == slug)
        .ok_or_else(|| "GAME_NOT_FOUND".to_string())?;
    let info = downloads::download_and_install(
        &state.api,
        &token,
        &game.slug,
        &game.version,
        &game.executable_name,
        game.sha256.as_deref(),
        &state.data_dir,
    )
    .await
    .map_err(|e| {
        tracing::error!(slug = %slug, error = %e, "game install failed");
        e.to_string()
    })?;
    tracing::info!(slug = %slug, version = %info.version, "game installed");
    Ok(json!({"installed": info}))
}

/// Verifies the on-disk install before launching: the executable must
/// live inside its install dir (canonicalized, no symlink escape), carry
/// the name the catalog expects, and — when the installer recorded one —
/// match its SHA-256.
fn verify_install(
    installed: &InstalledGame,
    catalog_exe: Option<&str>,
) -> Result<std::path::PathBuf, String> {
    let install_dir = std::path::PathBuf::from(&installed.install_dir);
    let exe = std::path::PathBuf::from(&installed.exe_path);
    let canon_dir = install_dir
        .canonicalize()
        .map_err(|_| "INSTALL_FAILED".to_string())?;
    // Canonicalizing the exe path resolves symlinks — a link escaping the
    // install dir is rejected here.
    let canon_exe = exe
        .canonicalize()
        .map_err(|_| "EXECUTABLE_MISSING".to_string())?;
    if !canon_exe.starts_with(&canon_dir) {
        return Err("EXECUTABLE_OUTSIDE_INSTALL_DIR".into());
    }
    if let Some(expected) = catalog_exe {
        let actual = canon_exe
            .file_name()
            .map(|n| n.to_string_lossy().to_string())
            .unwrap_or_default();
        if actual != expected {
            return Err("EXECUTABLE_NAME_MISMATCH".into());
        }
    }
    if let Some(expected_sha) = installed.exe_sha256.as_deref() {
        let actual =
            downloads::sha256_file(&canon_exe).map_err(|_| "INSTALL_FAILED".to_string())?;
        if !actual.eq_ignore_ascii_case(expected_sha) {
            return Err("HASH_MISMATCH".into());
        }
    }
    Ok(exe)
}

/// Launches an installed game behind the license gate.
///
/// Flow: verify license → verify install (path/sha256) → mint one-time
/// WS token → spawn process (`{token,port}` via **stdin**, never argv) →
/// wait ≤ 15 s for the WS handshake. On timeout the process is killed and
/// marked `FailedToStart` so the user gets a clear `HANDSHAKE_TIMEOUT`.
#[tauri::command]
pub async fn play_game(
    slug: String,
    window_options: Option<WindowOptions>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    if !valid_slug(&slug) {
        return Err("INVALID_SLUG".into());
    }
    let token = token(&state).await?;
    if !state
        .api
        .verify_license(&token, require_hwid(&state)?, Some(&slug))
        .await
        .map_err(|e| e.to_string())?
    {
        return Err("LICENSE_DENIED".into());
    }

    let catalog_exe = state.api.games(&token).await.ok().and_then(|g| {
        g.iter()
            .find(|x| x.slug == slug)
            .map(|x| x.executable_name.clone())
    });

    let installed = downloads::installed_info(&state.data_dir, &slug)
        .ok_or_else(|| "NOT_INSTALLED".to_string())?;
    let exe = verify_install(&installed, catalog_exe.as_deref())?;

    let opts = match window_options {
        Some(o) => o,
        None => state.settings.lock().await.data.window_options.clone(),
    };
    // Persist the last-used window options.
    {
        let mut s = state.settings.lock().await;
        s.data.window_options = opts.clone();
        let _ = s.save();
    }

    let port = state.game_server.port();
    let session_token = state.game_server.issue_token(&slug).await;
    let args = ProcessManager::build_args(port, &opts);
    let payload = ProcessManager::stdin_payload(port, &session_token);
    state
        .processes
        .spawn(&slug, &exe, &args, &payload)
        .map_err(|e| {
            tracing::error!(slug = %slug, error = %e, "game spawn failed");
            e.to_string()
        })?;
    tracing::info!(slug = %slug, "game process spawned");
    *state.active_game_slug.lock().await = Some(slug.clone());

    // Launch gate: the game must connect + hello within HANDSHAKE_TIMEOUT.
    if !state
        .game_server
        .wait_for_handshake(&slug, HANDSHAKE_TIMEOUT)
        .await
    {
        tracing::warn!(slug = %slug, "game handshake timed out — killing process");
        state.processes.fail_and_kill(&slug);
        let _ = app.emit("game-exited", json!({"slug": slug}));
        return Err("HANDSHAKE_TIMEOUT".into());
    }
    state.processes.mark_handshaken(&slug);
    tracing::info!(slug = %slug, "game handshake ok");
    let _ = app.emit("game-launched", json!({"slug": slug}));
    Ok(json!({"launched": slug}))
}

/// Graceful stop: WS `shutdown` frame first, up to 5 s to let the game
/// exit cleanly, then force-kill if it ignored the order.
#[tauri::command]
pub async fn kill_game(slug: String, state: State<'_, AppState>) -> Result<(), String> {
    if !state.processes.is_alive(&slug) {
        // Still try the WS path — the socket may outlive the marker.
        state.game_server.shutdown_slug(&slug).await;
        return Err("GAME_NOT_RUNNING".into());
    }
    state.game_server.shutdown_slug(&slug).await;
    if !state.processes.wait_for_exit(&slug, SHUTDOWN_GRACE).await {
        state.processes.kill(&slug).map_err(|e| e.to_string())?;
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Integrations
// ---------------------------------------------------------------------------

/// Accepts a bare handle (`user`/`@user`) or a pasted TikTok LIVE URL
/// (`tiktok.com/@user/live`, `live.tiktok.com/@user`, `vm.tiktok.com/…`
/// won't resolve — those are share tokens) and returns the handle.
/// Lets the streamer paste the room link straight into the connect field.
pub(crate) fn parse_tiktok_handle(input: &str) -> String {
    let s = input.trim();
    let s = if s.contains("tiktok.com") {
        let after = s.split("tiktok.com").nth(1).unwrap_or("");
        let after = after.trim_start_matches('/');
        after.strip_prefix('@').unwrap_or(after)
    } else {
        s.trim_start_matches('@')
    };
    s.split(['/', '?', '#', '&'])
        .next()
        .unwrap_or("")
        .trim()
        .to_string()
}

/// Builds the launcher→sidecar stdin bootstrap from current settings:
/// sign-proxy URL + JWT when signed in (the backend injects the paid
/// EulerStream key — it never ships inside the client), plus the captured
/// `sessionid` for the authenticated WebSocket. Shared by `tiktok_connect`,
/// the startup auto-connect and the post-login-window auto-reconnect.
pub(crate) async fn sidecar_bootstrap(
    settings: &Arc<Mutex<SettingsStore>>,
    api_base: &str,
) -> Option<crate::integrations::SidecarBootstrap> {
    let (auth_token, session) = {
        let s = settings.lock().await;
        (s.data.auth_token.clone(), s.data.tiktok_session.clone())
    };
    (auth_token.is_some() || session.is_some()).then(|| crate::integrations::SidecarBootstrap {
        sign_url: auth_token
            .as_ref()
            .map(|_| format!("{api_base}/api/tiktok-sign")),
        token: auth_token,
        session,
    })
}

/// Connect TikTok Live presence polling for `username` (a handle or a
/// pasted live-room URL — `parse_tiktok_handle` normalizes both).
#[tauri::command]
pub async fn tiktok_connect(username: String, state: State<'_, AppState>) -> Result<(), String> {
    let username = parse_tiktok_handle(&username);
    if username.is_empty() {
        return Err("не удалось разобрать ник — вставьте @username или ссылку на эфир".into());
    }
    let bootstrap = sidecar_bootstrap(&state.settings, &state.api.base()).await;
    state
        .integrations
        .tiktok_connect(username.clone(), bootstrap)
        .await?;
    let mut s = state.settings.lock().await;
    s.data.tiktok_username = Some(username);
    let _ = s.save();
    Ok(())
}

/// Stores/clears the optional `sessionid` cookie used for an
/// authenticated WebSocket — the bypass for DEVICE_BLOCKED waves on the
/// anonymous free sign tier. Applied on the next connect.
#[tauri::command]
pub async fn set_tiktok_session(
    session: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut s = state.settings.lock().await;
    let session = session
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty());
    if session.is_none() {
        // §P0.5: clearing must drop the OS-store copy too — otherwise a
        // stale marker could resurrect the cookie on the next load.
        crate::secrets::delete("tiktok_session");
    }
    s.data.tiktok_session = session;
    s.save().map_err(|e| e.to_string())
}

/// Toggles the startup auto-connect to the saved TikTok room. Stored as
/// `Some(bool)` — `None` (older settings files) means enabled.
#[tauri::command]
pub async fn set_tiktok_autoconnect(
    enabled: bool,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut s = state.settings.lock().await;
    s.data.tiktok_autoconnect = Some(enabled);
    s.save().map_err(|e| e.to_string())
}

/// Opens an in-app TikTok login window (a real WebView2 browser). A
/// poller harvests `sessionid`+`tt-target-idc` via `cookies_for_url`
/// once the user is signed in — no DevTools digging. Saves the cookie
/// to settings, emits `tiktok-session-captured`, then auto-closes.
/// The captured session also doubles as an identity proof: with no
/// auth token it signs the streamer in (server verifies the cookie
/// against TikTok and issues a JWT); signed-in callers get a verified
/// TikTok binding instead.
#[tauri::command]
pub async fn open_tiktok_login(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    if let Some(w) = app.get_webview_window("tiktok-login") {
        let _ = w.set_focus();
        return Ok(());
    }
    let url: tauri::Url = "https://www.tiktok.com/login".parse().expect("literal URL");
    tauri::WebviewWindowBuilder::new(&app, "tiktok-login", tauri::WebviewUrl::External(url))
        .title("chlauncher — вход в TikTok")
        .inner_size(1100.0, 760.0)
        .build()
        .map_err(|e| e.to_string())?;

    let app2 = app.clone();
    let settings = state.settings.clone();
    let api = state.api.clone();
    let api_base = state.api.base();
    let integrations = state.integrations.clone();
    let hwid = state.hwid.clone();
    tauri::async_runtime::spawn(async move {
        for _ in 0..300 {
            tokio::time::sleep(std::time::Duration::from_secs(1)).await;
            if app2.get_webview_window("tiktok-login").is_none() {
                let _ = app2.emit("tiktok-login-closed", true);
                return; // user closed the window — cancel
            }
            // cookies_for_url must run on the main thread.
            let app3 = app2.clone();
            let (tx, rx) = tokio::sync::oneshot::channel();
            let _ = app2.run_on_main_thread(move || {
                let res = app3.get_webview_window("tiktok-login").map(|w| {
                    w.cookies_for_url("https://www.tiktok.com/".parse().expect("literal URL"))
                });
                let _ = tx.send(res);
            });
            let Ok(Some(Ok(cookies))) = rx.await else {
                continue;
            };
            let Some(sid) = cookies.iter().find(|c| c.name() == "sessionid") else {
                continue;
            };
            let sid_val = sid.value().to_string();
            let idc = cookies
                .iter()
                .find(|c| c.name() == "tt-target-idc")
                .map(|c| c.value().to_string())
                .filter(|v| !v.is_empty());
            let value = match &idc {
                Some(i) => format!("{};{}", sid_val, i),
                _ => sid_val.clone(),
            };
            let existing_token = settings.lock().await.data.auth_token.clone();
            {
                let mut s = settings.lock().await;
                s.data.tiktok_session = Some(value);
                let _ = s.save();
            }
            let _ = app2.emit("tiktok-session-captured", true);
            if let Some(w) = app2.get_webview_window("tiktok-login") {
                let _ = w.close();
            }
            // Best-effort identity step: the verified cookie doubles as a
            // login (no session → JWT issued) or a verified TikTok bind.
            // Both responses carry the verified `tiktok.username` — the
            // room handle is adopted from it below.
            let mut verified_username: Option<String> = None;
            if let Ok(res) = api
                .tiktok_session_login(
                    &sid_val,
                    idc.as_deref(),
                    hwid.as_deref().unwrap_or(""),
                    existing_token.as_deref(),
                )
                .await
            {
                verified_username = res
                    .pointer("/tiktok/username")
                    .and_then(|u| u.as_str())
                    .map(String::from)
                    .filter(|u| !u.is_empty());
                match res.get("status").and_then(|s| s.as_str()) {
                    Some("ready") => {
                        {
                            let mut s = settings.lock().await;
                            if let Some(t) = res.get("token").and_then(|t| t.as_str()) {
                                s.data.auth_token = Some(t.to_string());
                            }
                            if let Some(e) = res.pointer("/user/email").and_then(|e| e.as_str()) {
                                s.data.email = Some(e.to_string());
                            }
                            if let Some(r) = res.pointer("/user/role").and_then(|r| r.as_str()) {
                                s.data.role = Some(r.to_string());
                            }
                            let _ = s.save();
                        }
                        let _ = app2.emit("auth-changed", true);
                    }
                    Some("bound") => {
                        let username = verified_username.clone().unwrap_or_default();
                        let _ = app2.emit("tiktok-bind-verified", json!({ "username": username }));
                    }
                    _ => {}
                }
            }

            // --- stream automation ------------------------------------
            // The session the streamer just logged in with is exactly
            // what a DEVICE_BLOCKED retry (or a first-time setup) was
            // waiting for: adopt the verified handle into the room field
            // when it's unset, and (re)connect with the fresh bootstrap —
            // no manual «Обновить связь» needed.
            let status_now = integrations.tiktok_status.lock().await.clone();
            if let Some(u) = &verified_username {
                {
                    let mut s = settings.lock().await;
                    if s.data.tiktok_username.is_none() {
                        s.data.tiktok_username = Some(u.clone());
                        let _ = s.save();
                    }
                }
                let _ = app2.emit("tiktok-username-changed", json!({ "username": u }));
            }
            let retrying = matches!(
                status_now,
                IntegrationStatus::Connecting | IntegrationStatus::Error(_)
            );
            let target = verified_username
                .filter(|_| {
                    !matches!(
                        status_now,
                        IntegrationStatus::Live | IntegrationStatus::Connected
                    )
                })
                .or(if retrying {
                    integrations.tiktok_username.lock().await.clone()
                } else {
                    None
                });
            if let Some(u) = target {
                let bs = sidecar_bootstrap(&settings, &api_base).await;
                if let Err(e) = integrations.tiktok_connect(u, bs).await {
                    tracing::warn!(error = %e, "tiktok auto-connect after session capture failed");
                }
            }
            return;
        }
        // 300 s without a sessionid — user never finished login; tell the
        // UI so it doesn't wait on «tiktok-session-captured» forever. The
        // window itself stays open (user may still be navigating).
        let _ = app2.emit("tiktok-login-closed", true);
    });
    Ok(())
}

/// Disconnect TikTok polling.
#[tauri::command]
pub async fn tiktok_disconnect(state: State<'_, AppState>) -> Result<(), String> {
    state.integrations.tiktok_disconnect().await;
    Ok(())
}

/// Reconnects TikTok to the saved username — the «Обновить связь» button.
#[tauri::command]
pub async fn tiktok_reconnect(state: State<'_, AppState>) -> Result<(), String> {
    let username = state
        .settings
        .lock()
        .await
        .data
        .tiktok_username
        .clone()
        .ok_or("ник TikTok не сохранён — подключитесь вручную")?;
    tiktok_connect(username, state).await
}

/// Lightweight status snapshot (statuses + last activity) for UI polling —
/// cheaper than `get_bootstrap` for a 5 s freshness loop.
#[tauri::command]
pub async fn get_integration_status(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(state.integrations.snapshot().await)
}

/// Connect DonationAlerts with an OAuth access token.
#[tauri::command]
pub async fn da_connect(token_input: String, state: State<'_, AppState>) -> Result<(), String> {
    let coins_per_rub = state.settings.lock().await.data.da_coins_per_rub;
    state
        .integrations
        .da_connect(token_input.clone(), coins_per_rub)
        .await?;
    let mut s = state.settings.lock().await;
    s.data.donationalerts_token = Some(token_input);
    let _ = s.save();
    Ok(())
}

/// Disconnect DonationAlerts.
#[tauri::command]
pub async fn da_disconnect(state: State<'_, AppState>) -> Result<(), String> {
    state.integrations.da_disconnect().await;
    Ok(())
}

// ---------------------------------------------------------------------------
// Trigger mapper & simulator
// ---------------------------------------------------------------------------

/// Returns the trigger profile for a game (seeds defaults on first access).
#[tauri::command]
pub async fn get_triggers(
    game_slug: String,
    state: State<'_, AppState>,
) -> Result<TriggerProfile, String> {
    let mut s = state.settings.lock().await;
    let profile = s
        .data
        .trigger_profiles
        .entry(game_slug.clone())
        .or_insert_with(|| TriggerMapper::default_profile(&game_slug))
        .clone();
    let _ = s.save();
    Ok(profile)
}

/// Which slug's profile currently maps live events (normally the last
/// launched game). `None` → the mapper falls back to "default".
#[tauri::command]
pub async fn get_active_trigger_profile(
    state: State<'_, AppState>,
) -> Result<Option<String>, String> {
    Ok(state.active_game_slug.lock().await.clone())
}

/// Manually selects which profile maps live events — the streamer's
/// "activate this preset for the stream" control (cloud-only streams set
/// it without launching a local game). `play_game` re-points routing at
/// the launched game's profile.
#[tauri::command]
pub async fn set_active_trigger_profile(
    slug: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let slug = slug.trim().to_string();
    // Preset cheat-sheet follows the active profile (§5.2) — resolve the
    // slug before `active_game_slug` consumes it.
    let effective = if slug.is_empty() {
        "default".to_string()
    } else {
        slug.clone()
    };
    *state.active_game_slug.lock().await = if slug.is_empty() { None } else { Some(slug) };
    // Switching the active profile resets runtime cooldowns/accumulators.
    state.scheduler.reset_runtime();
    let profile = {
        let s = state.settings.lock().await;
        s.data
            .trigger_profiles
            .get(&effective)
            .cloned()
            .unwrap_or_else(|| TriggerMapper::default_profile(&effective))
    };
    let _ = state
        .overlay_tx
        .send(crate::overlay::preset_frame(&profile));
    Ok(())
}

/// Plan-limit gate for profile writes (§8.4). Rejects only NET-NEW
/// violations — a downgraded streamer can still edit/save an over-limit
/// profile (runtime executes only the first allowed entries); what they
/// can't do is grow it further. Returns `PLAN_LIMIT|<feature>|<cap>`.
async fn gate_profile_write(state: &AppState, profile: &TriggerProfile) -> Result<(), String> {
    let ent = state.usage.entitlements().await;
    let prev = {
        let s = state.settings.lock().await;
        s.data.trigger_profiles.get(&profile.game_slug).cloned()
    };

    if let Some(max) = ent.max_rules_per_preset {
        let enabled = profile.rules.iter().filter(|r| r.enabled).count() as i64;
        let prev_enabled = prev
            .as_ref()
            .map(|p| p.rules.iter().filter(|r| r.enabled).count() as i64)
            .unwrap_or(0);
        if enabled > max && enabled > prev_enabled {
            return Err(format!("PLAN_LIMIT|max_rules_per_preset|{max}"));
        }
    }

    // Feature usage of a profile: (interrupts, spinner, tts, media count).
    fn usage_of(p: &TriggerProfile) -> (bool, bool, bool, i64) {
        let (mut it, mut sp, mut tt, mut media) = (false, false, false, 0i64);
        for r in p.rules.iter().filter(|r| r.enabled) {
            it |= r.interrupt;
            sp |= r.spinner.is_some();
            tt |= r.tts.is_some();
            if r.image.is_some()
                || r.alert
                    .as_ref()
                    .is_some_and(|a| a.sound.is_some() || a.media.is_some())
            {
                media += 1;
            }
        }
        (it, sp, tt, media)
    }
    let (it, sp, tt, media) = usage_of(profile);
    let (pit, psp, ptt, pmedia) = prev.as_ref().map(usage_of).unwrap_or_default();

    if it && !pit && !ent.interrupts {
        return Err("PLAN_LIMIT|interrupts".into());
    }
    if sp && !psp && !ent.spinner {
        return Err("PLAN_LIMIT|spinner".into());
    }
    if tt && !ptt && !ent.tts {
        return Err("PLAN_LIMIT|tts".into());
    }
    if let Some(max) = ent.max_media_triggers {
        if media > max && media > pmedia {
            return Err(format!("PLAN_LIMIT|max_media_triggers|{max}"));
        }
    }
    if !ent.custom_overlay_style {
        let is_custom = profile.overlay != crate::types::OverlayStyle::default();
        let was_custom = prev
            .as_ref()
            .is_some_and(|p| p.overlay != crate::types::OverlayStyle::default());
        if is_custom && !was_custom {
            return Err("PLAN_LIMIT|custom_overlay_style".into());
        }
    }
    Ok(())
}

/// Persists an edited trigger profile.
#[tauri::command]
pub async fn save_triggers(
    profile: TriggerProfile,
    state: State<'_, AppState>,
) -> Result<(), String> {
    gate_profile_write(&state, &profile).await?;
    let mut s = state.settings.lock().await;
    s.data
        .trigger_profiles
        .insert(profile.game_slug.clone(), profile.clone());
    let _ = s.save();
    drop(s);
    state.scheduler.reset_runtime();
    // Live-update the cheat sheet when the saved profile is on air (§5.2).
    let active = state.active_game_slug.lock().await.clone();
    let on_air = match &active {
        Some(slug) => slug == &profile.game_slug,
        None => profile.game_slug == "default",
    };
    if on_air {
        let _ = state
            .overlay_tx
            .send(crate::overlay::preset_frame(&profile));
    }
    Ok(())
}

/// Applies a named preset (built-in or custom) over a game's profile.
#[tauri::command]
pub async fn apply_trigger_template(
    game_slug: String,
    template: String,
    state: State<'_, AppState>,
) -> Result<TriggerProfile, String> {
    apply_trigger_preset(game_slug, template, state).await
}

/// Applies a named preset over a game's profile — built-in or streamer-defined.
#[tauri::command]
pub async fn apply_trigger_preset(
    game_slug: String,
    preset: String,
    state: State<'_, AppState>,
) -> Result<TriggerProfile, String> {
    let s = state.settings.lock().await;
    let p = TriggerMapper::find_preset(&preset, &s.data.trigger_presets)
        .ok_or_else(|| format!("неизвестный пресет: {preset}"))?;
    let profile = TriggerMapper::profile_from_preset(&game_slug, &p);
    drop(s);
    gate_profile_write(&state, &profile).await?;
    let mut s = state.settings.lock().await;
    s.data
        .trigger_profiles
        .insert(game_slug.clone(), profile.clone());
    let _ = s.save();
    drop(s);
    // Profile switch resets runtime cooldowns/accumulators (§2.2).
    state.scheduler.reset_runtime();
    // Preset cheat-sheet follows the newly applied profile when on air.
    let active = state.active_game_slug.lock().await.clone();
    let on_air = match &active {
        Some(slug) => slug == &game_slug,
        None => game_slug == "default",
    };
    if on_air {
        let _ = state
            .overlay_tx
            .send(crate::overlay::preset_frame(&profile));
    }
    Ok(profile)
}

/// Lists built-in and streamer-defined presets (built-ins first, customs sorted).
#[tauri::command]
pub async fn list_trigger_presets(
    state: State<'_, AppState>,
) -> Result<Vec<TriggerPreset>, String> {
    let s = state.settings.lock().await;
    let mut out = TriggerMapper::builtin_presets();
    let mut customs: Vec<TriggerPreset> = s.data.trigger_presets.values().cloned().collect();
    customs.sort_by(|a, b| a.name.cmp(&b.name));
    out.extend(customs);
    Ok(out)
}

/// Saves a streamer-defined preset. Built-in names are reserved — a preset
/// named like a built-in is rejected rather than shadowing it.
#[tauri::command]
pub async fn save_trigger_preset(
    mut preset: TriggerPreset,
    state: State<'_, AppState>,
) -> Result<TriggerPreset, String> {
    preset.name = preset.name.trim().to_string();
    if preset.name.is_empty() {
        return Err("имя пресета пусто".into());
    }
    if TriggerMapper::is_builtin_preset(&preset.name) {
        return Err(format!(
            "{name} — встроенный пресет, имя занято",
            name = preset.name
        ));
    }
    preset.builtin = false;
    // §8.4: new presets count against `max_presets`; editing an existing
    // one is always allowed.
    let ent = state.usage.entitlements().await;
    if let Some(max) = ent.max_presets {
        let s = state.settings.lock().await;
        let exists = s.data.trigger_presets.contains_key(&preset.name);
        let count = s.data.trigger_presets.len() as i64;
        drop(s);
        if !exists && count >= max {
            return Err(format!("PLAN_LIMIT|max_presets|{max}"));
        }
    }
    let mut s = state.settings.lock().await;
    s.data
        .trigger_presets
        .insert(preset.name.clone(), preset.clone());
    let _ = s.save();
    Ok(preset)
}

/// Deletes a streamer-defined preset. Built-ins can't be deleted.
#[tauri::command]
pub async fn delete_trigger_preset(name: String, state: State<'_, AppState>) -> Result<(), String> {
    if TriggerMapper::is_builtin_preset(&name) {
        return Err(format!("{name} — встроенный пресет, удалить нельзя"));
    }
    let mut s = state.settings.lock().await;
    s.data.trigger_presets.remove(&name);
    let _ = s.save();
    Ok(())
}

/// Serializes a preset (built-in or custom) into the portable share format
/// `{ "format": "chlauncher-preset", "version": 1, "preset": …, "media": [] }`.
/// Media embedding lands with the media library (spec stage 6) — for now
/// rules keep their `MediaRef` ids and `media` stays empty.
#[tauri::command]
pub async fn export_trigger_preset(
    name: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    let preset = {
        let s = state.settings.lock().await;
        TriggerMapper::find_preset(&name, &s.data.trigger_presets)
            .ok_or_else(|| format!("пресет «{name}» не найден"))?
    };
    serde_json::to_string_pretty(&json!({
        "format": "chlauncher-preset",
        "version": 1,
        "preset": preset,
        "media": [],
    }))
    .map_err(|e| e.to_string())
}

/// Imports a preset exported by `export_trigger_preset`. Name collisions
/// (with built-ins or existing customs) get a `" (2)"` suffix rather than
/// an overwrite. Returns the stored preset.
#[tauri::command]
pub async fn import_trigger_preset(
    json_str: String,
    state: State<'_, AppState>,
) -> Result<TriggerPreset, String> {
    let v: Value =
        serde_json::from_str(&json_str).map_err(|_| "невалидный JSON пресета".to_string())?;
    if v["format"].as_str() != Some("chlauncher-preset") {
        return Err("это не файл пресета chlauncher".into());
    }
    let mut preset: TriggerPreset = serde_json::from_value(v["preset"].clone())
        .map_err(|e| format!("битый preset в файле: {e}"))?;
    preset.name = preset.name.trim().to_string();
    if preset.name.is_empty() {
        return Err("у пресета пустое имя".into());
    }
    preset.builtin = false;

    let mut s = state.settings.lock().await;
    if TriggerMapper::is_builtin_preset(&preset.name)
        || s.data.trigger_presets.contains_key(&preset.name)
    {
        let base = preset.name.clone();
        let mut n = 2;
        loop {
            let candidate = format!("{base} ({n})");
            if !TriggerMapper::is_builtin_preset(&candidate)
                && !s.data.trigger_presets.contains_key(&candidate)
            {
                preset.name = candidate;
                break;
            }
            n += 1;
        }
    }
    s.data
        .trigger_presets
        .insert(preset.name.clone(), preset.clone());
    let _ = s.save();
    Ok(preset)
}

/// Injects a raw event into the mapping pipeline — the event simulator.
/// Works even with no game running (still reaches overlay + feed).
#[tauri::command]
pub async fn simulate_event(
    mut raw: RawStreamEvent,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if raw.ts_ms == 0 {
        raw.ts_ms = now_ms();
    }
    if raw.count < 1 {
        raw.count = 1;
    }
    state
        .raw_tx
        .send(raw)
        .await
        .map_err(|_| "ingest closed".to_string())
}

/// Recent mapped events for the UI feed (legacy shape — fired only).
#[tauri::command]
pub async fn get_event_feed(state: State<'_, AppState>) -> Result<Vec<StreamEvent>, String> {
    Ok(state.hub.recent_events())
}

/// Statusful feed — fired *and* skipped events with a status label
/// (cooldown/limit/paused/dropped), newest first (§2.6).
#[tauri::command]
pub async fn get_event_feed_items(state: State<'_, AppState>) -> Result<Vec<FeedItem>, String> {
    Ok(state.hub.feed_items())
}

// ---------------------------------------------------------------------------
// Action scheduler (parity spec §2)
// ---------------------------------------------------------------------------

/// Global scheduler pause — «перерыв»: actions stop, events keep queueing.
#[tauri::command]
pub async fn scheduler_pause(paused: bool, state: State<'_, AppState>) -> Result<(), String> {
    state.scheduler.set_paused(paused);
    Ok(())
}

/// Live scheduler snapshot for the mapper page (§2.6).
#[tauri::command]
pub async fn get_scheduler_status(
    state: State<'_, AppState>,
) -> Result<crate::scheduler::SchedulerStatus, String> {
    Ok(state.scheduler.status())
}

/// «Сбросить счётчики» — clears `every_n` accumulators (§2.3).
#[tauri::command]
pub async fn scheduler_reset_counters(state: State<'_, AppState>) -> Result<(), String> {
    state.scheduler.reset_counters();
    Ok(())
}

/// Spinner pools from settings — the mapper's 🎡 pool picker (§7).
#[tauri::command]
pub async fn list_spinners(state: State<'_, AppState>) -> Result<Vec<SpinnerPool>, String> {
    Ok(state
        .settings
        .lock()
        .await
        .data
        .spinners
        .values()
        .cloned()
        .collect())
}

/// Creates/updates a spinner pool (§7). Validates name, at least one
/// segment and non-empty actions.
#[tauri::command]
pub async fn save_spinner(pool: SpinnerPool, state: State<'_, AppState>) -> Result<(), String> {
    let name = pool.name.trim();
    if name.is_empty() || name.len() > 64 {
        return Err("имя пула: 1–64 символа".into());
    }
    if pool.segments.is_empty() {
        return Err("у колеса должен быть хотя бы один сегмент".into());
    }
    if pool.segments.len() > 64 {
        return Err("максимум 64 сегмента".into());
    }
    if pool.segments.iter().any(|s| s.action.trim().is_empty()) {
        return Err("у каждого сегмента должно быть действие".into());
    }
    if !state.usage.entitlements().await.spinner {
        return Err("PLAN_LIMIT|spinner".into());
    }
    let mut s = state.settings.lock().await;
    s.data.spinners.insert(name.to_string(), pool);
    let _ = s.save();
    Ok(())
}

/// Deletes a spinner pool — refused while rules still reference it
/// (same contract as media deletion).
#[tauri::command]
pub async fn delete_spinner(name: String, state: State<'_, AppState>) -> Result<(), String> {
    let mut s = state.settings.lock().await;
    let users: Vec<String> = s
        .data
        .trigger_profiles
        .iter()
        .flat_map(|(slug, p)| {
            let slug = slug.clone();
            let name = name.clone();
            p.rules
                .iter()
                .filter(move |r| r.spinner.as_deref() == Some(name.as_str()))
                .map(move |r| format!("{slug}: {}", r.display_label()))
                .collect::<Vec<_>>()
        })
        .collect();
    if !users.is_empty() {
        return Err(format!("пул используется в правилах: {}", users.join(", ")));
    }
    s.data.spinners.remove(&name);
    let _ = s.save();
    Ok(())
}

/// Runs one rule through the whole pipeline bypassing cooldowns and the
/// earn limit — the ▶ test button (§2.5). Uses a synthetic event shaped
/// after the rule so `match_all` picks exactly it.
#[tauri::command]
pub async fn test_rule(
    game_slug: String,
    rule_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let (profile, spinners, alerts_cfg) = {
        let s = state.settings.lock().await;
        let Some(profile) = s.data.trigger_profiles.get(&game_slug).cloned() else {
            return Err(format!("нет профиля для {game_slug}"));
        };
        (profile, s.data.spinners.clone(), s.data.alerts.clone())
    };
    let Some(rule) = profile.rules.iter().find(|r| r.id == rule_id).cloned() else {
        return Err("правило не найдено".into());
    };
    let raw = RawStreamEvent {
        source: "simulator".into(),
        event_kind: if rule.event_kind == "any" {
            "gift".into()
        } else {
            rule.event_kind.clone()
        },
        user: "test".into(),
        unique_id: String::new(),
        avatar_url: String::new(),
        raw_name: rule.match_value.clone(),
        amount: rule.min_amount.max(1),
        count: rule.min_amount.max(1),
        coins: 0,
        gift_id: None,
        vip: false,
        like_total: 0,
        fan_level: 0,
        is_moderator: false,
        is_superfan: false,
        reply_to: String::new(),
        ts_ms: now_ms(),
        event_id: String::new(),
    };
    // Single-rule profile so match_all can't pull in neighbors.
    let p = TriggerProfile {
        rules: vec![rule],
        ..profile
    };
    state.scheduler.ingest(&crate::scheduler::IngestInput {
        profile: &p,
        raw,
        spinners: &spinners,
        alerts: &alerts_cfg,
        earn_limit_coins: 0,
        usage_base: 0,
        bypass: true,
    });
    Ok(())
}

// ---------------------------------------------------------------------------
// Misc settings
// ---------------------------------------------------------------------------

/// Alert playback settings for the mapper status bar (§3.1–§3.2):
/// master switch, default-alert coin threshold, default duration,
/// master volume.
#[tauri::command]
pub async fn get_alerts_settings(state: State<'_, AppState>) -> Result<Value, String> {
    let s = state.settings.lock().await;
    let a = &s.data.alerts;
    Ok(json!({
        "enabled": a.enabled,
        "default_for_gifts_from_coins": a.default_for_gifts_from_coins,
        "default_duration_ms": a.default_duration_ms,
        "volume": a.volume,
    }))
}

/// Persists alert playback settings; `enabled` applies to the running
/// scheduler immediately (§3.1 master switch).
#[tauri::command]
pub async fn set_alerts_settings(
    enabled: bool,
    default_for_gifts_from_coins: i64,
    default_duration_ms: u64,
    volume: f32,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut s = state.settings.lock().await;
    s.data.alerts.enabled = enabled;
    s.data.alerts.default_for_gifts_from_coins = default_for_gifts_from_coins.max(0);
    s.data.alerts.default_duration_ms = default_duration_ms.clamp(200, 60_000);
    s.data.alerts.volume = volume.clamp(0.0, 1.0);
    let _ = s.save();
    drop(s);
    state.scheduler.set_alerts_enabled(enabled);
    Ok(())
}

// ---------------------------------------------------------------------------
// Chat-to-speech (§6)
// ---------------------------------------------------------------------------

/// Current TTS settings (§6.2).
#[tauri::command]
pub async fn get_tts_settings(
    state: State<'_, AppState>,
) -> Result<crate::settings::TtsSettings, String> {
    Ok(state.settings.lock().await.data.tts.clone())
}

/// Persists the whole `TtsSettings` block; takes effect from the next
/// dequeued phrase (the queue re-reads settings per job).
#[tauri::command]
pub async fn set_tts_settings(
    tts: crate::settings::TtsSettings,
    state: State<'_, AppState>,
) -> Result<(), String> {
    // §8.4: turning TTS ON needs the entitlement; disabling always works.
    if tts.enabled && !state.usage.entitlements().await.tts {
        return Err("PLAN_LIMIT|tts".into());
    }
    let mut s = state.settings.lock().await;
    s.data.tts = tts;
    let _ = s.save();
    Ok(())
}

/// Voices for the selected engine (`"edge"` = neural cloud voices,
/// `"sapi"` = Windows system voices) — cached after first lookup.
#[tauri::command]
pub async fn tts_voices(
    engine: Option<String>,
    state: State<'_, AppState>,
) -> Result<Vec<crate::tts::TtsVoice>, String> {
    let id = match engine.as_deref() {
        Some(e) => e.to_string(),
        None => state.settings.lock().await.data.tts.engine.clone(),
    };
    let mut list = state.tts.engine(&id).voices().await?;
    if id != "sapi" {
        // Кастомные голоса (custom:*) — «персонажи» поверх Edge/Piper;
        // пресет сам выбирает движок, поэтому показываем их в любом
        // не-SAPI списке. piper-пресеты без скачанной модели помечаются.
        let piper = state.tts.piper();
        let mut out = crate::tts::custom_voice_entries(&|m| piper.is_downloaded(m));
        // Голосовой сервер: RVC-модели (rvc:<model>) и Silero-спикеры
        // (silero:<speaker>) — видны только когда сервер запущен.
        let health = crate::tts::voice_server_health().await;
        for m in &health.models {
            out.push(crate::tts::TtsVoice {
                id: format!("rvc:{m}"),
                label: format!("{m} · RVC-голос"),
                gender: String::new(),
                locale: "ru-RU".into(),
                engine: "rvc".into(),
                downloaded: Some(true),
                size_mb: None,
            });
        }
        for s in &health.speakers {
            out.push(crate::tts::TtsVoice {
                id: format!("silero:{s}"),
                label: format!("{s} · Silero"),
                gender: String::new(),
                locale: "ru-RU".into(),
                engine: "silero".into(),
                downloaded: Some(true),
                size_mb: None,
            });
        }
        // Gemini-голоса (gemini:<voice>) — видны когда задан API-ключ.
        {
            let key = state.settings.lock().await.data.tts.gemini_key.clone();
            state.tts.gemini().set_key(&key);
            if !key.is_empty() {
                out.extend(
                    state
                        .tts
                        .engine("gemini")
                        .voices()
                        .await
                        .unwrap_or_default(),
                );
            }
        }
        out.append(&mut list);
        return Ok(out);
    }
    Ok(list)
}

/// Предпрослушка звукового правила на подарок (кнопка ▶): звук из
/// медиатеки или TTS-шаблон — без сохранения настроек.
#[tauri::command]
pub async fn tts_gift_preview(
    rule: crate::settings::GiftSoundRule,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.tts.preview_gift_rule(rule).await;
    Ok(())
}

/// Test phrase from the TTS page — bypasses `read_*` modes and
/// cooldowns, still obeys mute/filters.
#[tauri::command]
pub async fn tts_say(
    text: String,
    voice: Option<String>,
    style: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if text.trim().is_empty() {
        return Err("пустая фраза".into());
    }
    state.tts.speak_rule("streamer".into(), text, voice, style);
    Ok(())
}

/// Mute/unmute (§6.3) — muting kills the running synthesis and drains
/// the queue instantly. Also emits `tts-muted` for the UI.
#[tauri::command]
pub async fn tts_set_muted(
    muted: bool,
    state: State<'_, AppState>,
    app: tauri::AppHandle,
) -> Result<(), String> {
    state.tts.set_muted(muted);
    let _ = app.emit("tts-muted", muted);
    Ok(())
}

/// Current mute flag — the hotkey path flips it without a command.
#[tauri::command]
pub async fn get_tts_muted(state: State<'_, AppState>) -> Result<bool, String> {
    Ok(state.tts.is_muted())
}

/// Статус движка Piper: установлен ли бинарник и сколько моделей на диске.
#[derive(serde::Serialize)]
pub struct PiperStatus {
    pub installed: bool,
    pub downloaded_voices: usize,
}

#[tauri::command]
pub async fn piper_status(state: State<'_, AppState>) -> Result<PiperStatus, String> {
    let p = state.tts.piper();
    Ok(PiperStatus {
        installed: p.installed(),
        downloaded_voices: p.downloaded_count(),
    })
}

/// Качает и распаковывает piper.exe (~22 МБ) в `<app-data>/piper`.
#[tauri::command]
pub async fn piper_setup(state: State<'_, AppState>) -> Result<(), String> {
    state.tts.piper().install().await
}

/// Качает одну модель голоса (.onnx + .json) из каталога Piper.
#[tauri::command]
pub async fn piper_voice_download(id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.tts.piper().download_voice(&id).await
}

/// Качает комьюнити-модель по прямой ссылке на .onnx — голоса
/// персонажей и любые другие Piper-модели с Hugging Face/GitHub.
#[tauri::command]
pub async fn piper_voice_install_url(
    url: String,
    state: State<'_, AppState>,
) -> Result<String, String> {
    state.tts.piper().install_from_url(&url).await
}

/// Удаляет скачанную модель голоса с диска.
#[tauri::command]
pub async fn piper_voice_delete(id: String, state: State<'_, AppState>) -> Result<(), String> {
    state.tts.piper().delete_voice(&id)
}

/// Открывает папку с моделями голосов — туда можно закидывать
/// *.onnx + *.onnx.json скачанные вручную, они подхватятся сами.
#[tauri::command]
pub async fn piper_voices_open_dir(state: State<'_, AppState>) -> Result<(), String> {
    let dir = state.tts.piper().voices_dir_path();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    let r = std::process::Command::new("explorer").arg(&dir).spawn();
    #[cfg(not(windows))]
    let r = std::process::Command::new("open").arg(&dir).spawn();
    r.map(|_| ()).map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// RVC voice-conversion server (tools/rvc-server)
// ---------------------------------------------------------------------------

/// Статус локального голосового сервера: запущен ли, какие модели и
/// спикеры видит, и ошибка инициализации, если она случилась.
#[derive(serde::Serialize)]
pub struct RvcStatus {
    pub running: bool,
    pub models: Vec<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub error: Option<String>,
    /// Последняя ошибка синтеза/проигрывания — чтобы «тишина» в UI
    /// показывалась с причиной, а не молча.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub tts_error: Option<String>,
}

#[tauri::command]
pub async fn rvc_status(state: State<'_, AppState>) -> Result<RvcStatus, String> {
    let health = crate::tts::voice_server_health().await;
    Ok(RvcStatus {
        running: !health.models.is_empty() || !health.speakers.is_empty(),
        models: health.models,
        error: health.error,
        tts_error: state.tts.last_error(),
    })
}

// ---------------------------------------------------------------------------
// EFIR-таймер (node-движок)
// ---------------------------------------------------------------------------

/// Статус + URL виджетов для фронта. `state` — снапшот движка (или null,
/// когда процесс ещё не поднялся).
#[tauri::command]
pub async fn efir_node_state(state: State<'_, AppState>) -> Result<Value, String> {
    let port = state.efir_node.port();
    let snap = if port != 0 {
        state.efir_node.proxy_get("/api/state").await.ok()
    } else {
        None
    };
    let key = state.efir_node.token();
    // panel/remote мутируют движок — им нужен ?key= в URL (fetch-обёртка
    // страницы подставит его во все /api/-запросы). Виджеты read-only.
    let page = |name: &str| {
        (port != 0).then(|| {
            if name.starts_with("panel") || name.starts_with("remote") {
                format!("http://127.0.0.1:{port}/{name}?key={key}")
            } else {
                format!("http://127.0.0.1:{port}/{name}")
            }
        })
    };
    let fail_streak = state
        .efir_node
        .fail_streak
        .load(std::sync::atomic::Ordering::Relaxed);
    let last_error = state
        .efir_node
        .last_error
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    Ok(json!({
        "running": port != 0,
        "port": port,
        "failStreak": fail_streak,
        "lastError": last_error,
        "state": snap.and_then(|v| v["state"].clone().into()),
        "urls": {
            "timer": page("timer.html"),
            "roll": page("roll.html"),
            "stats": page("stats.html"),
            "panel": page("panel.html"),
            "remote": page("remote.html"),
        },
    }))
}

/// Прокси действий пульта: start/pause/set_time/add_time/spin/card/gift/…
#[tauri::command]
pub async fn efir_node_action(
    action: Value,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.efir_node.post_action(action).await
}

// ---------------------------------------------------------------------------
// Лавка слов (word-game node)
// ---------------------------------------------------------------------------

/// Статус + URL страниц игры для фронта. panel/remote мутируют движок —
/// им нужен ?key= (server.js инжектит fetch-обёртку в HTML). Игра и
/// виджеты read-only по SSE — ключа не требуют.
#[tauri::command]
pub async fn word_game_state(state: State<'_, AppState>) -> Result<Value, String> {
    let port = state.word_game.port();
    let snap = if port != 0 {
        state.word_game.proxy_get("/api/state").await.ok()
    } else {
        None
    };
    let key = state.word_game.token();
    let page = |name: &str| {
        (port != 0).then(|| {
            if name.starts_with("panel") || name.starts_with("remote") {
                format!("http://127.0.0.1:{port}/{name}?key={key}")
            } else {
                format!("http://127.0.0.1:{port}/{name}")
            }
        })
    };
    let fail_streak = state
        .word_game
        .fail_streak
        .load(std::sync::atomic::Ordering::Relaxed);
    let last_error = state
        .word_game
        .last_error
        .lock()
        .map(|g| g.clone())
        .unwrap_or_default();
    Ok(json!({
        "running": port != 0,
        "port": port,
        "failStreak": fail_streak,
        "lastError": last_error,
        "state": snap.and_then(|v| v["state"].clone().into()),
        "urls": {
            "game": page("game.html"),
            "panel": page("panel.html"),
            "remote": page("remote.html"),
            "widgets": page("widgets.html"),
            "leaders": page("leaders.html"),
            "map": page("map.html"),
        },
    }))
}

/// Прокси действий пульта игры (next/pack/mode/hint/…).
#[tauri::command]
pub async fn word_game_action(
    action: Value,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.word_game.post_action(action).await
}

/// Открыть окно лавки слов (сцена/пульт/панель/рейтинг/карта) — как окна
/// EFIR-таймера: External-URL на node-сервер игры, повторное открытие
/// фокусирует существующее. Мутирующие страницы (panel/remote) получают
/// ?key= — server.js сам дописывает ключ в их fetch-вызовы.
#[tauri::command]
pub async fn open_wordgame_window(
    kind: String,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let port = state.word_game.port();
    if port == 0 {
        return Err("движок игры ещё не запустился — подождите пару секунд".into());
    }
    let key = state.word_game.token();
    let (label, file, title, w, h, need_key) = match kind.as_str() {
        // Интерфейс сцены свёрстан под 1600x900 и масштабируется (fitUI).
        "game" => ("wordgame-scene", "game.html", "Лавка слов — Игра", 960.0, 540.0, false),
        "panel" => ("wordgame-panel", "panel.html", "Лавка слов — Настройки", 1150.0, 900.0, true),
        "remote" => ("wordgame-remote", "remote.html", "Лавка слов — Пульт", 480.0, 860.0, true),
        "leaders" => ("wordgame-leaders", "leaders.html", "Лавка слов — Рейтинг", 540.0, 760.0, false),
        "map" => ("wordgame-map", "map.html", "Лавка слов — Карта", 1100.0, 760.0, false),
        "widgets" => ("wordgame-widgets", "widgets.html", "Лавка слов — Виджеты", 900.0, 800.0, false),
        _ => return Err(format!("unknown wordgame window: {kind}")),
    };
    let qs = if need_key { format!("?key={key}") } else { String::new() };
    let url: tauri::Url = format!("http://127.0.0.1:{port}/{file}{qs}")
        .parse()
        .map_err(|_| "bad wordgame url".to_string())?;
    if let Some(win) = app.get_webview_window(label) {
        let js = format!("location.href = {}", serde_json::json!(url.as_str()));
        let _ = win.eval(&js);
        let _ = win.set_focus();
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::External(url))
        .title(title)
        .inner_size(w, h)
        .decorations(true)
        .always_on_top(kind == "game")
        .resizable(true)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Закрыть окно лавки слов (no-op если не открыто).
#[tauri::command]
pub async fn close_wordgame_window(kind: String, app: AppHandle) -> Result<(), String> {
    let label = match kind.as_str() {
        "game" => "wordgame-scene",
        "panel" => "wordgame-panel",
        "remote" => "wordgame-remote",
        "leaders" => "wordgame-leaders",
        "map" => "wordgame-map",
        "widgets" => "wordgame-widgets",
        _ => return Err(format!("unknown wordgame window: {kind}")),
    };
    if let Some(win) = app.get_webview_window(label) {
        win.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// GET-прокси api-путей игры (/api/state, /api/rating, /api/gifts…).
#[tauri::command]
pub async fn word_game_get(path: String, state: State<'_, AppState>) -> Result<Value, String> {
    if !path.starts_with("/api/") {
        return Err("only /api/* paths".into());
    }
    state.word_game.proxy_get(&path).await
}

/// GET-прокси произвольного api-пути движка (/api/config, /api/gifts…).
#[tauri::command]
pub async fn efir_node_get(path: String, state: State<'_, AppState>) -> Result<Value, String> {
    if !path.starts_with("/api/") {
        return Err("only /api/* paths".into());
    }
    state.efir_node.proxy_get(&path).await
}

/// POST /api/config — замена конфига целиком (импорт EFIR-экспорта).
#[tauri::command]
pub async fn efir_node_set_config(
    cfg: Value,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let Some(base) = state.efir_node.base_url() else {
        return Err("efir-timer не запущен".into());
    };
    let res = reqwest::Client::new()
        .post(format!("{base}/api/config?key={}", state.efir_node.token()))
        .json(&json!({ "cfg": cfg }))
        .timeout(std::time::Duration::from_secs(5))
        .send()
        .await
        .map_err(|e| e.to_string())?;
    if !res.status().is_success() {
        return Err(format!("config push: {}", res.status()));
    }
    Ok(())
}

// ---------------------------------------------------------------------------
// Media library (§4.1)
// ---------------------------------------------------------------------------

/// All indexed media items (files live in `<app-data>/media/`).
#[tauri::command]
pub async fn media_list(
    state: State<'_, AppState>,
) -> Result<Vec<crate::types::MediaItem>, String> {
    Ok(state.settings.lock().await.data.media.clone())
}

/// Imports a file into the media library (magic-byte sniffed, §4.1
/// limits enforced). `path` comes from the tauri dialog plugin.
#[tauri::command]
pub async fn media_import(
    path: String,
    state: State<'_, AppState>,
) -> Result<crate::types::MediaItem, String> {
    let dir = crate::media::media_dir(&state.data_dir);
    let mut s = state.settings.lock().await;
    let used: u64 = s.data.media.iter().map(|m| m.size).sum();
    let item = crate::media::import(&dir, std::path::Path::new(&path), "", used).await?;
    s.data.media.push(item.clone());
    let _ = s.save();
    Ok(item)
}

/// Deletes a media item — refused while any rule still references it
/// (returns the list of referencing rules).
#[tauri::command]
pub async fn media_delete(id: String, state: State<'_, AppState>) -> Result<(), String> {
    let mut s = state.settings.lock().await;
    let refs = crate::media::usages(&id, &s.data);
    if !refs.is_empty() {
        return Err(format!(
            "файл используется правилами — уберите его оттуда:\n{}",
            refs.join("\n")
        ));
    }
    let Some(pos) = s.data.media.iter().position(|m| m.id == id) else {
        return Err("медиа не найдено".into());
    };
    let item = s.data.media.remove(pos);
    let _ = s.save();
    let dir = crate::media::media_dir(&state.data_dir);
    let _ = crate::media::delete(&dir, &item).await;
    Ok(())
}

/// Renames a media item (display name only).
#[tauri::command]
pub async fn media_rename(
    id: String,
    name: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let name = name.trim().to_string();
    if name.is_empty() {
        return Err("имя пустое".into());
    }
    let mut s = state.settings.lock().await;
    let Some(m) = s.data.media.iter_mut().find(|m| m.id == id) else {
        return Err("медиа не найдено".into());
    };
    m.name = name;
    let _ = s.save();
    Ok(())
}

/// Pins the overlay server to a fixed port (§5.4). `0` = OS-assigned.
/// The server binds at startup only, so the change applies on the next
/// launch — the UI warns accordingly.
#[tauri::command]
pub async fn set_overlay_port(port: u16, state: State<'_, AppState>) -> Result<(), String> {
    if port != 0 && port < 1024 {
        return Err("Порт должен быть 0 (авто) или ≥1024".into());
    }
    let mut s = state.settings.lock().await;
    s.data.overlay_port = port;
    let _ = s.save();
    Ok(())
}

/// Rotates the overlay access token — every `/overlay*` URL changes and
/// previously copied Browser Source URLs stop working (§5.4). The new
/// value is pushed into the overlay server's shared cell too — without
/// that the server would keep accepting the OLD token (and reject the
/// new one the UI already shows).
#[tauri::command]
pub async fn rotate_overlay_token(state: State<'_, AppState>) -> Result<(), String> {
    // Same 64-hex shape `SettingsStore::load` generates on first launch.
    let new_token = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let new_write = format!(
        "{}{}",
        uuid::Uuid::new_v4().simple(),
        uuid::Uuid::new_v4().simple()
    );
    let mut s = state.settings.lock().await;
    s.data.overlay_token = new_token.clone();
    s.data.overlay_write_token = new_write.clone();
    let _ = s.save();
    if let Ok(mut t) = state.overlay_token.write() {
        *t = new_token;
    }
    if let Ok(mut t) = state.overlay_write_token.write() {
        *t = new_write;
    }
    Ok(())
}

/// Overlay pages that may be hosted in a capture window — kept in sync
/// with the routes in `overlay.rs`. Whitelisting prevents the command
/// from opening arbitrary local URLs in a privileged webview. Game
/// pages (`overlay/game/<id>`) are resolved dynamically against the
/// game registry — a folder pack is whitelisted the moment it exists.
const OVERLAY_WINDOW_PAGES: &[&str] = &[
    "overlay",
    "overlay/alerts",
    "overlay/preset",
    "overlay/spinner",
    "overlay/tts",
    "overlay/progress",
    "overlay/leaderboard",
    "overlay/goals",
    "overlay/timer",
];

/// Capture-window whitelist: the static pages above plus any
/// `overlay/game/<id>` known to the merged registry (compiled-in or
/// folder pack).
fn overlay_page_known(page: &str, data_dir: &std::path::Path) -> bool {
    if OVERLAY_WINDOW_PAGES.contains(&page) {
        return true;
    }
    match page.strip_prefix("overlay/game/") {
        // Remote link-packs register in the catalogue but have no
        // overlay page — no capture window for them.
        Some(id) => crate::game_packs::find(id, data_dir)
            .map(|p| !p.is_remote())
            .unwrap_or(false),
        None => false,
    }
}

/// Opens (or focuses) a transparent always-on-top window hosting one of
/// the local overlay pages. TikTok LIVE Studio has no Browser Source —
/// the streamer captures THIS window via Window/Game capture. `chroma`
/// requests a solid magenta background inside the page (`?bg=ff00ff`)
/// for chroma-key filters instead of real transparency.
#[tauri::command]
pub async fn open_overlay_window(
    page: String,
    chroma: bool,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if !overlay_page_known(&page, &state.data_dir) {
        return Err("UNKNOWN_OVERLAY_PAGE".into());
    }
    let port = (*state.overlay_port.lock().await)
        .ok_or("Оверлей-сервер не запущен — см. ошибку сервиса")?;
    let token = state
        .overlay_token
        .read()
        .map(|t| t.clone())
        .unwrap_or_default();
    // Capture windows are opened by the launcher itself — they get the
    // write-scope token so Escape→/overlay-close and game report/TTS
    // work. OBS browser-source URLs never carry `w` (§P0.6).
    let wtoken = state
        .overlay_write_token
        .read()
        .map(|t| t.clone())
        .unwrap_or_default();
    let label = format!("overlay-{}", page.replace('/', "-"));
    let mut url = format!("http://127.0.0.1:{port}/{page}?t={token}&w={wtoken}");
    // Окно захвата идёт на стрим — весь служебный UI (шестерёнка
    // настроек и т.п.) обязан быть скрыт. Настройка — через редактор
    // в самом лаунчере или предпросмотр без clean.
    url.push_str("&clean=1");
    if chroma {
        url.push_str("&bg=ff00ff");
    }
    // §12.1 free-tier watermark: enforced server-side so the flag can't
    // be stripped by hand-editing the capture URL. A plan that gates
    // games (allow-list smaller than the catalogue) gets `wm=1`.
    if let Some(id) = page.strip_prefix("overlay/game/") {
        let ent = state.usage.entitlements().await;
        let allowed = crate::builtin_games::allowed_games(&ent, &state.data_dir);
        if !allowed.iter().any(|g| g == id) {
            return Err("SUBSCRIPTION_REQUIRED".into());
        }
        if allowed.len() < crate::builtin_games::registry(&state.data_dir).len() {
            url.push_str("&wm=1");
        }
    }
    if let Some(w) = app.get_webview_window(&label) {
        // Re-opening a live window: navigate to the freshest URL (token
        // or chroma mode may have changed since it was created), keep its
        // geometry and focus it.
        let js = format!("location.href = {}", serde_json::json!(url));
        let _ = w.eval(&js);
        let _ = w.set_focus();
        return Ok(());
    }
    let url = url.parse::<tauri::Url>().map_err(|e| e.to_string())?;
    // Capture windows are frameless/always-on-top — Escape is the only
    // in-window way out. The page is served by our own overlay server,
    // so a same-origin fetch to /overlay-close (token taken from the
    // page URL) closes the window without needing Tauri IPC.
    const ESC_CLOSE: &str = concat!(
        "window.addEventListener('keydown',function(e){",
        "if(e.key==='Escape'){",
        "var w=new URLSearchParams(location.search).get('w')||'';",
        "fetch('/overlay-close?page='+encodeURIComponent(location.pathname.slice(1))+'&w='+w);",
        "}});"
    );
    // Game pages declare their capture size in `game.json`
    // (`window.w`/`window.h`, e.g. Патрик 405×720 9:16); the compiled
    // default is 420×640.
    let (win_w, win_h) = page
        .strip_prefix("overlay/game/")
        .map(|id| crate::game_packs::window_size(id, &state.data_dir))
        .unwrap_or((420.0, 640.0));
    tauri::WebviewWindowBuilder::new(&app, &label, tauri::WebviewUrl::External(url))
        .initialization_script(ESC_CLOSE)
        .title(format!("chlauncher — {page}"))
        .inner_size(win_w, win_h)
        .resizable(true)
        .decorations(false)
        .transparent(!chroma)
        .always_on_top(true)
        .skip_taskbar(true)
        .disable_drag_drop_handler()
        .visible(true)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Closes a capture window previously opened by `open_overlay_window`.
#[tauri::command]
pub async fn close_overlay_window(page: String, app: AppHandle) -> Result<(), String> {
    // Closing is harmless for unknown pages (the label simply won't
    // exist) — allow any `overlay/game/<id>` without a registry lookup
    // so pack windows stay closable even if the folder is removed
    // mid-session.
    if !OVERLAY_WINDOW_PAGES.contains(&page.as_str()) && !page.starts_with("overlay/game/") {
        return Err("UNKNOWN_OVERLAY_PAGE".into());
    }
    let label = format!("overlay-{}", page.replace('/', "-"));
    if let Some(w) = app.get_webview_window(&label) {
        let _ = w.close();
    }
    Ok(())
}

/// Stream goals: live progress (`goals`) + the stored definitions
/// (`defs`) the editor round-trips.
#[tauri::command]
pub async fn get_goals(state: State<'_, AppState>) -> Result<Value, String> {
    let defs = state.settings.lock().await.data.goals.clone();
    Ok(json!({
        "goals": state.goals.snapshot().await,
        "defs": defs,
    }))
}

/// Replaces the whole goal list (UI edits locally then saves). Caps at
/// 20 goals — enough bars for one stream, keeps the overlay readable.
#[tauri::command]
pub async fn save_goals(
    mut goals: Vec<crate::types::StreamGoal>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if goals.len() > 20 {
        return Err("Не больше 20 целей".into());
    }
    for g in goals.iter_mut() {
        g.label = g.label.trim().chars().take(80).collect();
        if g.id.is_empty() {
            g.id = uuid::Uuid::new_v4().to_string();
        }
        g.target = g.target.clamp(0, 1_000_000_000);
    }
    let mut s = state.settings.lock().await;
    s.data.goals = goals;
    s.save().map_err(|e| e.to_string())?;
    Ok(())
}

/// Список правил анимаций для редактора на странице Виджетов.
#[tauri::command]
pub async fn get_anim_rules(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!({ "rules": state.settings.lock().await.data.anims }))
}

/// Replaces the whole animation-rule list (UI edits locally then saves).
/// Caps at 50 rules — оверлей гоняет их по каждому событию подарка.
#[tauri::command]
pub async fn save_anim_rules(
    mut rules: Vec<crate::types::AnimRule>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if rules.len() > 50 {
        return Err("Не больше 50 правил".into());
    }
    for r in rules.iter_mut() {
        r.label = r.label.trim().chars().take(60).collect();
        r.gift_name = r.gift_name.trim().chars().take(80).collect();
        if r.id.is_empty() {
            r.id = uuid::Uuid::new_v4().to_string();
        }
        if !matches!(r.mode.as_str(), "each" | "series") {
            r.mode = "series".into();
        }
        r.start_ms = r.start_ms.min(600_000);
        r.end_ms = r.end_ms.min(600_000);
        r.duration_ms = r.duration_ms.min(120_000);
        r.cooldown_ms = r.cooldown_ms.min(3_600_000);
        r.volume = r.volume.clamp(0.0, 1.0);
        r.scale = r.scale.clamp(0.2, 3.0);
    }
    let mut s = state.settings.lock().await;
    s.data.anims = rules;
    s.save().map_err(|e| e.to_string())?;
    Ok(())
}

/// Zeroes all goal counters and re-arms completed goals («новый стрим»).
#[tauri::command]
pub async fn reset_goals(state: State<'_, AppState>) -> Result<(), String> {
    state.goals.reset().await;
    Ok(())
}

/// Starts a chat poll — viewers vote by typing the option number.
/// Replaces any poll already running (its votes are discarded).
#[tauri::command]
pub async fn poll_start(
    cfg: crate::polls::PollConfig,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state.polls.start(cfg).await
}

/// Ends the running poll: announces the winner and injects the poll
/// event into the ingest pipeline.
#[tauri::command]
pub async fn poll_stop(state: State<'_, AppState>) -> Result<(), String> {
    state.polls.stop().await
}

/// Live poll status for the UI card (running/options/counts/timer).
#[tauri::command]
pub async fn poll_status(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!(state.polls.status().await))
}

/// Starts (or restarts) the subathon countdown for N seconds.
#[tauri::command]
pub async fn subathon_start(dur_s: u64, state: State<'_, AppState>) -> Result<(), String> {
    state.subathon.start(dur_s).await;
    Ok(())
}

/// Stops the countdown without firing the end alert.
#[tauri::command]
pub async fn subathon_stop(state: State<'_, AppState>) -> Result<(), String> {
    state.subathon.stop().await;
    Ok(())
}

/// Freezes the countdown — events still add time while paused.
#[tauri::command]
pub async fn subathon_pause(state: State<'_, AppState>) -> Result<bool, String> {
    Ok(state.subathon.pause().await)
}

/// Resumes a frozen countdown.
#[tauri::command]
pub async fn subathon_resume(state: State<'_, AppState>) -> Result<bool, String> {
    Ok(state.subathon.resume().await)
}

/// Live subathon status (remaining/added seconds + rates).
#[tauri::command]
pub async fn subathon_status(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!(state.subathon.status().await))
}

/// Saves the subathon rate knobs (sec/coin, sec/sub, cap).
#[tauri::command]
pub async fn save_subathon_cfg(
    cfg: crate::types::SubathonCfg,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut s = state.settings.lock().await;
    s.data.subathon = cfg;
    s.save().map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// EFIR-style timer — engine control + config (see efirtimer.rs).
// ---------------------------------------------------------------------------

/// Starts (or restarts) the EFIR timer for `dur_s` seconds.
#[tauri::command]
pub async fn efirtimer_start(dur_s: i64, state: State<'_, AppState>) -> Result<(), String> {
    state.efirtimer.start(dur_s).await;
    Ok(())
}

/// Stops the timer and clears queues/effects.
#[tauri::command]
pub async fn efirtimer_stop(state: State<'_, AppState>) -> Result<(), String> {
    state.efirtimer.stop().await;
    Ok(())
}

/// Pauses the countdown (events still add time).
#[tauri::command]
pub async fn efirtimer_pause(state: State<'_, AppState>) -> Result<bool, String> {
    Ok(state.efirtimer.pause().await)
}

/// Resumes a paused countdown.
#[tauri::command]
pub async fn efirtimer_resume(state: State<'_, AppState>) -> Result<bool, String> {
    Ok(state.efirtimer.resume().await)
}

/// Live snapshot `{state, cfg}` for the page + widget debug.
#[tauri::command]
pub async fn efirtimer_status(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(state.efirtimer.snapshot().await)
}

/// Saves the whole EFIR config (triggers, roulettes, styles, sounds).
#[tauri::command]
pub async fn save_efirtimer_cfg(
    cfg: crate::types::EfirTimerCfg,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut s = state.settings.lock().await;
    s.data.efirtimer = cfg.clone();
    s.save().map_err(|e| e.to_string())?;
    // Push the new cfg to connected widgets immediately.
    let _ = state.efirtimer.push_settings(cfg).await;
    Ok(())
}

/// Импорт экспортированного конфига платного EFIR TIMER — принимает
/// JSON строкой, конвертирует в наш `EfirTimerCfg`, сохраняет и пушит
/// виджетам. Возвращает итоговый cfg для немедленного обновления UI.
#[tauri::command]
pub async fn efirtimer_import(
    json: String,
    state: State<'_, AppState>,
) -> Result<crate::types::EfirTimerCfg, String> {
    let cfg = crate::efirtimer::import_efir_export(&json)?;
    let mut s = state.settings.lock().await;
    s.data.efirtimer = cfg.clone();
    s.save().map_err(|e| e.to_string())?;
    drop(s);
    let _ = state.efirtimer.push_settings(cfg.clone()).await;
    Ok(cfg)
}

/// Ручной выбор карты с Пульта — «ход судьбы» (cards-рулетка ждёт
/// цифру; стример может выбрать за донатера, index 0-based).
#[tauri::command]
pub async fn efirtimer_card_pick(index: usize, state: State<'_, AppState>) -> Result<bool, String> {
    Ok(state.efirtimer.manual_card_pick(index).await)
}

/// Пульт: `add|sub|set` seconds or `freeze|unfreeze|reverse|ruiner|
/// save` — and `spin` a wheel by id (`roulette_id`).
#[tauri::command]
pub async fn efirtimer_manual(
    action: String,
    secs: Option<i64>,
    roulette_id: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let t = &state.efirtimer;
    match action.as_str() {
        "add" => t.manual_add(secs.unwrap_or(60)).await,
        "sub" => t.manual_sub(secs.unwrap_or(60)).await,
        "set" => t.manual_set(secs.unwrap_or(0)).await,
        "freeze" => t.manual_freeze().await,
        "unfreeze" => t.manual_unfreeze().await,
        "reverse" => t.manual_reverse().await,
        "ruiner" => t.manual_ruiner().await,
        "save" => t.manual_save().await,
        "spin" => {
            t.manual_spin(roulette_id.as_deref().unwrap_or("")).await;
        }
        other => return Err(format!("unknown efirtimer action: {other}")),
    }
    Ok(())
}

/// Opens a detached always-on-top transparent window with one of the
/// EFIR widgets — the streamer drags it anywhere and it floats above
/// the game/preview, mirroring the TIMER app's VREMYA/ROLL/STATS exes.
/// Re-opening the same kind focuses the existing window.
#[tauri::command]
pub async fn open_timer_window(
    kind: String,
    chroma: Option<bool>,
    app: AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let use_chroma = chroma.unwrap_or(false);
    // Все окна — с системной рамкой: перетаскивание и сворачивание работают
    // штатно (на внешних URL __TAURI__ не инжектится — своего драга нет).
    let (label, file, title, w, h, transparent) = match kind.as_str() {
        "timer" => (
            "efir-timer",
            "efirtimer.html",
            "EFIR — Таймер",
            1000.0,
            560.0,
            !use_chroma,
        ),
        "roll" => (
            "efir-roll",
            "efirroll.html",
            "EFIR — Рулетка",
            1200.0,
            420.0,
            true,
        ),
        "stats" => (
            "efir-stats",
            "efirstats.html",
            "EFIR — Статистика",
            700.0,
            420.0,
            true,
        ),
        "pult" => (
            "efir-pult",
            "efirpult.html",
            "Пульт управления",
            460.0,
            860.0,
            false,
        ),
        _ => return Err(format!("unknown timer window: {kind}")),
    };
    let port = state
        .overlay_port
        .lock()
        .await
        .ok_or_else(|| "overlay server not bound".to_string())?;
    let token = state
        .overlay_token
        .read()
        .map_err(|_| "token lock".to_string())?
        .clone();
    // Only the control surface (пульт → POST /timer/cmd) needs the
    // write-scope token; display widgets stay read-only (§P0.6).
    let mut qs = format!("t={token}");
    if kind == "pult" {
        let w = state
            .overlay_write_token
            .read()
            .map_err(|_| "token lock".to_string())?
            .clone();
        qs.push_str(&format!("&w={w}"));
    }
    if use_chroma {
        qs.push_str("&bg=ff00ff");
    }
    let url: tauri::Url = format!("http://127.0.0.1:{port}/widgets/{file}?{qs}")
        .parse()
        .map_err(|_| "bad widget url".to_string())?;
    if let Some(win) = app.get_webview_window(label) {
        let js = format!("location.href = {}", serde_json::json!(url.as_str()));
        let _ = win.eval(&js);
        let _ = win.set_focus();
        return Ok(());
    }
    tauri::WebviewWindowBuilder::new(&app, label, tauri::WebviewUrl::External(url))
        .title(title)
        .inner_size(w, h)
        .transparent(transparent)
        .decorations(true)
        .always_on_top(true)
        .resizable(true)
        .build()
        .map_err(|e| e.to_string())?;
    Ok(())
}

/// Closes one of the detached EFIR widget windows (no-op when absent).
#[tauri::command]
pub async fn close_timer_window(kind: String, app: AppHandle) -> Result<(), String> {
    let label = match kind.as_str() {
        "timer" => "efir-timer",
        "roll" => "efir-roll",
        "stats" => "efir-stats",
        "pult" => "efir-pult",
        _ => return Err(format!("unknown timer window: {kind}")),
    };
    if let Some(win) = app.get_webview_window(label) {
        win.close().map_err(|e| e.to_string())?;
    }
    Ok(())
}

/// Pulls the next viewer from the queue - announces them and injects
/// the queue event into the ingest pipeline.
#[tauri::command]
pub async fn queue_next(state: State<'_, AppState>) -> Result<Value, String> {
    let user = state.queue.next().await?;
    Ok(json!({ "user": user }))
}

/// Queue snapshot (open flag + ordered viewers + last called).
#[tauri::command]
pub async fn queue_status(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!(state.queue.status().await))
}

/// Opens or closes join-commands.
#[tauri::command]
pub async fn queue_set_open(open: bool, state: State<'_, AppState>) -> Result<(), String> {
    state.queue.set_open(open).await;
    Ok(())
}

/// Empties the queue.
#[tauri::command]
pub async fn queue_clear(state: State<'_, AppState>) -> Result<(), String> {
    state.queue.clear().await;
    Ok(())
}

/// Live hype-meter status (coins in window + 0-100 level).
#[tauri::command]
pub async fn hype_status(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!(state.hype.status().await))
}

/// Saves the hype-meter knobs (window seconds + 100% target).
#[tauri::command]
pub async fn save_hype_cfg(
    cfg: crate::types::HypeCfg,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut s = state.settings.lock().await;
    s.data.hype = cfg;
    s.save().map_err(|e| e.to_string())
}

/// Timed auto-events list (id/label/interval/enabled).
#[tauri::command]
pub async fn get_timed_events(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!(state.settings.lock().await.data.timed_events))
}

/// Replaces the timed-event list (UI edits locally then saves).
#[tauri::command]
pub async fn save_timed_events(
    mut events: Vec<crate::types::TimedEvent>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if events.len() > 20 {
        return Err("Не больше 20 автособытий".into());
    }
    for e in events.iter_mut() {
        e.label = e.label.trim().chars().take(120).collect();
        if e.id.is_empty() {
            e.id = uuid::Uuid::new_v4().to_string();
        }
        e.interval_min = e.interval_min.clamp(1, 24 * 60);
    }
    let mut s = state.settings.lock().await;
    s.data.timed_events = events;
    s.save().map_err(|e| e.to_string())
}

/// Top-N viewers by points balance (leaderboard in the card).
#[tauri::command]
pub async fn points_top(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!(state.points.top(50).await))
}

/// One viewer's balance.
#[tauri::command]
pub async fn points_balance(user: String, state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!({ "points": state.points.balance(&user).await }))
}

/// Admin adjust: +N grants, -N takes (floored at 0).
#[tauri::command]
pub async fn points_adjust(
    user: String,
    delta: i64,
    state: State<'_, AppState>,
) -> Result<(), String> {
    state
        .points
        .adjust(&user, delta.clamp(-1_000_000, 1_000_000))
        .await;
    Ok(())
}

/// Current earn-rate knobs (for the card's initial render).
#[tauri::command]
pub async fn get_points_cfg(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!(state.settings.lock().await.data.points))
}

/// Saves the earn-rate knobs (per_comment/per_coin/sub/follow).
#[tauri::command]
pub async fn save_points_cfg(
    cfg: crate::types::PointsCfg,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut s = state.settings.lock().await;
    s.data.points = cfg;
    s.save().map_err(|e| e.to_string())
}

/// Soundboard: plays a media-library sound through the alerts overlay —
/// the capture window makes it audible on stream (LIVE Studio/OBS).
#[tauri::command]
pub async fn soundboard_play(id: String, state: State<'_, AppState>) -> Result<(), String> {
    if id.len() != 32
        || !id
            .chars()
            .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_uppercase())
    {
        return Err("Некорректный id медиа".into());
    }
    let item = state
        .settings
        .lock()
        .await
        .data
        .media
        .iter()
        .find(|m| m.id == id)
        .cloned()
        .ok_or_else(|| "Файл не найден".to_string())?;
    if item.kind != "audio" {
        return Err("Саундборд играет только аудиофайлы".into());
    }
    let _ = state.overlay_tx.send(OverlayFrame::Alert {
        id: format!("sb-{id}-{}", crate::types::now_ms()),
        text: item.name,
        duration_ms: 1500,
        sound: Some(FrameSound {
            url: format!("/media/{id}"),
            volume: 1.0,
        }),
        media: None,
        position: "top".into(),
        style: "soundboard".into(),
        user: String::new(),
    });
    Ok(())
}

/// `!buy` shop items list.
#[tauri::command]
pub async fn get_shop_items(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(json!(state.settings.lock().await.data.shop_items))
}

/// Replaces the shop list (UI edits locally then saves).
#[tauri::command]
pub async fn save_shop_items(
    mut items: Vec<crate::types::ShopItem>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    if items.len() > 50 {
        return Err("Не больше 50 товаров".into());
    }
    for i in items.iter_mut() {
        i.name = i.name.trim().chars().take(40).collect();
        i.hint = i.hint.trim().chars().take(120).collect();
        if i.id.is_empty() {
            i.id = uuid::Uuid::new_v4().to_string();
        }
        i.price = i.price.min(1_000_000_000);
    }
    let mut s = state.settings.lock().await;
    s.data.shop_items = items;
    s.save().map_err(|e| e.to_string())
}

/// Toggles streamer mode (masks personal data in the UI).
#[tauri::command]
pub async fn set_streamer_mode(enabled: bool, state: State<'_, AppState>) -> Result<(), String> {
    let mut s = state.settings.lock().await;
    s.data.streamer_mode = enabled;
    let _ = s.save();
    Ok(())
}

/// Broadcasts a chroma-key toggle to all connected games.
#[tauri::command]
pub async fn set_chroma_key(enabled: bool, state: State<'_, AppState>) -> Result<(), String> {
    state.game_server.broadcast_chroma_key(enabled).await;
    let mut s = state.settings.lock().await;
    s.data.window_options.chroma_key = enabled;
    let _ = s.save();
    Ok(())
}

/// Machine HWID (shown masked in the UI; needed for support).
#[tauri::command]
pub async fn get_hwid(state: State<'_, AppState>) -> Result<String, String> {
    Ok(state.hwid.clone().unwrap_or_default())
}

/// Current backend base URL (shown on the auth screen).
#[tauri::command]
pub async fn get_server_url(state: State<'_, AppState>) -> Result<String, String> {
    Ok(state.api.base())
}

/// Whether this binary honors `set_server_url` — debug builds only, so the
/// auth screen can show the "⚙ Сервер" switcher even in a bundled
/// (import.meta.env.DEV=false) debug package handed to testers.
#[tauri::command]
pub async fn dev_build() -> Result<bool, String> {
    Ok(cfg!(debug_assertions))
}

/// Points the launcher at another backend and persists the choice.
/// Accepts `http(s)://host[:port]`; trailing slashes are stripped.
/// Dev builds only — release binaries pin the prod endpoint at compile
/// time so a settings-file edit can't redirect licensing to a fake server.
#[tauri::command]
pub async fn set_server_url(url: String, state: State<'_, AppState>) -> Result<(), String> {
    #[cfg(not(debug_assertions))]
    {
        let _ = (url, state);
        return Err("Смена сервера доступна только в dev-сборке".into());
    }
    #[cfg(debug_assertions)]
    {
        let u = url.trim().trim_end_matches('/').to_string();
        if !(u.starts_with("http://") || u.starts_with("https://")) {
            return Err("URL должен начинаться с http:// или https://".into());
        }
        state.api.set_base(u.clone());
        let mut s = state.settings.lock().await;
        s.data.server_url = if u == crate::api::DEFAULT_BASE_URL {
            None
        } else {
            Some(u)
        };
        let _ = s.save();
        Ok(())
    }
}

// ---------------------------------------------------------------------------
// HTTP-forward (Roblox/cloud relay)
// ---------------------------------------------------------------------------

/// Saves forward settings; enabling pushes a key registration right away.
#[tauri::command]
pub async fn set_forward_config(
    enabled: bool,
    forward_url: String,
    relay_admin_secret: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let u = forward_url.trim().trim_end_matches('/').to_string();
    if enabled && !u.is_empty() && !(u.starts_with("http://") || u.starts_with("https://")) {
        return Err("forward_url должен начинаться с http:// или https://".into());
    }
    {
        let mut s = state.settings.lock().await;
        s.data.forward.enabled = enabled;
        s.data.forward.forward_url = if u.is_empty() { None } else { Some(u) };
        if !relay_admin_secret.trim().is_empty() {
            s.data.forward.relay_admin_secret = Some(relay_admin_secret.trim().to_string());
        }
        if s.data.forward.stream_key.is_none() {
            s.data.forward.stream_key = Some(format!("sk_{}", uuid::Uuid::new_v4().simple()));
        }
        let _ = s.save();
    }
    if enabled {
        state.forwarder.register_now().await;
    }
    Ok(())
}

/// Generates a fresh stream key (old Roblox-room binds die with it) and
/// re-registers immediately if forwarding is on.
#[tauri::command]
pub async fn regenerate_stream_key(state: State<'_, AppState>) -> Result<String, String> {
    let key = format!("sk_{}", uuid::Uuid::new_v4().simple());
    {
        let mut s = state.settings.lock().await;
        s.data.forward.stream_key = Some(key.clone());
        let _ = s.save();
    }
    state.roblox.reset_room();
    if state.settings.lock().await.data.forward.enabled {
        state.forwarder.register_now().await;
    }
    Ok(key)
}

/// Runtime forwarder counters for the UI (queue/drops/last error).
#[tauri::command]
pub async fn get_forward_status(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(serde_json::to_value(state.forwarder.snapshot().await).unwrap_or_default())
}

/// Saves the Roblox place ID used by `roblox_launch`.
#[tauri::command]
pub async fn set_roblox_place_id(
    place_id: String,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let id = place_id.trim().to_string();
    if !id.is_empty() && !id.chars().all(|c| c.is_ascii_digit()) {
        return Err("Place ID — только цифры".into());
    }
    let mut s = state.settings.lock().await;
    s.data.forward.roblox_place_id = if id.is_empty() { None } else { Some(id) };
    let _ = s.save();
    Ok(())
}

/// RFC-3986 unreserved percent-encoding for the `launchData` deep-link
/// parameter (`{"t":"<ticket>"}` — the ticket itself is hex).
fn encode_launch_data(json: &str) -> String {
    json.bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect()
}

/// Fallback for the official «Steal the Stream» place id
/// (`CHLAUNCHER_ROBLOX_PLACE_ID`, compile- or run-time env). The
/// server-advertised id (`ROBLOX_PLACE_ID` on the backend, rides in the
/// ticket response) is preferred — this exists for dev builds and
/// unreachable servers. Digits only; unset → `None`.
fn official_place_id() -> Option<String> {
    option_env!("CHLAUNCHER_ROBLOX_PLACE_ID")
        .map(String::from)
        .or_else(|| std::env::var("CHLAUNCHER_ROBLOX_PLACE_ID").ok())
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty() && v.chars().all(|c| c.is_ascii_digit()))
}

/// Launches the Roblox client straight into the configured experience via
/// the `roblox://` deep link. While logged in a one-time launch ticket is
/// fetched from the server and carried in `launchData` — the game redeems
/// it for a room credential, so the streamer never types the stream key.
/// Without a session the plain link is opened (manual `!key` fallback).
///
/// Place resolution: a streamer-entered custom id wins (dev/alternate
/// places) → the server-advertised official place → `official_place_id()`.
#[tauri::command]
pub async fn roblox_launch(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let (custom_place, token) = {
        let s = state.settings.lock().await;
        (
            s.data.forward.roblox_place_id.clone(),
            s.data.auth_token.clone(),
        )
    };
    let mut server_place: Option<String> = None;
    let mut url = String::new();
    if let Some(t) = token {
        let v = state
            .api
            .stream_ticket(&t)
            .await
            .map_err(|e| e.to_client_string())?;
        if let Some(ticket) = v["ticket"].as_str() {
            let ld = encode_launch_data(&json!({ "t": ticket }).to_string());
            url = format!("&launchData={ld}");
        }
        server_place = v["place_id"]
            .as_str()
            .map(String::from)
            .filter(|s| !s.is_empty());
    }
    let pack_place = crate::game_packs::find("roblox_sts", &state.data_dir)
        .and_then(|p| p.manifest.launch)
        .and_then(|l| match l.get("place_id") {
            Some(Value::String(s)) if !s.trim().is_empty() => Some(s.trim().to_string()),
            Some(Value::Number(n)) => Some(n.to_string()),
            _ => None,
        });
    let place_id = custom_place
        .or(server_place)
        .or(pack_place)
        .or_else(official_place_id)
        .ok_or("Place ID игры не задан — впишите свой или обновите лаунчер")?;
    url = format!("roblox://experiences/start?placeId={place_id}{url}");
    use tauri_plugin_opener::OpenerExt;
    app.opener()
        .open_url(url, None::<&str>)
        .map_err(|e| format!("не удалось запустить Roblox: {e}"))
}

/// Seeds + activates the `roblox-sts` trigger profile from the
/// steal-the-stream preset (shared by the dev and production «Играть»).
async fn ensure_sts_profile(state: &State<'_, AppState>) -> Result<(), String> {
    use crate::roblox_bridge::{PRESET, PROFILE_SLUG};
    {
        let mut s = state.settings.lock().await;
        if !s.data.trigger_profiles.contains_key(PROFILE_SLUG) {
            let preset = TriggerMapper::find_preset(PRESET, &s.data.trigger_presets)
                .ok_or("пресет steal-the-stream не найден")?;
            s.data.trigger_profiles.insert(
                PROFILE_SLUG.into(),
                TriggerMapper::profile_from_preset(PROFILE_SLUG, &preset),
            );
            let _ = s.save();
        }
    }
    set_active_trigger_profile(PROFILE_SLUG.into(), state.clone()).await
}

/// Server-side relay status (claimed room, Roblox id, queued events).
#[tauri::command]
pub async fn roblox_stream_status(state: State<'_, AppState>) -> Result<Value, String> {
    let token = state
        .settings
        .lock()
        .await
        .data
        .auth_token
        .clone()
        .ok_or("NOT_AUTHENTICATED")?;
    state
        .api
        .stream_status(&token)
        .await
        .map_err(|e| e.to_client_string())
}

/// Makes sure the local `forward.stream_key` copy matches the server:
/// stores the plaintext when the server just minted it, rotates when the
/// server has a hidden key but the launcher has none (lost settings).
#[tauri::command]
pub async fn roblox_stream_key_sync(state: State<'_, AppState>) -> Result<String, String> {
    let token = state
        .settings
        .lock()
        .await
        .data
        .auth_token
        .clone()
        .ok_or("NOT_AUTHENTICATED")?;
    let v = state
        .api
        .stream_key(&token)
        .await
        .map_err(|e| e.to_client_string())?;
    if let Some(key) = v["stream_key"].as_str() {
        let mut s = state.settings.lock().await;
        s.data.forward.stream_key = Some(key.to_string());
        let _ = s.save();
        return Ok(key.to_string());
    }
    // Hidden server-side; the local copy either already matches or is
    // gone — rotate to hand the launcher a usable key again.
    let local = state.settings.lock().await.data.forward.stream_key.clone();
    if let Some(k) = local.filter(|k| !k.is_empty()) {
        return Ok(k);
    }
    let r = state
        .api
        .stream_key_rotate(&token)
        .await
        .map_err(|e| e.to_client_string())?;
    let key = r["stream_key"]
        .as_str()
        .ok_or("сервер не вернул ключ")?
        .to_string();
    let mut s = state.settings.lock().await;
    s.data.forward.stream_key = Some(key.clone());
    let _ = s.save();
    Ok(key)
}

/// Rotates the streamer's Roblox key (invalidating any leaked credential
/// and unbinding the previous Roblox user id / room).
#[tauri::command]
pub async fn roblox_stream_key_rotate(state: State<'_, AppState>) -> Result<String, String> {
    let token = state
        .settings
        .lock()
        .await
        .data
        .auth_token
        .clone()
        .ok_or("NOT_AUTHENTICATED")?;
    let r = state
        .api
        .stream_key_rotate(&token)
        .await
        .map_err(|e| e.to_client_string())?;
    let key = r["stream_key"]
        .as_str()
        .ok_or("сервер не вернул ключ")?
        .to_string();
    {
        let mut s = state.settings.lock().await;
        s.data.forward.stream_key = Some(key.clone());
        let _ = s.save();
    }
    state.roblox.reset_room();
    Ok(key)
}

/// Production «Играть» on the Steal the Stream card: the
/// `steal-the-stream` profile goes on air, HTTP-forward turns on pointed
/// at the licensing server (JWT ingest — no admin secret), a one-time
/// ticket rides the `roblox://` launch and the game self-connects.
#[tauri::command]
pub async fn roblox_play(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    if state.settings.lock().await.data.auth_token.is_none() {
        return Err("Войдите в аккаунт — Roblox запускается по подписке".into());
    }
    ensure_sts_profile(&state).await?;
    {
        let mut s = state.settings.lock().await;
        let f = &mut s.data.forward;
        f.enabled = true;
        if f.forward_url
            .as_deref()
            .map(str::trim)
            .unwrap_or("")
            .is_empty()
        {
            f.forward_url = None; // empty = the licensing server itself
        }
        let _ = s.save();
    }
    // Ticket mint + launch fail hard: a Roblox without the ticket can't
    // redeem and the streamer would wonder why nothing arrives.
    roblox_launch(app, state.clone()).await?;
    roblox_stream_status(state).await
}

/// Errors unless the launcher runs in developer mode (dev build / server-verified admin).
async fn require_dev_mode(state: &AppState) -> Result<(), String> {
    let role = state.usage.cached_response().await.and_then(|r| r.role);
    if crate::roblox_bridge::dev_mode(role.as_deref()) {
        Ok(())
    } else {
        Err("Доступно только в режиме разработчика".into())
    }
}

/// Embedded Roblox bridge status for the library card.
#[tauri::command]
pub async fn roblox_bridge_status(
    state: State<'_, AppState>,
) -> Result<crate::roblox_bridge::BridgeStatus, String> {
    Ok(state.roblox.status().await)
}

/// Starts/stops the embedded bridge and persists the choice (autostart).
/// Starting also mints the stream key if there is none yet.
#[tauri::command]
pub async fn roblox_bridge_set(
    enabled: bool,
    port: Option<u16>,
    state: State<'_, AppState>,
) -> Result<crate::roblox_bridge::BridgeStatus, String> {
    require_dev_mode(&state).await?;
    let port = {
        let mut s = state.settings.lock().await;
        let f = &mut s.data.forward;
        f.local_bridge = enabled;
        if port.is_some() {
            f.local_bridge_port = port.filter(|p| *p != crate::roblox_bridge::DEFAULT_PORT);
        }
        if f.stream_key.is_none() {
            f.stream_key = Some(format!("sk_{}", uuid::Uuid::new_v4().simple()));
        }
        let port = f
            .local_bridge_port
            .unwrap_or(crate::roblox_bridge::DEFAULT_PORT);
        let _ = s.save();
        port
    };
    if enabled {
        state.roblox.start(port).await?;
    } else {
        state.roblox.stop().await;
    }
    Ok(state.roblox.status().await)
}

/// «Играть» on the Steal the Stream card: bridge up, the
/// `steal-the-stream` profile seeded + put on air, and — when a Place ID
/// is set — the Roblox client opened into the experience. Without a
/// Place ID the streamer play-tests in Studio (`!key`, `!claim`).
#[tauri::command]
pub async fn roblox_dev_play(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<crate::roblox_bridge::BridgeStatus, String> {
    require_dev_mode(&state).await?;
    if !state.roblox.status().await.running {
        roblox_bridge_set(true, None, state.clone()).await?;
    }
    ensure_sts_profile(&state).await?;
    // Studio/dev path: an empty field intentionally means "test in
    // Studio" — no client launch, no official-place fallback here.
    if let Some(place_id) = state
        .settings
        .lock()
        .await
        .data
        .forward
        .roblox_place_id
        .clone()
    {
        // Studio/dev testing polls the local bridge — a launch ticket is
        // irrelevant here and must not block when the dev has no
        // subscription or the licensing server is unreachable.
        use tauri_plugin_opener::OpenerExt;
        app.opener()
            .open_url(
                format!("roblox://experiences/start?placeId={place_id}"),
                None::<&str>,
            )
            .map_err(|e| format!("не удалось запустить Roblox: {e}"))?;
    }
    Ok(state.roblox.status().await)
}

// ---------------------------------------------------------------------------
// Admin API — thin JWT-authenticated wrappers; the server enforces role=admin
// (403 FORBIDDEN) so a non-admin UI simply gets the error back (spec §7).
// ---------------------------------------------------------------------------

use reqwest::Method;

#[tauri::command]
pub async fn admin_list_games(state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .admin_json(Method::GET, "/api/admin/games", &token(&state).await?, None)
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn admin_create_game(
    slug: String,
    title: String,
    description: String,
    executable_name: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::POST,
            "/api/admin/games",
            &token(&state).await?,
            Some(json!({
                "slug": slug,
                "title": title,
                "description": description,
                "executable_name": executable_name,
            })),
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn admin_update_game(
    slug: String,
    patch: Value,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::PATCH,
            &format!("/api/admin/games/{slug}"),
            &token(&state).await?,
            Some(patch),
        )
        .await
        .map_err(|e| e.to_string())
}

/// Streams a local zip to the server as a new build; emits
/// `build-upload-progress {slug, sent, total}` per 256 KiB chunk.
#[tauri::command]
pub async fn admin_upload_build(
    app: AppHandle,
    slug: String,
    version: String,
    changelog: String,
    path: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let t = token(&state).await?;
    let ev_slug = slug.clone();
    state
        .api
        .admin_upload_build(
            &t,
            &slug,
            &version,
            &changelog,
            std::path::Path::new(&path),
            move |sent, total| {
                let _ = app.emit(
                    "build-upload-progress",
                    json!({"slug": ev_slug, "sent": sent, "total": total}),
                );
            },
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn admin_publish(
    slug: String,
    version: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::POST,
            &format!("/api/admin/games/{slug}/publish"),
            &token(&state).await?,
            Some(json!({"version": version})),
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn admin_unpublish(slug: String, state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::POST,
            &format!("/api/admin/games/{slug}/unpublish"),
            &token(&state).await?,
            Some(json!({})),
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn admin_rollback(slug: String, state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::POST,
            &format!("/api/admin/games/{slug}/rollback"),
            &token(&state).await?,
            Some(json!({})),
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn admin_list_users(query: String, state: State<'_, AppState>) -> Result<Value, String> {
    let enc: String = query
        .bytes()
        .map(|b| match b {
            b'A'..=b'Z' | b'a'..=b'z' | b'0'..=b'9' | b'-' | b'_' | b'.' | b'~' => {
                (b as char).to_string()
            }
            _ => format!("%{b:02X}"),
        })
        .collect();
    state
        .api
        .admin_json(
            Method::GET,
            &format!("/api/admin/users?query={enc}"),
            &token(&state).await?,
            None,
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn admin_grant_days(
    user_id: i64,
    days: i64,
    comment: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::POST,
            &format!("/api/admin/users/{user_id}/grant-days"),
            &token(&state).await?,
            Some(json!({"days": days, "comment": comment})),
        )
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/admin/users/:id/set-role` — promote/demote roles from the
/// admin UI (spec §5.2: bootstrap still uses tools/grant-admin.mjs for
/// the very first admin).
#[tauri::command]
pub async fn admin_set_role(
    user_id: i64,
    role: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::POST,
            &format!("/api/admin/users/{user_id}/set-role"),
            &token(&state).await?,
            Some(json!({"role": role})),
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn admin_reset_hwid(user_id: i64, state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::POST,
            &format!("/api/admin/users/{user_id}/reset-hwid"),
            &token(&state).await?,
            Some(json!({})),
        )
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn admin_audit(state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .admin_json(Method::GET, "/api/admin/audit", &token(&state).await?, None)
        .await
        .map_err(|e| e.to_string())
}

/// Switches a user's plan code (§8.3) — expiry untouched.
#[tauri::command]
pub async fn admin_set_plan(
    user_id: i64,
    plan_code: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::POST,
            &format!("/api/admin/users/{user_id}/set-plan"),
            &token(&state).await?,
            Some(json!({"plan_code": plan_code})),
        )
        .await
        .map_err(|e| e.to_string())
}

/// All tariff plans incl. inactive (admin CRUD list).
#[tauri::command]
pub async fn admin_list_plans(state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .admin_json(Method::GET, "/api/admin/plans", &token(&state).await?, None)
        .await
        .map_err(|e| e.to_string())
}

/// Creates a tariff plan; `entitlements` is a raw JSON object.
#[tauri::command]
pub async fn admin_create_plan(plan: Value, state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::POST,
            "/api/admin/plans",
            &token(&state).await?,
            Some(plan),
        )
        .await
        .map_err(|e| e.to_string())
}

/// Partial plan update (title/price/entitlements/active/sort).
#[tauri::command]
pub async fn admin_update_plan(
    code: String,
    patch: Value,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::PATCH,
            &format!("/api/admin/plans/{code}"),
            &token(&state).await?,
            Some(patch),
        )
        .await
        .map_err(|e| e.to_string())
}

// ---------------------------------------------------------------------------
// Local services health (self-test)
// ---------------------------------------------------------------------------

/// Checks that the loopback services actually answer: TCP-connect to the
/// game WS port and GET the overlay `/health`. Returns per-service status.
#[tauri::command]
pub async fn services_health(state: State<'_, AppState>) -> Result<Value, String> {
    let game_port = state.game_server.port();
    let game_ws = if game_port > 0 {
        tokio::net::TcpStream::connect(("127.0.0.1", game_port))
            .await
            .is_ok()
    } else {
        false
    };
    let overlay = match *state.overlay_port.lock().await {
        Some(p) => reqwest::get(format!("http://127.0.0.1:{p}/health"))
            .await
            .map(|r| r.status().is_success())
            .unwrap_or(false),
        None => false,
    };
    Ok(json!({
        "game_ws": { "port": game_port, "ok": game_ws },
        "overlay": { "port": *state.overlay_port.lock().await, "ok": overlay },
        "service_error": state.service_error.lock().await.clone(),
    }))
}

/// Diagnostics for one running process: state, pid, exit code, log tails.
#[tauri::command]
pub async fn get_proc_info(slug: String, state: State<'_, AppState>) -> Result<Value, String> {
    let info = state
        .processes
        .proc_info(&slug)
        .ok_or_else(|| "GAME_NOT_RUNNING".to_string())?;
    serde_json::to_value(info).map_err(|e| e.to_string())
}

/// Copy-safe diagnostics report for bug reports: versions, OS, service
/// health, integration state and the last ~50 redacted log lines. Never
/// contains tokens, passwords, HWIDs, stream keys or cookies (Task 6).
#[tauri::command]
pub async fn get_diagnostics(state: State<'_, AppState>) -> Result<String, String> {
    let health = services_health(state.clone()).await.unwrap_or_default();
    let integrations = state.integrations.snapshot().await;
    let running = state.processes.running_slugs();
    let log_tail = crate::logging::tail_log(&state.data_dir, 50);
    Ok(format!(
        "chlauncher diagnostics\n\
         ======================\n\
         app: {} ({})\n\
         os: {} {}\n\
         services: {}\n\
         integrations: {}\n\
         running games: {}\n\
         ---- last log lines (redacted) ----\n{}",
        env!("CARGO_PKG_NAME"),
        env!("CARGO_PKG_VERSION"),
        std::env::consts::OS,
        std::env::consts::ARCH,
        serde_json::to_string_pretty(&health).unwrap_or_default(),
        serde_json::to_string_pretty(&integrations).unwrap_or_default(),
        running.join(", "),
        if log_tail.is_empty() {
            "(log file empty)"
        } else {
            &log_tail
        }
    ))
}

// ---------------------------------------------------------------------------
// Launcher self-update
// ---------------------------------------------------------------------------

/// Checks the signed updater endpoint (GitHub Releases `latest.json`).
/// If a newer version exists it is downloaded, signature-verified and
/// installed, then the app relaunches — on success this command never
/// resolves. `null` means already up to date; errors surface as strings.
#[tauri::command]
pub async fn check_launcher_update(app: AppHandle) -> Result<Option<String>, String> {
    use tauri_plugin_updater::UpdaterExt;
    let updater = app.updater().map_err(|e| e.to_string())?;
    let Some(update) = updater.check().await.map_err(|e| e.to_string())? else {
        return Ok(None);
    };
    let version = update.version.clone();
    tracing::info!(version = %version, "launcher update available, installing");
    update
        .download_and_install(|_, _| {}, || {})
        .await
        .map_err(|e| e.to_string())?;
    // NSIS passive install applies on the next start — relaunch now.
    app.restart();
}

// ---------------------------------------------------------------------------
// Managed Minecraft (Paper) server — parity spec §9.3
// ---------------------------------------------------------------------------

/// Status snapshot: install state, running flag, settings, log tail.
/// Never includes the RCON password — it never leaves the Rust side.
#[tauri::command]
pub async fn mc_status(state: State<'_, AppState>) -> Result<Value, String> {
    Ok(state.mc.status().await)
}

/// Explicit EULA consent — the only writer of `eula=true`. The UI links
/// to https://www.minecraft.net/eula next to the checkbox.
#[tauri::command]
pub async fn mc_accept_eula(state: State<'_, AppState>) -> Result<(), String> {
    state.mc.accept_eula().await
}

/// Downloads Java (when missing) + Paper jar, writes server.properties.
/// Progress lines stream via the `mc-log` event — takes a minute.
#[tauri::command]
pub async fn mc_install(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.mc.install(&app).await
}

#[tauri::command]
pub async fn mc_start(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.mc.start(&app).await
}

/// RCON `stop`, force-kill after the 30 s grace period.
#[tauri::command]
pub async fn mc_stop(app: AppHandle, state: State<'_, AppState>) -> Result<(), String> {
    state.mc.stop(&app).await
}

/// Sends one console command through RCON (the server's own console —
/// the streamer types `say hi`, `give …`). Multi-line input is split
/// into sequential commands; template sanitization does NOT apply here
/// (this is the owner's own input, like typing at the real console).
#[tauri::command]
pub async fn mc_console(cmd: String, state: State<'_, AppState>) -> Result<String, String> {
    let cmd = cmd.trim();
    if cmd.is_empty() || cmd.len() > 500 {
        return Err("MC_CMD_INVALID".into());
    }
    let mut last = String::new();
    for line in cmd.lines().map(str::trim).filter(|l| !l.is_empty()) {
        last = state.mc.console(line).await?;
    }
    Ok(last)
}

/// Replays the log ring — the page polls this after the initial status
/// snapshot; `since` is the number of lines already shown.
#[tauri::command]
pub async fn mc_logs(since: u32, state: State<'_, AppState>) -> Result<Value, String> {
    let status = state.mc.status().await;
    let tail = status
        .get("log_tail")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    let skip = (since as usize).min(tail.len());
    Ok(serde_json::json!({
        "total": tail.len(),
        "lines": tail[skip..],
    }))
}

/// Editable server settings (§9.2): RAM, MC version, online-mode,
/// player name used by `{player}` templates. RCON port/password are
/// managed internally and not settable here.
#[tauri::command]
pub async fn mc_set_settings(
    ram_mb: Option<u32>,
    mc_version: Option<String>,
    online_mode: Option<bool>,
    player: Option<String>,
    state: State<'_, AppState>,
) -> Result<(), String> {
    let mut s = state.settings.lock().await;
    if let Some(ram) = ram_mb {
        s.data.mc.ram_mb = ram.clamp(1024, 32768);
    }
    if let Some(v) = mc_version {
        let v = v.trim().to_string();
        // The version lands in a Fill-API URL path segment later — keep
        // it to the version-string charset (same rule install.rs enforces).
        if v.is_empty()
            || (v.len() <= 32
                && v.chars()
                    .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_')))
        {
            s.data.mc.mc_version = v;
        }
    }
    if let Some(m) = online_mode {
        s.data.mc.online_mode = m;
        // Keep the live properties file in sync for the next start.
        if s.data.mc.eula_accepted {
            let _ = crate::minecraft::install::write_server_properties(
                &state.mc.dir.join("server"),
                s.data.mc.rcon_port,
                &s.data.mc.rcon_password,
                m,
            );
        }
    }
    if let Some(p) = player {
        // Same rules as the {player} template placeholder.
        let p = crate::minecraft::templates::sanitize_player(&p);
        if !p.is_empty() {
            s.data.mc.player = p;
        }
    }
    let _ = s.save();
    Ok(())
}

/// Deletes `world*` dirs (stopped server only) — fresh map on next start.
#[tauri::command]
pub async fn mc_world_reset(state: State<'_, AppState>) -> Result<(), String> {
    state.mc.world_reset().await
}

/// Zips `world*` into `minecraft/backups/` — returns the archive name.
#[tauri::command]
pub async fn mc_world_backup(state: State<'_, AppState>) -> Result<String, String> {
    state.mc.world_backup().await
}

// ---------------------------------------------------------------------------
// Minecraft plugin catalog (§9.4)
// ---------------------------------------------------------------------------

/// Server catalog merged with locally-installed jar names — the page
/// renders premium badges, "installed" state and per-plan availability.
#[tauri::command]
pub async fn mc_plugin_catalog(state: State<'_, AppState>) -> Result<Value, String> {
    let token = state
        .settings
        .lock()
        .await
        .data
        .auth_token
        .clone()
        .ok_or("AUTH_REQUIRED")?;
    let catalog = state
        .api
        .mc_plugins(&token)
        .await
        .map_err(|e| e.to_string())?;
    Ok(serde_json::json!({
        "catalog": catalog,
        "installed": state.mc.installed_plugins(),
        "premium_allowed": state.usage.entitlements().await.mc_premium_plugins,
    }))
}

/// Downloads + sha256-verifies a catalog plugin into `server/plugins/`.
/// Premium rows are gated both here (defense in depth — the server also
/// refuses the download) and in the UI. Installed jars load on the next
/// server start; `mc_status` tells the UI whether a restart is needed.
#[tauri::command]
pub async fn mc_install_plugin(slug: String, state: State<'_, AppState>) -> Result<(), String> {
    let token = state
        .settings
        .lock()
        .await
        .data
        .auth_token
        .clone()
        .ok_or("AUTH_REQUIRED")?;
    let catalog = state
        .api
        .mc_plugins(&token)
        .await
        .map_err(|e| e.to_string())?;
    let plugin = catalog
        .iter()
        .find(|p| p.slug == slug)
        .ok_or("PLUGIN_NOT_FOUND")?;
    if plugin.premium && !state.usage.entitlements().await.mc_premium_plugins {
        return Err("PLAN_LIMIT|mc_premium_plugins".into());
    }
    // slug/version become the local jar filename — keep both inside the
    // catalog charset so a hostile/broken catalog row can't escape
    // `server/plugins/` (defense in depth; the server validates too).
    let ok_name = |s: &str| {
        !s.is_empty()
            && s.len() <= 64
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
            && !s.contains("..")
    };
    if !ok_name(&plugin.slug) || !ok_name(&plugin.version) {
        return Err("PLUGIN_NAME_INVALID".into());
    }
    let dir = state.mc.plugins_dir();
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let dest = dir.join(format!("{}-{}.jar", plugin.slug, plugin.version));
    let got = state
        .api
        .download_mc_plugin(&token, &plugin.slug, &dest)
        .await
        .map_err(|e| e.to_string())?;
    if !got.eq_ignore_ascii_case(&plugin.sha256) {
        let _ = std::fs::remove_file(&dest);
        return Err("PLUGIN_HASH_MISMATCH".into());
    }
    Ok(())
}

/// Removes an installed jar by file name (server-side path-validated).
#[tauri::command]
pub async fn mc_remove_plugin(file: String, state: State<'_, AppState>) -> Result<(), String> {
    state.mc.remove_plugin(&file)
}

// ---------------------------------------------------------------------------
// External game adapters — mods connecting to the local game WS (§10.1)
// ---------------------------------------------------------------------------

/// Status of the adapter endpoint: the shared key (generated on first
/// call), the WS port to dial, and which adapters are connected now.
#[tauri::command]
pub async fn adapter_status(state: State<'_, AppState>) -> Result<Value, String> {
    let key = {
        let mut s = state.settings.lock().await;
        if s.data.adapter_key.is_empty() {
            s.data.adapter_key = uuid::Uuid::new_v4().to_string();
            let _ = s.save();
        }
        *state.adapter_key.write().map_err(|_| "LOCK")? = s.data.adapter_key.clone();
        s.data.adapter_key.clone()
    };
    Ok(serde_json::json!({
        "key": key,
        "port": state.game_server.port(),
        "connected": state.game_server.connected_adapters().await,
    }))
}

/// Rotates the adapter key: connected mods are force-disconnected and
/// must reconnect with the new key (§10.1 revocation).
#[tauri::command]
pub async fn regenerate_adapter_key(state: State<'_, AppState>) -> Result<String, String> {
    let key = uuid::Uuid::new_v4().to_string();
    {
        let mut s = state.settings.lock().await;
        s.data.adapter_key = key.clone();
        let _ = s.save();
    }
    *state.adapter_key.write().map_err(|_| "LOCK")? = key.clone();
    state.game_server.disconnect_adapters().await;
    Ok(key)
}

// ---------------------------------------------------------------------------
// Growth admin — promo codes + support queue (v12 routes)
// ---------------------------------------------------------------------------

/// `GET /api/admin/promo` — all codes with use counters.
#[tauri::command]
pub async fn admin_promo_list(state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .admin_json(Method::GET, "/api/admin/promo", &token(&state).await?, None)
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/admin/promo` — creates a code (server generates one when
/// `code` is empty).
#[tauri::command]
pub async fn admin_promo_create(
    days: i64,
    code: Option<String>,
    max_uses: Option<i64>,
    expires_at: Option<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::POST,
            "/api/admin/promo",
            &token(&state).await?,
            Some(json!({
                "days": days,
                "code": code,
                "max_uses": max_uses,
                "expires_at": expires_at,
            })),
        )
        .await
        .map_err(|e| e.to_string())
}

/// `DELETE /api/admin/promo/:code` — retires a code.
#[tauri::command]
pub async fn admin_promo_retire(code: String, state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::DELETE,
            &format!("/api/admin/promo/{code}"),
            &token(&state).await?,
            None,
        )
        .await
        .map_err(|e| e.to_string())
}

/// `GET /api/admin/support/tickets?status=` — the support queue.
#[tauri::command]
pub async fn admin_support_tickets(
    status: Option<String>,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    let path = match status.as_deref() {
        Some(s) if !s.is_empty() => format!("/api/admin/support/tickets?status={s}"),
        _ => "/api/admin/support/tickets".to_string(),
    };
    state
        .api
        .admin_json(Method::GET, &path, &token(&state).await?, None)
        .await
        .map_err(|e| e.to_string())
}

/// `GET /api/admin/support/tickets/:id` — full thread.
#[tauri::command]
pub async fn admin_support_ticket(id: i64, state: State<'_, AppState>) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::GET,
            &format!("/api/admin/support/tickets/{id}"),
            &token(&state).await?,
            None,
        )
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/admin/support/tickets/:id/reply` — admin answer.
#[tauri::command]
pub async fn admin_support_reply(
    id: i64,
    body: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::POST,
            &format!("/api/admin/support/tickets/{id}/reply"),
            &token(&state).await?,
            Some(json!({"body": body})),
        )
        .await
        .map_err(|e| e.to_string())
}

/// `POST /api/admin/support/tickets/:id/status` — open/answered/closed.
#[tauri::command]
pub async fn admin_support_status(
    id: i64,
    status: String,
    state: State<'_, AppState>,
) -> Result<Value, String> {
    state
        .api
        .admin_json(
            Method::POST,
            &format!("/api/admin/support/tickets/{id}/status"),
            &token(&state).await?,
            Some(json!({"status": status})),
        )
        .await
        .map_err(|e| e.to_string())
}
