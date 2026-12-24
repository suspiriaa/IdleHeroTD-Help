// The divine roll that follows an ultra proc in the gold, exp and energy chains (goals.json procRoll,
// divineGoldChance, divineExpChance, divineEnergy and their amounts): a chance in percentage points, as the
// game sums it from the team aggregates and the account (ci::bfa, ci::bfj, ci::bfp), and the amount
// multiplier 3 × team × account (ci::bfb, ci::bfk, ci::bfq) with the chance overflow. The methods read no
// killer, so one environment gives the roll of every kill.
import { mul32 } from './f32'
import type { ReadEnv } from './reads'
import { overflowFactor, runMethod } from './stats'
import { goalsTerm } from './tables'
import { termMethod } from './wave'
import type { Precision } from './accumulate'

export type DivineGoal = 'gold' | 'exp' | 'energy'

export interface DivineRoll {
  /** The chance in percentage points. */
  chance: number
  /** The amount multiplier, the chance overflow included. */
  amount: number
}

// goals.json terms of the chance and of the amount, and the precision the amount method computes in.
const TERMS: Record<DivineGoal, { chance: string; amount: string; precision: Precision }> = {
  gold: { chance: 'divineGoldChance', amount: 'divineGoldAmount', precision: 'double' },
  exp: { chance: 'divineExpChance', amount: 'divineExpAmount', precision: 'single' },
  energy: { chance: 'divineEnergy', amount: 'divineEnergyAmount', precision: 'single' },
}

/** The divine roll of a goal; chance 0 (a neutral account) when nothing raises it. */
export function divineRoll(env: ReadEnv, goal: DivineGoal): DivineRoll {
  const spec = TERMS[goal]
  const chance = runMethod(termMethod(goalsTerm(env.tables, spec.chance), spec.chance), env, 'int', { mode: 'sum' })
  const amount = runMethod(termMethod(goalsTerm(env.tables, spec.amount), spec.amount), env, spec.precision, { mode: 'product' })
  const overflow = overflowFactor(env, 'chanceOverflow', chance)
  return { chance, amount: spec.precision === 'single' ? mul32(amount, overflow) : amount * overflow }
}
