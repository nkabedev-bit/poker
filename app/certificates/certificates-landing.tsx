"use client";

import { useState } from "react";
import { ArrowUpRight, Spade } from "lucide-react";
import { CLUB_FONT_CLASSES } from "@/app/client/fonts";
import { CLUB_RULES_URL } from "@/lib/client/club-rules";
import {
  buildTelegramOrderUrl, CERTIFICATE_TIERS, CLUB_VK_GROUP_URL,
  formatRub, pluralizeGames, type CertificateDeliveryFormat,
  type CertificateGamesCount,
} from "@/lib/certificates/data";
import styles from "./landing.module.css";

function GiftCard({ games, name }: { games: CertificateGamesCount; name: string }) {
  return (
    <div className={styles.card} aria-label="Образец сертификата">
      <svg viewBox="-100 -110 200 220" aria-hidden="true">
        {Array.from({ length: 32 }, (_, i) => (
          <path key={i} transform={`rotate(${i * 1.15 - 20}) scale(${1 - i * .019})`}
            d="M0 -104 C-18 -69 -95 -34 -95 16 C-95 67 -34 81 -9 43 Q-10 79 -39 96 H39 Q10 79 9 43 C34 81 95 67 95 16 C95 -34 18 -69 0 -104Z" />
        ))}
      </svg>
      <strong>♠ MAJESTIC</strong>
      <div>Подарочный<br/>сертификат</div>
      <footer><span>{name.trim()}</span><b>{pluralizeGames(games)}</b></footer>
    </div>
  );
}

export function CertificatesLanding() {
  const [games, setGames] = useState<CertificateGamesCount>(1);
  const [format, setFormat] = useState<CertificateDeliveryFormat>("digital");
  const [recipientName, setName] = useState("");
  return (
    <main className={`${CLUB_FONT_CLASSES} ${styles.page}`}>
      <header className={styles.bar}>
        <strong><Spade fill="currentColor" size={23}/> MAJESTIC</strong>
        <span>Петрозаводск, 18+</span>
      </header>
      <div className={styles.content}>
        <section>
          <h1>Подарочный сертификат на покер</h1>
          <p>Спортивный покер без денежных ставок. Новичкам объясним правила перед игрой.</p>
        </section>
        <GiftCard games={games} name={recipientName}/>
        <section className={styles.order}>
          <fieldset>
            <legend>Количество игр</legend>
            <div className={styles.options}>
              {CERTIFICATE_TIERS.map(tier => (
                <button key={tier.games} aria-pressed={games === tier.games} onClick={() => setGames(tier.games)}>
                  {tier.gamesLabel}<small>{formatRub(tier.priceRub)}</small>
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset>
            <legend>Формат</legend>
            <div className={styles.options}>
              <button aria-pressed={format === "digital"} onClick={() => setFormat("digital")}>Электронный</button>
              <button aria-pressed={format === "printed"} onClick={() => setFormat("printed")}>Печатный</button>
            </div>
            <p aria-live="polite">{format === "digital" ? "Пришлём в чат через 5–15 минут после оплаты." : "Время выдачи в клубе согласуем в чате."}</p>
          </fieldset>
          <label>Имя получателя <span>по желанию</span>
            <input maxLength={36} placeholder="Например, Анне" value={recipientName} onChange={e => setName(e.target.value)}/>
          </label>
          <div className={styles.actions}>
            <a href={buildTelegramOrderUrl({games, format, recipientName})} target="_blank" rel="noopener noreferrer">
              Заказать в Telegram <ArrowUpRight size={19}/>
            </a>
            <a href={CLUB_VK_GROUP_URL} target="_blank" rel="noopener noreferrer">Написать в ВК</a>
          </div>
        </section>
      </div>
      <footer className={styles.bar}>
        <span>Сертификат действует 6 месяцев. Дату игры выбирает получатель.</span>
        <a href={CLUB_RULES_URL}>Правила клуба</a>
      </footer>
    </main>
  );
}
