# Интеграция «ЛАВКА СЛОВ» с лаунчером

Игра — самодостаточный Node.js-сервер (`node server.js`, порт `8742`, смена — `PORT`).
Собственного подключения к TikTok **нет** — поток событий (чат, подарки) присылает лаунчер через HTTP.
Все правила игры (буквы, угадывание, привязки подарков, стороны добра/зла, очки, виджеты) работают внутри
движка `engine.js` и не зависят от источника событий.

## 1. Куда слать события

`POST http://localhost:8742/api/action` — `Content-Type: application/json`, ответ `{"ok":true}`.

### Комментарий из чата

```json
{ "type": "chat", "nick": "viewer_name", "text": "о", "avatar": "https://…" }
```

Движок сам решает: одна буква — угадывание буквы; слово — попытка угадать слово; остальное игнорируется.
`avatar` необязателен (нужен для виджетов).

### Подарок

```json
{ "type": "gift", "gift": {
  "nickname": "viewer_name",
  "giftName": "Rose",
  "cost": 1,
  "count": 5,
  "avatar": "https://…",
  "icon": "https://…",
  "gift_id": "5655"
} }
```

Поля `name`/`ids` тоже принимаются (`name` = `giftName`, `ids` = массив со строкой `gift_id`).
`icon`, `avatar`, `gift_id` необязательны — но `icon` нужен для красивых виджетов.

**Как движок матчит подарок с привязкой** (привязки задаются в панели `/panel.html`, хранятся в `config.json`):
1. по id — `gift_id` в списке `ids` привязки;
2. иначе по **названию + цене** (`giftName` + `cost`) — регистронезависимо.

Отправляй подарок с `count` = итоговый `repeatCount` серии (для стриков — только финальное событие).

### Полезные типы action (уже работают)

| type | тело | эффект |
|---|---|---|
| `chat` | `{nick,text,avatar}` | комментарий → угадывание |
| `gift` | `{gift:{…}}` | подарок → действие/статистика |
| `letter` | `{letter:"А",nick}` | угадать букву напрямую |
| `guess` | `{text:"слово",nick}` | угадать слово |
| `donate` | `{amount:100,nick}` | донат → подсказки |
| `sound` | `{sound:{file:"…"}}` | звук на клиенты |
| `say` | `{charId,text}` | реплика персонажа |

## 2. Что отдаёт сервер

- `GET /api/state` — `{ok,state,cfg}`: слово, карточки, `giftActions`, `sideStats{good,evil}`, `recentGifts`
- `GET /api/config` — весь конфиг
- `GET /api/gifts` — объединённый каталог подарков с иконками (для привязок)
- `GET /api/rating` — профили и прогресс
- `GET /events` — **SSE**: `state`, `reveal`, `hide`, `say`, `sound`, `giftFeed`, `alert`, `roulette`, `combo`, `menu`, `config` — на этом висят игра и виджеты
- `GET /hook/donate?amount=100&nick=Имя` — вебхук донат-алертов
- `GET /api/ttk` — заглушка `{ok,on:false,external:true}` (статус потока живёт в лаунчере)

## 3. Страницы

`/game.html` игра · `/panel.html` настройки · `/remote.html` пульт · `/map.html` карта · `/leaders.html` рейтинг ·
`/widgets.html` каталог виджетов · виджеты: `widget-sides.html`, `widget-legend.html`, `widget-top.html?side=good|evil`,
`widget-sidefeed.html?side=good|evil`, `widget-giftflip.html` — все на прозрачном фоне для OBS.

## 4. Маппинг событий TikTok (для лаунчера, из опыта с tiktok-live-connector 2.x)

- комментарий: текст в `data.content` (не `comment`), автор в `data.user`
- ник: `user.nickname` может быть невидимым символом — чисти, пустой → `user.displayId`/`uniqueId`
- подарок: имя/цена в `data.giftDetails` (`giftName`, `diamondCount`), стрик — жди `repeatEnd`,
  `count` = `repeatCount`; `giftType===1` без `repeatEnd` — серия ещё идёт
- аватар: `user.avatarThumb.url[]` — **выбирай URL с `x-signature`** — неподписанные зеркала отдают 403
- `processInitialData:false` — иначе бэклог чата долетает дублями

## 5. Файлы, которым нужен доступ извне

- `config.json` — вся настройка (читает `POST /api/config` на изменения)
- `stats.json` — прогресс/рейтинг/статистика сторон (создаётся сам)
- `public/` — страницы, виджеты, иконки `img/gifts/`, звуки `sounds/`, голоса `tts/rechai/`
