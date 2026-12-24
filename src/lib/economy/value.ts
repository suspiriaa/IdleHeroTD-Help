// The value of a purchase, measured in waves gained.
//
// The player is taken to be at the damage limit at the best wave W0: today's damage is about the
// HP of W0. A purchase changes some of the damage multiplier, the HP growth factor bhc, the skip
// chance, the flat HP factor and the hero level cost factor bhd. The new reachable wave is the
// largest w with HP'(w) x flatHp' <= HP(W0) x flatHp x damage, and the value is w - W0 (never < 0).
// HP curves use the expected skip (see enemy-hp.ts). Whole waves move in steps of up to a boss wave,
// so ranking small purchases uses a fractional wave (wavesGainedFractional) that is linear in log HP
// inside each growth period.
//
// Gold is valued as damage inside upgradeEffect: a gold multiplier G buys log(G) / log(r) more
// hero levels (r = 1 + costGrowthPerBhd x bhd, the level cost growth), each worth dpsGrowth, so
// G is worth G^e with e = ln(dpsGrowth) / ln(r) (`goldExponent`).
import { costContext } from './costs'
import { MAX_WAVE, log10HpAt, reachableWave } from './enemy-hp'
import type { HpCurveParams } from './enemy-hp'
import type { EconomyModel, EnemyHpFormula, ModelUpgrade, ParamInput, UpgradeCell } from './types'

/** What the value of a purchase depends on. `skipChance` is in percent, as ci.bie returns it. */
export interface EconomyParams {
  bestWave: number
  /** ci.bhx: HP growth factor. */
  bhc: number
  /** ci.bie: skip chance in percent. */
  skipChance: number
  /** ci.ber: spawn HP factor. */
  flatHp: number
  /** ci.bhy: hero level cost growth factor. */
  bhd: number
  goldExponent: number
  heroLevels: ReadonlyArray<{ levelCostLog10: number }>
  /** Save levels by field: bonus levels (perLevelBonus) and max-level raises (maxLevelBonus) are read here. */
  levels: Readonly<Record<string, number>>
  model: EconomyModel
}

/** What one purchase changes. Gold effects are already turned into damage (see goldExponent). */
export interface UpgradeEffect {
  damageLog10: number
  bhcFactor: number
  /** Percentage points of skip chance. */
  skipDelta: number
  flatHpFactor: number
  bhdFactor: number
}

/** The part of the account state the economy reads (AccountState from the save reader fits). */
export interface EconomyAccount {
  progress: { bestWave: number }
  levels: Readonly<Record<string, number>>
  flags: Readonly<Record<string, boolean>>
  activeHeroes: ReadonlyArray<{ levelCostLog10: number }>
}

export const NO_EFFECT: Readonly<UpgradeEffect> = Object.freeze({
  damageLog10: 0, bhcFactor: 1, skipDelta: 0, flatHpFactor: 1, bhdFactor: 1,
})

type ParamName = 'bhc' | 'bhd' | 'skipChance' | 'flatHp'

/** Which game helper each effect kind feeds (`effects` in the model). */
const PARAM_OF_EFFECT: Readonly<Record<string, ParamName>> = {
  hpScale: 'bhc', levelCost: 'bhd', hpSkip: 'skipChance', flatHp: 'flatHp',
}
/** ci.bie adds its terms; ci.bhx, ci.bhy and ci.ber multiply (1 - level x k). */
const ADDITIVE_PARAMS: ReadonlySet<ParamName> = new Set(['skipChance'])

function levelOf(levels: Readonly<Record<string, number>>, field: string): number {
  const level = levels[field]
  if (!Number.isFinite(level)) throw new Error(`the account has no level for ${field}`)
  return level
}

function inputAmount(input: ParamInput, account: EconomyAccount): number {
  if (input.kind === 'level') return levelOf(account.levels, input.saveField) * input.perLevel
  if (input.kind !== 'flag') throw new Error(`paramInputs: unknown kind "${input.kind}" for ${input.saveField}`)
  const name = input.index === undefined ? input.saveField : `${input.saveField}[${input.index}]`
  const flag = account.flags[name]
  if (typeof flag !== 'boolean') throw new Error(`the account has no flag ${name}`)
  return flag ? input.perLevel : 0
}

function paramValue(param: ParamName, account: EconomyAccount, model: EconomyModel): number {
  const amounts = [
    ...model.upgrades.filter((upgrade) => PARAM_OF_EFFECT[upgrade.effect] === param)
      .map((upgrade) => levelOf(account.levels, upgrade.saveField) * upgrade.perLevel),
    ...model.paramInputs.filter((input) => input.param === param).map((input) => inputAmount(input, account)),
  ]
  if (ADDITIVE_PARAMS.has(param)) return amounts.reduce((sum, amount) => sum + amount, 0)
  return amounts.reduce((product, amount) => product * (1 - amount), 1)
}

