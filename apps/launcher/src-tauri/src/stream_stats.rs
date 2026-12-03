//! Stream session statistics («Рост эфира») — per-minute counters for
//! every broadcast: comments, likes, gifts+coins, follows, shares, joins,
//! subs, unique chatters and viewer counts, tagged with the game that was
//! running. Powers the «Статистика» page: which content actually pulls
//! the stream forward.
//!
//! Architecture: `StatsCore` is pure — no IO, no Tauri, time arrives as
//! an argument, so every rule is unit-testable. `StreamStats` is the
//! async wrapper: session files in `<data_dir>/stream_stats/`, atomic
//! writes (`.tmp` + rename), 30 s flush task, 90-file rotation.

use std::collections::{HashMap, HashSet};
use std::sync::Arc;
use tokio::sync::Mutex;

use crate::types::RawStreamEvent;

// ---------------------------------------------------------------- core types

#[derive(Debug, Clone, Default, serde::Serialize, serde::Deserialize)]
pub struct MinuteBucket {
    /// Unix-секунды начала минуты.
    pub t: i64,
    pub comments: u32,
    pub likes: u32,
    pub gifts: u32,
    pub coins: i64,
    pub follows: u32,
    pub shares: u32,
    pub joins: u32,
    pub subs: u32,
    /// Уникальные комментаторы минуты.
    pub chatters: u32,
    #[serde(default)]
    pub viewers: Option<u32>,
    #[serde(default)]
    pub game: Option<String>,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct GifterRow {
    pub user: String,
    pub unique_id: String,
    pub coins: i64,
}

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct StreamSession {
    pub id: String,
    pub started_ms: i64,
    pub ended_ms: i64,
    pub sources: Vec<String>,
    #[serde(default)]
    pub minutes: Vec<MinuteBucket>,
    pub unique_viewers: u32,
    #[serde(default)]
    pub top_gifters: Vec<GifterRow>,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct GameSummary {
    /// "" = минуты без активной игры.
    pub game: String,
    pub minutes: u32,
    pub coins: i64,
    pub comments: u32,
    pub coins_per_hour: f64,
    pub comments_per_min: f64,
    pub avg_viewers: Option<f64>,
}

/// События, которые считаются статистикой эфира. Синтетика внутренних
/// подсистем (timer/shop/poll/queue/goal) сюда не входит — она не
/// активность зрителей.
const STATS_KINDS: &[&str] = &[
    "gift",
    "donation",
    "like",
    "comment",
    "follow",
    "share",
    "subscribe",
    "join",
];
const STATS_SOURCES: &[&str] = &["tiktok", "donationalerts", "simulator"];

/// Сессия закрывается после 15 минут тишины или на 1440 минутах (сутки).
const IDLE_CLOSE_MS: i64 = 15 * 60 * 1000;
const MAX_SESSION_MINUTES: usize = 1440;
const MAX_UNIQUES: usize = 100_000;
const MAX_GIFTERS: usize = 5_000;
const TOP_GIFTERS: usize = 20;

/// Валидация id сессии по `^[0-9]{8}-[0-9]{6}$` — id становится именем
/// файла, поэтому команда обязана отклонять всё остальное (path traversal).
pub fn valid_session_id(id: &str) -> bool {
    let b = id.as_bytes();
    b.len() == 15
        && b[8] == b'-'
        && b.iter()
            .enumerate()
            .all(|(i, c)| i == 8 || c.is_ascii_digit())
}

/// Ключ зрителя: стабильный unique_id, фолбэк — nickname.
fn viewer_key(raw: &RawStreamEvent) -> String {
    let k = if raw.unique_id.trim().is_empty() {
        raw.user.trim()
    } else {
        raw.unique_id.trim()
    };
    k.to_lowercase()
}

/// `YYYYMMDD-HHMMSS` в UTC из unix-ms — без chrono (её нет в зависимостях).
pub fn session_id_of(ms: i64) -> String {
    let secs = ms.div_euclid(1000);
    let days = secs.div_euclid(86_400);
    let sod = secs.rem_euclid(86_400);
    let (y, mo, d) = civil_from_days(days);
    format!(
        "{:04}{:02}{:02}-{:02}{:02}{:02}",
        y,
        mo,
        d,
        sod / 3600,
        (sod / 60) % 60,
        sod % 60
    )
}

/// Days since 1970-01-01 → (year, month, day) в UTC. Итеративно —
/// для реальных дат это считанные десятки шагов, зато очевидно верно
/// (проверено против эталонного календаря на високосных границах).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let leap = |y: i64| (y % 4 == 0 && y % 100 != 0) || y % 400 == 0;
    let mut y = 1970i64;
    let mut days = z;
    while days < 0 {
        y -= 1;
        days += if leap(y) { 366 } else { 365 };
    }
    loop {
        let len = if leap(y) { 366 } else { 365 };
        if days < len {
            break;
        }
        days -= len;
        y += 1;
    }
    const MDAYS: [i64; 12] = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    let mut m = 1u32;
    let mut d = days;
    for (i, &len) in MDAYS.iter().enumerate() {
        let len = if i == 1 && leap(y) { len + 1 } else { len };
        if d < len {
            m = i as u32 + 1;
            break;
        }
        d -= len;
    }
    (y, m, (d + 1) as u32)
}

pub struct StatsCore {
    /// Открытая сессия + рабочие множества.
    open: Option<OpenSession>,
    /// Закрытые сессии, ждущие персиста (wrapper забирает drain()).
    closed: std::collections::VecDeque<StreamSession>,
    last_event_ms: i64,
}

struct OpenSession {
    session: StreamSession,
    /// minute-start-t → index в session.minutes.
    minute_idx: HashMap<i64, usize>,
    uniques: HashSet<String>,
    gifters: HashMap<String, GifterRow>,
    /// Комментаторы текущей минуты — сбрасываются при смене минуты.
    cur_minute: i64,
    cur_chatters: HashSet<String>,
    dirty: bool,
}

impl Default for StatsCore {
    fn default() -> Self {
        Self::new()
    }
}

impl StatsCore {
    pub fn new() -> Self {
        Self {
            open: None,
            closed: std::collections::VecDeque::new(),
            last_event_ms: 0,
        }
    }

