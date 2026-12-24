// The yield of a team for one goal at the account's reference wave, every value as log10:
// - dps: the team DPS Σ cl::bkq, the total of the game's offline clear test;
// - gold: expected gold per wave;
// - energy: expected energy per new wave (the wave payout and the kill energy);
// - exp: expected exp per new wave, summed over every hero type (the trainer is a separate line).
// `clears` is the offline clear test of goals.json damage.clearTest: the offline waves stop when the wave HP
// is above 0.1 × teamDps (strictly), so the reference wave clears when its HP is at most 0.1 × teamDps;
// `clearRatioLog10` is the margin 0.1 × teamDps / HP in log10. `info` holds lines outside the yield: the expected leaks per
// wave, the trainer exp of every hero type and the gold, energy or exp boss per kill. `shieldAveraged`
// marks a gold, energy or exp yield averaged over every shield pair, the shield of the reference wave
// being unknown (goals.json shieldAtUnknownWave). A team whose aggregates leave the float32 range
// (overflow.ts) has no valid yield: the lowest one, with the fields; so has a team over the copy cap
// (copies.ts), with the heroes.
import { bigAdd, bigLog10, BIG_ZERO } from './big'
import { f32 } from './f32'
import { energyParts, waveEnergy } from './goal-energy'
import { expParts } from './goal-exp'
import type { ProcSwitches } from './goal-exp'
import type { KillTotals } from './goal-kills'
import { goldParts } from './goal-gold'
import { addLog, emptySum, LOG10_ZERO, sumLog10, yieldLog10 } from './log10'
import { copyCap, overCapHeroes } from './copies'
import { overflowOf } from './overflow'
import { goalsValue, tablesOf } from './tables'
import type { TableIndex } from './tables'
import { tagModel } from './tags'
import type { TeamKills } from './team-kills'
import type { Aggregates, EvalContext, Goal, HeroStats } from './types'

export interface GoalYield {
  goal: Goal
  valueLog10: number
  clears: boolean
  clearRatioLog10: number
  perHero: Array<{ slot: number; heroId: string; shareOfKills: number; contributionLog10: number }>
  info: Array<{ id: string; valueLog10: number }>
  /** Set when the team's aggregates leave the float32 range: the fields that do (the yield is not valid). */
  overflow?: string[]
  /** Set when the team holds more copies of a hero than the game allows (copies.ts): those heroes (the yield is not valid). */
  overCap?: string[]
  /** Set on a gold, energy or exp yield averaged over every shield pair (the reference wave's shield unknown). */
  shieldAveraged?: true
}

/** What a yield leaves out: a replayed wave (not new in the run), tag heroes, procs. */
export interface GoalOptions extends ProcSwitches {
  /** false for a wave the run has already passed: no kill exp and no wave energy (newWaveOnly). */
  newWave?: boolean
}

export interface ClearTest {
  clears: boolean
  /** log10 of 0.1 × teamDps over baseEnemyHp. */
  ratioLog10: number
}

/**
 * The offline clear test (bt::yp hands 0.1f × teamDps to cf::bbd): an offline wave carries on while the
 * wave HP is not above that value (BigDouble::cgd, strictly greater, stops it), so a wave clears when
 * 0.1 × teamDps ≥ baseEnemyHp. There is no boss-wave factor in v17.1. The game completes the first
 * offline wave without the test (the test runs after each completed wave); the model asks the test of the
 * reference wave itself, the wave the team has to farm. A team with 0 DPS does not pass, where the game goes on
 * through the waves (goals.json clearTest zeroDps, a model choice).
 */
export function clearTest(teamDpsLog10: number, baseHpLog10: number, tables: TableIndex): ClearTest {
  const margin = teamDpsLog10 + Math.log10(f32(goalsValue(tables, 'clearFactor'))) - baseHpLog10
  const ratioLog10 = Number.isNaN(margin) ? -Infinity : margin
  return { clears: ratioLog10 >= 0, ratioLog10: ratioLog10 === -Infinity ? yieldLog10(-Infinity) : ratioLog10 }
}

