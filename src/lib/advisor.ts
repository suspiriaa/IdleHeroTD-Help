// The upgrade advisor: from the account read out of a save, the upgrade data and the model, the
// view the upgrade guide draws. Pure: nothing outside the arguments is read and nothing is changed.
//
// Every value is measured in reachable waves (see economy/value.ts): the player is taken to be at
// the damage limit at the best wave. Each currency the modelled trees spend gets a greedy buy list
// for its budget (see advisor/plan.ts); gold and exp have no list, their rates only show in the KPIs.
// A currency whose purchases raise a spend statistic that ban rules read keeps that statistic below
// the rules (see advisor/spend-caps.ts). Ban rules are checked against the account and against the
// values a day of buying moves (see advisor/projection.ts). A save of another game version than the
// data gets no buy that a ban cap or a spend rule limits (see advisor/version.ts).
import { costCurrency } from './economy/costs'
import { NO_EFFECT, accountParams } from './economy/value'
import { banReport, bracketsOf } from './advisor/ban-rules'
import { banCapOf } from './advisor/gates'
import { planCurrency, positionOf } from './advisor/plan'
import type { PlanContext } from './advisor/plan'
import { PROJECTION_HORIZON, projectedValues, roomLeftAfter, waveAfter } from './advisor/projection'
import type { CappedPlan } from './advisor/projection'
import { spendCapOf } from './advisor/spend-caps'
import type { SpendCap } from './advisor/spend-caps'
import { bottleneckOf, budgetOf, currenciesWithRate, goalsOf, kpisOf } from './advisor/summary'
import { isKeptForVersion, versionCheck } from './advisor/version'
import type { AccountState, CurrencyId, HeroClassSource } from './save/types'
import type { AdviceView, AdvisorModel, AdvisorUpgradeData, BanWarning, BuyList, Horizon, Offer, VersionCheck } from './advisor/types'

export type {
  AdviceBottleneck, AdviceGoal, AdviceKpis, AdviceView, AdvisorModel, AdvisorUpgradeData, BanBracket, BanWarning, BuyList, BuyRow,
  Horizon, VersionCheck,
} from './advisor/types'

const HORIZONS: ReadonlySet<string> = new Set(['1h', '1d'])

interface AdviceInputs {
  account: AccountState
  model: AdvisorModel
  upgradeData: AdvisorUpgradeData
  offers: Offer[]
  plan: PlanContext
}

