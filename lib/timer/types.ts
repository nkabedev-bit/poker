import type { EventTemplate } from "@/lib/events/templates";
import type { PaymentMethod } from "@/lib/finance/payment-method";
import type { KnockoutBanner } from "@/lib/knockouts/banner";
import type { ScreenDeck } from "@/lib/mystery/screen";
import type { BountySpecial } from "@/lib/timer/bounty-special";
import type { PlateChoice } from "@/lib/players/plates";
import type { Raffle } from "@/lib/raffle/raffle";
import type { UpcomingTournamentAnnouncement } from "@/lib/timer/upcoming-announcements";

export type TimerStatus =
  | "not_started"
  | "running"
  | "paused"
  | "break"
  | "finished";

export type RegistrationStatus = "open" | "closed";

export type BlindAlertSound = "standard" | "double" | "chime" | "custom" | "off";

export type BountyType = "standard" | "mystery" | "dealer" | "wanted" | "progressive";

// Tournament format presets: PHOENIX — no addons, 1 regular re-entry; DEEP STACK — no
// addons, 3 regular re-entries. Both disable the double (x2) re-entry option. FREEROLL
// plays like a regular tournament and only differs in money: the entry ticket is free,
// so nothing is charged for it in the finance sheet.
export type TournamentFormat = "regular" | "phoenix" | "deepstack" | "freeroll" | "shotout";

// The seven tournaments the club runs. Picking one prefills the settings below, and the
// choice is kept: it names the tournament type, which is what decides the medal its
// winner is awarded.
export type TournamentPresetName =
  | "phoenix"
  | "deepstack"
  | "bounty"
  | "progressive"
  | "mystery"
  | "freeroll"
  | "lastchance";

/**
 * The PTS templates a tournament type plays for, by name. Re-saving a template under its
 * name gives it a new id, so the name is what stays put.
 */
export type PtsPresetTemplates = {
  bounty: string | null;
  places: string | null;
};

export type BlindLevel = {
  id: string;
  levelOrder: number;
  smallBlind: number | null;
  bigBlind: number | null;
  ante: number | null;
  reentryCloses: boolean;
  doubleReentryAvailable?: boolean;
  durationSeconds: number;
  isBreak: boolean;
  breakDurationSeconds: number | null;
};

export type BlindTemplateLevel = Omit<BlindLevel, "id">;

/**
 * As much of a level as the clock needs to count it down.
 *
 * The client mini-app is served a narrower level than the screen in the hall — a phone
 * has no use for re-entry rules — and the same countdown has to work off both.
 */
export type TimerLevel = Pick<
  BlindLevel,
  "breakDurationSeconds" | "durationSeconds" | "isBreak"
>;

export type BlindTemplate = {
  id: string;
  name: string;
  levels: BlindTemplateLevel[];
  /**
   * Set on templates saved since the editor has an ante column: their antes are the
   * admin's. Older templates hold 0 everywhere and are read with the default ante.
   */
  ownAntes?: boolean;
};

export type Tournament = {
  id: string;
  name: string;
  logoUrl: string | null;
  startingStack: number;
  registrationMinutes: number;
  registrationStatus: RegistrationStatus;
  publicToken: string;
};

