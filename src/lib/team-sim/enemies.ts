// The enemies of a wave: what spawns (goals-waves.json waveComposition for k = wave mod the period, the
// Mimic Chest and extra boss draws with the wave model's chances), in which order and on which lane
// (random, bz::baj and cf::bbg), when (the first delay, then one spawn spacing apart: the plain spacing,
// × the extra boss factor in a wave that spawns the extra boss, counted in game time), and, frame by
// frame in by::Update order: the overkill guard's futureHp reset, the aura evaluation, the walk (the
// kind's speed × the walk factor of the game speed), the distanceToTower refresh and the leak at the end
// of the lane (no kill).
import { curseFactor, EMPTY_TAGS } from './hits'
import { pick } from './rng'
import { ALIVE, LEAKED, WAITING, spent } from './state'
import type { Enemy, SimState } from './state'
import type { SpawnSpec } from './types'

interface Planned {
  kind: number
  lane?: number
  delay?: number
}

function kindIndex(state: SimState, id: string): number {
  const index = state.world.kinds.findIndex((kind) => kind.id === id)
  if (index < 0) throw new RangeError(`the wave model has no enemy kind ${id}`)
  return index
}

// The boss of a spawn: the Mimic Chest kind with the Mimic chance, else the plain boss.
function bossKind(state: SimState): number {
  const { kinds } = state.world
  const { mimic } = state.world.kills.wave
  const golden = kinds.findIndex((kind) => kind.enemyClass === 'boss' && kind.golden)
  if (golden >= 0 && mimic > 0 && state.rng() < mimic) return golden
  return kinds.findIndex((kind) => kind.enemyClass === 'boss' && !kind.golden)
}

/** The spawns of the wave kind of `waveNumber`, and the spacing factor of the wave (the extra boss shortens it). */
function composedWave(state: SimState, waveNumber: number): { planned: Planned[]; spacingFactor: number } {
  const { rules, kills } = state.world
  const k = waveNumber % rules.period
  const entry = rules.composition[k]
  if (!entry) throw new RangeError(`goals-waves.json has no wave composition for k = ${k}`)
  const planned: Planned[] = []
  for (const tier of ['tier1', 'tier2', 'tier3'] as const) {
    const kind = kindIndex(state, tier)
    for (let i = 0; i < entry[tier]; i += 1) planned.push({ kind })
  }
  for (let i = 0; i < entry.boss; i += 1) planned.push({ kind: bossKind(state) })
  let spacingFactor = 1
  if (kills.wave.extraBoss > 0 && state.rng() < kills.wave.extraBoss) {
    planned.push({ kind: bossKind(state) })
    spacingFactor = kills.wave.extraBossFactor
  }
  return { planned, spacingFactor }
}

function newEnemy(state: SimState, wave: number, planned: Planned, delay: number, lane: number): Enemy {
  const { points } = state.world.lanes[lane]
  return {
    id: state.nextId++, wave, kind: planned.kind, lane, delay, state: WAITING, spawnedAt: 0, arc: 0, segment: 1,
    position: { x: points[0].x, z: points[0].z }, hp: 1, futureHp: 1, futureWait: state.world.rules.futureHpReset,
    auraClock: 0, curse: 1, distance: 0, refresh: 0, marks: new Array<number>(state.world.markGroups).fill(-1),
  }
}

/**
 * Creates wave `wave` (index from 0): the composed spawns in random order, or the explicit ones in
 * their order. Each enemy draws its lane when the map has several.
 */
