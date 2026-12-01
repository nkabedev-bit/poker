"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser";
import {
  formatClock,
  getCurrentAndNextLevel,
  getEffectiveTimerState,
  getLevelDuration,
  isReentryAvailable,
} from "@/lib/timer/calculate";
import {
  getBlindAlertCue,
  getBlindAlertPlayback,
  getBlindAlertVolumeMultiplier,
} from "@/lib/timer/blind-alert";
import { isDealerLabel } from "@/lib/player-labels";
import { toOwnOriginMediaUrl } from "@/lib/media/own-origin-url";
import {
  getPlateClass,
  readTierLabel,
  resolvePlayerTier,
  type PlayerTier,
} from "@/lib/players/tier";
import { getProgressiveHeadPoints, isSideBountyPoints } from "@/lib/pts-rating";
import type { BlindAlertSound, PublicTournamentState, TournamentFormat, TournamentPlayer } from "@/lib/timer/types";
import { getBreakChipRemovalNotice } from "@/lib/timer/break-chip-removal";
import { buildChipCountBoard, findNextPlayLevel } from "@/lib/timer/chip-count";
import { buildModeRules, shouldShowModeRules } from "@/lib/timer/mode-rules";
import { getFinalTableSize, readTableFormats } from "@/lib/tables/seating";
import { BlindsTable } from "@/components/public/blinds-table";
import { ChipCountBreak } from "@/components/public/chip-count-break";
import { RaffleStrip } from "@/components/public/raffle-strip";
import { KnockoutOverlay } from "@/components/public/knockout-overlay";
import { ModeRulesScreen } from "@/components/public/mode-rules-screen";
import { TableMergeOverlay } from "@/components/public/table-merge-overlay";
import { TimerDisplay } from "@/components/public/timer-display";
import { getPlatePadding, PlateArt, usePlateDrawing } from "@/components/player-plate";
import {
  fullRefreshInterval,
  statePulseInterval,
  useStatePulse,
} from "@/components/public/use-state-pulse";
import { timeoutSignal } from "@/lib/timeout-signal";

/**
 * How long the screen waits for its whole state. It comes back in well under a second;
 * one still arriving after this is held up on the way, and the pulse asks again.
 */
const STATE_FETCH_TIMEOUT_MS = 15_000;

type PublicScreenProps = {
  initialState: PublicTournamentState;
  serverNowIso: string;
  token: string;
};

async function fetchPublicState(token: string) {
  const response = await fetch(`/api/public-state/${token}`, {
    cache: "no-store",
    signal: timeoutSignal(STATE_FETCH_TIMEOUT_MS),
  });
  if (!response.ok) throw new Error("Unable to refresh public state");
  const state = (await response.json()) as PublicTournamentState;
  const serverTimeHeader = response.headers.get("Date");
  return {
    state,
    serverNowIso: serverTimeHeader ? new Date(serverTimeHeader).toISOString() : new Date().toISOString(),
  };
}

type AudioWindow = Window & {
  webkitAudioContext?: typeof AudioContext;
};

type GeneratedBlindAlertSound = Exclude<BlindAlertSound, "custom" | "off">;

const CURSOR_IDLE_HIDE_MS = 2500;
const PUBLIC_PLAYERS_LIMIT = 28;
const PUBLIC_TABLE_ROTATION_MS = 20_000;
// Re-entry info disappears once re-entry closes, and never shows past this
// playing level (breaks excluded) as a safety net if no cutoff is configured.
const REENTRY_INFO_MAX_ROUND = 10;
const REENTRY_INFO_QR_SRC = "/reentry-qr.png";
const REENTRY_INFO_SINGLE_ROW = { label: "Повторный вход", note: "до 10 ур.", price: "1 250 ₽" };
const REENTRY_INFO_DOUBLE_ROW = { label: "Вход ×2 стек", note: "6–10 ур.", price: "2 000 ₽" };
const REENTRY_INFO_ADDON_ROW = { label: "Аддон 15BB", note: "пауза 9–10 ур.", price: "1 250 ₽" };
// In bounty games (standard / mystery / dealer / wanted) the addon is triple the
// starting stack instead of 15BB; the purchase window stays the 9–10 level pause.
const REENTRY_INFO_BOUNTY_ADDON_ROW = {
  label: "Аддон ×3 стартового стека",
  note: "пауза 9–10 ур.",
  price: "1 250 ₽",
};

export function getReentryInfoRows(
  tournamentFormat: TournamentFormat | undefined,
  isBounty: boolean,
): Array<{ label: string; note: string; price: string }> {
  // PHOENIX / DEEP STACK: regular single re-entries only — no addon, no x2 entry.
  if (tournamentFormat === "phoenix" || tournamentFormat === "deepstack") {
    return [REENTRY_INFO_SINGLE_ROW];
  }

  return [
    REENTRY_INFO_SINGLE_ROW,
    REENTRY_INFO_DOUBLE_ROW,
    isBounty ? REENTRY_INFO_BOUNTY_ADDON_ROW : REENTRY_INFO_ADDON_ROW,
  ];
}
const MIN_PUBLIC_PLAYER_NAME_FONT_SIZE = 7;
const MIN_PUBLIC_PLAYER_NAME_SCALE = 0.48;
const PUBLIC_PLAYER_NAME_FIT_SAFETY = 0.985;
const GENERATED_BLIND_ALERT_PATTERNS: Record<GeneratedBlindAlertSound, Array<[number, number, number]>> = {
  chime: [
    [660, 0, 0.16],
    [880, 0.18, 0.22],
    [1320, 0.42, 0.3],
  ],
  double: [
    [900, 0, 0.14],
    [900, 0.24, 0.14],
  ],
  standard: [
    [780, 0, 0.2],
    [1040, 0.24, 0.22],
  ],
};
const generatedAudioUrlCache = new Map<GeneratedBlindAlertSound, string>();