export type TournamentPlayer = {
  id: string;
  name: string;
  stack: number;
  /** Chips added for taking the first seat before the game started. */
  earlySeatingBonusChips?: number;
  table: number | null;
  seat: number | null;
  rebuys: number;
  doubleRebuys?: number;
  addons: number;
  /** Amounts of recorded add-ons, in purchase order. Older add-ons may only have a total. */
  addonChipAmounts?: number[];
  addonChipsTotal?: number;
  bountyChipsTotal?: number;
  bountyCount: number;
  mysteryBountyPoints?: number;
  // Progressive Bounty: knockouts scored on the CURRENT bullet, which set the price of
  // this player's own head. Reset to 0 on a re-entry; `bountyCount` keeps the total.
  progressiveKnockouts?: number;
  status: "active" | "eliminated";
  finishPlace: number | null;
  shotoutExitOrder?: number;
  shotoutTable?: number;
  shotoutTablePlace?: number;
  shotoutOpeningBountyChips?: number;
  registrationNumber?: number | null;
  /**
   * Numbers this player was called by earlier tonight, kept so that a number handed back
   * is not given to somebody else an hour later.
   */
  previousRegistrationNumbers?: number[];
  registeredVia?: "admin" | "client_bot";
  telegramId?: number | null;
  /**
   * The club account this seat belongs to. Set for anyone seated from a sign-up, and the
   * only way to tell two web players apart — they have no Telegram id between them.
   */
  accountId?: string | null;
  label?: string | null; // custom display marker for the public screen (e.g. "дилер")
  // Venue card handed out at the door for the evening; the code is printed on the card
  // and the card is reused by whoever comes next.
  cardCode?: string | null;
  /**
   * Set when the player came in on a "1+1": one ticket for two, and the pair splits its
   * price in half. Their seat and registration number are like anybody else's — this
   * only decides what they owe.
   */
  duoTicket?: boolean;
  /** Games this player has behind them, filled in for the screen rather than stored. */
  gamesPlayed?: number;
  /**
   * Games the player had behind them when they joined tonight's roster, counted the way
   * their profile counts them. Their status, and with it what they pay, is read from
   * this: kept for the evening, so the price does not move under the desk.
   */
  statusGames?: number;
  /** The poster's promotion covered this player's entry when they joined the roster. */
  entryWaived?: boolean;
  entryPriceOverride?: number;
  entryDiscount?: 50;
  /** The player's event sign-up covers one regular re-entry during this game. */
  freeReentry?: boolean;
  /** The plate the player picked in the mini-app, filled in for the screen rather than stored. */
  plate?: PlateChoice | null;
  /** Set when the entry was paid with a free pass, so the desk charges nothing for it. */
  freePass?: "regular" | null;
  /**
   * Set when the free pass was spent at the cashier desk during payment rather than at
   * seating, so taking the payment tick back returns the pass to the player's account.
   */
  freePassAtPayment?: boolean;
  /**
   * Set once the player has settled up. Payment happens at the break that closes
   * re-entries and add-ons, so nothing is bought after it and the bill cannot change.
   */
  paid?: boolean;
  /**
   * When the desk ticked the payment, as an ISO string; cleared when the tick is taken
   * back. The settling list puts the latest payment first, so the player just marked is
   * where the admin is looking. Players who paid before it was kept have none.
   */
  paidAt?: string | null;
  paymentMethod?: PaymentMethod | null;
};

export type ScheduleVersion = { effectiveFrom: string; text: string };

/**
 * The technical pause the floor calls to break a table up and reseat the room.
 *
 * It is not a level of its own: the clock stops where it stands and the screens turn
 * into one announcement, the same way a break does.
 */
export type TableMerge = {
  startedAt: string;
  /** The table broken up, when the app did the reseating rather than the desk. */
  brokenTable?: number;
  /** Who goes where, in the order the room reads it: table by table, seat by seat. */
  moves?: TableMove[];
};

/** One player sent to a new chair when their table was broken up. */
export type TableMove = {
  name: string;
  playerId: string;
  seat: number;
  /** The chair as the dealer calls it at that table tonight: "3", or "2/3" short-handed. */
  seatLabel: string;
  table: number;
};

/**
 * The chip count of a break: the dealers enter every stack at their table, and the hall's
 * screen shows the room table by table.
 *
 * The stacks themselves live on the players (`stack`); this only says which tables have
 * been counted, on which break, and whether the floor took the count off the screen.
 */
export type ChipCount = {
  /** The break the tables were counted on: the next break starts the count afresh. */
  levelIndex: number;
  /** Taken off the hall's screen by the floor until this break ends. */
  hidden: boolean;
  /** Keyed by table number. */
  tables: Record<string, ChipCountMark>;
};

export type ChipCountMark = { countedAt: string; countedBy: string | null };

