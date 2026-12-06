/**
 * @file TimerPage.tsx
 * Пульт EFIR-таймера. Движок — node-процесс из архива (efir_node.rs),
 * события приходят из пайплайна лаунчера (gift/like/sub/чат-команды),
 * виджеты — статика на 127.0.0.1:<port> для browser-источников OBS.
 * Глубокая настройка — через panel.html (полный конфиг движка).
 */
import React, { useCallback, useState } from 'react';
import {
  Copy,
  ExternalLink,
  Pause,
  Play,
  Plus,
  Minus,
  RotateCcw,
  Timer,
  Snowflake,
  Undo2,
  Skull,
  Zap,
  SlidersHorizontal,
  Smartphone,
} from 'lucide-react';
import { openUrl } from '@tauri-apps/plugin-opener';
import * as api from '../api';
import type { EfirNodeState } from '../api';
import { humanError } from '../errorMessages';
import { useVisibleInterval } from '../lib/utils';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Badge } from '../components/ui/badge';

const fmt = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = s % 60;
  const mm = String(m).padStart(2, '0');
  const ss = String(r).padStart(2, '0');
  return h > 0 ? `${h}:${mm}:${ss}` : `${mm}:${ss}`;
};

export default function TimerPage() {
  const [st, setSt] = useState<EfirNodeState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    api
      .efirNodeState()
      .then(setSt)
      .catch((e) => setError(humanError(e)));
  }, []);
  useVisibleInterval(refresh, 2000);

  const act = async (action: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await api.efirNodeAction(action);
      refresh();
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy(false);
    }
  };

  const copy = async (label: string, url: string | null) => {
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(label);
      setTimeout(() => setCopied(null), 1500);
    } catch {
      setError('Не удалось скопировать в буфер');
    }
  };

  const running = !!st?.state?.running;
  const t = st?.state?.t ?? 0;
  const frozen = !!st?.state?.frozen;
  const reversed = !!st?.state?.reversed;
  const ruined = !!st?.state?.ruined;
  const mult = st?.state?.mult ?? 1;

  const widgets: { key: keyof EfirNodeState['urls']; title: string; hint: string }[] = [
    { key: 'timer', title: 'Таймер', hint: 'основной виджет — цифры и эффекты' },
    { key: 'roll', title: 'Рулетка', hint: 'лента прокрута рулеток' },
    { key: 'stats', title: 'Статистика', hint: 'аптайм и топ донатеров' },
  ];

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-4">
      <div className="flex items-center gap-3">
        <Timer size={22} />
        <h1 className="text-xl font-semibold">Таймер эфира</h1>
        {st && (
          <Badge variant={st.running ? "success" : "outline"}>
            {st.running
              ? `движок работает · :${st.port}`
              : (st.failStreak ?? 0) > 2
                ? 'движок не запускается'
                : 'движок запускается…'}
          </Badge>
        )}
      </div>

      {error && (
        <div className="text-sm text-red-500 border border-red-500/40 rounded-md px-3 py-2">{error}</div>
      )}

      {st && !st.running && (st.failStreak ?? 0) > 2 && (
        <div className="text-sm text-amber-500 border border-amber-500/40 rounded-md px-3 py-2">
          Движок таймера не может запуститься ({st.failStreak} попыток)
          {st.lastError ? `: ${st.lastError}` : ''}. Частые причины — антивирус
          блокирует node.exe или заняты локальные порты. Подробности — в
          node.log в папке данных приложения.
        </div>
      )}

      <Card>
        <CardContent className="pt-6">
          <div className="flex items-end justify-center gap-4 mb-4">
            <div className={`text-6xl font-mono tabular-nums ${running ? '' : 'opacity-50'}`}>
              {fmt(t)}
            </div>
          </div>
          <div className="flex justify-center gap-2 mb-4 min-h-[24px]">
            {frozen && (
              <Badge variant="outline">
                <Snowflake size={12} className="mr-1" /> заморожен
              </Badge>
            )}
            {reversed && (
              <Badge variant="outline">
                <Undo2 size={12} className="mr-1" /> реверс
              </Badge>
            )}
            {ruined && (
              <Badge variant="destructive">
                <Skull size={12} className="mr-1" /> руинер
              </Badge>
            )}
            {mult > 1 && (
              <Badge variant="outline">
                <Zap size={12} className="mr-1" /> ×{mult}
              </Badge>
            )}
          </div>
          <div className="flex flex-wrap justify-center gap-2">
            {running ? (
              <Button disabled={busy || !st?.running} onClick={() => act({ type: 'pause' })}>
                <Pause size={15} className="mr-1" /> Пауза
              </Button>
            ) : (
              <Button disabled={busy || !st?.running} onClick={() => act({ type: 'start' })}>
                <Play size={15} className="mr-1" /> Старт
              </Button>
            )}
            <Button variant="outline" disabled={busy || !st?.running} onClick={() => act({ type: 'add_time', sec: 60 })}>
              <Plus size={15} className="mr-1" /> 1 мин
            </Button>
            <Button variant="outline" disabled={busy || !st?.running} onClick={() => act({ type: 'add_time', sec: -60 })}>
              <Minus size={15} className="mr-1" /> 1 мин
            </Button>
            <Button
              variant="outline"
              disabled={busy || !st?.running}
              onClick={() => act({ type: 'set_time', sec: 120 })}
              title="Сбросить к начальным двум минутам"
            >
              <RotateCcw size={15} className="mr-1" /> Сброс
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Виджеты для OBS</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Добавьте как browser-источники в OBS. Порт фиксированный — ссылки не меняются
            между перезапусками.
          </p>
          {widgets.map((w) => {
            const url = st?.urls?.[w.key] ?? null;
            return (
              <div key={w.key} className="flex items-center gap-2 rounded-md border px-3 py-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium">{w.title}</div>
                  <div className="text-xs text-muted-foreground truncate">{url ?? w.hint}</div>
                </div>
                <Button size="sm" variant="outline" disabled={!url} onClick={() => copy(w.key, url)}>
                  <Copy size={14} className="mr-1" />
                  {copied === w.key ? 'Скопировано' : 'URL'}
                </Button>
                <Button size="sm" variant="ghost" disabled={!url} onClick={() => url && openUrl(url)}>
                  <ExternalLink size={14} />
                </Button>
              </div>
            );
          })}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Настройка и управление</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          <p className="text-sm text-muted-foreground">
            Триггеры, цены подарков, рулетки, карты, звуки и темы настраиваются в панели
            управления — это полный редактор конфигурации движка.
          </p>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="outline"
              disabled={!st?.urls?.panel}
              onClick={() => st?.urls?.panel && openUrl(st.urls.panel)}
            >
              <SlidersHorizontal size={15} className="mr-1" /> Панель настроек
            </Button>
            <Button
              variant="outline"
              disabled={!st?.urls?.remote}
              onClick={() => st?.urls?.remote && openUrl(st.urls.remote)}
            >
              <Smartphone size={15} className="mr-1" /> Пульт (с телефона)
            </Button>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
