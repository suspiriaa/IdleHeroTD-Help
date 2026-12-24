// The upgrade advisor: from the account read out of a save, the upgrade data and the model, the
// view the upgrade guide draws. Pure: nothing outside the arguments is read and nothing is changed.
//
// Every value is measured in reachable waves (see economy/value.ts): the player is taken to be at
// the damage limit at the best wave. Each currency the modelled trees spend gets a greedy buy list
// for its budget (see advisor/plan.ts); gold and exp have no list, their rates only show in the KPIs.
// An upgrade with an outOfScope gate in the model is never proposed (see advisor/gates.ts).
import { costCurrency } from './economy/costs'
import { NO_EFFECT, accountParams } from './economy/value'
import { isOutOfScope } from './advisor/gates'
import { planCurrency, positionOf } from './advisor/plan'
import type { CurrencyPlan, PlanContext } from './advisor/plan'
import { waveAfter } from './advisor/projection'
import { bottleneckOf, budgetOf, currenciesWithRate, goalsOf, kpisOf } from './advisor/summary'
import { versionCheck } from './advisor/version'
import type { AccountState, CurrencyId, HeroClassSource } from './save/types'
import type { AdviceView, AdvisorModel, AdvisorUpgradeData, BuyList, Horizon, Offer, VersionCheck } from './advisor/types'

export type {
  AdviceBottleneck, AdviceGoal, AdviceKpis, AdviceView, AdvisorModel, AdvisorUpgradeData, BuyList, BuyRow, Horizon, VersionCheck,
} from './advisor/types'

const HORIZONS: ReadonlySet<string> = new Set(['1h', '1d'])

interface CurrencyResult {
  currency: CurrencyId
  budgetLog10: number
  hasRate: boolean
  plan: CurrencyPlan
}

function offersOf(model: AdvisorModel, upgradeData: AdvisorUpgradeData): Offer[] {
  return model.upgrades.map((upgrade): Offer => {
    const tree = model.trees[upgrade.tree]
    if (!tree) throw new Error(`${upgrade.id}: the model has no tree "${upgrade.tree}"`)
    const cell = upgradeData.trees[upgrade.tree]?.cells.find((entry) => entry.cell === upgrade.cell)
    if (!cell) throw new Error(`${upgrade.id}: the upgrade data has no cell "${upgrade.cell}" in ${upgrade.tree}`)
    const currency = costCurrency(tree, cell)
    if (!(currency in model.currencies)) throw new Error(`${upgrade.id}: unknown currency "${currency}"`)
    return { upgrade, cell, tree, currency: currency as CurrencyId }
  })
}

function versionOf(account: AccountState, upgradeData: AdvisorUpgradeData): VersionCheck {
  const label = upgradeData.source?.label
  if (typeof label !== 'string') throw new Error('the upgrade data names no game version (source.label)')
  return versionCheck(account.version, label)
}

// The currencies the offers are paid in, in the model's currency order; a currency whose every
// upgrade is out of scope gets no list.
const buyCurrencies = (offers: Offer[], model: AdvisorModel): CurrencyId[] =>
  (Object.keys(model.currencies) as CurrencyId[]).filter((currency) => offers.some((offer) => offer.currency === currency && !isOutOfScope(offer.upgrade)))

function planFor(currency: CurrencyId, horizon: Horizon, offers: Offer[], plan: PlanContext): CurrencyResult {
  const budget = budgetOf(currency, plan.account, plan.model, horizon)
  const result = planCurrency(offers.filter((offer) => offer.currency === currency), budget.budgetLog10, plan)
  return { currency, budgetLog10: budget.budgetLog10, hasRate: budget.hasRate, plan: result }
}

function rateNote(rated: CurrencyId[]): string {
  if (rated.length === 0) return 'noRates'
  return rated.length === 1 && rated[0] === 'energy' ? 'rateOnlyForEnergy' : `rateOnlyFor:${rated.join(',')}`
}

const buyListOf = ({ currency, budgetLog10, hasRate, plan }: CurrencyResult): BuyList => ({
  currency,
  budgetLog10,
  hasRate,
  rows: plan.rows,
  totalWaves: plan.totalWaves,
})

/** The advice for an account: KPIs, the bottleneck card, buy lists per currency, goals. */
export function buildAdvice(
  account: AccountState,
  upgradeData: AdvisorUpgradeData,
  model: AdvisorModel,
  gameData: HeroClassSource,
  opts: { horizon: Horizon },
): AdviceView {
  if (!HORIZONS.has(opts.horizon)) throw new Error(`unknown horizon "${String(opts.horizon)}"`)
  const version = versionOf(account, upgradeData)
  const params = accountParams(account, model)
  const offers = offersOf(model, upgradeData)
  const plan: PlanContext = { account, model, params, startPosition: positionOf(NO_EFFECT, params) }
  const currencies = buyCurrencies(offers, model)
  const results = currencies.map((currency) => planFor(currency, opts.horizon, offers, plan))
  const openings = results.flatMap(({ currency, plan: result }) => result.openings.map((opening) => ({ ...opening, currency })))
  return {
    kpis: kpisOf(account, model),
    bottleneck: bottleneckOf(openings, account, model, gameData, params),
    buy: results.map(buyListOf),
    goals: goalsOf(account, params, results.map((result) => result.plan.effect)),
    reachWave: waveAfter(results.map((result) => result.plan), account, params),
    version,
    notModelled: [...model.notModelled],
    outOfScope: model.upgrades.filter(isOutOfScope).map((upgrade) => upgrade.id),
    assumptions: ['damageLimitedAtBest', 'expectedSkip', rateNote(currenciesWithRate(currencies, model))],
  }
}
