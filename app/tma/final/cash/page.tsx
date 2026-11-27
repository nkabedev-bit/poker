"use client";

import { Check, Ticket, Wallet } from "lucide-react";
import type { FinalBoardPlayer } from "@/lib/final-board/state";
import { useFinalDesk } from "../../final-desk";
import { ScreenHeader, SectionLabel, ToggleRow } from "../../ui";

function rub(value: number) {
  return `${value.toLocaleString("ru-RU")} ₽`;
}

/** Whether the addon is paid for, and the tap that changes it — the cash desk's own switch. */
function PaidToggle({ busy, onChange, paid }: { busy: boolean; onChange: (paid: boolean) => void; paid: boolean }) {
  return (
    <button
      aria-pressed={paid}
      className={`flex min-h-12 w-full items-center justify-between gap-3 rounded-xl border-0 px-3 text-[15px] font-semibold disabled:opacity-60 ${
        paid
          ? "bg-[rgba(62,207,106,0.14)] text-[var(--tma-green)]"
          : "bg-[var(--tma-surface-2)] text-[var(--tma-text)]"
      }`}
      disabled={busy}
      type="button"
      onClick={() => onChange(!paid)}
    >
      <span className="flex items-center gap-2">
        {paid ? <Check size={16} /> : <Wallet size={16} />}
        {paid ? "Оплатил" : "Не оплатил"}
      </span>
      <span aria-hidden="true" className={`tma-toggle-switch${paid ? " tma-toggle-switch--on" : ""}`}>
        <span className="tma-toggle-switch__knob" />
      </span>
    </button>
  );
}

/**
 * The final's cash desk. The entry is free, so the only line on anybody's bill is the
 * addon: taken or not, and paid or not. Laid out as the evening's own cash desk.
 */
export default function FinalCashPage() {
  const { busy, record, send } = useFinalDesk();
  if (!record) return <div className="tma-empty">Загрузка…</div>;

  const { addonPrice, players } = record.state;
  const withAddon = players.filter((player) => player.addon);
  const paid = withAddon.filter((player) => player.paid);

  const row = (player: FinalBoardPlayer, seat: number) => {
    const owes = player.addon && !player.paid;
    const out = player.finishPlace !== null;

    return (
      <div
        key={player.id}
        className={`tma-card !gap-2 !p-3 ${player.addon && player.paid ? "tma-row--paid" : owes && out ? "tma-row--owes" : ""}`}
      >
        <div className="flex w-full items-center justify-between gap-3">
          <span className="tma-row__body">
            <span className="flex items-center gap-2">
              <span className="tma-row__title">{player.name}</span>
              {player.addon && player.paid ? (
                <span className="tma-badge tma-badge--green">ОПЛАЧЕНО</span>
              ) : out ? (
                <span className="tma-badge tma-badge--red">ВЫБЫЛ</span>
              ) : null}
            </span>
            <span className="tma-row__sub">
              место {seat} за столом{out ? ` · ${player.finishPlace} место` : ""}
            </span>
          </span>
          <span className={`tma-num shrink-0 text-lg font-bold ${player.addon && player.paid ? "text-[var(--tma-green)]" : ""}`}>
            {rub(player.addon ? addonPrice : 0)}
          </span>
        </div>

        <ToggleRow
          checked={player.addon}
          label={addonPrice > 0 ? `Аддон · ${rub(addonPrice)}` : "Аддон"}
          onChange={(taken) => void send({ playerId: player.id, taken, type: "addon" })}
        />
        {player.addon ? (
          <PaidToggle
            busy={busy}
            paid={player.paid}
            onChange={(isPaid) => void send({ paid: isPaid, playerId: player.id, type: "paid" })}
          />
        ) : null}
      </div>
    );
  };

  return (
    <div className="tma-screen">
      <ScreenHeader title="Касса" />

      <div className="tma-note">
        <Ticket size={18} />
        <span>Вход в гранд финал бесплатный — платят только за аддон.</span>
      </div>

      {addonPrice === 0 ? (
        <div className="tma-note tma-note--amber">
          <span>Цена аддона не указана — внесите её во вкладке «Ещё», иначе в «Покер финансы» будут нули.</span>
        </div>
      ) : null}

      <div className="tma-card">
        <div className="tma-stats">
          <div className="tma-stat items-center rounded-[10px] bg-[var(--tma-surface-2)] p-2.5 text-center">
            <span className="tma-stat__value">{withAddon.length}</span>
            <span className="tma-stat__label">Аддонов</span>
          </div>
          <div className="tma-stat items-center rounded-[10px] bg-[var(--tma-surface-2)] p-2.5 text-center">
            <span className="tma-stat__value">{paid.length}</span>
            <span className="tma-stat__label">Оплатили</span>
          </div>
          <div className="tma-stat items-center rounded-[10px] bg-[var(--tma-surface-2)] p-2.5 text-center">
            <span className="tma-stat__value">{withAddon.length - paid.length}</span>
            <span className="tma-stat__label">Должны</span>
          </div>
        </div>
        <div className="tma-divider" />
        <div className="tma-kv">
          <span className="tma-kv__label">К оплате</span>
          <span className="tma-kv__value tma-num">{rub(withAddon.length * addonPrice)}</span>
        </div>
        <div className="tma-kv">
          <span className="tma-kv__label">Получено</span>
          <span className="tma-kv__value tma-num">{rub(paid.length * addonPrice)}</span>
        </div>
      </div>

      <SectionLabel meta={`${players.length}`} title="Игроки" />
      {players.length === 0 ? (
        <div className="tma-empty">Игроков пока нет — внесите их во вкладке «Ещё».</div>
      ) : (
        players.map((player, index) => row(player, index + 1))
      )}
    </div>
  );
}
