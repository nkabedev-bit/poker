"use client";

import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import { MODE_RULES_FONT_CLASSES } from "@/components/public/mode-rules-fonts";
import { formatSeatsCount, formatSeatsTaken } from "@/lib/events/seats";
import {
  formatSignupOpensPill,
  isSignupOpen,
} from "@/lib/events/signup-gates";
import { formatEventShortDateLabel, formatEventTimeLabel } from "@/lib/events/types";
import { toOwnOriginMediaUrl } from "@/lib/media/own-origin-url";
import {
  ANNOUNCEMENTS_PER_SLIDE,
  CLUB_CHANNEL_HANDLE,
  CLUB_CHANNEL_URL,
  countAnnouncementRemainingSeats,
  type UpcomingTournamentAnnouncement,
} from "@/lib/timer/upcoming-announcements";

const STAGE_WIDTH = 2000;
const STAGE_HEIGHT = 1125;

type CardAccent = "red" | "violet" | "gold";

type UpcomingAnnouncementsScreenProps = {
  announcements: readonly UpcomingTournamentAnnouncement[];
  breakClock?: string | null;
  channelQrDataUrl?: string | null;
  isFullscreen: boolean;
  now: Date;
  onToggleFullscreen: () => void;
  pageCount: number;
  pageIndex: number;
  primaryLabel: "Правила" | "Чип-каунт";
  signupBotUsername?: string | null;
  signupQrDataUrl?: string | null;
};

/**
 * Full-screen TV slide showcasing upcoming club tournaments from published posters.
 * Shown in 15-second rotation with tonight's rules before start and with chip count
 * during breaks. When fewer than 3 posters are on the slide, fills the remaining space
 * with a Telegram channel QR promo card so players can follow new announcements.
 */
export function UpcomingAnnouncementsScreen({
  announcements,
  breakClock,
  channelQrDataUrl,
  isFullscreen,
  now,
  onToggleFullscreen,
  pageCount,
  pageIndex,
  primaryLabel,
  signupBotUsername,
  signupQrDataUrl,
}: UpcomingAnnouncementsScreenProps) {
  const rootRef = useRef<HTMLDivElement>(null);
  const scale = useStageScale(rootRef);
  const showChannelCard = announcements.length < ANNOUNCEMENTS_PER_SLIDE;
  const headerQrSrc = signupQrDataUrl ?? channelQrDataUrl ?? null;
  const headerQrHandle = signupQrDataUrl && signupBotUsername
    ? `@${signupBotUsername}`
    : CLUB_CHANNEL_HANDLE;
  const headerQrTitle = signupQrDataUrl ? "Запись в Telegram" : "Канал клуба";
  const headerQrNote = signupQrDataUrl
    ? "Наведи камеру, чтобы забронировать место"
    : "Подпишись, чтобы следить за анонсами";

  return (
    <div
      aria-label="Анонсы ближайших турниров"
      className={`upcoming-screen ${MODE_RULES_FONT_CLASSES}`}
      ref={rootRef}
      role="region"
    >
      <div
        className="upcoming-screen__stage"
        style={{ transform: `translate(-50%, -50%) scale(${scale})` }}
      >
        <div className="upcoming-screen__inner">
          <header className="upcoming-screen__header">
            <span className="mode-rules__brand">MAJESTIC</span>
            <span aria-hidden className="mode-rules__header-divider" />
            <span className="mode-rules__eyebrow">
              {breakClock ? "Перерыв · ближайшие турниры" : "Афиша клуба · ближайшие турниры"}
            </span>
            <div className="upcoming-screen__header-right">
              {breakClock ? (
                <span className="upcoming-screen__break-pill">
                  <span className="upcoming-screen__break-label">Перерыв</span>
                  <strong>{breakClock}</strong>
                </span>
              ) : null}
              <span className="mode-rules__tag">
                {pageCount > 1 ? `АФИША ${pageIndex + 1} / ${pageCount}` : "АФИША"}
              </span>
            </div>
          </header>

          <div className="upcoming-screen__top-row">
            <div>
              <div className="upcoming-screen__kicker">
                {announcements.length > 0 ? "Успей занять место за столом" : "Новые турниры скоро появятся"}
              </div>
              <h2 className="upcoming-screen__title">
                {announcements.length > 0 ? "СЛЕДУЮЩИЕ ИГРЫ КЛУБА" : "СЛЕДИ ЗА АНОНСАМИ"}
              </h2>
            </div>

            {!showChannelCard && headerQrSrc ? (
              <div className="upcoming-screen__qr-compact">
                <div className="upcoming-screen__qr-compact-text">
                  <span className="upcoming-screen__qr-compact-kicker">{headerQrTitle}</span>
                  <strong>{headerQrNote}</strong>
                  <span className="upcoming-screen__qr-compact-handle">{headerQrHandle}</span>
                </div>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  alt={`QR-код ${headerQrHandle}`}
                  className="upcoming-screen__qr-compact-img"
                  src={headerQrSrc}
                />
              </div>
            ) : null}
          </div>

          {announcements.length === 0 ? (
            <ChannelPromoHero channelQrDataUrl={channelQrDataUrl} />
          ) : (
            <div
              className={
                announcements.length === 1
                  ? "upcoming-screen__grid upcoming-screen__grid--two"
                  : "upcoming-screen__grid upcoming-screen__grid--three"
              }
            >
              {announcements.map((event, index) => (
                <AnnouncementCard
                  accent={pickCardAccent(event, index)}
                  event={event}
                  key={event.id}
                  now={now}
                />
              ))}
              {showChannelCard ? (
                <ChannelPromoCard channelQrDataUrl={channelQrDataUrl} />
              ) : null}
            </div>
          )}

          <footer className="upcoming-screen__footer">
            <div className="upcoming-screen__footer-note">
              <span aria-hidden className="upcoming-screen__footer-dot" />
              <span>
                Запись и анонсы в Telegram · {CLUB_CHANNEL_HANDLE}
              </span>
            </div>
            <div className="upcoming-screen__indicator" aria-hidden>
              <span>{primaryLabel}</span>
              <span className="upcoming-screen__pip" />
              <span className="upcoming-screen__pip upcoming-screen__pip--active" />
              <span className="upcoming-screen__indicator-current">Афиша</span>
            </div>
          </footer>
        </div>
      </div>

      <button
        aria-label={isFullscreen ? "Выйти из полного экрана" : "Полный экран"}
        className="public-icon-button mode-rules__fullscreen"
        type="button"
        onClick={onToggleFullscreen}
      >
        {isFullscreen ? "⊞" : "⛶"}
      </button>
    </div>
  );
}

