"use client";

import { deskFetch } from "@/lib/games/desk-fetch";

import { useCallback, useEffect, useState } from "react";
import { AlertTriangle, Check, ChevronRight } from "lucide-react";
import { describeChipDifference, formatWallClock, isSuspiciousStack } from "@/lib/timer/chip-count";
import { getTelegramWebApp, useTMA } from "../layout";
import { ScreenHeader, ToggleRow } from "../ui";
import { useVisiblePolling } from "../use-visible-polling";
import {
  formatStack,
  loadDeskChipCount,
  sumStacks,
  type DeskChipCount,
  type DeskChipTable,
} from "./chip-count-data";

type View = number | "summary";

const BACK = { href: "/tma/players", label: "Зал" };

function digitsOf(value: string) {
  return value.replace(/\D/g, "").slice(0, 9);
}

function playersLabel(count: number) {
  const tens = count % 100;
  const ones = count % 10;
  if (ones === 1 && tens !== 11) return `${count} игрок`;
  if (ones >= 2 && ones <= 4 && (tens < 12 || tens > 14)) return `${count} игрока`;
  return `${count} игроков`;
}

/**
 * The chip count of a break, as the dealers, floors and admins enter it: one table at a
 * time, every stack in its box, saved whole and on the hall's screen at once. The summary
 * checks the tables' total against the chips the desk sold and can take the count off
 * the screen.
 */
export default function TMAChipCountPage() {
  const { initData } = useTMA();
  const [count, setCount] = useState<DeskChipCount | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    const next = await loadDeskChipCount(initData);
    if (next) setCount(next);
    setLoading(false);
  }, [initData]);

  useEffect(() => {
    const timeout = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timeout);
  }, [load]);
  useVisiblePolling(() => void load());

  if (!count) {
    return (
      <div className="tma-screen">
        <ScreenHeader back={BACK} title="Чип-каунт" />
        <div className="tma-empty">{loading ? "Загрузка…" : "Не удалось загрузить столы. Попробуйте ещё раз"}</div>
      </div>
    );
  }

  if (!count.isBreak) {
    return (
      <div className="tma-screen">
        <ScreenHeader back={BACK} title="Чип-каунт" />
        <div className="tma-empty">Чип-каунт вносят на перерыве. Когда он начнётся, в «Зале» появится плашка.</div>
      </div>
    );
  }

  if (count.tables.length === 0) {
    return (
      <div className="tma-screen">
        <ScreenHeader back={BACK} title="Чип-каунт" />
        <div className="tma-empty">За столами никто не сидит</div>
      </div>
    );
  }

  return <ChipCountEditor count={count} key={count.levelIndex} load={load} />;
}