export function startWave(state: SimState, wave: number, explicit?: ReadonlyArray<SpawnSpec>): void {
  const { world } = state
  const { spawnSpacing, firstDelay } = world.kills.wave
  const laneCount = world.lanes.length
  const composed = explicit ? null : composedWave(state, world.ctx.account.referenceWave + wave)
  const pool: Planned[] = composed
    ? composed.planned
    : (explicit ?? []).map((spec) => ({ kind: kindIndex(state, spec.kind), lane: spec.lane, delay: spec.delay }))
  const step = spawnSpacing * (composed ? composed.spacingFactor : 1)
  const enemies: Enemy[] = []
  for (let j = 0; pool.length > 0; j += 1) {
    const planned = explicit ? pool.shift()! : pool.splice(pick(state.rng, pool.length), 1)[0]
    const lane = planned.lane ?? (laneCount > 1 ? pick(state.rng, laneCount) : 0)
    if (lane < 0 || lane >= laneCount) throw new RangeError(`lane ${lane} is not on the map`)
    enemies.push(newEnemy(state, wave, planned, planned.delay ?? firstDelay + step * j, lane))
  }
  state.enemies = enemies
  state.pending = enemies.length
  state.spawned += enemies.length
}

function leak(state: SimState, enemy: Enemy): void {
  const lane = state.world.lanes[enemy.lane]
  enemy.state = LEAKED
  state.pending -= 1
  state.records.push({
    id: enemy.id, wave: enemy.wave, kind: state.world.kinds[enemy.kind].id, lane: enemy.lane, spawnedAt: enemy.spawnedAt, endedAt: state.now,
    killer: -1, arc: lane.length, point: null, oneShot: false, realized: EMPTY_TAGS,
  })
}

// by::Update: a spent futureHp is set back to the HP left once it has stayed spent for futureHpReset game
// seconds (by.hde), futureHp follows the HP down, and the auras are evaluated every auraRefresh real
// seconds (by.hdf), whatever the game speed.
function guardAndAuras(state: SimState, enemy: Enemy): void {
  const { rules, step, dt } = state.world
  if (spent(enemy) && enemy.hp > 0) {
    enemy.futureWait -= step
    if (enemy.futureWait <= 0) {
      enemy.futureWait = rules.futureHpReset
      enemy.futureHp = enemy.hp
    }
  } else enemy.futureWait = rules.futureHpReset
  if (enemy.hp < enemy.futureHp) enemy.futureHp = enemy.hp
  enemy.auraClock += dt
  if (enemy.auraClock < rules.auraRefresh) return
  enemy.auraClock = 0
  enemy.curse = curseFactor(state, enemy)
}

// Moves an enemy along its lane; the point is interpolated on the segment it walks.
function walk(state: SimState, enemy: Enemy): void {
  const { world } = state
  const lane = world.lanes[enemy.lane]
  enemy.arc += world.kinds[enemy.kind].speed * world.rules.walkFactor * world.step
  if (enemy.arc >= lane.length) {
    leak(state, enemy)
    return
  }
  const { points, cumulative } = lane
  while (enemy.segment < points.length - 1 && cumulative[enemy.segment] < enemy.arc) enemy.segment += 1
  const start = cumulative[enemy.segment - 1]
  const span = cumulative[enemy.segment] - start
  const t = span > 0 ? (enemy.arc - start) / span : 0
  const a = points[enemy.segment - 1]
  const b = points[enemy.segment]
  enemy.position.x = a.x + t * (b.x - a.x)
  enemy.position.z = a.z + t * (b.z - a.z)
  enemy.refresh += world.step
  if (enemy.refresh >= world.rules.distanceRefresh) {
    enemy.refresh = 0
    enemy.distance = lane.length - enemy.arc
  }
}

/** One frame of the enemies: spawn delays count down, the spawned ones update and walk, those at the tower leak. */
export function stepEnemies(state: SimState): void {
  for (const enemy of state.enemies) {
    if (enemy.state === ALIVE) {
      guardAndAuras(state, enemy)
      walk(state, enemy)
    } else if (enemy.state === WAITING) {
      enemy.delay -= state.world.step
      if (enemy.delay > 0) continue
      enemy.state = ALIVE
      enemy.spawnedAt = state.now
      enemy.distance = state.world.lanes[enemy.lane].length
    }
  }
}