    pub fn last_event_ms(&self) -> i64 {
        self.last_event_ms
    }

    #[cfg(test)]
    fn closed_count(&self) -> usize {
        self.closed.len()
    }

    /// Открытая сессия есть и изменилась с последнего сброса.
    pub fn dirty_open(&self) -> bool {
        self.open.as_ref().map(|o| o.dirty).unwrap_or(false)
    }

    pub fn open_session(&self) -> Option<&StreamSession> {
        self.open.as_ref().map(|o| &o.session)
    }

    pub fn mark_clean(&mut self) {
        if let Some(o) = self.open.as_mut() {
            o.dirty = false;
        }
    }

    /// Забрать закрытые сессии для персиста.
    pub fn drain_closed(&mut self) -> impl Iterator<Item = StreamSession> + '_ {
        self.closed.drain(..)
    }

    fn close_open(&mut self, ended_ms: i64) {
        if let Some(mut o) = self.open.take() {
            o.session.ended_ms = ended_ms;
            finalize_session(&mut o);
            self.closed.push_back(o.session);
        }
    }

    /// Проверка таймаута — вызывается периодически и в начале note().
    pub fn tick(&mut self, now_ms: i64) {
        if let Some(o) = &self.open {
            let idle = now_ms - self.last_event_ms >= IDLE_CLOSE_MS;
            let overlong = o.session.minutes.len() >= MAX_SESSION_MINUTES;
            if idle || overlong {
                self.close_open(self.last_event_ms.max(o.session.started_ms));
            }
        }
    }

    fn minute_bucket(&mut self, minute_t: i64, now_ms: i64) -> Option<usize> {
        self.tick(now_ms);
        if self.open.is_none() {
            self.open = Some(OpenSession {
                session: StreamSession {
                    id: session_id_of(now_ms),
                    started_ms: now_ms,
                    ended_ms: 0,
                    sources: Vec::new(),
                    minutes: Vec::new(),
                    unique_viewers: 0,
                    top_gifters: Vec::new(),
                },
                minute_idx: HashMap::new(),
                uniques: HashSet::new(),
                gifters: HashMap::new(),
                cur_minute: minute_t,
                cur_chatters: HashSet::new(),
                dirty: false,
            });
        }
        let o = self.open.as_mut()?;
        if let Some(&i) = o.minute_idx.get(&minute_t) {
            return Some(i);
        }
        if o.session.minutes.len() >= MAX_SESSION_MINUTES {
            return None;
        }
        o.session.minutes.push(MinuteBucket {
            t: minute_t,
            ..Default::default()
        });
        let i = o.session.minutes.len() - 1;
        o.minute_idx.insert(minute_t, i);
        Some(i)
    }

