/**
 * @file api.ts
 * Typed wrapper over the Tauri IPC surface (`src-tauri/src/commands.rs`).
 * Every function maps 1:1 to a `#[tauri::command]`; errors arrive as
 * human-presentable strings (server codes like `SUBSCRIPTION_REQUIRED`).
 */
import { invoke } from '@tauri-apps/api/core';
import { listen, type UnlistenFn } from '@tauri-apps/api/event';
import { onOpenUrl, getCurrent } from '@tauri-apps/plugin-deep-link';
import { openUrl } from '@tauri-apps/plugin-opener';
import type {
  AdapterStatus,
  MediaItem,
  McPluginCatalog,
  McStatus,
  AdminBuild,
  AdminGame,
  AdminUser,
  AuditEntry,
  Bootstrap,
  BuiltinGameCfg,
  BuiltinGameMeta,
  BuiltinGamesView,
  GameResult,
  GameSessionInfo,
  FeedItem,
  ForwardStatus,
  RobloxBridgeStatus,
  RobloxStreamStatus,
  LibraryEntry,
  PiperStatus,
  Plan,
  RvcStatus,
  RawStreamEvent,
  SchedulerStatus,
  SpinnerPool,
  StreamEvent,
  Subscription,
  TikTokBindStatus,
  TriggerPreset,
  TriggerProfile,
  GiftSoundRule,
  TtsSettings,
  TtsVoice,
  WindowOptions,
} from './types';

/** Generic invoke helper. */
async function cmd<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  // Plain browser (opened the web bundle outside the desktop shell):
  // invoke() would die on a TypeError → INTERNAL_ERROR → cryptic
  // "непредвиденная ошибка". Surface an actionable code instead.
  if (typeof window === 'undefined' || !('__TAURI_INTERNALS__' in window)) {
    throw 'DESKTOP_REQUIRED';
  }
  return invoke<T>(name, args);
}

// ---- session ---------------------------------------------------------------

/** Debug-build marker — whether the server-URL switcher actually applies. */
export const devBuild = () => cmd<boolean>('dev_build');

/** Fetches the boot snapshot (auth, integrations, options). */
export const getBootstrap = () => cmd<Bootstrap>('get_bootstrap');

/** Registers a new account. */
export const registerAccount = (email: string, password: string) =>
  cmd<{ user: unknown; subscription: Subscription }>('register_account', {
    email,
    password,
  });

/** Logs into an existing account (enforces HWID). */
export const login = (email: string, password: string) =>
  cmd<{ user: unknown; subscription: Subscription }>('login', { email, password });

/** Clears the stored session. */
export const logout = () => cmd<void>('logout');

/** Changes the account password (server rotates the session token). */
export const changePassword = (current: string, newPassword: string) =>
  cmd<{ ok: boolean }>('change_password', { current, newPassword });

/** Fires when Rust installed a session outside React (TikTok login window). */
export const onAuthChanged = (cb: () => void): Promise<UnlistenFn> =>
  listen('auth-changed', () => cb());

/** QR phone-pairing: creates a code → {code, url, qr_svg}. */
export const pairLoginStart = () =>
  cmd<{ code: string; url: string; qr_svg: string }>('pair_login_start');

/**
 * Polls the pairing code. 'pending' → nothing yet; 'session' → a verified
 * TikTok sessionid was handed over; 'ready' → Telegram login issued a JWT
 * (installed in Rust; may also carry the session).
 */
export const pairLoginStatus = (code: string) =>
  cmd<{
    status: string;
    user?: { email?: string };
    subscription?: Subscription;
    tiktok_session?: { username?: string } | null;
  }>('pair_login_status', { code });

// ---- billing ---------------------------------------------------------------

/** Fresh subscription status. */
export const getSubscription = () => cmd<Subscription>('get_subscription');

/**
 * Real billing: creates a pending payment and opens the provider's hosted
 * checkout page in the system browser. After paying, YooKassa redirects to
 * `chlauncher://billing/return` (the deep-link plugin reopens this app and
 * `onBillingReturn` fires → the UI re-reads the subscription).
 */
export const checkout = async (planCode?: string): Promise<void> => {
  const r = await cmd<{ payment_id: string; checkout_url: string | null }>(
    'billing_checkout',
    { planCode: planCode ?? 'pro' }
  );
  if (!r.checkout_url) throw new Error('NO_CHECKOUT_URL');
  await openUrl(r.checkout_url);
};

/** Fires when the OS delivers a `chlauncher://…` deep link to this app. */
export const onBillingReturn = (cb: () => void): Promise<UnlistenFn> =>
  onOpenUrl((urls) => {
    if (urls.some((u) => u.startsWith('chlauncher://billing'))) cb();
  });

/** Deep links that launched the app cold (e.g. click while closed). */
export const getColdBillingReturn = async (): Promise<boolean> => {
  const urls = await getCurrent().catch(() => null);
  return !!urls?.some((u) => u.startsWith('chlauncher://billing'));
};

