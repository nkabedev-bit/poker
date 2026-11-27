"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { buildFinalScreenView } from "@/lib/event-screen/final-view";
import { formatBlinds, formatChips, formatMinutes, type ClockLevel } from "@/lib/event-screen/clock";
import type { FinalBoardAction } from "@/lib/final-board/actions";
import { formatLevelsText } from "@/lib/final-board/setup-text";
import type { FinalBoardState } from "@/lib/final-board/state";
import { timeoutSignal } from "@/lib/timeout-signal";
import { formatClock } from "@/components/event-screen/stage";
import { useServerClock } from "@/components/event-screen/use-server-clock";
import styles from "@/components/event-screen/final/final-control-panel.module.css";

/** Another device's press reaches this page within this long. */
const POLL_MS = 3_000;
const REQUEST_TIMEOUT_MS = 10_000;
/** How many finalists the screen has seats for. */
const SCREEN_SEATS = 10;

type BoardRecord = { publicToken: string; state: FinalBoardState; version: number };

type SetupForm = {
  addonPrice: string;
  addonStack: string;
  levelsText: string;
  playersText: string;
  startingStack: string;
  title: string;
};

function toForm(state: FinalBoardState): SetupForm {
  return {
    addonPrice: state.addonPrice > 0 ? String(state.addonPrice) : "",
    addonStack: state.addonStack > 0 ? String(state.addonStack) : "",
    levelsText: formatLevelsText(state.levels),
    playersText: state.players.map((player) => player.name).join("\n"),
    startingStack: state.startingStack > 0 ? String(state.startingStack) : "",
    title: state.title,
  };
}

function readStack(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits ? Number(digits) : 0;
}

function describeLevel(level: ClockLevel | null | undefined) {
  if (!level) return "—";
  return level.isBreak ? `Перерыв ${formatMinutes(level.durationSeconds)}` : formatBlinds(level);
}

