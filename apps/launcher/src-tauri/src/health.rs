//! Stream health monitor — the colored dot in the header answering
//! «всё ли в порядке с эфиром прямо сейчас». Pure `evaluate()` over
//! gathered inputs (no IO, no HTTP) so every row of the rules table is
//! unit-testable; `stream_health` command only assembles the inputs.

use crate::types::IntegrationStatus;

#[derive(Debug, Clone, PartialEq, serde::Serialize)]
pub struct Check {
    pub id: String,
    pub level: String,
    pub text: String,
}

#[derive(Debug, Clone, serde::Serialize)]
pub struct HealthReport {
    /// "ok" | "warn" | "bad" | "idle" — худший из проверок.
    pub level: String,
    pub checks: Vec<Check>,
}

pub struct HealthInputs {
    pub tiktok: IntegrationStatus,
    /// Unix-секунды последнего пинга/события сайдкара.
    pub tiktok_last_activity_s: Option<i64>,
    /// Unix-ms последнего учтённого события (0 — событий ещё не было).
    pub last_event_ms: i64,
    /// Порт оверлей-сервера поднят.
    pub overlay_port_up: bool,
    pub service_error: Option<String>,
    pub tts_muted: bool,
    /// Последняя ошибка синтеза/проигрывания TTS (сбрасывается первой
    /// успешной фразой) — иначе тишина в эфире невидима для стримера.
    pub tts_error: Option<String>,
    pub game_session_active: bool,
    /// Окно `overlay-overlay-game-<id>` существует.
    pub game_window_present: bool,
}

fn rank(level: &str) -> u8 {
    match level {
        "bad" => 3,
        "warn" => 2,
        "ok" => 1,
        _ => 0, // idle
    }
}

fn check(id: &str, level: &str, text: impl Into<String>) -> Check {
    Check {
        id: id.into(),
        level: level.into(),
        text: text.into(),
    }
}

