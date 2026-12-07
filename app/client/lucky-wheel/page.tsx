"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import {
  BadgePercent, ChevronDown, ChevronRight, Crown, Footprints, Gift, Laugh,
  Layers2, Music2, Repeat2, Shirt, Spade, Ticket, Zap,
} from "lucide-react";
import { LoadingScreen, PageTitle, PrimaryButton } from "../_components/ui";
import { useBattlePass } from "../_components/use-battle-pass";
import { ludoplateLabel, ludoplateProfileHref, ludoplateWheelAsset, pokerPredictionLabel, weeklyGameMinutesForSpin, type WheelPrize } from "@/lib/battle-pass/public";
import { dealerPredictions } from "./predictions";
import { ReviewRequest } from "./review-request";
import styles from "./wheel.module.css";

const prizes = [
  { id: "pass", name: "Проходка", label: "Проходка", icon: Ticket, color: "#755226" },
  { id: "socks", name: "Клубные носки", label: "Носки", icon: Footprints, color: "#391b25" },
  { id: "track", name: "Выбрать трек", label: "Трек", icon: Music2, color: "#612135" },
  { id: "joke", name: pokerPredictionLabel, label: pokerPredictionLabel, icon: Laugh, color: "#3d2930" },
  { id: "shirt", name: "Клубная футболка", label: "Футболка", icon: Shirt, color: "#522a31" },
  { id: "hoodie", name: "Именная толстовка", label: "Толстовка", icon: Gift, color: "#795221" },
  { id: "deck", name: "Колода карт", label: "Колода", icon: Layers2, color: "#4c2530" },
  { id: "repeat", name: "Повторный спин", label: "Повтор", icon: Repeat2, color: "#3e2b35" },
  { id: "plate", name: ludoplateLabel, label: ludoplateLabel, icon: Crown, color: "#67283a" },
  { id: "discount", name: "Скидка 50% на вход", label: "Скидка", icon: BadgePercent, color: "#472232" },
] as const satisfies readonly { id: WheelPrize; name: string; label: string; icon: typeof Ticket; color: string }[];

const sectorAngle = 360 / prizes.length;
const wheelColors = prizes.map(({ color }, i) =>
  `#d8a76a3b ${i * sectorAngle}deg, ${color} ${i * sectorAngle + 0.6}deg ${(i + 1) * sectorAngle}deg`,
).join(", ");

