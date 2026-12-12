"use client";

import Link from "next/link";
import { useState } from "react";
import {
  CalendarCheck, CalendarClock, ChevronRight, Clock3, Crosshair, Check, Star, Ticket, Trophy, Zap,
} from "lucide-react";
import { LoadingScreen, PageTitle } from "../_components/ui";
import { useBattlePass } from "../_components/use-battle-pass";
import type { BattlePassState } from "@/lib/battle-pass/public";
import styles from "./battle-pass.module.css";

const plural = new Intl.PluralRules("ru-RU");
const number = new Intl.NumberFormat("ru-RU");

function weeklyCount(count: number, one: string, few: string, many: string) {
  const form = plural.select(count);
  const noun = form === "one" ? one : form === "many" ? many : few;
  return `У вас ${number.format(count)} ${noun}`;
}

const categories = [
  {
    label: "Нокауты", icon: Crosshair,
    progress: ({ knockouts }: BattlePassState) => weeklyCount(knockouts, "нокаут", "нокаута", "нокаутов"),
    goals: [
      { id: "knockouts-3", label: "3 нокаута", description: "Сделайте 3 нокаута за неделю." },
      { id: "knockouts-6", label: "6 нокаутов", description: "Сделайте 6 нокаутов за неделю." },
      { id: "knockouts-9", label: "9 нокаутов", description: "Сделайте 9 нокаутов за неделю." },
    ],
  },
  {
    label: "Посещаемость", icon: CalendarCheck,
    progress: ({ games }: BattlePassState) => weeklyCount(games, "игра", "игры", "игр"),
    goals: [
      { id: "visits-2", label: "2 игры", description: "Сыграйте 2 турнира за неделю." },
      { id: "visits-4", label: "4 игры", description: "Сыграйте 4 турнира за неделю." },
    ],
  },
  {
    label: "Место в турнире", icon: Trophy,
    progress: ({ bestPlace }: BattlePassState) => bestPlace == null ? "Пока нет результата" : `Лучшее место — ${bestPlace}`,
    goals: [
      { id: "top-20", label: "Топ-20", description: "Попадите в топ-20 на одном из турниров недели." },
      { id: "top-10", label: "Топ-10", description: "Попадите в топ-10 на одном из турниров недели." },
      { id: "top-3", label: "Топ-3", description: "Попадите в топ-3 на одном из турниров недели." },
    ],
  },
  {
    label: "Ранний приход", icon: Clock3,
    progress: ({ completed }: BattlePassState) => completed.includes("early") ? "Выполнено" : "Пока не выполнено",
    goals: [
      { id: "early", label: "До старта", description: "Отметьтесь до начала турнира." },
    ],
  },
];

const rewards = [
  { at: 3, amount: "+1 спин", label: "Колесо удачи", icon: Zap },
  { at: 6, amount: "+15 очков", label: "В рейтинг Series", icon: Star },
  { at: 9, amount: "2 проходки", label: "На турниры", icon: Ticket },
];

const formatter = new Intl.DateTimeFormat("ru-RU", { day: "numeric", month: "short", timeZone: "Europe/Moscow" });

export default function ClientBattlePassPage() {
  const { data, error, reload } = useBattlePass();
  const [selected, setSelected] = useState<string | null>(null);
  if (!data || !data.active) {
    return (
      <div className={styles.page}>
        <PageTitle>Боевой пропуск</PageTitle>
        {error ? <button type="button" onClick={() => void reload()}>Повторить загрузку</button>
          : data ? <p>Открытие 7 декабря в 12:00 МСК</p> : <LoadingScreen shape="grid" />}
      </div>
    );
  }

  const { completed } = data;
  const total = completed.length;
  const week = new Date(data.week);
  const nextWeek = new Date(week.getTime() + 7 * 24 * 60 * 60 * 1000);

  return (
    <div className={styles.page}>
      <div className={styles.heading}>
        <PageTitle>Боевой пропуск</PageTitle>
      </div>

      <div className={styles.layout}>
        <section className={styles.overview} aria-labelledby="weekly-title">
          <div className={styles.overviewTop}>
            <div className={styles.window}>
              <CalendarClock size={17} />
              {formatter.format(week)} — {formatter.format(nextWeek)}
            </div>
            <p>Сброс в пн, 12:00 МСК</p>
          </div>
          <div className={styles.progressHeading}>
            <h2 id="weekly-title">Прогресс недели</h2>
            <strong>{total}<small> / 9</small></strong>
          </div>
          <div className={styles.meter} role="progressbar" aria-label="Выполнено заданий" aria-valuenow={total} aria-valuemax={9}>
            {Array.from({ length: 9 }, (_, i) => <span key={i} data-filled={i < total} />)}
          </div>
          <div className={styles.rewards} aria-live="polite">
            {rewards.map(({ at, amount, label, icon: Icon }) => {
              const reached = data.rewards.includes(at);
              return (
                <div key={at} className={styles.reward} data-reached={reached}>
                  <span className={styles.rewardStatus}>{reached ? <Check size={12} /> : null}{reached ? "Получено" : `${at} ${at === 3 ? "задания" : "заданий"}`}</span>
                  <Icon size={22} strokeWidth={1.75} />
                  <strong>{amount}</strong>
                  {at === 3 && reached ? <Link href="/client/lucky-wheel">{label} <ChevronRight size={12} /></Link> : <small>{label}</small>}
                </div>
              );
            })}
          </div>
        </section>

        <section className={styles.tasks} aria-labelledby="goals-title">
          <div className={styles.tasksHeading}>
            <h2 id="goals-title">Задания недели</h2>
            <p>Задания засчитываются автоматически по итогам турниров.</p>
          </div>
          {categories.map(({ label, icon: Icon, progress, goals }) => (
            <div key={label} className={styles.category}>
              <div className={styles.categoryHeading}>
                <h3><Icon size={16} /> {label}</h3>
                <span>{progress(data)}</span>
              </div>
              <div className={styles.goals}>
                {goals.map((goal) => (
                  <button
                    key={goal.id}
                    type="button"
                    className={styles.goal}
                    data-done={completed.includes(goal.id)}
                    aria-expanded={selected === goal.id}
                    onClick={() => setSelected((current) => current === goal.id ? null : goal.id)}
                  >
                    {goal.label}
                    {completed.includes(goal.id) ? <Check size={14} aria-label="Выполнено" /> : <ChevronRight size={14} aria-hidden="true" />}
                  </button>
                ))}
              </div>
              {goals.filter((goal) => goal.id === selected).map((goal) => (
                <div key={goal.id} className={styles.goalDetail}>
                  <p>{goal.description}</p>
                  {completed.includes(goal.id) ? <span>Выполнено</span> : null}
                </div>
              ))}
            </div>
          ))}
        </section>
      </div>
    </div>
  );
}
