"use client";

import { useCallback, useEffect, useId, useState } from "react";
import Link from "next/link";
import {
  Award,
  Check,
  ChevronDown,
  Clock,
  Copy,
  ExternalLink,
  Flame,
  Gift,
  GraduationCap,
  MapPin,
  MessageCircle,
  Send,
  ShieldCheck,
  Sparkles,
  Ticket,
  Trophy,
  Users,
  X,
} from "lucide-react";
import { CLUB_FONT_CLASSES } from "@/app/client/fonts";
import { CLUB_RULES_URL } from "@/lib/client/club-rules";
import {
  buildCertificateOrderMessage,
  buildTelegramOrderUrl,
  CERTIFICATE_FAQS,
  CERTIFICATE_GAME_PRICE_RUB,
  CERTIFICATE_TIERS,
  CLUB_2GIS_REVIEWS_URL,
  CLUB_TELEGRAM_CHANNEL_HANDLE,
  CLUB_TELEGRAM_CHANNEL_URL,
  CLUB_VK_GROUP_URL,
  DELIVERY_FORMATS,
  formatRub,
  pluralizeGames,
  pluralizeGamesAccusative,
  type CertificateDeliveryFormat,
  type CertificateGamesCount,
  type CertificateTier,
} from "@/lib/certificates/data";

const TOURNAMENT_MODES = [
  {
    image: "/modes/bounty.webp",
    name: "Bounty Knockout",
    note: "Награда за каждого выбитого соперника за столом",
  },
  {
    image: "/modes/mystery.webp",
    name: "Mystery Bounty",
    note: "Тайные конверты с клубными призами и интригой до ривера",
  },
  {
    image: "/modes/deepstack.webp",
    name: "Deep Stack",
    note: "Увеличенный стартовый стек для глубокой позиционной игры",
  },
  {
    image: "/modes/phoenix.webp",
    name: "Phoenix & Specials",
    note: "Тематические клубные форматы и отборы на Финал месяца",
  },
] as const;

const PERSONAS = [
  {
    eyebrow: "КОГДА «У НЕГО ВСЁ ЕСТЬ»",
    icon: Gift,
    text: "Вместо очередного парфюма или гаджета — живой вечер за суконным столом, тяжёлые фишки, психология блефа и истории, которые обсуждают неделями.",
    title: "Мужу, парню, другу или коллеге",
  },
  {
    eyebrow: "ДАЖЕ С ПОЛНОГО НУЛЯ",
    icon: GraduationCap,
    text: "Опыт не нужен: за 15 минут до старта объясним комбинации и правила, выдадим памятку, а дилер бережно поможет в первых раздачах. Без риска проиграть деньги.",
    title: "Новичку, видевшему покер только в кино",
  },
  {
    eyebrow: "ИНТЕЛЛЕКТУАЛЬНЫЙ ВЫЗОВ",
    icon: Trophy,
    text: "Турнирная структура блайндов, режимы Bounty и Deep Stack, живой сезонный рейтинг в приложении клуба и борьба за место на выездном Финале месяца.",
    title: "Опытному игроку и любителю стратегий",
  },
  {
    eyebrow: "СОВМЕСТНЫЙ ВЕЧЕР",
    icon: Users,
    text: "Сертификаты на 3 и 5 игр можно использовать как личный абонемент на месяц или прийти за один покерный стол вдвоём-втроём с друзьями.",
    title: "Себе или компании друзей",
  },
] as const;

const VALUE_STACK = [
  {
    detail: "Профессиональное сукно, тяжёлые фишки, пластиковые карты и электронный таймер блайндов на экранах зала.",
    title: "Место за турнирным столом и полный стартовый стек",
  },
  {
    detail: "Квалифицированные дилеры ведут раздачи, считают банки и поддерживают комфортный темп вечера.",
    title: "Работа профессиональных крупье 4–5 часов",
  },
  {
    detail: "Разберём правила до старта турнира и подскажем по ходу игры — новичок чувствует себя уверенно с первой руки.",
    title: "Бесплатное обучение перед первой игрой",
  },
  {
    detail: "Каждая игра идёт в зачёт клубного сезона MAJESTIC, открывает достижения, статусы и путь к Финалу месяца.",
    title: "Рейтинговые очки и профиль в приложении клуба",
  },
] as const;

