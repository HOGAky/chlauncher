/**
 * @file LibraryPage.tsx
 * Game library grid: download/update/play/kill per game + launch window
 * options tuned for TikTok Live Studio capture (9:16, borderless,
 * always-on-top, chroma key).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { Download, Play, RefreshCw, Square, Lock, Timer, MonitorPlay, Globe, Pencil } from 'lucide-react';
import * as api from '../api';
import { useApp } from '../App';
import type { BuiltinGameMeta, LibraryEntry, WindowOptions } from '../types';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from '../components/ui/card';
import { Badge } from '../components/ui/badge';
import { Switch } from '../components/ui/switch';
import RobloxCard from '../components/RobloxCard';
import WordGameCard from '../components/WordGameCard';
import GameEditDialog from '../components/GameEditDialog';
import OnboardingCard from '../components/OnboardingCard';

import { humanError } from '../errorMessages';
const RESOLUTIONS: { label: string; w: number; h: number }[] = [
  { label: '9:16 · 540×960', w: 540, h: 960 },
  { label: '9:16 · 1080×1920', w: 1080, h: 1920 },
  { label: '16:9 · 1280×720', w: 1280, h: 720 },
  { label: '16:9 · 1920×1080', w: 1920, h: 1080 },
];

export default function LibraryPage({ onNavigate }: { onNavigate?: (page: string) => void }) {
  const { subscription, boot, overlayUrl } = useApp();
  const active = subscription?.status === 'active';
  // Admin account (TG-owner/admin role) — unlocks the manifest editor.
  const isAdmin = boot?.role === 'admin';
  const [games, setGames] = useState<LibraryEntry[]>([]);
  // Folder-pack catalogue (bundled public/games + <app-data>/games):
  // local overlay pages AND remote link-packs (e.g. the Roblox place).
  const [packs, setPacks] = useState<BuiltinGameMeta[]>([]);
  const [busy, setBusy] = useState<Record<string, string>>({});
  const [opts, setOpts] = useState<WindowOptions>(
    boot?.window_options ?? { width: 540, height: 960, borderless: true, always_on_top: true, chroma_key: false }
  );
  const [error, setError] = useState<string | null>(null);
  // Вкладка каталога: «все» | бесплатные | по тарифу | АФК-стримы |
  // имя пользовательского раздела из манифестов (`section` в game.json).
  const [tab, setTab] = useState<string>('all');
  const [editing, setEditing] = useState<string | null>(null);

  /** Card icon URL — `p.icon` from Rust already carries `/games-assets/<dir>/...`. */
  const iconUrl = (p: BuiltinGameMeta) => {
    const origin = overlayUrl.match(/^(https?:\/\/[^/]+)/)?.[1];
    return p.icon && origin ? `${origin}${p.icon}` : null;
  };

  const refresh = useCallback(() => {
    api.listGames().then((r) => setGames(r.games)).catch((e) => setError(humanError(e)));
    api.builtinGames().then((r) => setPacks(r.games)).catch(() => {});
  }, []);

  useEffect(() => {
    refresh();
    let un: (() => void) | undefined;
    let un2: (() => void) | undefined;
    api.onGameExited(() => refresh()).then((u) => (un = u));
    api.onCatalogChanged(() => refresh()).then((u) => (un2 = u));
    return () => {
      un?.();
      un2?.();
    };
  }, [refresh]);

  /** Уникальные разделы из манифестов пакетов → свои вкладки. */
  const sections = [
    ...new Set(packs.map((p) => p.section).filter((s): s is string => !!s)),
  ].sort((a, b) => a.localeCompare(b));

  /** Бесплатный пакет (`free:true` или своя локальная папка) vs «По тарифу». */
  const isFreePack = (p: BuiltinGameMeta) =>
    p.free === true || (!!p.user_pack && !p.overridden);

  /** Фильтр пакета под активную вкладку. */
  const packVisible = (p: BuiltinGameMeta) =>
    tab === 'all' ||
    (tab === 'free'
      ? isFreePack(p)
      : tab === 'paid'
        ? !isFreePack(p)
        : tab === 'afk'
          ? p.afk
          : p.section === tab);

  /** Wraps an action with per-game busy state + error surfacing. */
  const act = (slug: string, label: string, fn: () => Promise<unknown>) => async () => {
    setBusy((b) => ({ ...b, [slug]: label }));
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(`${slug}: ${humanError(e)}`);
    } finally {
      setBusy((b) => ({ ...b, [slug]: '' }));
      refresh();
    }
  };

  const setOpt = <K extends keyof WindowOptions>(k: K, v: WindowOptions[K]) =>
    setOpts((o) => ({ ...o, [k]: v }));

  return (
    <div className="flex flex-col gap-4">
      <OnboardingCard onNavigate={onNavigate} />
      <div className="flex items-center justify-between">
        <h1 className="text-lg font-semibold">Библиотека игр</h1>
        <Badge variant={active ? 'success' : 'destructive'}>
          {active ? 'Подписка активна' : 'Free · только бесплатные игры'}
        </Badge>
      </div>

      {/* Launch window options for TikTok Live Studio capture */}
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Параметры окна игры (для TikTok Live Studio)</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap items-center gap-x-6 gap-y-3 text-sm">
          <label className="flex items-center gap-2">
            <span className="text-muted-foreground">Разрешение</span>
            <select
              className="h-8 rounded-md border border-input bg-secondary/40 px-2 text-sm"
              value={`${opts.width}x${opts.height}`}
              onChange={(e) => {
                const [w, h] = e.target.value.split('x').map(Number);
                setOpts((o) => ({ ...o, width: w, height: h }));
              }}
            >
              {RESOLUTIONS.map((r) => (
                <option key={r.label} value={`${r.w}x${r.h}`}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-muted-foreground">
            Без рамок
            <Switch checked={opts.borderless} onCheckedChange={(v) => setOpt('borderless', v)} />
          </label>
          <label className="flex items-center gap-2 text-muted-foreground">
            Поверх окон
            <Switch checked={opts.always_on_top} onCheckedChange={(v) => setOpt('always_on_top', v)} />
          </label>
          <label className="flex items-center gap-2 text-muted-foreground">
            <span className="inline-block h-3 w-3 rounded-sm bg-[#00FF00]" />
            Chroma Key
            <Switch
              checked={opts.chroma_key}
              onCheckedChange={(v) => {
                setOpt('chroma_key', v);
                api.setChromaKey(v).catch(() => {});
              }}
            />
          </label>
        </CardContent>
      </Card>

      {error && (
        <div className="text-xs text-red-400 bg-destructive/10 border border-destructive/30 rounded-md px-3 py-2">
          {error}
        </div>
      )}

      {/* Вкладки: вместо бейджей «тариф» на каждой карточке — фильтр
          сверху по доступности + свои разделы из манифестов. */}
      <div className="flex gap-1 border-b border-border flex-wrap">
        {(
          [
            ['all', 'Все'],
            ['free', 'Бесплатные'],
            ['paid', 'По тарифу'],
            ['afk', 'АФК-стримы'],
            // Пользовательские разделы — уникальные `section` из манифестов.
            ...sections.map((s): [string, string] => [s, s]),
          ] as [string, string][]
        ).map(([k, label]) => (
          <button
            key={k}
            onClick={() => setTab(k)}
            className={`px-3 py-1.5 text-sm -mb-px border-b-2 transition-colors ${
              tab === k
                ? 'border-primary text-foreground font-medium'
                : 'border-transparent text-muted-foreground hover:text-foreground'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {/* Built-in app — the stream timer; viewers extend the countdown
            via gifts/likes/subs. Rendered by /overlay/timer in a capture
            window, configured on the «Таймер» page. */}
        {['all', 'free', 'afk'].includes(tab) && (
        <Card className="overflow-hidden border-primary/40">
          <div className="h-24 bg-gradient-to-br from-pink-500/30 to-violet-500/30 flex items-end p-3">
            <span className="text-2xl font-black opacity-70 flex items-center gap-2">
              <Timer size={22} /> Таймер эфира
            </span>
          </div>
          <CardHeader className="pb-2">
            <div className="flex items-center justify-between">
              <CardTitle>Таймер эфира</CardTitle>
              <Badge variant="success">Встроено</Badge>
            </div>
            <p className="text-xs text-muted-foreground">приложение лаунчера</p>
          </CardHeader>
          <CardContent>
            <p className="text-sm text-muted-foreground line-clamp-2">
              EFIR-таймер со щитом, руинером, бустами, рулетками и кошельками зрителей.
              Настройка триггеров и тем — на странице «Таймер».
            </p>
          </CardContent>
          <CardFooter className="flex-wrap gap-2">
            <Button
              size="sm"
              disabled={!!busy.__timer}
              onClick={act('__timer', 'open', () => api.openTimerWindow('timer', false))}
            >
              <Play size={14} /> Открыть окно
            </Button>
            <Button
              size="sm"
              variant="secondary"
              disabled={!!busy.__timer}
              title="Пурпурный фон — для chroma-key в LIVE Studio"
              onClick={act('__timer', 'open', () => api.openTimerWindow('timer', true))}
            >
              Chroma
            </Button>
            <Button
              size="sm"
              variant="outline"
              disabled={!!busy.__timer}
              title="Открыть пульт управления таймером"
              onClick={act('__timer', 'pult', () => api.openTimerWindow('pult', false))}
            >
              Пульт
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!!busy.__timer}
              title="Закрыть окно таймера"
              onClick={act('__timer', 'close', () => api.closeTimerWindow('timer'))}
            >
              <Square size={14} /> Закрыть
            </Button>
          </CardFooter>
        </Card>
        )}
        {/* Folder packs (public/games + <app-data>/games): «pack» cards
            open a capture window, «remote» link-packs dispatch on
            launch.kind — «roblox» renders the full Roblox card. */}
        {packs
          .filter(packVisible)
          .map((p) =>
          p.remote ? (
            p.launch?.kind === 'roblox' ? (
              <RobloxCard
                key={p.id}
                pack={p}
                iconUrl={iconUrl(p)}
                onEdit={isAdmin ? () => setEditing(p.id) : undefined}
              />
            ) : p.launch?.kind === 'wordgame' ? (
              <WordGameCard
                key={p.id}
                pack={p}
                iconUrl={iconUrl(p)}
                onOpen={() => onNavigate?.('wordgame')}
              />
            ) : (
              <Card key={p.id} className="overflow-hidden">
                <div className="h-24 bg-gradient-to-br from-sky-500/30 to-indigo-500/30 flex items-end justify-center p-2">
                  {iconUrl(p) ? (
                    <img src={iconUrl(p)!} alt="" className="h-full object-contain drop-shadow" />
                  ) : (
                    <span className="text-2xl font-black opacity-70">{p.title}</span>
                  )}
                </div>
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between">
                    <CardTitle>{p.title}</CardTitle>
                    <div className="flex items-center gap-1.5">
                      <Badge variant="outline">
                        <Globe size={11} className="mr-1" /> Серверная
                      </Badge>
                      {isAdmin && (
                        <Button
                          size="sm"
                          variant="ghost"
                          className="h-6 w-6 p-0"
                          title="Редактировать манифест (game.json)"
                          onClick={() => setEditing(p.id)}
                        >
                          <Pencil size={12} />
                        </Button>
                      )}
                    </div>
                  </div>
                  <p className="text-xs text-muted-foreground">удалённый сервер · {p.launch?.kind}</p>
                </CardHeader>
                <CardContent>
                  <p className="text-sm text-muted-foreground line-clamp-2">{p.desc}</p>
                </CardContent>
              </Card>
            )
          ) : (
            <Card key={p.id} className="overflow-hidden">
              <div className="h-24 bg-gradient-to-br from-emerald-500/30 to-teal-500/30 flex items-end justify-center p-2">
                {iconUrl(p) ? (
                  <img src={iconUrl(p)!} alt="" className="h-full object-contain drop-shadow" />
                ) : (
                  <span className="text-2xl font-black opacity-70">{p.title}</span>
                )}
              </div>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle>{p.title}</CardTitle>
                  <div className="flex items-center gap-1.5">
                    {p.overridden ? (
                      <Badge variant="warning">Изменено</Badge>
                    ) : p.user_pack ? (
                      <Badge variant="outline" title={p.assets_base ?? 'папка-пакет'}>
                        Своя папка
                      </Badge>
                    ) : null}
                    {isAdmin && (
                      <Button
                        size="sm"
                        variant="ghost"
                        className="h-6 w-6 p-0"
                        title="Редактировать манифест (game.json)"
                        onClick={() => setEditing(p.id)}
                      >
                        <Pencil size={12} />
                      </Button>
                    )}
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">окно захвата · LIVE</p>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground line-clamp-2">{p.desc}</p>
              </CardContent>
              <CardFooter>
                <Button
                  size="sm"
                  disabled={!!busy[p.id] || !p.allowed}
                  title={p.allowed ? '' : 'Игра по тарифу — активируйте подписку'}
                  onClick={act(p.id, 'open', async () => {
                    await api.gameStart(p.id);
                    await api.openOverlayWindow((p.overlay_path ?? '').replace(/^\//, ''), false);
                  })}
                >
                  {p.allowed ? <Play size={14} /> : <Lock size={14} />} Играть
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={!!busy[p.id] || !p.allowed}
                  title={
                    p.allowed
                      ? 'Пурпурный фон — для chroma-key в LIVE Studio'
                      : 'Игра по тарифу — активируйте подписку'
                  }
                  onClick={act(p.id, 'open', async () => {
                    await api.gameStart(p.id);
                    await api.openOverlayWindow((p.overlay_path ?? '').replace(/^\//, ''), true);
                  })}
                >
                  <MonitorPlay size={14} /> Chroma
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={!!busy[p.id]}
                  title="Закрыть окно захвата этой игры"
                  onClick={act(p.id, 'close', () =>
                    api.closeOverlayWindow((p.overlay_path ?? '').replace(/^\//, ''))
                  )}
                >
                  <Square size={14} /> Закрыть
                </Button>
              </CardFooter>
            </Card>
          )
        )}
        {games
          .filter(
            (g) =>
              ['all', 'free', 'paid'].includes(tab) &&
              (tab === 'all' || (tab === 'free' ? g.is_free : !g.is_free))
          )
          .map((g) => {
          const isBusy = !!busy[g.slug];
          // §8.3: Free accounts play is_free titles; paid titles need an
          // active sub AND the paid_games entitlement (undefined = not
          // fetched yet → optimistic, the server still enforces).
          const canPlay = g.is_free || (active && (g.paid_games_allowed ?? true));
          return (
            <Card key={g.slug} className="overflow-hidden">
              <div className="h-24 bg-gradient-to-br from-primary/30 to-accent/30 flex items-end p-3">
                <span className="text-2xl font-black opacity-70">{g.title}</span>
              </div>
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle>{g.title}</CardTitle>
                  <div className="flex gap-1.5">
                    {g.running && <Badge variant="success">Запущена</Badge>}
                    {g.update_available && <Badge variant="warning">Обновление</Badge>}
                    {g.is_free ? (
                      <Badge variant="outline">Free</Badge>
                    ) : !g.paid_games_allowed && !active ? (
                      <Badge variant="destructive">Платная</Badge>
                    ) : null}
                    {!g.installed && <Badge variant="outline">Не установлена</Badge>}
                  </div>
                </div>
                <p className="text-xs text-muted-foreground">
                  v{g.version}
                  {g.installed && ` · установлена v${g.installed.version}`}
                </p>
              </CardHeader>
              <CardContent>
                <p className="text-sm text-muted-foreground line-clamp-2">{g.description}</p>
              </CardContent>
              <CardFooter>
                {!g.installed || g.update_available ? (
                  <Button
                    size="sm"
                    variant="secondary"
                    disabled={isBusy || !canPlay}
                    title={canPlay ? '' : 'Платная игра — нужна подписка'}
                    onClick={act(g.slug, 'dl', () => api.downloadGame(g.slug))}
                  >
                    {g.update_available ? <RefreshCw size={14} /> : <Download size={14} />}
                    {isBusy ? 'Загрузка…' : g.update_available ? 'Обновить' : 'Скачать'}
                  </Button>
                ) : (
                  <>
                    <Button
                      size="sm"
                      disabled={isBusy || !canPlay || g.running}
                      title={canPlay ? '' : 'Платная игра — нужна подписка'}
                      onClick={act(g.slug, 'play', () => api.playGame(g.slug, opts))}
                    >
                      {canPlay ? <Play size={14} /> : <Lock size={14} />}
                      {isBusy ? 'Запуск…' : 'Играть'}
                    </Button>
                    {g.running && (
                      <Button
                        size="sm"
                        variant="destructive"
                        onClick={() => {
                          if (window.confirm(`Закрыть «${g.title}»? Сначала будет отправлен graceful shutdown.`)) {
                            void act(g.slug, 'kill', () => api.killGame(g.slug))();
                          }
                        }}
                      >
                        <Square size={14} /> Закрыть
                      </Button>
                    )}
                  </>
                )}
              </CardFooter>
            </Card>
          );
        })}
        {games.length === 0 && packs.length === 0 && (
          <p className="text-sm text-muted-foreground col-span-full">
            Каталог пуст или сервер недоступен.
          </p>
        )}
        {tab === 'paid' &&
          packs.every((p) => p.allowed) &&
          games.every((g) => g.is_free) && (
            <p className="text-sm text-muted-foreground col-span-full">
              Платных игр пока нет — весь каталог доступен бесплатно.
            </p>
          )}
        {tab === 'free' &&
          packs.every((p) => !p.allowed) &&
          games.every((g) => !g.is_free) && (
            <p className="text-sm text-muted-foreground col-span-full">
              Бесплатных игр нет — все записи требуют тариф.
            </p>
          )}
        {tab === 'afk' && packs.every((p) => !p.afk) && (
          <p className="text-sm text-muted-foreground col-span-full">
            Самоиграющих игр нет — пометь папку флагом «afk»: true в game.json.
          </p>
        )}
        {sections.includes(tab) && packs.every((p) => p.section !== tab) && (
          <p className="text-sm text-muted-foreground col-span-full">
            В разделе «{tab}» пусто — привяжи игру полем «section» в game.json
            или через редактор (карандаш на карточке).
          </p>
        )}
      </div>
      {editing && (
        <GameEditDialog
          gameId={editing}
          sections={sections}
          onClose={(changed) => {
            setEditing(null);
            if (changed) refresh();
          }}
        />
      )}
    </div>
  );
}
