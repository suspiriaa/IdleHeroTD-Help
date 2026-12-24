import type { TeamSynergy } from '../lib/team-view'
import type { EffectKey, EffectTag } from '../lib/types'

/** The goals a player can pick, in the order the picker shows them. */
export const GOALS = ['dps', 'gold', 'energy', 'exp'] as const satisfies readonly EffectKey[]
export type GoalKey = (typeof GOALS)[number]

/** Keys of `mapData.icons`. */
export type IconKey = 'damage' | 'gold' | 'energy' | 'exp' | 'synergy'

const ICON_BY_EFFECT: Partial<Record<EffectTag, IconKey>> = {
  dps: 'damage',
  gold: 'gold',
  energy: 'energy',
  exp: 'exp',
}

export function iconForEffect(effect: EffectTag): IconKey | null {
  return ICON_BY_EFFECT[effect] ?? null
}

/** `expFactory` -> `Exp Factory`, `kingSlayer` -> `King Slayer`. */
export function humanizeStyle(style: string): string {
  const spaced = style.replace(/([a-z0-9])([A-Z])/g, '$1 $2')
  return spaced.charAt(0).toUpperCase() + spaced.slice(1)
}

/** Larger amounts first; unknown amounts last. */
export function byAmountDesc(left: TeamSynergy, right: TeamSynergy): number {
  if (left.amount === null || right.amount === null) {
    return Number(left.amount === null) - Number(right.amount === null)
  }
  return right.amount - left.amount
}

/** Cards serving the goal (strongest first) and every other active synergy (engine order). */
export function splitByGoal(synergies: readonly TeamSynergy[], goal: GoalKey) {
  return {
    goalCards: synergies.filter((synergy) => synergy.effectKey === goal).sort(byAmountDesc),
    rest: synergies.filter((synergy) => synergy.effectKey !== goal),
  }
}