export function FinalControlPanel({
  initial,
  serverNowIso,
  sideToken,
}: {
  initial: BoardRecord;
  serverNowIso: string;
  sideToken: string | null;
}) {
  const [record, setRecord] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [eliminating, setEliminating] = useState<string | null>(null);
  const [sheetsNote, setSheetsNote] = useState<string | null>(null);
  // An empty board opens on its settings: there is nothing else to do with it yet.
  const [form, setForm] = useState<SetupForm | null>(() =>
    initial.state.players.length === 0 || initial.state.levels.length === 0 ? toForm(initial.state) : null,
  );
  const versionRef = useRef(initial.version);
  const busyRef = useRef(false);
  const { now, syncWith } = useServerClock(serverNowIso);

  const view = useMemo(() => buildFinalScreenView(record.state, {}, now), [now, record.state]);
  const { clock } = view;

  const accept = useCallback((next: BoardRecord) => {
    versionRef.current = next.version;
    setRecord(next);
  }, []);

  useEffect(() => {
    const poll = window.setInterval(async () => {
      if (busyRef.current) return;

      try {
        const response = await fetch("/api/final-board", {
          cache: "no-store",
          signal: timeoutSignal(REQUEST_TIMEOUT_MS),
        });
        if (!response.ok) return;

        syncWith(response);
        const next = (await response.json()) as BoardRecord;
        if (next.version !== versionRef.current) accept(next);
      } catch {
        // The next beat asks again.
      }
    }, POLL_MS);

    return () => window.clearInterval(poll);
  }, [accept, syncWith]);

  async function send(action: FinalBoardAction): Promise<boolean> {
    busyRef.current = true;
    setBusy(true);
    setError(null);

    try {
      const response = await fetch("/api/final-board", {
        body: JSON.stringify(action),
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal: timeoutSignal(REQUEST_TIMEOUT_MS),
      });
      const body = (await response.json().catch(() => ({}))) as Partial<BoardRecord> & { error?: string };

      if (!response.ok) {
        setError(body.error ?? "Не получилось. Проверьте связь и нажмите ещё раз.");
        return false;
      }

      syncWith(response);
      accept(body as BoardRecord);
      return true;
    } catch {
      setError("Нет связи с сервером. Нажмите ещё раз.");
      return false;
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  async function eliminate(playerId: string, knockedOutBy: string | null) {
    if (await send({ knockedOutBy, playerId, type: "eliminate" })) setEliminating(null);
  }

  async function saveSetup() {
    if (!form) return;

    const saved = await send({
      addonPrice: readStack(form.addonPrice),
      addonStack: readStack(form.addonStack),
      levelsText: form.levelsText,
      playersText: form.playersText,
      startingStack: readStack(form.startingStack),
      title: form.title,
      type: "setup",
    });
    if (saved) setForm(null);
  }

  function confirmThen(question: string, action: FinalBoardAction) {
    if (window.confirm(question)) void send(action);
  }

  async function writeSheets() {
    setBusy(true);
    setSheetsNote("Записываю…");

    try {
      const response = await fetch("/api/final-board/sheets", {
        method: "POST",
        signal: timeoutSignal(REQUEST_TIMEOUT_MS * 3),
      });
      const body = (await response.json().catch(() => ({}))) as {
        error?: string;
        errors?: string[];
        sheetName?: string;
        written?: string[];
      };

      if (!response.ok) setSheetsNote(body.error ?? "Не удалось записать таблицы");
      else if (body.errors?.length) setSheetsNote(body.errors.join("\n"));
      else if (!body.written?.length) setSheetsNote("Google-таблицы не подключены на сервере");
      else setSheetsNote(`Записано в «Покер вылеты» и «Покер финансы», лист «${body.sheetName}»`);
    } catch {
      setSheetsNote("Нет связи с сервером. Нажмите ещё раз.");
    } finally {
      setBusy(false);
    }
  }

  const running = clock.status === "running";
  const stillIn = record.state.players.filter((player) => player.finishPlace === null);
  const nameOf = new Map(record.state.players.map((player) => [player.id, player.name]));
  const withAddon = record.state.players.filter((player) => player.addon);
  const paidCount = withAddon.filter((player) => player.paid).length;
  const screenPath = `/final/${record.publicToken}`;

  return (
    <main className={styles.page}>
      <header className={styles.header}>
        <div>
          <p className={styles.kicker}>Пульт финала</p>
          <h1>{record.state.title}</h1>
        </div>
        <div className={styles.links}>
          <a href={screenPath} rel="noreferrer" target="_blank">
            Экран финала ↗
          </a>
          {sideToken ? (
            <a href={`/side/${sideToken}`} rel="noreferrer" target="_blank">
              Экран сайда ↗
            </a>
          ) : null}
        </div>
      </header>

      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : null}

      <section className={styles.card}>
        <div className={styles.clockHead}>
          <span>
            {clock.level?.isBreak
              ? "Перерыв"
              : `Уровень ${clock.level?.roundNumber ?? "—"} из ${clock.totalRounds}`}
          </span>
          <span className={styles.status}>
            {{ break: "Перерыв", finished: "Завершён", not_started: "Не начат", paused: "Пауза", running: "Идёт" }[clock.status]}
          </span>
        </div>
        <p className={`${styles.clock} ${running ? "" : styles.clockStopped}`}>
          {formatClock(clock.remainingSeconds)}
        </p>
        <p className={styles.blinds}>{describeLevel(clock.level)}</p>
        <p className={styles.next}>Далее: {describeLevel(clock.upcoming[0])}</p>

        <div className={styles.controls}>
          <button disabled={busy} onClick={() => void send({ type: "previous" })} type="button">
            ◀ Уровень
          </button>
          <button
            className={running ? styles.pause : styles.start}
            disabled={busy}
            onClick={() => void send({ type: running ? "pause" : "start" })}
            type="button"
          >
            {running ? "Пауза" : clock.status === "not_started" ? "Старт" : "Продолжить"}
          </button>
          <button disabled={busy} onClick={() => void send({ type: "next" })} type="button">
            Уровень ▶
          </button>
          <button disabled={busy} onClick={() => void send({ seconds: -60, type: "adjust" })} type="button">
            −1 мин
          </button>
          <button disabled={busy} onClick={() => void send({ seconds: 60, type: "adjust" })} type="button">
            +1 мин
          </button>
        </div>
      </section>

      <section className={styles.card}>
        <div className={styles.sectionHead}>
          <h2>Игроки</h2>
          <span>
            в игре {view.playersLeft} из {view.playersTotal}
          </span>
        </div>
        {record.state.players.length === 0 ? (
          <p className={styles.hint}>Добавьте игроков в настройках ниже.</p>
        ) : null}
        <ol className={styles.players}>
          {record.state.players.map((player, index) => {
            const out = player.finishPlace !== null;
            const isChampion = view.champion?.id === player.id;

            return (
              <li className={out ? styles.playerOut : undefined} key={player.id}>
                <div className={styles.playerRow}>
                  <span className={styles.seat}>{index + 1}</span>
                  <span className={styles.playerName}>{player.name}</span>
                  {out ? (
                    <span className={styles.place}>
                      {player.finishPlace} место
                      {player.knockedOutBy ? ` · выбил ${nameOf.get(player.knockedOutBy) ?? "?"}` : ""}
                    </span>
                  ) : isChampion ? (
                    <span className={styles.champion}>Чемпион</span>
                  ) : (
                    <button
                      className={styles.outButton}
                      disabled={busy}
                      onClick={() => setEliminating(eliminating === player.id ? null : player.id)}
                      type="button"
                    >
                      Вылет
                    </button>
                  )}
                </div>
                <div className={styles.addonRow}>
                  <button
                    className={player.addon ? styles.chipOn : styles.chip}
                    disabled={busy}
                    onClick={() => void send({ playerId: player.id, taken: !player.addon, type: "addon" })}
                    type="button"
                  >
                    {player.addon ? "✓ Аддон" : "+ Аддон"}
                  </button>
                  {player.addon ? (
                    <button
                      className={player.paid ? styles.chipOn : styles.chipWarn}
                      disabled={busy}
                      onClick={() => void send({ paid: !player.paid, playerId: player.id, type: "paid" })}
                      type="button"
                    >
                      {player.paid ? "✓ Оплачен" : "Не оплачен"}
                    </button>
                  ) : null}
                </div>
                {eliminating === player.id && !out ? (
                  <div className={styles.killerPicker}>
                    <p>
                      {player.name} — {stillIn.length} место. Кто выбил?
                    </p>
                    <div>
                      {stillIn
                        .filter((candidate) => candidate.id !== player.id)
                        .map((candidate) => (
                          <button
                            disabled={busy}
                            key={candidate.id}
                            onClick={() => void eliminate(player.id, candidate.id)}
                            type="button"
                          >
                            {candidate.name}
                          </button>
                        ))}
                      <button
                        className={styles.quiet}
                        disabled={busy}
                        onClick={() => void eliminate(player.id, null)}
                        type="button"
                      >
                        Не указывать
                      </button>
                      <button className={styles.quiet} onClick={() => setEliminating(null)} type="button">
                        Отмена
                      </button>
                    </div>
                  </div>
                ) : null}
              </li>
            );
          })}
        </ol>
        <button
          className={styles.wide}
          disabled={busy || view.playersLeft === view.playersTotal}
          onClick={() => void send({ type: "undo-elimination" })}
          type="button"
        >
          Отменить последний вылет
        </button>
      </section>

      <section className={styles.card}>
        <div className={styles.sectionHead}>
          <h2>Аддоны</h2>
          <span>
            {withAddon.length} · оплачено {paidCount} из {withAddon.length}
          </span>
        </div>
        <p className={styles.hint}>
          Вход бесплатный, платят только за аддон.{" "}
          {record.state.addonPrice > 0
            ? `К оплате ${formatChips(withAddon.length * record.state.addonPrice)} ₽, получено ${formatChips(paidCount * record.state.addonPrice)} ₽.`
            : "Укажите цену аддона в настройках, чтобы она попала в «Покер финансы»."}
        </p>
        {view.chipsInPlay !== null ? (
          <p className={styles.hint}>
            Банк фишек {formatChips(view.chipsInPlay)}
            {view.averageStack !== null ? ` · средний стек ${formatChips(view.averageStack)}` : ""}
          </p>
        ) : (
          <p className={styles.hint}>Укажите стартовый стек в настройках, и экран покажет банк и средний стек.</p>
        )}
      </section>

      <section className={styles.card}>
        <div className={styles.sectionHead}>
          <h2>Таблицы</h2>
        </div>
        <p className={styles.hint}>
          Лист финала в «Покер вылеты» и «Покер финансы» создаётся при старте и обновляется после
          каждого вылета, аддона и оплаты. Кнопка — записать прямо сейчас.
        </p>
        <button className={styles.wide} disabled={busy} onClick={() => void writeSheets()} type="button">
          Записать в таблицы
        </button>
        {sheetsNote ? <p className={styles.sheetsNote}>{sheetsNote}</p> : null}
      </section>

      <details
        className={styles.card}
        onToggle={(event) => {
          // Closing the settings drops what was typed and not saved.
          const open = event.currentTarget.open;
          if (open && !form) setForm(toForm(record.state));
          if (!open && form) setForm(null);
        }}
        open={form !== null}
      >
        <summary>Настройки: игроки и структура</summary>
        {form ? (
          <div className={styles.setup}>
            <label>
              Подзаголовок на экране
              <input
                onChange={(event) => setForm({ ...form, title: event.target.value })}
                value={form.title}
              />
            </label>
            <div className={styles.pair}>
              <label>
                Стартовый стек
                <input
                  inputMode="numeric"
                  onChange={(event) => setForm({ ...form, startingStack: event.target.value })}
                  placeholder="30000"
                  value={form.startingStack}
                />
              </label>
              <label>
                Фишек за аддон
                <input
                  inputMode="numeric"
                  onChange={(event) => setForm({ ...form, addonStack: event.target.value })}
                  placeholder="20000"
                  value={form.addonStack}
                />
              </label>
            </div>
            <label>
              Цена аддона, ₽ — вход бесплатный
              <input
                inputMode="numeric"
                onChange={(event) => setForm({ ...form, addonPrice: event.target.value })}
                placeholder="1000"
                value={form.addonPrice}
              />
            </label>
            <label>
              Игроки — по одному в строке, в порядке мест за столом
              <textarea
                onChange={(event) => setForm({ ...form, playersText: event.target.value })}
                rows={10}
                value={form.playersText}
              />
            </label>
            {form.playersText.split("\n").filter((line) => line.trim()).length > SCREEN_SEATS ? (
              <p className={styles.warning}>На экране помещается {SCREEN_SEATS} игроков.</p>
            ) : null}
            <label>
              Структура — уровень в строке: «100/200 20» (блайнды и минуты) или «перерыв 10»
              <textarea
                onChange={(event) => setForm({ ...form, levelsText: event.target.value })}
                placeholder={"100/200 20\n200/400 20\nперерыв 10\n300/600 20"}
                rows={12}
                value={form.levelsText}
              />
            </label>
            <div className={styles.pair}>
              <button className={styles.start} disabled={busy} onClick={() => void saveSetup()} type="button">
                Сохранить
              </button>
              <button className={styles.quiet} onClick={() => setForm(toForm(record.state))} type="button">
                Вернуть как было
              </button>
            </div>
          </div>
        ) : null}
      </details>

      <section className={`${styles.card} ${styles.danger}`}>
        <button
          disabled={busy}
          onClick={() => confirmThen("Остановить таймер и завершить турнир?", { type: "finish" })}
          type="button"
        >
          Завершить турнир
        </button>
        <button
          disabled={busy}
          onClick={() =>
            confirmThen("Сбросить таймер, все вылеты и аддоны? Игроки и структура останутся.", {
              type: "reset",
            })
          }
          type="button"
        >
          Сбросить к началу
        </button>
      </section>
    </main>
  );
}
