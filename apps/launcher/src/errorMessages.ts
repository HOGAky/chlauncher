/**
 * @file errorMessages.ts
 * Unified client-side error presentation (Task 4).
 *
 * Errors arriving from `invoke()` are strings shaped
 * `MACHINE_CODE[|req=<id>][|<detail>]`. `parseError` splits that into
 * `{ code, requestId, detail }`; `humanError` resolves the code to a
 * Russian, user-safe message — raw Rust/JS error text NEVER reaches the UI.
 */

export const ERROR_MESSAGES: Record<string, string> = {
  NETWORK_ERROR: 'Ошибка сети. Проверьте подключение к интернету.',
  SERVER_UNAVAILABLE: 'Сервер недоступен. Попробуйте позже.',
  UNAUTHORIZED: 'Требуется авторизация.',
  SESSION_EXPIRED: 'Сессия истекла. Войдите заново.',
  FORBIDDEN: 'Недостаточно прав.',
  INVALID_CREDENTIALS: 'Неверный email или пароль.',
  INVALID_EMAIL: 'Некорректный email.',
  EMAIL_TAKEN: 'Этот email уже зарегистрирован.',
  PASSWORD_TOO_SHORT: 'Пароль слишком короткий (минимум 8 символов).',
  PASSWORD_TOO_SIMPLE: 'Пароль должен содержать буквы и цифры.',
  HWID_REQUIRED: 'Не удалось определить устройство.',
  HWID_MISMATCH: 'Аккаунт привязан к другому устройству.',
  HWID_UNAVAILABLE: 'Не удалось определить идентификатор устройства.',
  HWID_RESET_COOLDOWN: 'Отвязка устройства доступна раз в 7 дней.',
  TOO_MANY_ATTEMPTS: 'Слишком много попыток. Попробуйте позже.',
  SUBSCRIPTION_REQUIRED: 'Требуется активная подписка.',
  LICENSE_DENIED: 'Лицензия не подтверждена.',
  GAME_NOT_FOUND: 'Игра не найдена.',
  BUILD_NOT_UPLOADED: 'Сборка не загружена.',
  VERSION_EXISTS: 'Такая версия уже существует.',
  INVALID_SLUG: 'Некорректный идентификатор игры.',
  INVALID_VERSION: 'Некорректная версия.',
  INVALID_BUILD: 'Архив сборки не прошёл проверку.',
  HASH_MISMATCH: 'Контрольная сумма файла не совпала — загрузка отклонена.',
  DOWNLOAD_FAILED: 'Не удалось скачать игру.',
  INSTALL_FAILED: 'Не удалось установить игру.',
  LAUNCH_FAILED: 'Не удалось запустить игру.',
  HANDSHAKE_TIMEOUT: 'Игра не ответила при запуске (15 с).',
  EXECUTABLE_MISSING: 'Исполняемый файл не найден.',
  EXECUTABLE_OUTSIDE_INSTALL_DIR: 'Исполняемый файл вне каталога установки.',
  EXECUTABLE_NAME_MISMATCH: 'Исполняемый файл не совпадает с каталогом.',
  GAME_ALREADY_RUNNING: 'Игра уже запущена.',
  GAME_RUNNING: 'Игра запущена — остановите её сначала.',
  GAME_NOT_RUNNING: 'Игра не запущена.',
  NOT_INSTALLED: 'Игра не установлена.',
  NOT_AUTHENTICATED: 'Требуется вход в аккаунт.',
  PROVIDER_NOT_CONFIGURED: 'Платёжный провайдер не подключён.',
  USER_NOT_FOUND: 'Пользователь не найден.',
  FILE_OPEN_FAILED: 'Не удалось открыть файл.',
  FILE_STAT_FAILED: 'Не удалось прочитать файл.',
  MALFORMED_RESPONSE: 'Некорректный ответ сервера.',
  DESKTOP_REQUIRED:
    'Интерфейс работает только внутри приложения chlauncher — запустите chlauncher.exe. Страница, открытая в браузере, не подключена к системе.',
  BAD_REQUEST: 'Некорректный запрос.',
  ALREADY_REVIEWED: 'Эта заявка уже рассмотрена.',
  BUILD_NOT_FOUND: 'Сборка не найдена.',
  CANNOT_BUMP_VERSION: 'Нельзя опустить версию ниже текущей.',
  CANNOT_CHANGE_OWN_ROLE: 'Нельзя менять собственную роль.',
  CODE_EXPIRED: 'Код истёк. Создайте новый.',
  CODE_INVALID: 'Неверный код.',
  CODE_MISMATCH: 'Код не совпадает.',
  CODE_NOT_IN_BIO: 'Код не найден в описании профиля.',
  CODE_TAKEN: 'Этот код уже использован.',
  DUPLICATE_ZIP_ENTRY: 'Архив содержит дублирующиеся файлы.',
  EMPTY_BODY: 'Пустое тело запроса.',
  EMPTY_EVENT: 'Пустое событие.',
  INVALID_CALLBACK: 'Некорректный callback.',
  INVALID_CODE: 'Неверный код.',
  INVALID_COINS_DELTA: 'Некорректное изменение монет.',
  INVALID_DAYS: 'Некорректное количество дней.',
  INVALID_ENTITLEMENTS: 'Некорректные права тарифа.',
  INVALID_IDEMPOTENCY_KEY: 'Некорректный ключ идемпотентности.',
  INVALID_KIND: 'Некорректный тип.',
  INVALID_MANIFEST: 'Некорректный манифест.',
  INVALID_MAX_USES: 'Некорректное число использований.',
  INVALID_MONTH: 'Некорректный месяц.',
  INVALID_NONCE: 'Некорректный nonce.',
  INVALID_PACK_ID: 'Некорректный идентификатор пакета.',
  INVALID_PACK_OVERRIDE: 'Некорректное переопределение пакета.',
  INVALID_PAYLOAD: 'Некорректные данные запроса.',
  INVALID_PLAN_CODE: 'Неизвестный код тарифа.',
  INVALID_ROLE: 'Неизвестная роль.',
  INVALID_SECRET: 'Неверный секрет.',
  INVALID_SIGNATURE: 'Неверная подпись запроса.',
  INVALID_STATUS: 'Некорректный статус.',
  INVALID_TICKET: 'Недействительный билет запуска.',
  INVALID_USERNAME: 'Некорректное имя пользователя.',
  INVALID_ZIP: 'Архив не прошёл проверку.',
  MANIFEST_SLUG_MISMATCH: 'Идентификатор в манифесте не совпадает.',
  MANIFEST_VERSION_MISMATCH: 'Версия в манифесте не совпадает.',
  MISSING_FIELDS: 'Не хватает обязательных полей.',
  NOTHING_PUBLISHED: 'Ничего не опубликовано.',
  NOT_A_JAR: 'Файл не является jar-плагином.',
  NOT_BOUND: 'Аккаунт не привязан.',
  NO_PREVIOUS_BUILD: 'Нет предыдущей сборки для отката.',
  OAUTH_NOT_CONFIGURED: 'OAuth не настроен на сервере.',
  OWNER_NOT_CONFIGURED: 'Владелец не настроен на сервере.',
  OWNER_ONLY: 'Доступно только владельцу.',
  PLAN_EXISTS: 'Тариф с таким кодом уже существует.',
  PLAN_NOT_FOUND: 'Тариф не найден.',
  PLUGIN_FILE_MISSING: 'Файл плагина не найден.',
  PLUGIN_NOT_FOUND: 'Плагин не найден.',
  PROFILE_FETCH_FAILED: 'Не удалось получить профиль.',
  PROMO_ALREADY_USED: 'Промокод уже использован.',
  PROMO_EXHAUSTED: 'Промокод исчерпан.',
  PROMO_EXPIRED: 'Срок действия промокода истёк.',
  PROMO_INVALID: 'Недействительный промокод.',
  PROMO_NOT_FOUND: 'Промокод не найден.',
  PROVIDER_ERROR: 'Ошибка платёжного провайдера.',
  REFERRAL_ALREADY_APPLIED: 'Реферальный код уже применён.',
  REFERRAL_INVALID: 'Недействительный реферальный код.',
  REFERRAL_NOT_FOUND: 'Реферальный код не найден.',
  REFERRAL_SELF: 'Нельзя использовать собственный реферальный код.',
  REVIEW_PENDING: 'Заявка уже на рассмотрении.',
  SIGN_NOT_CONFIGURED: 'Подпись TikTok временно недоступна на сервере.',
  SLUG_TAKEN: 'Такой идентификатор уже занят.',
  SUBMISSION_NOT_FOUND: 'Заявка не найдена.',
  SUBSCRIPTION_EXPIRED: 'Подписка истекла.',
  TG_LOGIN_UNAVAILABLE: 'Вход через Telegram временно недоступен.',
  THREAD_LIMIT: 'Лимит обращений в поддержку исчерпан.',
  TICKET_CLOSED: 'Обращение закрыто.',
  TICKET_LIMIT: 'Лимит билетов исчерпан.',
  TIKTOK_SESSION_INVALID: 'Сессия TikTok недействительна. Войдите заново.',
  UNKNOWN_PLAN: 'Неизвестный тариф.',
  UNKNOWN_USER: 'Неизвестный пользователь.',
  UNSAFE_ZIP_PATH: 'Небезопасный путь в архиве.',
  USERINFO_FAILED: 'Не удалось получить данные пользователя.',
  USERNAME_TAKEN: 'Имя пользователя уже занято.',
  ZIP_ENTRY_TOO_LARGE: 'Файл в архиве слишком большой.',
  ZIP_EXPANDED_TOO_LARGE: 'Распакованный архив слишком большой.',
  ZIP_RATIO_EXCEEDED: 'Архив отклонён проверкой сжатия.',
  NOT_FOUND: 'Ресурс не найден.',
  UNKNOWN: 'Произошла непредвиденная ошибка. Подробности в логах.',
  INTERNAL_ERROR: 'Произошла непредвиденная ошибка. Подробности в логах.',
};

