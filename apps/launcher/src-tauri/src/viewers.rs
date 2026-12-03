//! Viewer profiles («Зрители») — long-term memory of who comes to the
//! streams: coins, comments, streak days, how many streams attended.
//! Pure `ViewersCore` for tests; `ViewerBook` is the async wrapper with
//! debounced atomic persist to `<data_dir>/viewers.json`.

use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::Mutex;

use crate::types::RawStreamEvent;

#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct ViewerProfile {
    pub key: String,
    pub nick: String,
    #[serde(default)]
    pub avatar_url: String,
    pub first_seen_ms: i64,
    pub last_seen_ms: i64,
    pub streams: u32,
    #[serde(default)]
    pub last_stream_id: String,
    pub streak_days: u32,
    /// Unix-день UTC последнего визита — серия считается по нему.
    pub last_day: i64,
    pub coins: i64,
    pub gifts: u32,
    pub comments: u32,
    pub likes: u64,
}

const MAX_PROFILES: usize = 50_000;
const KINDS: &[&str] = &[
    "gift",
    "donation",
    "like",
    "comment",
    "follow",
    "share",
    "subscribe",
    "join",
];

pub struct ViewersCore {
    pub profiles: HashMap<String, ViewerProfile>,
}

impl Default for ViewersCore {
    fn default() -> Self {
        Self::new()
    }
}

impl ViewersCore {
    pub fn new() -> Self {
        Self {
            profiles: HashMap::new(),
        }
    }

    /// Unix-день UTC из unix-ms.
    fn day_of(ms: i64) -> i64 {
        ms.div_euclid(86_400_000)
    }

    /// Ключ зрителя — как в статистике: unique_id, фолбэк user.
    fn key_of(raw: &RawStreamEvent) -> String {
        let k = if raw.unique_id.trim().is_empty() {
            raw.user.trim()
        } else {
            raw.unique_id.trim()
        };
        k.to_lowercase()
    }

    pub fn note(&mut self, raw: &RawStreamEvent, now_ms: i64, stream_id: &str) {
        // Симулятор не пишем — тестовые события не должны засорять базу.
        if raw.source != "tiktok" && raw.source != "donationalerts" {
            return;
        }
        if !KINDS.contains(&raw.event_kind.as_str()) {
            return;
        }
        let key = Self::key_of(raw);
        if key.is_empty() {
            return;
        }
        if !self.profiles.contains_key(&key) {
            if self.profiles.len() >= MAX_PROFILES {
                self.evict();
            }
            if self.profiles.len() >= MAX_PROFILES {
                return; // эвиктить нечего — новые не добавляем
            }
            self.profiles.insert(
                key.clone(),
                ViewerProfile {
                    key: key.clone(),
                    nick: raw.user.clone(),
                    avatar_url: raw.avatar_url.clone(),
                    first_seen_ms: now_ms,
                    last_seen_ms: now_ms,
                    streams: 0,
                    last_stream_id: String::new(),
                    streak_days: 1,
                    last_day: Self::day_of(now_ms),
                    coins: 0,
                    gifts: 0,
                    comments: 0,
                    likes: 0,
                },
            );
        }
        let day = Self::day_of(now_ms);
        let p = self.profiles.get_mut(&key).expect("just inserted");
        p.last_seen_ms = now_ms;
        if !raw.user.trim().is_empty() {
            p.nick = raw.user.clone();
        }
        if !raw.avatar_url.trim().is_empty() {
            p.avatar_url = raw.avatar_url.clone();
        }
        if stream_id != p.last_stream_id {
            p.streams += 1;
            p.last_stream_id = stream_id.to_string();
        }
        // Серия дней: тот же день — без изменений; следующий — +1; иначе 1.
        if day == p.last_day + 1 {
            p.streak_days += 1;
            p.last_day = day;
        } else if day != p.last_day {
            p.streak_days = 1;
            p.last_day = day;
        }
        match raw.event_kind.as_str() {
            "gift" | "donation" => {
                p.gifts += 1;
                p.coins += raw.coins.max(0);
            }
            "comment" => p.comments += 1,
            "like" => p.likes += raw.count.max(0) as u64,
            _ => {}
        }
    }