    pub fn note(&mut self, raw: &RawStreamEvent, now_ms: i64, game: Option<&str>) {
        if !STATS_SOURCES.contains(&raw.source.as_str()) {
            return;
        }
        if !STATS_KINDS.contains(&raw.event_kind.as_str()) {
            return;
        }
        self.tick(now_ms);
        self.last_event_ms = self.last_event_ms.max(now_ms);
        let minute_t = (now_ms.div_euclid(1000) / 60) * 60;
        let key = viewer_key(raw);

        let Some(idx) = self.minute_bucket(minute_t, now_ms) else {
            return;
        };
        let Some(o) = self.open.as_mut() else { return };
        o.dirty = true;

        if !o.session.sources.contains(&raw.source) {
            o.session.sources.push(raw.source.clone());
        }

        // Уникальные зрители — любой вид события с непустым ключом.
        let fits = o.uniques.len() < MAX_UNIQUES || o.uniques.contains(&key);
        if !key.is_empty() && fits && o.uniques.insert(key.clone()) {
            o.session.unique_viewers = o.uniques.len() as u32;
        }

        // Комментаторы текущей минуты.
        if minute_t != o.cur_minute {
            // Минута закрылась — зафиксировать набранное.
            let count = o.cur_chatters.len() as u32;
            if let Some(&pi) = o.minute_idx.get(&o.cur_minute) {
                o.session.minutes[pi].chatters = count;
            }
            o.cur_minute = minute_t;
            o.cur_chatters.clear();
        }

        match raw.event_kind.as_str() {
            "comment" => {
                o.session.minutes[idx].comments += 1;
                if !key.is_empty() {
                    o.cur_chatters.insert(key.clone());
                    // Текущая минута — счётчик сразу, чтобы live-вид был точным.
                    let n = o.cur_chatters.len() as u32;
                    o.session.minutes[idx].chatters = n;
                }
            }
            "like" => o.session.minutes[idx].likes += raw.count.max(0) as u32,
            "gift" | "donation" => {
                o.session.minutes[idx].gifts += 1;
                o.session.minutes[idx].coins += raw.coins.max(0);
                if !key.is_empty() && raw.coins > 0 {
                    if let Some(row) = o.gifters.get_mut(&key) {
                        row.coins += raw.coins;
                        if !raw.user.trim().is_empty() {
                            row.user = raw.user.clone();
                        }
                    } else if o.gifters.len() < MAX_GIFTERS {
                        o.gifters.insert(
                            key.clone(),
                            GifterRow {
                                user: raw.user.clone(),
                                unique_id: raw.unique_id.clone(),
                                coins: raw.coins,
                            },
                        );
                    }
                }
            }
            "follow" => o.session.minutes[idx].follows += 1,
            "share" => o.session.minutes[idx].shares += 1,
            "join" => o.session.minutes[idx].joins += 1,
            "subscribe" => o.session.minutes[idx].subs += 1,
            _ => {}
        }
        if let Some(g) = game {
            o.session.minutes[idx].game = Some(g.to_string());
        }
    }

    /// Число зрителей из сайдкара — пишется в текущую минуту открытой
    /// сессии. Сессию НЕ открывает (статистика существует ради событий).
    pub fn set_viewers(&mut self, count: u32, now_ms: i64) {
        self.tick(now_ms);
        let minute_t = (now_ms.div_euclid(1000) / 60) * 60;
        if let Some(o) = self.open.as_mut() {
            if let Some(&idx) = o.minute_idx.get(&minute_t) {
                o.session.minutes[idx].viewers = Some(count);
                o.dirty = true;
            }
        }
    }
}

/// Перед закрытием: отсортировать источники, собрать топ донатеров.
fn finalize_session(o: &mut OpenSession) {
    // Дописать чаттеров незакрытой минуты.
    let count = o.cur_chatters.len() as u32;
    if let Some(&pi) = o.minute_idx.get(&o.cur_minute) {
        o.session.minutes[pi].chatters = count;
    }
    o.session.minutes.sort_by_key(|m| m.t);
    let mut rows: Vec<GifterRow> = o.gifters.values().cloned().collect();
    rows.sort_by_key(|r| std::cmp::Reverse(r.coins));
    rows.truncate(TOP_GIFTERS);
    o.session.top_gifters = rows;
}

