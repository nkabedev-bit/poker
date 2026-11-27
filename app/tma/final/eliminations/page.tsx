"use client";

import { useState } from "react";
import { Search, Skull, Undo2, UserX } from "lucide-react";
import { useFinalDesk } from "../../final-desk";
import { ScreenHeader, SectionLabel } from "../../ui";

type Step = "out" | "killer" | "done";

const STEPS: Array<{ key: Step; label: string }> = [
  { key: "out", label: "Вылет" },
  { key: "killer", label: "Выбил" },
  { key: "done", label: "Итог" },
];

function StepsBar({ current }: { current: Step }) {
  const currentIndex = STEPS.findIndex((step) => step.key === current);

  return (
    <div aria-hidden="true" className="tma-steps">
      {STEPS.map((step, index) => (
        <span
          key={step.key}
          className={`tma-steps__item${
            index < currentIndex ? " tma-steps__item--done" : index === currentIndex ? " tma-steps__item--current" : ""
          }`}
        >
          <span className="tma-steps__bar" />
          {index + 1} {step.label}
        </span>
      ))}
    </div>
  );
}

/**
 * The final's knockouts, recorded the way the evening's are: who went out, who knocked
 * them out, then a look at it all before it is written. No re-entries and no bounties —
 * the final has neither — so the flow stops there.
 */
