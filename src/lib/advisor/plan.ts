// The buy list of one currency, chosen greedily. Each step looks at the next level (or block of
// levels) of every upgrade paid in that currency whose gates are open, and buys the one with the most
// fractional waves per unit spent; the effects add up from the account as it is, so every step is
// valued after the steps before it. A step never spends more than the budget left, and when one
// level is cheap a block is bought instead: the most levels that cost at most 1/20 of the budget left.
// The list shows one row per upgrade (all its steps together), sorted by the waves it gains.
import { costContext, costOfLevelsLog10, isMaxed } from '../economy/costs'
import { log10Sub, log10Sum } from '../economy/log-number'
import {
  NO_EFFECT, accountParams, fractionalWave, log10HpAtFractional, reachOf, upgradeEffect, wavesGained, wavesGainedFractional,
} from '../economy/value'
import type { EconomyParams, UpgradeEffect } from '../economy/value'
import type { CostContext } from '../economy/costs'
import type { TreeModel, UpgradeCell } from '../economy/types'
import type { AccountState } from '../save/types'
import { stepLimit } from './gates'
import type { AdvisorModel, BuyRow, Offer } from './types'

/** The greedy stops after this many steps (a step is one upgrade, one level or one block). */
export const MAX_STEPS = 200
/** A block spends at most 1/20 of the budget left. */
const BLOCK_SHARE_LOG10 = Math.log10(20)

/** What every plan of one account shares. */
export interface PlanContext {
  account: AccountState
  model: AdvisorModel
  /** The economy inputs of the account as it is; all effects are measured from here. */
  params: EconomyParams
  /** The fractional wave of the account as it is. */
  startPosition: number
}

interface Step {
  offer: Offer
  fromLevel: number
  toLevel: number
  costLog10: number
  /** The effect of this step alone. */
  effect: UpgradeEffect
  /** The fractional wave after this step and the steps before it. */
  position: number
  gain: number
  banAtLevel: number | null
}

interface PlanState {
  levels: Readonly<Record<string, number>>
  /** Economy inputs after the steps so far (the gold exponent follows the level cost). */
  params: EconomyParams
  /** All steps so far, as one effect on the account as it is. */
  effect: UpgradeEffect
  position: number
  budgetLog10: number
}

export interface CurrencyPlan {
  rows: BuyRow[]
  totalWaves: number
  /** All steps as one effect on the account as it is. */
  effect: UpgradeEffect
  /** What all steps cost together, log10 (-Infinity for no step). */
  spendLog10: number
  /** The first step each upgrade offered, with the whole waves it gains on its own. */
  openings: Opening[]
}

/** The first step of one upgrade: its levels, cost, whole waves on its own, and the ban cap it stops below. */
export interface Opening {
  upgradeId: string
  fromLevel: number
  toLevel: number
  costLog10: number
  waves: number
  banAtLevel: number | null
}

const openingOf = (step: Step, plan: PlanContext): Opening => ({
  upgradeId: step.offer.upgrade.id,
  fromLevel: step.fromLevel,
  toLevel: step.toLevel,
  costLog10: step.costLog10,
  waves: wavesGained(step.effect, plan.params),
  banAtLevel: step.banAtLevel,
})

export function combineEffects(a: UpgradeEffect, b: UpgradeEffect): UpgradeEffect {
  return {
    damageLog10: a.damageLog10 + b.damageLog10,
    bhcFactor: a.bhcFactor * b.bhcFactor,
    skipDelta: a.skipDelta + b.skipDelta,
    flatHpFactor: a.flatHpFactor * b.flatHpFactor,
    bhdFactor: a.bhdFactor * b.bhdFactor,
  }
}

/** The fractional wave an effect on the account as it is reaches. */
export function positionOf(effect: UpgradeEffect, params: EconomyParams): number {
  const { targetLog10, curve } = reachOf(effect, params)
  return fractionalWave(targetLog10, curve)
}

// The most levels after `level`, up to `topLevel`, whose cost stays within capLog10; at least one.
function blockTop(tree: TreeModel, cell: UpgradeCell, level: number, topLevel: number, ctx: CostContext, capLog10: number): number {
  const costTo = (to: number): number => costOfLevelsLog10(tree, cell, level, to, ctx)
  if (costTo(topLevel) <= capLog10) return topLevel
  let low = level + 1
  let high = topLevel
  if (costTo(low) > capLog10) return low
  while (high - low > 1) {
    const middle = Math.floor((low + high) / 2)
    if (costTo(middle) <= capLog10) low = middle
    else high = middle
  }
  return low
}

function levelIn(levels: Readonly<Record<string, number>>, field: string): number {
  const level = levels[field]
  if (!Number.isInteger(level) || level < 0) throw new Error(`the account has no level for ${field}`)
  return level
}

