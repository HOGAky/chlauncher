/**
 * @file HistoryPage.tsx
 * «Статистика» — per-minute stream session history («Рост эфира»): which
 * content actually pulls the stream forward. Left column — session list
 * (polled every 15 s), right column — selected session: summary cards,
 * three inline-SVG charts (no chart libraries, no new deps), a game-timeline
 * strip, per-game table sorted by coins/hour and top-donors table.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { BarChart3 } from 'lucide-react';
import * as api from '../api';
import type { GameSummary, StreamSessionRow, StreamStatsDetail, ViewerProfile } from '../types';
import { humanError } from '../errorMessages';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Badge } from '../components/ui/badge';
import { cn, useVisibleInterval } from '../lib/utils';

const fmtDur = (ms: number): string => {
  if (ms <= 0) return '—';
  const m = Math.round(ms / 60000);
  if (m < 60) return `${m} мин`;
  return `${Math.floor(m / 60)} ч ${m % 60} мин`;
};

const fmtTime = (ms: number): string => {
  const d = new Date(ms);
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mi = String(d.getMinutes()).padStart(2, '0');
  return `${dd}.${mm} ${hh}:${mi}`;
};

/** Цвет игры на полосе-таймлайне — детерминированно из id. */
const gameColor = (id: string): string => {
  if (!id) return '#3f3f46';
  let h = 0;
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0;
  return `hsl(${h % 360}, 65%, 45%)`;
};

/** Маленький инлайновый SVG-график: столбцы или линия. Без библиотек. */
function MiniChart({
  values,
  kind,
  height = 64,
}: {
  values: (number | null)[];
  kind: 'bars' | 'line';
  height?: number;
}) {
  const w = 100; // viewBox-проценты, растягивается по ширине
  const max = Math.max(1, ...values.map((v) => v ?? 0));
  const n = Math.max(1, values.length);
  if (kind === 'bars') {
    const bw = w / n;
    return (
      <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
        {values.map((v, i) => (
          <rect
            key={i}
            x={i * bw + bw * 0.15}
            y={height - ((v ?? 0) / max) * (height - 4)}
            width={bw * 0.7}
            height={Math.max(1, ((v ?? 0) / max) * (height - 4))}
            className="fill-primary/70"
          />
        ))}
      </svg>
    );
  }
  const pts = values
    .map((v, i) => (v == null ? null : `${((i + 0.5) / n) * w},${height - 2 - (v / max) * (height - 6)}`))
    .filter(Boolean) as string[];
  if (pts.length === 0) return null;
  return (
    <svg viewBox={`0 0 ${w} ${height}`} preserveAspectRatio="none" className="w-full" style={{ height }}>
      <polyline points={pts.join(' ')} fill="none" className="stroke-primary" strokeWidth={1.2} vectorEffect="non-scaling-stroke" />
    </svg>
  );
}


