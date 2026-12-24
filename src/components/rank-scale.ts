export const RANK_MIN = 1
export const RANK_MAX = 5000
/** Slider positions between two neighbouring stops. */
export const STEPS_PER_SEGMENT = 100

export type StepKey = 'ArrowLeft' | 'ArrowRight' | 'ArrowUp' | 'ArrowDown' | 'PageUp' | 'PageDown' | 'Home' | 'End'

export function clampRank(value: number): number {
  return Math.min(RANK_MAX, Math.max(RANK_MIN, Math.round(value)))
}

/**
 * Slider stops: the synergy tiers (ranks where a tier opens) and the top rank. Every segment between
 * two stops gets the same width on the track, so the low tiers do not crowd its start.
 */
export function rankStops(rankOptions: readonly number[]): number[] {
  const tiers = [...new Set(rankOptions)].filter((rank) => rank > RANK_MIN && rank < RANK_MAX).sort((a, b) => a - b)
  return [RANK_MIN, ...tiers, RANK_MAX]
}

export function sliderMax(stops: readonly number[]): number {
  return (stops.length - 1) * STEPS_PER_SEGMENT
}

export function positionToRank(position: number, stops: readonly number[]): number {
  const clamped = Math.min(sliderMax(stops), Math.max(0, position))
  const segment = Math.min(Math.floor(clamped / STEPS_PER_SEGMENT), stops.length - 2)
  const from = stops[segment]
  const to = stops[segment + 1]
  const share = (clamped - segment * STEPS_PER_SEGMENT) / STEPS_PER_SEGMENT
  return clampRank(from + share * (to - from))
}

export function rankToPosition(rank: number, stops: readonly number[]): number {
  const clamped = clampRank(rank)
  let segment = 0
  while (segment < stops.length - 2 && stops[segment + 1] <= clamped) segment++
  const from = stops[segment]
  const to = stops[segment + 1]
  return Math.round((segment + (clamped - from) / (to - from)) * STEPS_PER_SEGMENT)
}

/** Where stop number `index` sits on the track, in percent. */
export function stopPercent(index: number, stops: readonly number[]): number {
  return (index / (stops.length - 1)) * 100
}

/**
 * Rank after a slider key: arrows move by one rank, Page keys jump to the neighbouring stop,
 * Home/End go to the ends.
 */
export function rankAfterKey(rank: number, key: StepKey, stops: readonly number[]): number {
  switch (key) {
    case 'ArrowRight':
    case 'ArrowUp':
      return clampRank(rank + 1)
    case 'ArrowLeft':
    case 'ArrowDown':
      return clampRank(rank - 1)
    case 'PageUp':
      return stops.find((stop) => stop > rank) ?? RANK_MAX
    case 'PageDown':
      return [...stops].reverse().find((stop) => stop < rank) ?? RANK_MIN
    case 'Home':
      return RANK_MIN
    case 'End':
      return RANK_MAX
  }
}

/**
 * Whether a change of the number box is a step (arrow keys, spin buttons) rather than typing.
 * Typed edits carry an `inputType` such as insertText; steps arrive as a plain input event. An arrow
 * key held down also counts as a step, for browsers that label the event anyway.
 */
export function isStepChange(inputType: string | undefined, arrowKeyDown: boolean): boolean {
  return arrowKeyDown || !inputType
}

/** The highest synergy tier open at `rank`. */
export function synergyTier(rankOptions: readonly number[], rank: number): number | null {
  const open = rankOptions.filter((option) => option <= rank)
  return open.length > 0 ? Math.max(...open) : null
}

/** How many combat styles `rank` unlocks, and the one that unlocks last (null when none). */
export function openStyles(unlockRanks: Readonly<Record<string, number>>, rank: number) {
  const open = Object.entries(unlockRanks)
    .filter(([, unlock]) => unlock <= rank)
    .sort(([, left], [, right]) => left - right)
  return { count: open.length, top: open.at(-1)?.[0] ?? null }
}