interface CurrencyResult extends CappedPlan {
  budgetLog10: number
  hasRate: boolean
  spendCapRuleId: string | null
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

// The offers the advisor may plan with for this save's game version.
function offersFor(version: VersionCheck, account: AccountState, model: AdvisorModel, upgradeData: AdvisorUpgradeData): Offer[] {
  const inputs = { bestWave: account.progress.bestWave, levels: account.levels, flags: account.flags, banInputs: account.banInputs }
  return offersOf(model, upgradeData).filter((offer) => isKeptForVersion(version, {
    banCapped: banCapOf(offer.upgrade, inputs) !== null,
    spendCapped: Boolean(model.currencies[offer.currency]?.spentField),
  }))
}

// The currencies the offers are paid in, in the model's currency order.
const buyCurrencies = (offers: Offer[], model: AdvisorModel): CurrencyId[] =>
  (Object.keys(model.currencies) as CurrencyId[]).filter((currency) => offers.some((offer) => offer.currency === currency))

// The budget a spend cap leaves: the headroom when it is below the budget, nothing when it is used up.
function limitBudget(budgetLog10: number, cap: SpendCap | null): { budgetLog10: number; spendCapRuleId: string | null } {
  if (!cap) return { budgetLog10, spendCapRuleId: null }
  if (cap.headroom <= 0) return { budgetLog10: -Infinity, spendCapRuleId: cap.ruleId }
  const capLog10 = Math.log10(cap.headroom)
  return capLog10 < budgetLog10 ? { budgetLog10: capLog10, spendCapRuleId: cap.ruleId } : { budgetLog10, spendCapRuleId: null }
}

function planFor(currency: CurrencyId, horizon: Horizon, inputs: AdviceInputs): CurrencyResult {
  const { account, model, upgradeData, offers, plan } = inputs
  const budget = budgetOf(currency, account, model, horizon)
  const cap = spendCapOf(model.currencies[currency]?.spentField, { account, model, upgradeData, projected: {} })
  const limited = limitBudget(budget.budgetLog10, cap)
  const result = planCurrency(offers.filter((offer) => offer.currency === currency), limited.budgetLog10, plan)
  return { currency, ...limited, hasRate: budget.hasRate, cap, plan: result }
}

// The plans of a day: the shown ones when they are a day's, else a day's budget for rated currencies.
const dayPlansOf = (results: CurrencyResult[], horizon: Horizon, inputs: AdviceInputs): CurrencyResult[] =>
  (horizon === PROJECTION_HORIZON ? results : results.map((result) => (result.hasRate ? planFor(result.currency, PROJECTION_HORIZON, inputs) : result)))

// True when the spend statistic already meets its rule (past the threshold, or at it for gte).
const capHolds = (cap: SpendCap): boolean => (cap.op === 'gt' ? cap.current > cap.threshold : cap.current >= cap.threshold)

// A spend statistic with no room left is reported for that rule, in place of any other warning of it:
// over when the rule already holds, at the limit when it sits on (or one below) the threshold.
function withCapWarnings(warnings: BanWarning[], results: CurrencyResult[], model: AdvisorModel): BanWarning[] {
  const used = results.flatMap(({ cap }): BanWarning[] => {
    if (!cap || cap.headroom > 0) return []
    const rule = model.banRules.find((entry) => entry.id === cap.ruleId)
    return [{
      ruleId: cap.ruleId,
      field: cap.field,
      current: cap.current,
      limit: cap.threshold,
      after: null,
      kind: capHolds(cap) ? 'over' : 'atLimit',
      isLog10: false,
      brackets: rule ? bracketsOf(rule.condition, cap.field, rule.id) : [],
    }]
  })
  const replaced = new Set(used.map((warning) => warning.ruleId))
  return [...warnings.filter((warning) => !replaced.has(warning.ruleId)), ...used]
}

function rateNote(rated: CurrencyId[]): string {
  if (rated.length === 0) return 'noRates'
  return rated.length === 1 && rated[0] === 'energy' ? 'rateOnlyForEnergy' : `rateOnlyFor:${rated.join(',')}`
}

function assumptionsOf(rated: CurrencyId[], bans: ReturnType<typeof banReport>): string[] {
  return [
    'damageLimitedAtBest',
    'expectedSkip',
    rateNote(rated),
    ...(bans.runtimeSkipped.length > 0 ? [`runtimeBanRulesSkipped:${bans.runtimeSkipped.join(',')}`] : []),
    ...(bans.withoutData.length > 0 ? [`banRulesWithoutData:${bans.withoutData.join(',')}`] : []),
    ...(bans.checkedCellLevels ? ['overMaxModelledCellsOnly'] : []),
  ]
}

const buyListOf = ({ currency, budgetLog10, hasRate, spendCapRuleId, cap, plan }: CurrencyResult): BuyList => ({
  currency,
  budgetLog10,
  hasRate,
  spendCapRuleId,
  spendRoom: cap ? { field: cap.field, roomLeft: roomLeftAfter(cap, plan) } : null,
  rows: plan.rows,
  totalWaves: plan.totalWaves,
})

/** The advice for an account: KPIs, the bottleneck card, buy lists per currency, goals, ban warnings. */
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
  const offers = offersFor(version, account, model, upgradeData)
  const inputs: AdviceInputs = { account, model, upgradeData, offers, plan: { account, model, params, startPosition: positionOf(NO_EFFECT, params) } }
  const currencies = buyCurrencies(offers, model)
  const results = currencies.map((currency) => planFor(currency, opts.horizon, inputs))
  const bans = banReport(account, model, upgradeData, projectedValues(dayPlansOf(results, opts.horizon, inputs), account, model, params))
  const openings = results.flatMap(({ currency, plan }) => plan.openings.map((opening) => ({ ...opening, currency })))
  return {
    kpis: kpisOf(account, model),
    bottleneck: bottleneckOf(openings, account, model, gameData, params),
    buy: results.map(buyListOf),
    goals: goalsOf(account, params, results.map(({ plan }) => plan.effect)),
    warnings: withCapWarnings(bans.warnings, results, model),
    reachWave: waveAfter(results.map(({ plan }) => plan), account, params),
    version,
    notModelled: [...model.notModelled],
    assumptions: assumptionsOf(currenciesWithRate(currencies, model), bans),
  }
}
