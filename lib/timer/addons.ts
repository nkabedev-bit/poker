export const MAX_ADDON_CHIPS = 2_147_483_647;

export function readAddonChips(value: number) {
  return Number.isInteger(value) && value > 0 && value <= MAX_ADDON_CHIPS ? value : 0;
}
