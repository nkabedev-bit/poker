"use client";

import Link from "next/link";
import { useState } from "react";
import { CalendarPlus, Eye, EyeOff, Pencil, Trash2, Users } from "lucide-react";
import {
  deleteTournamentEvent,
  deleteTournamentEventTemplate,
  releaseEventTicket,
  reserveEventTicket,
  toggleTournamentEventPublished,
  saveTournamentEvent,
  saveTournamentEventTemplate,
} from "@/app/admin/events/actions";
import { SubmitButton } from "@/components/admin/submit-button";
import type { EventSignupWithPlayer } from "@/lib/events/store";
import { utcISOToMoscowLocal } from "@/lib/client-bot/schedule-time";
import type { EventTemplate } from "@/lib/events/templates";
import type { GameTemplate } from "@/lib/games/templates";
import { lateEntryStageOptions, DEFAULT_LATE_ENTRY_STAGE, type LateEntryStageOption } from "@/lib/events/late-entry";
import { LateEntryField } from "@/components/admin/late-entry-field";
import {
  formatEventDayLabel,
  formatEventTimeLabel,
  type TournamentEvent,
} from "@/lib/events/types";
import { describeAnnouncedSeats } from "@/lib/events/seats";
import { formatSignupOpensPill, INVITE_ONLY_PILL } from "@/lib/events/signup-gates";
import type { Reservation } from "@/lib/events/reservations";

// The club's standing prices; an admin can still change them per tournament.
const DEFAULT_BUY_IN = "1250";
const DEFAULT_DUO_BUY_IN = "2000";

const EMPTY_DRAFT = {
  gameTemplate: "",
  badge: "",
  buyIn: DEFAULT_BUY_IN,
  duoBuyIn: DEFAULT_DUO_BUY_IN,
  featuresText: "",
  freeEntryForWomen: false,
  freePassExcluded: false,
  inviteOnly: false,
  id: "",
  isPublished: false,
  lateEntryStage: DEFAULT_LATE_ENTRY_STAGE,
  lateEntryUntil: "",
  maxDuoTickets: "",
  maxPlayers: "",
  posterUrl: "",
  publishAt: "",
  rulesText: "",
  seasonTopExcluded: "",
  signupOpensAt: "",
  startingStack: "",
  startsAt: "",
  title: "",
  venueAddress: "",
};

type Draft = typeof EMPTY_DRAFT;


function toDraft(event: TournamentEvent, publishAt?: string): Draft {
  return {
    gameTemplate: event.gameTemplateId ?? "",
    badge: event.badge ?? "",
    buyIn: event.buyIn ? String(event.buyIn) : "",
    duoBuyIn: event.duoBuyIn ? String(event.duoBuyIn) : "",
    featuresText: event.featuresText,
    freeEntryForWomen: event.freeEntryForWomen,
    freePassExcluded: event.freePassExcluded,
    inviteOnly: event.inviteOnly,
    id: event.id,
    isPublished: event.isPublished,
    lateEntryStage: event.lateEntryStage ?? (event.lateEntryUntil ? "legacy" : ""),
    lateEntryUntil: event.lateEntryUntil ? utcISOToMoscowLocal(event.lateEntryUntil) : "",
    maxDuoTickets: event.maxDuoTickets ? String(event.maxDuoTickets) : "",
    maxPlayers: event.maxPlayers ? String(event.maxPlayers) : "",
    posterUrl: event.posterUrl ?? "",
    publishAt: publishAt ? utcISOToMoscowLocal(publishAt) : "",
    rulesText: event.rulesText,
    seasonTopExcluded: event.seasonTopExcluded ? String(event.seasonTopExcluded) : "",
    signupOpensAt: event.signupOpensAt ? utcISOToMoscowLocal(event.signupOpensAt) : "",
    startingStack: event.startingStack ? String(event.startingStack) : "",
    startsAt: utcISOToMoscowLocal(event.startsAt),
    title: event.title,
    venueAddress: event.venueAddress,
  };
}

export type EventsNotice = { kind: "error" | "saved"; text: string };

