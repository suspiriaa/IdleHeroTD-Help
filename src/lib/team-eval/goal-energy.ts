// Energy per new wave (goals.json energy): a new wave pays Round((bfb + arbalest mastery energy) ×
// procs), with team-level super and ultra rolls (energy.gate newWaveOnly); every kill pays its kill
// energy whoever kills (newWaveOnly false): the arbalest mark and captain aura amounts and the Mimic
// Chest energy, rounded half to even. The energy boss (power mage) is outside the waves and goes to
// `info` per kill, with the killer's ci::bgh.
import { accValue } from './accumulate'
import { divineRoll } from './divine'
import { add32, f32, mul32, roundHalfEven, sub32 } from './f32'
import { expectKills } from './goal-kills'
import type { KillTotals } from './goal-kills'
import type { ProcSwitches } from './goal-exp'
import { amountOf, chanceShare, expectProcs } from './log10'
import type { Amount, ProcRoll } from './log10'
import { masteryOf } from './mastery'
import { evalMethod } from './methods'
import type { ReadEnv } from './reads'
import { overflowFactor, runMethod } from './stats'
import { bbp, effectMethod, goalsTerm, goalsValue } from './tables'
import { tagTiming } from './tag-timing'
import type { EnergyBase, TagModel, TagValues } from './tags'
import { waveSeconds } from './tags'
import { enemyKills } from './team-kills'
import type { TeamKills } from './team-kills'
import { termMethod } from './wave'
import type { WaveEnemy } from './wave'

/** The team-level energy terms of a new wave. */
export interface WaveEnergy extends EnergyBase {
  superChance: number
  superAmount: number
  ultraChance: number
  ultraAmount: number
  /** The divine roll behind the ultra one (chance in percentage points, amount multiplier). */
  divineChance: number
  divineAmount: number
}

export interface EnergyParts {
  /** log10 of the expected energy a new wave pays (before the kill energy). */
  waveLog10: number
  totals: KillTotals
  info: Array<{ id: string; valueLog10: number }>
}

const BOSS_CLASS = 'boss'
const ENERGY_BOSS_CLASS = 'energyBoss'

/** ci::bfw: ints summed, the percent terms multiplied in float32, rounded half up (ci::bby). */
function newWaveEnergy(env: ReadEnv): number {
  const method = termMethod(goalsTerm(env.tables, 'flatIncome'), 'flatIncome')
  return bbp(env.tables, accValue(evalMethod(method, env, { precision: 'single', mode: 'sum' })))
}

/** The energy of a new wave, its procs and cf.avgEnergySuperUltraBonus (ci::bfx). */
export function waveEnergy(env: ReadEnv): WaveEnergy {
  const { tables } = env
  const superChance = runMethod(effectMethod(tables, 'energySuperChance_global'), env, 'int', { mode: 'sum' })
  const ultraChance = runMethod(effectMethod(tables, 'energyUltraChance_global'), env, 'int', { mode: 'sum' })
  const amount = (effect: string, chance: number): number =>
    mul32(runMethod(effectMethod(tables, effect), env, 'single', { mode: 'product' }), overflowFactor(env, 'chanceOverflow', chance))
  const superAmount = amount('energySuperAmount_global', superChance)
  const ultraAmount = amount('energyUltraAmount_global', ultraChance)
  const divine = divineRoll(env, 'energy')
  // ci::bfx = max(1, s(1 − u)·S + s·u(1 − d)·S·U + s·u·d·S·U·D), s, u and d = min(1, 0.01 × chance), float32.
  const scale = f32(goalsValue(tables, 'avgEnergySuperUltraBonus'))
  const s = Math.min(1, mul32(scale, superChance))
  const u = Math.min(1, mul32(scale, ultraChance))
  const d = Math.min(1, mul32(scale, divine.chance))
  // Always in the order of the v17.1 IL, d = 0 included (where the v17.02 order ((s·u)·S)·U differed by float32
  // rounding, about 1e-7 relative).
  const esub = Math.max(1, esubOf(s, u, d, [superAmount, ultraAmount, divine.amount]))
  return { bfb: newWaveEnergy(env), esub, superChance, superAmount, ultraChance, ultraAmount, divineChance: divine.chance, divineAmount: divine.amount }
}

