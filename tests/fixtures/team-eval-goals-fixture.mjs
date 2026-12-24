// Toy maps and helpers for the goal yield tests: lanes made by hand, hero stats with only what the kill
// shares read, and the roundings the game uses, so expected numbers can be written from the tables.
import assert from 'node:assert/strict'
import { context, models, neutralAccount } from './team-eval-fixture.mjs'

/**
 * The model tables with the one-shot race in continuous time (goals.json killRules.killShare.race
 * frameTime 0): the hand arithmetic of the toy tests needs no frame rounding. The real-data tests keep
 * the frame time of the tables.
 */
export const continuousModels = (() => {
  const copy = structuredClone(models)
  copy.goals.killRules.killShare.race.frameTime = 0
  return copy
})()

const point = ([x, z]) => ({ world: { x, y: 0, z }, px: { x: 0, y: 0 } })

/** A map at index 0 with placement slot n at placements[n] = [x, z] and the given lanes (lists of [x, z]). */
export function laneMap(placements, lanes) {
  return {
    maps: [{
      index: 0, key: 'toyMap', nameEn: 'Toy', image: '', size: { w: 1, h: 1 },
      placements: placements.map((at, num) => ({ num, world: point(at).world, px: { x: 0, y: 0 } })),
      path: lanes[0].map(point), paths: lanes.map((lane) => lane.map(point)), calibration: { meanError: 0, maxError: 0 },
    }],
    heroes: {}, icons: {},
  }
}

/**
 * One straight lane from (0, 0) to (20, 0): a hero at (x, 0) with range r covers [x − r, x + r].
 * Slots: 0 (5, 0), 1 (12, 0), 2 (5, 0.5), 3 (5, −0.5), 4 (6, 0).
 */
export const STRAIGHT = laneMap([[5, 0], [12, 0], [5, 0.5], [5, -0.5], [6, 0]], [[[0, 0], [20, 0]]])

/**
 * Two lanes far apart, both from x = 0 to x = 20: lane A at z = 0, lane B at z = 100. Slot 0 (2, 1)
 * reaches lane A only, slot 1 (2, 101) lane B only; the others are near lane A for support heroes:
 * 2 (3, −4.5), 3 (2, 3), 4 (6.5, 3), 5 (4, −4), 6 (6, −3.5).
 */
export const TWO_LANES = laneMap([[2, 1], [2, 101], [3, -4.5], [2, 3], [6.5, 3], [4, -4], [6, -3.5]], [[[0, 0], [20, 0]], [[0, 100], [20, 100]]])

/** A level damage that kills every enemy of the first waves with one hit. */
export const STRONG = { levelDpsLog10: 5 }

/**
 * Game seconds from an attack to its hit landing on an enemy `distance` away, at game speed 1: the wind-up
 * 0.4 / (max(1, attSpeed) + 0.25) and the flight distance / 15 (goals-waves.json enemy.projectile).
 */
export const flightOf = (attackSpeed, distance) => 0.4 / (Math.max(1, attackSpeed) + 0.25) + distance / 15

/**
 * Game seconds from an enemy entering a one-shot hero's range to the hit landing, in the steady state of the
 * overkill guard (wave.ts shotTimes): one attack interval when the flight to where the hero fires is shorter
 * than it, else the interval and that flight (`distance`: from the hero to the enemy where it fires).
 */
export function hitDelay(attackSpeed, distance) {
  const interval = 1 / attackSpeed
  const flight = flightOf(attackSpeed, distance)
  return flight < interval ? interval : interval + flight
}

/**
 * Where a balanced militia on slot 0 or 1 of TWO_LANES kills: it reaches its lane from the spawn on
 * (entry 0, at most √5 from the hero), attacks once a second, and its flight (0.32 + at most √5 / 15 s) is
 * shorter than that, so the hit lands one second after the entry; the enemy walks 3 units a second.
 */
export const DEATH_ARC = 3 * hitDelay(1, Math.sqrt(5))

/** Game seconds of a wave of the first ten when every enemy dies at DEATH_ARC: spawns 0.1 + 1 × 14.1, then the walk. */
export const WAVE_SECONDS = 0.1 + 14.1 + DEATH_ARC / 3

/** A neutral account for the game data at a reference wave (the best and current wave too). */
export function accountAt(gameData, wave = 1) {
  const base = neutralAccount(gameData)
  return { ...base, referenceWave: wave, bestWave: wave, currentWave: wave }
}

export const toyContext = (gameData, map, account = accountAt(gameData)) => ({ ...context(gameData, map, account, 0), models: continuousModels })

/** A hero stats record with only what the kill shares read. */
export const shooter = (slot, dps, rangeWorld, attackSpeed = 1, critExpectation = 1) => ({
  slot, heroId: `h${slot}`, rangeWorld, attackSpeed,
  dps: { mantissa: dps / 10 ** Math.floor(Math.log10(dps)), exponent: Math.floor(Math.log10(dps)) },
  crit: { expectation: critExpectation },
})

export const near = (a, b, tolerance = 1e-12) => Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b))

/** System.Math.Round: to the nearest integer, a tie to the even one (also BigDouble::cfc below 1e17). */
export const roundEven = (x) => (x - Math.floor(x) === 0.5 ? (Math.floor(x) % 2 === 0 ? Math.floor(x) : Math.floor(x) + 1) : Math.round(x))

/** ci::bbp: half up on the float32 value. */
export const bbp = (x) => {
  const v = Math.fround(x)
  return v % 1 >= 0.5 ? Math.ceil(v) : Math.floor(v)
}

export function assertShares(actual, expected) {
  assert.deepEqual(Object.keys(actual).sort(), Object.keys(expected).sort())
  for (const [slot, share] of Object.entries(expected)) assert.ok(near(actual[slot], share), `slot ${slot}: ${actual[slot]} vs ${share}`)
}

/** The plain value of a log10 yield. */
export const valueOf = (log10) => 10 ** log10

/**
 * The super and ultra roll of a payout x already rounded: (1 − s)·x + s(1 − u)·R(x·S) + s·u·R(x·S·U),
 * s and u as shares (goals.json procRoll).
 */
export const procs = (x, s, S, u = 0, U = 1) => (1 - s) * x + s * (1 - u) * roundEven(x * S) + s * u * roundEven(x * S * U)

/** Expected exp of one wave of each kind on one lane (goals-waves.json perK: 15 normal, 0.1 boss). */
export const perWave = (normal, boss) => 15 * normal + 0.1 * boss
