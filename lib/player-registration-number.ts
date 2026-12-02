/**
 * The numbers of one evening, which are the players it can hold.
 *
 * Every number used during the evening stays reserved for the draw and results,
 * including numbers held by eliminated players. Keep this limit in sync with
 * the database's append_tournament_player function.
 */
export const REGISTRATION_NUMBERS_PER_EVENING = 99;

export type PlayerWithRegistrationNumber = {
  name: string;
  registrationNumber?: number | null;
};

export function formatPlayerNameWithRegistrationNumber(player: PlayerWithRegistrationNumber) {
  const registrationNumber = Number(player.registrationNumber);
  if (!Number.isInteger(registrationNumber) || registrationNumber <= 0) {
    return player.name;
  }

  return `#${registrationNumber} ${player.name}`;
}

/**
 * Whether the club has called this player by a number tonight.
 *
 * The number is handed out at the door together with the ticket, so it is what tells a
 * player who came from one who only signed up: somebody who never turned up stays on
 * the roster without one.
 */
export function hasRegistrationNumber(player: PlayerWithRegistrationNumber) {
  const registrationNumber = Number(player.registrationNumber);
  return Number.isInteger(registrationNumber) && registrationNumber > 0;
}