// ci::bfx in the order of its IL (float32): S·(s(1 − u)) + (S·U)·((s·u)(1 − d)) + (S·U·D)·((s·u)·d).
function esubOf(s: number, u: number, d: number, [S, U, D]: readonly [number, number, number]): number {
  const su = mul32(s, u)
  const superOnly = mul32(S, mul32(s, sub32(1, u)))
  const ultraOnly = mul32(mul32(S, U), mul32(su, sub32(1, d)))
  const divine = mul32(mul32(mul32(S, U), D), mul32(su, d))
  return add32(add32(superOnly, ultraOnly), divine)
}

/**
 * Energy the arbalest mastery adds to a new wave: casts per wave (tag-timing.ts, on the waves played) ×
 * round(5·mp·L) per cast; `without` hero ids add none.
 */
function masteryEnergy(kills: TeamKills, without: ReadonlyArray<string>): number {
  const seconds = waveSeconds(kills)
  return kills.heroes.reduce((sum, hero, index) => {
    if (without.includes(hero.heroId)) return sum
    const perCast = masteryOf(kills.envs[index], hero).nextWaveEnergy
    return perCast > 0 && hero.skill.uptimeForm === 'castRate' ? sum + tagTiming(kills, index).uptime * seconds * perCast : sum
  }, 0)
}

function waveRoll(wave: WaveEnergy, roll: number, procs: ProcSwitches): ProcRoll {
  return {
    superShare: procs.superProcs === false ? 0 : chanceShare(wave.superChance, roll),
    superAmount: wave.superAmount,
    ultraShare: procs.ultraProcs === false ? 0 : chanceShare(wave.ultraChance, roll),
    ultraAmount: wave.ultraAmount,
    divineShare: chanceShare(wave.divineChance, roll),
    divineAmount: wave.divineAmount,
  }
}

/** The energy of a new wave and of its kills, and the energy boss line. */
export function energyParts(kills: TeamKills, model: TagModel, wave: WaveEnergy, procs: ProcSwitches = {}): EnergyParts {
  const env = kills.envs[0]
  const mimic = mul32(wave.bfb, mul32(runMethod(termMethod(goalsTerm(env.tables, 'mimicEnergy'), 'mimicEnergy'), env, 'single', { mode: 'product' }), wave.esub))
  const powerMageMethod = termMethod(goalsTerm(env.tables, 'powerMage'), 'powerMage')
  const powerMage = kills.envs.map((killerEnv) =>
    mul32(wave.bfb, roundHalfEven(mul32(runMethod(powerMageMethod, killerEnv, 'single', { mode: 'product' }), wave.esub))))
  const payout = (enemy: WaveEnemy, index: number, tags: TagValues): Amount => {
    let energy = tags.energyAdd
    if (enemy.enemyClass === BOSS_CLASS && enemy.golden) energy += mimic
    if (enemy.enemyClass === ENERGY_BOSS_CLASS) energy += powerMage[index]
    return amountOf(roundHalfEven(energy))
  }
  const totals = expectKills(kills.enemies, kills.instances.length, model, payout)
  const base = amountOf(wave.bfb + masteryEnergy(kills, procs.withoutTags ?? []))
  const waveLog10 = expectProcs(base, waveRoll(wave, env.tables.numbers.rollRange, procs), 'mathRound').log10
  const boss = procs.info === false ? undefined : kills.wave.timedBosses.find((entry) => entry.enemyClass === ENERGY_BOSS_CLASS)
  const info = boss ? [{ id: 'boss:energyBoss', valueLog10: expectKills([enemyKills(kills, boss)], kills.instances.length, model, payout, () => 1).totalLog10 }] : []
  return { waveLog10, totals, info }
}
