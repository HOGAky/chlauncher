//! «Лавка слов» как встроенное node-приложение (`apps/launcher/word-game`).
//!
//! Самодостаточная игра для АФК-стрима (зрители угадывают слова в чате,
//! подарки запускают действия персонажей добра/зла) — dependency-free
//! node-сервер (engine.js + server.js + tts.js + public/). Интеграция
//! повторяет паттерн efir_node.rs:
//!   1. при запуске раскатывает бандл в `<app-data>/word-game/`
//!      (config.json и stats.json стримера не затираются);
//!   2. поднимает `node server.js` на стабильном порту (8742+);
//!   3. гонит события стрима в `POST /api/action` (chat/gift) по контракту
//!      RULES-FOR-LAUNCHER.md — своего подключения к TikTok у игры нет.
//!
//! Пульт и настройки: `/panel.html` (или `/remote.html`), игра для
//! capture-окна: `/game.html`, каталог виджетов: `/widgets.html`.

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::Arc;
use tokio::sync::Mutex;

use crate::types::RawStreamEvent;

/// Порт по умолчанию — совпадает со standalone-архивом (START.cmd),
/// чтобы OBS-источники переезжали без перенастройки.
const BASE_PORT: u16 = 8742;

pub struct WordGame {
    port: AtomicU16,
    spawn_lock: Mutex<()>,
    data_dir: PathBuf,
    bad_ports: std::sync::Mutex<std::collections::HashSet<u16>>,
    pub fail_streak: std::sync::atomic::AtomicU32,
    pub last_error: std::sync::Mutex<String>,
    /// Порт overlay-сервера — нужен процессу игры для синтеза реплик
    /// через `/tts-render` (msedge-tts с Sec-MS-GEC живёт в лаунчере).
    /// Shared-cell: биндится позже конструктора, читается при каждом спавне.
    overlay_port: Arc<std::sync::atomic::AtomicU16>,
    /// Настройки — авто-подстановка ника стримера (tiktok_username) в
    /// конфиг игры, чтобы рейтинг читался без ручного ввода в панели.
    settings: Arc<Mutex<crate::settings::SettingsStore>>,
}

/// Бандл в ресурсах или dev-раскладке (`apps/launcher/word-game`).
fn bundle_dir() -> Option<PathBuf> {
    let mut v: Vec<PathBuf> = Vec::new();
    if let Ok(p) = std::env::var("CHLAUNCHER_WORDGAME_DIR") {
        v.push(p.into());
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            v.push(d.join("word-game"));
            v.push(d.join("resources").join("word-game"));
        }
    }
    v.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../word-game"));
    v.into_iter().find(|p| p.join("server.js").is_file())
}

/// node.exe из бандла сайдкара → PATH (тот же резолвер, что у efir).
fn node_bin() -> Option<String> {
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            for base in [d.join("tiktok-sidecar"), d.join("resources").join("tiktok-sidecar")] {
                let bundled = base.join("node.exe");
                if bundled.is_file() {
                    return Some(bundled.to_string_lossy().into_owned());
                }
            }
        }
    }
    let dev = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../../../tools/tiktok-sidecar/dist/node.exe");
    if dev.is_file() {
        return Some(dev.to_string_lossy().into_owned());
    }
    Some("node".into())
}

fn node_bin_healed(data_dir: &Path) -> Option<String> {
    let healed = data_dir.join("word-game").join("node.exe");
    if healed.is_file() {
        return Some(healed.to_string_lossy().into_owned());
    }
    node_bin()
}