function formatBountyCount(value: number) {
  return value.toLocaleString("ru-RU", {
    maximumFractionDigits: 2,
    minimumFractionDigits: 0,
  });
}

export function getPublicPlayerBadges(
  player: Pick<TournamentPlayer, "bountyCount" | "mysteryBountyPoints" | "rebuys">,
  isBounty: boolean,
  bountyType?: string,
) {
  const badges: string[] = [];
  const bountyCount = Math.max(0, player.bountyCount || 0);
  const reentryCount = Math.max(0, Math.trunc(player.rebuys || 0));
  const mysteryPts = Math.max(0, player.mysteryBountyPoints || 0);

  if (isBounty && isSideBountyPoints(bountyType)) {
    // Mystery prizes, dealer-knockout and wanted-knockout points share the
    // mysteryBountyPoints field.
    if (bountyCount > 0) badges.push(`💰 ${formatBountyCount(bountyCount)}`);
    if (mysteryPts > 0) {
      const icon = bountyType === "dealer" ? "🎯" : bountyType === "wanted" ? "🤠" : "🎲";
      badges.push(`${icon} ${formatBountyCount(mysteryPts)} PTS`);
    }
  } else if (isBounty && bountyCount > 0) {
    badges.push(`💰 ${formatBountyCount(bountyCount)}`);
  }
  if (reentryCount > 0) badges.push(`🎟️ ${formatBountyCount(reentryCount)}`);

  return badges;
}

// Progressive Bounty: what knocking this player out is worth right now. Only someone still
// at the table has a price; a player who is out gets a fresh head on re-entry.
export function getPublicPlayerHeadPrice(
  player: Pick<TournamentPlayer, "progressiveKnockouts" | "status">,
  bountyType?: string,
) {
  if (bountyType !== "progressive" || player.status !== "active") return null;

  return getProgressiveHeadPoints(player.progressiveKnockouts);
}

export function getPublicPlayerLabelKind(label?: string | null): "dealer" | "text" | null {
  const normalized = (label ?? "").trim().toLowerCase();
  if (!normalized) return null;
  if (isDealerLabel(normalized)) return "dealer";
  // A tier is drawn as its own badge, so it is not repeated as a plain text label.
  if (readTierLabel(normalized)) return null;

  return "text";
}

function getPublicPlayerLabelColor(label: string) {
  let hash = 0;
  for (let index = 0; index < label.length; index += 1) {
    hash = (hash * 31 + label.charCodeAt(index)) >>> 0;
  }
  const hue = hash % 360;
  return `hsl(${hue} 65% 45%)`;
}

function getPublicPlayersDensity(count: number) {
  if (count <= 6) return "hero";
  if (count <= 13) return "roomy";
  if (count <= 21) return "cozy";
  return "compact";
}

function getPublicPlayerItemClassName({
  hasBadges,
  isEliminated,
  plated = false,
  tier,
}: {
  hasBadges: boolean;
  isEliminated: boolean;
  /** The player picked a plate of their own, drawn in layers instead of the tier's art. */
  plated?: boolean;
  tier?: PlayerTier | null;
}) {
  const classes = [];
  if (!hasBadges) classes.push("public-player-mini-list-item--name-only");
  if (isEliminated) classes.push("public-player-mini-list-item--eliminated");
  // Everyone stands on a plate: the one they picked, or the one of their tier.
  if (!isEliminated) classes.push(plated ? "player-plate-row" : getPlateClass(tier));
  return classes.length > 0 ? classes.join(" ") : undefined;
}

/**
 * One player in the column. A player still at the table stands on the plate they picked
 * in the mini-app, or on their tier's; a player who is out keeps the grey one.
 */