/** Which payment rails the server has configured + Tribute links per plan. */
export interface BillingProviders {
  yookassa: boolean;
  tribute: boolean;
  tribute_links: Record<string, string>;
  /** Period pricing of the Tribute product (informational). */
  tribute_periods?: Record<string, { price_minor: number; days: number }>;
}
export const getBillingProviders = () => cmd<BillingProviders>('billing_providers');

/** Telegram binding state of the current account. */
export interface TgStatus {
  bound: boolean;
  telegram_username: string | null;
  bound_at: string | null;
}
export const getTgStatus = () => cmd<TgStatus>('tg_status');

/**
 * One-shot Telegram bind code → deep link for the bind-bot.
 * The bot consumes the code, links the account to the Telegram id and
 * (for a plan-scoped code) answers with the Tribute payment link.
 */
export const tgLinkCode = (planCode?: string) =>
  cmd<{ code: string; bot_url: string; expires_at: string }>('tg_link_code', {
    planCode: planCode ?? null,
  });

/** Detaches Telegram from the current account. */
export const tgUnbind = () => cmd<{ ok: boolean }>('tg_unbind');

/** TEST: pays for one billing period of the plan. */
export const mockPay = (planCode?: string) =>
  cmd<Subscription>('mock_pay', { planCode: planCode ?? 'pro' });

/** Public tariff catalog for the pricing table. */
export const getPlans = () => cmd<import('./types').Plan[]>('get_plans');

/** Effective plan + entitlements + this month's usage. */
export const getEntitlements = () =>
  cmd<import('./types').EntitlementsResponse>('get_entitlements');

/** TEST: forces subscription expiry. */
export const mockExpire = () => cmd<Subscription>('mock_expire');

// ---- library ---------------------------------------------------------------

/** Merged catalog + installed + running view. */
export const listGames = () => cmd<{ games: LibraryEntry[] }>('list_games');

/** Downloads + extracts a game. */
export const downloadGame = (slug: string) =>
  cmd<{ installed: unknown }>('download_game', { slug });

/** Launches a game behind the license gate. */
export const playGame = (slug: string, windowOptions?: WindowOptions) =>
  cmd<{ launched: string }>('play_game', { slug, windowOptions });

/** Force-closes a running game. */
export const killGame = (slug: string) => cmd<void>('kill_game', { slug });

// ---- integrations ----------------------------------------------------------

/** Connect TikTok presence polling for a username. */
export const tiktokConnect = (username: string) =>
  cmd<void>('tiktok_connect', { username });

/** Disconnect TikTok. */
export const tiktokDisconnect = () => cmd<void>('tiktok_disconnect');

/** Saves the optional TikTok sessionid cookie (null clears it). */
export const setTiktokSession = (session: string | null) =>
  cmd<void>('set_tiktok_session', { session });

/** Toggles restoring the saved TikTok room connection on launcher start. */
export const setTiktokAutoconnect = (enabled: boolean) =>
  cmd<void>('set_tiktok_autoconnect', { enabled });

/** Fires when Rust adopted a verified TikTok handle into the room field. */
export const onTiktokUsernameChanged = (cb: (username: string) => void) =>
  listen<{ username: string }>('tiktok-username-changed', (e) => cb(e.payload.username));

/** Opens the in-app TikTok login window; sessionid auto-captured. */
export const openTiktokLogin = () => cmd<void>('open_tiktok_login');

/** Fires once when the login window harvested the session cookie. */
export const onTiktokSessionCaptured = (cb: () => void) =>
  listen('tiktok-session-captured', () => cb());

/** Fires when the TikTok login window was closed without a capture. */
export const onTiktokLoginClosed = (cb: () => void) =>
  listen('tiktok-login-closed', () => cb());

/** Reconnect TikTok to the saved username («Обновить связь»). */
export const tiktokReconnect = () => cmd<void>('tiktok_reconnect');

/** Start TikTok account binding — returns the one-shot bio code. */
export const tiktokBind = (username: string) =>
  cmd<TikTokBindStatus>('tiktok_bind', { username });

/** Ask the server to verify the code in the TikTok bio. */
export const tiktokVerify = () => cmd<TikTokBindStatus>('tiktok_verify');

/** Own TikTok binding status. */
export const tiktokBindStatus = () => cmd<TikTokBindStatus>('tiktok_bind_status');

/** Detach the bound TikTok account. */
export const tiktokUnbind = () => cmd<TikTokBindStatus>('tiktok_unbind');

/** TikTok Login Kit authorize URL — open in the system browser. */
export const tiktokOAuthUrl = () =>
  cmd<{ url: string; redirect_uri: string }>('tiktok_oauth_url');

/** Fires when the OS delivers the `chlauncher://tiktok-bind` callback. */
export const onTiktokBindReturn = (cb: () => void): Promise<UnlistenFn> =>
  onOpenUrl((urls) => {
    if (urls.some((u) => u.startsWith('chlauncher://tiktok-bind'))) cb();
  });

/** Lightweight status snapshot (statuses + last activity) for UI polling. */
export const getIntegrationStatus = () =>
  cmd<Bootstrap['integrations']>('get_integration_status');

