// The kills of a team at the reference wave: for every enemy kind of the waves, how it ends on every
// lane under every shield scenario (kill-share.ts), with the damage factors of each hero against it:
// the shield of its hero class (cl::bmo), the boss factor cl::blo on bosses and cl::blq on the other
// special classes. Everything the goal yields share is built here once per team.
import type { CoreEvaluation } from './core'
import { acts, cooldownBuffSources, teamCooldownTiming } from './cooldown-buffs'
import type { CooldownTiming } from './cooldown-buffs'
import { laneCovers, laneKills, shootersOf, shotDelayOf } from './kill-share'
import type { EnemySpec, LaneCover, LaneKill, Shooter, ShotDelay } from './kill-share'
import { lanesOf } from './lanes'
import { phaseCounts } from './race-setup'
import type { StreamSpacing } from './race-setup'
import { raceMembers } from './race-members'
import type { RaceMember } from './race-members'
import type { Lane } from './lanes'
import type { ReadEnv } from './reads'
import { runMethod } from './stats'
import { castWait } from './tag-timing'
import { effectMethod, personalMethod, tablesOf } from './tables'
import type { TableIndex } from './tables'
import type { EvalContext, GroundPosition, HeroStats, Instance, Aggregates } from './types'
import { waveModel } from './wave'
import type { ShieldScenario, WaveEnemy, WaveModel } from './wave'

/** How one enemy kind ends: its lane outcomes over the shield scenarios (weight = lane share × scenario weight). */
export interface EnemyKills {
  enemy: WaveEnemy
  kills: LaneKill[]
}

export interface TeamKills {
  instances: Instance[]
  heroes: HeroStats[]
  aggregates: Aggregates
  envs: ReadEnv[]
  positions: GroundPosition[]
  lanes: Lane[]
  shooters: Shooter[]
  /** The covered stretches of each lane. */
  covers: LaneCover[]
  /** The spawns of the waves the one-shot race plays (race-setup.ts). */
  stream: StreamSpacing
  /** The skill timing with the team's cooldown buffs played (cooldown-buffs.ts); null when no buff reaches a hero. */
  buffs: CooldownTiming | null
  /** Every hero as the one-shot race plays it (race-members.ts). */
  members: RaceMember[]
  /** When the hit of a one-shot hero lands (kill-share.ts shotDelayOf). */
  delay: ShotDelay
  wave: WaveModel
  enemies: EnemyKills[]
  /** log10 of cl::blo (bosses) by team index; 0 for a hero that deals no damage. */
  bossLog10: number[]
  /** log10 of cl::blq (the other special classes) by team index. */
  specialLog10: number[]
}

/** The class an enemy's damage factor follows: the boss factor, the special boss factor, or none. */
const NORMAL_CLASS = 'normal'
const BOSS_CLASS = 'boss'

// cl::blo = cl::blp (the team boss damage and account terms) × the instance's own terms (the style).
function bossFactor(env: ReadEnv, tables: TableIndex): number {
  const team = runMethod(effectMethod(tables, 'bossDmg_global'), env, 'single', { mode: 'product' })
  return runMethod(personalMethod(tables, 'bossDamage'), env, 'single', { mode: 'product', inner: [{ op: 'mul', value: team }] })
}

const specialFactor = (env: ReadEnv, tables: TableIndex): number =>
  runMethod(effectMethod(tables, 'ultraBossDmg_personal'), env, 'single', { mode: 'product' })

function classLog10(kills: Pick<TeamKills, 'bossLog10' | 'specialLog10'>, enemy: WaveEnemy, index: number): number {
  if (enemy.enemyClass === NORMAL_CLASS) return 0
  return enemy.enemyClass === BOSS_CLASS ? kills.bossLog10[index] : kills.specialLog10[index]
}

/** log10 of the damage factor of each hero (team index) against an enemy kind under a shield scenario. */
export function damageFactorsLog10(kills: Pick<TeamKills, 'instances' | 'bossLog10' | 'specialLog10'>, enemy: WaveEnemy, scenario: ShieldScenario): number[] {
  return kills.instances.map((inst, index) => scenario.classFactorLog10[inst.hero.heroClassIndex] + classLog10(kills, enemy, index))
}

// The key under which equal lane outcomes are joined, kept per outcome object (race outcomes are shared).
const keyCache = new WeakMap<LaneKill, string>()

function outcomeKey(kill: LaneKill): string {
  let key = keyCache.get(kill)
  if (key === undefined) {
    key = `${kill.lane}|${kill.regime}|${kill.arc}|${kill.shares.map((entry) => `${entry.index}:${entry.share}`).join(',')}|${kill.marks?.join(',') ?? '-'}`
    keyCache.set(kill, key)
  }
  return key
}