function PublicPlayerRow({
  bountyType,
  isBounty,
  player,
  sheenDelay,
}: {
  bountyType: Parameters<typeof getPublicPlayerBadges>[2];
  isBounty: boolean;
  player: TournamentPlayer;
  sheenDelay: number;
}) {
  const isActive = player.status === "active";
  const plate = isActive ? (player.plate ?? null) : null;
  const { drawing, ref } = usePlateDrawing<HTMLDivElement>(plate);
  const badges = getPublicPlayerBadges(player, isBounty, bountyType);
  const headPrice = isBounty ? getPublicPlayerHeadPrice(player, bountyType) : null;
  const labelKind = getPublicPlayerLabelKind(player.label);
  const labelText = (player.label ?? "").trim();
  // What the player has earned by turning up, unless the club said otherwise.
  const tier = resolvePlayerTier({
    games: player.gamesPlayed,
    label: player.label,
  });
  const hasLeading = labelKind !== null || headPrice !== null || badges.length > 0;

  return (
    <div
      className={getPublicPlayerItemClassName({
        hasBadges: hasLeading,
        isEliminated: player.status === "eliminated",
        plated: Boolean(plate),
        // A player who is out keeps the grey plate: the tier is worn by whoever is
        // still at the table.
        tier: isActive ? tier : null,
      })}
      ref={ref}
      style={getPlatePadding(drawing)}
    >
      {drawing ? <PlateArt drawing={drawing} sheenDelay={sheenDelay} /> : null}
      {hasLeading ? (
        <span className="public-player-badges">
          {labelKind === "dealer" ? (
            <span className="public-player-dealer-button">D</span>
          ) : null}

          {labelKind === "text" ? (
            <span
              className="public-player-label"
              style={{ background: getPublicPlayerLabelColor(labelText) }}
            >
              {labelText}
            </span>
          ) : null}
          {headPrice !== null ? (
            <span className="public-player-head-price" title="Столько PTS даст выбивание сейчас">
              🎯 {formatBountyCount(headPrice)}
            </span>
          ) : null}
          {badges.length > 0 ? <span>{badges.join(" | ")} |</span> : null}
        </span>
      ) : null}
      <PublicPlayerName name={player.name} />
    </div>
  );
}

export function getRotatingPublicTableNumbers(
  players: TournamentPlayer[],
  tablesCount: number,
) {
  const safeTablesCount = Math.max(1, Math.trunc(tablesCount || 1));
  const activeTableNumbers = new Set<number>();

  for (const player of players) {
    if (player.status !== "active") continue;
    const tableNumber = player.table;
    if (tableNumber === null || !Number.isInteger(tableNumber)) continue;
    if (tableNumber < 1 || tableNumber > safeTablesCount) continue;

    activeTableNumbers.add(tableNumber);
  }

  const tableNumbers = Array.from({ length: safeTablesCount }, (_, index) => index + 1)
    .filter((tableNumber) => activeTableNumbers.has(tableNumber));

  return tableNumbers.length > 0 ? tableNumbers : [1];
}

/**
 * Who the board lists: the players still in the game, at the table on show, or all of them
 * once the final table is set (`tableNumber` null). A player who is out leaves the list,
 * so a full table of ten still fits above the re-entry prices.
 */
export function getPublicListedPlayers(players: TournamentPlayer[], tableNumber: number | null) {
  return players
    .filter(
      (player) =>
        player.status === "active" && (tableNumber === null || player.table === tableNumber),
    )
    // The sort is stable, so seats that are not set keep the order the players came in.
    .sort(
      (a, b) =>
        (a.table ?? Number.MAX_SAFE_INTEGER) - (b.table ?? Number.MAX_SAFE_INTEGER)
        || (a.seat ?? Number.MAX_SAFE_INTEGER) - (b.seat ?? Number.MAX_SAFE_INTEGER),
    );
}

export function getPublicChipBankTotal(state: PublicTournamentState) {
  const totalReentries = state.extras.players.reduce((sum, player) => sum + (player.rebuys || 0), 0);
  // Each "double" re-entry adds one extra starting stack on top of the stack
  // already counted via rebuys (a double still counts as a single re-entry event).
  const totalDoubleReentries = state.extras.players.reduce(
    (sum, player) => sum + (player.doubleRebuys || 0),
    0,
  );
  const totalAddonChips = state.extras.players.reduce(
    (sum, player) =>
      sum + (player.addonChipsTotal ?? (player.addons || 0) * state.extras.settings.addonChips),
    0,
  );
  const totalBountyChips = state.extras.players.reduce(
    (sum, player) => sum + (player.bountyChipsTotal || 0),
    0,
  );
  const totalEarlySeatingBonusChips = state.extras.players.reduce(
    (sum, player) => sum + (player.earlySeatingBonusChips ?? 0),
    0,
  );

  return state.extras.players.length > 0
    ? (state.extras.players.length + totalReentries + totalDoubleReentries) * state.tournament.startingStack
      + totalAddonChips
      + totalBountyChips
      + totalEarlySeatingBonusChips
    : state.tournament.startingStack;
}

/**
 * The average stack in play: every chip on the tables shared between the players still
 * in the tournament.
 *
 * It is derived from the bank rather than from the players' own stacks, which the club
 * never updates hand by hand — the bank knows every chip that entered the game
 * (starting stacks, seating bonuses, re-entries, doubles, add-ons and knockout rewards), and the chips of
 * a player who is out have simply moved to whoever knocked them out.
 */
export function getPublicAverageStack(totalChips: number, activePlayers: number) {
  if (activePlayers <= 0) return 0;

  return Math.round(totalChips / activePlayers);
}