/** Вкладка «Зрители» — долгосрочные профили постоянных зрителей. */
function ViewersTab() {
  const [by, setBy] = useState<'coins' | 'streams' | 'streak' | 'recent'>('coins');
  const [rows, setRows] = useState<ViewerProfile[]>([]);
  const [total, setTotal] = useState(0);

  useVisibleInterval(() => {
    api.viewersTop(by, 50).then(setRows).catch(() => {});
    api.viewersCount().then(setTotal).catch(() => {});
  }, 15_000);

  const fmtSeen = (ms: number) => {
    const d = new Date(ms);
    return `${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  };

  const SORTS: [typeof by, string][] = [
    ['coins', 'По монетам'],
    ['streams', 'По эфирам'],
    ['streak', 'По серии дней'],
    ['recent', 'Недавние'],
  ];

  return (
    <Card>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between flex-wrap gap-2">
          <CardTitle className="text-sm">Зрители — всего профилей: {total}</CardTitle>
          <div className="flex gap-1">
            {SORTS.map(([key, label]) => (
              <button
                key={key}
                onClick={() => setBy(key)}
                className={cn(
                  'rounded-md px-2 py-1 text-xs transition-colors',
                  by === key ? 'bg-primary/15 text-primary font-medium' : 'text-muted-foreground hover:bg-secondary/60'
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <div className="py-6 text-center text-sm text-muted-foreground">
            Профили появятся после первого живого эфира (симулятор не считается).
          </div>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-[11px] text-muted-foreground">
                <th className="pb-1 font-medium"></th>
                <th className="pb-1 font-medium">Ник</th>
                <th className="pb-1 font-medium">Эфиров</th>
                <th className="pb-1 font-medium">Серия дней</th>
                <th className="pb-1 font-medium">Монеты</th>
                <th className="pb-1 font-medium">Комментарии</th>
                <th className="pb-1 font-medium">Последний визит</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((v) => (
                <tr key={v.key} className="border-t border-border/50">
                  <td className="py-1.5 w-9">
                    {v.avatar_url ? (
                      <img
                        src={v.avatar_url}
                        alt=""
                        referrerPolicy="no-referrer"
                        className="h-6 w-6 rounded-full"
                        onError={(e) => ((e.target as HTMLImageElement).style.display = 'none')}
                      />
                    ) : null}
                  </td>
                  <td>{v.nick || v.key}</td>
                  <td>{v.streams}</td>
                  <td>{v.streak_days}</td>
                  <td>{v.coins}</td>
                  <td>{v.comments}</td>
                  <td className="text-muted-foreground">{fmtSeen(v.last_seen_ms)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

export default function HistoryPage() {
  const [tab, setTab] = useState<'streams' | 'viewers'>('streams');
  const [rows, setRows] = useState<StreamSessionRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<StreamStatsDetail | null>(null);
  const [titles, setTitles] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  useVisibleInterval(() => {
    api
      .streamStatsList()
      .then((list) => {
        setRows(list);
        setError(null);
        setSelected((cur) => cur ?? list[0]?.id ?? null);
      })
      .catch((e) => setError(humanError(e)));
  }, 15_000);

  useEffect(() => {
    api
      .builtinGames()
      .then((v) => {
        const map: Record<string, string> = {};
        for (const g of v.games) map[g.id] = g.title;
        setTitles(map);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    if (!selected) {
      setDetail(null);
      return;
    }
    let live = true;
    const load = () =>
      api
        .streamStatsGet(selected)
        .then((d) => live && setDetail(d))
        .catch(() => live && setDetail(null));
    void load();
    const id = setInterval(load, 15_000);
    return () => {
      live = false;
      clearInterval(id);
    };
  }, [selected]);

  const gameTitle = (id: string) => titles[id] || id || 'Без игры';

  const stats = useMemo(() => {
    if (!detail) return null;
    const s = detail.session;
    const dur = (s.ended_ms || Date.now()) - s.started_ms;
    let likes = 0;
    let subs = 0;
    let coins = 0;
    let comments = 0;
    let peak: number | null = null;
    for (const m of s.minutes) {
      likes += m.likes;
      subs += m.subs;
      coins += m.coins;
      comments += m.comments;
      if (m.viewers != null) peak = Math.max(peak ?? 0, m.viewers);
    }
    const mins = Math.max(1, s.minutes.length);
    return { dur, likes, subs, coins, comments, peak, perHour: (coins / mins) * 60, cpm: comments / mins };
  }, [detail]);

  const bestGame = useMemo(() => {
    if (!detail || detail.games.length === 0) return null;
    return detail.games.reduce((a, b) => (b.coins_per_hour > a.coins_per_hour ? b : a)).game;
  }, [detail]);

  const emptyStreams = rows.length === 0 && !error;

  return (
    <div className="space-y-4">
      <div className="flex items-center gap-4">
        <h1 className="text-lg font-semibold flex items-center gap-2">
          <BarChart3 size={18} /> Статистика
        </h1>
        <div className="flex gap-1">
          {(['streams', 'viewers'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className={cn(
                'rounded-md px-3 py-1 text-sm transition-colors',
                tab === t ? 'bg-primary/15 text-primary font-medium' : 'text-muted-foreground hover:bg-secondary/60'
              )}
            >
              {t === 'streams' ? 'Эфиры' : 'Зрители'}
            </button>
          ))}
        </div>
      </div>
      {error && <div className="text-sm text-destructive">{error}</div>}
      {tab === 'viewers' && <ViewersTab />}
      {tab === 'streams' && emptyStreams && (
        <Card>
          <CardContent className="py-8 text-center text-sm text-muted-foreground">
            Статистика появится после первого эфира. Проверить можно через Симулятор.
          </CardContent>
        </Card>
      )}
      {tab === 'streams' && !emptyStreams && <div className="grid grid-cols-[280px_1fr] gap-4 items-start">
        {/* Список эфиров */}
        <div className="space-y-2">
          {rows.map((r) => (
            <button
              key={r.id}
              onClick={() => setSelected(r.id)}
              className={cn(
                'w-full text-left rounded-lg border p-3 transition-colors',
                selected === r.id ? 'border-primary bg-primary/5' : 'border-border bg-card hover:bg-secondary/40'
              )}
            >
              <div className="flex items-center gap-2">
                <span className="text-sm font-medium">{fmtTime(r.started_ms)}</span>
                {r.live && <Badge variant="default">идёт</Badge>}
                {r.sources.includes('simulator') && <Badge variant="outline">симулятор</Badge>}
              </div>
              <div className="mt-1 text-xs text-muted-foreground">
                {fmtDur((r.ended_ms || Date.now()) - r.started_ms)} · {r.coins} мон. · {r.comments} комм. ·{' '}
                {r.unique_viewers} уник.
              </div>
            </button>
          ))}
        </div>

        {/* Выбранный эфир */}
        {detail && stats && (
          <div className="space-y-4 min-w-0">
            <div className="grid grid-cols-4 gap-3">
              {[
                ['Длительность', fmtDur(stats.dur)],
                ['Монеты', String(stats.coins)],
                ['Монет в час', stats.perHour.toFixed(0)],
                ['Комм. в минуту', stats.cpm.toFixed(1)],
                ['Лайки', String(stats.likes)],
                ['Подписки', String(stats.subs)],
                ['Уникальные зрители', String(detail.session.unique_viewers)],
                ['Пик зрителей', stats.peak != null ? String(stats.peak) : '—'],
              ].map(([label, value]) => (
                <Card key={label}>
                  <CardContent className="p-3">
                    <div className="text-[11px] text-muted-foreground">{label}</div>
                    <div className="text-lg font-semibold">{value}</div>
                  </CardContent>
                </Card>
              ))}
            </div>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Ход эфира по минутам</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <div>
                  <div className="text-[11px] text-muted-foreground mb-1">Монеты</div>
                  <MiniChart kind="bars" values={detail.session.minutes.map((m) => m.coins)} />
                </div>
                <div>
                  <div className="text-[11px] text-muted-foreground mb-1">Комментарии</div>
                  <MiniChart kind="line" values={detail.session.minutes.map((m) => m.comments)} />
                </div>
                {detail.session.minutes.some((m) => m.viewers != null) && (
                  <div>
                    <div className="text-[11px] text-muted-foreground mb-1">Зрители</div>
                    <MiniChart kind="line" values={detail.session.minutes.map((m) => m.viewers ?? null)} />
                  </div>
                )}
                {/* Полоса «какая игра шла» */}
                <div>
                  <div className="flex h-2.5 w-full overflow-hidden rounded">
                    {detail.session.minutes.map((m, i) => (
                      <div key={i} style={{ background: gameColor(m.game ?? ''), flex: 1 }} />
                    ))}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-3">
                    {detail.games
                      .filter((g) => g.game)
                      .map((g) => (
                        <span key={g.game} className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <span className="inline-block h-2 w-2 rounded-sm" style={{ background: gameColor(g.game) }} />
                          {gameTitle(g.game)}
                        </span>
                      ))}
                    <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                      <span className="inline-block h-2 w-2 rounded-sm" style={{ background: gameColor('') }} />
                      Без игры
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader className="pb-2">
                <CardTitle className="text-sm">Игры</CardTitle>
              </CardHeader>
              <CardContent>
                <table className="w-full text-sm">
                  <thead>
                    <tr className="text-left text-[11px] text-muted-foreground">
                      <th className="pb-1 font-medium">Игра</th>
                      <th className="pb-1 font-medium">Минут</th>
                      <th className="pb-1 font-medium">Монеты</th>
                      <th className="pb-1 font-medium">Монет/час</th>
                      <th className="pb-1 font-medium">Комм./мин</th>
                      <th className="pb-1 font-medium">Зрители ср.</th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...detail.games]
                      .sort((a, b) => b.coins_per_hour - a.coins_per_hour)
                      .map((g: GameSummary) => (
                        <tr key={g.game || '—'} className={cn('border-t border-border/50', g.game === bestGame && g.game !== '' && 'bg-primary/10')}>
                          <td className="py-1.5">{gameTitle(g.game)}</td>
                          <td>{g.minutes}</td>
                          <td>{g.coins}</td>
                          <td>{g.coins_per_hour.toFixed(0)}</td>
                          <td>{g.comments_per_min.toFixed(1)}</td>
                          <td>{g.avg_viewers != null ? g.avg_viewers.toFixed(0) : '—'}</td>
                        </tr>
                      ))}
                  </tbody>
                </table>
              </CardContent>
            </Card>

            {detail.session.top_gifters.length > 0 && (
              <Card>
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm">Топ донатеров</CardTitle>
                </CardHeader>
                <CardContent>
                  <table className="w-full text-sm">
                    <tbody>
                      {detail.session.top_gifters.map((g, i) => (
                        <tr key={`${g.unique_id}-${i}`} className="border-t border-border/50 first:border-0">
                          <td className="py-1.5 text-muted-foreground w-8">{i + 1}</td>
                          <td>{g.user || g.unique_id}</td>
                          <td className="text-right">{g.coins} мон.</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </CardContent>
              </Card>
            )}
          </div>
        )}
      </div>}
    </div>
  );
}