function candidate(offer: Offer, state: PlanState, plan: PlanContext): Step | null {
  const { upgrade, cell, tree } = offer
  const level = levelIn(state.levels, upgrade.saveField)
  const ctx = costContext(upgrade, cell, state.levels)
  if (isMaxed(upgrade, cell, level, ctx)) return null
  const { account } = plan
  const inputs = { bestWave: account.progress.bestWave, levels: state.levels, flags: account.flags, banInputs: account.banInputs }
  const limit = stepLimit(upgrade, cell, ctx.maxLevel, inputs)
  if (!limit || limit.topLevel <= level) return null
  const toLevel = blockTop(tree, cell, level, limit.topLevel, ctx, state.budgetLog10 - BLOCK_SHARE_LOG10)
  const costLog10 = costOfLevelsLog10(tree, cell, level, toLevel, ctx)
  if (!(costLog10 <= state.budgetLog10)) return null
  const effect = upgradeEffect(upgrade, cell, level, toLevel, state.params)
  const position = positionOf(combineEffects(state.effect, effect), plan.params)
  const gain = position - state.position
  return gain > 0 ? { offer, fromLevel: level, toLevel, costLog10, effect, position, gain, banAtLevel: limit.banAtLevel } : null
}

// Most fractional waves per unit spent, compared in log space; ties go to the larger gain.
function best(steps: Step[]): Step | null {
  const score = (step: Step): number => Math.log10(step.gain) - step.costLog10
  return steps.reduce<Step | null>((top, step) => {
    if (top === null) return step
    const better = score(step) > score(top) || (score(step) === score(top) && step.gain > top.gain)
    return better ? step : top
  }, null)
}

function afterStep(state: PlanState, step: Step, plan: PlanContext): PlanState {
  const levels = { ...state.levels, [step.offer.upgrade.saveField]: step.toLevel }
  return {
    levels,
    params: accountParams({ ...plan.account, levels }, plan.model),
    effect: combineEffects(state.effect, step.effect),
    position: step.position,
    budgetLog10: step.costLog10 >= state.budgetLog10 ? -Infinity : log10Sub(state.budgetLog10, step.costLog10),
  }
}

// The damage multiplier (log10) that reaches the same fractional wave as `after`, on the curve of `before`.
function equivalentLog10(before: UpgradeEffect, after: UpgradeEffect, params: EconomyParams): number {
  const from = reachOf(before, params)
  return log10HpAtFractional(positionOf(after, params), from.curve) - from.targetLog10
}

// All steps of one upgrade as one row, valued on their own from the account as it is.
function rowOf(group: Step[], plan: PlanContext): { row: BuyRow; fractional: number } {
  const effect = group.reduce((total, step) => combineEffects(total, step.effect), NO_EFFECT)
  const waves = wavesGained(effect, plan.params)
  const fractional = wavesGainedFractional(effect, plan.params)
  const last = group[group.length - 1]
  const row: BuyRow = {
    upgradeId: last.offer.upgrade.id,
    tree: last.offer.upgrade.tree,
    fromLevel: group[0].fromLevel,
    toLevel: last.toLevel,
    costLog10: log10Sum(group.map((step) => step.costLog10)),
    damageLog10Equivalent: equivalentLog10(NO_EFFECT, effect, plan.params),
    waves,
    lessThanOneWave: waves === 0 && fractional > 0,
    banAtLevel: last.banAtLevel,
  }
  return { row, fractional }
}

// One row per upgrade, most waves first; the fractional gain breaks ties.
function rowsOf(steps: Step[], plan: PlanContext): BuyRow[] {
  const ids = [...new Set(steps.map((step) => step.offer.upgrade.id))]
  const valued = ids.map((id) => rowOf(steps.filter((step) => step.offer.upgrade.id === id), plan))
  return valued.sort((a, b) => b.row.waves - a.row.waves || b.fractional - a.fractional).map((entry) => entry.row)
}

/** The greedy buy list of the offers of one currency with a budget (log10). */
export function planCurrency(offers: Offer[], budgetLog10: number, plan: PlanContext): CurrencyPlan {
  let state: PlanState = { levels: plan.account.levels, params: plan.params, effect: NO_EFFECT, position: plan.startPosition, budgetLog10 }
  const steps: Step[] = []
  let openings: Opening[] = []
  while (steps.length < MAX_STEPS && state.budgetLog10 > -Infinity) {
    const candidates = offers.flatMap((offer) => candidate(offer, state, plan) ?? [])
    if (steps.length === 0) {
      openings = candidates.map((step) => openingOf(step, plan))
    }
    const chosen = best(candidates)
    if (!chosen) break
    steps.push(chosen)
    state = afterStep(state, chosen, plan)
  }
  return {
    rows: rowsOf(steps, plan),
    totalWaves: wavesGained(state.effect, plan.params),
    effect: state.effect,
    spendLog10: log10Sum(steps.map((step) => step.costLog10)),
    openings,
  }
}