/** Connect DonationAlerts with an OAuth token. */
export const daConnect = (token: string) => cmd<void>('da_connect', { tokenInput: token });

/** Disconnect DonationAlerts. */
export const daDisconnect = () => cmd<void>('da_disconnect');

// ---- mapper & simulator ----------------------------------------------------

/** Loads (or seeds) the trigger profile for a game. */
export const getTriggers = (gameSlug: string) =>
  cmd<TriggerProfile>('get_triggers', { gameSlug });

/** Persists an edited trigger profile. */
export const saveTriggers = (profile: TriggerProfile) =>
  cmd<void>('save_triggers', { profile });

/** Which slug's profile currently maps live events (null = "default"). */
export const getActiveTriggerProfile = () =>
  cmd<string | null>('get_active_trigger_profile');

/** Selects which profile maps live events — the "activate for stream" control. */
export const setActiveTriggerProfile = (slug: string) =>
  cmd<void>('set_active_trigger_profile', { slug });

/** Applies a named preset (e.g. 'steal-the-stream') to a game's profile. */
export const applyTriggerTemplate = (gameSlug: string, template: string) =>
  cmd<TriggerProfile>('apply_trigger_template', { gameSlug, template });

/** Applies a named preset (built-in or custom) to a game's profile. */
export const applyTriggerPreset = (gameSlug: string, preset: string) =>
  cmd<TriggerProfile>('apply_trigger_preset', { gameSlug, preset });

/** Lists built-in and streamer-defined trigger presets. */
export const listTriggerPresets = () => cmd<TriggerPreset[]>('list_trigger_presets');

/** Saves a streamer-defined preset (built-in names are reserved). */
export const saveTriggerPreset = (preset: TriggerPreset) =>
  cmd<TriggerPreset>('save_trigger_preset', { preset });

/** Deletes a streamer-defined preset. */
export const deleteTriggerPreset = (name: string) =>
  cmd<void>('delete_trigger_preset', { name });

/** Exports a preset (built-in or custom) as portable JSON for sharing. */
export const exportTriggerPreset = (name: string) =>
  cmd<string>('export_trigger_preset', { name });

/** Imports an exported preset; renames on collision. Returns the stored preset. */
export const importTriggerPreset = (jsonStr: string) =>
  cmd<TriggerPreset>('import_trigger_preset', { jsonStr });

/** Injects a raw event into the mapping pipeline (simulator). */
export const simulateEvent = (raw: RawStreamEvent) => cmd<void>('simulate_event', { raw });

/** Recent mapped events for the feed. */
export const getEventFeed = () => cmd<StreamEvent[]>('get_event_feed');

/** Statusful feed — fired and skipped events, newest first (§2.6). */
export const getEventFeedItems = () => cmd<FeedItem[]>('get_event_feed_items');

/** Global scheduler pause («перерыв»): actions stop, events keep queueing. */
export const schedulerPause = (paused: boolean) => cmd<void>('scheduler_pause', { paused });

/** Live scheduler snapshot — queued/dropped/skipped/accumulators. */
export const getSchedulerStatus = () => cmd<SchedulerStatus>('get_scheduler_status');

/** Clears every_n accumulators («Сбросить счётчики»). */
export const schedulerResetCounters = () => cmd<void>('scheduler_reset_counters');

/** Runs one rule through the pipeline bypassing cooldowns/limit — the ▶ button. */
export const testRule = (gameSlug: string, ruleId: string) =>
  cmd<void>('test_rule', { gameSlug, ruleId });

/** Spinner pools for the 🎡 pool picker in the mapper. */
export const listSpinners = () => cmd<SpinnerPool[]>('list_spinners');
export const saveSpinner = (pool: SpinnerPool) =>
  cmd<void>('save_spinner', { pool });
/** Refused while rules reference the pool (error lists them). */
export const deleteSpinner = (name: string) =>
  cmd<void>('delete_spinner', { name });

// ---- settings --------------------------------------------------------------

/** Toggles streamer mode (masks personal data). */
export const setStreamerMode = (enabled: boolean) =>
  cmd<void>('set_streamer_mode', { enabled });

/** Broadcasts a chroma-key toggle to connected games. */
export const setChromaKey = (enabled: boolean) => cmd<void>('set_chroma_key', { enabled });

/** Pins the overlay port (0 = OS-assigned); applies on next launch. */
export const setOverlayPort = (port: number) => cmd<void>('set_overlay_port', { port });

/** Rotates the overlay token — all copied Browser Source URLs expire. */
export const rotateOverlayToken = () => cmd<void>('rotate_overlay_token');

/**
 * Opens/focuses a transparent always-on-top capture window hosting the
 * overlay page — for TikTok LIVE Studio (no Browser Source there).
 * `chroma` renders the page on solid magenta for chroma-key capture.
 */
export const openOverlayWindow = (page: string, chroma: boolean) =>
  cmd<void>('open_overlay_window', { page, chroma });

/** Closes a capture window opened by `openOverlayWindow`. */
export const closeOverlayWindow = (page: string) =>
  cmd<void>('close_overlay_window', { page });