    /// Кап: удалить 10 % профилей с coins == 0 и самым старым last_seen.
    fn evict(&mut self) {
        let mut candidates: Vec<(String, i64)> = self
            .profiles
            .values()
            .filter(|p| p.coins == 0)
            .map(|p| (p.key.clone(), p.last_seen_ms))
            .collect();
        candidates.sort_by_key(|(_, seen)| *seen);
        let victims = MAX_PROFILES / 10;
        for (key, _) in candidates.into_iter().take(victims) {
            self.profiles.remove(&key);
        }
    }

    /// Топ для команды `viewers_top`.
    pub fn top(&self, by: &str, limit: usize) -> Vec<ViewerProfile> {
        let mut rows: Vec<ViewerProfile> = self.profiles.values().cloned().collect();
        match by {
            "coins" => rows.sort_by_key(|p| std::cmp::Reverse(p.coins)),
            "streams" => rows.sort_by_key(|p| std::cmp::Reverse(p.streams)),
            "streak" => rows.sort_by_key(|p| std::cmp::Reverse(p.streak_days)),
            _ => rows.sort_by_key(|p| std::cmp::Reverse(p.last_seen_ms)),
        }
        rows.truncate(limit);
        rows
    }
}

// ---------------------------------------------------------------- wrapper

pub struct ViewerBook {
    core: Arc<Mutex<ViewersCore>>,
    file: std::path::PathBuf,
    dirty: Arc<std::sync::atomic::AtomicBool>,
}

impl ViewerBook {
    pub fn new(data_dir: &std::path::Path) -> Arc<Self> {
        let file = data_dir.join("viewers.json");
        let core = match std::fs::read_to_string(&file) {
            Ok(text) => match serde_json::from_str::<HashMap<String, ViewerProfile>>(&text) {
                Ok(profiles) => ViewersCore { profiles },
                Err(e) => {
                    tracing::warn!("viewers.json broken, starting empty: {e}");
                    ViewersCore::new()
                }
            },
            Err(_) => ViewersCore::new(),
        };
        let this = Arc::new(Self {
            core: Arc::new(Mutex::new(core)),
            file,
            dirty: Arc::new(std::sync::atomic::AtomicBool::new(false)),
        });
        // Debounce-сброс раз в 10 с, атомарно (tmp + rename).
        let weak = Arc::downgrade(&this);
        tokio::spawn(async move {
            let mut interval = tokio::time::interval(std::time::Duration::from_secs(10));
            interval.set_missed_tick_behavior(tokio::time::MissedTickBehavior::Skip);
            loop {
                interval.tick().await;
                let Some(this) = weak.upgrade() else { break };
                if !this.dirty.swap(false, std::sync::atomic::Ordering::SeqCst) {
                    continue;
                }
                this.persist().await;
            }
        });
        this
    }

    pub async fn note_raw(&self, raw: &RawStreamEvent, stream_id: &str) {
        let now = crate::types::now_ms() as i64;
        let mut core = self.core.lock().await;
        core.note(raw, now, stream_id);
        // dirty — только если ключ реально учтён (симулятор и левые
        // источники отфильтрованы внутри note и профиля не создают).
        if core.profiles.contains_key(&ViewersCore::key_of(raw)) {
            self.dirty.store(true, std::sync::atomic::Ordering::SeqCst);
        }
    }

    async fn persist(&self) {
        let core = self.core.lock().await;
        let tmp = self.file.with_extension("json.tmp");
        match serde_json::to_string(&core.profiles) {
            Ok(text) => {
                if let Err(e) = std::fs::write(&tmp, text) {
                    tracing::warn!("viewers persist tmp: {e}");
                    return;
                }
                if let Err(e) = std::fs::rename(&tmp, &self.file) {
                    tracing::warn!("viewers persist rename: {e}");
                }
            }
            Err(e) => tracing::warn!("viewers serialize: {e}"),
        }
    }

    pub async fn count(&self) -> usize {
        self.core.lock().await.profiles.len()
    }

    pub async fn top(&self, by: &str, limit: usize) -> Vec<ViewerProfile> {
        self.core.lock().await.top(by, limit)
    }

    #[cfg(test)]
    pub fn core_handle(&self) -> Arc<Mutex<ViewersCore>> {
        self.core.clone()
    }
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

    const T0: i64 = 1_700_000_000_000;
    const DAY: i64 = 86_400_000;

    #[test]
    fn streams_counted_per_new_stream_id() {
        let mut c = ViewersCore::new();
        let r = raw("tiktok", "comment", "a", "a", 1, 0);
        c.note(&r, T0, "s1");
        c.note(&r, T0 + 1000, "s1"); // тот же эфир — не удваивается
        c.note(&r, T0 + 2000, "s2");
        assert_eq!(c.profiles["a"].streams, 2);
    }

