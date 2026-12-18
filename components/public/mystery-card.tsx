import { Coins, Gift, Star, Ticket } from "lucide-react";
import { awardDetails, type MysteryReveal } from "@/lib/mystery/screen";
import styles from "./mystery-card.module.css";

export const MYSTERY_CARD_SECONDS = 7;

const symbols = { bigBlinds: Coins, pass: Ticket, points: Star, other: Gift };

// Interlocking petals engraved on both sides of the card.
function Rosette() {
  return (
    <svg aria-hidden className={styles.rosette} viewBox="-110 -110 220 220" fill="none" stroke="currentColor">
      {Array.from({ length: 24 }, (_, i) => (
        <ellipse key={i} rx="42" ry="101" transform={`rotate(${i * 7.5})`} strokeWidth=".7" />
      ))}
      <circle r="69" />
      <circle r="65" strokeDasharray="1 3" strokeWidth="3" />
    </svg>
  );
}

export function MysteryCard({ prize }: { prize: MysteryReveal }) {
  const Icon = symbols[prize.kind];
  const size = prize.label.length <= 6 ? 9 : prize.label.length <= 12 ? 6.2 : prize.label.length <= 22 ? 5 : 3.8;
  return (
    <div className={styles.scene} role="status">
      <div className={styles.rays} />
      <div className={styles.burst} aria-hidden>
        {Array.from({ length: 36 }, (_, i) => (
          <span key={i} style={{ transform: `rotate(${i * 137.5}deg)` }}>
            <i style={{ animationDelay: `${1.5 + (i % 7) * .075}s`, animationDuration: `${2 + (i % 5) * .55}s` }} />
          </span>
        ))}
      </div>
      <div className={styles.title}>Mystery Bounty</div>
      <strong className={styles.winner} style={{ fontSize: `${Math.min(8, 118 / prize.name.length)}em` }}>
        {prize.name}
      </strong>
      <div className={styles.card}>
        <div className={styles.back} aria-hidden>
          <Rosette />
          <span>?</span>
        </div>
        <div className={styles.front}>
          <div className={styles.seal}>
            <Rosette />
            <Icon strokeWidth={1.6} aria-hidden />
          </div>
          <strong className={styles.label} style={{ fontSize: `${size}em` }}>{prize.label}</strong>
          <span className={styles.rule} aria-hidden>♦</span>
          <span className={styles.detail}>{awardDetails(prize)}</span>
        </div>
      </div>
    </div>
  );
}
