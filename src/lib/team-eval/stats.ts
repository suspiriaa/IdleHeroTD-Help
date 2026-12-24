// The per-hero stats of goals.json: crit chances and damages, attack speed with its cap, the expected
// DPS chain (cl::bkq = bjt × crit expectation × capped attack speed), the kill gold of the killer, the
// kill exp terms and the super and ultra procs with their overflow. Each stat method is found from the
// effect it reads (aggregation.json readBy, styles.json personalEffects) and evaluated by evalMethod.
import { accLog10, accValue, precisionOf } from './accumulate'
import type { Factor, Precision } from './accumulate'
import { BIG_ZERO, bigFromLog10, bigRoundLog10, bigRoundValue } from './big'
import { f32, mul32, onePlus32, scaled32, sub32 } from './f32'
import { evalMethod } from './methods'
import type { MethodOptions } from './methods'
import { gatedAttribute } from './reads'
import type { ReadEnv } from './reads'
import { effectMethod, goalsTerm, goalsValue, ilMethod, personalMethod } from './tables'
import type { TableIndex } from './tables'
import type { BigValue, CritStats, ProcStats } from './types'

/** The value of a stat method, in the precision of its return type (goals-inputs.json), else `fallback`. */
export function runMethod(method: string, env: ReadEnv, fallback: Precision, options: Omit<MethodOptions, 'precision'>): number {
  const precision = precisionOf(env.tables.returnsByMethod.get(method), fallback)
  return accValue(evalMethod(method, env, { ...options, precision }))
}

const run = runMethod

/** The overflow term of goals.json: a chance above its threshold multiplies the amount by 1 + k × (chance − threshold). */
export function overflowFactor(env: ReadEnv, termId: string, chance: number): number {
  const term = goalsTerm(env.tables, termId)
  const threshold = term.says?.find((say) => typeof say.value === 'number')?.value
  if (threshold === undefined || term.value === undefined) throw new Error(`goals.json ${termId}: no threshold or constant`)
  return chance > threshold ? onePlus32(term.value, chance - threshold) : 1
}

// A chance (int sum): the start, the global part, then the instance's own terms.
function chanceOf(env: ReadEnv, personalEffect: string, globalEffect: string, start?: number): number {
  const global = run(effectMethod(env.tables, globalEffect), env, 'int', { mode: 'sum' })
  return run(effectMethod(env.tables, personalEffect), env, 'int', { mode: 'sum', start, inner: [{ op: 'add', value: global }] })
}

// A crit damage (double product): the start, the global part, the instance's own terms, the overflow.
function critDamageOf(env: ReadEnv, personalEffect: string, globalEffect: string, overflowTerm: string, chance: number): number {
  const global = run(effectMethod(env.tables, globalEffect), env, 'double', { mode: 'product' })
  const own = run(effectMethod(env.tables, personalEffect), env, 'double', { mode: 'product', inner: [{ op: 'mul', value: global }] })
  return own * overflowFactor(env, overflowTerm, chance)
}

/**
 * The crit, super, ultra and divine crit chances as the shares of a roll (goals.json critExpectation
 * scale, float32, at most 1): a hit crits with share c, a crit is super with s, a super crit ultra with u,
 * an ultra crit divine with d.
 */
export function critShares(tables: TableIndex, crit: Pick<CritStats, 'chance' | 'superChance' | 'ultraChance' | 'divineChance'>): [number, number, number, number] {
  const scale = goalsValue(tables, 'critExpectation')
  const share = (value: number): number => Math.min(1, scaled32(scale, value))
  return [share(crit.chance), share(crit.superChance), share(crit.ultraChance), share(crit.divineChance)]
}

/** Crit, super, ultra and divine crit chances and damages, and the expectation cl::bkq takes. */
export function critStats(env: ReadEnv): CritStats {
  const chance = chanceOf(env, 'critChance_personal', 'critChance_global', env.inst.hero.baseCritChance)
  const superChance = chanceOf(env, 'superCritChance_personal', 'superCritChance_global')
  const ultraChance = chanceOf(env, 'ultraCritChance_personal', 'ultraCritChance_global')
  const damage = critDamageOf(env, 'critDmg_personal', 'critDmg_global', 'critOverflow', chance)
  const superDamage = critDamageOf(env, 'superCritDmg_personal', 'superCritDmg_global', 'superCritOverflow', superChance)
  const ultraDamage = critDamageOf(env, 'ultraCritDmg_personal', 'ultraCritDmg_global', 'ultraCritOverflow', ultraChance)
  const divineChance = chanceOf(env, 'critChance_divine_personal', 'critChance_divine_global')
  const divineDamage = critDamageOf(env, 'critDamage_divine_personal', 'critDamage_divine_global', 'divineCritOverflow', divineChance)
  const crit = { chance, damage, superChance, superDamage, ultraChance, ultraDamage, divineChance, divineDamage }
  return { ...crit, expectation: critExpectationOf(env.tables, crit) }
}