/** `PLAN_LIMIT|<feature>|<cap>` — feature names for the tariff-limit error. */
const PLAN_FEATURES: Record<string, string> = {
  max_presets: 'количество пресетов',
  max_rules_per_preset: 'правил в пресете',
  max_media_triggers: 'медиа-триггеров',
  tts: 'TTS-озвучка',
  spinner: 'колесо подарков',
  custom_overlay_style: 'свои стили оверлея',
  interrupts: 'прерывания-алерты',
};

export interface ParsedError {
  code: string;
  requestId: string | null;
  detail: string | null;
}

/** Splits `CODE[|req=id][|detail]` into parts. */
export function parseError(raw: unknown): ParsedError {
  const s = String(raw ?? '');
  const parts = s.split('|');
  let code = (parts[0] || '').trim();
  // Legacy "CODE: detail" strings from older commands — keep the code only.
  if (code.includes(':')) code = code.split(':')[0].trim();
  let requestId: string | null = null;
  let detail: string | null = null;
  for (const p of parts.slice(1)) {
    if (p.startsWith('req=')) requestId = p.slice(4);
    else detail = detail ? `${detail}|${p}` : p;
  }
  if (!/^[A-Z_]{3,}$/.test(code)) {
    // Not a machine code at all (e.g. a JS Error message) → generic.
    detail = detail ?? (code || s);
    code = 'INTERNAL_ERROR';
  }
  return { code, requestId, detail };
}

/** Human-readable error text for banners/toasts, with optional request id. */
export function humanError(raw: unknown, opts?: { withRequestId?: boolean }): string {
  const { code, requestId, detail } = parseError(raw);
  if (code === 'PLAN_LIMIT') {
    // detail = "<feature>[|<cap>]"
    const [feature, cap] = (detail ?? '').split('|');
    const name = PLAN_FEATURES[feature] ?? feature;
    return `Лимит тарифа: ${name}${cap ? ` (максимум ${cap})` : ''} недоступно на текущем плане. Обновите подписку на странице «Подписка».`;
  }
  let msg = ERROR_MESSAGES[code] || ERROR_MESSAGES.INTERNAL_ERROR;
  if (detail && !msg.endsWith('.')) msg += '.';
  if (opts?.withRequestId && requestId) msg += ` Код обращения: ${requestId}`;
  return msg;
}
