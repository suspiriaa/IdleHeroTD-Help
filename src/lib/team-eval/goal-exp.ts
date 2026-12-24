// Exp per new wave (goals.json exp): a kill pays exp only with a killer and only on a wave new in the
// run (exp.gate newWaveOnly). One kill pays X = Round(Round(bel(k) × boss × mimic × tags) × procs),
// bel(k) = Round(max(1, (1 + bem(k)) × ben(k))); the killer's own terms (its flat exp, its multiplier with
// its style and slot, its style's super and ultra chances and amounts, its boss exp) apply to the kills
// it lands only. The veteran share pays the same X to every other hero in the veteran's range. The
// trainer pays every active hero; it is outside the waves and goes to `info` (goals.json info).
import { divineRoll } from './divine'
import type { DivineRoll } from './divine'
import { inReach } from './geometry'
import { expectDeaths, expectKills } from './goal-kills'
import type { KillTotals } from './goal-kills'
import { addLog, amountFromLog10, amountOf, chanceShare, emptySum, expectProcs, roundAmount, scaleAmount, sumLog10 } from './log10'
import type { Amount, ProcRoll } from './log10'
import { add32, mul32, roundHalfEven } from './f32'
import { trainerKBySlot } from './mastery-accumulator'
import { overflowFactor, runMethod } from './stats'
import { effectMethod, goalsTerm, personalMethod } from './tables'
import type { TagModel, TagValues } from './tags'
import { enemyKills } from './team-kills'
import type { TeamKills } from './team-kills'
import { termMethod } from './wave'
import type { WaveEnemy } from './wave'

/** What a yield leaves out to measure it (procs, the skills of some heroes), and whether info lines are wanted. */
export interface ProcSwitches {
  superProcs?: boolean
  ultraProcs?: boolean
  /** Hero ids whose aura, mark and skill mastery are left out. */
  withoutTags?: ReadonlyArray<string>
  info?: boolean
}

interface ExpKiller {
  bel: number
  boss: number
  superChance: number
  superAmount: number
  ultraChance: number
  ultraAmount: number
}

export interface ExpParts {
  totals: KillTotals
  info: Array<{ id: string; valueLog10: number }>
}

const BOSS_CLASS = 'boss'

function expKiller(kills: TeamKills, index: number): ExpKiller {
  const hero = kills.heroes[index]
  const env = kills.envs[index]
  const { tables } = env
  return {
    // ci::bfc: Math.Round(max(1, (1 + bfd) × bfe)) in double.
    bel: roundHalfEven(Math.max(1, (1 + hero.killExpFlat) * hero.killExpMult)),
    boss: runMethod(personalMethod(tables, 'bossExp'), env, 'single', { mode: 'product' }),
    superChance: hero.superExp.chance,
    superAmount: runMethod(effectMethod(tables, 'expSuperAmount_global'), env, 'single', { mode: 'product' }),
    ultraChance: hero.ultraExp.chance,
    ultraAmount: hero.ultraExp.amount,
  }
}

/**
 * The super and ultra roll of a kill by a killer with an added super chance (the veteran tag); the veteran
 * accumulator m multiplies a super amount by float32 (1 + m) (by::zt IL_3D88-IL_3DA5).
 */
function rollOf(kills: TeamKills, index: number, killer: ExpKiller, added: number, procs: ProcSwitches, divine: DivineRoll, superMastery = 0): ProcRoll {
  const env = kills.envs[index]
  const roll = env.tables.numbers.rollRange
  const chance = killer.superChance + added
  return {
    superShare: procs.superProcs === false ? 0 : chanceShare(chance, roll),
    superAmount: superMastery > 0
      ? mul32(killer.superAmount, overflowFactor(env, 'chanceOverflow', chance)) * add32(1, superMastery)
      : mul32(killer.superAmount, overflowFactor(env, 'chanceOverflow', chance)),
    ultraShare: procs.ultraProcs === false ? 0 : chanceShare(killer.ultraChance, roll),
    ultraAmount: killer.ultraAmount,
    divineShare: chanceShare(divine.chance, roll),
    divineAmount: divine.amount,
  }
}

// cl.heroesInRange of each hero (the hero itself included), by team index.
function heroesInRange(kills: TeamKills): number[][] {
  return kills.positions.map((position, owner) =>
    kills.positions.flatMap((other, index) => (inReach(position, other, kills.heroes[owner].rangeWorld) ? [index] : [])))
}