/** The expectation cl::bkq takes of crit chances and damages (goals.json critExpectation). */
export function critExpectationOf(tables: TableIndex, crit: Omit<CritStats, 'expectation'>): number {
  const [c, s, u, d] = critShares(tables, crit)
  // cl::bkq: the five weights are float32 products (goals.json critExpectation weights); at d = 0 the
  // fourth is csu and the fifth 0, which leaves the v17.02 sum.
  const cs = mul32(c, s)
  const csu = mul32(cs, u)
  const weights = [sub32(1, c), mul32(c, sub32(1, s)), mul32(cs, sub32(1, u)), mul32(csu, sub32(1, d)), mul32(csu, d)]
  return critExpectation(weights, [crit.damage, crit.superDamage, crit.ultraDamage, crit.divineDamage])
}

/**
 * cl::bkq's expectation (goals.json critExpectation): Σ weight × damage over no crit, crit, super, ultra and divine
 * crit, each damage the product of its tiers. A weight of 0 adds nothing, even when the damage product of its
 * outcome overflows (Infinity × 0 would be NaN); finite inputs give the plain sum.
 */
export function critExpectation(weights: ReadonlyArray<number>, [damage, superDamage, ultraDamage, divineDamage]: ReadonlyArray<number>): number {
  const term = (weight: number, product: number): number => (weight === 0 ? 0 : product * weight)
  const csuDamage = damage * superDamage * ultraDamage
  return weights[0] + term(weights[1], damage) + term(weights[2], damage * superDamage) + term(weights[3], csuDamage) + term(weights[4], csuDamage * divineDamage)
}

export interface AttackSpeed {
  /** cl::bkt without the cap. */
  uncapped: number
  /** The cap: the ascension cap attribute read in the attack speed method (base + perLevel × L). */
  cap: number
  capped: number
}

/** Attack speed (cl::bkt, float32): base × the global part × the instance's own terms, capped. */
export function attackSpeedOf(env: ReadEnv): AttackSpeed {
  const method = effectMethod(env.tables, 'attSpeed_personal')
  const global = run(effectMethod(env.tables, 'attSpeed_global'), env, 'single', { mode: 'product' })
  const uncapped = run(method, env, 'single', { mode: 'product', start: env.inst.hero.baseAttSpeed, inner: [{ op: 'mul', value: global }] })
  const capEntry = Object.entries(env.tables.heroAttributes.ascension).find(([, spec]) => spec.op === 'cap' && ilMethod(spec.il.read) === method)
  if (!capEntry || capEntry[1].base === undefined) throw new Error('hero-attributes.json has no attack speed cap')
  const [name, spec] = capEntry
  const cap = f32(f32(spec.base ?? 0) + scaled32(spec.perLevel, gatedAttribute(env.inst, name, env.tables)))
  return { uncapped, cap, capped: Math.min(uncapped, cap) }
}

// The hit of cl::bkr before its rounding, as log10, or as a plain double while it stays in range.
function rawHit(env: ReadEnv, speed: AttackSpeed): { log10: number; value: number | null } {
  const { hero, levelDps } = env.inst
  const inner: Factor[] = [{ op: 'mul', value: onePlus32(goalsValue(env.tables, 'rarity'), hero.rarity - 1) }]
  if (speed.uncapped > speed.cap) {
    inner.push({ op: 'mul', value: f32(1 + mul32(sub32(speed.uncapped, speed.cap), f32(goalsValue(env.tables, 'attackSpeedOverflow')))) })
  }
  const globalMethod = effectMethod(env.tables, 'damage_global')
  const hitMethod = effectMethod(env.tables, 'damage_personal')
  const global = accValue(evalMethod(globalMethod, env, { precision: 'big', mode: 'product' }))
  const start = levelDps.value === null ? Infinity : ((levelDps.value * f32(hero.baseDpsRatio)) / f32(hero.baseAttSpeed)) * global
  if (Number.isFinite(start)) {
    const value = accValue(evalMethod(hitMethod, env, { precision: 'big', mode: 'product', start, inner }))
    if (Number.isFinite(value)) return { log10: Math.log10(value), value }
  }
  const globalLog10 = accLog10(evalMethod(globalMethod, env, { precision: 'log', mode: 'product' }))
  const startLog10 = levelDps.log10 + Math.log10(f32(hero.baseDpsRatio)) - Math.log10(f32(hero.baseAttSpeed)) + globalLog10
  return { log10: accLog10(evalMethod(hitMethod, env, { precision: 'log', mode: 'product', startLog10, inner })), value: null }
}