/// Раскатать бандл в `<data>/word-game`: код и публичные страницы
/// перезаписываются всегда (обновления доезжают), `config.json` — только
/// первый раз, `stats.json` (рейтинг зрителей) — никогда не трогаем.
fn deploy(bundle: &Path, dest: &Path) -> Result<(), String> {
    fn copy_tree(src: &Path, dst: &Path, overwrite: bool) -> Result<(), String> {
        std::fs::create_dir_all(dst).map_err(|e| e.to_string())?;
        for e in std::fs::read_dir(src).map_err(|e| e.to_string())? {
            let e = e.map_err(|er| er.to_string())?;
            let s = e.path();
            let d = dst.join(e.file_name());
            if s.is_dir() {
                copy_tree(&s, &d, overwrite)?;
            } else if overwrite || !d.exists() {
                std::fs::copy(&s, &d).map_err(|er| format!("{}: {er}", d.display()))?;
            }
        }
        Ok(())
    }
    for f in ["server.js", "engine.js", "tts.js", "package.json"] {
        std::fs::copy(bundle.join(f), dest.join(f)).map_err(|e| format!("{f}: {e}"))?;
    }
    let pub_src = bundle.join("public");
    let pub_dst = dest.join("public");
    std::fs::create_dir_all(&pub_dst).map_err(|e| e.to_string())?;
    for e in std::fs::read_dir(&pub_src).map_err(|e| e.to_string())? {
        let e = e.map_err(|er| er.to_string())?;
        if e.path().is_dir() {
            // tts/ — кэш озвучки персонажей: докладываем фирменные wav,
            // не затирая накопленный кэш пользователя.
            let ow = e.file_name() != "tts";
            copy_tree(&e.path(), &pub_dst.join(e.file_name()), ow)?;
        } else {
            std::fs::copy(e.path(), pub_dst.join(e.file_name())).map_err(|er| er.to_string())?;
        }
    }
    if !dest.join("config.json").exists() {
        std::fs::copy(bundle.join("config.json"), dest.join("config.json"))
            .map_err(|e| format!("config.json: {e}"))?;
    }
    Ok(())
}

/// Убить node.exe прошлого запуска лаунчера (зомби после taskkill /F).
/// Тот же подход, что в efir_node: pid писали мы + образ обязан быть node.
#[cfg(windows)]
fn reap_zombies(data_dir: &Path) {
    let Ok(pid_s) = std::fs::read_to_string(data_dir.join("word-game").join("node.pid")) else {
        return;
    };
    let pids: Vec<u32> = pid_s
        .lines()
        .filter_map(|l| l.trim().parse::<u32>().ok())
        .collect();
    if pids.is_empty() {
        return;
    }
    use windows_sys::Win32::System::Diagnostics::ToolHelp::{
        CreateToolhelp32Snapshot, Process32FirstW, Process32NextW, PROCESSENTRY32W,
        TH32CS_SNAPPROCESS,
    };
    use windows_sys::Win32::System::Threading::{OpenProcess, TerminateProcess, PROCESS_TERMINATE};
    unsafe {
        let snap = CreateToolhelp32Snapshot(TH32CS_SNAPPROCESS, 0);
        if snap == windows_sys::Win32::Foundation::INVALID_HANDLE_VALUE || snap.is_null() {
            return;
        }
        let mut pe: PROCESSENTRY32W = std::mem::zeroed();
        pe.dwSize = std::mem::size_of::<PROCESSENTRY32W>() as u32;
        let mut victims: Vec<u32> = Vec::new();
        if Process32FirstW(snap, &mut pe) != 0 {
            loop {
                if pids.contains(&pe.th32ProcessID) {
                    let end = pe.szExeFile.iter().position(|c| *c == 0).unwrap_or(260);
                    let name = String::from_utf16_lossy(&pe.szExeFile[..end]).to_lowercase();
                    if name.contains("node") {
                        victims.push(pe.th32ProcessID);
                    }
                }
                if Process32NextW(snap, &mut pe) == 0 {
                    break;
                }
            }
        }
        windows_sys::Win32::Foundation::CloseHandle(snap);
        for pid in victims {
            let h = OpenProcess(PROCESS_TERMINATE, 0, pid);
            if !h.is_null() {
                TerminateProcess(h, 1);
                windows_sys::Win32::Foundation::CloseHandle(h);
                tracing::info!(pid, "word-game: зомби прошлого запуска убит");
            }
        }
    }
    let _ = std::fs::remove_file(data_dir.join("word-game").join("node.pid"));
}

