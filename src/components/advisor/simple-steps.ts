// The simple view of the upgrade guide: the rows of every currency's buy list ranked together, the
// first few of them as the steps to do first, and what those steps gain all at once. Pure: it only
// reads the advice and the account it came from, and adds no economy rules of its own.
import { combineEffects } from '../../lib/advisor/plan'
import type { AdviceView, AdvisorModel, AdvisorUpgradeData, BuyRow } from '../../lib/advisor'
import { NO_EFFECT, accountParams, upgradeEffect, wavesGained, wavesGainedFractional } from '../../lib/economy/value'
import type { EconomyParams, UpgradeEffect } from '../../lib/economy/value'
import type { AccountState, CurrencyId } from '../../lib/save/types'

/** Steps shown as the things to do first. */
export const TOP_STEPS = 3

/** One row of a buy list, with the currency list it came from. */
export interface SimpleStep {
  currency: CurrencyId
  row: BuyRow
  /** The waves the row gains on its own as a real number; it orders rows whose whole waves tie. */
  fractional: number
}

export interface SimpleSteps {
  /** The first steps, the most waves first. */
  top: SimpleStep[]
  /** Every other row of the advice, in the same order. */
  later: SimpleStep[]
  /** Whole waves the top steps gain together: their effects combined, then valued like the reach headline. */
  topWaves: number
}

// The effect of a row's levels on the account as it is.
function effectOf(row: BuyRow, model: AdvisorModel, upgradeData: AdvisorUpgradeData, params: EconomyParams): UpgradeEffect {
  const upgrade = model.upgrades.find((entry) => entry.id === row.upgradeId)
  const cell = upgrade ? upgradeData.trees[upgrade.tree]?.cells.find((entry) => entry.cell === upgrade.cell) : undefined
  if (!upgrade || !cell) throw new Error(`${row.upgradeId}: no model entry or cell for this row`)
  return upgradeEffect(upgrade, cell, row.fromLevel, row.toLevel, params)
}

/**
 * The steps of an advice. All currencies' rows are ranked by whole waves, then by fractional waves,
 * then by their place in the advice. Only rows the advisor produced are used, so its ban caps, gates,
 * spend limits and game-version filter already apply.
 */
export function simpleStepsOf(view: AdviceView, account: AccountState, model: AdvisorModel, upgradeData: AdvisorUpgradeData): SimpleSteps {
  const params = accountParams(account, model)
  const ranked = view.buy
    .flatMap((list) => list.rows.map((row) => ({ currency: list.currency, row })))
    .map(({ currency, row }) => {
      const effect = effectOf(row, model, upgradeData, params)
      return { step: { currency, row, fractional: wavesGainedFractional(effect, params) }, effect }
    })
    .sort((a, b) => b.step.row.waves - a.step.row.waves || b.step.fractional - a.step.fractional)
  if (ranked.length === 0) return { top: [], later: [], topWaves: 0 }
  const top = ranked.slice(0, TOP_STEPS)
  const together = top.reduce((total, { effect }) => combineEffects(total, effect), NO_EFFECT)
  return {
    top: top.map(({ step }) => step),
    later: ranked.slice(TOP_STEPS).map(({ step }) => step),
    topWaves: wavesGained(together, params),
  }
}
