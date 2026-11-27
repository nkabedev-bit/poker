import type { FinalBoardAction } from "@/lib/final-board/actions";
import { formatLevelsText } from "@/lib/final-board/setup-text";
import type { FinalBoardState } from "@/lib/final-board/state";

/**
 * The final's settings as the control screens edit them: plain strings, as typed, until
 * saved. Shared by the desk's "Ещё" tab and the web control page.
 */
export type FinalSetupForm = {
  addonPrice: string;
  addonStack: string;
  levelsText: string;
  playersText: string;
  startingStack: string;
  title: string;
};

export function toSetupForm(state: FinalBoardState): FinalSetupForm {
  const number = (value: number) => (value > 0 ? String(value) : "");

  return {
    addonPrice: number(state.addonPrice),
    addonStack: number(state.addonStack),
    levelsText: formatLevelsText(state.levels),
    playersText: state.players.map((player) => player.name).join("\n"),
    startingStack: number(state.startingStack),
    title: state.title,
  };
}

/** "30 000", "30000" and "30k-ish" typos alike read as the digits in them. */
export function readStack(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits ? Number(digits) : 0;
}

export function toSetupAction(form: FinalSetupForm): FinalBoardAction {
  return {
    addonPrice: readStack(form.addonPrice),
    addonStack: readStack(form.addonStack),
    levelsText: form.levelsText,
    playersText: form.playersText,
    startingStack: readStack(form.startingStack),
    title: form.title,
    type: "setup",
  };
}

/** How many finalists the screen has seats for. */
export const FINAL_SCREEN_SEATS = 10;
