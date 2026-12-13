/**
 * @file WordGameCard.tsx
 * Library card for «Лавка слов» — the word-guessing node game
 * (word_game.rs). The game is a standalone engine (own state, ratings,
 * panel), so the card is an entry point: live engine status + quick
 * copy of the scene URL for OBS/LIVE Studio + «Управление» navigating
 * to the full control page (pult, widgets, panel links).
 */
import React, { useState } from 'react';
import { Copy, MonitorPlay, Play } from 'lucide-react';
import { openUrl } from '@tauri-apps/plugin-opener';
import * as api from '../api';
import type { WordGameState } from '../api';
import type { BuiltinGameMeta } from '../types';
import { useVisibleInterval } from '../lib/utils';
import { Button } from './ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardFooter } from './ui/card';
import { Badge } from './ui/badge';

interface WordGameCardProps {
  pack: BuiltinGameMeta;
  iconUrl?: string | null;
  onOpen?: () => void;
}

export default function WordGameCard({ pack, iconUrl, onOpen }: WordGameCardProps) {
  const [st, setSt] = useState<WordGameState | null>(null);
  const [copied, setCopied] = useState(false);

  useVisibleInterval(() => {
    api.wordGameState().then(setSt).catch(() => {});
  }, 5000);

  const copyScene = async () => {
    const url = st?.urls?.game;
    if (!url) return;
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      /* clipboard may be unavailable in some contexts — non-fatal */
    }
  };

  return (
    <Card className="overflow-hidden">
      <div className="h-24 bg-gradient-to-br from-amber-500/30 to-orange-500/30 flex items-end justify-center p-2">
        {iconUrl ? (
          <img src={iconUrl} alt="" className="h-full object-contain drop-shadow" />
        ) : (
          <span className="text-2xl font-black opacity-70">{pack.title}</span>
        )}
      </div>
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardTitle>{pack.title}</CardTitle>
          {st && (
            <Badge variant={st.running ? 'success' : 'outline'}>
              {st.running ? 'работает' : 'запуск…'}
            </Badge>
          )}
        </div>
        <p className="text-xs text-muted-foreground">угадывание слов · чат + подарки</p>
      </CardHeader>
      <CardContent>
        <p className="text-sm text-muted-foreground line-clamp-2">{pack.desc}</p>
      </CardContent>
      <CardFooter className="flex gap-2">
        <Button size="sm" className="flex-1" onClick={onOpen}>
          <Play size={14} className="mr-1" /> Управление
        </Button>
        <Button
          size="sm"
          variant="outline"
          title="Скопировать URL сцены для OBS / LIVE Studio"
          disabled={!st?.urls?.game}
          onClick={copyScene}
        >
          <Copy size={14} className="mr-1" /> {copied ? 'OK' : 'Сцена'}
        </Button>
        <Button
          size="sm"
          variant="outline"
          title="Открыть сцену в браузере"
          disabled={!st?.urls?.game}
          onClick={() => st?.urls?.game && openUrl(st.urls.game).catch(() => {})}
        >
          <MonitorPlay size={14} />
        </Button>
      </CardFooter>
    </Card>
  );
}