function goldExponentAt(bhd: number, model: EconomyModel): number {
  const { dpsGrowth, costGrowthPerBhd } = model.formulas.heroLevel
  return Math.log(dpsGrowth) / Math.log(1 + costGrowthPerBhd * bhd)
}

/** The economy inputs of an account: the four game helpers, the gold exponent and the hero level costs. */
export function accountParams(account: EconomyAccount, model: EconomyModel): EconomyParams {
  const unknown = model.paramInputs.find((input) => !Object.values(PARAM_OF_EFFECT).includes(input.param as ParamName))
  if (unknown) throw new Error(`paramInputs: unknown param "${unknown.param}" for ${unknown.saveField}`)
  const bhd = paramValue('bhd', account, model)
  const params: EconomyParams = {
    bestWave: account.progress.bestWave,
    bhc: paramValue('bhc', account, model),
    skipChance: paramValue('skipChance', account, model),
    flatHp: paramValue('flatHp', account, model),
    bhd,
    goldExponent: goldExponentAt(bhd, model),
    heroLevels: account.activeHeroes.map((hero) => ({ levelCostLog10: hero.levelCostLog10 })),
    levels: account.levels,
    model,
  }
  for (const name of ['bhc', 'bhd', 'flatHp'] as const) {
    if (!(params[name] > 0 && Number.isFinite(params[name]))) throw new RangeError(`${name} is not a positive number`)
  }
  return params
}

// k of a linear upgrade, with the supreme bonus where the upgrade has one.
function linearStep(upgrade: ModelUpgrade, params: EconomyParams): number {
  const bonus = upgrade.perLevelBonus
  return bonus ? upgrade.perLevel * (1 + levelOf(params.levels, bonus.saveField) * bonus.perLevel) : upgrade.perLevel
}

// log10 of (1 + to k) / (1 + from k).
const linearLog10 = (from: number, to: number, k: number): number => Math.log1p(((to - from) * k) / (1 + from * k)) / Math.LN10

// The progressive term multiplies by k x L(L + 1) / 2 once the level is above 0.
function triangularLog10(from: number, to: number, k: number): number {
  const termLog10 = (level: number): number => (level > 0 ? Math.log10((k * level * (level + 1)) / 2) : 0)
  return termLog10(to) - termLog10(from)
}

// (1 - to k) / (1 - from k): one factor of a product of (1 - level x k).
const reductionRatio = (from: number, to: number, k: number): number => (1 - to * k) / (1 - from * k)

/**
 * The effect of buying `fromLevel` -> `toLevel`. Levels above the (raised) max are not bought:
 * a maxed or over-max upgrade, or an empty range, has no effect.
 */
export function upgradeEffect(upgrade: ModelUpgrade, cell: UpgradeCell, fromLevel: number, toLevel: number, params: EconomyParams): UpgradeEffect {
  const top = Math.min(toLevel, costContext(upgrade, cell, params.levels).maxLevel)
  if (!(top > fromLevel)) return NO_EFFECT
  const k = upgrade.perLevel
  switch (upgrade.effect) {
    case 'damage': return { ...NO_EFFECT, damageLog10: linearLog10(fromLevel, top, linearStep(upgrade, params)) }
    case 'gold': return { ...NO_EFFECT, damageLog10: params.goldExponent * linearLog10(fromLevel, top, linearStep(upgrade, params)) }
    case 'damageTriangular': return { ...NO_EFFECT, damageLog10: triangularLog10(fromLevel, top, k) }
    case 'goldTriangular': return { ...NO_EFFECT, damageLog10: params.goldExponent * triangularLog10(fromLevel, top, k) }
    case 'hpScale': return { ...NO_EFFECT, bhcFactor: reductionRatio(fromLevel, top, k) }
    case 'levelCost': return { ...NO_EFFECT, bhdFactor: reductionRatio(fromLevel, top, k) }
    case 'flatHp': return { ...NO_EFFECT, flatHpFactor: reductionRatio(fromLevel, top, k) }
    case 'hpSkip': return { ...NO_EFFECT, skipDelta: (top - fromLevel) * k }
    default: throw new Error(`${upgrade.id}: unknown effect kind "${upgrade.effect}"`)
  }
}