function ChipCountEditor({ count, load }: { count: DeskChipCount; load: () => Promise<void> }) {
  const { initData, role } = useTMA();
  const [view, setView] = useState<View | null>(null);
  // What the desk typed, digits only, by player. Kept apart from what the server says,
  // so a refresh in the middle of typing takes nothing away.
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [savedTable, setSavedTable] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [togglingHidden, setTogglingHidden] = useState(false);

  const tables = count.tables;
  const firstOpen = tables.find((table) => !table.countedAt)?.number ?? "summary";
  const current: View =
    view === "summary" || tables.some((table) => table.number === view) ? (view as View) : firstOpen;
  const countedCount = tables.filter((table) => table.countedAt).length;

  /** What stands in a box: what the desk typed, else the stack saved on this break. */
  const valueOf = (table: DeskChipTable, playerId: string, stack: number) =>
    drafts[playerId] ?? (table.countedAt ? String(stack) : "");

  const saveTable = async (table: DeskChipTable) => {
    if (saving) return;

    setSaving(true);
    setError(null);
    const stacks = Object.fromEntries(
      table.players.map((player) => [player.id, Number(valueOf(table, player.id, player.stack))]),
    );

    try {
      const response = await deskFetch("/api/tma/chip-count", {
        body: JSON.stringify({ levelIndex: count.levelIndex, stacks, table: table.number }),
        headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": initData },
        method: "POST",
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };

      if (!response.ok) {
        getTelegramWebApp()?.HapticFeedback.notificationOccurred("error");
        setError(body.error ?? "Не удалось сохранить стол");
        if (response.status === 409) await load();
        return;
      }

      getTelegramWebApp()?.HapticFeedback.notificationOccurred("success");
      setDrafts((previous) => {
        const next = { ...previous };
        for (const player of table.players) delete next[player.id];
        return next;
      });
      setSavedTable(table.number);
      setView(tables.find((item) => !item.countedAt && item.number !== table.number)?.number ?? "summary");
      await load();
    } catch {
      setError("Нет связи с сервером. Попробуйте ещё раз");
    } finally {
      setSaving(false);
    }
  };

  const setHidden = async (hidden: boolean) => {
    if (togglingHidden) return;

    setTogglingHidden(true);
    setError(null);
    try {
      const response = await deskFetch("/api/tma/chip-count", {
        body: JSON.stringify({ hidden, levelIndex: count.levelIndex }),
        headers: { "Content-Type": "application/json", "X-Telegram-Init-Data": initData },
        method: "PATCH",
      });
      const body = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) setError(body.error ?? "Не удалось переключить показ");
      await load();
    } catch {
      setError("Нет связи с сервером. Попробуйте ещё раз");
    } finally {
      setTogglingHidden(false);
    }
  };

  const openTable = current === "summary" ? null : tables.find((table) => table.number === current) ?? null;

  return (
    <div className="tma-screen">
      <ScreenHeader
        actions={
          <span className="tma-muted">
            {countedCount} из {tables.length}
          </span>
        }
        back={BACK}
        title="Чип-каунт"
      />

      <div aria-label="Стол" className="tma-segment" role="group">
        {tables.map((table) => (
          <button
            aria-pressed={current === table.number}
            key={table.number}
            type="button"
            onClick={() => {
              setView(table.number);
              setSavedTable(null);
              setError(null);
            }}
          >
            Стол {table.number}
            {table.countedAt ? <Check aria-label="посчитан" className="tma-chipcount-check" size={13} /> : null}
          </button>
        ))}
        <button
          aria-pressed={current === "summary"}
          type="button"
          onClick={() => {
            setView("summary");
            setError(null);
          }}
        >
          Сводка
        </button>
      </div>

      {savedTable !== null ? (
        <div className="tma-note tma-note--green" role="status">
          <Check size={18} />
          <span>Стол {savedTable} сохранён</span>
        </div>
      ) : null}
      {error ? (
        <div className="tma-note tma-note--red" role="alert">
          <AlertTriangle size={18} />
          <span>{error}</span>
        </div>
      ) : null}

      {openTable ? (
        <TableEntry
          saving={saving}
          table={openTable}
          valueOf={(playerId, stack) => valueOf(openTable, playerId, stack)}
          onChange={(playerId, value) => {
            setSavedTable(null);
            setDrafts((previous) => ({ ...previous, [playerId]: digitsOf(value) }));
          }}
          onSave={() => void saveTable(openTable)}
        />
      ) : (
        <Summary
          count={count}
          togglingHidden={togglingHidden}
          onOpenTable={(number) => {
            setView(number);
            setSavedTable(null);
          }}
          onToggleShown={role === "floor" ? (shown) => void setHidden(!shown) : undefined}
        />
      )}
    </div>
  );
}

function TableEntry({
  onChange,
  onSave,
  saving,
  table,
  valueOf,
}: {
  onChange: (playerId: string, value: string) => void;
  onSave: () => void;
  saving: boolean;
  table: DeskChipTable;
  valueOf: (playerId: string, stack: number) => string;
}) {
  const values = table.players.map((player) => Number(valueOf(player.id, player.stack)) || 0);
  const filled = values.filter((value) => value > 0).length;
  const total = values.reduce((sum, value) => sum + value, 0);
  const left = table.players.length - filled;
  const savedNote = table.countedAt
    ? `сохранён в ${formatWallClock(new Date(table.countedAt))}${table.countedBy ? ` · ${table.countedBy}` : ""}`
    : `заполнено ${filled} из ${table.players.length}`;

  return (
    <>
      <div className="tma-card tma-card--flush">
        <div className="tma-card__head">
          <span>Стол {table.number}</span>
          <span className="tma-card__head-meta">{savedNote}</span>
        </div>
        {table.players.map((player, index) => {
          const value = values[index];
          // A table saved on this break already holds the new stacks: there is nothing
          // earlier to hold a figure up against.
          const warn = !table.countedAt && isSuspiciousStack(value, player.stack);
          const note = warn
            ? `Проверьте: в ${Math.round(value / player.stack)} раз больше прошлого`
            : table.countedAt
              ? null
              : `в прошлый раз ${formatStack(player.stack)}`;
          const raw = valueOf(player.id, player.stack);

          return (
            <div className="tma-row" key={player.id}>
              <span className="tma-row__lead">{player.seatLabel}</span>
              <label className="tma-row__body" htmlFor={`stack-${player.id}`}>
                <span className="tma-chipcount-name">{player.name}</span>
                {note ? <span className={warn ? "tma-row__sub tma-chipcount-warn" : "tma-row__sub"}>{note}</span> : null}
              </label>
              <input
                aria-label={`Стек: ${player.name}`}
                autoComplete="off"
                className={warn ? "tma-chipcount-input tma-chipcount-input--warn" : "tma-chipcount-input"}
                enterKeyHint="next"
                id={`stack-${player.id}`}
                inputMode="numeric"
                placeholder="0"
                value={raw ? formatStack(Number(raw)) : ""}
                onChange={(event) => onChange(player.id, event.target.value)}
              />
            </div>
          );
        })}
      </div>

      <div className="tma-cta-bar">
        <div className="tma-kv">
          <span className="tma-kv__label">Итого по столу</span>
          <span className="tma-kv__value">{total > 0 ? formatStack(total) : "—"}</span>
        </div>
        <button
          className="tma-btn tma-btn--primary tma-btn--big"
          disabled={left > 0 || saving}
          type="button"
          onClick={onSave}
        >
          {saving
            ? "Секунду…"
            : left > 0
              ? `Осталось внести: ${left}`
              : table.countedAt
                ? `Сохранить правки стола ${table.number}`
                : `Сохранить стол ${table.number}`}
        </button>
      </div>
    </>
  );
}

