// Kill shares: who lands the last hit on an enemy (goals.json killRules.lastHit) as the closed form of
// goals.json killRules.killShare. This is a modelChoice (status modelChoice in goals.json): the code fixes
// who kills, but not a share per hero. For each lane (weight 1 / lanes, cf::bbg picks one at random):
// - coverage: the arc-length intervals of the lane inside each hero's range;
// - death point: the cumulative damage D(s) = Σ DPS_i × |cov_i ∩ [0, s]| / v of the covering heroes that
//   need several hits; the enemy dies where D reaches its HP (many hits) unless a hero whose single hit is
//   at least its HP fires first: from then on the overkill guard keeps the others from firing at it and
//   it dies where that hit lands (one shot);
// - killer: in the many-hits regime P_i ∝ DPS_i over the heroes covering the death point; in the
//   one-shot regime (a one-shot hero, in the state of a hero that has just landed a kill, fires before
//   the many-hits damage reaches the HP) the one-shot race (one-shot-race.ts) plays the stream of such
//   enemies by the attack timer, targeting and overkill guard rules in several start phases
//   (race-roster.ts) and gives one outcome per killer and set of marks, at the mean arc where its hits
//   land. A hero fires at most once per interval and its timer runs only while it has a target, so the
//   first hero to fire does not take every enemy when the next one comes sooner than its interval, and a
//   hero whose timer filled on a spent target starts again from 0; a hero of the cl::bmn types with its
//   skill ready is exempt from the guard (goals-waves.json targeting skillReady) and now and then lands
//   the last hit first;
// - an enemy that reaches the end of the lane leaks: no kill.
// A Skill Support hero deals 0 (goals.json killRules.supportHeroes) and never kills.
import { bigLog10 } from './big'
import { coverIntervals, covers, lanesOf, pointAt } from './lanes'
import type { Interval, Lane } from './lanes'
import type { LaneRace } from './one-shot-race'
import type { RaceMember } from './race-members'
import { factorOf, killsInOne, raceOf } from './race-roster'
import { raceConfig } from './race-setup'
import type { RaceConfig, StreamSpacing } from './race-setup'
import { slotPosition } from './team'
import type { EvalContext, GroundPosition, HeroStats } from './types'
import { flightSeconds, shotTimes, shotTiming } from './wave'
import type { ShotTimes } from './wave'

/** One kind of enemy: its HP, its walk speed and the damage factor of each hero against it. */
export interface EnemySpec {
  id: string
  /** log10 of the HP of one enemy. */
  hpLog10: number
  /** Walk speed, scene units per game second. */
  speed: number
  /** log10 of the damage factor of each hero (by team index) against this enemy: shield and class; absent is 0. */
  damageLog10?: ReadonlyArray<number>
  /** The spawns of a wave the one-shot race plays; the tables' stream (race-setup.ts) when absent. */
  stream?: StreamSpacing
}

/** A hero that deals damage, with its coverage of each lane. */
export interface Shooter {
  /** Index in the team (and in the hero stats list). */
  index: number
  slot: number
  /**
   * log10 of the expected DPS (cl::bkq). The crit of live hits (HeroStats liveCrit) is left out here: the wave
   * simulation rolls it (skill-mastery.json praetorian liveHits closedForm, a model choice).
   */
  dpsLog10: number
  /** log10 of one hit without crit (cl::bkr): the DPS over the crit expectation and the attack speed. */
  hitLog10: number
  attackSpeed: number
  position: GroundPosition
  /** Range in scene units (the covered intervals follow from it, the position and the lanes). */
  rangeWorld: number
  /** Covered intervals of each lane. */
  intervals: Interval[][]
  /** First covered arc length of each lane; Infinity when the hero does not cover it. */
  entry: number[]
}

export type KillRegime = 'manyHits' | 'oneShot' | 'leak'

/**
 * The tag sources one played enemy carried when it died (team indices): the aura heroes whose skill was
 * active with the enemy in range, and the heroes whose mark it carried.
 */
export interface RealizedTags {
  auras: ReadonlyArray<number>
  marks: ReadonlyArray<number>
  /** By accumulator hero type: the largest accumulator among the active copies covering it (by::bag), before the kill adds. */
  mastery?: Readonly<Record<string, number>>
}

