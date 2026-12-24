// What buying moves in the save values the ban rules read: the best wave after every buy list
// together (the reach headline uses the same sum), each spend statistic after its list, and the
// most energy held, which a day of income can raise to the whole day's budget.
import { NO_EFFECT, wavesGained } from '../economy/value'
import type { EconomyParams } from '../economy/value'
import { FIXED_FIELDS } from '../save/model-fields'
import type { AccountState, CurrencyId } from '../save/types'
import { combineEffects } from './plan'
import type { CurrencyPlan } from './plan'
import type { SpendCap } from './spend-caps'
import { budgetOf } from './summary'
import type { AdvisorModel, Horizon } from './types'

/** The horizon the ban rule projections look ahead with. */
export const PROJECTION_HORIZON: Horizon = '1d'
/** Prices are whole amounts; this absorbs the rounding of a sum taken in log space. */
const WHOLE_AMOUNT_SLACK = 1e-6

/** A currency's plan and the spend cap it was planned under. */
export interface CappedPlan {
  currency: CurrencyId
  cap: SpendCap | null
  plan: CurrencyPlan
}

/** The best wave after the plans, applied together (each after the others). */
export function waveAfter(plans: readonly CurrencyPlan[], account: AccountState, params: EconomyParams): number {
  const together = plans.reduce((effect, plan) => combineEffects(effect, plan.effect), NO_EFFECT)
  return account.progress.bestWave + wavesGained(together, params)
}

/** What a plan spends, as the whole amount its prices add up to. */
const wholeSpend = (plan: CurrencyPlan): number => Math.max(0, Math.ceil(10 ** plan.spendLog10 - WHOLE_AMOUNT_SLACK))

/** A spend statistic after a plan: the amount spent so far plus the plan's cost. */
export const spentAfter = (cap: SpendCap, plan: CurrencyPlan): number => cap.current + wholeSpend(plan)

/** How much more may be spent after the plan while staying below the cap's threshold (never below 0). */
export const roomLeftAfter = (cap: SpendCap, plan: CurrencyPlan): number => Math.max(0, cap.headroom - wholeSpend(plan))

// The highest balance a day can bring for each currency whose highest balance the save keeps.
function heldValues(currencies: readonly CurrencyId[], account: AccountState, model: AdvisorModel): Array<[string, number]> {
  return currencies.flatMap((currency): Array<[string, number]> => {
    const field = model.currencies[currency]?.heldField
    const current = field ? account.banInputs[field] : undefined
    if (!field || typeof current !== 'number' || Number.isNaN(current)) return []
    return [[field, Math.max(current, 10 ** budgetOf(currency, account, model, PROJECTION_HORIZON).budgetLog10)]]
  })
}

/**
 * Values after a day's plans, by save field, for the fields buying moves: the best wave (all plans
 * together), the spend statistics, and the most energy held (the day's whole budget held at once).
 */
export function projectedValues(dayPlans: readonly CappedPlan[], account: AccountState, model: AdvisorModel, params: EconomyParams): Record<string, number> {
  const spent = dayPlans.flatMap(({ cap, plan }): Array<[string, number]> => (cap ? [[cap.field, spentAfter(cap, plan)]] : []))
  const held = heldValues(Object.keys(model.currencies) as CurrencyId[], account, model)
  const wave = waveAfter(dayPlans.map(({ plan }) => plan), account, params)
  return { ...Object.fromEntries(held), ...Object.fromEntries(spent), [FIXED_FIELDS.bestWave]: wave }
}
