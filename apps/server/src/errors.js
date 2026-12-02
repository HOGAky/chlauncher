/**
 * @file errors.js
 * Unified API error contract (Task 4). Every error response is:
 *
 *   { "error": "MACHINE_CODE", "message": "…", "retryable": false, "details": {} }
 *
 * `error` stays the machine code clients already dispatch on; `message` is a
 * safe human-readable fallback (Russian) for clients that don't localize;
 * `details` carries optional structured extras (e.g. retry_after_ms).
 * Stack traces, internal paths, SQL errors and secrets NEVER leave the
 * process — the global handler in app.js logs them server-side under the
 * request id.
 */

/** Canonical message map: code → safe human text (RU). */
export const ERROR_MESSAGES = {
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
  HWID_REQUIRED: 'Не передан идентификатор устройства.',
  HWID_MISMATCH: 'Аккаунт привязан к другому устройству.',
  HWID_UNAVAILABLE: 'Не удалось определить идентификатор устройства.',
  HWID_RESET_COOLDOWN: 'Отвязка устройства доступна раз в 7 дней.',
  TOO_MANY_ATTEMPTS: 'Слишком много попыток. Попробуйте позже.',
  PAYLOAD_TOO_LARGE: 'Слишком большой запрос.',
  SIGN_NOT_CONFIGURED: 'Подпись TikTok временно недоступна на сервере.',
  SUBSCRIPTION_REQUIRED: 'Требуется активная подписка.',
  GAME_NOT_FOUND: 'Игра не найдена.',
  BUILD_NOT_UPLOADED: 'Сборка не загружена.',
  VERSION_EXISTS: 'Такая версия уже существует.',
  INVALID_SLUG: 'Некорректный идентификатор игры.',
  INVALID_VERSION: 'Некорректная версия (ожидается X.Y.Z).',
  INVALID_BUILD: 'Архив сборки не прошёл проверку.',
  HASH_MISMATCH: 'Контрольная сумма не совпала — загрузка отклонена.',
  DOWNLOAD_FAILED: 'Не удалось скачать игру.',
  INSTALL_FAILED: 'Не удалось установить игру.',
  LAUNCH_FAILED: 'Не удалось запустить игру.',
  HANDSHAKE_TIMEOUT: 'Игра не подтвердила запуск за 15 секунд.',
  EXECUTABLE_MISSING: 'Исполняемый файл не найден.',
  EXECUTABLE_OUTSIDE_INSTALL_DIR: 'Исполняемый файл вне каталога установки.',
  EXECUTABLE_NAME_MISMATCH: 'Исполняемый файл не совпадает с каталогом.',
  GAME_ALREADY_RUNNING: 'Игра уже запущена.',
  GAME_RUNNING: 'Игра запущена — остановите её сначала.',
  GAME_NOT_RUNNING: 'Игра не запущена.',
  NOT_INSTALLED: 'Игра не установлена.',
  NOT_AUTHENTICATED: 'Требуется вход в аккаунт.',
  LICENSE_DENIED: 'Лицензия не подтверждена.',
  PROVIDER_NOT_CONFIGURED: 'Платёжный провайдер не подключён.',
  USER_NOT_FOUND: 'Пользователь не найден.',
  NOT_FOUND: 'Ресурс не найден.',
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
  INTERNAL_ERROR: 'Произошла непредвиденная ошибка. Подробности в логах.',
};

/**
 * Normalizes an outgoing payload: if it's `{error: CODE}` the response is
 * enriched with message/retryable/details. Called from a preSerialization
 * hook so every route gets the contract for free.
 */
export function enrichError(payload) {
  if (
    payload &&
    typeof payload === 'object' &&
    typeof payload.error === 'string' &&
    payload.message === undefined
  ) {
    return {
      retryable: false,
      details: {},
      ...payload,
      error: payload.error,
      message: ERROR_MESSAGES[payload.error] || ERROR_MESSAGES.INTERNAL_ERROR,
    };
  }
  return payload;
}

/**
 * Registers the contract on a Fastify app: request ids, error enrichment,
 * a safe global error handler (no stack/SQL leaks) and a 404 handler that
 * also honours the envelope.
 * @param {import('fastify').FastifyInstance} app
 */
export function registerErrorContract(app) {
  // Request ids: Fastify assigns request.id from genReqId; echo it back so
  // clients can quote "Код обращения" in bug reports.
  app.addHook('onRequest', async (request, reply) => {
    reply.header('x-request-id', request.id);
  });

  app.addHook('preSerialization', async (_request, _reply, payload) =>
    enrichError(payload)
  );

  app.setErrorHandler((err, request, reply) => {
    // Full detail stays server-side, correlated by request id.
    request.log.error({ err }, 'unhandled route error');
    const status = err.statusCode && err.statusCode >= 400 ? err.statusCode : 500;
    reply.code(status).send(
      enrichError({
        error: status >= 500 ? 'INTERNAL_ERROR' : 'BAD_REQUEST',
        details: { request_id: request.id },
      })
    );
  });

  app.setNotFoundHandler((request, reply) => {
    reply.code(404).send(
      enrichError({ error: 'NOT_FOUND', details: { path: request.url } })
    );
  });
}
