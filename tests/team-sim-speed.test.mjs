// Game speed and the crit roll in the wave simulation.
// - goals-waves.json enemy: gameSpeedEffect (1 up to 5, 0.8 up to 7, 0.6 up to 10, 0.4 up to 15, then 0.25)
//   scales the projectile delays and is the retarget timer; the walk factors 0.9 from 9, 0.8 from 12, 0.7
//   from 15; the wind-up 0.4 / (max(1, attSpeed) × gameSpeed + 0.25).
// - goals.json critRoll: the plain crit rolls Random.Range(0, 100) <= critChance, so a chance c crits with
//   (c + 1) / 100; the super crit is rolled only after a crit, the ultra only after a super.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { models } from './fixtures/team-eval-fixture.mjs'
import { laneMap, STRAIGHT, toyContext, toyData } from './fixtures/team-sim-fixture.mjs'

const { buildWorld, simulateWaves } = await loadTsModule('src/lib/team-sim/index.ts')
const { simRules } = await loadTsModule('src/lib/team-sim/rules.ts')
const { critFactor } = await loadTsModule('src/lib/team-sim/hits.ts')
const { stepEnemies } = await loadTsModule('src/lib/team-sim/enemies.ts')
const { stepHero } = await loadTsModule('src/lib/team-sim/heroes.ts')
const { ALIVE } = await loadTsModule('src/lib/team-sim/state.ts')

const near = (a, b, tolerance = 1e-9) => Math.abs(a - b) <= tolerance

test('the rules at a game speed: gameSpeedEffect and the walk factor of the highest step reached', () => {
  const at = (speed) => simRules(models, speed)
  assert.deepEqual([1, 5, 6, 9, 10, 12, 15, 16].map((speed) => at(speed).speedEffect), [1, 1, 0.8, 0.6, 0.6, 0.4, 0.4, 0.25])
  assert.deepEqual([1, 8, 9, 11, 12, 14, 15, 30].map((speed) => at(speed).walkFactor), [1, 1, 0.9, 0.9, 0.8, 0.8, 0.7, 0.7])
  assert.deepEqual(at(1).windUp, { numerator: 0.4, floor: 1, add: 0.25 })
  assert.equal(at(1).period, 10)
  assert.throws(() => simRules(models, 0), RangeError)
})

test('toy at game speed 10: the frame, the walk, the wind-up and the flight follow the speed', () => {
  // dt 1/160 real s: a frame is 1/16 game s. Viking (attack speed 1.25, interval 0.8, hit 5 of 10 HP, never
  // crits) at (10, 0), range 3.6. The enemy spawns on frame 2 and walks 3 × 0.9 / 16 = 0.16875 per frame:
  // first in range on frame 40 (arc 6.4125; frame 39 has 6.24375). 13 frames reach 0.8: shots on frames 52
  // and 65, at arcs 8.4375 and 10.63125. Each lands after the wind-up 0.4 / (1.25 × 10 + 0.25) × 0.6 and the
  // flight distance / 15 × 0.6: at 3.33132 s (frame 54) and 4.10657 s (frame 66), the kill, at arc 0.16875 × 64.
  const ctx = toyContext(toyData(['viking'], ['viking']), laneMap([[10, 0]], [STRAIGHT]))
  const result = simulateWaves([{ heroId: 'viking', slot: 0, style: 'balanced', levelDpsLog10: Math.log10(5) }], ctx, {
    seed: 1, waves: 1, dt: 1 / 160, gameSpeed: 10, trace: true, spawns: [[{ kind: 'tier1' }]],
  })
  const delay = (0.4 / (1.25 * 10 + 0.25)) * 0.6
  assert.deepEqual(result.trace.shots.map((shot) => shot.firedAt * 16), [52, 65])
  assert.ok(near(result.trace.shots[0].landsAt, 52 / 16 + delay + ((10 - 0.16875 * 50) / 15) * 0.6))
  assert.ok(near(result.trace.shots[1].landsAt, 65 / 16 + delay + ((0.16875 * 63 - 10) / 15) * 0.6))
  const [record] = result.records
  assert.equal(record.endedAt * 16, 66)
  assert.ok(near(record.arc, 0.16875 * 64))
})

// A bare run state over the given enemies and hero timers, for driving single frames.
const bareState = (world, enemies, heroes = []) => ({
  world, rng: () => 1, now: 0, enemies, pending: enemies.length, heroes, events: [], seq: 0, damage: world.damage[0],
  records: [], nextId: enemies.length, spawned: enemies.length, wasted: 0, trace: null,
})
// An enemy alive on the straight lane at `arc`.
const enemyAt = (id, arc, extra = {}) => ({
  id, wave: 0, kind: 0, lane: 0, delay: 0, state: ALIVE, spawnedAt: 0, arc, segment: 1, position: { x: arc, z: 0 },
  hp: 1, futureHp: 1, futureWait: 1, auraClock: 0, curse: 1, distance: 20 - arc, refresh: 0, marks: [], ...extra,
})

