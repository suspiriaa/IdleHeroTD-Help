// The parts of the advice around the buy lists: the status row, the budget of each currency, the
// card that names what holds the player back, and the next wave goals.
import { log10HpAt } from '../economy/enemy-hp'
import { log10Add } from '../economy/log-number'
import { curveOf, effectDamageLog10, hpPeriod, reachOf } from '../economy/value'
import type { EconomyParams, UpgradeEffect } from '../economy/value'
import type { Opening } from './plan'
import type { AccountState, CurrencyId, HeroClassSource, StoredRate } from '../save/types'
import type { AdviceBottleneck, AdviceGoal, AdviceKpis, AdvisorModel, Horizon } from './types'

export const HORIZON_HOURS: Readonly<Record<Horizon, number>> = { '1h': 1, '1d': 24 }
/** A single affordable step worth at least this many whole waves is the bottleneck card. */
export const CHEAP_BIG_BUY_WAVES = 100
/** Goals: the best wave plus this, and the next multiple of GOAL_ROUND above the best wave. */
const GOAL_STEP = 100
const GOAL_ROUND = 1000

/** The stored per-hour rate: the current one, or the best when no current rate is stored. */
const rateLog10Of = (rate: StoredRate): number | null => rate.currentLog10 ?? rate.bestLog10

export function kpisOf(account: AccountState, model: AdvisorModel): AdviceKpis {
  return {
    wave: account.progress.wave,
    bestWave: account.progress.bestWave,
    ratesLog10: {
      gold: rateLog10Of(account.rates.gold),
      energy: rateLog10Of(account.rates.energy),
      exp: rateLog10Of(account.rates.exp),
    },
    balances: (Object.keys(model.currencies) as CurrencyId[]).map((currency) => ({ currency, log10: account.currencies[currency].log10 })),
  }
}

/** The stored rate of a currency (log10 per hour), or null when the model names none or the save has none. */
function currencyRateLog10(currency: CurrencyId, account: AccountState, model: AdvisorModel): number | null {
  const field = model.currencies[currency]?.rateField
  const rateId = field ? Object.keys(model.rates).find((id) => model.rates[id].current === field) : undefined
  const rate = rateId ? account.rates[rateId as keyof AccountState['rates']] : undefined
  return rate ? rateLog10Of(rate) : null
}

/** What can be spent: the balance, plus the stored rate over the horizon when the save has one. */
export function budgetOf(currency: CurrencyId, account: AccountState, model: AdvisorModel, horizon: Horizon): { budgetLog10: number; hasRate: boolean } {
  const balance = account.currencies[currency]?.log10
  if (typeof balance !== 'number') throw new Error(`the account has no balance for ${currency}`)
  const rate = currencyRateLog10(currency, account, model)
  if (rate === null) return { budgetLog10: balance, hasRate: false }
  return { budgetLog10: log10Add(balance, rate + Math.log10(HORIZON_HOURS[horizon])), hasRate: true }
}

/** Currencies with a stored rate among the given ones. */
export const currenciesWithRate = (currencies: CurrencyId[], model: AdvisorModel): CurrencyId[] =>
  currencies.filter((currency) => Boolean(model.currencies[currency]?.rateField))

function shieldPctAt(wave: number, model: AdvisorModel): number {
  const row = model.formulas.shield.shieldPct.find(([limit]) => limit === null || wave < limit)
  const pct = row?.[1]
  if (typeof pct !== 'number') throw new Error('formulas.shield.shieldPct has no percentage for this wave')
  return pct
}

function classOf(heroId: number, gameData: HeroClassSource): number {
  const heroClass = gameData.heroes[heroId]?.heroClassIndex
  if (typeof heroClass !== 'number') throw new Error(`the game data has no hero class for HeroId ${heroId}`)
  return heroClass
}

/** The first step of one upgrade in a currency's plan (see plan.ts), with that currency. */
export interface CurrencyOpening extends Opening {
  currency: CurrencyId
}

/**
 * The first rule that holds: a cheap single step worth many waves; the enemy shield, when more than
 * half of the active heroes are of the class it cuts (weakDmgType: the notice of cf::bbd shows
 * "-shield% damage from" that class; the stored class belongs to the 50-wave block of the current
 * run, so the run's wave decides); else the HP growth over the next period of waves.
 */
export function bottleneckOf(openings: CurrencyOpening[], account: AccountState, model: AdvisorModel, gameData: HeroClassSource, params: EconomyParams): AdviceBottleneck {
  const big = openings.filter((opening) => opening.waves >= CHEAP_BIG_BUY_WAVES)
    .sort((a, b) => b.waves - a.waves || a.costLog10 - b.costLog10)[0]
  if (big) return { kind: 'cheapBigBuy', ...big }

  const { wave: runWave, bestWave } = account.progress
  const weak = account.activeHeroes.filter((hero) => classOf(hero.heroId, gameData) === account.enemy.weakClass).length
  if (runWave >= model.formulas.shield.startWave && weak * 2 > account.activeHeroes.length) {
    return { kind: 'shield', heroClassIndex: account.enemy.weakClass, reductionPct: shieldPctAt(runWave, model) }
  }
  const wave = Math.max(1, bestWave)
  const curve = curveOf(params)
  const growthLog10 = log10HpAt(wave + hpPeriod(model.formulas.enemyHp), curve) - log10HpAt(wave, curve)
  return { kind: 'damage', hpFactorNext10: 10 ** growthLog10 }
}

// Damage-equivalent of a plan at a goal wave: damage as it is, and the HP a curve change removes there.
function coveredAt(goal: number, effect: UpgradeEffect, params: EconomyParams): number {
  const removedLog10 = log10HpAt(goal, curveOf(params)) - log10HpAt(goal, reachOf(effect, params).curve)
  return effectDamageLog10(effect, params) - Math.log10(effect.flatHpFactor) + removedLog10
}

/** best + 100 and the next multiple of 1000, with the damage each needs and how much the plans cover. */
export function goalsOf(account: AccountState, params: EconomyParams, planEffects: UpgradeEffect[]): AdviceGoal[] {
  const { bestWave } = account.progress
  const start = Math.max(1, bestWave)
  const waves = [...new Set([bestWave + GOAL_STEP, (Math.floor(bestWave / GOAL_ROUND) + 1) * GOAL_ROUND])].sort((a, b) => a - b)
  const startLog10 = log10HpAt(start, curveOf(params))
  return waves.map((wave) => ({
    wave,
    damageLog10Needed: log10HpAt(wave, curveOf(params)) - startLog10,
    coveredLog10: planEffects.reduce((sum, effect) => sum + coveredAt(wave, effect, params), 0),
  }))
}
