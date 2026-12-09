//! EFIR-таймер как встроенное node-приложение (`apps/launcher/efir-timer`).
//!
//! Движок и виджеты — самостоятельный dependency-free node-сервер
//! (engine.js + server.js + public/), отстроенный по механикам платного
//! EFIR TIMER. Лаунчер:
//!   1. при первом запуске раскатывает бандл в `<app-data>/efir-timer/`
//!      (config.json и звуки пользователя не затираются);
//!   2. поднимает `node server.js` на стабильном порту (8741+, первый
//!      свободный — виджеты в OBS не должны отваливаться);
//!   3. гонит события стрима в него через `POST /api/action`
//!      (gift/like/sub/command) — своё TikTok-подключение в бандле
//!      выключено, дубля сессии нет.
//!
//! Виджеты для OBS: `http://127.0.0.1:<port>/timer.html|roll.html|stats.html`,
//! пульт и настройки — `/panel.html` (или `/remote.html`).

use serde_json::{json, Value};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU16, Ordering};
use std::sync::Arc;
use tokio::sync::Mutex;

use crate::types::RawStreamEvent;

/// Порт по умолчанию — совпадает со standalone-архивом, чтобы OBS-источники
/// переезжали без перенастройки. Занят → пробуем следующие подряд.
const BASE_PORT: u16 = 8741;

pub struct EfirNode {
    /// Актуальный порт (0 — не запущен).
    port: AtomicU16,
    /// Сериализует рестарты супервизора.
    spawn_lock: Mutex<()>,
    data_dir: PathBuf,
    /// Порты, где процесс умирал сразу (занято зомби) — не выбирать снова.
    bad_ports: std::sync::Mutex<std::collections::HashSet<u16>>,
    /// Подряд идущие неудачи запуска — UI отличает «запускается» от
    /// «не поднимается» (node.exe нет, порты заняты, антивирус ест).
    pub fail_streak: std::sync::atomic::AtomicU32,
    /// Последняя ошибка запуска — показывается в UI как есть.
    pub last_error: std::sync::Mutex<String>,
}

/// Бандл в ресурсах (`<exe>/resources/efir-timer`) или dev-раскладке
/// (`apps/launcher/efir-timer`).
fn bundle_dir() -> Option<PathBuf> {
    let mut v: Vec<PathBuf> = Vec::new();
    if let Ok(p) = std::env::var("CHLAUNCHER_EFIR_DIR") {
        v.push(p.into());
    }
    if let Ok(exe) = std::env::current_exe() {
        if let Some(d) = exe.parent() {
            // NSIS ставит ресурсы flat рядом с exe (<install>/efir-timer),
            // resources/ — страховка для других бандлеров.
            v.push(d.join("efir-timer"));
            v.push(d.join("resources").join("efir-timer"));
        }
    }
    v.push(Path::new(env!("CARGO_MANIFEST_DIR")).join("../efir-timer"));
    v.into_iter().find(|p| p.join("server.js").is_file())
}

/// node.exe из бандла сайдкара → PATH.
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

/// node.exe с учётом самолечебной копии в app-data: при битом обновлении
/// (ресурсы не доехали) движок всё равно стартует на копии, которую мы
/// положили при последнем удачном деплое.
fn node_bin_healed(data_dir: &Path) -> Option<String> {
    let healed = data_dir.join("efir-timer").join("node.exe");
    if healed.is_file() {
        return Some(healed.to_string_lossy().into_owned());
    }
    node_bin()
}