pub fn evaluate(inputs: &HealthInputs, now_s: i64) -> HealthReport {
    let mut checks: Vec<Check> = Vec::new();

    // --- tiktok ---
    let live = matches!(inputs.tiktok, IntegrationStatus::Live);
    match &inputs.tiktok {
        IntegrationStatus::Live => checks.push(check("tiktok", "ok", "Эфир читается")),
        IntegrationStatus::Connecting | IntegrationStatus::Connected => {
            checks.push(check("tiktok", "warn", "Подключение к эфиру…"))
        }
        IntegrationStatus::Error(msg) => checks.push(check("tiktok", "bad", msg.clone())),
        IntegrationStatus::Disconnected => {
            checks.push(check("tiktok", "idle", "Эфир не подключён"))
        }
    }

    // --- heartbeat (только при Live) ---
    if live {
        if let Some(last) = inputs.tiktok_last_activity_s {
            let age = now_s - last;
            if age > 180 {
                checks.push(check("heartbeat", "bad", "Сайдкар не отвечает"));
            } else if age > 60 {
                checks.push(check("heartbeat", "warn", "Сайдкар молчит больше минуты"));
            } else {
                checks.push(check("heartbeat", "ok", "Связь с сайдкаром жива"));
            }
        }
        // --- events: тишина в эфире (0 = данных ещё нет — не шумим) ---
        if inputs.last_event_ms > 0 {
            let quiet_s = now_s - inputs.last_event_ms.div_euclid(1000);
            if quiet_s > 600 {
                checks.push(check(
                    "events",
                    "warn",
                    "В эфире тихо: нет событий 10+ минут",
                ));
            } else {
                checks.push(check("events", "ok", "События идут"));
            }
        }
    }

    // --- overlay server ---
    if !inputs.overlay_port_up || inputs.service_error.is_some() {
        let text = match (&inputs.service_error, inputs.overlay_port_up) {
            (Some(e), _) => format!("Оверлей-сервер: {e}"),
            (None, false) => "Оверлей-сервер не поднят".to_string(),
            _ => unreachable!(),
        };
        checks.push(check("overlay", "bad", text));
    } else {
        checks.push(check("overlay", "ok", "Оверлей-сервер работает"));
    }

    // --- tts ---
    if inputs.tts_muted {
        checks.push(check("tts", "warn", "Озвучка выключена (mute)"));
    }
    if let Some(e) = &inputs.tts_error {
        checks.push(check("tts_error", "warn", format!("Озвучка: {e}")));
    }

    // --- game window ---
    if inputs.game_session_active && !inputs.game_window_present {
        checks.push(check(
            "game_window",
            "bad",
            "Окно игры закрыто — зрители видят пустой кадр",
        ));
    }

    // Итог — худший уровень. Особый случай: всё спокойно и ничего не
    // запущено → idle (серая точка, а не зелёная «всё хорошо»).
    let worst = checks
        .iter()
        .map(|c| c.level.as_str())
        .max_by_key(|l| rank(l))
        .unwrap_or("idle");
    let tiktok_disconnected = matches!(inputs.tiktok, IntegrationStatus::Disconnected);
    let rest_calm = checks
        .iter()
        .filter(|c| c.id != "tiktok")
        .all(|c| rank(&c.level) <= rank("ok"));
    let level = if tiktok_disconnected && !inputs.game_session_active && rest_calm {
        "idle"
    } else {
        worst
    };

    HealthReport {
        level: level.into(),
        checks,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn base() -> HealthInputs {
        HealthInputs {
            tiktok: IntegrationStatus::Disconnected,
            tiktok_last_activity_s: None,
            last_event_ms: 0,
            overlay_port_up: true,
            service_error: None,
            tts_muted: false,
            tts_error: None,
            game_session_active: false,
            game_window_present: false,
        }
    }

    fn lvl(r: &HealthReport, id: &str) -> String {
        r.checks
            .iter()
            .find(|c| c.id == id)
            .map(|c| c.level.clone())
            .unwrap_or_default()
    }

    const NOW: i64 = 1_700_000_000;

    #[test]
    fn tiktok_live_is_ok() {
        let mut i = base();
        i.tiktok = IntegrationStatus::Live;
        i.tiktok_last_activity_s = Some(NOW);
        i.last_event_ms = NOW * 1000;
        let r = evaluate(&i, NOW);
        assert_eq!(lvl(&r, "tiktok"), "ok");
    }

    #[test]
    fn tiktok_connecting_warns_error_fails() {
        let mut i = base();
        i.tiktok = IntegrationStatus::Connecting;
        assert_eq!(lvl(&evaluate(&i, NOW), "tiktok"), "warn");
        i.tiktok = IntegrationStatus::Connected;
        assert_eq!(lvl(&evaluate(&i, NOW), "tiktok"), "warn");
        i.tiktok = IntegrationStatus::Error("сайдкар завершился".into());
        let r = evaluate(&i, NOW);
        assert_eq!(lvl(&r, "tiktok"), "bad");
        assert!(r.checks.iter().any(|c| c.text.contains("сайдкар")));
    }

    #[test]
    fn heartbeat_ages() {
        let mut i = base();
        i.tiktok = IntegrationStatus::Live;
        i.last_event_ms = NOW * 1000;
        i.tiktok_last_activity_s = Some(NOW - 61);
        assert_eq!(lvl(&evaluate(&i, NOW), "heartbeat"), "warn");
        i.tiktok_last_activity_s = Some(NOW - 181);
        let r = evaluate(&i, NOW);
        assert_eq!(lvl(&r, "heartbeat"), "bad");
        i.tiktok_last_activity_s = Some(NOW - 30);
        assert_eq!(lvl(&evaluate(&i, NOW), "heartbeat"), "ok");
    }

    #[test]
    fn quiet_stream_warns_but_not_before_first_event() {
        let mut i = base();
        i.tiktok = IntegrationStatus::Live;
        i.tiktok_last_activity_s = Some(NOW);
        i.last_event_ms = (NOW - 601) * 1000;
        assert_eq!(lvl(&evaluate(&i, NOW), "events"), "warn");
        // событий не было вообще — проверки нет, ложного шума нет
        i.last_event_ms = 0;
        assert!(lvl(&evaluate(&i, NOW), "events").is_empty());
    }

    #[test]
    fn overlay_down_or_service_error_is_bad() {
        let mut i = base();
        i.overlay_port_up = false;
        assert_eq!(lvl(&evaluate(&i, NOW), "overlay"), "bad");
        i.overlay_port_up = true;
        i.service_error = Some("port busy".into());
        assert_eq!(lvl(&evaluate(&i, NOW), "overlay"), "bad");
    }

    #[test]
    fn tts_muted_warns() {
        let mut i = base();
        i.tts_muted = true;
        assert_eq!(lvl(&evaluate(&i, NOW), "tts"), "warn");
    }

    #[test]
    fn missing_game_window_is_bad() {
        let mut i = base();
        i.game_session_active = true;
        i.game_window_present = false;
        let r = evaluate(&i, NOW);
        assert_eq!(lvl(&r, "game_window"), "bad");
        assert_eq!(r.level, "bad");
        // окно есть — проверки нет
        i.game_window_present = true;
        assert!(lvl(&evaluate(&i, NOW), "game_window").is_empty());
    }

    #[test]
    fn worst_level_wins() {
        let mut i = base();
        i.tiktok = IntegrationStatus::Live;
        i.tiktok_last_activity_s = Some(NOW - 61); // warn
        i.last_event_ms = NOW * 1000;
        i.tts_muted = true; // warn
        assert_eq!(evaluate(&i, NOW).level, "warn");
        i.service_error = Some("x".into()); // bad перевешивает
        assert_eq!(evaluate(&i, NOW).level, "bad");
    }

    #[test]
    fn idle_when_nothing_running() {
        let r = evaluate(&base(), NOW);
        assert_eq!(r.level, "idle");
        // но активная сессия игры — уже не idle
        let mut i = base();
        i.game_session_active = true;
        i.game_window_present = true;
        assert_ne!(evaluate(&i, NOW).level, "idle");
    }
}