/** How an enemy of one kind ends on one lane. */
export interface LaneKill {
  /**
   * Set for one enemy of a played wave (the wave simulation): its tags are these, not the expected ones
   * of the closed form.
   */
  realized?: RealizedTags
  /**
   * Set for an outcome of the one-shot race: the team indices of the heroes whose marks these enemies
   * carried (the auras stay expected).
   */
  marks?: ReadonlyArray<number>
  lane: number
  /** The share of enemies that walk this lane. */
  weight: number
  regime: KillRegime
  /** Arc length where it dies; the lane length for a leak. */
  arc: number
  /** Ground point of the death; null for a leak. */
  point: GroundPosition | null
  /** Game seconds from its spawn to its death (or to the end of the lane). */
  seconds: number
  /** Kill share by team index; empty for a leak. */
  shares: ReadonlyArray<{ index: number; share: number }>
}

/** Rates above 10^this per unit length make the enemy die at the entry: the double range ends here. */
const MAX_RATE_LOG10 = 300

/** The shooters of a team: heroes with a DPS above 0, at their slot positions. */
export function shootersOf(heroes: ReadonlyArray<HeroStats>, positions: ReadonlyArray<GroundPosition>, lanes: ReadonlyArray<Lane>): Shooter[] {
  const result: Shooter[] = []
  heroes.forEach((hero, index) => {
    const dpsLog10 = bigLog10(hero.dps)
    if (dpsLog10 === -Infinity) return
    const intervals = lanes.map((lane) => coverIntervals(lane, positions[index], hero.rangeWorld))
    result.push({
      index,
      slot: hero.slot,
      dpsLog10,
      hitLog10: dpsLog10 - Math.log10(hero.crit.expectation) - Math.log10(hero.attackSpeed),
      attackSpeed: hero.attackSpeed,
      position: positions[index],
      rangeWorld: hero.rangeWorld,
      intervals,
      entry: intervals.map((list) => (list.length > 0 ? list[0][0] : Infinity)),
    })
  })
  return result
}

/** The stretches of a lane between consecutive coverage bounds, with the shooters covering each. */
export interface LaneCover {
  bounds: number[]
  /** Positions in the shooter list of the shooters covering [bounds[j], bounds[j + 1]]. */
  covering: number[][]
}

/** The covered stretches of every lane (they do not depend on the enemy). */
export function laneCovers(shooters: ReadonlyArray<Shooter>, laneCount: number): LaneCover[] {
  return Array.from({ length: laneCount }, (_, lane) => {
    const bounds = [...new Set(shooters.flatMap((shooter) => shooter.intervals[lane].flat()))].sort((a, b) => a - b)
    const covering = bounds.slice(0, -1).map((from, j) => {
      const middle = (from + bounds[j + 1]) / 2
      return shooters.flatMap((shooter, at) => (covers(shooter.intervals[lane], middle) ? [at] : []))
    })
    return { bounds, covering }
  })
}

// The arc where D(s) of the heroes that need several hits reaches the HP, searched below `limit`;
// Infinity when it does not. A hero whose one hit kills kills where that hit lands (oneShotDeath).
function manyHitsArc(shooters: ReadonlyArray<Shooter>, cover: LaneCover, enemy: EnemySpec, limit: number): number {
  const speedLog10 = Math.log10(enemy.speed)
  const rates = shooters.map((shooter) => (killsInOne(shooter, enemy)
    ? 0
    : 10 ** Math.min(MAX_RATE_LOG10, shooter.dpsLog10 + factorOf(enemy, shooter.index) - enemy.hpLog10 - speedLog10)))
  const { bounds, covering } = cover
  let damage = 0
  for (let j = 0; j + 1 < bounds.length && bounds[j] < limit; j += 1) {
    let rate = 0
    for (const at of covering[j]) rate += rates[at]
    if (rate <= 0) continue
    const need = (1 - damage) / rate
    if (bounds[j] + need <= bounds[j + 1]) return bounds[j] + need
    damage += rate * (bounds[j + 1] - bounds[j])
  }
  return Infinity
}

function normalize(weights: Array<{ index: number; weight: number }>): Array<{ index: number; share: number }> {
  const total = weights.reduce((sum, entry) => sum + entry.weight, 0)
  return weights.map((entry) => ({ index: entry.index, share: entry.weight / total }))
}

function manyHitsShares(shooters: ReadonlyArray<Shooter>, lane: number, enemy: EnemySpec, arc: number) {
  const killers = shooters.filter((shooter) => !killsInOne(shooter, enemy) && covers(shooter.intervals[lane], arc))
  const top = Math.max(...killers.map((shooter) => shooter.dpsLog10 + factorOf(enemy, shooter.index)))
  return normalize(killers.map((shooter) => ({ index: shooter.index, weight: 10 ** (shooter.dpsLog10 + factorOf(enemy, shooter.index) - top) })))
}