/**
 * The hit of cl::bkr at the instance's level damage, as log10 (-Infinity for 0): levelDps × baseDpsRatio
 * / baseAttSpeed × the global damage × rarity × the instance's own terms × the attack speed overflow,
 * then rounded by BigDouble::cfc (goals.json perHitRounding: below 0.1 it is 0, below 1e17 the nearest
 * integer, a tie to the even one).
 */
export function hitLog10(env: ReadEnv, speed: AttackSpeed): number {
  const raw = rawHit(env, speed)
  if (raw.value !== null) {
    const rounded = bigRoundValue(raw.value)
    return rounded === 0 ? -Infinity : Math.log10(rounded)
  }
  return bigRoundLog10(raw.log10)
}

/**
 * Expected DPS (cl::bkq): the rounded hit × the crit expectation × the capped attack speed. A Skill
 * Support hero deals 0 (goals.json killRules.supportHeroes); a hit that rounds to 0 gives 0 too.
 */
export function dpsOf(env: ReadEnv, speed: AttackSpeed, crit: CritStats): BigValue {
  if (env.inst.skillSupport) return BIG_ZERO
  const log10 = hitLog10(env, speed) + Math.log10(crit.expectation) + Math.log10(speed.capped)
  if (Number.isNaN(log10) || log10 === Infinity) throw new RangeError(`dps of ${env.inst.heroId} on slot ${env.inst.slot} is not a number`)
  return log10 === -Infinity ? BIG_ZERO : bigFromLog10(log10)
}

/** Gold of the killer's kills (cl::bly) and the gold procs with the killer's own terms. */
export function goldStats(env: ReadEnv): { killGoldMult: number; superGold: ProcStats; ultraGold: ProcStats } {
  const { tables } = env
  const killGoldMult = run(effectMethod(tables, 'killGold_personal'), env, 'double', { mode: 'product' })
  const proc = (chanceEffect: [string, string], amountEffect: [string, string]): ProcStats => {
    const killerChance = run(effectMethod(tables, chanceEffect[0]), env, 'int', { mode: 'sum' })
    const chance = run(effectMethod(tables, chanceEffect[1]), env, 'int', { mode: 'sum', inner: [{ op: 'add', value: killerChance }] })
    const killerAmount = run(effectMethod(tables, amountEffect[0]), env, 'single', { mode: 'product' })
    const amount = run(effectMethod(tables, amountEffect[1]), env, 'double', { mode: 'product', inner: [{ op: 'mul', value: killerAmount }] })
    return { chance, amount: amount * overflowFactor(env, 'chanceOverflow', chance) }
  }
  return {
    killGoldMult,
    superGold: proc(['goldSuperChance_personal', 'goldSuperChance_global'], ['goldSuperAmount_personal', 'goldSuperAmount_global']),
    ultraGold: proc(['goldUltraChance_personal', 'goldUltraChance_global'], ['goldUltraAmount_personal', 'goldUltraAmount_global']),
  }
}

/** Kill exp of the killer's kills: the multiplier, the flat part and the exp procs (the killer's style included). */
export function expStats(env: ReadEnv): { killExpMult: number; killExpFlat: number; superExp: ProcStats; ultraExp: ProcStats } {
  const { tables } = env
  const proc = (chanceEffect: string, amountEffect: string): ProcStats => {
    const chance = run(effectMethod(tables, chanceEffect), env, 'int', { mode: 'sum' })
    const amount = run(effectMethod(tables, amountEffect), env, 'single', { mode: 'product' })
    return { chance, amount: mul32(amount, overflowFactor(env, 'chanceOverflow', chance)) }
  }
  return {
    killExpMult: run(personalMethod(tables, 'killExp'), env, 'single', { mode: 'product' }),
    killExpFlat: run(effectMethod(tables, 'killExp_global'), env, 'double', { mode: 'sum' }),
    superExp: proc('expSuperChance_global', 'expSuperAmount_global'),
    ultraExp: proc('expUltraChance_global', 'expUltraAmount_global'),
  }
}
