import { SUPPORT_TELEGRAM_URL } from "@/app/client/_components/support";
import { CLUB_CHANNEL_HANDLE, CLUB_CHANNEL_URL } from "@/lib/timer/upcoming-announcements";

export const CERTIFICATE_GAME_PRICE_RUB = 1250;

export const CLUB_VK_GROUP_URL = "https://vk.com/majesticpokerptz";
export const CLUB_TELEGRAM_ADMIN_URL = SUPPORT_TELEGRAM_URL;
export const CLUB_TELEGRAM_CHANNEL_URL = CLUB_CHANNEL_URL;
export const CLUB_TELEGRAM_CHANNEL_HANDLE = CLUB_CHANNEL_HANDLE;
export const CLUB_2GIS_REVIEWS_URL = "https://go.2gis.com/rnFrI";

export type CertificateGamesCount = 1 | 3 | 5;
export type CertificateDeliveryFormat = "digital" | "printed";

export type CertificateTier = {
  badge?: string;
  code: string;
  ctaLabel: string;
  description: string;
  features: string[];
  games: CertificateGamesCount;
  gamesLabel: string;
  highlight: "standard" | "popular" | "vip";
  hoursEstimate: string;
  idealFor: string;
  priceRub: number;
  subtitle: string;
  title: string;
};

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

export const CERTIFICATE_TIERS: readonly CertificateTier[] = [
  {
    code: "MJC-01",
    games: 1,
    gamesLabel: "1 игра",
    priceRub: CERTIFICATE_GAME_PRICE_RUB * 1,
    title: "Дебют за столом",
    subtitle: "Яркий вечер, чтобы познакомиться с клубом и атмосферой живого Холдема",
    badge: "Лёгкий старт",
    highlight: "standard",
    hoursEstimate: "4–5 часов живой игры",
    idealFor: "Комплимент другу, коллеге или первый тест-драйв клуба для себя",
    description:
      "Один полноценный турнирный вечер с профессиональным дилером, стартовым стеком и бесплатным обучением перед началом.",
    features: [
      "Участие в любом регулярном турнире по расписанию (Ср–Вс)",
      "Вводный инструктаж по правилам и комбинациям для новичков",
      "4–5 часов интеллектуального азарта за профессиональным столом",
      "Очки в общий рейтинг сезона и профиль в приложении MAJESTIC",
      "Именной электронный или печатный сертификат",
    ],
    ctaLabel: "Оплатить",
  },
  {
    code: "MJC-03",
    games: 3,
    gamesLabel: "3 игры",
    priceRub: CERTIFICATE_GAME_PRICE_RUB * 3,
    title: "Золотой стандарт",
    subtitle: "Оптимальная серия, чтобы войти во вкус, освоить блеф и побороться за топ",
    badge: "Хит подарков · Выбор 7 из 10",
    highlight: "popular",
    hoursEstimate: "до 15 часов турнирного драйва",
    idealFor: "Подарок на день рождения, праздник или поход в клуб небольшой компанией",
    description:
      "Одной игры часто мало — только вошёл в кураж, а вечер закончился. Три турнира дают почувствовать стратегию и разные форматы клуба.",
    features: [
      "3 полноценных турнирных вечера (3 × 1 250 ₽ без скрытых доплат)",
      "Разные форматы на выбор: Классика, Bounty, Mystery, Deep Stack",
      "Можно отыграть самому в удобные дни или прийти за стол с друзьями",
      "Реальный набор очков рейтинга и борьба за сувениры финального стола",
      "Именной электронный макет за 5 минут или печатный конверт клуба",
    ],
    ctaLabel: "Оплатить",
  },
  {
    code: "MJC-05",
    games: 5,
    gamesLabel: "5 игр",
    priceRub: CERTIFICATE_GAME_PRICE_RUB * 5,
    title: "Серия чемпиона",
    subtitle: "Полноценная турнирная дистанция с прицелом на главный Финал месяца",
    badge: "Максимум статуса",
    highlight: "vip",
    hoursEstimate: "20–25 часов в комьюнити",
    idealFor: "Особый подарок близкому человеку, руководителю или заядлому стратегу",
    description:
      "Пять вечеров превращают гостя в полноценного резидента MAJESTIC: своя статистика, статус, знакомства и шанс выйти за главный стол сезона.",
    features: [
      "5 регулярных турниров клуба (5 × 1 250 ₽) со свободным выбором дат",
      "Серьёзная дистанция для отбора на выездной Финал месяца с шоу-программой",
      "Полное погружение в клубное комьюнити, локальные традиции и трофеи",
      "Гибкое использование: личный абонемент или вечер для компании до 5 человек",
      "Приоритетное оформление именного сертификата в электронном или печатном виде",
    ],
    ctaLabel: "Оплатить",
  },
];

