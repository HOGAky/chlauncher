# tools/dev — разовые дев-скрипты

Скрипты-однодневки, использованные при ручной отладке (CDP-инжекты в dev-сборку,
тесты форвардинга, генераторы промо-контента TikTok). Не являются частью
CI/CD и не поддерживаются — запускать только понимая, что внутри.

- `test-forward.mjs` / `test-forward2.mjs` — e2e форвардинг через CDP (порт 9222)
- `fix-server-url.mjs` — правка server_url в запущенной dev-сборке через CDP
- `cdp-status.mjs` — статусная вытяжка из CDP-сессии
- `test-tiktok.mjs` — ручная проверка tiktok-коннектора
- `test-admin.mjs` — ручной прогон admin-эндпоинтов (упомянут в docs/archive/HARDENING_REPORT.md)
- `mock-relay.js` — mock standalone-релея Roblox для локальных тестов
- `gen-tiktok-preorder.py` / `gen-tiktok-promo.py` — генераторы промо-видео под TikTok

Для актуальных e2e см. `tools/e2e-cdp.mjs` (вызывается из `npm run e2e`).