/** Stream goals: live progress rows + stored definitions. */
export const getGoals = () =>
  cmd<{ goals: import('./types').GoalProgress[]; defs: import('./types').StreamGoal[] }>(
    'get_goals'
  );

/** Replaces the whole goal list. */
export const getAnimRules = () =>
  cmd<{ rules: import('./types').AnimRule[] }>('get_anim_rules');
/** Replaces the whole gift→animation rule list (animbox widget). */
export const saveAnimRules = (rules: import('./types').AnimRule[]) =>
  cmd<void>('save_anim_rules', { rules });
export const saveGoals = (goals: import('./types').StreamGoal[]) =>
  cmd<void>('save_goals', { goals });

/** Zeroes goal counters and re-arms completed goals. */
export const resetGoals = () => cmd<void>('reset_goals');

/** Starts a chat poll (viewers vote by typing the option number). */
export const pollStart = (cfg: import('./types').PollConfig) =>
  cmd<void>('poll_start', { cfg });

/** Ends the running poll — announces and dispatches the winner. */
export const pollStop = () => cmd<void>('poll_stop');

/** Live poll status for the UI card. */
export const pollStatus = () =>
  cmd<import('./types').PollStatus>('poll_status');

/** Starts (or restarts) the subathon countdown. */
export const subathonStart = (durS: number) =>
  cmd<void>('subathon_start', { durS });

/** Stops the countdown without the end alert. */
export const subathonStop = () => cmd<void>('subathon_stop');

/** Live subathon status. */
export const subathonStatus = () =>
  cmd<import('./types').SubathonStatus>('subathon_status');

/** Freezes the timer (events still add time while paused). */
export const subathonPause = () => cmd<boolean>('subathon_pause');

/** Resumes a frozen timer. */
export const subathonResume = () => cmd<boolean>('subathon_resume');

/** Saves the subathon rate knobs. */
export const saveSubathonCfg = (cfg: import('./types').SubathonCfg) =>
  cmd<void>('save_subathon_cfg', { cfg });

/** Pulls the next viewer from the `!join` queue. */
export const queueNext = () => cmd<{ user: string }>('queue_next');

/** Queue snapshot (open flag + ordered viewers + last called). */
export const queueStatus = () =>
  cmd<import('./types').QueueStatus>('queue_status');

/** Opens or closes `!join`. */
export const queueSetOpen = (open: boolean) =>
  cmd<void>('queue_set_open', { open });

/** Empties the queue. */
export const queueClear = () => cmd<void>('queue_clear');

/** Live hype-meter status. */
export const hypeStatus = () => cmd<import('./types').HypeStatus>('hype_status');

/** Saves the hype-meter knobs. */
export const saveHypeCfg = (cfg: import('./types').HypeCfg) =>
  cmd<void>('save_hype_cfg', { cfg });

/** Timed auto-events list. */
export const getTimedEvents = () =>
  cmd<import('./types').TimedEvent[]>('get_timed_events');

/** Replaces the timed-event list. */
export const saveTimedEvents = (events: import('./types').TimedEvent[]) =>
  cmd<void>('save_timed_events', { events });

/** Top-N viewers by points balance. */
export const pointsTop = () => cmd<import('./types').PointsRow[]>('points_top');

/** One viewer's balance. */
export const pointsBalance = (user: string) =>
  cmd<{ points: number }>('points_balance', { user });

/** Admin adjust: +N grants, -N takes. */
export const pointsAdjust = (user: string, delta: number) =>
  cmd<void>('points_adjust', { user, delta });

/** Current earn-rate knobs. */
export const getPointsCfg = () => cmd<import('./types').PointsCfg>('get_points_cfg');

/** Saves the earn-rate knobs. */
export const savePointsCfg = (cfg: import('./types').PointsCfg) =>
  cmd<void>('save_points_cfg', { cfg });

/** Soundboard: plays a media sound through the alerts overlay. */
export const soundboardPlay = (id: string) => cmd<void>('soundboard_play', { id });

/** `!buy` shop items list. */
export const getShopItems = () => cmd<import('./types').ShopItem[]>('get_shop_items');

/** Replaces the shop list. */
export const saveShopItems = (items: import('./types').ShopItem[]) =>
  cmd<void>('save_shop_items', { items });

/** Alert playback settings for the mapper status bar (§3.1–§3.2). */
export const getAlertsSettings = () =>
  cmd<{
    enabled: boolean;
    default_for_gifts_from_coins: number;
    default_duration_ms: number;
    volume: number;
  }>('get_alerts_settings');

/** Media-library items (files served at /media/<id>). */
export const mediaList = () => cmd<MediaItem[]>('media_list');

/** Copies a picked file into the media library (sniffed + capped). */
export const mediaImport = (path: string) => cmd<MediaItem>('media_import', { path });

/** Deletes an item — fails while rules still reference it. */
export const mediaDelete = (id: string) => cmd<void>('media_delete', { id });

/** Renames an item (display name). */
export const mediaRename = (id: string, name: string) =>
  cmd<void>('media_rename', { id, name });