/** log10 of the team DPS: Σ cl::bkq over the heroes. */
export const teamDpsLog10 = (heroes: ReadonlyArray<HeroStats>): number =>
  bigLog10(heroes.reduce((sum, hero) => bigAdd(sum, hero.dps), BIG_ZERO))

/** The lowest yield, for a team that has no valid one, with why. */
function invalidYield(goal: Goal, heroes: ReadonlyArray<HeroStats>, why: Pick<GoalYield, 'overflow' | 'overCap'>): GoalYield {
  return {
    goal, valueLog10: LOG10_ZERO, clears: false, clearRatioLog10: LOG10_ZERO,
    perHero: heroes.map((hero) => ({ slot: hero.slot, heroId: hero.heroId, shareOfKills: 0, contributionLog10: LOG10_ZERO })),
    info: [], ...why,
  }
}

/** The yield of a team whose aggregates overflow (overflow.ts): the lowest, with the fields. */
export const overflowYield = (goal: Goal, heroes: ReadonlyArray<HeroStats>, fields: string[]): GoalYield => invalidYield(goal, heroes, { overflow: fields })

/** The yield of a team over the copy cap (copies.ts): the lowest, with the heroes over it. */
export const overCapYield = (goal: Goal, heroes: ReadonlyArray<HeroStats>, heroIds: string[]): GoalYield => invalidYield(goal, heroes, { overCap: heroIds })

/**
 * The dps yield without the kills: the same value and clear test as goalYield, no kill shares and no
 * leaks line (the dps yield reads no kill).
 */
export function dpsYield(heroes: ReadonlyArray<HeroStats>, baseHpLog10: number, ctx: EvalContext): GoalYield {
  const dpsLog10 = teamDpsLog10(heroes)
  const clear = clearTest(dpsLog10, baseHpLog10, tablesOf(ctx.models))
  return {
    goal: 'dps', valueLog10: yieldLog10(dpsLog10), clears: clear.clears, clearRatioLog10: clear.ratioLog10,
    perHero: heroes.map((hero) => ({ slot: hero.slot, heroId: hero.heroId, shareOfKills: 0, contributionLog10: yieldLog10(bigLog10(hero.dps)) })),
    info: [],
  }
}

function perHeroOf(kills: TeamKills, totals: KillTotals | null, contribution: (index: number) => number) {
  return kills.heroes.map((hero, index) => ({
    slot: hero.slot,
    heroId: hero.heroId,
    shareOfKills: totals && totals.enemies > 0 ? totals.kills[index] / totals.enemies : 0,
    contributionLog10: yieldLog10(contribution(index)),
  }))
}

const leaksLine = (totals: KillTotals): { id: string; valueLog10: number } => ({ id: 'leaks', valueLog10: yieldLog10(totals.leaks > 0 ? Math.log10(totals.leaks) : -Infinity) })

interface GoalValue {
  valueLog10: number
  totals: KillTotals
  info: Array<{ id: string; valueLog10: number }>
}

interface GatesView { gate: { newWaveOnly: boolean }; perKill?: Array<{ newWaveOnly?: boolean }> }

/**
 * Whether a payout of the goal is paid on a wave the run has already passed: goals.json <goal>.gate
 * newWaveOnly for the goal's own payout, and the newWaveOnly the per-kill terms state for the kill
 * payout (energy: the wave payout is gated, the kill energy is not).
 */
function paysOnReplay(ctx: EvalContext, goal: Exclude<Goal, 'dps'>): { main: boolean; kills: boolean } {
  const section = (ctx.models.goals as unknown as Record<string, GatesView>)[goal]
  const main = !section.gate.newWaveOnly
  if (goal !== 'energy') return { main, kills: main }
  const stated = (section.perKill ?? []).filter((term) => term.newWaveOnly !== undefined)
  if (stated.length === 0) throw new Error('goals.json energy.perKill states no newWaveOnly')
  return { main, kills: stated.every((term) => term.newWaveOnly === false) }
}

