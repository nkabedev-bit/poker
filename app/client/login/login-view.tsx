"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, KeyRound, Loader2, Send, TriangleAlert } from "lucide-react";
import { PrimaryButton } from "../_components/ui";

/** What went wrong when a pass from the mini-app met the Yandex sign-in. */
const LINK_ERRORS: Record<string, string> = {
  account_gone: "Профиль не найден. Откройте клуб в Telegram и нажмите на объявление ещё раз.",
  other_yandex: "К вашему профилю уже привязан другой Яндекс ID. Войдите через него — или напишите администратору клуба.",
  yandex_taken: "Этот Яндекс ID уже привязан к другому профилю клуба. Напишите администратору — поможем разобраться.",
};

/**
 * The pass a player brings from the mini-app, and what became of an earlier try. Read
 * off the address after the first paint: useSearchParams would make the page wait on a
 * Suspense boundary for no gain.
 */
function useLinkParams() {
  const [params, setParams] = useState<{ error: string | null; link: string | null }>({ error: null, link: null });
  useEffect(() => {
    const query = new URLSearchParams(window.location.search);
    setParams({ error: query.get("link_error"), link: query.get("link") });
  }, []);
  return params;
}

/**
 * The way in for a player in a regular browser.
 *
 * Offers Yandex ID and a personal Telegram password. When opened from the Telegram
 * mini-app (`?link=...`), tapping the password button sends a fresh password straight
 * to the player's Telegram bot chat; when opened directly, a deep link opens the bot
 * so tapping Start sends the password immediately.
 */