// Damage worth of a cheaper level cost: the same gold reaches L = log10(levelCost) / log10(r) paid
// levels per hero; with r' it reaches L', and each level is worth dpsGrowth. Averaged over the
// active heroes in log space, which only needs their mean level cost. A hero without a finite level
// cost (nothing bought yet) has no levels to gain and is left out.
function levelCostDamageLog10(bhdFactor: number, params: EconomyParams): number {
  const costs = params.heroLevels.map((hero) => hero.levelCostLog10).filter(Number.isFinite)
  if (bhdFactor === 1 || costs.length === 0) return 0
  const { costGrowthPerBhd, dpsGrowth } = params.model.formulas.heroLevel
  const meanCostLog10 = costs.reduce((sum, cost) => sum + cost, 0) / costs.length
  const levelsAt = (bhd: number): number => meanCostLog10 / Math.log10(1 + costGrowthPerBhd * bhd)
  return (levelsAt(params.bhd * bhdFactor) - levelsAt(params.bhd)) * Math.log10(dpsGrowth)
}

/** The damage an effect adds, as log10: damage and gold as they are, a cheaper level cost through the extra levels. */
export function effectDamageLog10(effect: UpgradeEffect, params: EconomyParams): number {
  return effect.damageLog10 + levelCostDamageLog10(effect.bhdFactor, params)
}

/** The HP curve of the account before any purchase. */
export const curveOf = (params: EconomyParams): HpCurveParams => ({ bhc: params.bhc, skipChance: params.skipChance, model: params.model })

/** What an effect leaves the player with: the HP its damage matches (log10) and the HP curve after it. */
export interface Reach {
  targetLog10: number
  curve: HpCurveParams
}

export function reachOf(effect: UpgradeEffect, params: EconomyParams): Reach {
  const startWave = Math.max(1, params.bestWave)
  const targetLog10 = log10HpAt(startWave, curveOf(params)) + effectDamageLog10(effect, params) - Math.log10(effect.flatHpFactor)
  const curve = { bhc: params.bhc * effect.bhcFactor, skipChance: params.skipChance + effect.skipDelta, model: params.model }
  return { targetLog10, curve }
}

/** Waves gained by an effect from the best wave (an integer >= 0). */
export function wavesGained(effect: UpgradeEffect, params: EconomyParams): number {
  const { targetLog10, curve } = reachOf(effect, params)
  return Math.max(0, reachableWave(targetLog10, curve) - Math.max(1, params.bestWave))
}

const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b))

/** The period of the HP growth: the lcm of the `everyN` growth classes (inside one band every period grows the same). */
export function hpPeriod(formula: EnemyHpFormula): number {
  return formula.growthPrecedence.reduce((lcm, key) => {
    const match = /^every(\d+)$/.exec(key)
    return match ? (lcm * Number(match[1])) / gcd(lcm, Number(match[1])) : lcm
  }, 1)
}

// The span of whole waves a fractional position is measured in: from a multiple of the period to
// the next one (from wave 1 below the first period), cut at the last wave.
function spanOf(wave: number, period: number): [number, number] {
  const low = Math.max(1, wave - (wave % period))
  return [low, Math.min(low - (low % period) + period, MAX_WAVE)]
}

/**
 * The reachable wave as a real number. Inside each period of P waves the HP is taken to grow
 * evenly in log space, from the period's first wave to the next period's, so a small effect moves
 * the position by a small amount instead of 0 or a whole boss wave, and every period of a band
 * has the same slope.
 */
export function fractionalWave(targetLog10: number, curve: HpCurveParams): number {
  const [low, high] = spanOf(reachableWave(targetLog10, curve), hpPeriod(curve.model.formulas.enemyHp))
  const hpLow = log10HpAt(low, curve)
  const hpHigh = log10HpAt(high, curve)
  if (!(high > low && hpHigh > hpLow)) return low
  const position = low + ((high - low) * (targetLog10 - hpLow)) / (hpHigh - hpLow)
  return Math.min(Math.max(position, 0), MAX_WAVE)
}

/** log10 HP at a fractional wave: the inverse of fractionalWave. */
export function log10HpAtFractional(position: number, curve: HpCurveParams): number {
  const wave = Math.min(Math.max(Math.floor(position), 1), MAX_WAVE)
  const [low, high] = spanOf(wave, hpPeriod(curve.model.formulas.enemyHp))
  const hpLow = log10HpAt(low, curve)
  if (!(high > low)) return hpLow
  return hpLow + ((position - low) * (log10HpAt(high, curve) - hpLow)) / (high - low)
}

/** Waves gained by an effect from the best wave, as a real number >= 0 (see fractionalWave); no effect gains exactly 0. */
export function wavesGainedFractional(effect: UpgradeEffect, params: EconomyParams): number {
  const before = curveOf(params)
  const { targetLog10, curve } = reachOf(effect, params)
  const start = fractionalWave(log10HpAt(Math.max(1, params.bestWave), before), before)
  return Math.max(0, fractionalWave(targetLog10, curve) - start)
}
