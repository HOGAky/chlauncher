/**
 * @file SubscriptionPage.tsx
 * Subscription dashboard + tariff comparison (§8): current plan card,
 * monthly earn-limit usage bar, plan cards with feature lists and
 * per-plan checkout. Mock billing buttons stay dev-only.
 */
import React, { useEffect, useMemo, useState } from 'react';
import { CreditCard, ShieldAlert, FlaskConical, Check, X, Infinity as Inf, Send } from 'lucide-react';
import { openUrl } from '@tauri-apps/plugin-opener';
import * as api from '../api';
import { useApp } from '../App';
import { Button } from '../components/ui/button';
import { Input } from '../components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '../components/ui/card';
import { Badge } from '../components/ui/badge';
import type { Plan, EntitlementsResponse } from '../types';
import { humanError } from '../errorMessages';

/** Formats kopecks → "299 ₽" (RUB only for now — plans carry `currency`). */
function fmtPrice(p: Plan): string {
  if (p.price_minor <= 0) return 'Бесплатно';
  const rub = p.price_minor / 100;
  return `${rub % 1 === 0 ? rub : rub.toFixed(2)} ₽`;
}

/** `null` means «без лимита». */
const lim = (v: number | null) =>
  v === null || v === undefined ? <Inf size={13} className="inline" /> : String(v);

/** One feature row in the plan card — icon for bools, number for caps. */
function Feature({ ok, label, value }: { ok?: boolean; label: string; value?: React.ReactNode }) {
  return (
    <li className="flex items-center gap-2 text-xs">
      {value !== undefined ? (
        <span className="text-primary font-mono w-8 text-right">{value}</span>
      ) : ok ? (
        <Check size={13} className="text-emerald-400 w-8 text-right" />
      ) : (
        <X size={13} className="text-muted-foreground/50 w-8 text-right" />
      )}
      <span className={ok === false && value === undefined ? 'text-muted-foreground/70' : ''}>
        {label}
      </span>
    </li>
  );
}