function PublicPlayerName({ name }: { name: string }) {
  const label = name || "Без имени";
  const nameRef = useRef<HTMLElement>(null);

  useLayoutEffect(() => {
    const element = nameRef.current;
    const frame = element?.parentElement;
    if (!element || !frame) return;

    function fitName() {
      if (!element || !frame) return;

      element.style.fontSize = "";
      element.style.transform = "";

      const frameWidth = frame.clientWidth;
      const naturalWidth = element.scrollWidth;
      const maxFontSize = Number.parseFloat(getComputedStyle(element).fontSize);

      if (!frameWidth || !naturalWidth || !maxFontSize || naturalWidth <= frameWidth) return;

      const fontRatio = frameWidth / naturalWidth;
      const nextFontSize = Math.max(
        MIN_PUBLIC_PLAYER_NAME_FONT_SIZE,
        Math.floor(maxFontSize * fontRatio * PUBLIC_PLAYER_NAME_FIT_SAFETY * 100) / 100,
      );

      element.style.fontSize = `${nextFontSize}px`;

      const fittedWidth = element.scrollWidth;
      if (fittedWidth > frameWidth) {
        const scale = Math.max(
          MIN_PUBLIC_PLAYER_NAME_SCALE,
          Math.min(1, (frameWidth / fittedWidth) * PUBLIC_PLAYER_NAME_FIT_SAFETY),
        );
        element.style.transform = `scaleX(${scale})`;
      }
    }

    fitName();

    const resizeObserver =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(fitName);
    resizeObserver?.observe(frame);
    window.addEventListener("resize", fitName);

    return () => {
      resizeObserver?.disconnect();
      window.removeEventListener("resize", fitName);
    };
  }, [label]);

  return (
    <span className="public-player-name-frame">
      <strong className="public-player-name" ref={nameRef} title={label}>
        {label}
      </strong>
    </span>
  );
}

function playTone(
  context: AudioContext,
  startAt: number,
  frequency: number,
  duration: number,
  volumeMultiplier: number,
) {
  const oscillator = context.createOscillator();
  const gain = context.createGain();
  const peak = 0.22 * volumeMultiplier;

  oscillator.type = "sine";
  oscillator.frequency.setValueAtTime(frequency, startAt);
  gain.gain.setValueAtTime(0.0001, startAt);
  gain.gain.exponentialRampToValueAtTime(Math.max(0.0002, peak), startAt + 0.02);
  gain.gain.exponentialRampToValueAtTime(0.0001, startAt + duration);
  oscillator.connect(gain);
  gain.connect(context.destination);
  oscillator.start(startAt);
  oscillator.stop(startAt + duration + 0.03);
}

function playBlindAlertSound(context: AudioContext, sound: GeneratedBlindAlertSound, volumeMultiplier: number) {
  const startAt = context.currentTime + 0.02;

  for (const [frequency, offset, duration] of GENERATED_BLIND_ALERT_PATTERNS[sound]) {
    playTone(context, startAt + offset, frequency, duration, volumeMultiplier);
  }
}

function writeAscii(view: DataView, offset: number, value: string) {
  for (let index = 0; index < value.length; index += 1) {
    view.setUint8(offset + index, value.charCodeAt(index));
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";

  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
  }

  return window.btoa(binary);
}

export function getGeneratedBlindAlertAudioUrl(sound: GeneratedBlindAlertSound) {
  const cached = generatedAudioUrlCache.get(sound);
  if (cached) return cached;

  const sampleRate = 22050;
  const tones = GENERATED_BLIND_ALERT_PATTERNS[sound];
  const totalDuration = Math.max(...tones.map(([, offset, duration]) => offset + duration)) + 0.08;
  const samples = Math.ceil(totalDuration * sampleRate);
  const buffer = new ArrayBuffer(44 + samples * 2);
  const view = new DataView(buffer);

  writeAscii(view, 0, "RIFF");
  view.setUint32(4, 36 + samples * 2, true);
  writeAscii(view, 8, "WAVE");
  writeAscii(view, 12, "fmt ");
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true);
  view.setUint16(22, 1, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeAscii(view, 36, "data");
  view.setUint32(40, samples * 2, true);

  for (let sample = 0; sample < samples; sample += 1) {
    const time = sample / sampleRate;
    let value = 0;

    for (const [frequency, offset, duration] of tones) {
      const localTime = time - offset;
      if (localTime < 0 || localTime > duration) continue;

      const attack = Math.min(1, localTime / 0.02);
      const release = Math.min(1, (duration - localTime) / 0.04);
      const envelope = Math.max(0, Math.min(attack, release));
      value += Math.sin(2 * Math.PI * frequency * localTime) * envelope;
    }

    const clamped = Math.max(-1, Math.min(1, value * 0.38));
    view.setInt16(44 + sample * 2, Math.round(clamped * 32767), true);
  }

  const url = `data:audio/wav;base64,${arrayBufferToBase64(buffer)}`;
  generatedAudioUrlCache.set(sound, url);
  return url;
}

export function getPublicSoundIcon({
  sound,
  soundEnabled,
  soundReady,
  volume,
}: {
  sound: BlindAlertSound;
  soundEnabled: boolean;
  soundReady: boolean;
  volume: number;
}) {
  if (sound === "off" || !soundEnabled || !soundReady) return "🔇";
  return volume >= 7 ? "🔊" : volume >= 3 ? "🔉" : "🔈";
}

function createTimerWorker(): Worker | null {
  if (typeof window === "undefined" || typeof Worker === "undefined" || typeof Blob === "undefined" || typeof URL === "undefined") {
    return null;
  }
  try {
    const code = `
      let intervalId = null;
      self.onmessage = (e) => {
        if (e.data === 'start') {
          if (intervalId) clearInterval(intervalId);
          intervalId = setInterval(() => self.postMessage('tick'), 1000);
        } else if (e.data === 'stop') {
          if (intervalId) clearInterval(intervalId);
          intervalId = null;
        }
      };
    `;
    const blob = new Blob([code], { type: "application/javascript" });
    return new Worker(URL.createObjectURL(blob));
  } catch (err) {
    console.warn("Failed to create inline Web Worker:", err);
    return null;
  }
}

