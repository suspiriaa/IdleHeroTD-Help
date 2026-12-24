// The mean of several seeded runs of one team: the world is built once and played with each seed. A
// single run's exp and gold are heavy-tailed (a few marked or proc kills carry much of a wave), so team
// comparisons and the closed-form checks use this mean: kill shares and per-wave leaks and seconds
// averaged, yields averaged as values (not as log10), with the range over the runs.
import { addLog, emptySum, sumLog10 } from '../team-eval/log10'
import type { EvalContext, EvalTeam, Goal } from '../team-eval/types'
import { checkRun, DEFAULT_DT, simulateWorld } from './simulate'
import { GOALS } from './yields'
import { buildWorld } from './world'

export interface MeanOptions {
  /** One run per seed (whole numbers). */
  seeds: ReadonlyArray<number>
  /** Waves of each run. */
  waves: number
  dt?: number
  gameSpeed?: number
  /** A shield scenario for every wave; by default each wave draws one by weight. */
  scenario?: number
}

export interface MeanResult {
  runs: number
  /** Mean kill share of each slot, and its range over the runs (highest − lowest). */
  shareBySlot: Record<number, number>
  shareRange: Record<number, number>
  /** log10 of the mean yield of each goal, and the log10 yields of the lowest and highest run. */
  yieldLog10: Record<Goal, number>
  yieldRange: Record<Goal, [number, number]>
  /** Mean leaks and game seconds per wave. */
  leakedPerWave: number
  secondsPerWave: number
}

/** Plays a team once per seed and averages the runs. */
export function simulateMean(members: EvalTeam, ctx: EvalContext, options: MeanOptions): MeanResult {
  if (options.seeds.length === 0) throw new RangeError('simulateMean needs at least one seed')
  for (const seed of options.seeds) checkRun({ seed, waves: options.waves })
  const world = buildWorld(members, ctx, options.dt ?? DEFAULT_DT, options.gameSpeed ?? 1)
  const runs = options.seeds.map((seed) => simulateWorld(world, { seed, waves: options.waves, scenario: options.scenario }))
  const n = runs.length
  const slots = world.heroes.map((hero) => hero.slot)
  const shares = (slot: number): number[] => runs.map((run) => run.shareBySlot[slot])
  const mean = (values: number[]): number => values.reduce((sum, value) => sum + value, 0) / values.length
  const yieldOf = (goal: Goal): number => {
    const sum = emptySum()
    for (const run of runs) addLog(sum, run.yieldLog10[goal])
    return sumLog10(sum) - Math.log10(n)
  }
  const values = (goal: Goal): number[] => runs.map((run) => run.yieldLog10[goal])
  return {
    runs: n,
    shareBySlot: Object.fromEntries(slots.map((slot) => [slot, mean(shares(slot))])),
    shareRange: Object.fromEntries(slots.map((slot) => [slot, Math.max(...shares(slot)) - Math.min(...shares(slot))])),
    yieldLog10: Object.fromEntries(GOALS.map((goal) => [goal, yieldOf(goal)])) as Record<Goal, number>,
    yieldRange: Object.fromEntries(GOALS.map((goal) => [goal, [Math.min(...values(goal)), Math.max(...values(goal))]])) as Record<Goal, [number, number]>,
    leakedPerWave: mean(runs.map((run) => run.leaked)) / options.waves,
    secondsPerWave: mean(runs.map((run) => run.seconds)) / options.waves,
  }
}