export const DELIVERY_FORMATS: readonly {
  description: string;
  id: CertificateDeliveryFormat;
  shortLabel: string;
  timing: string;
  title: string;
}[] = [
  {
    id: "digital",
    title: "Электронный сертификат",
    shortLabel: "Электронный",
    timing: "Готов за 5–15 минут",
    description:
      "Именной номерной макет в фирменном бордово-золотом стиле MAJESTIC. Идеально, если подарок нужен уже сегодня — можно переслать или распечатать.",
  },
  {
    id: "printed",
    title: "Печатный в конверте",
    shortLabel: "Печатный",
    timing: "Самовывоз в Петрозаводске",
    description:
      "Плотный тактильный сертификат в фирменном оформлении клуба — приятно вручить лично в руки на празднике или встрече.",
  },
];

export type CertificateFaqItem = {
  answer: string;
  question: string;
};

export const CERTIFICATE_FAQS: readonly CertificateFaqItem[] = [
  {
    question: "Это законно? В клубе точно не играют на деньги?",
    answer:
      "Абсолютно законно. Главное правило MAJESTIC: никаких денежных ставок, кэш-игр и денежных выигрышей. Фишки не имеют денежного эквивалента, а стоимость 1 250 ₽ — это фиксированный организационный взнос за проведение 4–5-часового спортивно-развлекательного вечера, работу дилеров и профессиональный инвентарь.",
  },
  {
    question: "Можно ли дарить человеку, который ни разу не играл в покер?",
    answer:
      "Да — почти половина гостей приходит к нам впервые! Перед стартом турнира мы бесплатно проводим понятный вводный инструктаж, выдаём памятку комбинаций, а профессиональные дилеры мягко подсказывают механику хода прямо за столом. Никакого снобизма и риска потерять деньги.",
  },
  {
    question: "Как быстро я получу сертификат после оплаты?",
    answer:
      "Электронный именной сертификат администратор оформляет и отправляет вам в Telegram или ВКонтакте в течение 5–15 минут после оплаты. Если хотите вручить физический печатный сертификат — согласуем удобное время, чтобы забрать его в Петрозаводске.",
  },
  {
    question: "Нужно ли ходить на игры подряд и какой срок действия?",
    answer:
      "Ходить подряд не нужно. Турниры проходят регулярно (обычно со среды по воскресенье), а расписание публикуется каждый понедельник. Получатель сам выбирает любые удобные вечера в течение 6 месяцев с момента оформления.",
  },
  {
    question: "Можно ли по сертификату на 3 или 5 игр прийти вдвоём или компанией?",
    answer:
      "Да! Проходки с сертификата на 3 или 5 игр можно отыграть одному в разные вечера либо использовать на компанию друзей за одним турниром — достаточно предупредить администратора при предварительной записи, чтобы мы забронировали места.",
  },
  {
    question: "Что включено в сертификат, а что оплачивается отдельно?",
    answer:
      "Каждая игра в сертификате полностью покрывает организационный взнос (входной билет 1 250 ₽) на регулярный турнир клуба со стартовым стеком и работой дилера. Добровольные повторные входы после вылета (ре-энтри) и аддоны не обязательны и при желании оплачиваются игроком отдельно. Возрастное ограничение мероприятий: 18+.",
  },
];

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
