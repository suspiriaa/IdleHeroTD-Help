// The wave simulation: plays waves of the account's reference wave on the map's real lanes in fixed
// frames, with a seeded random source. Every hero and enemy number comes from the team evaluator (stats,
// hits, ranges, the wave model's kinds, HP, speeds, spacing, boss chances and shield scenarios) and every
// rule constant from the tables (goals-waves.json, goals.json critRoll); the played kills are paid by the
// evaluator's goal yields.
//
// A frame of dt real seconds advances the game by dt × gameSpeed: first the enemies spawn, update (the
// overkill guard's futureHp reset, the aura evaluation), walk and leak, then each hero in slot order (the
// world takes the members by slot, goals.json killRules.killShare.memberOrder) runs
// its skill timers, retargets and attacks, then the hits due by the end of the frame land, earliest
// first. A wave starts once the board of the one before is empty.
// Model choices: every wave plays at the HP, spacing and kinds of the reference wave (as the closed
// form does), its spawns from its own k; each hero starts at a uniform point of its skill cycle (the game
// starts a placed hero at a full cooldown, cl::Start); a new enemy's guard and aura timers start full and
// at 0. Simplifications against the game:
// - distances are on the ground plane (the game measures the projectile's flight from the hero's
//   position in 3D, cl::bmp);
// - a projectile lands when its flight time runs out (the game also lets it hit once it is within 0.025²
//   of the moving target, go::Update, a homing shortcut of at most a frame or two);
// - the game runs the enemies, heroes and projectiles in the order Unity calls them; a frame here runs
//   them in the fixed order above, so two events of one frame may resolve in another order.
import { createRng } from './rng'
import { drain, landDue } from './hits'
import { startWave, stepEnemies } from './enemies'
import { startTimers, stepHero } from './heroes'
import type { SimState } from './state'
import type { SimOptions, SimResult } from './types'
import { playedYields } from './yields'
import { buildWorld } from './world'
import type { SimWorld } from './world'
import type { EvalContext, EvalTeam } from '../team-eval/types'

/** Frame time when the options give none, real seconds. */
export const DEFAULT_DT = 0.05

function newState(world: SimWorld, seed: number, trace: boolean): SimState {
  const state: SimState = {
    world, rng: createRng(seed), now: 0, enemies: [], pending: 0, heroes: [], events: [], seq: 0, damage: [],
    records: [], nextId: 0, spawned: 0, wasted: 0, trace: trace ? { waves: [], shots: [], casts: [], initial: [] } : null,
  }
  state.heroes = startTimers(state)
  state.trace?.initial.push(...state.heroes.map((timers, index) => ({ index, active: timers.active, cooldown: timers.cooldown })))
  return state
}

// The shield scenario of a wave: the one asked for, else one drawn by weight.
function scenarioOf(state: SimState, asked: number | undefined): number {
  const { scenarios } = state.world.kills.wave
  if (asked !== undefined) {
    if (!Number.isInteger(asked) || asked < 0 || asked >= scenarios.length) throw new RangeError(`no shield scenario ${asked} of ${scenarios.length}`)
    return asked
  }
  if (scenarios.length === 1) return 0
  let draw = state.rng()
  for (let i = 0; i < scenarios.length - 1; i += 1) {
    draw -= scenarios[i].weight
    if (draw < 0) return i
  }
  return scenarios.length - 1
}

// Game seconds a wave can last at most: its last spawn, then the longest lane at the slowest walk, twice.
function waveLimit(state: SimState): number {
  const { lanes, kinds, rules } = state.world
  const lastSpawn = Math.max(0, ...state.enemies.map((enemy) => enemy.delay))
  const slowest = Math.min(...kinds.map((kind) => kind.speed)) * rules.walkFactor
  return 2 * (lastSpawn + Math.max(...lanes.map((lane) => lane.length)) / slowest) + 1
}

function playWave(state: SimState, wave: number, options: SimOptions): void {
  const scenario = scenarioOf(state, options.scenario)
  state.damage = state.world.damage[scenario]
  state.trace?.waves.push({ wave, scenario })
  startWave(state, wave, options.spawns?.[wave])
  const end = state.now + waveLimit(state)
  while (state.pending > 0) {
    state.now += state.world.step
    stepEnemies(state)
    for (const hero of state.world.heroes) stepHero(state, hero)
    landDue(state)
    if (state.now > end) throw new Error(`wave ${wave} did not end within ${end} game seconds`)
  }
}

function resultOf(state: SimState, waves: number): SimResult {
  const { world, records, spawned } = state
  const killsBySlot: Record<number, Record<string, number>> = Object.fromEntries(world.heroes.map((hero) => [hero.slot, {}]))
  for (const record of records) {
    if (record.killer < 0) continue
    const counts = killsBySlot[world.heroes[record.killer].slot]
    counts[record.kind] = (counts[record.kind] ?? 0) + 1
  }
  const total = (slot: number): number => Object.values(killsBySlot[slot]).reduce((sum, count) => sum + count, 0)
  const result: SimResult = {
    killsBySlot,
    leaked: records.filter((record) => record.killer < 0).length,
    seconds: state.now,
    yieldLog10: playedYields(world, records, waves),
    shareBySlot: Object.fromEntries(world.heroes.map((hero) => [hero.slot, spawned > 0 ? total(hero.slot) / spawned : 0])),
    spawned,
    wastedShots: state.wasted,
    records,
  }
  if (state.trace) result.trace = state.trace
  return result
}

/** Checks the options shared by a run and a mean of runs: the waves to play and a whole seed. */
export function checkRun(options: Pick<SimOptions, 'seed' | 'waves' | 'spawns'>): number {
  const waves = options.spawns ? options.spawns.length : options.waves
  if (!Number.isInteger(waves) || waves < 1) throw new RangeError(`waves must be a whole number above 0, got ${waves}`)
  if (!Number.isInteger(options.seed)) throw new RangeError(`seed must be a whole number, got ${options.seed}`)
  return waves
}

/** Plays a world (built by buildWorld at the options' frame time and game speed) with one seed. */
export function simulateWorld(world: SimWorld, options: Omit<SimOptions, 'dt' | 'gameSpeed'>): SimResult {
  const waves = checkRun(options)
  const state = newState(world, options.seed, options.trace === true)
  for (let wave = 0; wave < waves; wave += 1) playWave(state, wave, options)
  drain(state)
  return resultOf(state, waves)
}

/**
 * Plays `waves` waves (or the explicit `spawns`) of a team in a context and returns the kills by slot
 * and enemy kind, the leaks, the game seconds and the goal yields of the played kills.
 */
export function simulateWaves(members: EvalTeam, ctx: EvalContext, options: SimOptions): SimResult {
  checkRun(options)
  return simulateWorld(buildWorld(members, ctx, options.dt ?? DEFAULT_DT, options.gameSpeed ?? 1), options)
}