export function CertificatesLanding() {
  const [selectedGames, setSelectedGames] = useState<CertificateGamesCount>(3);
  const [deliveryFormat, setDeliveryFormat] = useState<CertificateDeliveryFormat>("digital");
  const [recipientName, setRecipientName] = useState("");
  const [modalOpen, setModalOpen] = useState(false);
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [copiedNotice, setCopiedNotice] = useState(false);

  const selectedTier =
    CERTIFICATE_TIERS.find((tier) => tier.games === selectedGames) ?? CERTIFICATE_TIERS[1];

  const openCheckoutFor = useCallback((games: CertificateGamesCount) => {
    setSelectedGames(games);
    setCopiedNotice(false);
    setModalOpen(true);
  }, []);

  useEffect(() => {
    if (!modalOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setModalOpen(false);
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [modalOpen]);

  const orderMessage = buildCertificateOrderMessage({
    format: deliveryFormat,
    games: selectedGames,
    recipientName,
  });

  const telegramOrderUrl = buildTelegramOrderUrl({
    format: deliveryFormat,
    games: selectedGames,
    recipientName,
  });

  const copyOrderText = useCallback(async () => {
    try {
      await navigator.clipboard?.writeText(orderMessage);
      setCopiedNotice(true);
      window.setTimeout(() => setCopiedNotice(false), 2600);
    } catch {
      // Clipboard API may be unavailable in restricted contexts; navigation still proceeds.
    }
  }, [orderMessage]);

  return (
    <div
      className={`${CLUB_FONT_CLASSES} relative min-h-screen overflow-x-clip bg-club-ink pb-28 text-club-text selection:bg-club-crimson selection:text-white md:pb-0`}
    >
      {/* Ambient club lighting: crimson velvet glow from top + warm gold aura */}
      <div aria-hidden className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-64 left-1/2 h-[560px] w-[1100px] -translate-x-1/2 rounded-full bg-[radial-gradient(closest-side,rgba(200,33,63,0.22),rgba(200,33,63,0))]" />
        <div className="absolute right-[-18%] top-[28%] h-[460px] w-[520px] rounded-full bg-[radial-gradient(closest-side,rgba(226,188,110,0.08),rgba(226,188,110,0))]" />
      </div>

      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-club-line/90 bg-[#0d0a0b]/88 backdrop-blur-xl">
        <div className="mx-auto flex h-[70px] max-w-[1200px] items-center justify-between gap-4 px-4 sm:px-6 lg:px-8">
          <a className="flex items-center gap-3" href="#top">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt="Фишка MAJESTIC Poker Club PTZ"
              className="h-10 w-10 shrink-0 rounded-full shadow-[0_4px_16px_rgba(200,33,63,0.35)]"
              src="/pwa/icon-512.png"
            />
            <div className="flex flex-col">
              <span className="font-display text-[15px] font-bold tracking-[0.26em] text-club-gold sm:text-[16px]">
                MAJESTIC
              </span>
              <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-club-muted">
                Покерный клуб · Петрозаводск
              </span>
            </div>
          </a>

          <nav aria-label="Навигация по странице" className="hidden items-center gap-7 text-[13px] font-bold text-club-muted lg:flex">
            <a className="transition-colors hover:text-club-text" href="#about-gift">
              Кому дарят
            </a>
            <a className="transition-colors hover:text-club-text" href="#inside">
              Что входит
            </a>
            <a className="transition-colors hover:text-club-text" href="#pricing">
              Номиналы
            </a>
            <a className="transition-colors hover:text-club-text" href="#how-it-works">
              Как это работает
            </a>
            <a className="transition-colors hover:text-club-text" href="#faq">
              Вопросы
            </a>
          </nav>

          <div className="flex items-center gap-2.5">
            <span className="hidden items-center gap-1.5 rounded-full border border-club-mint/30 bg-club-mint/10 px-3 py-1 text-[11px] font-bold text-club-mint sm:inline-flex">
              <ShieldCheck size={14} />
              Без игры на деньги
            </span>
            <a
              className="inline-flex h-10 items-center justify-center rounded-xl bg-club-crimson px-4 text-[13px] font-extrabold text-white shadow-[0_8px_20px_rgba(200,33,63,0.35)] transition hover:bg-[#d92646] active:scale-[0.98]"
              href="#pricing"
            >
              Выбрать номинал
            </a>
          </div>
        </div>
      </header>

      <main id="top" className="relative z-10">
        {/* HERO SECTION */}
        <section className="mx-auto max-w-[1200px] px-4 pb-14 pt-8 sm:px-6 md:pb-22 md:pt-14 lg:px-8">
          <div className="grid items-center gap-10 lg:grid-cols-[1.08fr_0.92fr] lg:gap-12">
            {/* Hero Copy */}
            <div className="flex flex-col gap-6">
              <div className="flex flex-wrap items-center gap-2">
                <span className="inline-flex items-center gap-1.5 rounded-full border border-club-gold/40 bg-club-gold/10 px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.14em] text-club-gold">
                  <Sparkles size={13} />
                  Подарочные сертификаты · 1 / 3 / 5 игр
                </span>
                <span className="inline-flex items-center gap-1.5 rounded-full border border-club-line bg-club-surface px-3 py-1 text-[11px] font-bold text-club-muted">
                  <MapPin size={12} className="text-club-rose" />
                  Петрозаводск · 18+
                </span>
              </div>

              <h1 className="font-display text-[30px] font-bold leading-[1.1] tracking-[-0.025em] text-club-text sm:text-[42px] lg:text-[48px]">
                Подарите не очередную вещь — подарите{" "}
                <span className="text-club-gold">вечер за покерным столом</span> MAJESTIC
              </h1>

              <p className="max-w-[590px] text-[16px] leading-[1.6] text-club-muted sm:text-[18px]">
                Сертификаты на живые турниры по спортивному <strong className="font-bold text-club-text">Texas Hold’em</strong>.
                Профессиональные столы, крупье, 4–5 часов чистого интеллектуального азарта, бесплатное обучение с нуля и{" "}
                <strong className="font-bold text-club-text">никаких денежных ставок</strong>.
              </p>

              {/* Quick Nominal Switcher right in Hero */}
              <div className="flex flex-col gap-3 rounded-[22px] border border-club-line bg-club-surface/90 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] font-extrabold uppercase tracking-[0.12em] text-club-faint">
                    Выберите номинал сертификата
                  </span>
                  <span className="text-[12px] font-bold text-club-gold">
                    {formatRub(CERTIFICATE_GAME_PRICE_RUB)} за 1 игру
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-2" role="group" aria-label="Быстрый выбор номинала">
                  {CERTIFICATE_TIERS.map((tier) => {
                    const active = tier.games === selectedGames;
                    return (
                      <button
                        key={tier.games}
                        aria-pressed={active}
                        className={`relative flex flex-col items-start gap-0.5 rounded-2xl border px-3.5 py-3 text-left transition ${
                          active
                            ? "border-club-gold bg-[#3a0e1a] text-club-text shadow-[0_8px_24px_rgba(200,33,63,0.28)]"
                            : "border-club-line bg-club-raised/70 text-club-muted hover:border-club-gold/35 hover:text-club-text"
                        }`}
                        type="button"
                        onClick={() => setSelectedGames(tier.games)}
                      >
                        {tier.highlight === "popular" ? (
                          <span className="mb-0.5 inline-block rounded-full bg-club-crimson px-2 py-0.5 text-[9px] font-extrabold uppercase tracking-[0.08em] text-white">
                            Хит
                          </span>
                        ) : (
                          <span className="mb-0.5 text-[10px] font-bold uppercase tracking-[0.1em] text-club-faint">
                            {tier.code}
                          </span>
                        )}
                        <span className="font-display text-[15px] font-bold sm:text-[17px]">
                          {tier.gamesLabel}
                        </span>
                        <span className={`text-[13px] font-extrabold ${active ? "text-club-gold" : "text-club-muted"}`}>
                          {formatRub(tier.priceRub)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <div className="mt-1 flex flex-col gap-2.5 sm:flex-row">
                  <button
                    className="flex min-h-[54px] flex-1 items-center justify-center gap-2.5 rounded-2xl bg-club-crimson px-6 text-[15px] font-extrabold text-white shadow-[0_12px_28px_rgba(200,33,63,0.4)] transition hover:bg-[#d92646] active:scale-[0.985]"
                    data-testid="hero-pay-button"
                    type="button"
                    onClick={() => openCheckoutFor(selectedGames)}
                  >
                    <Ticket size={19} />
                    Оплатить сертификат · {formatRub(selectedTier.priceRub)}
                  </button>
                  <a
                    className="flex min-h-[54px] items-center justify-center rounded-2xl border border-club-line bg-white/[0.05] px-5 text-[14px] font-extrabold text-club-text transition hover:bg-white/[0.09]"
                    href="#pricing"
                  >
                    Сравнить пакеты
                  </a>
                </div>
              </div>

              {/* Micro-trust guarantees */}
              <div className="grid gap-3 pt-1 text-[13px] text-club-muted sm:grid-cols-3">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-club-raised text-club-gold">
                    <Clock size={16} />
                  </span>
                  <span>Электронный макет за <strong className="text-club-text">5–15 мин</strong></span>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-club-raised text-club-rose">
                    <GraduationCap size={16} />
                  </span>
                  <span>Подходит <strong className="text-club-text">новичкам с нуля</strong></span>
                </div>
                <div className="flex items-center gap-2.5">
                  <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-club-raised text-club-mint">
                    <ShieldCheck size={16} />
                  </span>
                  <span>100% легально · <strong className="text-club-text">0 ₽ ставок</strong></span>
                </div>
              </div>
            </div>

            {/* Interactive Burgundy-Gold Certificate Visual Preview */}
            <div className="flex flex-col gap-4">
              <GiftCertificateCardPreview
                deliveryFormat={deliveryFormat}
                recipientName={recipientName}
                tier={selectedTier}
              />

              {/* Live Personalization Strip under the Certificate Card */}
              <div className="rounded-[22px] border border-club-line bg-club-surface p-4">
                <div className="grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center">
                  <div className="flex flex-col gap-1.5">
                    <label
                      className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-club-gold"
                      htmlFor="hero-recipient-input"
                    >
                      Примерьте имя на сертификате (необязательно)
                    </label>
                    <input
                      id="hero-recipient-input"
                      className="!min-h-[42px] !rounded-xl !border-club-line !bg-club-raised !px-3.5 !py-2 !text-[14px] !font-semibold !text-club-text placeholder:!text-club-faint focus:!border-club-gold"
                      maxLength={36}
                      placeholder="Например: Александру"
                      type="text"
                      value={recipientName}
                      onChange={(e) => setRecipientName(e.target.value)}
                    />
                  </div>

                  <div className="flex flex-col gap-1.5">
                    <span className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-club-faint">
                      Формат вручения
                    </span>
                    <div className="flex rounded-xl border border-club-line bg-club-ink p-1">
                      {DELIVERY_FORMATS.map((fmt) => {
                        const active = deliveryFormat === fmt.id;
                        return (
                          <button
                            key={fmt.id}
                            aria-pressed={active}
                            className={`rounded-lg px-3 py-1.5 text-[12px] font-extrabold transition ${
                              active
                                ? "bg-club-crimson text-white"
                                : "text-club-muted hover:text-club-text"
                            }`}
                            type="button"
                            onClick={() => setDeliveryFormat(fmt.id)}
                          >
                            {fmt.shortLabel}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* ATMOSPHERE & SOCIAL PROOF BENTO */}
        <section className="mx-auto max-w-[1200px] px-4 py-10 sm:px-6 md:py-16 lg:px-8">
          <div className="grid gap-5 lg:grid-cols-[1.15fr_0.85fr]">
            <div className="group relative min-h-[300px] overflow-hidden rounded-[28px] border border-club-line bg-club-surface sm:min-h-[380px]">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt="Живой турнирный вечер в покерном клубе MAJESTIC Петрозаводск"
                className="h-full w-full object-cover transition duration-700 group-hover:scale-[1.02]"
                src="/about-club.jpg"
              />
              <div className="absolute inset-0 bg-gradient-to-t from-[#0d0a0b] via-[#0d0a0b]/35 to-transparent" />
              <div className="absolute inset-x-5 bottom-5 flex flex-col gap-2 sm:inset-x-7 sm:bottom-7">
                <span className="w-fit rounded-full border border-club-gold/45 bg-black/65 px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.14em] text-club-gold backdrop-blur-md">
                  Живая атмосфера MAJESTIC · Петрозаводск
                </span>
                <p className="max-w-[520px] font-display text-[19px] font-semibold leading-snug text-club-text sm:text-[23px]">
                  Свет софитов, звон тяжёлых фишек и живые эмоции за каждым столом
                </p>
                <p className="max-w-[520px] text-[13px] leading-relaxed text-club-text/80 sm:text-[14px]">
                  Здесь встречаются предприниматели, IT-специалисты, студенты и творческие люди Петрозаводска, которых объединяет любовь к красивой интеллектуальной игре.
                </p>
              </div>
            </div>

            <div className="flex flex-col justify-between gap-4">
              <div className="grid grid-cols-2 gap-4">
                <StatCard
                  accent="gold"
                  label="длится один турнирный вечер с перерывами и финальным столом"
                  value="4–5 ч"
                />
                <StatCard
                  accent="rose"
                  label="участников на регулярном турнире — камерно и азартно"
                  value="до 27"
                />
                <StatCard
                  accent="mint"
                  label="денежных ставок — играем строго на рейтинг, кубки и статус"
                  value="0 ₽"
                />
                <StatCard
                  accent="gold"
                  label="честная цена одной игры в любом номинале сертификата"
                  value="1 250 ₽"
                />
              </div>

              <div className="flex flex-col justify-between gap-4 rounded-[24px] border border-club-rose/35 bg-gradient-to-br from-[#3a0e1a] to-[#1a0b10] p-6">
                <div className="flex flex-col gap-2">
                  <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-club-gold">
                    Главное правило клуба
                  </span>
                  <p className="text-[15px] font-semibold leading-relaxed text-club-text">
                    «Никаких денежных ставок и денежных выигрышей. Вы дарите легальное интеллектуальное шоу, где невозможно проиграть зарплату — можно только выиграть эмоции, рейтинг и признание за финальным столом.»
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-3 pt-1 text-[13px] font-bold">
                  <a
                    className="inline-flex items-center gap-1.5 text-club-gold underline-offset-4 hover:underline"
                    href={CLUB_2GIS_REVIEWS_URL}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    Отзывы гостей в 2ГИС <ExternalLink size={14} />
                  </a>
                  <span className="text-club-faint">·</span>
                  <a
                    className="inline-flex items-center gap-1.5 text-club-text/80 underline-offset-4 hover:text-club-text hover:underline"
                    href={CLUB_RULES_URL}
                    rel="noopener noreferrer"
                    target="_blank"
                  >
                    Регламент клуба (PDF) <ExternalLink size={14} />
                  </a>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* WHO IS THIS FOR (JOBS-TO-BE-DONE / PERSONAS) */}
        <section id="about-gift" className="mx-auto max-w-[1200px] scroll-mt-20 px-4 py-12 sm:px-6 md:py-18 lg:px-8">
          <div className="mb-8 flex flex-col gap-3 md:mb-11 md:max-w-[700px]">
            <span className="text-[12px] font-extrabold uppercase tracking-[0.16em] text-club-rose">
              Подарок со стопроцентным попаданием
            </span>
            <h2 className="font-display text-[26px] font-bold leading-[1.15] tracking-[-0.02em] sm:text-[36px]">
              Кому дарят сертификаты MAJESTIC
            </h2>
            <p className="text-[15px] leading-relaxed text-club-muted sm:text-[16px]">
              Вещи пылятся на полке, а вечер, когда ты впервые прочитал блеф соперника и вышел за финальный стол под аплодисменты зала, запоминается навсегда.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            {PERSONAS.map((persona) => {
              const Icon = persona.icon;
              return (
                <div
                  key={persona.title}
                  className="flex flex-col gap-3.5 rounded-[24px] border border-club-line bg-club-surface p-6 transition hover:border-club-gold/30"
                >
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-club-gold">
                      {persona.eyebrow}
                    </span>
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-club-raised text-club-rose">
                      <Icon size={21} />
                    </span>
                  </div>
                  <h3 className="font-display text-[19px] font-semibold leading-snug text-club-text">
                    {persona.title}
                  </h3>
                  <p className="text-[14px] leading-relaxed text-club-muted sm:text-[15px]">
                    {persona.text}
                  </p>
                </div>
              );
            })}
          </div>
        </section>

        {/* WHAT IS INCLUDED IN EVERY 1 250 ₽ GAME + TOURNAMENT MODES */}
        <section id="inside" className="mx-auto max-w-[1200px] scroll-mt-20 px-4 py-12 sm:px-6 md:py-18 lg:px-8">
          <div className="rounded-[32px] border border-club-line bg-club-surface p-6 sm:p-8 lg:p-11">
            <div className="grid gap-10 lg:grid-cols-[1fr_1fr] lg:items-start">
              <div className="flex flex-col gap-6">
                <div className="flex flex-col gap-2.5">
                  <span className="text-[12px] font-extrabold uppercase tracking-[0.16em] text-club-gold">
                    Ценность каждого вечера
                  </span>
                  <h2 className="font-display text-[25px] font-bold leading-[1.16] tracking-[-0.02em] sm:text-[34px]">
                    Что входит в каждую игру за 1 250 ₽
                  </h2>
                  <p className="text-[15px] leading-relaxed text-club-muted">
                    По цене обычного похода в кино с попкорном гость получает 4–5 часов полноценного клубного события с живыми дилерами и спортивным накалом.
                  </p>
                </div>

                <div className="flex flex-col gap-4">
                  {VALUE_STACK.map((item, idx) => (
                    <div
                      key={item.title}
                      className="flex gap-4 rounded-2xl border border-club-line bg-club-ink/60 p-4"
                    >
                      <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-club-crimson/20 font-display text-[13px] font-bold text-club-rose">
                        0{idx + 1}
                      </span>
                      <div className="flex flex-col gap-1">
                        <h3 className="text-[15px] font-extrabold text-club-text">{item.title}</h3>
                        <p className="text-[13px] leading-relaxed text-club-muted">{item.detail}</p>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="flex flex-col gap-5">
                <div className="flex flex-col gap-1.5">
                  <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-club-rose">
                    Разнообразие форматов
                  </span>
                  <h3 className="font-display text-[20px] font-semibold">
                    На какие турниры действует сертификат
                  </h3>
                  <p className="text-[14px] text-club-muted">
                    Получатель сам выбирает интересный формат из еженедельной афиши клуба:
                  </p>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  {TOURNAMENT_MODES.map((mode) => (
                    <div
                      key={mode.name}
                      className="group relative overflow-hidden rounded-2xl border border-club-line bg-club-ink"
                    >
                      <div className="aspect-[16/10] w-full overflow-hidden">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          alt={mode.name}
                          className="h-full w-full object-cover transition duration-500 group-hover:scale-105"
                          src={mode.image}
                        />
                      </div>
                      <div className="flex flex-col gap-1 p-3.5">
                        <p className="font-display text-[13px] font-bold text-club-text sm:text-[14px]">
                          {mode.name}
                        </p>
                        <p className="text-[12px] leading-snug text-club-muted">{mode.note}</p>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Monthly Final Callout */}
                <div className="flex items-start gap-3.5 rounded-2xl border border-club-gold/35 bg-club-gold/[0.08] p-4 sm:p-5">
                  <Award className="mt-0.5 shrink-0 text-club-gold" size={24} />
                  <div className="flex flex-col gap-1">
                    <p className="font-display text-[14px] font-bold text-club-gold">
                      Цель серии — выездной Финал месяца
                    </p>
                    <p className="text-[13px] leading-relaxed text-club-text/85">
                      Лучшие игроки регулярных турниров выходят за главный финальный стол сезона: отдельный выездной праздник клуба с памятными наградами, едой, напитками, фотосъёмкой и афтерпати.
                    </p>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* PRICING / NOMINALS 1 / 3 / 5 GAMES */}
        <section id="pricing" className="mx-auto max-w-[1200px] scroll-mt-20 px-4 py-12 sm:px-6 md:py-20 lg:px-8">
          <div className="mb-8 flex flex-col items-start justify-between gap-5 md:mb-12 lg:flex-row lg:items-end">
            <div className="flex max-w-[680px] flex-col gap-3">
              <span className="text-[12px] font-extrabold uppercase tracking-[0.16em] text-club-gold">
                Номиналы подарочных сертификатов
              </span>
              <h2 className="font-display text-[28px] font-bold leading-[1.12] tracking-[-0.02em] sm:text-[38px]">
                1, 3 или 5 игр — прозрачная цена{" "}
                <span className="text-club-gold">1 250 ₽ за игру</span>
              </h2>
              <p className="text-[15px] leading-relaxed text-club-muted sm:text-[16px]">
                Выберите подходящий масштаб подарка. После нажатия на кнопку «Оплатить» вы перейдёте в удобный мессенджер — ВКонтакте или Telegram — для моментального оформления.
              </p>
            </div>

            {/* Format switcher synced with checkout */}
            <div className="flex w-full flex-col gap-1.5 sm:w-auto">
              <span className="text-[11px] font-extrabold uppercase tracking-[0.12em] text-club-faint">
                Вид сертификата
              </span>
              <div className="grid grid-cols-2 gap-1 rounded-2xl border border-club-line bg-club-surface p-1 sm:flex">
                {DELIVERY_FORMATS.map((fmt) => {
                  const active = deliveryFormat === fmt.id;
                  return (
                    <button
                      key={fmt.id}
                      aria-pressed={active}
                      className={`rounded-xl px-4 py-2.5 text-[13px] font-extrabold transition ${
                        active
                          ? "bg-club-crimson text-white shadow-[0_6px_16px_rgba(200,33,63,0.35)]"
                          : "text-club-muted hover:text-club-text"
                      }`}
                      type="button"
                      onClick={() => setDeliveryFormat(fmt.id)}
                    >
                      {fmt.title}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="grid items-stretch gap-6 lg:grid-cols-3">
            {CERTIFICATE_TIERS.map((tier) => {
              const isPopular = tier.highlight === "popular";
              const isVip = tier.highlight === "vip";

              return (
                <article
                  key={tier.games}
                  data-testid={`tier-card-${tier.games}`}
                  className={`relative flex flex-col justify-between rounded-[28px] border p-6 transition sm:p-7 ${
                    isPopular
                      ? "border-club-gold/75 bg-gradient-to-b from-[#430f1e] via-[#241016] to-club-surface shadow-[0_24px_60px_rgba(200,33,63,0.24)] lg:-my-3 lg:py-9"
                      : isVip
                        ? "border-club-gold/35 bg-gradient-to-b from-[#231915] to-club-surface"
                        : "border-club-line bg-club-surface"
                  }`}
                >
                  {tier.badge ? (
                    <div className="mb-4 flex items-center justify-between gap-2">
                      <span
                        className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-extrabold uppercase tracking-[0.1em] ${
                          isPopular
                            ? "bg-club-crimson text-white shadow-[0_6px_16px_rgba(200,33,63,0.4)]"
                            : isVip
                              ? "border border-club-gold/45 bg-club-gold/12 text-club-gold"
                              : "border border-club-line bg-white/[0.05] text-club-muted"
                        }`}
                      >
                        {isPopular ? <Flame size={13} /> : null}
                        {tier.badge}
                      </span>
                      <span className="font-mono text-[12px] font-bold text-club-faint">
                        {tier.code}
                      </span>
                    </div>
                  ) : null}

                  <div className="flex flex-col gap-5">
                    <div>
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="font-display text-[28px] font-bold text-club-gold sm:text-[32px]">
                          {tier.gamesLabel}
                        </span>
                        <span className="text-[12px] font-bold text-club-muted">
                          {tier.hoursEstimate}
                        </span>
                      </div>
                      <h3 className="mt-1 font-display text-[19px] font-semibold text-club-text">
                        {tier.title}
                      </h3>
                      <p className="mt-1.5 text-[14px] leading-relaxed text-club-muted">
                        {tier.subtitle}
                      </p>
                    </div>

                    {/* Price Box */}
                    <div className="rounded-2xl border border-white/[0.08] bg-black/25 p-4">
                      <div className="flex items-baseline gap-2.5">
                        <span className="font-display text-[34px] font-bold leading-none tracking-[-0.02em] text-club-text sm:text-[38px]">
                          {formatRub(tier.priceRub)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[12px] font-semibold text-club-muted">
                        {tier.games === 1
                          ? `1 турнирный вечер × ${formatRub(CERTIFICATE_GAME_PRICE_RUB)}`
                          : `${tier.games} игры × ${formatRub(CERTIFICATE_GAME_PRICE_RUB)} · можно ходить в любые дни`}
                      </p>
                    </div>

                    <p className="text-[13px] leading-relaxed text-club-text/85">
                      {tier.description}
                    </p>

                    <ul className="flex flex-col gap-2.5 border-t border-white/[0.08] pt-4">
                      {tier.features.map((feature) => (
                        <li key={feature} className="flex items-start gap-2.5 text-[13px] leading-snug text-club-text/90">
                          <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-club-gold/18 text-club-gold">
                            <Check size={11} strokeWidth={3} />
                          </span>
                          <span>{feature}</span>
                        </li>
                      ))}
                    </ul>
                  </div>

                  <div className="mt-7 flex flex-col gap-2.5 pt-2">
                    <div className="rounded-xl bg-white/[0.04] px-3 py-2 text-[12px] text-club-muted">
                      <strong className="text-club-text">Кому берут:</strong> {tier.idealFor}
                    </div>

                    <button
                      className={`flex min-h-[54px] w-full items-center justify-center gap-2 rounded-2xl px-5 text-[15px] font-extrabold transition active:scale-[0.985] ${
                        isPopular
                          ? "bg-club-crimson text-white shadow-[0_12px_28px_rgba(200,33,63,0.42)] hover:bg-[#d92646]"
                          : isVip
                            ? "bg-club-gold text-[#140e08] shadow-[0_10px_24px_rgba(226,188,110,0.22)] hover:bg-[#ebd08e]"
                            : "border border-club-rose/50 bg-club-crimson/18 text-club-text hover:bg-club-crimson hover:text-white"
                      }`}
                      data-testid={`pay-button-${tier.games}`}
                      type="button"
                      onClick={() => openCheckoutFor(tier.games)}
                    >
                      {tier.ctaLabel} · {formatRub(tier.priceRub)}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>

          {/* Delivery Format Details Strip */}
          <div className="mt-6 grid gap-4 md:grid-cols-2">
            {DELIVERY_FORMATS.map((fmt) => (
              <div
                key={fmt.id}
                className={`flex items-start justify-between gap-4 rounded-[22px] border p-5 transition ${
                  deliveryFormat === fmt.id
                    ? "border-club-gold/50 bg-club-raised/80"
                    : "border-club-line bg-club-surface"
                }`}
              >
                <div className="flex flex-col gap-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-display text-[15px] font-bold text-club-text">{fmt.title}</p>
                    <span className="rounded-full bg-club-gold/12 px-2.5 py-0.5 text-[11px] font-bold text-club-gold">
                      {fmt.timing}
                    </span>
                  </div>
                  <p className="text-[13px] leading-relaxed text-club-muted">{fmt.description}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        {/* HOW IT WORKS IN 3 STEPS */}
        <section id="how-it-works" className="mx-auto max-w-[1200px] scroll-mt-20 px-4 py-12 sm:px-6 md:py-16 lg:px-8">
          <div className="mb-8 flex flex-col gap-2.5">
            <span className="text-[12px] font-extrabold uppercase tracking-[0.16em] text-club-rose">
              Без сложных форм и ожидания
            </span>
            <h2 className="font-display text-[26px] font-bold tracking-[-0.02em] sm:text-[34px]">
              От оплаты до посадки за покерный стол — 3 простых шага
            </h2>
          </div>

          <div className="grid gap-4 md:grid-cols-3">
            <StepCard
              step="01"
              time="1 минута"
              title="Выбираете номинал и мессенджер"
              text="Нажмите «Оплатить» на сертификате 1, 3 или 5 игр и выберите, где вам удобнее общаться — в группе ВКонтакте или в Telegram."
            />
            <StepCard
              step="02"
              time="5–15 минут"
              title="Оплачиваете и получаете сертификат"
              text="Администратор клуба принимает оплату, вписывает имя получателя и присылает номерной сертификат (или готовит печатный конверт)."
            />
            <StepCard
              step="03"
              time="В любой удобный день"
              title="Гость записывается и садится за стол"
              text="Получатель выбирает любой вечер из расписания (играем со среды по воскресенье), называет номер сертификата и наслаждается турниром!"
            />
          </div>
        </section>

        {/* FAQ ACCORDION */}
        <section id="faq" className="mx-auto max-w-[920px] scroll-mt-20 px-4 py-12 sm:px-6 md:py-18 lg:px-8">
          <div className="mb-8 flex flex-col gap-2.5 text-center">
            <span className="text-[12px] font-extrabold uppercase tracking-[0.16em] text-club-gold">
              Снимаем все вопросы перед покупкой
            </span>
            <h2 className="font-display text-[26px] font-bold tracking-[-0.02em] sm:text-[34px]">
              Частые вопросы о сертификатах и клубе
            </h2>
          </div>

          <div className="flex flex-col gap-3">
            {CERTIFICATE_FAQS.map((item, idx) => {
              const isOpen = openFaqIndex === idx;
              return (
                <div
                  key={item.question}
                  className="overflow-hidden rounded-[22px] border border-club-line bg-club-surface"
                >
                  <button
                    aria-expanded={isOpen}
                    className="flex w-full items-center justify-between gap-4 px-5 py-4.5 text-left text-[15px] font-extrabold text-club-text transition hover:bg-white/[0.02] sm:px-6 sm:text-[16px]"
                    type="button"
                    onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                  >
                    <span>{item.question}</span>
                    <ChevronDown
                      className={`shrink-0 text-club-gold transition-transform duration-200 ${
                        isOpen ? "rotate-180" : ""
                      }`}
                      size={20}
                    />
                  </button>
                  {isOpen ? (
                    <div className="border-t border-club-line/80 px-5 py-4 text-[14px] leading-relaxed text-club-muted sm:px-6 sm:text-[15px]">
                      {item.answer}
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        </section>

        {/* FINAL CLOSING CTA BANNER */}
        <section className="mx-auto max-w-[1200px] px-4 pb-16 pt-6 sm:px-6 md:pb-24 lg:px-8">
          <div className="relative overflow-hidden rounded-[32px] border border-club-rose/40 bg-gradient-to-br from-[#4e0c1e] via-[#2c0b16] to-[#140d10] p-7 shadow-[0_28px_80px_rgba(0,0,0,0.65)] sm:p-10 lg:p-14">
            <span
              aria-hidden
              className="pointer-events-none absolute -bottom-24 -right-10 select-none text-[320px] leading-none text-white/[0.05]"
            >
              ♠
            </span>

            <div className="relative grid items-center gap-8 lg:grid-cols-[1.2fr_0.8fr]">
              <div className="flex flex-col gap-4">
                <span className="w-fit rounded-full border border-club-gold/50 bg-club-gold/12 px-3.5 py-1 text-[11px] font-extrabold uppercase tracking-[0.15em] text-club-gold">
                  Нужен подарок уже сегодня?
                </span>
                <h2 className="font-display text-[26px] font-bold leading-[1.14] tracking-[-0.02em] text-club-text sm:text-[36px]">
                  Оформим именной сертификат MAJESTIC за 10 минут
                </h2>
                <p className="max-w-[560px] text-[15px] leading-relaxed text-club-text/80 sm:text-[16px]">
                  Выберите 1, 3 или 5 игр и нажмите «Оплатить» — откроется выбор между нашей группой ВКонтакте и Telegram. Ответим быстро и подготовим подарок в лучшем виде.
                </p>
              </div>

              <div className="flex flex-col gap-3 rounded-[24px] border border-white/12 bg-black/35 p-5 backdrop-blur-md">
                <div className="grid grid-cols-3 gap-2">
                  {CERTIFICATE_TIERS.map((tier) => {
                    const active = tier.games === selectedGames;
                    return (
                      <button
                        key={tier.games}
                        aria-pressed={active}
                        className={`rounded-xl border py-2.5 text-center transition ${
                          active
                            ? "border-club-gold bg-club-gold text-[#160e08]"
                            : "border-white/15 bg-white/[0.05] text-club-text hover:border-club-gold/45"
                        }`}
                        type="button"
                        onClick={() => setSelectedGames(tier.games)}
                      >
                        <span className="block font-display text-[14px] font-bold">
                          {tier.gamesLabel}
                        </span>
                        <span className="block text-[11px] font-extrabold opacity-85">
                          {formatRub(tier.priceRub)}
                        </span>
                      </button>
                    );
                  })}
                </div>

                <button
                  className="flex min-h-[54px] w-full items-center justify-center gap-2 rounded-2xl bg-club-crimson px-6 text-[15px] font-extrabold text-white shadow-[0_12px_28px_rgba(200,33,63,0.45)] transition hover:bg-[#d92646] active:scale-[0.985]"
                  data-testid="bottom-pay-button"
                  type="button"
                  onClick={() => openCheckoutFor(selectedGames)}
                >
                  Оплатить · {pluralizeGames(selectedGames)} ({formatRub(selectedTier.priceRub)})
                </button>

                <p className="text-center text-[12px] text-club-text/70">
                  Переход на выбор: группа ВКонтакте или Telegram
                </p>
              </div>
            </div>
          </div>
        </section>
      </main>

      {/* FOOTER */}
      <footer className="border-t border-club-line bg-[#0a0708] py-10">
        <div className="mx-auto flex max-w-[1200px] flex-col gap-6 px-4 sm:px-6 lg:px-8">
          <div className="flex flex-col justify-between gap-6 md:flex-row md:items-center">
            <div className="flex items-center gap-3">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                alt="MAJESTIC"
                className="h-9 w-9 rounded-full"
                src="/pwa/icon-512.png"
              />
              <div>
                <p className="font-display text-[14px] font-bold tracking-[0.24em] text-club-gold">
                  MAJESTIC POKER CLUB PTZ
                </p>
                <p className="text-[12px] text-club-muted">
                  Комьюнити спортивно-развлекательного покера Texas Hold’em в Петрозаводске
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4 text-[13px] font-bold text-club-muted">
              <a
                className="transition-colors hover:text-club-text"
                href={CLUB_VK_GROUP_URL}
                rel="noopener noreferrer"
                target="_blank"
              >
                ВКонтакте
              </a>
              <a
                className="transition-colors hover:text-club-text"
                href={CLUB_TELEGRAM_CHANNEL_URL}
                rel="noopener noreferrer"
                target="_blank"
              >
                Telegram {CLUB_TELEGRAM_CHANNEL_HANDLE}
              </a>
              <a
                className="transition-colors hover:text-club-text"
                href={CLUB_2GIS_REVIEWS_URL}
                rel="noopener noreferrer"
                target="_blank"
              >
                2ГИС
              </a>
              <a
                className="transition-colors hover:text-club-text"
                href={CLUB_RULES_URL}
                rel="noopener noreferrer"
                target="_blank"
              >
                Правила клуба
              </a>
              <Link className="text-club-gold transition-opacity hover:opacity-80" href="/client">
                Приложение игроков →
              </Link>
            </div>
          </div>

          <p className="border-t border-club-line/70 pt-5 text-[12px] leading-relaxed text-club-faint">
            18+. Мероприятия клуба MAJESTIC носят исключительно спортивно-развлекательный и интеллектуальный характер, не являются азартными играми и игорной деятельностью. Денежные ставки не принимаются, денежный призовой фонд не формируется. Стоимость сертификата является предоплатой организационного взноса за участие в мероприятиях клуба.
          </p>
        </div>
      </footer>

      {/* MOBILE STICKY CHECKOUT BAR */}
      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-club-line bg-[#120d0f]/95 px-4 py-3 pb-[max(env(safe-area-inset-bottom),12px)] backdrop-blur-xl md:hidden">
        <div className="mx-auto flex max-w-[540px] items-center justify-between gap-3">
          <div className="flex flex-col">
            <span className="text-[11px] font-bold text-club-muted">
              Сертификат · {pluralizeGames(selectedGames)}
            </span>
            <span className="font-display text-[18px] font-bold text-club-gold">
              {formatRub(selectedTier.priceRub)}
            </span>
          </div>
          <button
            className="flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-2xl bg-club-crimson px-5 text-[14px] font-extrabold text-white shadow-[0_8px_20px_rgba(200,33,63,0.4)] active:scale-[0.98]"
            data-testid="mobile-sticky-pay-button"
            type="button"
            onClick={() => openCheckoutFor(selectedGames)}
          >
            Оплатить
          </button>
        </div>
      </div>

      {/* PAYMENT CHANNEL CHOICE MODAL (VK GROUP OR TELEGRAM) */}
      {modalOpen ? (
        <PaymentChannelModal
          copiedNotice={copiedNotice}
          deliveryFormat={deliveryFormat}
          orderMessage={orderMessage}
          recipientName={recipientName}
          selectedGames={selectedGames}
          selectedTier={selectedTier}
          telegramOrderUrl={telegramOrderUrl}
          onClose={() => setModalOpen(false)}
          onCopyOrderText={copyOrderText}
          onDeliveryFormatChange={setDeliveryFormat}
          onRecipientNameChange={setRecipientName}
          onSelectGames={setSelectedGames}
        />
      ) : null}
    </div>
  );
}

function GiftCertificateCardPreview({
  deliveryFormat,
  recipientName,
  tier,
}: {
  deliveryFormat: CertificateDeliveryFormat;
  recipientName: string;
  tier: CertificateTier;
}) {
  const cleanRecipient = recipientName.trim();

  return (
    <div className="relative overflow-hidden rounded-[30px] border border-club-gold/45 bg-gradient-to-br from-[#540d21] via-[#370a17] to-[#1a070d] p-6 shadow-[0_24px_65px_rgba(0,0,0,0.65)] sm:p-7">
      {/* Diagonal weave texture echoing MAJESTIC ClubCard */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-0 bg-[repeating-linear-gradient(135deg,rgba(255,255,255,0.035)_0_2px,rgba(255,255,255,0)_2px_10px)]"
      />
      {/* Gold foil inner frame */}
      <div
        aria-hidden
        className="pointer-events-none absolute inset-3 rounded-[22px] border border-club-gold/25"
      />
      {/* Ticket notches on left and right */}
      <span
        aria-hidden
        className="pointer-events-none absolute -left-3 top-1/2 h-6 w-6 -translate-y-1/2 rounded-full border border-club-gold/45 bg-club-ink"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute -right-3 top-1/2 h-6 w-6 -translate-y-1/2 rounded-full border border-club-gold/45 bg-club-ink"
      />
      {/* Giant watermark spade */}
      <span
        aria-hidden
        className="pointer-events-none absolute -right-5 -top-10 select-none text-[230px] leading-none text-white/[0.06]"
      >
        ♠
      </span>

      <div className="relative flex flex-col justify-between gap-7">
        {/* Top bar of certificate */}
        <div className="flex items-start justify-between gap-3">
          <div className="flex items-center gap-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              alt=""
              className="h-11 w-11 rounded-full border border-club-gold/40 shadow-md"
              src="/pwa/icon-512.png"
            />
            <div className="flex flex-col">
              <span className="font-display text-[16px] font-bold tracking-[0.28em] text-club-gold">
                MAJESTIC
              </span>
              <span className="text-[9px] font-extrabold uppercase tracking-[0.2em] text-club-text/65">
                Подарочный сертификат
              </span>
            </div>
          </div>

          <span className="rounded-lg border border-club-gold/55 bg-club-gold/12 px-2.5 py-1 font-mono text-[11px] font-extrabold tracking-[0.1em] text-club-gold">
            {tier.code}
          </span>
        </div>

        {/* Center Nominal & Playing Cards */}
        <div className="flex items-center justify-between gap-4 py-1">
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-extrabold uppercase tracking-[0.16em] text-club-gold/80">
              Номинал сертификата
            </span>
            <p className="font-display text-[36px] font-bold leading-none tracking-[-0.02em] text-club-text sm:text-[44px]">
              {tier.gamesLabel}
            </p>
            <p className="text-[13px] font-semibold text-club-text/75">
              Спортивный покер Texas Hold’em · {formatRub(tier.priceRub)}
            </p>
          </div>

          {/* Two signature cream aces matching login-view.tsx */}
          <div aria-hidden className="relative mr-2 hidden h-[96px] w-[108px] shrink-0 min-[400px]:block">
            <span className="absolute left-1 top-2 flex h-[78px] w-[56px] -rotate-12 flex-col items-center justify-center rounded-xl bg-club-card font-display text-[#15100f] shadow-[0_6px_16px_rgba(0,0,0,0.45)]">
              <span className="text-[24px] font-bold leading-none">A</span>
              <span className="text-[22px] leading-none">♠</span>
            </span>
            <span className="absolute left-[44px] top-1 flex h-[78px] w-[56px] rotate-[10deg] flex-col items-center justify-center rounded-xl bg-club-card font-display text-club-crimson shadow-[0_6px_16px_rgba(0,0,0,0.45)]">
              <span className="text-[24px] font-bold leading-none">A</span>
              <span className="text-[22px] leading-none">♥</span>
            </span>
          </div>
        </div>

        {/* Bottom strip of certificate */}
        <div className="flex flex-wrap items-end justify-between gap-3 border-t border-white/12 pt-4">
          <div className="flex min-w-0 flex-col gap-0.5">
            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-club-text/55">
              Для кого
            </span>
            <span className="truncate font-display text-[14px] font-semibold text-club-gold">
              {cleanRecipient || "Предъявителю сертификата"}
            </span>
          </div>

          <div className="flex flex-col items-end gap-0.5 text-right">
            <span className="text-[10px] font-bold uppercase tracking-[0.16em] text-club-text/55">
              Исполнение
            </span>
            <span className="text-[12px] font-extrabold text-club-text/90">
              {deliveryFormat === "digital" ? "Электронный · 5 мин" : "Печатный в конверте"}
            </span>
          </div>
        </div>
      </div>
    </div>
  );
}

function StatCard({
  accent,
  label,
  value,
}: {
  accent: "gold" | "mint" | "rose";
  label: string;
  value: string;
}) {
  const valueColor =
    accent === "gold"
      ? "text-club-gold"
      : accent === "mint"
        ? "text-club-mint"
        : "text-club-rose";

  return (
    <div className="flex flex-col justify-between gap-2 rounded-[22px] border border-club-line bg-club-surface p-5">
      <span className={`font-display text-[26px] font-bold leading-none sm:text-[32px] ${valueColor}`}>
        {value}
      </span>
      <span className="text-[12px] leading-snug text-club-muted sm:text-[13px]">{label}</span>
    </div>
  );
}

function StepCard({
  step,
  text,
  time,
  title,
}: {
  step: string;
  text: string;
  time: string;
  title: string;
}) {
  return (
    <div className="flex flex-col justify-between gap-4 rounded-[24px] border border-club-line bg-club-surface p-6">
      <div className="flex items-center justify-between gap-2">
        <span className="font-display text-[28px] font-bold text-club-gold">{step}</span>
        <span className="rounded-full border border-club-line bg-club-raised px-3 py-1 text-[11px] font-bold text-club-muted">
          {time}
        </span>
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="font-display text-[17px] font-semibold text-club-text">{title}</h3>
        <p className="text-[14px] leading-relaxed text-club-muted">{text}</p>
      </div>
    </div>
  );
}

function PaymentChannelModal({
  copiedNotice,
  deliveryFormat,
  onClose,
  onCopyOrderText,
  onDeliveryFormatChange,
  onRecipientNameChange,
  onSelectGames,
  orderMessage,
  recipientName,
  selectedGames,
  selectedTier,
  telegramOrderUrl,
}: {
  copiedNotice: boolean;
  deliveryFormat: CertificateDeliveryFormat;
  onClose: () => void;
  onCopyOrderText: () => Promise<void>;
  onDeliveryFormatChange: (format: CertificateDeliveryFormat) => void;
  onRecipientNameChange: (value: string) => void;
  onSelectGames: (games: CertificateGamesCount) => void;
  orderMessage: string;
  recipientName: string;
  selectedGames: CertificateGamesCount;
  selectedTier: CertificateTier;
  telegramOrderUrl: string;
}) {
  const titleId = useId();
  const recipientInputId = useId();

  return (
    <div
      aria-labelledby={titleId}
      aria-modal="true"
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/78 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      data-testid="payment-choice-modal"
      role="dialog"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="relative flex max-h-[92dvh] w-full max-w-[520px] flex-col gap-5 overflow-y-auto rounded-t-[28px] border border-club-gold/35 bg-[#171113] p-5 shadow-[0_28px_80px_rgba(0,0,0,0.8)] sm:rounded-[28px] sm:p-7">
        <div className="flex items-start justify-between gap-4">
          <div className="flex flex-col gap-1">
            <span className="text-[11px] font-extrabold uppercase tracking-[0.14em] text-club-gold">
              Оформление и оплата
            </span>
            <h2 id={titleId} className="font-display text-[20px] font-bold leading-snug text-club-text sm:text-[22px]">
              Где вам удобнее оплатить и получить сертификат?
            </h2>
          </div>

          <button
            aria-label="Закрыть окно выбора оплаты"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-club-line bg-white/[0.05] text-club-muted transition hover:text-club-text"
            type="button"
            onClick={onClose}
          >
            <X size={19} />
          </button>
        </div>

        {/* Selected package & quick switch */}
        <div className="flex flex-col gap-3 rounded-2xl border border-club-line bg-club-ink p-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[12px] font-bold text-club-muted">Выбранный номинал:</span>
            <span className="font-display text-[18px] font-bold text-club-gold">
              {formatRub(selectedTier.priceRub)}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            {CERTIFICATE_TIERS.map((tier) => {
              const active = tier.games === selectedGames;
              return (
                <button
                  key={tier.games}
                  aria-pressed={active}
                  className={`rounded-xl border py-2 text-center text-[13px] font-extrabold transition ${
                    active
                      ? "border-club-gold bg-[#3a0e1a] text-club-gold"
                      : "border-club-line bg-club-surface text-club-muted hover:text-club-text"
                  }`}
                  type="button"
                  onClick={() => onSelectGames(tier.games)}
                >
                  {tier.gamesLabel}
                </button>
              );
            })}
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            {DELIVERY_FORMATS.map((fmt) => {
              const active = deliveryFormat === fmt.id;
              return (
                <button
                  key={fmt.id}
                  aria-pressed={active}
                  className={`rounded-xl border py-2 text-center text-[12px] font-extrabold transition ${
                    active
                      ? "border-club-rose/60 bg-club-crimson/20 text-club-text"
                      : "border-club-line bg-club-surface text-club-muted hover:text-club-text"
                  }`}
                  type="button"
                  onClick={() => onDeliveryFormatChange(fmt.id)}
                >
                  {fmt.title}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col gap-1 pt-0.5">
            <label className="text-[11px] font-bold text-club-muted" htmlFor={recipientInputId}>
              Имя получателя на сертификате (по желанию)
            </label>
            <input
              id={recipientInputId}
              className="!min-h-[40px] !rounded-xl !border-club-line !bg-club-surface !px-3 !py-1.5 !text-[13px] !text-club-text placeholder:!text-club-faint focus:!border-club-gold"
              maxLength={36}
              placeholder="Можно сообщить и позже в чате"
              type="text"
              value={recipientName}
              onChange={(e) => onRecipientNameChange(e.target.value)}
            />
          </div>
        </div>

        {/* Two Primary Destination Choices: VK Group & Telegram */}
        <div className="flex flex-col gap-3">
          <a
            className="flex min-h-[58px] w-full items-center justify-between gap-3 rounded-2xl bg-[#2aabee] px-5 py-3.5 text-white shadow-[0_10px_24px_rgba(42,171,238,0.28)] transition hover:bg-[#229ad6] active:scale-[0.99]"
            data-testid="checkout-telegram-link"
            href={telegramOrderUrl}
            rel="noopener noreferrer"
            target="_blank"
          >
            <span className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/18">
                <Send size={20} />
              </span>
              <span className="flex flex-col text-left">
                <span className="text-[15px] font-extrabold">Оплатить через Telegram</span>
                <span className="text-[12px] font-medium text-white/85">
                  Откроется чат с готовым текстом на {pluralizeGamesAccusative(selectedGames)}
                </span>
              </span>
            </span>
            <ExternalLink className="shrink-0 opacity-80" size={18} />
          </a>

          <a
            className="flex min-h-[58px] w-full items-center justify-between gap-3 rounded-2xl bg-[#0077ff] px-5 py-3.5 text-white shadow-[0_10px_24px_rgba(0,119,255,0.28)] transition hover:bg-[#0068e0] active:scale-[0.99]"
            data-testid="checkout-vk-link"
            href={CLUB_VK_GROUP_URL}
            rel="noopener noreferrer"
            target="_blank"
            onClick={() => {
              void onCopyOrderText();
            }}
          >
            <span className="flex items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/18">
                <MessageCircle size={20} />
              </span>
              <span className="flex flex-col text-left">
                <span className="text-[15px] font-extrabold">Перейти в группу ВКонтакте</span>
                <span className="text-[12px] font-medium text-white/85">
                  Скопируем заявку и откроем vk.com/majesticpokerptz
                </span>
              </span>
            </span>
            <ExternalLink className="shrink-0 opacity-80" size={18} />
          </a>
        </div>

        {/* Ready-to-copy message preview */}
        <div className="flex flex-col gap-2 rounded-2xl border border-club-line bg-white/[0.03] p-3.5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-[0.1em] text-club-faint">
              Текст вашей заявки
            </span>
            <button
              className="inline-flex items-center gap-1.5 text-[12px] font-extrabold text-club-gold transition hover:opacity-80"
              type="button"
              onClick={() => void onCopyOrderText()}
            >
              {copiedNotice ? <Check size={14} /> : <Copy size={14} />}
              {copiedNotice ? "Скопировано!" : "Скопировать"}
            </button>
          </div>
          <p className="text-[12px] leading-relaxed text-club-muted">{orderMessage}</p>
        </div>

        <p className="text-center text-[12px] leading-relaxed text-club-faint">
          Также за анонсами игр можно следить в нашем{" "}
          <a
            className="font-bold text-club-muted underline underline-offset-2 hover:text-club-text"
            href={CLUB_TELEGRAM_CHANNEL_URL}
            rel="noopener noreferrer"
            target="_blank"
          >
            Telegram-канале {CLUB_TELEGRAM_CHANNEL_HANDLE}
          </a>
        </p>
      </div>
    </div>
  );
}