/// Раскатать бандл в `<data>/efir-timer`: код перезаписывается всегда
/// (обновления доезжают), config.json — только если отсутствует (тюнинг
/// стримера священен), звуки докладываются без перезаписи.
fn deploy(bundle: &Path, dest: &Path) -> Result<(), String> {
    fn copy_tree(src: &Path, dst: &Path, overwrite: bool) -> Result<(), String> {
        std::fs::create_dir_all(dst).map_err(|e| e.to_string())?;
        for e in std::fs::read_dir(src).map_err(|e| e.to_string())? {
            let e = e.map_err(|er| er.to_string())?;
            let name = e.file_name();
            let s = e.path();
            let d = dst.join(&name);
            if s.is_dir() {
                copy_tree(&s, &d, overwrite)?;
            } else if overwrite || !d.exists() {
                std::fs::copy(&s, &d).map_err(|er| format!("{}: {er}", d.display()))?;
            }
        }
        Ok(())
    }
    // Код — всегда свежий.
    for f in ["server.js", "engine.js"] {
        std::fs::copy(bundle.join(f), dest.join(f)).map_err(|e| format!("{f}: {e}"))?;
    }
    // Публичные страницы — перезаписываем, кроме звуков.
    let pub_src = bundle.join("public");
    let pub_dst = dest.join("public");
    std::fs::create_dir_all(&pub_dst).map_err(|e| e.to_string())?;
    for e in std::fs::read_dir(&pub_src).map_err(|e| e.to_string())? {
        let e = e.map_err(|er| er.to_string())?;
        if e.file_name() == "sounds" {
            copy_tree(&e.path(), &pub_dst.join("sounds"), false)?;
        } else if e.path().is_dir() {
            copy_tree(&e.path(), &pub_dst.join(e.file_name()), true)?;
        } else {
            std::fs::copy(e.path(), pub_dst.join(e.file_name()))
                .map_err(|er| er.to_string())?;
        }
    }
    // Слоистое наследование конфига: `config.default.json` — заводские
    // дефолты из бандла — перезаписываем КАЖДЫЙ деплой (с обновлением
    // приложения приезжают новые фичи/исправления дефолтов), а
    // `config.json` — конфиг пользователя, только первый раз. server.js
    // при загрузке deep-fill'ит недостающие ключи из дефолтов: тюнинг
    // стримера священен, но новые поля доезжают до всех пользователей.
    std::fs::copy(bundle.join("config.json"), dest.join("config.default.json"))
        .map_err(|e| format!("config.default.json: {e}"))?;
    if !dest.join("config.json").exists() {
        std::fs::copy(bundle.join("config.json"), dest.join("config.json"))
            .map_err(|e| format!("config.json: {e}"))?;
    }
    Ok(())
}

/// Убить node.exe прошлого запуска лаунчера (зомби после taskkill /F).
/// Безопасность: pid писали мы сами + образ обязан быть node.exe.
#[cfg(windows)]
fn reap_zombies(data_dir: &Path) {
    let Ok(pid_s) = std::fs::read_to_string(data_dir.join("efir-timer").join("node.pid")) else {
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
                    // szExeFile — UTF-16 без гарантии нуль-терминации на полной длине.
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
                tracing::info!(pid, "efir-timer: зомби прошлого запуска убит");
            }
        }
    }
    let _ = std::fs::remove_file(data_dir.join("efir-timer").join("node.pid"));
}

#[cfg(not(windows))]
fn reap_zombies(_data_dir: &Path) {}

/// Выбор порта: сначала сохранённый в `<data>/efir-timer/port` (стабильные
/// ссылки в OBS между перезапусками), затем скан вверх от BASE_PORT.
/// `bad` — порты, на которых процесс уже умирал этой сессией (зомби-метки).
fn pick_port(data_dir: &Path, bad: &std::collections::HashSet<u16>) -> Option<u16> {
    let saved: Option<u16> = std::fs::read_to_string(data_dir.join("efir-timer").join("port"))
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
    let _ = std::fs::write(data_dir.join("efir-timer").join("port"), port.to_string());
}