test('toy at game speed 10: the retarget timer and the futureHp reset run on game time, the aura evaluation on real time', () => {
  // Frames of 0.011 real s, 0.11 game s; gameSpeedEffect 0.6.
  const DT10 = 0.011
  const STEP = DT10 * 10
  const map = laneMap([[10, 0]], [STRAIGHT])
  const frames = (state, n, step) => { for (let i = 0; i < n; i += 1) { state.now += DT10; step(state) } }

  // Retarget (cl.Update): the timer adds the game time and runs to gameSpeedEffect, 0.6 game s: the sixth
  // frame (0.66). The hero holds A; B, also in range, leads (smaller distanceToTower) and is taken then. A
  // timer running to 1 would wait for the tenth frame.
  const world = buildWorld([{ heroId: 'viking', slot: 0, style: 'balanced', levelDpsLog10: Math.log10(5) }], toyContext(toyData(['viking']), map), DT10, 10)
  assert.equal(world.step, STEP)
  assert.equal(world.rules.speedEffect, 0.6)
  const [a, b] = [enemyAt(0, 9, { futureHp: 1e9, hp: 1e9 }), enemyAt(1, 11, { futureHp: 1e9, hp: 1e9 })]
  const timers = {
    attack: 0, retarget: 0, target: a, active: 0, cooldown: 1e9, buffValue: [], buffLeft: [], buffInstant: [], buffDamage: [], buffSpeed: [], buffSplash: [],
    damageFactor: 1, interval: world.heroes[0].interval, range: world.heroes[0].range,
  }
  const hero = bareState(world, [a, b], [timers])
  frames(hero, 5, (state) => stepHero(state, world.heroes[0]))
  assert.equal(timers.target, a)
  frames(hero, 1, (state) => stepHero(state, world.heroes[0]))
  assert.equal(timers.target, b)

  // futureHp reset (by.hbn): a spent futureHp comes back after futureHpReset = 1 game s, the tenth frame
  // (9 × 0.11 = 0.99 is short of it). Counted in real time it would take 91 frames.
  const spentEnemy = enemyAt(0, 0, { hp: 0.5, futureHp: 0 })
  const guard = bareState(world, [spentEnemy])
  frames(guard, 9, stepEnemies)
  assert.equal(spentEnemy.futureHp, 0)
  frames(guard, 1, stepEnemies)
  assert.equal(spentEnemy.futureHp, 0.5)

  // Aura evaluation (by.hdf): the enemy's clock adds the real frame time and evaluates its auras at 0.1 real
  // s whatever the game speed (v17.1; v17.02 had 0.2 × gameSpeedEffect = 0.12 s), the 10th frame (0.110;
  // nine frames are 0.099). A witch with an active curse stands over it: the curse counts from that frame.
  // A clock of game time would evaluate on the 1st frame, the v17.02 bound on the 11th.
  const witchData = toyData(['witch'], [])
  const auraWorld = buildWorld([{ heroId: 'witch', slot: 0, style: 'balanced' }], toyContext(witchData, map), DT10, 10)
  const [witch] = auraWorld.heroes
  assert.equal(witch.skill.mode, 'curse')
  assert.ok(witch.skill.value > 1 && witch.range > 3)
  const cursed = enemyAt(0, 8)
  const auras = bareState(auraWorld, [cursed], [{
    attack: 0, retarget: 0, target: null, active: 100, cooldown: 1, buffValue: [], buffLeft: [], buffInstant: [], buffDamage: [], buffSpeed: [], buffSplash: [],
    damageFactor: 1, interval: witch.interval, range: witch.range,
  }])
  frames(auras, 9, stepEnemies)
  assert.equal(cursed.curse, 1)
  frames(auras, 1, stepEnemies)
  assert.equal(cursed.curse, witch.skill.value)
})

test('crit, super crit and ultra crit are rolled one after the other', () => {
  // Shares [c, s, u], damages [2, 3, 4]: no crit 1, a crit 2, a super crit 2 × 3, an ultra crit 2 × 3 × 4.
  // Every draw list ends with one spare draw of 0.01, low enough to pass any roll, and the source throws
  // once it is used up: a roll made out of turn (a super crit after a failed crit, say) takes the spare and
  // changes both the factor and the count of draws.
  const SPARE = 0.01
  const factor = (shares, draws) => {
    const queue = [...draws, SPARE]
    const rng = () => {
      if (queue.length === 0) throw new Error('more draws than the test provides')
      return queue.shift()
    }
    const value = critFactor({ rng, world: { heroes: [{ crit: shares, critDamage: [2, 3, 4] }] } }, 0)
    return [value, draws.length + 1 - queue.length]
  }
  assert.deepEqual(factor([0.5, 0.5, 0.5], [0.6]), [1, 1])
  assert.deepEqual(factor([0.5, 0.5, 0.5], [0.4, 0.6]), [2, 2])
  assert.deepEqual(factor([0.5, 0.5, 0.5], [0.4, 0.4, 0.6]), [6, 3])
  assert.deepEqual(factor([0.5, 0.5, 0.5], [0.4, 0.4, 0.4]), [24, 3])
  // Without a crit chance nothing is rolled, whatever the super and ultra chances.
  assert.deepEqual(factor([0, 1, 1], []), [1, 0])
  assert.deepEqual(factor([1, 0, 1], [0.99]), [2, 1])
  // The spare is the last draw: a roll past it throws.
  assert.throws(() => factor([1, 1, 1], [0.5]), /more draws/)
})

test('the live crit roll is a roll below the chance (goals.json critRoll, v17.1), as super, ultra and divine', () => {
  const heroOf = (chance) => {
    const data = toyData(['viking'], [], { viking: { baseCritChance: chance } })
    return buildWorld([{ heroId: 'viking', slot: 0, style: 'balanced' }], toyContext(data, laneMap([[10, 0]], [STRAIGHT])), 0.05, 1).heroes[0]
  }
  assert.deepEqual(heroOf(9).crit, [0.09, 0, 0, 0])
  assert.deepEqual(heroOf(-1).crit, [0, 0, 0, 0])
  assert.deepEqual(heroOf(99).crit, [0.99, 0, 0, 0])
  assert.deepEqual(heroOf(100).crit, [1, 0, 0, 0])
})