/** Persists alert settings; the master switch applies live. */
/** TTS settings block (§6.2). */
export const getTtsSettings = () => cmd<TtsSettings>('get_tts_settings');
export const setTtsSettings = (tts: TtsSettings) =>
  cmd<void>('set_tts_settings', { tts });
/** Voices for an engine ("edge" neural | "sapi" system | "piper" local). */
export const ttsVoices = (engine?: string) =>
  cmd<TtsVoice[]>('tts_voices', { engine: engine ?? null });
/** Speaks a test phrase (bypasses read_* modes, obeys mute). */
export const ttsSay = (text: string, voice?: string, style?: string) =>
  cmd<void>('tts_say', { text, voice: voice ?? null, style: style ?? null });
/** ▶ preview of a gift-sound rule — plays the media/tts right now. */
export const ttsGiftPreview = (rule: GiftSoundRule) =>
  cmd<void>('tts_gift_preview', { rule });
/** Mute/unmute — drains the speech queue instantly (§6.3). */
export const ttsSetMuted = (muted: boolean) => cmd<void>('tts_set_muted', { muted });
export const getTtsMuted = () => cmd<boolean>('get_tts_muted');
/** Fired by the global mute hotkey and the mute button. */
export const onTtsMuted = (cb: (muted: boolean) => void): Promise<UnlistenFn> =>
  listen<boolean>('tts-muted', (e) => cb(e.payload));

/** Local Piper engine: is the binary installed + how many models on disk. */
export const piperStatus = () => cmd<PiperStatus>('piper_status');
/** Downloads + unpacks piper.exe (~22 MB) into app data. */
export const piperSetup = () => cmd<void>('piper_setup');
/** Downloads one Piper voice model (.onnx + .json) by catalogue id. */
export const piperVoiceDownload = (id: string) =>
  cmd<void>('piper_voice_download', { id });
/** Installs a community voice from a direct .onnx URL (game characters etc.). */
export const piperVoiceInstallUrl = (url: string) =>
  cmd<string>('piper_voice_install_url', { url });
/** Deletes a downloaded voice model. */
export const piperVoiceDelete = (id: string) =>
  cmd<void>('piper_voice_delete', { id });
/** Opens the voices folder — drop any .onnx + .onnx.json pair there. */
export const piperVoicesOpenDir = () => cmd<void>('piper_voices_open_dir');
/** Status of the local RVC voice-conversion server (tools/rvc-server). */
export const rvcStatus = () => cmd<RvcStatus>('rvc_status');

export const setAlertsSettings = (
  enabled: boolean,
  defaultForGiftsFromCoins: number,
  defaultDurationMs: number,
  volume: number
) =>
  cmd<void>('set_alerts_settings', {
    enabled,
    defaultForGiftsFromCoins,
    defaultDurationMs,
    volume,
  });

/** Backend base URL currently in use. */
export const getServerUrl = () => cmd<string>('get_server_url');

/** Points the launcher at another backend (persisted). */
export const setServerUrl = (url: string) => cmd<void>('set_server_url', { url });

// ---- cloud forward (Roblox relay) -------------------------------------------

/** Saves forward config; enabling also registers the key on the relay. */
export const setForwardConfig = (
  enabled: boolean,
  forwardUrl: string,
  relayAdminSecret: string
) =>
  cmd<void>('set_forward_config', {
    enabled,
    forwardUrl,
    relayAdminSecret,
  });

/** Rotates the stream key (re-registers when forwarding is on). */
export const regenerateStreamKey = () => cmd<string>('regenerate_stream_key');

/** Forwarder counters for the UI. */
export const getForwardStatus = () => cmd<ForwardStatus>('get_forward_status');

/** Saves the Roblox place ID for the launch deep link. */
export const setRobloxPlaceId = (placeId: string) =>
  cmd<void>('set_roblox_place_id', { placeId });

/** Opens the Roblox client into the configured experience. */
export const robloxLaunch = () => cmd<void>('roblox_launch');

/** Embedded Roblox bridge status (developer mode). */
export const robloxBridgeStatus = () => cmd<RobloxBridgeStatus>('roblox_bridge_status');

/** Starts/stops the embedded bridge (`port` null = keep current). */
export const robloxBridgeSet = (enabled: boolean, port: number | null = null) =>
  cmd<RobloxBridgeStatus>('roblox_bridge_set', { enabled, port });

/** Bridge up + steal-the-stream profile on air + Roblox client (if Place ID). */
export const robloxDevPlay = () => cmd<RobloxBridgeStatus>('roblox_dev_play');

/** Production «Играть»: profile on air + server forward + ticket launch. */
export const robloxPlay = () => cmd<RobloxStreamStatus>('roblox_play');

/** Server-side stream/room status (claimed room, queued events). */
export const robloxStreamStatus = () => cmd<RobloxStreamStatus>('roblox_stream_status');

/** Syncs the local stream-key copy with the server (manual `!key` fallback). */
export const robloxStreamKeySync = () => cmd<string>('roblox_stream_key_sync');