#[cfg(not(windows))]
fn reap_zombies(_data_dir: &Path) {}

fn pick_port(data_dir: &Path, bad: &std::collections::HashSet<u16>) -> Option<u16> {
    let saved: Option<u16> = std::fs::read_to_string(data_dir.join("word-game").join("port"))
        .ok()
        .and_then(|t| t.trim().parse().ok());
    let mut candidates: Vec<u16> = (BASE_PORT..BASE_PORT + 40).collect();
    if let Some(sv) = saved {
        candidates.retain(|p| *p != sv);
        candidates.insert(0, sv);
    }
    candidates
        .into_iter()
        .find(|p| !bad.contains(p) && std::net::TcpListener::bind(("127.0.0.1", *p)).is_ok())
}

fn save_port(data_dir: &Path, port: u16) {
    let _ = std::fs::write(data_dir.join("word-game").join("port"), port.to_string());
}

/// Ключ мутирующих эндпоинтов (POST /api/action, /api/config) — сервер
/// слушает все интерфейсы ради телефонного пульта по LAN. Персистится
/// рядом с портом, подставляется в ссылки панелей как ?key=.
pub fn token(data_dir: &Path) -> String {
    let f = data_dir.join("word-game").join("token");
    if let Ok(t) = std::fs::read_to_string(&f) {
        let t = t.trim().to_string();
        if t.len() >= 16 {
            return t;
        }
    }
    let t = format!("{}{}", uuid::Uuid::new_v4().simple(), uuid::Uuid::new_v4().simple());
    let _ = std::fs::write(&f, &t);
    t
}

impl WordGame {
    pub fn new(
        data_dir: PathBuf,
        overlay_port: Arc<std::sync::atomic::AtomicU16>,
        settings: Arc<Mutex<crate::settings::SettingsStore>>,
    ) -> Arc<Self> {
        Arc::new(Self {
            port: AtomicU16::new(0),
            spawn_lock: Mutex::new(()),
            data_dir,
            bad_ports: std::sync::Mutex::new(std::collections::HashSet::new()),
            fail_streak: std::sync::atomic::AtomicU32::new(0),
            last_error: std::sync::Mutex::new(String::new()),
            overlay_port,
            settings,
        })
    }

    pub fn token(&self) -> String {
        token(&self.data_dir)
    }

    pub fn port(&self) -> u16 {
        self.port.load(Ordering::Relaxed)
    }

    pub fn base_url(&self) -> Option<String> {
        let p = self.port();
        (p != 0).then(|| format!("http://127.0.0.1:{p}"))
    }