export function EventsManager({
  events,
  lateEntryOptions = [],
  notice = null,
  publishTimes = {},
  reservations = {},
  selectedEventId,
  signupCounts,
  signups,
  gameTemplates = [],
  templates = [],
}: {
  events: TournamentEvent[];
  lateEntryOptions?: LateEntryStageOption[];
  /** What the last save had to say, if anything. */
  notice?: EventsNotice | null;
  /** When the scheduled drafts go up by themselves, by poster. */
  publishTimes?: Record<string, string>;
  /** Tickets the club is holding, by poster. */
  reservations?: Record<string, Reservation[]>;
  selectedEventId: string | null;
  signupCounts: Record<string, number>;
  signups: EventSignupWithPlayer[];
  gameTemplates?: GameTemplate[];
  templates?: EventTemplate[];
}) {
  const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
  const linked = events.find(e => e.id === draft.id)?.gameTemplateId;
  const game = gameTemplates.find(t => t.id === draft.gameTemplate)?.config;
  const gameOptions = game ? lateEntryStageOptions(game.levels.map(l => ({
    smallBlind: l.small_blind, bigBlind: l.big_blind, isBreak: l.is_break,
    durationSeconds: l.duration_seconds, breakDurationSeconds: l.break_duration_seconds,
  }))) : lateEntryOptions;
  const [templateName, setTemplateName] = useState("");

  const update = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));

  /**
   * Fills the form from a saved poster. The date is left alone — it is the one thing
   * that changes from week to week, and it is what the admin came here to type.
   */
  const applyTemplate = (templateId: string) => {
    const template = templates.find((item) => item.id === templateId);
    if (!template) return;

    setDraft((current) => ({
      ...current,
      badge: template.badge ?? "",
      buyIn: template.buyIn ? String(template.buyIn) : "",
      duoBuyIn: template.duoBuyIn ? String(template.duoBuyIn) : "",
      featuresText: template.featuresText,
      lateEntryStage: template.lateEntryStage ?? (template.lateEntryMinutes ? DEFAULT_LATE_ENTRY_STAGE : ""),
      lateEntryUntil: "",
      maxDuoTickets: template.maxDuoTickets ? String(template.maxDuoTickets) : "",
      maxPlayers: template.maxPlayers ? String(template.maxPlayers) : "",
      posterUrl: template.posterUrl ?? "",
      rulesText: template.rulesText,
      startingStack: template.startingStack ? String(template.startingStack) : "",
      title: template.title,
      venueAddress: template.venueAddress,
    }));
    setTemplateName(template.name);
  };

  return (
    <div className="settings-stack">
      {notice ? (
        <p
          className="poker-panel"
          role={notice.kind === "error" ? "alert" : "status"}
          style={{
            borderColor: notice.kind === "error" ? "var(--color-danger, #c8163f)" : undefined,
            margin: 0,
            padding: "14px 18px",
          }}
        >
          {notice.kind === "error" ? `Не сохранилось: ${notice.text}` : notice.text}
        </p>
      ) : null}

      <form action={saveTournamentEvent} className="poker-panel">
        <div className="panel-heading">
          <div>
            <h2>{draft.id ? "Правка афиши" : "Новая афиша"}</h2>
            <p className="muted">
              Турнир появится в приложении игроков — там на него можно записаться.
            </p>
          </div>
          {draft.id ? (
            <button className="ghost-button" type="button" onClick={() => setDraft(EMPTY_DRAFT)}>
              <CalendarPlus size={16} /> Создать новую
            </button>
          ) : null}
        </div>

        {linked ? <p className="muted">У этой афиши есть отдельная игра. Изменения шаблона на неё не влияют.</p> :
          gameTemplates.length > 0 && <label>Создать игру из шаблона
            <select name="gameTemplate" value={draft.gameTemplate} onChange={e => {
              const gameTemplate = e.target.value;
              const c = gameTemplates.find(t => t.id === gameTemplate)?.config;
              if (!c) return update({ gameTemplate: "" });
              const p = c.poster;
              update({
                gameTemplate, title: p?.title || c.title, startingStack: String(c.stack),
                buyIn: String(c.settings.buyIn), duoBuyIn: p && p.duoBuyIn == null ? "" : String(c.settings.duoBuyIn),
                maxPlayers: String(p?.maxPlayers ?? c.settings.tablesCount * c.settings.maxPlayersPerTable),
                maxDuoTickets: String(p?.maxDuoTickets ?? ""), lateEntryStage: p?.lateEntryStage ?? "",
                lateEntryUntil: "", freeEntryForWomen: !!p?.freeEntryForWomen, freePassExcluded: !!p?.freePassExcluded,
                inviteOnly: !!p?.inviteOnly, seasonTopExcluded: String(p?.seasonTopExcluded ?? ""),
                rulesText: p?.rulesText ?? "", featuresText: p?.featuresText ?? "", venueAddress: p?.venueAddress ?? "",
                badge: p?.badge ?? "", posterUrl: p?.posterUrl ?? "",
              });
            }}>
              <option value="">Только афиша</option>
              {gameTemplates.map(t => <option value={t.id} key={t.id}>{t.name}</option>)}
            </select>
            {game && <span className="field-help">Отдельный таймер · {game.settings.tablesCount} стол. · {game.levels.length} этапов. Цену и стек можно изменить ниже.</span>}
          </label>}
        <input name="id" type="hidden" value={draft.id} />
        <input name="posterUrl" type="hidden" value={draft.posterUrl} />

        <div className="events-form-row">
          <label>
            Шаблон
            <select
              value=""
              onChange={(event) => applyTemplate(event.target.value)}
            >
              <option value="">
                {templates.length > 0 ? "Выбрать сохранённый…" : "Шаблонов пока нет"}
              </option>
              {templates.map((template) => (
                <option key={template.id} value={template.id}>
                  {template.name}
                </option>
              ))}
            </select>
            <span className="field-help">
              Подставит всё, кроме даты и времени — их укажите ниже.
            </span>
          </label>
          <label>
            Сохранить как шаблон
            <input
              name="templateName"
              maxLength={48}
              placeholder="Четверговый"
              value={templateName}
              onChange={(event) => setTemplateName(event.target.value)}
            />
            <span className="field-help">
              Имя уже сохранённого шаблона перезапишет его.
            </span>
          </label>
        </div>

        <label>
          Название
          <input
            name="title"
            maxLength={80}
            placeholder="ONE SHOT KNOCKOUT"
            required
            value={draft.title}
            onChange={(event) => update({ title: event.target.value })}
          />
        </label>

        <label>
          Плашка
          <input
            name="badge"
            maxLength={40}
            placeholder="Новый формат!"
            value={draft.badge}
            onChange={(event) => update({ badge: event.target.value })}
          />
          <span className="field-help">Небольшая метка на афише. Можно оставить пустой.</span>
        </label>

        <div className="events-form-row">
          <label>
            Начало (МСК)
            <input
              name="startsAt"
              required
              type="datetime-local"
              value={draft.startsAt}
              onChange={(event) => update({ startsAt: event.target.value })}
            />
          </label>
          <label>
            Поздняя регистрация
            <LateEntryField
              legacyUntil={draft.lateEntryUntil}
              onChange={(lateEntryStage) => update({ lateEntryStage })}
              options={gameOptions}
              stage={draft.lateEntryStage}
              startsAt={draft.startsAt}
            />
          </label>
        </div>

        <div className="events-form-row">
          <label>
            Обычных мест
            <input
              name="maxPlayers"
              inputMode="numeric"
              placeholder="20"
              value={draft.maxPlayers}
              onChange={(event) => update({ maxPlayers: event.target.value })}
            />
          </label>
          <label>
            Билетов 1+1
            <input
              name="maxDuoTickets"
              inputMode="numeric"
              placeholder="1"
              value={draft.maxDuoTickets}
              onChange={(event) => update({ maxDuoTickets: event.target.value })}
            />
          </label>
          <label>
            Обычный билет, ₽
            <input
              name="buyIn"
              inputMode="numeric"
              value={draft.buyIn}
              onChange={(event) => update({ buyIn: event.target.value })}
            />
          </label>
          <label>
            Билет 1+1, ₽ за двоих
            <input
              name="duoBuyIn"
              inputMode="numeric"
              value={draft.duoBuyIn}
              onChange={(event) => update({ duoBuyIn: event.target.value })}
            />
          </label>
          <label>
            Стартовый стек
            <input
              name="startingStack"
              inputMode="numeric"
              placeholder="120000"
              value={draft.startingStack}
              onChange={(event) => update({ startingStack: event.target.value })}
            />
          </label>
        </div>
        <p className="muted">{describeAnnouncedSeats({
            duoTickets: Number(draft.maxDuoTickets) || 0,
            regular: Number(draft.maxPlayers) || 0,
          })}</p>

        <label className="checkbox-field">
          <input
            aria-describedby="invite-only-help"
            checked={draft.inviteOnly}
            name="inviteOnly"
            type="checkbox"
            value="yes"
            onChange={(event) => update({ inviteOnly: event.target.checked })}
          />
          Закрытая афиша
        </label>
        <p className="field-help" id="invite-only-help">
          После публикации афишу увидят все игроки. Участие по приглашению.
        </p>

        {/* A satellite: the poster goes up ahead of time, sign-ups open at a set hour, and
            the players who reach the final on points cannot take a seat. */}
        <div className="events-form-row">
          <label>
            Запись откроется (МСК)
            <input
              name="signupOpensAt"
              type="datetime-local"
              value={draft.signupOpensAt}
              onChange={(event) => update({ signupOpensAt: event.target.value })}
            />
            <span className="field-help">
              {draft.signupOpensAt
                ? "До этого времени афиша видна, но записаться и встать в лист ожидания нельзя."
                : "Пусто — запись откроется сразу с публикацией."}
            </span>
          </label>
          <label>
            Закрыть для топа рейтинга
            <input
              name="seasonTopExcluded"
              inputMode="numeric"
              placeholder="Для всех"
              value={draft.seasonTopExcluded}
              onChange={(event) => update({ seasonTopExcluded: event.target.value.replace(/\D/g, "") })}
            />
            <span className="field-help">
              {draft.seasonTopExcluded
                ? `Игроки с 1-го по ${draft.seasonTopExcluded}-е место рейтинга сезона не смогут записаться.`
                : "Например, 9 для сателлита к финалу. Пусто — запись для всех."}
            </span>
          </label>
        </div>

        <label className="checkbox-field">
          <input
            checked={draft.freeEntryForWomen}
            name="freeEntryForWomen"
            type="checkbox"
            value="yes"
            onChange={(event) => update({ freeEntryForWomen: event.target.checked })}
          />
          Вход для девушек — бесплатно
        </label>

        {/* A side event at a set price: money only, no free pass. */}
        <label className="checkbox-field">
          <input
            checked={draft.freePassExcluded}
            name="freePassExcluded"
            type="checkbox"
            value="yes"
            onChange={(event) => update({ freePassExcluded: event.target.checked })}
          />
          Без проходок — записаться можно только за деньги
        </label>

        <label>
          Адрес
          <input
            name="venueAddress"
            maxLength={200}
            placeholder="Москва, Большая Новодмитровская улица, 36с13"
            value={draft.venueAddress}
            onChange={(event) => update({ venueAddress: event.target.value })}
          />
        </label>

        <label>
          Общие правила
          <textarea
            name="rulesText"
            maxLength={2000}
            placeholder="Один шанс доказать своё превосходство!"
            rows={3}
            value={draft.rulesText}
            onChange={(event) => update({ rulesText: event.target.value })}
          />
        </label>

        <label>
          Особенности
          <textarea
            name="featuresText"
            maxLength={4000}
            placeholder={"Без re-entry, без аддонов\nФишка за выбивание +50 очков"}
            rows={6}
            value={draft.featuresText}
            onChange={(event) => update({ featuresText: event.target.value })}
          />
          <span className="field-help">Каждая строка выводится отдельным пунктом.</span>
        </label>

        <label>
          Афиша
          <input accept="image/*" name="poster" type="file" />
          <span className="field-help">
            {draft.posterUrl ? "Уже загружена — новый файл заменит её." : "PNG или JPG до 5 МБ."}
          </span>
          {/* Applying a template brings its picture along, and without this the form
              gave no sign of it. */}
          {draft.posterUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              alt="Афиша турнира"
              className="event-poster-preview"
              src={draft.posterUrl}
            />
          ) : null}
        </label>

        {/* Somebody writes days ahead asking for a seat. The ticket is held here, and
            the player hears about it the moment the poster goes up. */}
        <fieldset className="events-reserved">
          <legend>{draft.inviteOnly ? "Приглашения" : "Отложенные билеты"}</legend>

          {draft.id ? (
            <>
              {(reservations[draft.id] ?? []).length > 0 ? (
                <ul className="events-reserved-list">
                  {(reservations[draft.id] ?? []).map((held) => (
                    <li key={held.id}>
                      <span>
                        <strong>{held.nickname}</strong>
                        {held.ticketType === "duo" ? " · 1+1" : " · обычный"}
                        {held.notified ? " · оповещён" : " · ждёт публикации"}
                      </span>
                      <SubmitButton
                        className="ghost-button"
                        formAction={releaseEventTicket}
                        name="reservationId"
                        pendingText="Снимаем..."
                        value={held.id}
                      >
                        Снять
                      </SubmitButton>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted">Пока никому не отложено.</p>
              )}

              <div className="events-reserved-add">
                <input
                  autoComplete="off"
                  name="reservedNickname"
                  placeholder="Ник резидента"
                  type="text"
                />
                <select defaultValue="regular" name="reservedTicket">
                  <option value="regular">Обычный</option>
                  <option value="duo">1+1</option>
                </select>
                <SubmitButton
                  className="ghost-button"
                  formAction={reserveEventTicket}
                  pendingText="Откладываем..."
                >
                  {draft.inviteOnly ? "Пригласить" : "Отложить билет"}
                </SubmitButton>
              </div>
              <p className="muted">
                У игрока должен быть аккаунт. {draft.inviteOnly && draft.isPublished
                  ? "После приглашения игрок сможет подтвердить участие."
                  : "Сообщение уйдёт после публикации афиши."}
              </p>
            </>
          ) : (
            <p className="muted">Сохраните афишу — и сможете откладывать билеты.</p>
          )}
        </fieldset>

        <label className="checkbox-field">
          <input
            checked={draft.isPublished}
            name="isPublished"
            type="checkbox"
            value="yes"
            onChange={(event) => update({ isPublished: event.target.checked })}
          />
          Показывать игрокам
        </label>

        {/* A draft can go up by itself at a set time; a poster already up has nothing
            left to wait for. */}
        {!draft.isPublished ? (
          <label>
            Время публикации афиши (МСК)
            <input
              name="publishAt"
              type="datetime-local"
              value={draft.publishAt}
              onChange={(event) => update({ publishAt: event.target.value })}
            />
            <span className="field-help">
              {draft.publishAt
                ? "Афиша сама появится у игроков в это время — с задержкой до 5 минут."
                : "Оставьте пустым, чтобы опубликовать вручную."}
            </span>
            {draft.publishAt ? (
              <button
                className="ghost-button"
                type="button"
                onClick={() => update({ publishAt: "" })}
              >
                Убрать время публикации
              </button>
            ) : null}
          </label>
        ) : null}

        <div className="qr-actions">
          <SubmitButton className="gold-button" pendingText="Сохраняем...">
            {draft.id ? "Сохранить афишу" : "Создать афишу"}
          </SubmitButton>
          <SubmitButton
            className="ghost-button"
            formAction={saveTournamentEventTemplate}
            pendingText="Сохраняем шаблон..."
          >
            Сохранить как шаблон
          </SubmitButton>
        </div>
      </form>

      {templates.length > 0 ? (
        <section className="poker-panel">
          <div className="panel-heading">
            <div>
              <h2>Шаблоны афиш ({templates.length})</h2>
              <p className="muted">
                Выберите шаблон в форме выше — подставится всё, кроме даты и времени.
              </p>
            </div>
          </div>

          <ul className="event-template-list">
            {templates.map((template) => (
              <li key={template.id}>
                <button type="button" onClick={() => applyTemplate(template.id)}>
                  <strong>{template.name}</strong>
                  <span className="muted">{template.title}</span>
                </button>
                <form action={deleteTournamentEventTemplate}>
                  <input name="templateId" type="hidden" value={template.id} />
                  <SubmitButton className="ghost-button" pendingText="...">
                    <Trash2 size={15} />
                  </SubmitButton>
                </form>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="poker-panel">
        <div className="panel-heading">
          <div>
            <h2>Афиши ({events.length})</h2>
            <p className="muted">Ближайшие сверху. Цифра — сколько человек записалось.</p>
          </div>
        </div>

        {events.length === 0 ? (
          <p className="muted">Пока ни одной афиши. Создайте первую в форме выше.</p>
        ) : (
          <div className="admin-table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Турнир</th>
                  <th>Когда</th>
                  <th>Записалось</th>
                  <th>Статус</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {events.map((event) => (
                  <tr key={event.id}>
                    <td>
                      <strong>{event.title}</strong>
                      {event.gameTemplateId && <a className="ghost-button" href={`/admin/timer?game=${event.id}`}>Открыть игру</a>}
                      {event.badge ? <span className="muted"> · {event.badge}</span> : null}
                      {event.inviteOnly ? <span className="muted"> · {INVITE_ONLY_PILL}</span> : null}
                      {!event.inviteOnly && event.signupOpensAt ? (
                        <span className="muted"> · {formatSignupOpensPill(event.signupOpensAt)}</span>
                      ) : null}
                      {!event.inviteOnly && event.seasonTopExcluded ? (
                        <span className="muted"> · без топ-{event.seasonTopExcluded} рейтинга</span>
                      ) : null}
                      {event.freePassExcluded ? <span className="muted"> · без проходок</span> : null}
                      {event.freeEntryForWomen ? <span className="muted"> · девушкам вход бесплатный</span> : null}
                    </td>
                    <td>
                      {formatEventDayLabel(event.startsAt)}, {formatEventTimeLabel(event.startsAt)}
                    </td>
                    <td>
                      <Link href={`/admin/events?event=${event.id}`}>
                        <Users size={14} /> {signupCounts[event.id] ?? 0}
                        {event.maxPlayers ? ` / ${event.maxPlayers}` : ""}
                      </Link>
                    </td>
                    <td>
                      {event.isPublished
                        ? "Опубликована"
                        : publishTimes[event.id]
                          ? `Черновик · выйдет ${formatEventDayLabel(publishTimes[event.id])}, ${formatEventTimeLabel(publishTimes[event.id])}`
                          : "Черновик"}
                    </td>
                    <td className="events-row-actions">
                      <button
                        className="ghost-button"
                        type="button"
                        onClick={() => setDraft(toDraft(event, publishTimes[event.id]))}
                      >
                        <Pencil size={14} /> Правка
                      </button>
                      {/* A week of tournaments is laid out at once and published one
                          after another; opening each poster to flip one field is the
                          slow way round. */}
                      <form action={toggleTournamentEventPublished}>
                        <input name="id" type="hidden" value={event.id} />
                        <input
                          name="publish"
                          type="hidden"
                          value={event.isPublished ? "no" : "yes"}
                        />
                        <SubmitButton className="ghost-button" pendingText="Сохраняем...">
                          {event.isPublished ? (
                            <>
                              <EyeOff size={14} /> Снять
                            </>
                          ) : (
                            <>
                              <Eye size={14} /> Опубликовать
                            </>
                          )}
                        </SubmitButton>
                      </form>
                      <form action={deleteTournamentEvent}>
                        <input name="id" type="hidden" value={event.id} />
                        <SubmitButton className="ghost-button" pendingText="Удаляем...">
                          <Trash2 size={14} /> Удалить
                        </SubmitButton>
                      </form>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {selectedEventId ? (
        <section className="poker-panel">
          <div className="panel-heading">
            <div>
              <h2>
                Записались (
                {signups.filter((signup) => signup.status !== "no_show").length})
              </h2>
              <p className="muted">
                Заявки на выбранный турнир. Посадить за стол можно в админ-боте.
              </p>
            </div>
            <Link className="ghost-button" href="/admin/events">
              Скрыть
            </Link>
          </div>

          {signups.length === 0 ? (
            <p className="muted">Пока никто не записался.</p>
          ) : (
            <ol className="events-signups">
              {signups.map((signup, index) => (
                <li key={signup.id}>
                  <span className="muted">{index + 1}.</span>{" "}
                  <strong>{signup.displayName ?? "Без никнейма"}</strong>
                  {signup.username ? <span className="muted"> @{signup.username}</span> : null}
                  {signup.status === "seated" ? <span className="muted"> · за столом</span> : null}
                  {signup.status === "reserved" ? (
                    <span className="muted"> · билет отложен, не подтвердил</span>
                  ) : null}
                  {signup.status === "no_show" ? (
                    <span className="muted"> · не пришёл, место отдано</span>
                  ) : null}
                </li>
              ))}
            </ol>
          )}
        </section>
      ) : null}
    </div>
  );
}
