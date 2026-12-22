/**
 * @file WordGamePage.tsx
 * «Лавка слов» — игра угадывания слов для АФК-стрима. Движок — node-процесс
 * (word_game.rs), события приходят из пайплайна лаунчера (чат → буквы/слова,
 * подарки → действия персонажей), виджеты — статика на 127.0.0.1:<port>
 * для browser-источников OBS. Глубокая настройка — panel.html самой игры.
 */
import React, { useCallback, useState } from 'react';
import {
  BookOpen,
  Copy,
  ExternalLink,
  Lightbulb,
  MonitorPlay,
  SkipForward,
  Smartphone,
} from 'lucide-react';
import { openUrl } from '@tauri-apps/plugin-opener';
import * as api from '../api';
import type { WordGameState } from '../api';
import { humanError } from '../errorMessages';
import { useVisibleInterval } from '../lib/utils';
import { Button } from '../components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Badge } from '../components/ui/badge';

export default function WordGamePage() {
  const [st, setSt] = useState<WordGameState | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(() => {
    api
      .wordGameState()
      .then(setSt)
      .catch((e) => setError(humanError(e)));
  }, []);
  useVisibleInterval(refresh, 3000);

  const act = async (action: Record<string, unknown>) => {
    setBusy(true);
    setError(null);
    try {
      await api.wordGameAction(action);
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

  const open = (url: string | null) => {
    if (url) openUrl(url).catch((e) => setError(humanError(e)));
  };

  const openWindow = async (kind: api.WordGameWindowKind) => {
    setError(null);
    try {
      await api.openWordgameWindow(kind);
    } catch (e) {
      setError(humanError(e));
    }
  };

  const widgets: { key: keyof WordGameState['urls']; title: string; hint: string }[] = [
    { key: 'game', title: 'Игра', hint: 'основная сцена — слово, карты, персонажи' },
    { key: 'widgets', title: 'Виджеты', hint: 'каталог: стороны, топы, ленты, легенда' },
    { key: 'leaders', title: 'Рейтинг', hint: 'таблица лучших угадывателей' },
    { key: 'map', title: 'Карта', hint: 'биомы и прогресс паков слов' },
  ];

  return (
    <div className="p-6 max-w-3xl mx-auto space-y-4">
      <div className="flex items-center gap-3">
        <BookOpen size={22} />
        <h1 className="text-xl font-semibold">Лавка слов</h1>
        {st && (
          <Badge variant={st.running ? 'success' : 'outline'}>
            {st.running
              ? `игра работает · :${st.port}`
              : (st.failStreak ?? 0) > 2
                ? 'движок не запускается'
                : 'движок запускается…'}
          </Badge>
        )}
      </div>

      <p className="text-sm text-muted-foreground">
        Зрители угадывают слова в чате — буквы и слова целиком засчитываются автоматически.
        Подарки запускают действия персонажей добра и зла (привязки — в панели настроек).
      </p>

      {error && (
        <div className="text-sm text-red-500 border border-red-500/40 rounded-md px-3 py-2">{error}</div>
      )}

      {st && !st.running && (st.failStreak ?? 0) > 2 && (
        <div className="text-sm text-amber-500 border border-amber-500/40 rounded-md px-3 py-2">
          Движок игры не может запуститься ({st.failStreak} попыток)
          {st.lastError ? `: ${st.lastError}` : ''}. Частые причины — антивирус
          блокирует node.exe или заняты локальные порты. Подробности — в
          node.log в папке данных приложения.
        </div>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Управление эфиром</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-wrap gap-2">
          <Button
            size="sm"
            disabled={!st?.running}
            onClick={() => openWindow('game')}
            title="Окно игры для захвата в TikTok LIVE Studio — как у таймера"
          >
            <MonitorPlay size={13} /> Окно игры для LIVE Studio
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !st?.running}
            onClick={() => act({ type: 'next' })}
          >
            <SkipForward size={13} /> Следующее слово
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={busy || !st?.running}
            onClick={() => act({ type: 'hint_grant', count: 1 })}
          >
            <Lightbulb size={13} /> + Подсказка
          </Button>
          <Button variant="outline" size="sm" disabled={!st?.running} onClick={() => openWindow('remote')} title="Пульт управления в отдельном окне">
            <Smartphone size={13} /> Пульт
          </Button>
          <Button variant="outline" size="sm" disabled={!st?.running} onClick={() => openWindow('panel')}>
            <ExternalLink size={13} /> Настройки
          </Button>
          <Button variant="outline" size="sm" disabled={!st?.running} onClick={() => openWindow('map')} title="Карта биомов и категорий">
            🗺 Карта
          </Button>
          <Button variant="outline" size="sm" disabled={!st?.running} onClick={() => openWindow('leaders')} title="Рейтинг стримера">
            🏆 Рейтинг
          </Button>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-sm">Страницы для OBS и capture-окон</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-1.5">
          {widgets.map((w) => (
            <div key={w.key} className="flex items-center gap-2">
              <div className="w-20 text-xs font-medium shrink-0">{w.title}</div>
              <code className="flex-1 text-[10px] bg-secondary/60 rounded px-2 py-1.5 select-all truncate">
                {st?.urls?.[w.key] ?? '—'}
              </code>
              <Button variant="outline" size="sm" onClick={() => copy(w.key, st?.urls?.[w.key] ?? null)}>
                <Copy size={12} /> {copied === w.key ? 'OK' : ''}
              </Button>
              <Button variant="outline" size="sm" onClick={() => open(st?.urls?.[w.key] ?? null)}>
                <ExternalLink size={12} />
              </Button>
              <span className="text-[10px] text-muted-foreground w-44 hidden xl:block">{w.hint}</span>
            </div>
          ))}
          <p className="text-[10px] text-muted-foreground pt-1">
            Виджеты виджет-каталога (/widgets.html) имеют прозрачный фон — для OBS Browser Source.
            Для TikTok LIVE Studio проще кнопка «Окно игры» выше — захват окна, а не browser-source.
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