    /// Супервизор: держит процесс живым, рестартует с backoff.
    pub async fn supervise(self: Arc<Self>) {
        reap_zombies(&self.data_dir);
        let mut backoff = 2u64;
        loop {
            match self.clone().spawn_once().await {
                Ok(code) => {
                    tracing::warn!(?code, "word-game: процесс завершился — рестарт");
                    self.port.store(0, Ordering::Relaxed);
                    backoff = (backoff * 2).min(60);
                }
                Err(e) => {
                    tracing::warn!(error = %e, "word-game: не удалось запустить");
                    self.port.store(0, Ordering::Relaxed);
                    self.fail_streak.fetch_add(1, Ordering::Relaxed);
                    if let Ok(mut g) = self.last_error.lock() {
                        *g = e;
                    }
                    backoff = (backoff * 2).min(120);
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(backoff)).await;
        }
    }

    fn bad_ports(&self) -> std::collections::HashSet<u16> {
        self.bad_ports
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    async fn spawn_once(self: Arc<Self>) -> Result<Option<i32>, String> {
        let _guard = self.spawn_lock.lock().await;
        let dir = self.data_dir.join("word-game");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        let deployed_ok = dir.join("server.js").is_file()
            && dir.join("engine.js").is_file()
            && dir.join("public").join("game.html").is_file()
            && dir.join("config.json").is_file();
        match bundle_dir() {
            Some(bundle) => deploy(&bundle, &dir)?,
            None if deployed_ok => {
                tracing::warn!("word-game: бандл не найден в ресурсах — использую существующее развёртывание");
            }
            None => return Err("бандл word-game не найден в ресурсах".into()),
        }
        if let Some(src) = node_bin() {
            let dst = dir.join("node.exe");
            let stale = match (std::fs::metadata(&src), std::fs::metadata(&dst)) {
                (Ok(s), Ok(d)) => s.len() != d.len(),
                (Ok(_), Err(_)) => true,
                _ => false,
            };
            if std::path::Path::new(&src) != dst && stale {
                let _ = std::fs::copy(&src, &dst);
            }
        }
        let node = node_bin_healed(&self.data_dir).ok_or("node.exe не найден")?;
        let port =
            pick_port(&self.data_dir, &self.bad_ports()).ok_or("нет свободного порта 8742+")?;

        let logf = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("node.log"))
            .map_err(|e| format!("node.log: {e}"))?;
        let logf2 = logf.try_clone().map_err(|e| e.to_string())?;
        let instance = format!("{}-{}", std::process::id(), port);
        let mut cmd = tokio::process::Command::new(node);
        cmd.arg("server.js")
            .current_dir(&dir)
            .env("PORT", port.to_string())
            .env("WORDGAME_INSTANCE", &instance)
            .env("WORDGAME_TOKEN", token(&self.data_dir))
            .env(
                "WORDGAME_TTS_URL",
                format!(
                    "http://127.0.0.1:{}/tts-render",
                    self.overlay_port.load(Ordering::Relaxed)
                ),
            )
            .env("WORDGAME_TTS_KEY", token(&self.data_dir))
            .stdout(std::process::Stdio::from(logf))
            .stderr(std::process::Stdio::from(logf2))
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW

        let mut child = cmd.spawn().map_err(|e| format!("spawn node: {e}"))?;

        let client = reqwest::Client::new();
        let mut up = false;
        for _ in 0..25 {
            tokio::time::sleep(std::time::Duration::from_millis(200)).await;
            let ours = client
                .get(format!("http://127.0.0.1:{port}/api/state"))
                .timeout(std::time::Duration::from_millis(500))
                .send()
                .await
                .map(|r| {
                    r.headers()
                        .get("x-wordgame-instance")
                        .and_then(|v| v.to_str().ok())
                        .unwrap_or("")
                        == instance
                })
                .unwrap_or(false);
            if ours {
                up = true;
                break;
            }
            if let Ok(Some(_)) = child.try_wait() {
                if let Ok(mut g) = self.bad_ports.lock() {
                    g.insert(port);
                }
                return Err(format!("node завершился сразу после старта на :{port}"));
            }
        }
        if !up {
            let _ = child.kill().await;
            return Err("word-game не ответил на /api/state за 5с".into());
        }
        save_port(&self.data_dir, port);
        if let Some(id) = child.id() {
            let pf = self.data_dir.join("word-game").join("node.pid");
            let mut hist = std::fs::read_to_string(&pf).unwrap_or_default();
            hist.push_str(&format!("{id}\n"));
            let _ = std::fs::write(&pf, hist);
        }
        self.fail_streak.store(0, Ordering::Relaxed);
        if let Ok(mut g) = self.last_error.lock() {
            g.clear();
        }
        self.port.store(port, Ordering::Relaxed);
        tracing::info!(port, "word-game запущен");
        self.sync_streamer_name().await;
        let st = child.wait().await.map_err(|e| e.to_string())?;
        Ok(st.code())
    }

    /// Авто-подстановка ника стримера в конфиг игры (рейтинг ведётся на
    /// профиль стримера). Обновляем только если текущее имя пустое, равно
    /// нику автора зипки или равно прошлому авто-значению (файл
    /// `auto-streamer`) — ручную правку в панели не затираем.
    async fn sync_streamer_name(&self) {
        let username = {
            let st = self.settings.lock().await;
            st.data.tiktok_username.clone().unwrap_or_default()
        };
        let username = username.trim().trim_start_matches('@').to_string();
        if username.len() < 2 {
            return;
        }
        let Some(base) = self.base_url() else { return };
        let key = token(&self.data_dir);
        let client = reqwest::Client::new();
        let cur = async {
            let r = client
                .get(format!("{base}/api/config"))
                .timeout(std::time::Duration::from_secs(3))
                .send().await.ok()?;
            r.json::<Value>().await.ok()
        }.await;
        let Some(cur) = cur else { return };
        let Some(mut cfg) = cur.get("cfg").cloned() else { return };
        let auto_f = self.data_dir.join("word-game").join("auto-streamer");
        let last_auto = std::fs::read_to_string(&auto_f).unwrap_or_default().trim().to_string();
        let cur_name = cfg.get("streamerName").and_then(|v| v.as_str()).unwrap_or("").trim().to_string();
        let zip_default = "forever_in_yourdreams4";
        let may_override = cur_name.is_empty()
            || cur_name.eq_ignore_ascii_case(zip_default)
            || (!last_auto.is_empty() && cur_name.eq_ignore_ascii_case(&last_auto));
        if !may_override || cur_name.eq_ignore_ascii_case(&username) {
            return;
        }
        cfg["streamerName"] = json!(username);
        cfg["username"] = json!(username);
        if client
            .post(format!("{base}/api/config?key={key}"))
            .json(&json!({ "cfg": cfg }))
            .timeout(std::time::Duration::from_secs(4))
            .send().await.is_ok()
        {
            let _ = std::fs::write(&auto_f, &username);
            tracing::info!(user = %username, "word-game: ник стримера подставлен из подключения");
        }
    }

    /// POST /api/action в движок — fire-and-forget с малым таймаутом.
    pub async fn post_action(&self, body: Value) -> Result<(), String> {
        let Some(base) = self.base_url() else {
            return Err("word-game не запущен".into());
        };
        let key = token(&self.data_dir);
        reqwest::Client::new()
            .post(format!("{base}/api/action?key={key}"))
            .json(&body)
            .timeout(std::time::Duration::from_secs(3))
            .send()
            .await
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    /// GET-прокси для фронта.
    pub async fn proxy_get(&self, path: &str) -> Result<Value, String> {
        let Some(base) = self.base_url() else {
            return Err("word-game не запущен".into());
        };
        let v = reqwest::Client::new()
            .get(format!("{base}{path}"))
            .timeout(std::time::Duration::from_secs(4))
            .send()
            .await
            .map_err(|e| e.to_string())?
            .json::<Value>()
            .await
            .map_err(|e| e.to_string())?;
        Ok(v)
    }

    /// Событие стрима → action движку по контракту RULES-FOR-LAUNCHER.md.
    /// Пусто — событие не для игры (лайки/заходы/шейры слов не открывают).
    pub fn map_event(raw: &RawStreamEvent) -> Vec<Value> {
        // Отображаемое имя (nickname) — рейтинг и ленты игры показывают его;
        // @unique_id читается плохо. Фолбэк на unique_id, если никнейм пуст.
        let nick = if raw.user.is_empty() {
            raw.unique_id.clone()
        } else {
            raw.user.clone()
        };
        match raw.event_kind.as_str() {
            // Каждый комментарий — немедленно; движок сам решает: буква,
            // слово или флуд. Бэклог и системные сюда не доходят by design
            // (пайплайн лаунчера шлёт только live-события).
            "comment" => vec![json!({
                "type": "chat",
                "nick": nick,
                "text": raw.raw_name,
                "avatar": raw.avatar_url,
            })],
            // Стрик-фильтрация уже на сайдкаре (repeatEnd) — сюда приходят
            // только итоговые серии. cost — за единицу (coins в событии —
            // за всю серию), count — итоговый repeatCount.
            "gift" => {
                let count = raw.count.max(1);
                let cost = if count > 0 { raw.coins / count as i64 } else { raw.coins };
                let gid = raw.gift_id.map(|g| g.to_string()).unwrap_or_default();
                vec![json!({
                    "type": "gift",
                    "gift": {
                        "gift_id": gid,
                        "ids": [gid],
                        "giftName": raw.raw_name,
                        "name": raw.raw_name,
                        "cost": cost,
                        "count": count,
                        "nickname": nick,
                        "avatar": raw.avatar_url,
                        "icon": "",
                    }
                })]
            }
            _ => Vec::new(),
        }
    }
}

/// Мост событий: raw-пайплайн → движок. Fire-and-forget — игра не должна
/// тормозить пайплайн (тот же принцип, что у efir_node::bridge).
pub async fn bridge(
    node: Arc<WordGame>,
    mut rx: tokio::sync::broadcast::Receiver<RawStreamEvent>,
) {
    loop {
        let raw = match rx.recv().await {
            Ok(r) => r,
            Err(tokio::sync::broadcast::error::RecvError::Lagged(_)) => continue,
            Err(_) => return,
        };
        if node.port() == 0 {
            continue;
        }
        for body in WordGame::map_event(&raw) {
            let n = node.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = n.post_action(body).await {
                    tracing::debug!(error = %e, "word-game: action не доставлен");
                }
            });
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(kind: &str) -> RawStreamEvent {
        RawStreamEvent {
            source: "test".into(),
            event_kind: kind.into(),
            user: "Вася Пупкин".into(),
            unique_id: "vasya".into(),
            avatar_url: "http://ava".into(),
            raw_name: String::new(),
            amount: 0,
            count: 1,
            coins: 0,
            gift_id: None,
            vip: false,
            like_total: 0,
            fan_level: 0,
            is_moderator: false,
            is_superfan: false,
            reply_to: String::new(),
            ts_ms: 0,
            event_id: String::new(),
        }
    }

    #[test]
    fn comment_maps_to_chat() {
        let mut ev = raw("comment");
        ev.raw_name = "привет".into();
        let out = WordGame::map_event(&ev);
        assert_eq!(out.len(), 1);
        assert_eq!(out[0]["type"], "chat");
        assert_eq!(out[0]["nick"], "Вася Пупкин");
        assert_eq!(out[0]["text"], "привет");
        assert_eq!(out[0]["avatar"], "http://ava");
    }

    #[test]
    fn gift_maps_series_cost_per_unit() {
        let mut ev = raw("gift");
        ev.raw_name = "Rose".into();
        ev.count = 5;
        ev.coins = 5; // 1 монета за розу × 5
        ev.gift_id = Some(5655);
        let out = WordGame::map_event(&ev);
        assert_eq!(out.len(), 1);
        let g = &out[0]["gift"];
        assert_eq!(out[0]["type"], "gift");
        assert_eq!(g["giftName"], "Rose");
        assert_eq!(g["cost"], 1); // за единицу, не за серию
        assert_eq!(g["count"], 5);
        assert_eq!(g["gift_id"], "5655");
        assert_eq!(g["nickname"], "Вася Пупкин");
    }

    #[test]
    fn likes_joins_and_ticks_are_ignored() {
        for kind in ["like", "join", "share", "follow", "gift_tick", "subscribe"] {
            assert!(WordGame::map_event(&raw(kind)).is_empty(), "{kind} должен игнорироваться");
        }
    }
}
