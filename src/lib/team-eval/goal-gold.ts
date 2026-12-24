// Gold per wave (goals.json gold): every kill pays (gold.gate newWaveOnly false)
// G = cfc(cfc(bay(w) × killGold × enemy factor × tags) × procs × automation). bay(w) is the wave gold
// with the team and account terms (cf::bbh, at least 1, the automation gold amount among them, so a kill
// takes that amount twice: goals.json automationGold); the killer's own terms are its kill gold (cl::bly), its boss
// gold (ci::bga) and its super and ultra gold chance and amount; the Mimic Chest factor, the hunter
// mark and the rogue and sovereign auras apply whoever kills. The gold boss is outside the waves and
// goes to `info` per kill.
import { accLog10 } from './accumulate'
import { automationValue } from './automation'
import { bigRoundLog10 } from './big'
import { divineRoll } from './divine'
import type { DivineRoll } from './divine'
import { expectKills } from './goal-kills'
import type { KillTotals } from './goal-kills'
import type { ProcSwitches } from './goal-exp'
import { amountFromLog10, chanceShare, expectProcs, roundAmount, scaleAmount } from './log10'
import type { Amount, ProcRoll } from './log10'
import { evalMethod } from './methods'
import { overflowFactor, runMethod } from './stats'
import { goalsTerm, personalMethod } from './tables'
import type { TagModel, TagValues } from './tags'
import { enemyKills } from './team-kills'
import type { TeamKills } from './team-kills'
import { termMethod } from './wave'
import type { WaveEnemy } from './wave'

interface GoldKiller {
  killGold: number
  boss: number
  hoarder: number
  superChance: number
  /** The super gold amount before its chance overflow. */
  superAmount: number
  ultraChance: number
  ultraAmount: number
}

export interface GoldParts {
  totals: KillTotals
  info: Array<{ id: string; valueLog10: number }>
}

const BOSS_CLASS = 'boss'
const GOLD_BOSS_CLASS = 'goldBoss'

/** log10 of cf::bbh(w): w × the team, account and map terms, rounded by BigDouble::cfc, at least 1. */
export function waveGoldLog10(kills: TeamKills): number {
  const env = kills.envs[0]
  const method = termMethod(goalsTerm(env.tables, 'teamGold'), 'teamGold')
  const raw = accLog10(evalMethod(method, env, { precision: 'log', mode: 'product', startLog10: Math.log10(kills.wave.wave) }))
  return Math.max(0, bigRoundLog10(raw))
}

function goldKiller(kills: TeamKills, index: number): GoldKiller {
  const hero = kills.heroes[index]
  const env = kills.envs[index]
  const hoarderMethod = termMethod(goalsTerm(env.tables, 'hoarderGold'), 'hoarderGold')
  return {
    killGold: hero.killGoldMult,
    boss: runMethod(personalMethod(env.tables, 'bossGold'), env, 'single', { mode: 'product' }),
    hoarder: runMethod(hoarderMethod, env, 'single', { mode: 'product' }),
    superChance: hero.superGold.chance,
    superAmount: hero.superGold.amount / overflowFactor(env, 'chanceOverflow', hero.superGold.chance),
    ultraChance: hero.ultraGold.chance,
    ultraAmount: hero.ultraGold.amount,
  }
}

function rollOf(kills: TeamKills, index: number, killer: GoldKiller, tags: TagValues, procs: ProcSwitches, divine: DivineRoll): ProcRoll {
  const env = kills.envs[index]
  const roll = env.tables.numbers.rollRange
  const chance = killer.superChance + tags.superChanceAdd
  return {
    superShare: procs.superProcs === false ? 0 : chanceShare(chance, roll),
    superAmount: killer.superAmount * overflowFactor(env, 'chanceOverflow', chance) * tags.superAmountMul,
    ultraShare: procs.ultraProcs === false ? 0 : chanceShare(killer.ultraChance, roll),
    ultraAmount: killer.ultraAmount,
    divineShare: chanceShare(divine.chance, roll),
    divineAmount: divine.amount,
  }
}

function enemyFactor(enemy: WaveEnemy, killer: GoldKiller, mimic: number): number {
  if (enemy.enemyClass === BOSS_CLASS) return killer.boss * (enemy.golden ? mimic : 1)
  return enemy.enemyClass === GOLD_BOSS_CLASS ? killer.hoarder : 1
}

const killerCache = new WeakMap<TeamKills, GoldKiller[]>()

function killersOf(kills: TeamKills): GoldKiller[] {
  let killers = killerCache.get(kills)
  if (!killers) {
    killers = kills.instances.map((_, index) => goldKiller(kills, index))
    killerCache.set(kills, killers)
  }
  return killers
}

/** The gold of the kills of a wave, and the gold boss line. */
export function goldParts(kills: TeamKills, model: TagModel, procs: ProcSwitches = {}): GoldParts {
  const killers = killersOf(kills)
  const env = kills.envs[0]
  const mimic = runMethod(termMethod(goalsTerm(env.tables, 'mimicGold'), 'mimicGold'), env, 'single', { mode: 'product' })
  const bay = amountFromLog10(waveGoldLog10(kills))
  const divine = divineRoll(env, 'gold')
  // goals.json automationGold: the gold amount of the automation, once in the wave gold (its account
  // entry) and again on every kill after the procs, before the last rounding.
  const again = automationValue(goalsTerm(env.tables, 'automationGold').loads, env.ctx.account, env.tables)
  const payout = (enemy: WaveEnemy, index: number, tags: TagValues): Amount => {
    const killer = killers[index]
    const zu = roundAmount(scaleAmount(bay, killer.killGold * enemyFactor(enemy, killer, mimic) * tags.killMul), 'bigRound')
    return expectProcs(again === 1 ? zu : scaleAmount(zu, again), rollOf(kills, index, killer, tags, procs, divine), 'bigRound')
  }
  const totals = expectKills(kills.enemies, kills.instances.length, model, payout)
  const boss = procs.info === false ? undefined : kills.wave.timedBosses.find((entry) => entry.enemyClass === GOLD_BOSS_CLASS)
  const info = boss ? [{ id: 'boss:goldBoss', valueLog10: expectKills([enemyKills(kills, boss)], kills.instances.length, model, payout, () => 1).totalLog10 }] : []
  return { totals, info }
}