/// Разбивка минут сессии по играм — «какая игра даёт монеты».
pub fn summarize(session: &StreamSession) -> Vec<GameSummary> {
    let mut order: Vec<String> = Vec::new();
    let mut acc: HashMap<String, (u32, i64, u32, u64, u32)> = HashMap::new();
    for m in &session.minutes {
        let g = m.game.clone().unwrap_or_default();
        if !acc.contains_key(&g) {
            order.push(g.clone());
        }
        let e = acc.entry(g).or_insert((0, 0, 0, 0, 0));
        e.0 += 1;
        e.1 += m.coins;
        e.2 += m.comments;
        if let Some(v) = m.viewers {
            e.3 += v as u64;
            e.4 += 1;
        }
    }
    order
        .into_iter()
        .map(|g| {
            let (minutes, coins, comments, vsum, vcount) = acc[&g];
            let minutes_f = minutes.max(1) as f64;
            GameSummary {
                game: g,
                minutes,
                coins,
                comments,
                coins_per_hour: coins as f64 / minutes_f * 60.0,
                comments_per_min: comments as f64 / minutes_f,
                avg_viewers: if vcount > 0 {
                    Some(vsum as f64 / vcount as f64)
                } else {
                    None
                },
            }
        })
        .collect()
}

// ---------------------------------------------------------------- wrapper

pub struct StreamStats {
    core: Arc<Mutex<StatsCore>>,
    dir: std::path::PathBuf,
}

impl StreamStats {
    pub fn new(data_dir: &std::path::Path) -> Arc<Self> {
        let dir = data_dir.join("stream_stats");
        if let Err(e) = std::fs::create_dir_all(&dir) {
            tracing::warn!("stream_stats dir: {e}");
        }
        Arc::new(Self {
            core: Arc::new(Mutex::new(StatsCore::new())),
            dir,
        })
    }

    /// Фоновая задача: раз в 30 с — tick (закрытие по тишине), сброс
    /// закрытых сессий, персист изменённой открытой, ротация. Запускается
    /// из lib.rs через `tauri::async_runtime::spawn` — `tokio::spawn`
    /// внутри `new()` паникует, потому что Tauri вызывает setup вне
    /// контекста реактора.
    pub async fn run(self: Arc<Self>) {
        let mut interval = tokio::time::interval(std::time::Duration::from_secs(30));
        interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
        loop {
            interval.tick().await;
            self.maintenance().await;
        }
    }

    pub fn core(&self) -> Arc<Mutex<StatsCore>> {
        self.core.clone()
    }

    /// Точка входа из mapper_loop — событие + активная игра (если есть).
    pub async fn note_raw(&self, raw: &RawStreamEvent, game: Option<String>) {
        let now = crate::types::now_ms() as i64;
        let closed = {
            let mut core = self.core.lock().await;
            core.note(raw, now, game.as_deref());
            core.drain_closed().collect::<Vec<_>>()
        };
        for s in closed {
            self.persist(&s);
        }
    }

    pub async fn set_viewers(&self, count: u32) {
        let now = crate::types::now_ms() as i64;
        let mut core = self.core.lock().await;
        core.set_viewers(count, now);
    }

    pub async fn last_event_ms(&self) -> i64 {
        self.core.lock().await.last_event_ms()
    }

    /// Текущая открытая сессия — id нужен профилям зрителей.
    pub async fn current_session_id(&self) -> Option<String> {
        self.core.lock().await.open_session().map(|s| s.id.clone())
    }

    async fn maintenance(&self) {
        let now = crate::types::now_ms() as i64;
        let (closed, open_snapshot) = {
            let mut core = self.core.lock().await;
            core.tick(now);
            let closed: Vec<StreamSession> = core.drain_closed().collect();
            let snap = if core.dirty_open() {
                core.mark_clean();
                core.open_session().cloned()
            } else {
                None
            };
            (closed, snap)
        };
        for s in &closed {
            self.persist(s);
        }
        if let Some(s) = open_snapshot {
            self.persist(&s);
        }
        self.rotate();
    }