/** One kill by `index` of `enemy` with `tags`, after the procs and the veteran share. */
function killExp(kills: TeamKills, killers: ExpKiller[], inRange: number[][], mimic: number, procs: ProcSwitches, divine: DivineRoll) {
  return (enemy: WaveEnemy, index: number, tags: TagValues): Amount => {
    const killer = killers[index]
    let base = killer.bel
    if (enemy.enemyClass === BOSS_CLASS) base *= killer.boss * (enemy.golden ? mimic : 1)
    // The ballista accumulator: kill exp × float32 (1 + m) before Math.Round (by::bac IL_00C2-IL_00F1).
    const exp = tags.killExpMastery > 0 ? base * tags.killMul * add32(1, tags.killExpMastery) : base * tags.killMul
    const paid = expectProcs(roundAmount(amountOf(exp), 'mathRound'), rollOf(kills, index, killer, tags.superChanceAdd, procs, divine, tags.superExpMastery), 'mathRound')
    if (!(tags.shareChance > 0) || tags.shareFrom < 0) return paid
    const others = inRange[tags.shareFrom].filter((other) => other !== index).length
    return scaleAmount(paid, 1 + chanceShare(tags.shareChance, kills.envs[index].tables.numbers.rollRange) * others)
  }
}

// The trainer pays each active hero bel(h) × bfq(h) × tags, then its own procs (goals.json exp.trainer).
function trainerInfo(kills: TeamKills, killers: ExpKiller[], model: TagModel, procs: ProcSwitches, divine: DivineRoll): Array<{ id: string; valueLog10: number }> {
  const trainer = kills.wave.timedBosses.find((boss) => boss.enemyClass === 'expBoss')
  if (!trainer) return []
  const deaths = enemyKills(kills, trainer)
  const method = termMethod(goalsTerm(kills.envs[0].tables, 'trainerExp'), 'trainerExp')
  const perHero = kills.envs.map((env) => runMethod(method, env, 'single', { mode: 'product' }))
  // The accumulators read k·m against the Training Dummy (by::bac IL_00E0, by::zt IL_4036).
  const k = trainerKBySlot(kills.envs[0].ctx.models)
  const ballista = (tags: TagValues): number => (tags.killExpMastery > 0 ? add32(1, mul32(tags.killExpMastery, k.killExpMastery)) : 1)
  const veteran = (tags: TagValues): number => (tags.superExpMastery > 0 ? mul32(tags.superExpMastery, k.superExpMastery) : 0)
  const paidBy = (index: number, tags: TagValues): Amount =>
    expectProcs(roundAmount(amountOf(killers[index].bel * perHero[index] * tags.killMul * ballista(tags)), 'mathRound'), rollOf(kills, index, killers[index], tags.superChanceAdd, procs, divine, veteran(tags)), 'mathRound')
  const types = [...new Set(kills.instances.map((inst) => inst.heroId))]
  const total = emptySum()
  const info = types.map((heroId) => {
    const members = kills.instances.flatMap((inst, index) => (inst.heroId === heroId ? [index] : []))
    const valueLog10 = expectDeaths(deaths, model, (tags) => {
      const sum = emptySum()
      for (const index of members) addLog(sum, paidBy(index, tags).log10)
      return amountFromLog10(sumLog10(sum))
    })
    addLog(total, valueLog10)
    return { id: `trainerExp:${heroId}`, valueLog10 }
  })
  return [...info, { id: 'boss:expBoss', valueLog10: sumLog10(total) }]
}

const killerCache = new WeakMap<TeamKills, ExpKiller[]>()

function killersOf(kills: TeamKills): ExpKiller[] {
  let killers = killerCache.get(kills)
  if (!killers) {
    killers = kills.instances.map((_, index) => expKiller(kills, index))
    killerCache.set(kills, killers)
  }
  return killers
}

/** The exp of the kills of a new wave, and the trainer lines. */
export function expParts(kills: TeamKills, model: TagModel, procs: ProcSwitches = {}): ExpParts {
  const killers = killersOf(kills)
  const mimic = runMethod(termMethod(goalsTerm(kills.envs[0].tables, 'mimicExp'), 'mimicExp'), kills.envs[0], 'single', { mode: 'product' })
  const divine = divineRoll(kills.envs[0], 'exp')
  const payout = killExp(kills, killers, heroesInRange(kills), mimic, procs, divine)
  const totals = expectKills(kills.enemies, kills.instances.length, model, payout)
  return { totals, info: procs.info === false ? [] : trainerInfo(kills, killers, model, procs, divine) }
}