function Summary({
  count,
  onOpenTable,
  onToggleShown,
  togglingHidden,
}: {
  count: DeskChipCount;
  onOpenTable: (number: number) => void;
  onToggleShown?: (shown: boolean) => void;
  togglingHidden: boolean;
}) {
  const counted = count.tables.filter((table) => table.countedAt);
  const allCounted = counted.length === count.tables.length;
  const countedTotal = counted.reduce((sum, table) => sum + sumStacks(table), 0);
  const { difference, large, share } = describeChipDifference(countedTotal, count.chipsInPlay);
  const percent = (share * 100).toLocaleString("ru-RU", { maximumFractionDigits: 1 });

  return (
    <>
      <div className="tma-stats">
        <div className="tma-stat tma-stat--tile">
          <span className="tma-stat__label">Столов</span>
          <span className={allCounted ? "tma-stat__value tma-chipcount-done" : "tma-stat__value"}>
            {counted.length} / {count.tables.length}
          </span>
        </div>
        <div className="tma-stat tma-stat--tile">
          <span className="tma-stat__label">По столам</span>
          <span className="tma-stat__value tma-chipcount-figure">{formatStack(countedTotal)}</span>
        </div>
        <div className="tma-stat tma-stat--tile">
          <span className="tma-stat__label">По кассе</span>
          <span className="tma-stat__value tma-chipcount-figure">{formatStack(count.chipsInPlay)}</span>
        </div>
      </div>

      {allCounted && difference !== 0 ? (
        <div className={large ? "tma-note tma-note--red" : "tma-note tma-note--amber"}>
          <AlertTriangle size={18} />
          <span>
            <strong>
              {difference < 0 ? `Не хватает ${formatStack(-difference)}` : `Лишние ${formatStack(difference)}`} фишек ({percent}%)
            </strong>
            <br />
            {large
              ? "Больше 1% — пересчитайте стол с крупными стеками."
              : "После обмена фишек бывает мелкая разница."}
          </span>
        </div>
      ) : allCounted ? (
        <div className="tma-note tma-note--green">
          <Check size={18} />
          <span>Сходится с кассой</span>
        </div>
      ) : null}

      <div className="tma-card tma-card--flush">
        {count.tables.map((table) => (
          <button className="tma-row" key={table.number} type="button" onClick={() => onOpenTable(table.number)}>
            <span className={table.countedAt ? "tma-row__lead tma-chipcount-lead--done" : "tma-row__lead"}>
              {table.number}
            </span>
            <span className="tma-row__body">
              <span className="tma-row__title">Стол {table.number}</span>
              <span className="tma-row__sub">
                {table.countedAt
                  ? `${playersLabel(table.players.length)} · ${table.countedBy ? `${table.countedBy}, ` : ""}${formatWallClock(new Date(table.countedAt))}`
                  : "ещё не посчитан"}
              </span>
            </span>
            <span className="tma-row__end">{table.countedAt ? formatStack(sumStacks(table)) : "—"}</span>
            <ChevronRight size={16} />
          </button>
        ))}
      </div>

      {onToggleShown ? (
        <ToggleRow
          checked={!count.hidden}
          label={
            <span className="tma-chipcount-toggle">
              Показывать в зале
              <span className="tma-row__sub">
                {togglingHidden ? "Секунду…" : "Уйдёт с экрана, когда кончится перерыв"}
              </span>
            </span>
          }
          onChange={onToggleShown}
        />
      ) : null}
    </>
  );
}
