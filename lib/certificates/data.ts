import { SUPPORT_TELEGRAM_URL } from "@/app/client/_components/support";

export const CERTIFICATE_GAME_PRICE_RUB = 1250;
export const CLUB_VK_GROUP_URL = "https://vk.com/majesticpokerptz";
export const CLUB_TELEGRAM_ADMIN_URL = SUPPORT_TELEGRAM_URL;

export type CertificateGamesCount = 1 | 3 | 5;
export type CertificateDeliveryFormat = "digital" | "printed";

export function formatRub(amount: number): string {
  return `${amount.toLocaleString("ru-RU")} ₽`;
}

export function pluralizeGames(games: CertificateGamesCount): string {
  if (games === 1) return "1 игра";
  if (games === 3) return "3 игры";
  return "5 игр";
}

export function pluralizeGamesAccusative(games: CertificateGamesCount): string {
  if (games === 1) return "1 игру";
  if (games === 3) return "3 игры";
  return "5 игр";
}

export const CERTIFICATE_TIERS = ([1, 3, 5] as const).map((games) => ({
  games,
  gamesLabel: pluralizeGames(games),
  priceRub: games * CERTIFICATE_GAME_PRICE_RUB,
}));

export function buildCertificateOrderMessage(params: {
  format: CertificateDeliveryFormat;
  games: CertificateGamesCount;
  recipientName?: string;
}): string {
  const price = formatRub(params.games * CERTIFICATE_GAME_PRICE_RUB);
  const gamesText = pluralizeGamesAccusative(params.games);
  const formatText = params.format === "digital" ? "электронный" : "печатный";
  const recipient = params.recipientName?.trim();
  const recipientClause = recipient ? ` Имя получателя: ${recipient}.` : "";

  return `Здравствуйте! Хочу приобрести подарочный сертификат MAJESTIC на ${gamesText} (${price}, ${formatText} формат).${recipientClause} Подскажите, как оплатить?`;
}

export function buildTelegramOrderUrl(params: {
  format: CertificateDeliveryFormat;
  games: CertificateGamesCount;
  recipientName?: string;
}): string {
  const text = buildCertificateOrderMessage(params);
  return `${CLUB_TELEGRAM_ADMIN_URL}?text=${encodeURIComponent(text)}`;
}