export type TournamentExtras = {
  blindTemplates: BlindTemplate[];
  /** Saved posters the club reuses week after week, dated afresh each time. */
  eventTemplates: EventTemplate[];
  /** The draw showing on the big screen right now, if one is running. */
  raffle: Raffle | null;
  /** Set while the room is being reseated, so every screen says so and the clock waits. */
  tableMerge: TableMerge | null;
  shotoutFinalStartedAt?: string | null;
  shotoutFinalChipBank?: number | null;
  /** The stacks counted on a break, table by table; written by save_table_chip_count. */
  chipCount?: ChipCount | null;
  /**
   * The last few knockouts, newest last, for the hall's screen to announce.
   *
   * Kept as a short list rather than a single slot: two players can go out between one
   * refresh and the next, and the room should hear about both.
   */
  knockouts: KnockoutBanner[];
  /**
   * The format each table is dealt in, where the desk changed it tonight: one entry per
   * table, null (or missing) where the table still follows `settings.maxPlayersPerTable`.
   */
  tableFormats?: Array<number | null>;
  /** The draws already held tonight — one of each kind is all a tournament gets. */
  raffleHistory: Raffle[];
  clientBot: {
    ratingUrl: string;
    scheduleText: string;
    scheduleVersions: ScheduleVersion[];
  };
  settings: {
    addonChips: number;
    addonEnabled: boolean;
    addonMinutes: number;
    addonPrice: number;
    blindAlertCustomSoundName: string | null;
    blindAlertCustomSoundUrl: string | null;
    blindAlertSeconds: number;
    blindAlertSound: BlindAlertSound;
    buyIn: number;
    // What a "1+1" costs for the pair; each of the two pays half of it.
    duoBuyIn: number;
    // Price of the double (x2) re-entry; a single re-entry costs `rebuyPrice`.
    doubleRebuyPrice: number;
    bountyType: BountyType;
    bountySpecial?: BountySpecial | null;
    mysteryScreen?: ScreenDeck;
    /**
     * Whether the club hands out its printed QR cards tonight.
     *
     * Off, the desk works from a list of names instead of a scanner: the card was only
     * ever a fast way to find a player, and everything owed is counted on the player
     * either way.
     */
    cardsEnabled: boolean;
    funGame: boolean;
    isBounty: boolean;
    maxPlayersPerTable: number;
    maxAddons: number;
    maxReentries: number;
    highrollerScoring?: boolean;
    pointsGuarantee: number;
    rebuyPrice: number;
    reentryEnabled: boolean;
    sheetsSessionStartedAt: string | null;
    statsCountedAt: string | null;
    tablesCount: number;
    shotoutFinal?: {
      stack: number;
      templateId: string;
      levels: BlindTemplateLevel[];
    } | null;
    tournamentPreset: TournamentPresetName | null;
    tournamentFormat: TournamentFormat;
  };
  players: TournamentPlayer[];
  /**
   * The roster of the evening that just ended, kept for the desk alone.
   *
   * The last hand does not end the evening for the desk: half the room has yet to
   * settle up. The roster itself is cleared at the finish, because the next tournament
   * is already being seated by then — so what the desk works from is this copy, and it
   * stops being read once its hour is up.
   */
  settling?: {
    closesAt: string;
    players: TournamentPlayer[];
    scoring?: {
      bountyPoints: number;
      bountySpecial?: boolean;
      bountyType: BountyType;
      highrollerScoring?: boolean;
      pointsGuarantee: number;
      shotoutTables?: number;
      sessionStartedAt: string | null;
    };
  };
  // Persistent per-guest display labels keyed by normalized nickname (e.g. "дилер").
  // Survives the roster wipe on tournament finish so regular guests keep their marker.
  playerLabels: Record<string, string>;
  prizes: Array<{
    bonuses: string[];
    place: number;
  }>;
  pts: {
    bountyPoints: number;
    bountyTemplates: Array<{
      bountyPoints: number;
      id: string;
      name: string;
    }>;
    chatId: string;
    enabled: boolean;
    firstPlace: number;
    placePoints: number[];
    placeTemplates: Array<{
      id: string;
      name: string;
      placePoints: number[];
    }>;
    /**
     * The saved templates each tournament type plays for. Picking that type in the
     * settings puts its points in, so the scale cannot be left over from the last game.
     */
    presetTemplates: Partial<Record<TournamentPresetName, PtsPresetTemplates>>;
    secondPlace: number;
    templates: Array<{
      bountyPoints: number;
      id: string;
      name: string;
      placePoints: number[];
    }>;
    thirdPlace: number;
  };
};

export type TimerState = {
  status: TimerStatus;
  currentLevelIndex: number;
  levelStartedAt: string | null;
  pausedRemainingSeconds: number | null;
  registrationClosesAt: string | null;
  finishedAt: string | null;
};

export type PublicTournamentState = {
  tournament: Tournament;
  timerState: TimerState;
  blindLevels: BlindLevel[];
  extras: TournamentExtras;
  lateEntryStage?: string;
  lateEntryUntil?: string;
  /** Upcoming published club posters after tonight's game. */
  upcomingAnnouncements?: UpcomingTournamentAnnouncement[];
  /** Client Telegram bot username (without @) for the signup QR on announcement slides. */
  signupBotUsername?: string | null;
  /** Data URL of the QR code pointing to the club's Telegram bot for quick signup. */
  signupQrDataUrl?: string | null;
  /** Data URL of the QR code pointing to the club's Telegram channel for announcements. */
  channelQrDataUrl?: string | null;
  /**
   * The fingerprint this state was read at, which the screen's pulse compares against.
   * Missing in the demo and when it could not be read; the screen then refreshes once.
   */
  version?: string;
};
