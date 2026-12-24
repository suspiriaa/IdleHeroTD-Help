// Where buying takes the best wave: every buy list together, each applied after the others (the
// reach headline of the guide).
import { NO_EFFECT, wavesGained } from '../economy/value'
import type { EconomyParams } from '../economy/value'
import type { AccountState } from '../save/types'
import { combineEffects } from './plan'
import type { CurrencyPlan } from './plan'

/** The best wave after the plans, applied together (each after the others). */
export function waveAfter(plans: readonly CurrencyPlan[], account: AccountState, params: EconomyParams): number {
  const together = plans.reduce((effect, plan) => combineEffects(effect, plan.effect), NO_EFFECT)
  return account.progress.bestWave + wavesGained(together, params)
}