export default function FinalEliminationsPage() {
  const { busy, record, send, view } = useFinalDesk();
  const [step, setStep] = useState<Step>("out");
  const [outId, setOutId] = useState<string | null>(null);
  const [killerId, setKillerId] = useState<string | null>(null);
  const [search, setSearch] = useState("");

  if (!record || !view) return <div className="tma-empty">Загрузка…</div>;

  const players = record.state.players;
  const stillIn = players.filter((player) => player.finishPlace === null);
  const out = players
    .filter((player) => player.finishPlace !== null)
    .sort((a, b) => (a.finishPlace ?? 0) - (b.finishPlace ?? 0));
  const latest = out.length > 0 ? out[0] : null;
  const nameOf = new Map(players.map((player) => [player.id, player.name]));
  const outPlayer = players.find((player) => player.id === outId) ?? null;

  const backToList = () => {
    setStep("out");
    setOutId(null);
    setKillerId(null);
    setSearch("");
  };

  if (step === "killer" && outPlayer) {
    const query = search.trim().toLowerCase();
    const candidates = stillIn.filter(
      (player) => player.id !== outPlayer.id && (!query || player.name.toLowerCase().includes(query)),
    );

    return (
      <div className="tma-screen">
        <ScreenHeader back={{ ariaLabel: "Назад к списку", label: "Вылеты", onClick: backToList }} title="Кто выбил?" />
        <StepsBar current="killer" />

        <div className="tma-card">
          <span className="tma-hint">Вылетает</span>
          <span className="tma-danger-text text-[20px] font-bold">{outPlayer.name}</span>
        </div>

        <label className="tma-search">
          <Search size={18} />
          <input
            aria-label="Поиск игрока"
            placeholder="Поиск по нику"
            type="search"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>

        <div className="tma-card tma-card--flush">
          <div className="tma-card__head">
            <span>Финальный стол</span>
            <span className="tma-card__head-meta">{candidates.length}</span>
          </div>
          {candidates.map((player) => (
            <button
              key={player.id}
              className="tma-row"
              type="button"
              onClick={() => {
                setKillerId(player.id);
                setStep("done");
              }}
            >
              <span className="tma-row__body">
                <span className="tma-row__title">{player.name}</span>
              </span>
            </button>
          ))}
          <button
            className="tma-row"
            type="button"
            onClick={() => {
              setKillerId(null);
              setStep("done");
            }}
          >
            <span className="tma-row__body">
              <span className="tma-row__title">Никто не выбил</span>
              <span className="tma-row__sub">Записать вылет без выбившего</span>
            </span>
            <UserX className="tma-muted" size={18} />
          </button>
          {candidates.length === 0 && query ? <div className="tma-empty">Никого не нашли</div> : null}
        </div>
      </div>
    );
  }

  if (step === "done" && outPlayer) {
    return (
      <div className="tma-screen">
        <ScreenHeader
          back={{ disabled: busy, label: "Отмена", onClick: backToList }}
          title="Итог вылета"
        />
        <StepsBar current="done" />

        <h2 className="px-1 text-[22px] font-bold">Всё верно?</h2>

        <div className="tma-card">
          <div className="flex items-center justify-between">
            <span className="tma-hint">Выбывает</span>
            <span className="tma-badge">Место #{stillIn.length}</span>
          </div>
          <div className="tma-danger-text text-[22px] font-bold">{outPlayer.name}</div>
          <div className="tma-divider" />
          <span className="tma-hint">Выбил</span>
          <div className="text-lg font-bold">{killerId ? nameOf.get(killerId) : "Никто"}</div>
        </div>

        <p className="tma-hint tma-hint--pad">
          Отменить вылет можно сразу после записи — внизу списка вылетов.
        </p>

        <div className="tma-cta-bar">
          <button
            className="tma-btn tma-btn--danger tma-btn--big"
            disabled={busy}
            type="button"
            onClick={async () => {
              if (await send({ knockedOutBy: killerId, playerId: outPlayer.id, type: "eliminate" })) backToList();
            }}
          >
            {busy ? "Сохраняем..." : "Подтвердить выбывание"}
          </button>
        </div>
      </div>
    );
  }

  const query = search.trim().toLowerCase();
  const listed = stillIn.filter((player) => !query || player.name.toLowerCase().includes(query));

  return (
    <div className="tma-screen">
      <ScreenHeader title="Кто вылетел?" />

      <label className="tma-search">
        <Search size={18} />
        <input
          aria-label="Поиск игрока"
          placeholder="Поиск по нику"
          type="search"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
        />
      </label>

      {view.champion ? (
        <div className="tma-note tma-note--green">
          <span>
            Чемпион финала — <b>{view.champion.name}</b>
          </span>
        </div>
      ) : (
        <div className="tma-card tma-card--flush">
          <div className="tma-card__head">
            <span>Финальный стол</span>
            <span className="tma-card__head-meta">{stillIn.length} игр.</span>
          </div>
          {listed.map((player) => (
            <button
              key={player.id}
              className="tma-row"
              disabled={busy}
              type="button"
              onClick={() => {
                setOutId(player.id);
                setSearch("");
                setStep("killer");
              }}
            >
              <span className="tma-row__body">
                <span className="tma-row__title">{player.name}</span>
                {player.addon ? <span className="tma-row__sub">аддон</span> : null}
              </span>
              <Skull className="tma-danger-text" size={18} />
            </button>
          ))}
          {listed.length === 0 ? (
            <div className="tma-empty">{query ? "Никого не нашли" : "Все выбыли"}</div>
          ) : null}
        </div>
      )}

      {out.length > 0 ? (
        <>
          <SectionLabel meta={`${out.length}`} title="Выбыли" />
          <div className="tma-card tma-card--flush">
            {out.map((player) => (
              <div key={player.id} className="tma-row">
                <span className="tma-row__body">
                  <span className="tma-row__title">
                    {player.finishPlace} место · {player.name}
                  </span>
                  <span className="tma-row__sub">
                    {player.knockedOutBy ? `выбил ${nameOf.get(player.knockedOutBy) ?? "?"}` : "без выбившего"}
                  </span>
                </span>
              </div>
            ))}
          </div>
        </>
      ) : null}

      {latest ? (
        <div className="tma-cta-bar">
          <div className="tma-undo">
            <span className="tma-undo__text">
              Последний вылет: <b>{latest.name}</b>
            </span>
            <button
              aria-label="Отменить последнее выбывание"
              disabled={busy}
              type="button"
              onClick={() => void send({ type: "undo-elimination" })}
            >
              <Undo2 className="mr-1 inline" size={16} />
              Отменить
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
