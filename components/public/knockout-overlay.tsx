"use client";

import { useEffect, useRef, useState } from "react";
import { MysteryCard, MYSTERY_CARD_SECONDS } from "@/components/public/mystery-card";
import type { MysteryReveal } from "@/lib/mystery/screen";
import { PointsBubbleOverlay } from "@/components/public/points-bubble-overlay";
import { toOwnOriginMediaUrl } from "@/lib/media/own-origin-url";
import {
  describeKnockoutOutcome,
  selectKnockoutsToPlay,
  KNOCKOUT_BANNER_SECONDS,
  type KnockoutBanner,
  type KnockoutFace,
} from "@/lib/knockouts/banner";

const POINTS_BUBBLE_SECONDS = 6;
const pointsFormat = new Intl.NumberFormat("ru-RU", { signDisplay: "always" });
const pointsPlural = new Intl.PluralRules("ru-RU");
const pointsLabels = { one: "очко", few: "очка", many: "очков", other: "очка", zero: "очков", two: "очка" };

type Announcement =
  | { banner: KnockoutBanner; kind: "knockout" | "points-bubble" }
  | { banner: KnockoutBanner; kind: "card"; prize: MysteryReveal; index: number };

function Face({ face }: { face: KnockoutFace }) {
  const src = toOwnOriginMediaUrl(face.avatarUrl ?? undefined);

  return (
    <span className="public-knockout__face">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img alt="" className="public-knockout__avatar" src={src} />
      ) : (
        <span className="public-knockout__avatar public-knockout__avatar--letter">
          {face.name.trim().slice(0, 1).toUpperCase() || "?"}
        </span>
      )}
      <strong className="public-knockout__name">{face.name}</strong>
    </span>
  );
}

/**
 * The hall's announcement that somebody is out.
 *
 * Over the whole board for a few seconds, like the break notice: the room is looking at
 * the tables, not at the screen, and a line of text in a corner would be read by nobody.
 *
 * Knockouts are played one at a time, in the order they happened. Two players going out
 * between one refresh and the next each get their own turn — on the final table that is
 * the difference between the room hearing one name and hearing both.
 */
export function KnockoutOverlay({ banners, suspended = false }: { banners: KnockoutBanner[]; suspended?: boolean }) {
  const [queue, setQueue] = useState<Announcement[]>([]);
  // Everything the room has already watched. A refresh hands over the same few banners
  // again — the club keeps the last of them — and without this they would loop.
  const shown = useRef<Set<string>>(new Set());

  useEffect(() => {
    const fresh = selectKnockoutsToPlay(banners, shown.current);
    if (fresh.length === 0) return;

    const announcements: Announcement[] = [];
    for (const banner of fresh) {
      shown.current.add(banner.id);
      announcements.push({ banner, kind: "knockout" });
      banner.mysteryCards?.forEach((prize, index) => {
        announcements.push({ banner, kind: "card", prize, index });
      });
      if (banner.pointsBubblePlaces) announcements.push({ banner, kind: "points-bubble" });
    }
    setQueue((waiting) => [...waiting, ...announcements]);
  }, [banners]);

  const current = queue[0] ?? null;

  useEffect(() => {
    if (!current || suspended) return;

    const duration = current.kind === "card" ? MYSTERY_CARD_SECONDS
      : current.kind === "points-bubble" ? POINTS_BUBBLE_SECONDS : KNOCKOUT_BANNER_SECONDS;
    const timer = window.setTimeout(
      () => setQueue((waiting) => waiting.slice(1)),
      duration * 1000,
    );

    return () => window.clearTimeout(timer);
  }, [current, suspended]);

  if (!current || suspended) return null;

  const { banner } = current;
  if (current.kind === "card") {
    return <MysteryCard key={`${banner.id}-${current.index}`} prize={current.prize} />;
  }
  if (current.kind === "points-bubble" && banner.pointsBubblePlaces) {
    return <PointsBubbleOverlay key={banner.id} places={banner.pointsBubblePlaces} />;
  }

  const { place, placePoints, reentry } = banner;
  return (
    <div className="public-knockout-overlay" key={banner.id} role="status">
      <span className="public-knockout__line">
        {banner.killers.length > 0 && (
          <>
            {banner.killers.map((killer) => (
              <Face face={killer} key={killer.name} />
            ))}
            <em className="public-knockout__verb">
              {banner.killers.length > 1 ? "выбили" : "выбил"}
            </em>
          </>
        )}
        <Face face={banner.player} />
      </span>
      <div className="public-knockout__result">
        <span className="public-knockout__outcome">{describeKnockoutOutcome(banner)}</span>
        {place && !reentry && typeof placePoints === "number" && Number.isFinite(placePoints) && placePoints > 0 ? (
          <span className="public-knockout__points">
            {pointsFormat.format(placePoints)} {pointsLabels[pointsPlural.select(placePoints)]}
          </span>
        ) : null}
      </div>
    </div>
  );
}