/** Rotates the stream key — kills leaked keys and resets room/Roblox binding. */
export const robloxStreamKeyRotate = () => cmd<string>('roblox_stream_key_rotate');

/** Sanitized diagnostics report text (no secrets) — for bug reports. */
export const getDiagnostics = () => cmd<string>('get_diagnostics');

/**
 * Self-update check: `null` when up to date. When an update is found it is
 * installed and the app relaunches, so a resolving promise means "no
 * update". Best-effort — callers should swallow failures.
 */
export const checkLauncherUpdate = () => cmd<string | null>('check_launcher_update');

// ---- events ----------------------------------------------------------------

/** Subscribes to mapped stream events pushed to the UI feed. */
export const onStreamEvent = (cb: (ev: StreamEvent) => void): Promise<UnlistenFn> =>
  listen<StreamEvent>('stream-event', (e) => cb(e.payload));

/** Subscribes to integration status changes. */
/** Fired when the sidecar saw the bio-code comment and the server verified the bind. */
export const onTiktokBindVerified = (
  cb: (p: { username: string }) => void
): Promise<UnlistenFn> =>
  listen<{ username: string }>('tiktok-bind-verified', (e) => cb(e.payload));

export const onIntegrationStatus = (
  cb: (p: { integration: string; status: unknown; message?: string }) => void
): Promise<UnlistenFn> =>
  listen<{ integration: string; status: unknown; message?: string }>(
    'integration-status',
    (e) => cb(e.payload)
  );

/** Subscribes to game process exits. */
export const onGameExited = (cb: (slug: string) => void): Promise<UnlistenFn> =>
  listen<{ slug: string }>('game-exited', (e) => cb(e.payload.slug));

/** Catalog snapshot changed on the backend — refresh the library badge. */
export const onCatalogChanged = (cb: () => void): Promise<UnlistenFn> =>
  listen('catalog-changed', () => cb());

// ---------------------------------------------------------------------------
// Admin API — thin wrappers; the server enforces role=admin (403 otherwise).
// ---------------------------------------------------------------------------

export const adminListGames = () => cmd<{ games: AdminGame[] }>('admin_list_games');
export const adminCreateGame = (
  slug: string,
  title: string,
  description: string,
  executable_name: string
) =>
  cmd<{ game: AdminGame }>('admin_create_game', {
    slug, title, description, executableName: executable_name,
  });
export const adminUpdateGame = (slug: string, patch: Record<string, string>) =>
  cmd<{ game: AdminGame }>('admin_update_game', { slug, patch });
export const adminUploadBuild = (
  slug: string,
  version: string,
  changelog: string,
  path: string
) => cmd<{ build: AdminBuild }>('admin_upload_build', { slug, version, changelog, path });
export const adminPublish = (slug: string, version: string) =>
  cmd<{ game: AdminGame }>('admin_publish', { slug, version });
export const adminUnpublish = (slug: string) =>
  cmd<{ game: AdminGame }>('admin_unpublish', { slug });
export const adminRollback = (slug: string) =>
  cmd<{ game: AdminGame }>('admin_rollback', { slug });
export const adminListUsers = (query: string) =>
  cmd<{ users: AdminUser[] }>('admin_list_users', { query });
export const adminGrantDays = (userId: number, days: number, comment: string) =>
  cmd<{ ok: boolean; subscription: Subscription }>('admin_grant_days', {
    userId, days, comment,
  });
export const adminResetHwid = (userId: number) =>
  cmd<{ ok: boolean }>('admin_reset_hwid', { userId });
export const adminSetPlan = (userId: number, planCode: string) =>
  cmd<{ ok: boolean }>('admin_set_plan', { userId, planCode });
export const adminSetRole = (userId: number, role: 'user' | 'publisher' | 'admin') =>
  cmd<{ ok: boolean }>('admin_set_role', { userId, role });
export const adminListPlans = () =>
  cmd<{ plans: Plan[] }>('admin_list_plans');
export const adminCreatePlan = (plan: Record<string, unknown>) =>
  cmd<{ plan: Plan }>('admin_create_plan', { plan });
export const adminUpdatePlan = (code: string, patch: Record<string, unknown>) =>
  cmd<{ plan: Plan }>('admin_update_plan', { code, patch });
export const adminAudit = () => cmd<{ entries: AuditEntry[] }>('admin_audit');

// --- Admin: promo codes + support queue (v12) ----------------------------------
export interface PromoCode {
  code: string;
  days: number;
  max_uses: number;
  uses: number;
  expires_at: string | null;
  created_by_email?: string | null;
  created_at: string;
}
export const adminPromoList = () => cmd<{ codes: PromoCode[] }>('admin_promo_list');
export const adminPromoCreate = (args: {
  days: number;
  code?: string;
  max_uses?: number;
  expires_at?: string;
}) => cmd<{ ok: boolean; code: string }>('admin_promo_create', args);
export const adminPromoRetire = (code: string) =>
  cmd<{ ok: boolean }>('admin_promo_retire', { code });