/**
 * How far the screen's clock may sit from the server's before a refresh corrects it.
 *
 * A refresh reads the server's time off the `Date` header, which only counts whole
 * seconds: taken every time, it moved the countdown on the wall a second back or
 * forward on every change at the desk. A laptop clock that is really off, or one that
 * slept, is out by more than this and is still put right on the next refresh.
 */
const CLOCK_OFFSET_TOLERANCE_MS = 1500;

export function getSettledClockOffset(currentOffsetMs: number, measuredOffsetMs: number) {
  return Math.abs(measuredOffsetMs - currentOffsetMs) > CLOCK_OFFSET_TOLERANCE_MS
    ? measuredOffsetMs
    : currentOffsetMs;
}

export function PublicScreen({ initialState, serverNowIso, token }: PublicScreenProps) {
  const clockOffsetRef = useRef<number>(0);
  const isFirstRender = useRef(true);
  // The fingerprint of the state on screen, for the pulse to compare against.
  const versionRef = useRef<string | undefined>(initialState.version);
  // When the whole state last arrived, so the slow re-read skips a screen that is fresh.
  const refreshedAtRef = useRef(0);

  if (isFirstRender.current) {
    const clientNow = Date.now();
    const serverTime = new Date(serverNowIso).getTime();
    clockOffsetRef.current = serverTime - clientNow;
    isFirstRender.current = false;
  }

  const [state, setState] = useState(initialState);
  const [now, setNow] = useState(() => new Date(Date.now() + clockOffsetRef.current));
  const [soundEnabled, setSoundEnabled] = useState(
    initialState.extras.settings.blindAlertSound !== "off",
  );
  const [soundReady, setSoundReady] = useState(false);
  const [volume, setVolume] = useState(7); // 1–10, default 7
  const volumeRef = useRef(7);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isCursorHidden, setIsCursorHidden] = useState(false);
  const [displayedTableIndex, setDisplayedTableIndex] = useState(0);
  const audioContextRef = useRef<AudioContext | null>(null);
  const boardRef = useRef<HTMLElement>(null);
  const cursorHideTimeoutRef = useRef<number | null>(null);
  const htmlAudioRef = useRef<HTMLAudioElement | null>(null);
  const lastBlindAlertCueRef = useRef<string | null>(null);
  const isDemo = token === "demo";
  const blindAlertSound = state.extras.settings.blindAlertSound;
  const blindAlertCustomSoundUrl = state.extras.settings.blindAlertCustomSoundUrl;
  const blindAlertSeconds = state.extras.settings.blindAlertSeconds;
  const isBounty = state.extras.settings.isBounty;
  const bountyType = state.extras.settings.bountyType;
  const soundIcon = getPublicSoundIcon({
    sound: blindAlertSound,
    soundEnabled,
    soundReady,
    volume,
  });

  const refresh = useCallback(async () => {
    try {
      const { state: nextState, serverNowIso: nextServerNowIso } = await fetchPublicState(token);
      setState(nextState);
      versionRef.current = nextState.version;
      refreshedAtRef.current = Date.now();
      const clientNow = Date.now();
      const serverTime = new Date(nextServerNowIso).getTime();
      clockOffsetRef.current = getSettledClockOffset(
        clockOffsetRef.current,
        serverTime - clientNow,
      );
      setNow(new Date(Date.now() + clockOffsetRef.current));
      return true;
    } catch (error) {
      console.error(error);
      return false;
    }
  }, [token]);

  useStatePulse({
    enabled: !isDemo,
    intervalMs: statePulseInterval(state.timerState.status, state.extras.players.length),
    refresh,
    token,
    versionRef,
  });

  useEffect(() => {
    const worker = createTimerWorker();
    if (!worker) {
      const tick = window.setInterval(() => {
        setNow(new Date(Date.now() + clockOffsetRef.current));
      }, 1000);
      return () => window.clearInterval(tick);
    }

    worker.postMessage("start");
    worker.onmessage = () => {
      setNow(new Date(Date.now() + clockOffsetRef.current));
    };

    return () => {
      worker.postMessage("stop");
      worker.terminate();
    };
  }, []);

  useEffect(() => {
    function onFullscreenChange() {
      setIsFullscreen(Boolean(document.fullscreenElement));
    }

    document.addEventListener("fullscreenchange", onFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", onFullscreenChange);
  }, []);

  useEffect(() => {
    let wakeLock: any = null;

    async function requestWakeLock() {
      try {
        if (typeof window !== "undefined" && "wakeLock" in navigator) {
          wakeLock = await (navigator as any).wakeLock.request("screen");
          console.log("Wake Lock active");
        }
      } catch (err) {
        console.warn("Wake Lock failed to request:", err);
      }
    }

    requestWakeLock();

    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible" && !wakeLock) {
        requestWakeLock();
      }
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);

    return () => {
      wakeLock?.release();
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  useEffect(() => {
    const board = boardRef.current;
    if (!board) return;

    function clearCursorHideTimeout() {
      if (cursorHideTimeoutRef.current == null) return;
      window.clearTimeout(cursorHideTimeoutRef.current);
      cursorHideTimeoutRef.current = null;
    }

    function scheduleCursorHide() {
      clearCursorHideTimeout();
      cursorHideTimeoutRef.current = window.setTimeout(() => {
        setIsCursorHidden(true);
      }, CURSOR_IDLE_HIDE_MS);
    }

    function revealCursor() {
      setIsCursorHidden(false);
      scheduleCursorHide();
    }

    scheduleCursorHide();
    board.addEventListener("pointermove", revealCursor);
    board.addEventListener("pointerdown", revealCursor);
    document.addEventListener("keydown", revealCursor);

    return () => {
      clearCursorHideTimeout();
      board.removeEventListener("pointermove", revealCursor);
      board.removeEventListener("pointerdown", revealCursor);
      document.removeEventListener("keydown", revealCursor);
    };
  }, []);

  const fullRefreshMs = fullRefreshInterval(state.timerState.status);

  useEffect(() => {
    // In demo mode, we poll frequently since there's no websocket.
    // In production Realtime pushes changes and the pulse catches a missed one; this
    // re-read is for anything neither of them would see — once a minute during a game,
    // every five minutes otherwise.
    const pollInterval = isDemo ? 5000 : fullRefreshMs;
    const poll = window.setInterval(() => {
      // A screen the pulse has refreshed within the interval has nothing to catch up on,
      // and a busy evening costs no extra reads.
      if (!isDemo && Date.now() - refreshedAtRef.current < pollInterval) return;
      void refresh();
    }, pollInterval);

    return () => window.clearInterval(poll);
  }, [fullRefreshMs, isDemo, refresh]);

  useEffect(() => {
    if (isDemo) return;

    const supabase = createSupabaseBrowserClient();
    const channel = supabase
      .channel(`screen:${token}`)
      .on("broadcast", { event: "state-changed" }, () => {
        refresh().catch(() => undefined);
      })
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [isDemo, refresh, token]);

  const { currentLevelIndex, remainingSeconds } = useMemo(() => {
    return getEffectiveTimerState(state.timerState, state.blindLevels, now);
  }, [state.timerState, state.blindLevels, now]);

  const { current, next } = useMemo(
    () => getCurrentAndNextLevel(state.blindLevels, currentLevelIndex),
    [state.blindLevels, currentLevelIndex],
  );
  const roundNumber = useMemo(() => {
    return state.blindLevels
      .slice(0, currentLevelIndex + 1)
      .filter((level) => !level.isBreak).length;
  }, [state.blindLevels, currentLevelIndex]);
  const roundsCount = useMemo(
    () => state.blindLevels.filter((level) => !level.isBreak).length,
    [state.blindLevels],
  );
  // On a break the whole board turns into one announcement: the dealers have to see
  // which chips leave the tables from anywhere in the room.
  const breakChipNotice = useMemo(
    () => getBreakChipRemovalNotice(state.blindLevels, currentLevelIndex),
    [state.blindLevels, currentLevelIndex],
  );
  // On a break the counted tables take the board; until the dealers save the first one
  // the room sees the plain break.
  const chipCountBoard = useMemo(() => {
    if (!state.blindLevels[currentLevelIndex]?.isBreak) return null;

    return buildChipCountBoard({
      bigBlind: findNextPlayLevel(state.blindLevels, currentLevelIndex)?.level.bigBlind,
      chipCount: state.extras.chipCount,
      levelIndex: currentLevelIndex,
      players: state.extras.players,
      tableFormats: readTableFormats(
        state.extras.settings.maxPlayersPerTable,
        state.extras.tableFormats,
        state.extras.settings.tablesCount,
      ),
    });
  }, [currentLevelIndex, state.blindLevels, state.extras]);
  const showReentryInfo = useMemo(
    () =>
      isReentryAvailable(state.timerState, state.blindLevels, now) &&
      roundNumber <= REENTRY_INFO_MAX_ROUND,
    [state.timerState, state.blindLevels, now, roundNumber],
  );
  const secondsToBreak = useMemo(() => {
    if (!current || current.isBreak) return null;

    let total = remainingSeconds;
    for (
      let index = currentLevelIndex + 1;
      index < state.blindLevels.length;
      index += 1
    ) {
      const level = state.blindLevels[index];
      if (level.isBreak) return total;
      total += getLevelDuration(level);
    }

    return null;
  }, [current, remainingSeconds, state.blindLevels, currentLevelIndex]);
  const activePlayers = state.extras.players.filter((player) => player.status === "active");
  const eliminatedPlayers = state.extras.players.filter((player) => player.status === "eliminated");
  const tablesCount = Math.max(1, Math.trunc(state.extras.settings.tablesCount || 1));
  const rotatingTableNumbers = useMemo(
    () => getRotatingPublicTableNumbers(state.extras.players, tablesCount),
    [state.extras.players, tablesCount],
  );
  const displayedTableNumber =
    rotatingTableNumbers[displayedTableIndex % rotatingTableNumbers.length] ?? 1;
  const finalTableSize = getFinalTableSize(state.extras.settings.maxPlayersPerTable);
  const isFinalTableMode = activePlayers.length <= finalTableSize;
  const visiblePublicPlayers = getPublicListedPlayers(
    state.extras.players,
    isFinalTableMode ? null : displayedTableNumber,
  ).slice(0, PUBLIC_PLAYERS_LIMIT);
  const playersDensity = getPublicPlayersDensity(visiblePublicPlayers.length);
  const publicPlayersTitle = isFinalTableMode
    ? "🏆 ФИНАЛЬНЫЙ СТОЛ"
    : `НОМЕР СТОЛА ${displayedTableNumber}`;
  // Until the clock is started the room is still being seated: the board shows the rules
  // of tonight's game, and the clock takes over the moment the admin presses start.
  const modeRules = useMemo(
    () =>
      shouldShowModeRules(state.timerState.status, state.extras.players)
        ? buildModeRules(state)
        : null,
    [state],
  );
  const totalChips = getPublicChipBankTotal(state);
  const averageStack = getPublicAverageStack(totalChips, activePlayers.length);

  useEffect(() => {
    const interval = window.setInterval(() => {
      setDisplayedTableIndex((index) => (index + 1) % rotatingTableNumbers.length);
    }, PUBLIC_TABLE_ROTATION_MS);

    return () => window.clearInterval(interval);
  }, [rotatingTableNumbers.length]);

  async function toggleFullscreen() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      return;
    }

    await boardRef.current?.requestFullscreen();
  }

  const unlockSound = useCallback(async () => {
    const AudioContextClass =
      window.AudioContext ?? (window as AudioWindow).webkitAudioContext;

    if (!AudioContextClass) {
      setSoundReady(true);
      return;
    }

    audioContextRef.current ??= new AudioContextClass();
    if (audioContextRef.current.state === "suspended") {
      await audioContextRef.current.resume();
    }
    setSoundReady(true);
  }, []);

  useEffect(() => {
    function unlock() {
      unlockSound().catch(() => undefined);
    }

    document.addEventListener("pointerdown", unlock, { once: true });
    document.addEventListener("keydown", unlock, { once: true });

    return () => {
      document.removeEventListener("pointerdown", unlock);
      document.removeEventListener("keydown", unlock);
    };
  }, [unlockSound]);

  useEffect(() => {
    if (!soundEnabled || !soundReady) return;

    const cue = getBlindAlertCue({
      currentLevelIndex,
      lastCueKey: lastBlindAlertCueRef.current,
      nextLevelExists: Boolean(next),
      remainingSeconds,
      sound: blindAlertSound,
      status: state.timerState.status,
      warningSeconds: blindAlertSeconds,
    });

    if (!cue) return;

    const playback = getBlindAlertPlayback(blindAlertSound, blindAlertCustomSoundUrl);

    if (!playback) return;

    if (playback.kind === "custom") {
      htmlAudioRef.current?.pause();
      const audio = new Audio(toOwnOriginMediaUrl(playback.url));
      audio.volume = 1;
      htmlAudioRef.current = audio;
      audio.play().then(() => {
        lastBlindAlertCueRef.current = cue;
      }).catch(() => undefined);
      return;
    }

    if (audioContextRef.current?.state === "running") {
      playBlindAlertSound(
        audioContextRef.current,
        playback.sound,
        getBlindAlertVolumeMultiplier(volumeRef.current),
      );
      lastBlindAlertCueRef.current = cue;
      return;
    }

    htmlAudioRef.current?.pause();
    const fallbackAudio = new Audio(getGeneratedBlindAlertAudioUrl(playback.sound));
    fallbackAudio.volume = Math.min(1, 0.18 * getBlindAlertVolumeMultiplier(volumeRef.current));
    htmlAudioRef.current = fallbackAudio;
    fallbackAudio.play().then(() => {
      lastBlindAlertCueRef.current = cue;
    }).catch(() => undefined);
  }, [
    blindAlertCustomSoundUrl,
    blindAlertSeconds,
    blindAlertSound,
    currentLevelIndex,
    next,
    remainingSeconds,
    soundEnabled,
    soundReady,
    state.timerState.status,
  ]);

  function handleSoundButtonClick() {
    if (blindAlertSound === "off") return;

    if (!soundEnabled) {
      setSoundEnabled(true);
      unlockSound().catch(() => undefined);
      return;
    }

    if (!soundReady) {
      unlockSound().catch(() => undefined);
      return;
    }

    setSoundEnabled(false);
  }

  const soundButtonLabel = (() => {
    if (blindAlertSound === "off") return "Звук выключен в настройках";
    if (!soundEnabled) return "Включить звук";
    if (!soundReady) return "Разрешить звук";
    return "Выключить звук";
  })();

  return (
    <main
      className={isCursorHidden ? "public-board public-board--cursor-hidden" : "public-board"}
      ref={boardRef}
    >
      <header className="public-header">
        <div className="public-brand">
          {state.tournament.logoUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img alt="Логотип турнира" src={toOwnOriginMediaUrl(state.tournament.logoUrl)} />
          ) : null}
          <div>
            <h1>{state.tournament.name}</h1>
            <p>🏆 ПОКЕРНЫЙ ТУРНИР</p>
          </div>
        </div>
        <div className="public-center-title">
          ПОКЕР НЕ НА ДЕНЬГИ
        </div>
        <div className="public-header-tools">
          <div className="chip-bank">
            <span>Банк фишек</span>
            <strong>{totalChips.toLocaleString("ru-RU")}</strong>
          </div>
          <div className="chip-bank chip-bank--average">
            <span>Средний стек</span>
            <strong>{averageStack.toLocaleString("ru-RU")}</strong>
          </div>
          <div className="sound-volume-group">
            <button
              aria-label={soundButtonLabel}
              className="public-icon-button"
              type="button"
              title={soundButtonLabel}
              onClick={handleSoundButtonClick}
            >
              {soundIcon}
            </button>
            {blindAlertSound !== "off" && soundEnabled && (
              <input
                aria-label="Громкость звука"
                className="volume-slider"
                max={10}
                min={1}
                step={1}
                style={{ ["--volume-pct" as string]: `${((volume - 1) / 9) * 100}%` }}
                title={`Громкость: ${volume}/10`}
                type="range"
                value={volume}
                onChange={(e) => {
                  const v = Number(e.target.value);
                  setVolume(v);
                  volumeRef.current = v;
                }}
              />
            )}
          </div>
          <button
            aria-label={isFullscreen ? "Выйти из полного экрана" : "Полный экран"}
            className="public-icon-button"
            type="button"
            onClick={() => void toggleFullscreen()}
          >
            {isFullscreen ? "⊞" : "⛶"}
          </button>
        </div>
      </header>
      {state.extras.raffle ? (
        <RaffleStrip raffle={state.extras.raffle} />
      ) : null}

      {chipCountBoard ? (
        <ChipCountBreak
          averageStack={averageStack}
          breakChipNotice={breakChipNotice}
          chipCount={chipCountBoard}
          currentLevelIndex={currentLevelIndex}
          levels={state.blindLevels}
          now={now}
          players={state.extras.players}
          remainingSeconds={remainingSeconds}
          status={state.timerState.status}
          totalChips={totalChips}
        />
      ) : (
        <div className="public-tv-body">
          <BlindsTable
            activePlayers={activePlayers.length}
            currentLevelIndex={currentLevelIndex}
            eliminatedPlayers={eliminatedPlayers.length}
            levels={state.blindLevels}
          />
          {/* No logo here: the header already carries it, and the far tables need the
              centre for the blinds they are playing. */}
          <section className="public-main">
            <TimerDisplay
              current={current}
              next={next}
              remainingSeconds={remainingSeconds}
              roundNumber={roundNumber}
              roundsCount={roundsCount}
              secondsToBreak={secondsToBreak}
              timerState={state.timerState}
            />
          </section>
          <aside className="public-players-panel">
            <div className="public-players-counts">
              <span>🎯 Активные <strong>{activePlayers.length}</strong></span>
              <span>💀 Выбыли <strong>{eliminatedPlayers.length}</strong></span>
            </div>
            <div className="public-final-table">{publicPlayersTitle}</div>
            <div className={`public-player-mini-list public-player-mini-list--${playersDensity}`}>
              {visiblePublicPlayers.map((player, index) => (
                <PublicPlayerRow
                  bountyType={bountyType}
                  isBounty={isBounty}
                  key={player.id}
                  player={player}
                  sheenDelay={index % 7}
                />
              ))}
            </div>
            {showReentryInfo ? (
              <div className="public-reentry-info">
                <div className="public-reentry-info__title">Повторное участие</div>
                <div className="public-reentry-info__rows">
                  {getReentryInfoRows(
                    state.extras.settings.tournamentFormat,
                    state.extras.settings.isBounty,
                  ).map((row) => (
                    <div className="public-reentry-info__row" key={row.label}>
                      <span className="public-reentry-info__label">
                        {row.label}{" "}
                        <span className="public-reentry-info__note">({row.note})</span>
                      </span>
                      <strong className="public-reentry-info__price">{row.price}</strong>
                    </div>
                  ))}
                </div>
                <div className="public-reentry-info__pay">
                  <div className="public-reentry-info__requisites">
                    <span className="public-reentry-info__requisites-title">Реквизиты</span>
                    <span className="public-reentry-info__phone">+7 911 665-17-48</span>
                    <span className="public-reentry-info__bank">Сбер · Марк Вячеславович В.</span>
                  </div>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    alt="QR-код для оплаты"
                    className="public-reentry-info__qr"
                    src={REENTRY_INFO_QR_SRC}
                  />
                </div>
              </div>
            ) : null}
          </aside>
        </div>
      )}
      {/* The floor's own announcement outranks the break one: the room is moving now. Once
          the tables are counted, the chips leaving them move into the count's band. */}
      {state.extras.tableMerge ? (
        <TableMergeOverlay clock={formatClock(remainingSeconds)} merge={state.extras.tableMerge} />
      ) : breakChipNotice && !chipCountBoard ? (
        <div className="public-break-overlay" role="status">
          <span className="public-break-overlay__label">Перерыв</span>
          <strong className="public-break-overlay__notice">{breakChipNotice}</strong>
          <span className="public-break-overlay__clock">{formatClock(remainingSeconds)}</span>
        </div>
      ) : null}
      {modeRules ? (
        <ModeRulesScreen
          isFullscreen={isFullscreen}
          rules={modeRules}
          onToggleFullscreen={() => void toggleFullscreen()}
        />
      ) : null}
      {/* Last, and so on top of everything: a player going out is the newest thing that
          has happened in the room, and it holds the board for five seconds. */}
      <KnockoutOverlay banners={state.extras.knockouts} />
    </main>
  );
}