/** How an enemy kind ends on every lane under every shield scenario. */
export function enemyKills(kills: Omit<TeamKills, 'enemies'>, enemy: WaveEnemy): EnemyKills {
  // Scenarios in which the same heroes kill in one play the same race: their equal outcomes are joined.
  const outcomes = new Map<string, LaneKill>()
  const { wave } = kills
  for (const scenario of wave.scenarios) {
    const spec: EnemySpec = {
      id: enemy.id,
      hpLog10: enemy.hpLog10,
      speed: enemy.speed,
      damageLog10: damageFactorsLog10(kills, enemy, scenario),
      stream: kills.stream,
    }
    for (const kill of laneKills(kills.shooters, kills.lanes, spec, kills.covers, kills.delay, kills.members)) {
      const key = outcomeKey(kill)
      const known = outcomes.get(key)
      if (known) known.weight += kill.weight * scenario.weight
      else outcomes.set(key, { ...kill, weight: kill.weight * scenario.weight })
    }
  }
  return { enemy, kills: [...outcomes.values()] }
}

// The stream of the race depends on the wave model (one per account and map) and the race constants only.
const streamCache = new WeakMap<WaveModel, { race: ShotDelay['race']; stream: StreamSpacing }>()

function streamOf(wave: WaveModel, delay: ShotDelay, ctx: EvalContext): StreamSpacing {
  const known = streamCache.get(wave)
  if (known && known.race === delay.race) return known.stream
  const stream: StreamSpacing = {
    spacing: wave.spawnSpacing, firstDelay: wave.firstDelay, phases: phaseCounts(ctx.models, wave.wave, delay.race),
    extraBoss: wave.extraBoss, extraBossFactor: wave.extraBossFactor,
  }
  streamCache.set(wave, { race: delay.race, stream })
  return stream
}

/**
 * The kills of a team evaluated by evaluateCore. With cooldown buffs that reach a hero (cooldown-buffs.ts), the waits of
 * the casters and the heroes they reach are measured on the kills without the buffs (castWait: a hero casts only on a
 * live enemy in its range), the buffs are played with them, and the kills are raced again with the buffed timing.
 */
export function teamKills(core: CoreEvaluation, ctx: EvalContext): TeamKills {
  const tables = tablesOf(ctx.models)
  const envs: ReadEnv[] = core.instances.map((inst) => ({ inst, aggregates: core.aggregates, ctx, tables }))
  const positions = core.instances.map((inst) => inst.position)
  const lanes = lanesOf(ctx.mapData, ctx.mapIndex)
  const shooters = shootersOf(core.heroes, positions, lanes)
  const shooting = new Set(shooters.map((shooter) => shooter.index))
  const delay = shotDelayOf(ctx)
  const wave = waveModel(envs[0])
  const base = {
    instances: core.instances,
    heroes: core.heroes,
    aggregates: core.aggregates,
    envs,
    positions,
    lanes,
    shooters,
    covers: laneCovers(shooters, lanes.length),
    buffs: null,
    members: raceMembers(core.instances, core.heroes, envs, lanes),
    stream: streamOf(wave, delay, ctx),
    delay,
    wave,
    bossLog10: envs.map((env, index) => (shooting.has(index) ? Math.log10(bossFactor(env, tables)) : 0)),
    specialLog10: envs.map((env, index) => (shooting.has(index) ? Math.log10(specialFactor(env, tables)) : 0)),
  }
  const plain: TeamKills = { ...base, enemies: base.wave.enemies.map((enemy) => enemyKills(base, enemy)) }
  const sources = cooldownBuffSources(core.instances, core.heroes, envs).filter(acts)
  if (sources.length === 0) return plain
  const buffs = teamCooldownTiming(sources, core.heroes, envs, (index) => castWait(plain, index))
  if (!buffs) return plain
  const buffed = { ...base, buffs, members: raceMembers(core.instances, core.heroes, envs, lanes, buffs) }
  // The race reads the skill cycle of its skill members only: when the buffs change none of them, its kills stand.
  if (buffed.members.every((member, index) => sameCycle(member, base.members[index]))) return { ...buffed, enemies: plain.enemies }
  return { ...buffed, enemies: buffed.wave.enemies.map((enemy) => enemyKills(buffed, enemy)) }
}

const sameCycle = (a: RaceMember, b: RaceMember): boolean =>
  a.skill === null ? b.skill === null : b.skill !== null && a.skill.cooldown === b.skill.cooldown && a.skill.instant === b.skill.instant
