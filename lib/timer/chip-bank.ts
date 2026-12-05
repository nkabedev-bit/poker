import type { Tournament, TournamentExtras } from "@/lib/timer/types";

export function getPublicChipBankTotal({ extras, tournament }: {
  extras: Pick<TournamentExtras, "players" | "settings" | "shotoutFinalStartedAt" | "shotoutFinalChipBank">;
  tournament: Pick<Tournament, "startingStack">;
}) {
  if (extras.shotoutFinalStartedAt && extras.shotoutFinalChipBank != null) {
    return extras.players.reduce((sum, player) => sum + (
      player.shotoutOpeningBountyChips === undefined ? 0 : (player.bountyChipsTotal ?? 0) - player.shotoutOpeningBountyChips
    ), extras.shotoutFinalChipBank);
  }

  const totalReentries = extras.players.reduce((sum, player) => sum + (player.rebuys || 0), 0);
  // Each "double" re-entry adds one extra starting stack on top of the stack
  // already counted via rebuys (a double still counts as a single re-entry event).
  const totalDoubleReentries = extras.players.reduce(
    (sum, player) => sum + (player.doubleRebuys || 0),
    0,
  );
  const totalAddonChips = extras.players.reduce(
    (sum, player) =>
      sum + (player.addonChipsTotal ?? (player.addons || 0) * extras.settings.addonChips),
    0,
  );
  const totalBountyChips = extras.players.reduce(
    (sum, player) => sum + (player.bountyChipsTotal || 0),
    0,
  );
  const totalEarlySeatingBonusChips = extras.players.reduce(
    (sum, player) => sum + (player.earlySeatingBonusChips ?? 0),
    0,
  );

  return extras.players.length > 0
    ? (extras.players.length + totalReentries + totalDoubleReentries) * tournament.startingStack
      + totalAddonChips
      + totalBountyChips
      + totalEarlySeatingBonusChips
    : tournament.startingStack;
}
