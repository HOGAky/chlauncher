/**
 * @file OnboardingCard.tsx
 * First-run checklist at the top of the Library: connect TikTok → pick a
 * plan/free game → launch a game → capture the window in OBS/TikTok LIVE
 * Studio. Hidden state and the manual capture checkbox persist in
 * localStorage (`chl.onboarding.v1`); the card hides itself once every
 * step is done. API failures degrade steps to «not done» — the Library
 * itself must never break because of onboarding.
 */
import React, { useEffect, useState } from 'react';
import { CheckCircle2, Circle, X } from 'lucide-react';
import * as api from '../api';
import { useApp } from '../App';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle } from './ui/card';

type Persisted = { hidden: boolean; captureDone: boolean };

const load = (): Persisted => {
  try {
    const raw = localStorage.getItem('chl.onboarding.v1');
    if (raw) return { hidden: false, captureDone: false, ...JSON.parse(raw) };
  } catch {
    /* битый json — начинаем с чистого листа */
  }
  return { hidden: false, captureDone: false };
};

export default function OnboardingCard({ onNavigate }: { onNavigate?: (page: string) => void }) {
  const { boot, subscription } = useApp();
  const [persist, setPersist] = useState<Persisted>(load);
  const [ttDone, setTtDone] = useState(false);
  const [planDone, setPlanDone] = useState(false);
  const [gameDone, setGameDone] = useState(false);

  const save = (next: Persisted) => {
    setPersist(next);
    try {
      localStorage.setItem('chl.onboarding.v1', JSON.stringify(next));
    } catch {
      /* приватный режим — просто не запомнится */
    }
  };

  useEffect(() => {
    // Шаг 1: ник привязан или эфир уже читается.
    const nick = boot?.tiktok_username;
    if (nick && nick.trim()) {
      setTtDone(true);
    } else {
      api
        .getIntegrationStatus()
        .then((s) => setTtDone(s.tiktok === 'live'))
        .catch(() => setTtDone(false));
    }
    // Шаг 2: активная подписка или хоть одна доступная игра.
    if (subscription?.status === 'active') {
      setPlanDone(true);
    } else {
      api
        .builtinGames()
        .then((v) => setPlanDone(v.games.some((g) => g.allowed)))
        .catch(() => setPlanDone(false));
    }
    // Шаг 3: есть результаты или идёт сессия.
    api
      .gameResults()
      .then((r) => setGameDone(r.results.length > 0))
      .catch(() => setGameDone(false));
    api
      .builtinGames()
      .then((v) => {
        if (v.session.active) setGameDone(true);
      })
      .catch(() => {});
  }, [boot?.tiktok_username, subscription?.status]);

  const steps: { text: string; done: boolean; page?: string; cta?: string }[] = [
    { text: 'Подключите TikTok', done: ttDone, page: 'integrations', cta: 'Интеграции' },
    { text: 'Выберите тариф или бесплатную игру', done: planDone, page: 'subscription', cta: 'Подписка' },
    { text: 'Запустите игру', done: gameDone, page: 'games', cta: 'Игры LIVE' },
  ];
  const allDone = steps.every((s) => s.done) && persist.captureDone;

  if (persist.hidden || allDone) return null;

  return (
    <Card className="border-primary/30">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle className="text-sm">Первые шаги</CardTitle>
          <Button variant="ghost" size="sm" onClick={() => save({ ...persist, hidden: true })}>
            <X size={14} className="mr-1" /> Скрыть
          </Button>
        </div>
      </CardHeader>
      <CardContent className="space-y-2.5">
        {steps.map((s) => (
          <div key={s.text} className="flex items-center justify-between gap-3">
            <span className="flex items-center gap-2 text-sm">
              {s.done ? <CheckCircle2 size={16} className="text-green-500" /> : <Circle size={16} className="text-muted-foreground" />}
              {s.text}
            </span>
            {!s.done && s.page && onNavigate && (
              <Button size="sm" variant="outline" onClick={() => onNavigate(s.page!)}>
                {s.cta}
              </Button>
            )}
          </div>
        ))}
        <label className="flex items-start gap-2 text-sm cursor-pointer select-none">
          <input
            type="checkbox"
            className="mt-1"
            checked={persist.captureDone}
            onChange={(e) => save({ ...persist, captureDone: e.target.checked })}
          />
          <span>
            Захватите окно игры в TikTok LIVE Studio / OBS
            <span className="block text-xs text-muted-foreground">
              Источник «Захват окна», окно «chlauncher — overlay/game/…». Для хромакея запускайте игру кнопкой «Chroma» —
              фон станет сплошным и вырезается фильтром.
            </span>
          </span>
        </label>
      </CardContent>
    </Card>
  );
}