/**
 * When the hits land: `shot` gives when a one-shot hero fires and when its hit lands, in game seconds after
 * the enemy enters its range, in the state of a hero that has just landed a kill (`distanceAt(wait)` is the
 * distance from the hero to the enemy that long after the entry); `flight` gives the game seconds from an
 * attack to its hit landing on an enemy `distance` away; `interval` the game seconds between two attacks;
 * `race` the constants of the one-shot race.
 */
export interface ShotDelay {
  shot: (shooter: Shooter, distanceAt: (wait: number) => number) => ShotTimes
  flight: (shooter: Shooter, distance: number) => number
  interval: (attackSpeed: number) => number
  race: RaceConfig
}

/**
 * No delay: a hero fires the moment an enemy enters its range and the hit lands at once; one enemy is
 * played, so the first hero whose range it enters (the first in team order on a tie) kills it.
 */
export const NO_DELAY: ShotDelay = {
  shot: () => ({ wait: 0, total: 0 }),
  flight: () => 0,
  interval: () => 0,
  race: {
    rules: { retarget: Infinity, distanceRefresh: 0, futureHpReset: Infinity, frame: 0 }, phases: 1, waves: 1, burnIn: 0, seed: 0,
    stream: { spacing: 1, firstDelay: 0, phases: [[1]], extraBoss: 0, extraBossFactor: 1 },
  },
}

const delayCache = new WeakMap<EvalContext['models'], ShotDelay>()

/** The shot delay of the tables at the evaluator's game speed (wave.ts shotTimes and flightSeconds), one per tables. */
export function shotDelayOf(ctx: Pick<EvalContext, 'models'>): ShotDelay {
  const known = delayCache.get(ctx.models)
  if (known) return known
  const delay = delayOf(ctx)
  delayCache.set(ctx.models, delay)
  return delay
}

function delayOf(ctx: Pick<EvalContext, 'models'>): ShotDelay {
  const timing = shotTiming(ctx.models)
  return {
    shot: (shooter, distanceAt) => shotTimes(timing, shooter.attackSpeed, distanceAt),
    flight: (shooter, distance) => flightSeconds(timing, shooter.attackSpeed, distance),
    // cl.hhd = 1f / attSpeed in float32 (cl::bkm IL_0064-IL_0071).
    interval: (attackSpeed) => Math.fround(1 / attackSpeed),
    race: raceConfig(ctx.models),
  }
}

// The shot times of a shooter depend only on the delay, the lane and the walk speed (not on the HP or the
// shield scenario): they are kept per delay, shooter, lane and speed.
const shotCache = new WeakMap<ShotDelay, WeakMap<Shooter, Array<Map<number, ShotTimes>>>>()

function cachedShot(delay: ShotDelay, shooter: Shooter, lane: Lane, laneIndex: number, speed: number): ShotTimes {
  let byShooter = shotCache.get(delay)
  if (!byShooter) shotCache.set(delay, (byShooter = new WeakMap()))
  let byLane = byShooter.get(shooter)
  if (!byLane) byShooter.set(shooter, (byLane = shooter.entry.map(() => new Map())))
  const bySpeed = byLane[laneIndex]
  const known = bySpeed.get(speed)
  if (known) return known
  const entry = shooter.entry[laneIndex]
  const distanceAt = (wait: number): number => {
    const point = pointAt(lane, entry + speed * wait)
    return Math.hypot(shooter.position.x - point.x, shooter.position.z - point.z)
  }
  const times = delay.shot(shooter, distanceAt)
  bySpeed.set(speed, times)
  return times
}

/** The one-shot heroes of an enemy kind that reach a lane. */
const oneShotsOn = (shooters: ReadonlyArray<Shooter>, laneIndex: number, enemy: EnemySpec): Shooter[] =>
  shooters.filter((shooter) => killsInOne(shooter, enemy) && shooter.entry[laneIndex] !== Infinity)

// The arc where the first one-shot hero fires on a lane, each in the state of a hero that has just landed
// a kill (Infinity when none reaches the lane): before the many-hits arc, the race decides the lane.
function firstOneShotArc(shooters: ReadonlyArray<Shooter>, lane: Lane, laneIndex: number, enemy: EnemySpec, delay: ShotDelay): number {
  let first = Infinity
  for (const shooter of oneShotsOn(shooters, laneIndex, enemy)) {
    const entry = shooter.entry[laneIndex]
    first = Math.min(first, entry + enemy.speed * cachedShot(delay, shooter, lane, laneIndex, enemy.speed).wait)
  }
  return first
}

// The lane outcomes of a lane the race decides: one per killer and set of marks, at the mean arc of those
// kills; an enemy no one-shot hero took dies by the many hits of the others when they reach its HP before
// the lane ends (`missed`), else it leaks. The outcomes of the killers depend only on the played lane (its
// race is kept for one map, enemy speed and lane share), so they are built once per played lane; they are
// shared and not to be changed.
const outcomeCache = new WeakMap<LaneRace, LaneKill[]>()

