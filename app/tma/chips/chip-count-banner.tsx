"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { Check, Coins } from "lucide-react";
import { useTMA } from "../layout";
import { useClockView } from "../tournament-clock";
import { useVisiblePolling } from "../use-visible-polling";
import { loadDeskChipCount, type DeskChipCount } from "./chip-count-data";

/**
 * The way into the chip count, over the room while a break is on: how many tables are
 * counted, and the button to count the rest. Nothing at all while the room plays.
 */
export function ChipCountBanner() {
  const { initData } = useTMA();
  const onBreak = Boolean(useClockView()?.isBreak);
  const [count, setCount] = useState<DeskChipCount | null>(null);

  const load = useCallback(async () => {
    const next = await loadDeskChipCount(initData);
    if (next) setCount(next);
  }, [initData]);

  useEffect(() => {
    if (!onBreak) return;

    const timeout = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timeout);
  }, [load, onBreak]);
  useVisiblePolling(() => void load(), onBreak);

  if (!onBreak || !count?.isBreak || count.tables.length === 0) return null;

  const counted = count.tables.filter((table) => table.countedAt).length;
  const total = count.tables.length;

  return (
    <section aria-label="Чип-каунт" className="tma-chipcount-banner">
      <div className="tma-chipcount-banner__head">
        <span aria-hidden="true" className="tma-chipcount-banner__icon">
          <Coins size={22} />
        </span>
        <span className="tma-chipcount-banner__text">
          <span className="tma-chipcount-banner__title">Чип-каунт</span>
          <span className="tma-chipcount-banner__sub">Перерыв: внесите стеки по боксам</span>
        </span>
      </div>
      <div className="tma-kv">
        <span className="tma-kv__label">Посчитано столов</span>
        <span className="tma-kv__value">
          {counted} из {total}
        </span>
      </div>
      <div aria-hidden="true" className="tma-chipcount-progress">
        <div className="tma-chipcount-progress__fill" style={{ width: `${(counted / total) * 100}%` }} />
      </div>
      <div className="tma-chipcount-tables">
        {count.tables.map((table) => (
          <span
            className={table.countedAt ? "tma-chipcount-pill tma-chipcount-pill--done" : "tma-chipcount-pill"}
            key={table.number}
          >
            Стол {table.number}
            {table.countedAt ? <Check aria-label="посчитан" size={13} /> : null}
          </span>
        ))}
      </div>
      <Link className="tma-btn tma-btn--primary" href="/tma/chips">
        {counted === total ? "Сводка и правки" : "Внести фишки"}
      </Link>
    </section>
  );
}