export function ClientLoginView({ botUsername }: { botUsername: string | null }) {
  const { error, link } = useLinkParams();
  const linkError = error ? LINK_ERRORS[error] ?? LINK_ERRORS.account_gone : null;
  // Sent over from the mini-app: the sign-in will land in the player's own profile.
  const fromTelegram = Boolean(link) && !linkError;
  const startUrl = fromTelegram ? `/api/auth/yandex/start?link=${encodeURIComponent(link ?? "")}` : "/api/auth/yandex/start";

  const [mode, setMode] = useState<"choose" | "code">("choose");

  return (
    // A computer gives the club's colours the left half of the window and the sign-in the
    // right; a phone has only the sign-in.
    <div className="flex min-h-full flex-col gap-6 pb-8 md:grid md:h-full md:grid-cols-2 md:gap-0 md:pb-0">
      <div className="relative hidden flex-col justify-between overflow-hidden bg-[#3a0e1a] p-14 md:flex">
        <span aria-hidden className="pointer-events-none absolute -bottom-32 -right-20 text-[640px] leading-none text-white/[0.05]">
          ♠
        </span>
        <div className="relative flex flex-col gap-2">
          <span className="font-display text-[22px] font-bold tracking-[0.32em] text-club-gold">MAJESTIC</span>
          <span className="text-[11px] font-bold tracking-[0.2em] text-club-text/60">
            КЛУБ СПОРТИВНОГО ПОКЕРА · ПЕТРОЗАВОДСК
          </span>
        </div>
        <div aria-hidden className="relative h-[170px] w-[220px]">
          <LoginCard className="left-5 top-2.5 -rotate-12 text-[#15100f]" large rank="A" suit="♠" />
          <LoginCard className="left-[86px] top-1 rotate-[10deg] text-club-crimson" large rank="A" suit="♥" />
        </div>
        <p className="relative max-w-[460px] font-display text-[36px] font-semibold leading-[1.15]">
          Афиши, запись на турниры и рейтинг клуба
        </p>
      </div>

      <div className="flex flex-col gap-6 md:items-center md:justify-center md:p-14">
        <div className="flex w-full flex-col gap-6 md:max-w-[420px]">
          <div className="flex flex-col items-center gap-[22px] pt-[60px] text-center md:items-start md:pt-0 md:text-left">
            <div aria-hidden className="relative h-[120px] w-[150px] md:hidden">
              <LoginCard className="left-[22px] top-2 -rotate-12 text-[#15100f]" rank="A" suit="♠" />
              <LoginCard className="left-[62px] top-1 rotate-[10deg] text-club-crimson" rank="A" suit="♥" />
            </div>
            <div className="flex flex-col gap-2.5">
              <h1 className="font-display text-[28px] font-semibold tracking-[-0.02em] md:text-[32px]">
                {fromTelegram ? "Majestic на экране телефона" : "Вход в клуб"}
              </h1>
              <p className="text-[15px] leading-relaxed text-club-muted md:text-[16px]">
                {fromTelegram
                  ? "Войдите через Яндекс или по паролю из Telegram — мы откроем ваш профиль клуба, и вы сможете добавить иконку на главный экран."
                  : "Афиши, запись на турниры, рейтинг и ваш профиль — после входа"}
              </p>
            </div>
          </div>

          {linkError ? (
            <div className="flex items-start gap-3 rounded-[18px] border border-club-rose/45 bg-club-crimson/12 px-4 py-3.5">
              <TriangleAlert className="mt-0.5 shrink-0 text-club-rose" size={20} />
              <p className="text-[13px] leading-relaxed">{linkError}</p>
            </div>
          ) : null}

          {mode === "choose" ? (
            <div className="mt-10 flex flex-col gap-3 md:mt-0">
              <PrimaryButton
                className="!bg-club-text !text-[#15100f] !shadow-none"
                onClick={() => window.location.assign(startUrl)}
              >
                Войти с Яндекс ID
              </PrimaryButton>

              <button
                className="flex min-h-[52px] w-full items-center justify-center gap-2.5 rounded-full border border-club-line bg-club-surface px-6 text-[15px] font-bold text-club-text transition active:scale-[0.985]"
                type="button"
                onClick={() => setMode("code")}
              >
                <KeyRound size={18} strokeWidth={2.2} />
                Войти по паролю из Telegram
              </button>

              <p className="text-center text-[12px] leading-relaxed text-club-faint md:text-left md:text-[13px]">
                При входе через Яндекс мы получим только имя, почту и фото профиля — чтобы
                узнавать вас в следующий раз и показывать в рейтинге клуба.
              </p>
            </div>
          ) : (
            <CodeLoginForm
              botUsername={botUsername}
              linkToken={fromTelegram ? link : null}
              onBack={() => setMode("choose")}
            />
          )}

          {fromTelegram || mode === "code" ? null : (
            <div className="flex items-center gap-3 rounded-[18px] border border-club-line bg-club-surface px-4 py-3.5">
              <Send className="shrink-0 text-club-rose" size={20} />
              <p className="text-[13px] leading-relaxed text-club-muted md:text-[14px]">
                Уже играете через Telegram? Получите пароль кнопкой в боте или командой{" "}
                <span className="font-bold text-club-text">/password</span>.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

type SendState = "idle" | "sending" | "sent" | "error";

/**
 * The password login form: eight characters (`XXXX-XXXX`) from the Telegram bot.
 *
 * When `linkToken` is present (opened from the mini-app), automatically sends a fresh
 * password straight to the player's Telegram chat on mount. Otherwise offers a one-tap
 * deep link into the bot (`t.me/<bot>?start=password`) so Telegram replies with the
 * password right away.
 */
function CodeLoginForm({
  botUsername,
  linkToken,
  onBack,
}: {
  botUsername: string | null;
  linkToken: string | null;
  onBack: () => void;
}) {
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [sendState, setSendState] = useState<SendState>(linkToken ? "sending" : "idle");
  const [sendError, setSendError] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const autoSentRef = useRef(false);

  const botDeepLink = botUsername ? `https://t.me/${encodeURIComponent(botUsername)}?start=password` : null;

  useEffect(() => {
    inputRef.current?.focus();
  }, []);

  const sendToTelegram = useCallback(async () => {
    if (!linkToken) return;
    setSendState("sending");
    setSendError(null);

    try {
      const res = await fetch("/api/auth/code/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ link: linkToken }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string; sent?: boolean };
      if (!res.ok || !data.sent) {
        setSendState("error");
        setSendError(data.error ?? "Не удалось отправить пароль в Telegram");
        return;
      }
      setSendState("sent");
    } catch {
      setSendState("error");
      setSendError("Нет связи с сервером");
    }
  }, [linkToken]);

  useEffect(() => {
    if (!linkToken || autoSentRef.current) return;
    autoSentRef.current = true;
    void sendToTelegram();
  }, [linkToken, sendToTelegram]);

  const submit = useCallback(async () => {
    const trimmed = code.replace(/[\s-]+/g, "").toUpperCase();
    if (!trimmed) {
      setError("Введите пароль");
      return;
    }

    setLoading(true);
    setError(null);

    try {
      const res = await fetch("/api/auth/code", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ code: trimmed }),
      });

      const data = (await res.json().catch(() => ({}))) as { error?: string; redirect?: string };

      if (!res.ok) {
        setError(data.error ?? "Не удалось войти");
        setLoading(false);
        return;
      }

      window.location.assign(data.redirect ?? "/client");
    } catch {
      setError("Нет связи с сервером");
      setLoading(false);
    }
  }, [code]);

  return (
    <form
      className="mt-10 flex flex-col gap-4 md:mt-0"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {linkToken ? (
        sendState === "sending" ? (
          <div className="flex items-center gap-3 rounded-[16px] border border-club-line bg-club-surface px-4 py-3">
            <Loader2 className="shrink-0 animate-spin text-club-gold" size={18} />
            <p className="text-[13px] leading-relaxed text-club-muted">
              Отправляем пароль в бота Telegram…
            </p>
          </div>
        ) : sendState === "sent" ? (
          <div className="flex items-start gap-3 rounded-[16px] border border-club-gold/35 bg-club-gold/[0.08] px-4 py-3">
            <CheckCircle2 className="mt-0.5 shrink-0 text-club-gold" size={18} />
            <div className="flex flex-col gap-1">
              <p className="text-[13px] leading-relaxed text-club-text">
                Пароль отправлен вам в бота Telegram. Скопируйте его и введите ниже:
              </p>
              <button
                className="self-start text-[12px] font-bold text-club-gold transition-opacity hover:opacity-80"
                type="button"
                onClick={() => void sendToTelegram()}
              >
                Прислать пароль ещё раз
              </button>
            </div>
          </div>
        ) : sendState === "error" ? (
          <div className="flex items-start gap-3 rounded-[16px] border border-club-rose/45 bg-club-crimson/12 px-4 py-3">
            <TriangleAlert className="mt-0.5 shrink-0 text-club-rose" size={18} />
            <div className="flex flex-col gap-1">
              <p className="text-[13px] leading-relaxed">{sendError}</p>
              {botDeepLink ? (
                <a
                  className="self-start text-[12px] font-bold text-club-gold underline"
                  href={botDeepLink}
                  rel="noopener noreferrer"
                  target="_blank"
                >
                  Открыть бота в Telegram
                </a>
              ) : null}
            </div>
          </div>
        ) : null
      ) : (
        <div className="flex flex-col gap-2.5">
          {botDeepLink ? (
            <a
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-full border border-club-gold/40 bg-club-gold/[0.1] px-5 text-[14px] font-bold text-club-gold transition active:scale-[0.985]"
              href={botDeepLink}
              rel="noopener noreferrer"
              target="_blank"
            >
              <Send size={16} strokeWidth={2.2} />
              Получить пароль в Telegram
            </a>
          ) : null}
          <p className="text-[14px] leading-relaxed text-club-muted">
            {botDeepLink ? (
              <>
                Нажмите кнопку выше или отправьте{" "}
                <span className="font-bold text-club-text">/password</span> боту клуба в Telegram и
                введите полученный пароль:
              </>
            ) : (
              <>
                Отправьте <span className="font-bold text-club-text">/password</span> боту клуба в
                Telegram и введите полученный пароль:
              </>
            )}
          </p>
        </div>
      )}

      <input
        ref={inputRef}
        aria-label="Пароль из Telegram"
        autoCapitalize="characters"
        autoComplete="current-password"
        autoCorrect="off"
        className="h-[52px] w-full rounded-[16px] border border-club-line bg-club-surface px-4 text-center font-mono text-[20px] font-bold uppercase tracking-[0.22em] text-club-text placeholder:text-club-faint/40 focus:border-club-gold focus:outline-none"
        inputMode="text"
        maxLength={16}
        placeholder="XXXX-XXXX"
        spellCheck={false}
        type="text"
        value={code}
        onChange={(e) => {
          setCode(e.target.value.replace(/\s+/g, "").toUpperCase());
          setError(null);
        }}
      />

      {error ? (
        <div className="flex items-start gap-3 rounded-[16px] border border-club-rose/45 bg-club-crimson/12 px-4 py-3">
          <TriangleAlert className="mt-0.5 shrink-0 text-club-rose" size={18} />
          <p className="text-[13px] leading-relaxed">{error}</p>
        </div>
      ) : null}

      <PrimaryButton disabled={!code.replace(/[\s-]+/g, "")} loading={loading} type="submit">
        Войти
      </PrimaryButton>

      <button
        className="text-[13px] font-bold text-club-muted transition-colors hover:text-club-text"
        type="button"
        onClick={onBack}
      >
        ← Назад к выбору входа
      </button>
    </form>
  );
}

/** One of the two aces over the sign-in: cream, rank over suit, the way the club deck prints them. */
function LoginCard({
  className,
  large = false,
  rank,
  suit,
}: {
  className: string;
  /** The bigger pair on the club's half of a computer's screen. */
  large?: boolean;
  rank: string;
  suit: string;
}) {
  return (
    <span
      className={`absolute flex flex-col items-center justify-center bg-club-card font-display leading-none shadow-[0_2px_6px_rgba(0,0,0,0.5)] ${
        large ? "h-[136px] w-[100px] rounded-[17px]" : "h-[95px] w-[70px] rounded-xl"
      } ${className}`}
    >
      <span className={`font-bold ${large ? "text-[50px]" : "text-[35px]"}`}>{rank}</span>
      <span className={large ? "text-[46px]" : "text-[32px]"}>{suit}</span>
    </span>
  );
}
