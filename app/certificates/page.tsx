import type { Metadata } from "next";
import { CertificatesLanding } from "./certificates-landing";

export const metadata: Metadata = {
  title: "Подарочные сертификаты на покер — MAJESTIC Poker Club Петрозаводск",
  description:
    "Подарочные сертификаты на 1, 3 или 5 игр в клубе спортивного покера MAJESTIC (Петрозаводск). 1 250 ₽ за игру, обучение для новичков, профессиональные дилеры и строго без игры на деньги.",
  openGraph: {
    title: "Подарочные сертификаты MAJESTIC Poker Club · 1 / 3 / 5 игр",
    description:
      "Подарите вечер живого спортивного покера Texas Hold’em в Петрозаводске. Номиналы на 1, 3 и 5 турниров по 1 250 ₽ за игру. Без денежных ставок.",
    images: ["/about-club.jpg"],
    locale: "ru_RU",
    type: "website",
  },
};

export default function CertificatesPage() {
  return <CertificatesLanding />;
}
