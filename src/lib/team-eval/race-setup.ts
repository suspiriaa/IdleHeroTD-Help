// What the one-shot race (one-shot-race.ts) reads from the tables, once per models object:
// - its rules: the retarget period (goals-waves.json enemy.gameSpeedEffect at the evaluator's game speed),
//   the distanceToTower refresh (enemy.targeting distanceRefresh), the futureHp reset (enemy.futureHp) and
//   the game seconds of a frame (the frame time at the evaluator's game speed);
// - its modelling choices (goals.json killRules.killShare.race): the start phases it plays, the burn-in
//   and counted waves of each, the seed of its draws and the frame time;
// - the spawns of the waves it plays: the wave kinds k = wave mod the period (waveComposition.perK and
//   kOfWave, as the wave simulation plays them); phase p counts the waves first + p × waves … and plays the
//   burn-in waves just before them, so the phases together count consecutive waves from the reference wave;
// - the stream of an enemy that brings none: the spawn interval from wave 21 and the first delay
//   (enemy.spawn), the waves from wave 21, no extra boss.
import type { TeamModels } from '../team-account/types'
import type { RaceRules } from './one-shot-race'
import { EVAL_GAME_SPEED } from './wave'

/** The spawns of the waves the race plays. */
export interface StreamSpacing {
  spacing: number
  firstDelay: number
  /** Spawns of each wave kind of each start phase, its burn-in waves first. */
  phases: ReadonlyArray<ReadonlyArray<number>>
  /** Chance of an extra boss per wave and the spacing factor of a wave with it. */
  extraBoss: number
  extraBossFactor: number
}

export interface RaceConfig {
  rules: RaceRules
  /** Start phases, and the waves each plays before it counts (burnIn) and counts (waves). */
  phases: number
  waves: number
  burnIn: number
  seed: number
  stream: StreamSpacing
}

interface Term {
  term: string
  value?: number
  atMost?: number | null
}

interface EnemyView {
  gameSpeedEffect: { steps: Term[] }
  targeting: Term[]
  futureHp: Term[]
  spawn: Term[]
}

interface RaceView { phases?: number; waves?: number; burnIn?: number; laneSeed?: number; frameTime?: number }
interface KillShareView { killRules: { killShare: { race?: RaceView } } }

function valueOf(terms: Term[], id: string, where: string): number {
  const value = terms.find((term) => term.term === id)?.value
  if (typeof value !== 'number') throw new Error(`goals-waves.json ${where} has no ${id} value`)
  return value
}

interface CompositionView { waveComposition: { perK: Record<string, { tier1: number; tier2: number; tier3: number; boss: number }>; terms: Term[] } }

/** The spawns of `waves` waves from wave `first` on: tier and boss counts of the wave kind k = wave mod the period. */
export function waveCounts(models: TeamModels, first: number, waves: number): number[] {
  const { perK, terms } = (models.goalsWaves as unknown as CompositionView).waveComposition
  const period = valueOf(terms, 'kOfWave', 'waveComposition')
  return Array.from({ length: waves }, (_, w) => {
    const k = (((first + w) % period) + period) % period
    const entry = perK[String(k)]
    if (!entry) throw new Error(`goals-waves.json has no wave composition for k = ${k}`)
    return entry.tier1 + entry.tier2 + entry.tier3 + entry.boss
  })
}

/** The spawns of every start phase: phase p plays burnIn waves, then counts waves from first + p × waves. */
export function phaseCounts(models: TeamModels, first: number, config: Pick<RaceConfig, 'phases' | 'waves' | 'burnIn'>): number[][] {
  return Array.from({ length: config.phases }, (_, p) => waveCounts(models, first + p * config.waves - config.burnIn, config.burnIn + config.waves))
}

const configCache = new WeakMap<TeamModels, RaceConfig>()

const isCount = (value: number | undefined, least: number): boolean => Number.isInteger(value) && (value as number) >= least

/** The race constants of the tables. */
export function raceConfig(models: TeamModels): RaceConfig {
  const known = configCache.get(models)
  if (known) return known
  const enemy = (models.goalsWaves as unknown as { enemy: EnemyView }).enemy
  const step = enemy.gameSpeedEffect.steps.find((entry) => entry.atMost === null || entry.atMost === undefined || EVAL_GAME_SPEED <= entry.atMost)
  if (typeof step?.value !== 'number') throw new Error('goals-waves.json gameSpeedEffect has no step for the game speed')
  const race = (models.goals as unknown as KillShareView).killRules.killShare.race ?? {}
  const counted = { phases: race.phases ?? 1, waves: race.waves ?? 0, burnIn: race.burnIn ?? 0 }
  if (!isCount(counted.phases, 1) || !isCount(counted.waves, 1) || !isCount(counted.burnIn, 0) || !Number.isInteger(race.laneSeed)) {
    throw new Error('goals.json killRules.killShare.race needs whole phases and waves above 0, a whole burnIn and a laneSeed')
  }
  const firstWave = valueOf(enemy.spawn, 'secondThreshold', 'enemy.spawn') + 1
  const config: RaceConfig = {
    rules: {
      retarget: step.value,
      distanceRefresh: valueOf(enemy.targeting, 'distanceRefresh', 'enemy.targeting'),
      futureHpReset: valueOf(enemy.futureHp, 'futureHpReset', 'enemy.futureHp'),
      frame: (race.frameTime ?? 0) * EVAL_GAME_SPEED,
    },
    ...counted,
    seed: race.laneSeed as number,
    stream: {
      spacing: valueOf(enemy.spawn, 'intervalFromWave21', 'enemy.spawn'),
      firstDelay: valueOf(enemy.spawn, 'firstDelay', 'enemy.spawn'),
      phases: phaseCounts(models, firstWave, counted),
      extraBoss: 0,
      extraBossFactor: 1,
    },
  }
  configCache.set(models, config)
  return config
}
