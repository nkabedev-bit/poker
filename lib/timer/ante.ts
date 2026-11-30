import type { BlindLevel, BlindTemplate, BlindTemplateLevel } from "@/lib/timer/types";

/**
 * The ante a level gets unless the admin sets another: as big as the big blind. A break
 * has none.
 */
export function defaultAnte(level: Pick<BlindLevel, "bigBlind" | "isBreak">) {
  return level.isBreak ? null : level.bigBlind;
}

/**
 * The ante once the admin types a new big blind.
 *
 * It follows the big blind until the admin gives it a value of its own; that value stays
 * put whatever the big blind becomes. An empty or zero ante has nothing to keep, so it
 * follows too.
 */
export function anteAfterBigBlindChange(
  level: Pick<BlindLevel, "ante" | "bigBlind">,
  bigBlind: number | null,
) {
  const ownAnte = level.ante !== null && level.ante > 0 && level.ante !== level.bigBlind;
  return ownAnte ? level.ante : bigBlind;
}

/**
 * A template's levels with the antes they are played with.
 *
 * Templates saved before the editor had an ante column stored 0 on every level, which
 * only meant there was nowhere to type one, so their levels get the default ante. A
 * template saved since carries `ownAntes` and is taken as it is, a deliberate 0 included.
 */
export function templateLevelsWithAntes(
  template: Pick<BlindTemplate, "levels" | "ownAntes">,
): BlindTemplateLevel[] {
  if (template.ownAntes) return template.levels;

  return template.levels.map((level) => ({ ...level, ante: defaultAnte(level) }));
}