export interface AdminTicket {
  id: number;
  user_id: number;
  email: string;
  subject: string;
  status: 'open' | 'answered' | 'closed';
  created_at: string;
  updated_at: string;
}
export const adminSupportTickets = (status?: string) =>
  cmd<{ tickets: AdminTicket[] }>('admin_support_tickets', { status: status ?? null });
export const adminSupportTicket = (id: number) =>
  cmd<{ ticket: AdminTicket; messages: SupportMessage[] }>('admin_support_ticket', { id });
export const adminSupportReply = (id: number, body: string) =>
  cmd<{ ok: boolean }>('admin_support_reply', { id, body });
export const adminSupportStatus = (id: number, status: string) =>
  cmd<{ ok: boolean }>('admin_support_status', { id, status });

/** Upload progress events emitted by adminUploadBuild. */
export const onBuildUploadProgress = (
  cb: (p: { slug: string; sent: number; total: number }) => void
): Promise<UnlistenFn> =>
  listen<{ slug: string; sent: number; total: number }>('build-upload-progress', (e) =>
    cb(e.payload)
  );

// --- Managed Minecraft server (parity spec §9) --------------------------------
export const mcStatus = () => cmd<McStatus>('mc_status');
export const mcAcceptEula = () => cmd<void>('mc_accept_eula');
export const mcInstall = () => cmd<void>('mc_install');
export const mcStart = () => cmd<void>('mc_start');
export const mcStop = () => cmd<void>('mc_stop');
export const mcConsole = (cmdline: string) =>
  cmd<string>('mc_console', { cmd: cmdline });
export const mcSetSettings = (patch: {
  ramMb?: number;
  mcVersion?: string;
  onlineMode?: boolean;
  player?: string;
}) => cmd<void>('mc_set_settings', patch);
export const mcWorldReset = () => cmd<void>('mc_world_reset');
export const mcWorldBackup = () => cmd<string>('mc_world_backup');
/** Live server console lines (`mc-log` events). */
export const onMcLog = (cb: (line: string) => void): Promise<UnlistenFn> =>
  listen<string>('mc-log', (e) => cb(e.payload));

// --- MC plugin catalog (§9.4) ---------------------------------------------------
export const mcPluginCatalog = () => cmd<McPluginCatalog>('mc_plugin_catalog');
export const mcInstallPlugin = (slug: string) =>
  cmd<void>('mc_install_plugin', { slug });
export const mcRemovePlugin = (file: string) =>
  cmd<void>('mc_remove_plugin', { file });

// --- Growth: promo codes + referrals (EFIR parity) ----------------------------
export const promoRedeem = (code: string) =>
  cmd<{ ok: boolean; days: number; subscription: Subscription }>('promo_redeem', { code });
export const getReferrals = () =>
  cmd<{
    code: string;
    applied: number;
    days_earned: number;
    cap: number;
    referred: boolean;
    reward_days: number;
    referee_days: number;
  }>('get_referrals');
export const referralApply = (code: string) =>
  cmd<{ ok: boolean; days: number; subscription: Subscription }>('referral_apply', { code });

// --- Telegram login ------------------------------------------------------------
export const tgLoginStart = () =>
  cmd<{ code: string; url: string; expires_in: number }>('tg_login_start');
export const tgLoginStatus = (code: string) =>
  cmd<{
    status: 'pending' | 'ready';
    user?: { email: string };
    subscription?: Subscription;
  }>('tg_login_status', { code });

// --- Support messenger ---------------------------------------------------------
export interface SupportTicket {
  id: number;
  subject: string;
  status: 'open' | 'answered' | 'closed';
  created_at: string;
  updated_at: string;
  last_message?: { body: string; is_admin: number; created_at: string } | null;
}
export interface SupportMessage {
  id: number;
  is_admin: boolean;
  body: string;
  created_at: string;
}
export const supportTickets = () =>
  cmd<{ tickets: SupportTicket[] }>('support_tickets');
export const supportTicketCreate = (subject: string, body: string) =>
  cmd<{ ok: boolean; id: number }>('support_ticket_create', { subject, body });
export const supportTicket = (id: number) =>
  cmd<{ ticket: SupportTicket; messages: SupportMessage[] }>('support_ticket', { id });
export const supportReply = (id: number, body: string) =>
  cmd<{ ok: boolean }>('support_reply', { id, body });
export const supportClose = (id: number) =>
  cmd<{ ok: boolean }>('support_close', { id });

// --- External game adapters (§10.1) -------------------------------------------
export const adapterStatus = () => cmd<AdapterStatus>('adapter_status');
export const regenerateAdapterKey = () => cmd<string>('regenerate_adapter_key');

// --- Built-in interactive games (§7–§9) ----------------------------------------
export const builtinGames = () => cmd<BuiltinGamesView>('builtin_games');
export const gameStart = (gameId: string) =>
  cmd<{ session: GameSessionInfo | null }>('game_start', { gameId });
export const gamePause = () =>
  cmd<{ session: GameSessionInfo | null }>('game_pause');
export const gameResume = () =>
  cmd<{ session: GameSessionInfo | null }>('game_resume');