export default function SubscriptionPage() {
  const { subscription, refreshSubscription } = useApp();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [ent, setEnt] = useState<EntitlementsResponse | null>(null);
  const [providers, setProviders] = useState<api.BillingProviders | null>(null);
  const [tg, setTg] = useState<api.TgStatus | null>(null);
  const [promoCode, setPromoCode] = useState('');
  const [promoMsg, setPromoMsg] = useState<string | null>(null);
  const [ref, setRef] = useState<Awaited<ReturnType<typeof api.getReferrals>> | null>(null);
  const [refCode, setRefCode] = useState('');
  const [refMsg, setRefMsg] = useState<string | null>(null);
  const [awaitingPay, setAwaitingPay] = useState(false);
  const [paidFlash, setPaidFlash] = useState(false);
  const active = subscription?.status === 'active';
  const currentPlan = ent?.plan.code ?? (active ? subscription?.plan_code ?? 'pro' : 'free');

  useEffect(() => {
    api.getPlans().then(setPlans).catch(() => setPlans([]));
    api.getEntitlements().then(setEnt).catch(() => setEnt(null));
    api.getBillingProviders().then(setProviders).catch(() => setProviders(null));
    api.getTgStatus().then(setTg).catch(() => setTg(null));
    api.getReferrals().then(setRef).catch(() => setRef(null));
  }, [subscription?.status, subscription?.plan_code]);

  // One-click pay follow-through: after the user returns from Telegram,
  // poll the subscription every 5 s (Tribute webhook lands within seconds)
  // and flip to the success banner on activation — no manual recheck.
  useEffect(() => {
    if (!awaitingPay) return;
    if (active) {
      setAwaitingPay(false);
      setPaidFlash(true);
      return;
    }
    const id = setInterval(() => {
      refreshSubscription().catch(() => {});
      api.getTgStatus().then(setTg).catch(() => {});
    }, 5000);
    const giveUp = setTimeout(() => setAwaitingPay(false), 3 * 60_000);
    return () => {
      clearInterval(id);
      clearTimeout(giveUp);
    };
  }, [awaitingPay, active]);

  useEffect(() => {
    if (!paidFlash) return;
    const hide = setTimeout(() => setPaidFlash(false), 30_000);
    return () => clearTimeout(hide);
  }, [paidFlash]);

  const earnLimit = ent?.entitlements.earn_limit_coins_month ?? null;
  const usedCoins = ent?.usage.coins ?? 0;
  const usagePct = useMemo(() => {
    if (!earnLimit || earnLimit <= 0) return 0;
    return Math.min(100, Math.round((usedCoins / earnLimit) * 100));
  }, [usedCoins, earnLimit]);

  /** Runs a billing action then refreshes local state. */
  const act = (fn: () => Promise<unknown>) => async () => {
    setBusy(true);
    setError(null);
    try {
      await fn();
      await refreshSubscription();
      setEnt(await api.getEntitlements().catch(() => ent));
    } catch (e) {
      setError(humanError(e));
    } finally {
      setBusy(false);
    }
  };

  const endDate = subscription?.current_period_end
    ? new Date(subscription.current_period_end)
    : null;

  /**
   * Telegram pay path: bound users go straight to the plan's Tribute
   * product link; unbound users first get a one-shot bot deep link that
   * attaches their Telegram id to this account (the bot replies with
   * the payment link for `planCode`).
   */
  const payViaTelegram = (planCode: string) =>
    act(async () => {
      if (tg?.bound) {
        const link = providers?.tribute_links?.[planCode];
        if (!link) throw new Error('TRIBUTE_LINK_MISSING');
        await openUrl(link);
      } else {
        const r = await api.tgLinkCode(planCode);
        await openUrl(r.bot_url);
      }
      setTg(await api.getTgStatus().catch(() => tg));
      setAwaitingPay(true);
    });

  return (
    <div className="max-w-3xl flex flex-col gap-4">
      <h1 className="text-lg font-semibold">Подписка и тариф</h1>

      {/* current status card */}
      <Card>
        <CardHeader>
          <div className="flex items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <CreditCard size={18} /> Текущий план: {ent?.plan.title ?? currentPlan}
            </CardTitle>
            <Badge variant={active ? 'success' : 'destructive'}>
              {active ? 'Активна' : subscription?.status === 'canceled' ? 'Отменена' : 'Free'}
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {active && endDate ? (
            <p className="text-sm">
              Оплачено до <b>{endDate.toLocaleDateString('ru-RU')}</b> — осталось{' '}
              <b>{subscription!.days_left}</b> дн.
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              Бесплатный тариф: запуск платных игр и часть функций недоступны.
              Оплатите план, чтобы снять ограничения.
            </p>
          )}

          {/* monthly earn-limit usage bar */}
          {earnLimit !== null && (
            <div className="flex flex-col gap-1">
              <div className="flex justify-between text-xs text-muted-foreground">
                <span>Монет событий за месяц ({ent?.usage.month})</span>
                <span>
                  {usedCoins.toLocaleString('ru-RU')} / {earnLimit.toLocaleString('ru-RU')}
                </span>
              </div>
              <div className="h-2 rounded bg-secondary overflow-hidden">
                <div
                  className={`h-full transition-all ${
                    usagePct >= 100 ? 'bg-red-500' : usagePct >= 80 ? 'bg-amber-500' : 'bg-primary'
                  }`}
                  style={{ width: `${Math.max(usagePct, 2)}%` }}
                />
              </div>
              {usagePct >= 100 && (
                <p className="text-xs text-red-400">
                  Лимит месяца исчерпан — платные события не запускают действия. Апгрейд снимает
                  ограничение.
                </p>
              )}
            </div>
          )}

          {error && (
            <div className="text-xs text-red-400 bg-destructive/10 border border-destructive/30 rounded-md px-3 py-2">
              {error}
            </div>
          )}

          <div className="flex flex-wrap gap-2 pt-1">
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              title="Перепроверить статус после оплаты в браузере"
              onClick={act(() => refreshSubscription())}
            >
              Я оплатил — проверить
            </Button>
            {import.meta.env.DEV && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  title="Тест: mock-pay pro (только dev)"
                  onClick={act(() => api.mockPay('pro'))}
                >
                  <FlaskConical size={14} /> Тест: pro
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  title="Тест: принудительно завершает подписку"
                  onClick={act(() => api.mockExpire())}
                >
                  <FlaskConical size={14} /> Тест: истечь
                </Button>
              </>
            )}
          </div>
          {paidFlash && (
            <div className="text-xs text-emerald-300 bg-emerald-500/10 border border-emerald-500/30 rounded-md px-3 py-2">
              ✓ Оплата прошла — подписка <b>{ent?.plan.title ?? 'Pro'}</b> активна. Приятного стрима!
            </div>
          )}
          {awaitingPay && !active && (
            <div className="text-xs text-sky-300 bg-sky-500/10 border border-sky-500/30 rounded-md px-3 py-2 flex items-center gap-2">
              <span className="animate-pulse">●</span> Ждём подтверждение оплаты из Telegram — как
              только Tribute проведёт платёж, подписка включится сама (обычно до минуты).
            </div>
          )}
          <p className="text-[11px] text-muted-foreground flex items-center gap-1">
            <ShieldAlert size={12} /> Оплата — внутри Telegram (карты, СБП), проводит Tribute.
            Подписка активируется автоматически — возвращаться и нажимать «проверить» не нужно.
            Смена плана при активной подписке добавляет период нового плана к текущей дате.
          </p>
        </CardContent>
      </Card>

      {/* Telegram / Tribute payment card */}
      {providers?.tribute && (
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <Send size={16} /> Оплата в Telegram
            </CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-3">
            {tg?.bound ? (
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm">
                  Привязан аккаунт <b>@{tg.telegram_username || '—'}</b>. Оплата кнопкой
                  «Telegram» у нужного плана продлит подписку автоматически.
                </p>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={act(async () => {
                    await api.tgUnbind();
                    setTg(await api.getTgStatus().catch(() => null));
                  })}
                >
                  Отвязать
                </Button>
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Один раз привяжите Telegram — дальше оплата в один клик: кнопка «Оплатить» у плана
                открывает Tribute прямо в Telegram (карты, СБП), подписка включается автоматически.
                Привязка — по кнопке ниже или по той же кнопке оплаты.
              </p>
            )}
            {!tg?.bound && (
              <div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busy}
                  onClick={act(async () => {
                    const r = await api.tgLinkCode();
                    await openUrl(r.bot_url);
                  })}
                >
                  <Send size={14} /> Привязать Telegram
                </Button>
              </div>
            )}
          </CardContent>
        </Card>
      )}

      {/* plan comparison cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        {plans.map((p) => {
          const e = p.entitlements;
          const isCurrent = p.code === currentPlan;
          return (
            <Card
              key={p.code}
              className={isCurrent ? 'border-primary ring-1 ring-primary/40' : ''}
            >
              <CardHeader className="pb-2">
                <div className="flex items-center justify-between">
                  <CardTitle className="text-base">{p.title}</CardTitle>
                  {isCurrent && <Badge variant="success">текущий</Badge>}
                </div>
                <div className="text-xl font-bold">
                  {fmtPrice(p)}
                  {p.price_minor > 0 && (
                    <span className="text-xs font-normal text-muted-foreground">
                      {' '}
                      / {p.period_days} дн
                    </span>
                  )}
                </div>
                {p.price_minor > 0 && providers?.tribute_periods && (
                  <div className="flex flex-col gap-1">
                    {(['quarterly', 'yearly'] as const).map((k) => {
                      const per = providers.tribute_periods?.[k];
                      if (!per) return null;
                      const fullPrice = p.price_minor * (per.days / p.period_days);
                      const discount =
                        fullPrice > 0 ? Math.round((1 - per.price_minor / fullPrice) * 100) : 0;
                      const rub = per.price_minor / 100;
                      return (
                        <div key={k} className="text-xs text-muted-foreground flex items-center gap-1.5">
                          <span>
                            или {rub % 1 === 0 ? rub : rub.toFixed(2)} ₽ / {per.days} дн
                          </span>
                          {discount > 0 && (
                            <Badge variant="success" className="text-[10px] px-1 py-0">
                              −{discount}%
                            </Badge>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </CardHeader>
              <CardContent className="flex flex-col gap-3">
                <ul className="flex flex-col gap-1.5">
                  <Feature label="пресетов" value={lim(e.max_presets)} />
                  <Feature label="правил в пресете" value={lim(e.max_rules_per_preset)} />
                  <Feature label="медиа-триггеров" value={lim(e.max_media_triggers)} />
                  <Feature ok={e.tts} label="TTS (озвучка)" />
                  <Feature ok={e.spinner} label="Колесо подарков" />
                  <Feature ok={e.custom_overlay_style} label="Стили оверлея" />
                  <Feature ok={e.interrupts} label="Прерывания-алерты" />
                  <Feature ok={e.paid_games} label="Платные игры" />
                  <Feature
                    label="монет событий/мес"
                    value={lim(e.earn_limit_coins_month)}
                  />
                </ul>
                {p.price_minor > 0 && (
                  <div className="flex flex-col gap-1.5">
                    {providers?.tribute && (
                      <Button
                        size="sm"
                        disabled={busy}
                        title="Оплата картой или СБП внутри Telegram — подписка включится сама"
                        onClick={() => payViaTelegram(p.code)()}
                      >
                        <Send size={13} />
                        {tg?.bound
                          ? isCurrent
                            ? `Продлить — ${fmtPrice(p)}`
                            : `Оплатить — ${fmtPrice(p)}`
                          : 'Оплатить в Telegram'}
                      </Button>
                    )}
                    {providers?.yookassa === true &&
                      (isCurrent ? (
                        <Button size="sm" variant="outline" disabled={busy} onClick={act(() => api.checkout(p.code))}>
                          Продлить {p.title}
                        </Button>
                      ) : (
                        <Button size="sm" variant="outline" disabled={busy} onClick={act(() => api.checkout(p.code))}>
                          <CreditCard size={14} /> Выбрать {p.title}
                        </Button>
                      ))}
                  </div>
                )}
              </CardContent>
            </Card>
          );
        })}
      </div>

      {/* promo + referrals — growth surface (EFIR parity) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Промокод</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            <div className="flex gap-2">
              <Input
                placeholder="XXXX-XXXX"
                value={promoCode}
                onChange={(e) => setPromoCode(e.target.value.toUpperCase())}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && promoCode.trim()) {
                    setBusy(true); setPromoMsg(null); setError(null);
                    api.promoRedeem(promoCode.trim())
                      .then((r) => { setPromoMsg(`+${r.days} дн подписки!`); setPromoCode(''); refreshSubscription(); })
                      .catch((err) => setPromoMsg(humanError(err)))
                      .finally(() => setBusy(false));
                  }
                }}
              />
              <Button
                size="sm"
                disabled={busy || !promoCode.trim()}
                onClick={() => {
                  setBusy(true); setPromoMsg(null); setError(null);
                  api.promoRedeem(promoCode.trim())
                    .then((r) => { setPromoMsg(`+${r.days} дн подписки!`); setPromoCode(''); refreshSubscription(); })
                    .catch((err) => setPromoMsg(humanError(err)))
                    .finally(() => setBusy(false));
                }}
              >
                Активировать
              </Button>
            </div>
            {promoMsg && <p className="text-xs text-muted-foreground">{promoMsg}</p>}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Пригласи друга</CardTitle>
          </CardHeader>
          <CardContent className="flex flex-col gap-2">
            {ref && (
              <>
                <div className="flex items-center gap-2">
                  <code className="rounded bg-muted px-2 py-1 text-sm font-bold tracking-widest">
                    {ref.code}
                  </code>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => navigator.clipboard.writeText(ref.code).catch(() => {})}
                  >
                    Копировать
                  </Button>
                </div>
                <p className="text-xs text-muted-foreground">
                  Друг вводит код — ему +{ref.referee_days} дн, вам +{ref.reward_days} дн.
                  Приглашено: {ref.applied}/{ref.cap} · заработано {ref.days_earned} дн.
                </p>
                {!ref.referred && (
                  <div className="flex gap-2">
                    <Input
                      placeholder="Код друга"
                      value={refCode}
                      onChange={(e) => setRefCode(e.target.value.toUpperCase())}
                    />
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={busy || !refCode.trim()}
                      onClick={() => {
                        setBusy(true); setRefMsg(null); setError(null);
                        api.referralApply(refCode.trim())
                          .then((r) => { setRefMsg(`+${r.days} дн!`); setRefCode(''); refreshSubscription(); api.getReferrals().then(setRef).catch(() => {}); })
                          .catch((err) => setRefMsg(humanError(err)))
                          .finally(() => setBusy(false));
                      }}
                    >
                      Применить
                    </Button>
                  </div>
                )}
                {refMsg && <p className="text-xs text-muted-foreground">{refMsg}</p>}
              </>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