    /// Атомарная запись `<id>.json` (tmp + rename) — как game_results.
    fn persist(&self, session: &StreamSession) {
        let file = self.dir.join(format!("{}.json", session.id));
        let tmp = self.dir.join(format!("{}.json.tmp", session.id));
        match serde_json::to_string(session) {
            Ok(text) => {
                if let Err(e) = std::fs::write(&tmp, text) {
                    tracing::warn!("stream_stats persist tmp: {e}");
                    return;
                }
                if let Err(e) = std::fs::rename(&tmp, &file) {
                    tracing::warn!("stream_stats persist rename: {e}");
                }
            }
            Err(e) => tracing::warn!("stream_stats serialize: {e}"),
        }
    }

    /// Храним не больше 90 файлов — старые по имени (оно же время старта).
    fn rotate(&self) {
        let mut names: Vec<String> = match std::fs::read_dir(&self.dir) {
            Ok(rd) => rd
                .filter_map(|e| e.ok())
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| n.ends_with(".json"))
                .collect(),
            Err(e) => {
                tracing::warn!("stream_stats rotate read_dir: {e}");
                return;
            }
        };
        names.sort();
        while names.len() > 90 {
            let victim = names.remove(0);
            if let Err(e) = std::fs::remove_file(self.dir.join(&victim)) {
                tracing::warn!("stream_stats rotate remove {victim}: {e}");
                break;
            }
        }
    }

    /// Список сессий для команды — файлы с диска + открытая (если её ещё
    /// нет на диске). Новые сверху.
    pub async fn list(&self) -> Vec<serde_json::Value> {
        let mut out: Vec<serde_json::Value> = Vec::new();
        if let Ok(rd) = std::fs::read_dir(&self.dir) {
            let mut names: Vec<String> = rd
                .filter_map(|e| e.ok())
                .map(|e| e.file_name().to_string_lossy().into_owned())
                .filter(|n| n.ends_with(".json"))
                .collect();
            names.sort_by(|a, b| b.cmp(a));
            for n in names {
                if let Ok(text) = std::fs::read_to_string(self.dir.join(&n)) {
                    if let Ok(s) = serde_json::from_str::<StreamSession>(&text) {
                        out.push(list_row(&s, false));
                    }
                }
            }
        }
        let open = self.core.lock().await.open_session().cloned();
        if let Some(s) = open {
            // Открытая либо свежее всех (вставка в начало), либо уже есть.
            if !out.iter().any(|r| r["id"] == s.id) {
                out.insert(0, list_row(&s, true));
            } else {
                // Обновить строку live-флагом и свежими счётчиками.
                for r in out.iter_mut() {
                    if r["id"] == s.id {
                        *r = list_row(&s, true);
                    }
                }
            }
        }
        out
    }

    pub async fn get(&self, id: &str) -> Option<(StreamSession, Vec<GameSummary>)> {
        // Сначала открытая — она может быть новее файла.
        {
            let core = self.core.lock().await;
            if let Some(s) = core.open_session() {
                if s.id == id {
                    let s = s.clone();
                    return Some((s.clone(), summarize(&s)));
                }
            }
        }
        let file = self.dir.join(format!("{id}.json"));
        let text = std::fs::read_to_string(file).ok()?;
        let s = serde_json::from_str::<StreamSession>(&text).ok()?;
        Some((s.clone(), summarize(&s)))
    }
}

fn list_row(s: &StreamSession, live: bool) -> serde_json::Value {
    let (mut coins, mut comments, mut likes) = (0i64, 0u32, 0u32);
    for m in &s.minutes {
        coins += m.coins;
        comments += m.comments;
        likes += m.likes;
    }
    serde_json::json!({
        "id": s.id,
        "started_ms": s.started_ms,
        "ended_ms": s.ended_ms,
        "sources": s.sources,
        "minutes": s.minutes.len(),
        "coins": coins,
        "comments": comments,
        "likes": likes,
        "unique_viewers": s.unique_viewers,
        "live": live,
    })
}

// ---------------------------------------------------------------- tests

#[cfg(test)]
mod tests {
    use super::*;