export const gameStop = () =>
  cmd<{ session: GameSessionInfo | null }>('game_stop');
export const gameCfg = (gameId: string) =>
  cmd<{ cfg: BuiltinGameCfg }>('game_cfg', { gameId });
export const gameSetCfg = (gameId: string, cfg: BuiltinGameCfg) =>
  cmd<{ cfg: BuiltinGameCfg }>('game_set_cfg', { gameId, cfg });
export const gameResults = () => cmd<{ results: GameResult[] }>('game_results');

// --- Stream session statistics («Рост эфира») --------------------------------
export const streamStatsList = () =>
  cmd<import('./types').StreamSessionRow[]>('stream_stats_list');
export const streamStatsGet = (id: string) =>
  cmd<import('./types').StreamStatsDetail>('stream_stats_get', { id });
export const viewersTop = (by: 'coins' | 'streams' | 'streak' | 'recent', limit = 50) =>
  cmd<import('./types').ViewerProfile[]>('viewers_top', { by, limit });
export const viewersCount = () => cmd<number>('viewers_count');
export const streamHealth = () => cmd<import('./types').HealthReport>('stream_health');

/** Effective manifest of a pack — the manifest editor's starting point. */
export const packManifest = (gameId: string) =>
  cmd<{
    id: string;
    dir_name: string;
    user_pack: boolean;
    overridden: boolean;
    manifest: Record<string, unknown>;
  }>('pack_manifest', { gameId });
/** Saves an edited manifest as a user-side patch over the pack. */
export const savePackManifest = (gameId: string, manifest: Record<string, unknown>) =>
  cmd<{ ok: boolean; path: string }>('save_pack_manifest', { gameId, manifest });
/** Removes the user manifest patch — bundled defaults are restored. */
export const resetPackManifest = (gameId: string) =>
  cmd<{ ok: boolean }>('reset_pack_manifest', { gameId });
/** Admin catalogue — every pack on disk including hidden (section panel). */
export const packAdminList = () =>
  cmd<{ games: BuiltinGameMeta[] }>('pack_admin_list');

// --- EFIR-таймер: node-движок (efir_node.rs, архивная реализация) -----------
export interface EfirNodeState {
  running: boolean;
  port: number;
  failStreak?: number;
  lastError?: string;
  state: null | {
    t: number; oppT: number; running: boolean; frozen: boolean;
    reversed: boolean; ruined: boolean; mult: number; debuff: number;
    likeTotal?: number; likeProg?: number;
  };
  urls: {
    timer: string | null; roll: string | null; stats: string | null;
    panel: string | null; remote: string | null;
  };
}
export const efirNodeState = () => cmd<EfirNodeState>('efir_node_state');
export const efirNodeAction = (action: Record<string, unknown>) =>
  cmd<void>('efir_node_action', { action });

// --- Лавка слов: word-game node (word_game.rs) -------------------------------
export interface WordGameState {
  running: boolean;
  port: number;
  failStreak?: number;
  lastError?: string;
  state: null | Record<string, unknown>;
  urls: {
    game: string | null; panel: string | null; remote: string | null;
    widgets: string | null; leaders: string | null; map: string | null;
  };
}
export const wordGameState = () => cmd<WordGameState>('word_game_state');
export const wordGameAction = (action: Record<string, unknown>) =>
  cmd<void>('word_game_action', { action });
export type WordGameWindowKind = 'game' | 'panel' | 'remote' | 'leaders' | 'map' | 'widgets';
export const openWordgameWindow = (kind: WordGameWindowKind) =>
  cmd<void>('open_wordgame_window', { kind });
export const closeWordgameWindow = (kind: WordGameWindowKind) =>
  cmd<void>('close_wordgame_window', { kind });

// --- EFIR stream timer (efirtimer.rs) -----------------------------------------
export const efirtimerStatus = () =>
  cmd<import('./types').EfirTimerStatus>('efirtimer_status');
export const efirtimerStart = (durS: number) =>
  cmd<void>('efirtimer_start', { durS });
export const efirtimerStop = () => cmd<void>('efirtimer_stop');
export const efirtimerPause = () => cmd<boolean>('efirtimer_pause');
export const efirtimerResume = () => cmd<boolean>('efirtimer_resume');
export const saveEfirtimerCfg = (cfg: import('./types').EfirTimerCfg) =>
  cmd<void>('save_efirtimer_cfg', { cfg });
export const efirtimerManual = (action: string, secs?: number, rouletteId?: string) =>
  cmd<void>('efirtimer_manual', { action, secs, rouletteId });
export const efirtimerImport = (json: string) =>
  cmd<import('./types').EfirTimerCfg>('efirtimer_import', { json });
export const efirtimerCardPick = (index: number) =>
  cmd<boolean>('efirtimer_card_pick', { index });
export const openTimerWindow = (kind: 'timer' | 'roll' | 'stats' | 'pult', chroma = false) =>
  cmd<void>('open_timer_window', { kind, chroma });
export const closeTimerWindow = (kind: 'timer' | 'roll' | 'stats' | 'pult') =>
  cmd<void>('close_timer_window', { kind });