    #[test]
    fn streak_same_next_gap_days() {
        let mut c = ViewersCore::new();
        let r = raw("tiktok", "comment", "a", "a", 1, 0);
        c.note(&r, T0, "s1");
        assert_eq!(c.profiles["a"].streak_days, 1);
        c.note(&r, T0 + 3_600_000, "s1"); // тот же день
        assert_eq!(c.profiles["a"].streak_days, 1);
        c.note(&r, T0 + DAY, "s1"); // следующий день
        assert_eq!(c.profiles["a"].streak_days, 2);
        c.note(&r, T0 + DAY * 4, "s1"); // пропуск двух дней
        assert_eq!(c.profiles["a"].streak_days, 1);
    }

    #[test]
    fn simulator_is_skipped() {
        let mut c = ViewersCore::new();
        c.note(&raw("simulator", "comment", "a", "a", 1, 0), T0, "s1");
        assert!(c.profiles.is_empty());
        c.note(
            &raw("donationalerts", "donation", "b", "b", 1, 100),
            T0,
            "s1",
        );
        assert_eq!(c.profiles.len(), 1);
    }

    #[test]
    fn key_fallback_to_user() {
        let mut c = ViewersCore::new();
        c.note(&raw("tiktok", "comment", "Nick", "", 1, 0), T0, "s1");
        assert!(c.profiles.contains_key("nick"));
    }

    #[test]
    fn eviction_at_cap_drops_zero_coin_oldest() {
        let mut c = ViewersCore::new();
        // Заполнить сверх капа мелко: эвикция должна удалить 10 % нулевых.
        for i in 0..MAX_PROFILES + 5 {
            let key = format!("u{i}");
            let r = raw("tiktok", "comment", &key, &key, 1, 0);
            c.note(&r, T0 + i as i64, "s1");
        }
        // монетный профиль выживает
        let payer = raw("tiktok", "gift", "payer", "payer", 1, 50);
        c.note(&payer, T0, "s1");
        assert!(c.profiles.len() <= MAX_PROFILES);
        assert!(c.profiles.contains_key("payer"));
    }

    #[test]
    fn counters_accumulate() {
        let mut c = ViewersCore::new();
        c.note(&raw("tiktok", "gift", "a", "a", 1, 30), T0, "s1");
        c.note(&raw("tiktok", "comment", "a", "a", 1, 0), T0 + 1, "s1");
        c.note(&raw("tiktok", "like", "a", "a", 15, 0), T0 + 2, "s1");
        let p = &c.profiles["a"];
        assert_eq!(p.coins, 30);
        assert_eq!(p.gifts, 1);
        assert_eq!(p.comments, 1);
        assert_eq!(p.likes, 15);
    }

    #[test]
    fn top_sorts() {
        let mut c = ViewersCore::new();
        for i in 0..5 {
            let key = format!("u{i}");
            c.note(
                &raw("tiktok", "gift", &key, &key, 1, i as i64 * 10),
                T0 + i as i64,
                "s1",
            );
        }
        let by_coins = c.top("coins", 3);
        assert_eq!(by_coins[0].coins, 40);
        assert_eq!(by_coins.len(), 3);
        let recent = c.top("recent", 2);
        assert_eq!(recent.len(), 2);
        assert!(recent[0].last_seen_ms >= recent[1].last_seen_ms);
    }

    #[tokio::test]
    async fn persist_roundtrip_and_broken_file() {
        let dir = std::env::temp_dir().join(format!("chl-viewers-{}", uuid::Uuid::new_v4()));
        std::fs::create_dir_all(&dir).unwrap();
        let book = ViewerBook::new(&dir);
        book.note_raw(&raw("tiktok", "comment", "a", "a", 1, 0), "s1")
            .await;
        book.persist().await;
        assert!(dir.join("viewers.json").exists());
        // перечитать
        let book2 = ViewerBook::new(&dir);
        assert_eq!(book2.count().await, 1);
        // битый файл → пустая база без паники
        std::fs::write(dir.join("viewers.json"), "{broken").unwrap();
        let book3 = ViewerBook::new(&dir);
        assert_eq!(book3.count().await, 0);
        std::fs::remove_dir_all(&dir).ok();
    }
}
