# tg-admin-bot — приватная админка в Telegram

Отдельный бот (другой токен, не публичный bind-бот) — панель владельца.
Отвечает ТОЛЬКО на `ADMIN_TG_ID`; остальных игнорирует полностью.

## Команды

| Команда | Действие |
|---|---|
| `/subs [стр]` | список привязанных TG id: username, роль, подписка, дней осталось |
| `/status <tg_id>` | карточка подписчика (аккаунт, подписка, ссылка оплаты) |
| `/grant <tg_id> <дни> [план]` | начислить дни подписки по TG id (вне оплаты) |
| `/revoke <tg_id>` | отключить подписку немедленно (expired + автопродление off) |
| `/role <tg_id> <роль>` | `user` / `publisher` (разработчик, публикует игры) / `admin` |
| `/resetpass <tg_id>` | выдать временный пароль привязанному аккаунту (сессии умирают) |
| `/audit [n]` | последние n записей аудит-журнала (кто/что/кого) |
| `/cmd [-t сек] <команда>` | выполнить shell-команду на хосте — ответ: exit-код + хвост stdout/stderr |
| `/check` | чек здоровья: API, память, диск, load, процесс bind-бота — варны пишутся в лог |
| `/devin <задача>` | создать сессию Devin — его ответы приходят в чат; `/devin` без текста — статус |
| `/dv <текст>` | ответить текущей сессии Devin (спящую — разбудит) |
| `/devinstop` | остановить текущую сессию Devin |
| `/whoami` | ваш Telegram ID |

### `/check` — здоровье системы

- Зонды: `GET /api/ready` (БД + static), свободная память (<10% — варн),
  свободное место на диске `CMD_CWD` (<10% — варн), load average
  (>2×ядер — варн), жив ли процесс `tg-bot` (pgrep / Win32_Process).
- Каждая не-ok строка пишется `console.warn` → видна в journalctl/консоли.
- **Периодический монитор**: раз в `CHECK_INTERVAL_MIN` минут (дефолт 15,
  `0` — выкл) тот же чек молча; в чат приходит только при переходе —
  что-то сломалось или восстановилось.

### `/cmd` — shell на хосте

- `/cmd journalctl -u chlauncher-server -n 20 --no-pager` — логи сервера
- `/cmd systemctl restart chlauncher-server` — рестарт юнита
- `/cmd -t 300 git -C /opt/chlauncher pull && npm ci` — длинная команда
  с таймаутом 5 мин (дефолт 60 с, максимум 10 мин)
- Рабочая папка — корень репо (`ADMIN_CMD_CWD` меняет). Для «вечных»
  процессов: `nohup … &` — иначе процесс убьётся по таймауту.
- Дочернему процессу env выдаётся **без** `*TOKEN*/*SECRET*/*PASSWORD*`-переменных —
  `env`/`printenv` не утащит токены в чат. Каждая команда пишется в
  journalctl (`/cmd: …`) — аудит.

### `/devin` — задачи для Devin

- Нужны `DEVIN_API_KEY` (ключ сервис-юзера `cog_…`, app.devin.ai → Settings →
  Devin API → Service users) и `DEVIN_ORG_ID` в `.env`. Без них команда
  отвечает «не настроен».
- `/devin почини X в apps/server` — создаёт сессию через
  `POST /v3/organizations/{org}/sessions` (тег `tg-admin`, `DEVIN_REPOS`,
  `DEVIN_MAX_ACU`), присылает ссылку. Каждые `DEVIN_POLL_SEC` (15 с) бот
  забирает новые сообщения Devin и пересылает в чат; о завершении/сне пишет
  отдельно с расходом ACU.
- Активна одна сессия; новая `/devin <задача>` заменяет текущую в чате
  (старая продолжает работать в вебе). Состояние — `.devin-session`,
  после рестарта бот продолжает пересылку.
- Каждая сессия тратит ACU организации.

Всё ходит на серверный bot-only интерфейс (`x-bot-secret` = `TG_BIND_SECRET`):
`POST /api/tg/grant`, `POST /api/tg/admin/revoke`,
`POST /api/tg/admin/set-role`, `GET /api/tg/admin/subscribers`,
`GET /api/tg/admin/audit`, `POST /api/tg/reset-password`,
`GET /api/tg/bind-status`. Каждое POST-действие пишется в `admin_audit`
с меткой `tg:<ADMIN_TG_ID>` (view — `/audit` или `/api/admin/audit`).

## Запуск

```bash
cp .env.example .env   # заполнить TG_ADMIN_BOT_TOKEN, ADMIN_TG_ID, TG_BIND_SECRET
node index.js          # или npm start
```

Прод: systemd-юнит `tools/vps/chlauncher-tgadmin.service`
(ставится `tools/vps/install.sh`, watchdog его тоже воскрешает).

## Примечания

- Роль `publisher` даёт доступ к `/api/publisher/*` — создание игр,
  загрузка билдов, отправка на модерацию. Роль `admin` — полная панель.
- `/grant` пишется в платёжный ledger как `provider='tg_admin'` — виден
  в истории платежей аккаунта.
- Начисление возможно только на **привязанный** TG id: пользователь сначала
  привязывает Telegram (через bind-бот или вход по `login_`/`pair_` коду).