function AnnouncementCard({
  accent,
  event,
  now,
}: {
  accent: CardAccent;
  event: UpcomingTournamentAnnouncement;
  now: Date;
}) {
  const dateLabel = `${formatEventShortDateLabel(event.startsAt)} · ${formatEventTimeLabel(event.startsAt)}`;
  const remainingSeats = countAnnouncementRemainingSeats(event);
  const badgeText =
    event.badge ??
    (event.duoBuyIn !== null
      ? "1+1 доступен"
      : event.freeEntryForWomen
        ? "Девушкам FREE"
        : null);

  const buyInLabel = event.buyIn === 0 ? "FREE" : `${event.buyIn.toLocaleString("ru-RU")} ₽`;
  const signupNotOpenYet = Boolean(event.signupOpensAt && !isSignupOpen({ signupOpensAt: event.signupOpensAt }, now));

  let statusText = "Запись открыта";
  let fillRatio: number | null = null;
  let isFull = false;

  if (event.inviteOnly) {
    statusText = "По приглашению";
  } else if (signupNotOpenYet && event.signupOpensAt) {
    statusText = formatSignupOpensPill(event.signupOpensAt);
  } else if (event.announcedSeats !== null && remainingSeats !== null) {
    fillRatio = Math.min(1, Math.max(0, event.takenSeats / Math.max(1, event.announcedSeats)));
    if (remainingSeats > 0) {
      statusText = `Осталось ${formatSeatsCount(remainingSeats)}`;
    } else {
      statusText = "Мест нет · лист ожидания";
      isFull = true;
    }
  }

  return (
    <article className={`upcoming-card upcoming-card--${accent}`}>
      <div className="upcoming-card__poster">
        {event.posterUrl ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img
            alt=""
            className="upcoming-card__poster-img"
            src={toOwnOriginMediaUrl(event.posterUrl)}
          />
        ) : null}
        <div aria-hidden className="upcoming-card__poster-scrim" />

        <div className="upcoming-card__poster-top">
          {badgeText ? <span className="upcoming-card__badge">{badgeText}</span> : <span />}
          <span className="upcoming-card__date">{dateLabel}</span>
        </div>

        <div className="upcoming-card__poster-bottom">
          <div className="upcoming-card__eyebrow">Афиша клуба</div>
          <h3 className="upcoming-card__title">{event.title}</h3>
        </div>
      </div>

      <div className="upcoming-card__body">
        {event.featuresText ? (
          <p className="upcoming-card__features">{event.featuresText}</p>
        ) : (
          <p className="upcoming-card__features upcoming-card__features--muted">
            Подробности и запись доступны в афише Telegram-бота MAJESTIC.
          </p>
        )}

        <div className="upcoming-card__stats">
          <div className="upcoming-card__stat">
            <span className="upcoming-card__stat-label">Вход</span>
            <strong className="upcoming-card__stat-value">{buyInLabel}</strong>
            {event.duoBuyIn !== null ? (
              <span className="upcoming-card__stat-note">
                1+1: {event.duoBuyIn.toLocaleString("ru-RU")} ₽
              </span>
            ) : event.freeEntryForWomen && event.buyIn > 0 ? (
              <span className="upcoming-card__stat-note">Девушкам бесплатно</span>
            ) : null}
          </div>

          {event.startingStack !== null ? (
            <div className="upcoming-card__stat upcoming-card__stat--divider">
              <span className="upcoming-card__stat-label">Стартовый стек</span>
              <strong className="upcoming-card__stat-value">
                {event.startingStack.toLocaleString("ru-RU")}
              </strong>
              <span className="upcoming-card__stat-note">фишек</span>
            </div>
          ) : null}
        </div>

        <div className="upcoming-card__seats">
          <div className="upcoming-card__seats-row">
            <span className={isFull ? "upcoming-card__seats-status upcoming-card__seats-status--full" : "upcoming-card__seats-status"}>
              {statusText}
            </span>
            {event.announcedSeats !== null ? (
              <span className="upcoming-card__seats-count">
                {formatSeatsTaken(event.takenSeats, event.announcedSeats)}
              </span>
            ) : null}
          </div>
          {fillRatio !== null ? (
            <div className="upcoming-card__bar" aria-hidden>
              <div
                className={isFull ? "upcoming-card__bar-fill upcoming-card__bar-fill--full" : "upcoming-card__bar-fill"}
                style={{ width: `${Math.round(fillRatio * 100)}%` }}
              />
            </div>
          ) : null}
        </div>
      </div>
    </article>
  );
}