function racedOutcomes(race: LaneRace, lanes: ReadonlyArray<Lane>, lane: number, enemy: EnemySpec, missed: LaneKill): LaneKill[] {
  if (race.enemies === 0) return [missed]
  const { weight } = missed
  let outcomes = outcomeCache.get(race)
  if (!outcomes) {
    outcomes = race.outcomes.map(({ killer, marks, kills, arc }) => ({
      lane, weight: (weight * kills) / race.enemies, regime: 'oneShot', arc, point: pointAt(lanes[lane], arc), seconds: arc / enemy.speed,
      shares: [{ index: killer, share: 1 }], marks,
    }))
    outcomeCache.set(race, outcomes)
  }
  return race.leaks > 0 ? [...outcomes, { ...missed, weight: (weight * race.leaks) / race.enemies }] : outcomes
}

// Many hits: the damage fired reaches the HP at `many` (the guard then sends the heroes to the next enemy);
// the enemy dies where those last hits land, one flight later, by the heroes covering `many`. A death point
// no hero covers has no killer and counts as a leak (it does not occur: the many-hits arc lies in a stretch
// some hero covers).
function manyHitsDeath(shooters: ReadonlyArray<Shooter>, lanes: ReadonlyArray<Lane>, lane: number, enemy: EnemySpec, many: number, delay: ShotDelay, leak: LaneKill): LaneKill {
  const shares = manyHitsShares(shooters, lane, enemy, many)
  if (shares.length === 0) return leak
  const firePoint = pointAt(lanes[lane], many)
  const flight = shares.reduce((sum, { index, share }) => {
    const shooter = shooters.find((entry) => entry.index === index) as Shooter
    return sum + share * delay.flight(shooter, Math.hypot(shooter.position.x - firePoint.x, shooter.position.z - firePoint.z))
  }, 0)
  const arc = many + enemy.speed * flight
  if (arc > lanes[lane].length) return leak
  return { lane, weight: leak.weight, regime: 'manyHits', arc, point: pointAt(lanes[lane], arc), seconds: arc / enemy.speed, shares }
}

/**
 * How one enemy kind ends on every lane of the map (`stretches` from laneCovers of the same shooters): a
 * lane where the first one-shot hero fires before the many-hits damage reaches the HP is decided by the
 * one-shot race (one outcome per killer), any other by the many-hits death.
 */
export function laneKills(
  shooters: ReadonlyArray<Shooter>, lanes: ReadonlyArray<Lane>, enemy: EnemySpec, stretches = laneCovers(shooters, lanes.length), delay: ShotDelay = NO_DELAY,
  members: ReadonlyArray<RaceMember> = [],
): LaneKill[] {
  let race: LaneRace[] | null = null
  return lanes.flatMap((laneShape, lane) => {
    const weight = 1 / lanes.length
    const leak: LaneKill = { lane, weight, regime: 'leak', arc: laneShape.length, point: null, seconds: laneShape.length / enemy.speed, shares: [] }
    const fire = firstOneShotArc(shooters, laneShape, lane, enemy, delay)
    const many = manyHitsArc(shooters, stretches[lane], enemy, fire)
    if (fire !== Infinity && fire <= many) {
      race ??= raceOf(shooters, lanes, enemy, delay, members)
      const after = manyHitsArc(shooters, stretches[lane], enemy, Infinity)
      return racedOutcomes(race[lane], lanes, lane, enemy, after === Infinity ? leak : manyHitsDeath(shooters, lanes, lane, enemy, after, delay, leak))
    }
    return many === Infinity ? [leak] : [manyHitsDeath(shooters, lanes, lane, enemy, many, delay, leak)]
  })
}

/**
 * The kill share of every hero of the team (by placement slot) for one enemy kind, averaged over the
 * lanes; the shares add up to 1 minus the share of enemies that leak.
 */
export function killShares(heroes: ReadonlyArray<HeroStats>, ctx: EvalContext, enemy: EnemySpec): Record<number, number> {
  const lanes = lanesOf(ctx.mapData, ctx.mapIndex)
  const positions = heroes.map((hero) => slotPosition(ctx, hero.slot))
  const shooters = shootersOf(heroes, positions, lanes)
  const result: Record<number, number> = Object.fromEntries(heroes.map((hero) => [hero.slot, 0]))
  for (const kill of laneKills(shooters, lanes, enemy, laneCovers(shooters, lanes.length), shotDelayOf(ctx))) {
    for (const { index, share } of kill.shares) result[heroes[index].slot] += kill.weight * share
  }
  return result
}