    fn raw(
        source: &str,
        kind: &str,
        user: &str,
        uid: &str,
        count: i32,
        coins: i64,
    ) -> RawStreamEvent {
        RawStreamEvent {
            source: source.into(),
            event_kind: kind.into(),
            user: user.into(),
            unique_id: uid.into(),
            avatar_url: String::new(),
            raw_name: String::new(),
            amount: count,
            count,
            coins,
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

    const T0: i64 = 1_700_000_000_000; // фиксированная точка отсчёта

    #[test]
    fn events_land_in_minute_buckets() {
        let mut c = StatsCore::new();
        c.note(&raw("tiktok", "comment", "a", "a", 1, 0), T0, None);
        c.note(&raw("tiktok", "comment", "a", "a", 1, 0), T0 + 5_000, None);
        c.note(&raw("tiktok", "like", "b", "b", 10, 0), T0 + 61_000, None);
        let s = c.open_session().unwrap();
        assert_eq!(s.minutes.len(), 2);
        assert_eq!(s.minutes[0].comments, 2);
        assert_eq!(s.minutes[1].likes, 10);
    }

    #[test]
    fn filters_sources_and_kinds() {
        let mut c = StatsCore::new();
        // Синтетика внутренних подсистем — не активность зрителей.
        c.note(&raw("timer", "comment", "a", "a", 1, 0), T0, None);
        c.note(&raw("shop", "gift", "a", "a", 1, 5), T0, None);
        c.note(&raw("tiktok", "gift_tick", "a", "a", 1, 0), T0, None);
        assert!(c.open_session().is_none());
        c.note(&raw("simulator", "comment", "a", "a", 1, 0), T0, None);
        assert!(c.open_session().is_some());
    }

    #[test]
    fn idle_gap_closes_and_reopens_session() {
        let mut c = StatsCore::new();
        c.note(&raw("tiktok", "comment", "a", "a", 1, 0), T0, None);
        let first_id = c.open_session().unwrap().id.clone();
        // 16 минут тишины → следующее событие открывает новую сессию.
        c.note(
            &raw("tiktok", "comment", "a", "a", 1, 0),
            T0 + 16 * 60_000,
            None,
        );
        assert_eq!(c.closed_count(), 1);
        assert_ne!(c.open_session().unwrap().id, first_id);
    }

    #[test]
    fn session_capped_at_1440_minutes() {
        let mut c = StatsCore::new();
        // 1500 минут подряд — по событию в минуту, без пауз.
        for m in 0..1500i64 {
            c.note(
                &raw("tiktok", "comment", "a", "a", 1, 0),
                T0 + m * 60_000,
                None,
            );
        }
        // После капа сессия закрылась и открылась новая.
        assert!(c.closed_count() >= 1);
        assert!(c.open_session().unwrap().minutes.len() <= MAX_SESSION_MINUTES);
    }

    #[test]
    fn uniques_by_uid_and_user_fallback() {
        let mut c = StatsCore::new();
        c.note(&raw("tiktok", "comment", "Nick", "stable", 1, 0), T0, None);
        c.note(
            &raw("tiktok", "comment", "Nick2", "STABLE", 1, 0),
            T0 + 1000,
            None,
        );
        c.note(
            &raw("tiktok", "comment", "NoUid", "", 1, 0),
            T0 + 2000,
            None,
        );
        c.note(
            &raw("tiktok", "comment", "nouid", "", 1, 0),
            T0 + 3000,
            None,
        );
        // stable+STABLE = один, nouid (фолбэк на user, lowercase) = один.
        assert_eq!(c.open_session().unwrap().unique_viewers, 2);
    }

    #[test]
    fn top_gifters_sorted_and_capped() {
        let mut c = StatsCore::new();
        for i in 0..25 {
            c.note(
                &raw(
                    "tiktok",
                    "gift",
                    &format!("u{i}"),
                    &format!("u{i}"),
                    1,
                    (i as i64) * 10,
                ),
                T0,
                None,
            );
        }
        c.tick(T0 + IDLE_CLOSE_MS + 1);
        let closed: Vec<_> = c.drain_closed().collect();
        assert_eq!(closed.len(), 1);
        let top = &closed[0].top_gifters;
        assert_eq!(top.len(), 20);
        assert_eq!(top[0].coins, 240);
        assert!(top.windows(2).all(|w| w[0].coins >= w[1].coins));
    }

    #[test]
    fn summarize_two_games_plus_no_game() {
        let mut c = StatsCore::new();
        // минута 1: без игры, минуты 2-3: race, минута 4: rings.
        c.note(&raw("tiktok", "comment", "a", "a", 1, 0), T0, None);
        c.note(
            &raw("tiktok", "gift", "g", "g", 1, 30),
            T0 + 60_000,
            Some("race"),
        );
        c.note(
            &raw("tiktok", "gift", "g", "g", 1, 30),
            T0 + 120_000,
            Some("race"),
        );
        c.note(
            &raw("tiktok", "comment", "a", "a", 1, 0),
            T0 + 180_000,
            Some("rings"),
        );
        c.tick(T0 + IDLE_CLOSE_MS + 200_000);
        let closed: Vec<_> = c.drain_closed().collect();
        let sums = summarize(&closed[0]);
        let race = sums.iter().find(|s| s.game == "race").unwrap();
        assert_eq!(race.minutes, 2);
        assert_eq!(race.coins, 60);
        assert!((race.coins_per_hour - 1800.0).abs() < 0.01);
        assert!(sums.iter().any(|s| s.game.is_empty()));
        assert!(sums.iter().any(|s| s.game == "rings"));
    }

    #[test]
    fn avg_viewers_partial_data() {
        let mut c = StatsCore::new();
        c.note(&raw("tiktok", "comment", "a", "a", 1, 0), T0, Some("race"));
        c.set_viewers(10, T0 + 1000);
        c.note(
            &raw("tiktok", "comment", "a", "a", 1, 0),
            T0 + 60_000,
            Some("race"),
        );
        // вторая минута без данных о зрителях.
        c.tick(T0 + 60_000 + IDLE_CLOSE_MS + 1);
        let closed: Vec<_> = c.drain_closed().collect();
        let sums = summarize(&closed[0]);
        let race = sums.iter().find(|s| s.game == "race").unwrap();
        assert_eq!(race.avg_viewers, Some(10.0));
    }

    #[test]
    fn viewers_do_not_open_session() {
        let mut c = StatsCore::new();
        c.set_viewers(42, T0);
        assert!(c.open_session().is_none());
    }

    #[test]
    fn session_id_format_utc() {
        // 2023-11-14T22:13:20Z = 1700000000 unix
        assert_eq!(session_id_of(1_700_000_000_000), "20231114-221320");
        assert!(session_id_of(T0).len() == 15);
    }

    #[test]
    fn invalid_session_ids_rejected() {
        assert!(valid_session_id("20231114-221320"));
        assert!(!valid_session_id("../etc/passwd"));
        assert!(!valid_session_id("2023111-221320"));
        assert!(!valid_session_id("20231114-22132"));
        assert!(!valid_session_id("20231114_221320"));
        assert!(!valid_session_id("2023111a-221320"));
        assert!(!valid_session_id(""));
    }

    #[tokio::test]
    async fn persist_roundtrip_and_rotation() {
        let dir = std::env::temp_dir().join(format!("chl-stats-{}", uuid::Uuid::new_v4()));
        let stats = StreamStats::new(&dir);
        let raw = raw("tiktok", "comment", "a", "a", 1, 0);
        stats.note_raw(&raw, None).await;
        // Закрыть сессию тиком с «будущим» временем — через core напрямую.
        {
            let core_arc = stats.core();
            let mut core = core_arc.lock().await;
            core.tick(crate::types::now_ms() as i64 + IDLE_CLOSE_MS + 1000);
        }
        stats.maintenance().await;
        let files: Vec<_> = std::fs::read_dir(dir.join("stream_stats"))
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".json"))
            .collect();
        assert_eq!(files.len(), 1);
        // Список и get roundtrip.
        let list = stats.list().await;
        assert_eq!(list.len(), 1);
        let id = list[0]["id"].as_str().unwrap().to_string();
        assert!(stats.get(&id).await.is_some());
        // Ротация: подложить 95 файлов со старыми именами.
        for i in 0..95 {
            std::fs::write(
                dir.join("stream_stats")
                    .join(format!("20000101-{i:06}.json")),
                "{}",
            )
            .unwrap();
        }
        stats.rotate();
        let after: Vec<_> = std::fs::read_dir(dir.join("stream_stats"))
            .unwrap()
            .filter_map(|e| e.ok())
            .filter(|e| e.file_name().to_string_lossy().ends_with(".json"))
            .collect();
        assert_eq!(after.len(), 90);
        std::fs::remove_dir_all(&dir).ok();
    }
}