function economyValue(goal: Exclude<Goal, 'dps'>, kills: TeamKills, ctx: EvalContext, options: GoalOptions): GoalValue {
  const replay = options.newWave === false
  const pays = paysOnReplay(ctx, goal)
  if (goal === 'gold') {
    const parts = goldParts(kills, tagModel(kills, goal, undefined, options.withoutTags), options)
    return { valueLog10: replay && !pays.kills ? -Infinity : parts.totals.totalLog10, totals: parts.totals, info: parts.info }
  }
  if (goal === 'energy') {
    const wave = waveEnergy(kills.envs[0])
    const parts = energyParts(kills, tagModel(kills, goal, wave, options.withoutTags), wave, options)
    const total = emptySum()
    if (!replay || pays.kills) addLog(total, parts.totals.totalLog10)
    if (!replay || pays.main) addLog(total, parts.waveLog10)
    return { valueLog10: sumLog10(total), totals: parts.totals, info: parts.info }
  }
  const parts = expParts(kills, tagModel(kills, goal, undefined, options.withoutTags), options)
  return { valueLog10: replay && !pays.kills ? -Infinity : parts.totals.totalLog10, totals: parts.totals, info: parts.info }
}

/**
 * The yield of a team for a goal. `heroes` and `aggregates` are the team's (evaluateCore), `shares` its
 * kills (teamKills); `options` leave parts out to measure them. A team over the copy cap, or whose
 * aggregates overflow, gets the lowest yield before any kill is read (the simulation pays through here too).
 */
export function goalYield(goal: Goal, heroes: ReadonlyArray<HeroStats>, aggregates: Aggregates, shares: TeamKills, ctx: EvalContext, options: GoalOptions = {}): GoalYield {
  if (shares.heroes !== heroes || shares.aggregates !== aggregates) throw new Error('goalYield: the kills belong to another evaluation')
  const tables = tablesOf(ctx.models)
  const overCap = overCapHeroes(heroes, copyCap(tables))
  if (overCap.length > 0) return overCapYield(goal, heroes, overCap)
  const overflow = overflowOf(aggregates)
  if (overflow.length > 0) return overflowYield(goal, heroes, overflow)
  const dpsLog10 = teamDpsLog10(heroes)
  const clear = clearTest(dpsLog10, shares.wave.baseHpLog10, tables)
  if (goal === 'dps') {
    const totals = economyTotalsForDamage(shares)
    return {
      goal, valueLog10: yieldLog10(dpsLog10), clears: clear.clears, clearRatioLog10: clear.ratioLog10,
      perHero: perHeroOf(shares, totals, (index) => bigLog10(heroes[index].dps)),
      info: [leaksLine(totals)],
    }
  }
  const value = economyValue(goal, shares, ctx, options)
  const unpaid = options.newWave === false && !paysOnReplay(ctx, goal).kills
  const averaged = shares.wave.scenarios.length > 1 ? { shieldAveraged: true as const } : {}
  return {
    ...averaged,
    goal,
    valueLog10: yieldLog10(value.valueLog10),
    clears: clear.clears,
    clearRatioLog10: clear.ratioLog10,
    perHero: perHeroOf(shares, value.totals, (index) => (unpaid ? -Infinity : value.totals.byKillerLog10[index])),
    info: [leaksLine(value.totals), ...value.info.map((line) => ({ id: line.id, valueLog10: yieldLog10(line.valueLog10) }))],
  }
}

// Kill counts and leaks for the damage goal: the shares of the wave enemies, no payout.
function economyTotalsForDamage(kills: TeamKills): KillTotals {
  const n = kills.instances.length
  const counts = new Array<number>(n).fill(0)
  let leaks = 0
  let enemies = 0
  for (const { enemy, kills: outcomes } of kills.enemies) {
    enemies += enemy.perWave
    for (const kill of outcomes) {
      if (kill.regime === 'leak') leaks += enemy.perWave * kill.weight
      for (const { index, share } of kill.shares) counts[index] += enemy.perWave * kill.weight * share
    }
  }
  return { totalLog10: -Infinity, byKillerLog10: new Array<number>(n).fill(-Infinity), kills: counts, leaks, enemies }
}

export { LOG10_ZERO } from './log10'
