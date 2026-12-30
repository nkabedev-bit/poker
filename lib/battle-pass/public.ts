export const pokerPredictionLabel = "Покерное предсказание";
export const ludoplateLabel = "Лудоплашка";
export const ludoplateWheelAsset = "/plates/ludoplate-wheel.webp";
export const ludoplateProfileHref = "/client/profile/plate";
export const weeklyGameMinutesForSpin = 15 * 60;
export const battlePassRatingMilestone = 6;
export const battlePassRatingPoints = 15;

export const knockoutGoals = {
  "knockouts-2": "2 нокаута",
  "knockouts-4": "4 нокаута",
  "knockouts-6": "6 нокаутов",
} as const;

export type WheelPrize = "pass" | "socks" | "track" | "joke" | "shirt" | "hoodie" | "deck" | "repeat" | "plate" | "discount";
export type BattlePassState = {
  active: boolean;
  week: string;
  knockouts: number;
  games: number;
  bestPlace: number | null;
  completed: string[];
  rewards: number[];
  spins: number;
  lastPrize: WheelPrize | null;
  gameMinutes?: number;
  gameTimeSpinEarned?: boolean;
};