export default function ClientLuckyWheelPage() {
  const { data, error, reload, request, updateWheel } = useBattlePass();
  const [rotation, setRotation] = useState(0);
  const [spinning, setSpinning] = useState(false);
  const [prediction, setPrediction] = useState<string | null>(null);
  const [spinError, setSpinError] = useState<string | null>(null);
  const timeout = useRef<number | null>(null);
  const inFlight = useRef<AbortController | null>(null);
  const requestId = useRef<string | null>(null);

  useEffect(() => () => {
    if (timeout.current !== null) window.clearTimeout(timeout.current);
    inFlight.current?.abort();
  }, []);

  async function spin() {
    if (!data?.spins || inFlight.current) return;
    const controller = new AbortController();
    inFlight.current = controller;
    requestId.current ??= crypto.randomUUID();
    setSpinError(null);
    setPrediction(null);
    setSpinning(true);

    try {
      const response = await request({
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ requestId: requestId.current }),
        signal: controller.signal,
      });
      const outcome = await response.json() as { prize?: WheelPrize; spins?: number; error?: string };
      if (!response.ok || !outcome.prize || typeof outcome.spins !== "number") {
        if (typeof outcome.spins === "number") updateWheel(outcome.spins);
        throw new Error(outcome.error ?? "Не удалось прокрутить колесо");
      }

      const { prize, spins } = outcome;
      requestId.current = null;
      const index = prizes.findIndex((sector) => sector.id === prize);
      const angle = (360 - index * sectorAngle) % 360;
      setRotation((current) => current + 4 * 360 + (angle - (current % 360) + 360) % 360);
      const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      timeout.current = window.setTimeout(() => {
        timeout.current = null;
        inFlight.current = null;
        updateWheel(spins, prize);
        if (prize === "joke") {
          setPrediction(dealerPredictions[Math.floor(Math.random() * dealerPredictions.length)]);
        }
        setSpinning(false);
      }, reducedMotion ? 0 : 2250);
    } catch (error) {
      if (controller.signal.aborted) return;
      inFlight.current = null;
      setSpinError(error instanceof Error ? error.message : "Не удалось прокрутить колесо");
      setSpinning(false);
    }
  }

  if (!data || !data.active) {
    return (
      <div className={styles.page}>
        <PageTitle>Колесо удачи</PageTitle>
        {error ? <button type="button" onClick={() => void reload()}>Повторить загрузку</button>
          : data ? <p>Открытие 7 декабря в 12:00 МСК</p> : <LoadingScreen shape="grid" />}
      </div>
    );
  }

  const { spins } = data;
  const result = spinning ? null : prizes.find((prize) => prize.id === data.lastPrize);
  const gameMinutes = Math.max(0, data.gameMinutes ?? 0);
  const gameTime = `${Math.floor(gameMinutes / 60)} ч ${gameMinutes % 60} мин`;

  return (
    <div className={styles.page}>
      <div className={styles.heading}>
        <PageTitle>Колесо удачи</PageTitle>
      </div>

      <div className={styles.layout}>
        <section className={styles.machine} aria-labelledby="roulette-title">
          <div className={styles.machineHeader}>
            <h2 id="roulette-title">Рулетка клуба</h2>
            <span className={styles.balance}><Zap size={15} fill="currentColor" /> {spins} <span>доступно</span></span>
          </div>

          <div className={styles.stage} aria-hidden="true">
            <div className={styles.pointer} />
            <div className={styles.rim}>
              <div className={styles.wheel} style={{
                backgroundImage: `conic-gradient(from -${sectorAngle / 2}deg, ${wheelColors})`,
                "--wheel-rotation": `${rotation}deg`,
              } as CSSProperties}>
                {prizes.map(({ id, label, icon: Icon }, index) => {
                  const angle = (index * sectorAngle * Math.PI) / 180;
                  return (
                    <span key={id} className={styles.sector} style={{
                      left: `${50 + 35 * Math.sin(angle)}%`,
                      top: `${50 - 35 * Math.cos(angle)}%`,
                    }}>
                      <Icon strokeWidth={1.8} />
                      <span>{label}</span>
                    </span>
                  );
                })}
              </div>
              <div className={styles.hub}><Spade strokeWidth={1.4} fill="currentColor" /></div>
            </div>
          </div>

          <div className={styles.actions}>
            <PrimaryButton type="button" onClick={spin} disabled={spinning || spins === 0}>
              <Zap size={17} fill="currentColor" />
              {spinning ? "Рулетка крутится…" : spins ? "Крутить рулетку" : "Спины закончились"}
            </PrimaryButton>
            <div aria-live="polite" className={styles.outcome}>
              {spinError ? <p role="alert">{spinError}</p> : result ? (
                <div className={styles.result}>
                  {result.id === "plate"
                    ? <Image alt="" className={styles.resultIcon} src={ludoplateWheelAsset} width={30} height={30} unoptimized />
                    : <result.icon size={22} className={styles.resultIcon} />}
                  <div>
                    <strong>{result.name}</strong>
                    {result.id === "repeat" ? <p>Спин можно повторить.</p> : null}
                    {result.id === "pass" ? <p>Проходка уже в профиле.</p> : null}
                    {result.id === "discount" ? (
                      <p><Link className="underline underline-offset-2" href="/client/passes">Скидка уже в профиле.</Link> Выберите её при записи на турнир.</p>
                    ) : null}
                    {result.id === "track" ? <p>Отправьте /music в клиентском боте или покажите выигрыш флору.</p> : null}
                    {result.id === "plate" ? (
                      <p>В течение месяца после выигрыша доступны все варианты. Выберите любой в разделе <Link className="underline underline-offset-2" href={ludoplateProfileHref}>«Моя плашка»</Link>.</p>
                    ) : null}
                    {prediction ? <p>{prediction}</p> : null}
                  </div>
                </div>
              ) : null}
            </div>
          </div>
        </section>

        <div className={styles.sidebar}>
          <section aria-labelledby="spins-title" className={styles.tasks}>
            <h2 id="spins-title">Как получить спины</h2>
            <Link href="/client/battle-pass" className={styles.passLink}>
              <span><strong>Боевой пропуск</strong><small>За 3 задания — 1 спин</small></span>
              <ChevronRight size={17} />
            </Link>
            <Link href="/client/achievements" className={styles.passLink}>
              <span><strong>Достижения</strong><small>За каждые 3 достижения — 1 спин</small></span>
              <ChevronRight size={17} />
            </Link>
            <div className={styles.passLink}>
              <span><strong>Приглашение друга</strong><small>1 спин, когда приглашённый вами друг сыграет свой первый турнир</small></span>
            </div>
            <div className={styles.passLink}>
              <span><strong>Возвращение к игре</strong><small>1 спин за сыгранный турнир после перерыва в 21 день или больше</small></span>
            </div>
            <div className={styles.gameTime}>
              <strong>15 часов игры за неделю — 1 спин</strong>
              <small>{data.gameTimeSpinEarned ? "Спин за эту неделю начислен" : `${gameTime} из 15 ч`}</small>
              <progress max={weeklyGameMinutesForSpin} value={Math.min(gameMinutes, weeklyGameMinutesForSpin)} aria-label="Игровое время за неделю" />
              <small>Часы сбрасываются в понедельник в 12:00 МСК. Спин начисляется после завершения турнира.</small>
            </div>
          </section>

          <ReviewRequest />

          <details className={styles.prizes}>
            <summary><Gift size={19} /> Призы <ChevronDown className={styles.chevron} size={18} /></summary>
            <ul>
              {prizes.map(({ id, name, icon: Icon }) => (
                <li key={id}><Icon size={16} /><strong>{name}</strong></li>
              ))}
            </ul>
          </details>
        </div>
      </div>
    </div>
  );
}