/// Ключ мутирующих эндпоинтов движка (POST /api/action, /api/config).
/// Движок слушает все интерфейсы ради телефонного пульта по LAN — без
/// ключа любой в сети (или CSRF с вредоносной страницы) управлял бы
/// таймером. Генерируется один раз и персистится рядом с портом.
pub fn token(data_dir: &Path) -> String {
    let f = data_dir.join("efir-timer").join("token");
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

impl EfirNode {
    pub fn new(data_dir: PathBuf) -> Arc<Self> {
        Arc::new(Self {
            port: AtomicU16::new(0),
            spawn_lock: Mutex::new(()),
            data_dir,
            bad_ports: std::sync::Mutex::new(std::collections::HashSet::new()),
            fail_streak: std::sync::atomic::AtomicU32::new(0),
            last_error: std::sync::Mutex::new(String::new()),
        })
    }

    /// Ключ мутирующих эндпоинтов этого инстанса (persisted рядом с портом).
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
    /// Запускается один раз из setup.
    pub async fn supervise(self: Arc<Self>) {
        // Зомби-прошлых-запусков: kill_on_drop не срабатывает при taskkill /F,
        // иначе зомби копятся и порт дрейфует вверх каждый рестарт, ломая
        // OBS-ссылки. pid-файл пишем сами — чужой процесс не пострадает;
        // имя образа проверяем от переиспользования PID.
        reap_zombies(&self.data_dir);
        let mut backoff = 2u64;
        loop {
            match self.clone().spawn_once().await {
                Ok(code) => {
                    tracing::warn!(?code, "efir-timer: процесс завершился — рестарт");
                    self.port.store(0, Ordering::Relaxed);
                    backoff = (backoff * 2).min(60);
                }
                Err(e) => {
                    tracing::warn!(error = %e, "efir-timer: не удалось запустить");
                    self.port.store(0, Ordering::Relaxed);
                    self.fail_streak
                        .fetch_add(1, Ordering::Relaxed);
                    if let Ok(mut g) = self.last_error.lock() {
                        *g = e;
                    }
                    backoff = (backoff * 2).min(120);
                }
            }
            tokio::time::sleep(std::time::Duration::from_secs(backoff)).await;
        }
    }

    /// Порты, на которых движок умирал в первые секунды (заняты зомби) —
    /// не выбирать повторно в этой сессии.
    fn bad_ports(&self) -> std::collections::HashSet<u16> {
        self.bad_ports
            .lock()
            .map(|g| g.clone())
            .unwrap_or_default()
    }

    async fn spawn_once(self: Arc<Self>) -> Result<Option<i32>, String> {
        let _guard = self.spawn_lock.lock().await;
        let dir = self.data_dir.join("efir-timer");
        std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
        // Самолечение: если бандл в ресурсах недоступен (битое обновление,
        // exe запущен вне установочной папки), но развёртывание в app-data
        // уже полное — работаем на нём. Движку бандл нужен только для
        // деплоя, в рантайме он живёт из app-data.
        let deployed_ok = dir.join("server.js").is_file()
            && dir.join("engine.js").is_file()
            && dir.join("public").join("timer.html").is_file()
            && dir.join("config.json").is_file();
        match bundle_dir() {
            Some(bundle) => deploy(&bundle, &dir)?,
            None if deployed_ok => {
                tracing::warn!("efir-timer: бандл не найден в ресурсах — использую существующее развёртывание");
            }
            None => return Err("бандл efir-timer не найден в ресурсах".into()),
        }
        // Самолечебная копия node.exe в app-data — переживает битые
        // обновления, когда resources пропадают из-под exe.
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
            pick_port(&self.data_dir, &self.bad_ports()).ok_or("нет свободного порта 8741+")?;

        // stdout/stderr — в лог-файл рядом с развёрнутой копией: без него
        // падения node невидимы (уже ловили молчаливый exit 1).
        let logf = std::fs::OpenOptions::new()
            .create(true)
            .append(true)
            .open(dir.join("node.log"))
            .map_err(|e| format!("node.log: {e}"))?;
        let logf2 = logf.try_clone().map_err(|e| e.to_string())?;
        // Метка инстанса: порт может занять чужой/зависший node (уже ловили
        // зомби смоук-теста) — проба сверяет заголовок, иначе рестарт.
        let instance = format!("{}-{}", std::process::id(), port);
        let mut cmd = tokio::process::Command::new(node);
        cmd.arg("server.js")
            .current_dir(&dir)
            .env("EFIR_PORT", port.to_string())
            .env("EFIR_INSTANCE", &instance)
            .env("EFIR_TOKEN", token(&self.data_dir))
            .envs(crate::overlay::gifts_dir().map(|d| ("EFIR_GIFTS_DIR", d)))
            .envs(crate::overlay::gifts_catalog_path().map(|p| ("EFIR_GIFTS_JSON", p)))
            .stdout(std::process::Stdio::from(logf))
            .stderr(std::process::Stdio::from(logf2))
            .stdin(std::process::Stdio::null())
            .kill_on_drop(true);
        #[cfg(windows)]
        cmd.creation_flags(0x0800_0000); // CREATE_NO_WINDOW

        let mut child = cmd.spawn().map_err(|e| format!("spawn node: {e}"))?;

        // Подождать готовности HTTP (до 5с), затем считать запущенным.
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
                        .get("x-efir-instance")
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
            return Err("efir-timer не ответил на /api/state за 5с".into());
        }
        save_port(&self.data_dir, port);
        if let Some(id) = child.id() {
            // Append, не overwrite: при серии force-kill зомби копятся,
            // реапер должен знать их всех, иначе старшие держат порты вечно.
            let pf = self.data_dir.join("efir-timer").join("node.pid");
            let mut hist = std::fs::read_to_string(&pf).unwrap_or_default();
            hist.push_str(&format!("{id}
"));
            let _ = std::fs::write(&pf, hist);
        }
        self.fail_streak.store(0, Ordering::Relaxed);
        if let Ok(mut g) = self.last_error.lock() {
            g.clear();
        }
        self.port.store(port, Ordering::Relaxed);
        tracing::info!(port, "efir-timer запущен");
        // Ждём завершения процесса — supervise перезапустит с backoff.
        let st = child.wait().await.map_err(|e| e.to_string())?;
        Ok(st.code())
    }

    /// POST /api/action в движок — fire-and-forget с малым таймаутом.
    pub async fn post_action(&self, body: Value) -> Result<(), String> {
        let Some(base) = self.base_url() else {
            return Err("efir-timer не запущен".into());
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

    /// GET-прокси для фронта (CORS/CSP вебвью не мешает).
    pub async fn proxy_get(&self, path: &str) -> Result<Value, String> {
        let Some(base) = self.base_url() else {
            return Err("efir-timer не запущен".into());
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

    /// Событие стрима → команды движку. Пусто — событие не для таймера.
    pub fn map_event(raw: &RawStreamEvent) -> Vec<Value> {
        let nick = if raw.unique_id.is_empty() {
            raw.user.clone()
        } else {
            raw.unique_id.clone()
        };
        match raw.event_kind.as_str() {
            "gift" => {
                let count = raw.count.max(1);
                // cost в движке — за единицу; coins в событии — за всю серию.
                let cost = if count > 0 { raw.coins / count as i64 } else { raw.coins };
                let gid = raw.gift_id.map(|g| g.to_string()).unwrap_or_default();
                vec![json!({
                    "type": "gift",
                    "gift": {
                        "gift_id": gid,
                        "ids": [gid],
                        "name": raw.raw_name,
                        "cost": cost,
                        "count": count,
                        "nickname": nick,
                        "avatar": raw.avatar_url,
                        "icon": "",
                    }
                })]
            }
            "like" => vec![json!({ "type": "like", "count": raw.count.max(1) })],
            "subscribe" => vec![json!({ "type": "sub", "nick": nick })],
            "comment" => {
                let mut out =
                    vec![json!({ "type": "command", "nick": nick, "cmd": raw.raw_name })];
                let t = raw.raw_name.trim();
                if t.len() <= 2 && !t.is_empty() && t.chars().all(|c| c.is_ascii_digit()) {
                    if let Ok(n) = t.parse::<u32>() {
                        out.push(json!({ "type": "card", "nick": nick, "num": n }));
                    }
                }
                out
            }
            _ => Vec::new(),
        }
    }
}

/// Мост событий: подписка на game_events, пересылка в движок.
/// Fire-and-forget — таймер не должен тормозить пайплайн.
pub async fn bridge(
    node: Arc<EfirNode>,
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
        for body in EfirNode::map_event(&raw) {
            let n = node.clone();
            tauri::async_runtime::spawn(async move {
                if let Err(e) = n.post_action(body).await {
                    tracing::debug!(error = %e, "efir-timer: action не доставлен");
                }
            });
        }
    }
}