function ChannelPromoCard({ channelQrDataUrl }: { channelQrDataUrl?: string | null }) {
  return (
    <aside className="upcoming-channel-card" aria-label="Telegram-канал MAJESTIC">
      <div className="upcoming-channel-card__kicker">Telegram-канал</div>
      <h3 className="upcoming-channel-card__title">Следи за анонсами</h3>
      <p className="upcoming-channel-card__text">
        Подписывайся на канал клуба, чтобы первым узнавать о новых турнирах и открытии записи.
      </p>

      {channelQrDataUrl ? (
        <div className="upcoming-channel-card__qr-wrap">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            alt={`QR-код канала ${CLUB_CHANNEL_HANDLE}`}
            className="upcoming-channel-card__qr"
            src={channelQrDataUrl}
          />
        </div>
      ) : null}

      <div className="upcoming-channel-card__handle">{CLUB_CHANNEL_HANDLE}</div>
      <div className="upcoming-channel-card__url">{CLUB_CHANNEL_URL.replace(/^https?:\/\//, "")}</div>
    </aside>
  );
}

function ChannelPromoHero({ channelQrDataUrl }: { channelQrDataUrl?: string | null }) {
  return (
    <section className="upcoming-channel-hero" aria-label="Telegram-канал MAJESTIC">
      <div className="upcoming-channel-hero__content">
        <span className="upcoming-channel-hero__pill">TELEGRAM-КАНАЛ КЛУБА</span>
        <h3 className="upcoming-channel-hero__title">ПОДПИСЫВАЙСЯ НА MAJESTIC</h3>
        <p className="upcoming-channel-hero__text">
          Наведи камеру на QR-код, чтобы следить за расписанием ближайших турниров, анонсами спец-игр и открытием записи.
        </p>
        <div className="upcoming-channel-hero__links">
          <span className="upcoming-channel-hero__handle">{CLUB_CHANNEL_HANDLE}</span>
          <span className="upcoming-channel-hero__url">{CLUB_CHANNEL_URL.replace(/^https?:\/\//, "")}</span>
        </div>
      </div>

      {channelQrDataUrl ? (
        <div className="upcoming-channel-hero__qr-wrap">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img
            alt={`QR-код канала ${CLUB_CHANNEL_HANDLE}`}
            className="upcoming-channel-hero__qr"
            src={channelQrDataUrl}
          />
        </div>
      ) : null}
    </section>
  );
}

function pickCardAccent(event: Pick<UpcomingTournamentAnnouncement, "badge" | "title">, index: number): CardAccent {
  const haystack = `${event.title} ${event.badge ?? ""}`.toLowerCase();
  if (haystack.includes("mystery") || haystack.includes("мистери")) return "violet";
  if (haystack.includes("last chance") || haystack.includes("deep") || haystack.includes("финал")) return "gold";
  if (haystack.includes("bounty") || haystack.includes("progressive") || haystack.includes("phoenix")) return "red";

  const cycle: CardAccent[] = ["red", "violet", "gold"];
  return cycle[index % cycle.length];
}

function useStageScale(rootRef: RefObject<HTMLDivElement | null>) {
  const [scale, setScale] = useState(1);

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;

    function fit() {
      if (!root || !root.clientWidth || !root.clientHeight) return;
      setScale(Math.min(root.clientWidth / STAGE_WIDTH, root.clientHeight / STAGE_HEIGHT));
    }

    fit();
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fit);
    observer?.observe(root);
    window.addEventListener("resize", fit);

    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", fit);
    };
  }, [rootRef]);

  return scale;
}
