// The controls on the Immortal Boss (src/lib/pvp-boss/control.ts): the immune limit of the account, the speed the
// controls leave (confused over stunned over slowed, never below the floor), the timers, the limits of the counted
// controls, and on toy maps: a slow lengthens an attempt at most to the floor, every counted control stops at its
// limit, and an attempt with every control stays within the bound the table's floor and the limit give.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { loadTeamModels } from './fixtures/team-account-fixture.mjs'
import { laneMap, toyContext, toyData, withoutSelfBuffs } from './fixtures/team-sim-fixture.mjs'

const control = await loadTsModule('src/lib/pvp-boss/control.ts')
const { buildBossWorld, simulateBoss } = await loadTsModule('src/lib/pvp-boss/index.ts')
const { applyControl, bossSpeed, controlSpec, newControl, tickControl } = control
const models = loadTeamModels()
const table = models.goalsPvpBoss

const account = (levels = {}, flags = {}) => ({ levels, flags })

test('the immune limit is the base, plus the ticket level, plus one with the font style challenge', () => {
  const ticket = models.skills.crowdControl.immuneLimit.ticket.loads.replace('bt::', '')
  assert.equal(controlSpec(models, account(), table).limit, 3)
  assert.equal(controlSpec(models, account({ [ticket]: 2 }), table).limit, 5)
  assert.equal(controlSpec(models, account({ [ticket]: 2 }, { 'fontStyleChallengeCompleted[7]': true }), table).limit, 6)
})

test('the speed the controls leave: confused over stunned over slowed, never below the floor', () => {
  const spec = controlSpec(models, account(), table)
  const base = table.movement.speed.value
  assert.equal(bossSpeed(spec, newControl(), base), base)
  assert.equal(bossSpeed(spec, { ...newControl(), slow: 0.5 }, base), base * 0.5)
  assert.equal(bossSpeed(spec, { ...newControl(), slow: 0.75, aura: 0.9 }, base), base * spec.floor)
  assert.equal(bossSpeed(spec, { ...newControl(), slow: 0.5, sorcerer: 1 }, base), 0)
  assert.ok(Math.abs(bossSpeed(spec, { ...newControl(), sorcerer: 1, confuse: 2, confuseMastery: 5 }, base) - base * (1 + spec.confusePerLevel * 5)) < 1e-12)
})

test('the chieftan\'s slow ends with its time; the stun and confusion timers run down', () => {
  const state = { ...newControl(), slow: 0.4, slowTime: 0.1, champion: 1, confuse: 0.5 }
  tickControl(state, 0.05)
  assert.equal(state.slow, 0.4)
  tickControl(state, 0.06)
  assert.equal(state.slow, 0)
  assert.ok(Math.abs(state.champion - 0.89) < 1e-12 && Math.abs(state.confuse - 0.39) < 1e-12)
})

test('a counted control works only up to the limit; the chieftan\'s slow has none', () => {
  const spec = controlSpec(models, account(), table)
  const state = newControl()
  const hero = (role, mastery = 0) => ({ role, power: 10, mastery, active: 3 })
  const teleports = Array.from({ length: 5 }, () => applyControl(spec, state, hero('skymage')))
  assert.deepEqual(teleports, ['teleport', 'teleport', 'teleport', null, null])
  for (let i = 0; i < 5; i += 1) applyControl(spec, state, hero('champion'))
  assert.equal(state.counters.champion, spec.limit)
  assert.equal(state.applied.stunSeconds, spec.limit * spec.championStun)
  for (let i = 0; i < 5; i += 1) applyControl(spec, state, hero('chieftan', 2))
  assert.equal(state.counters.chieftan, spec.limit, 'the mastery stun is counted')
  assert.ok(state.slow > 0, 'the slow works every time')
  assert.equal(applyControl(spec, state, hero('viking')), null)
})

// ---- toy attempts ----

const HEROES = ['viking', 'apprentice', 'sorcerer', 'elementalist', 'skymage', 'champion', 'chieftan']
const data = toyData(HEROES, ['viking'])
const toyCtx = (map) => withoutSelfBuffs(toyContext(data, map, 1))
const member = (heroId, slot) => ({ heroId, slot, style: 'balanced', levelDpsLog10: 40 })
const LANE = [[0, 0], [30, 0]]
const gold = { league: 3, modifier: table.enums.modifier.noImmunity }
const walkSeconds = (world, length) => length / (world.table.movement.speed.value * world.sim.rules.walkFactor)

test('an apprentice\'s aura lengthens an attempt, never past the walk at the floor speed', () => {
  const plain = buildBossWorld([member('viking', 0)], toyCtx(laneMap([[15, 1]], [LANE])))
  const slowed = buildBossWorld([member('viking', 0), member('apprentice', 1)], toyCtx(laneMap([[15, 1], [15, -1]], [LANE])))
  // The apprentice's skill (10 s active in a cycle of 34) starts at a random point of its cycle: on some seeds it
  // is never active while the boss is in its range.
  const unslowed = simulateBoss(plain, { event: gold, seed: 1 }).seconds
  const slowedSeconds = [1, 2, 3, 4].map((seed) => simulateBoss(slowed, { event: gold, seed }).seconds)
  for (const seconds of slowedSeconds) {
    assert.ok(seconds >= unslowed - slowed.sim.step, `${seconds} >= ${unslowed}`)
    assert.ok(seconds <= walkSeconds(slowed, 30) / slowed.control.floor + slowed.sim.step)
  }
  assert.ok(slowedSeconds.some((seconds) => seconds > unslowed + slowed.sim.step), `${slowedSeconds} against ${unslowed}`)
})

test('every control together: each counter stops at the limit and the attempt stays within its bound', () => {
  const slots = [[15, 1], [15, -1], [10, 1], [10, -1], [20, 1], [20, -1], [25, 1]]
  const world = buildBossWorld(HEROES.map((heroId, at) => member(heroId, at)), toyCtx(laneMap(slots, [LANE])))
  const { limit, floor, confusePerLevel } = world.control
  const elementalist = world.controlHeroes.find((hero) => hero.role === 'elementalist')
  for (const seed of [1, 2, 3, 4, 5]) {
    const result = simulateBoss(world, { event: gold, seed })
    for (const [kind, count] of Object.entries(result.control.counters)) assert.ok(count <= limit, `${kind} ${count}`)
    // Each walk takes at most the lane at the floor speed; a stun adds its seconds; a confused second walks back
    // at most (1 + perLevel × L) × base, which the floor speed takes back in that over the floor.
    const back = 1 + (1 + confusePerLevel * elementalist.mastery) / floor
    const bound = (1 + result.control.teleports) * walkSeconds(world, 30) / floor + result.control.stunSeconds + back * result.control.confuseSeconds
    assert.ok(result.seconds <= bound + world.sim.step, `seed ${seed}: ${result.seconds} s, bound ${bound}`)
    assert.ok(result.seconds < 3600)
  }
})
