// The cooldown buffs in the wave simulation, frame by frame as the game runs them (skill-timing.json
// cooldownSpeed buff): the cast of a warlock or necromancer writes its value and its active time on every hero
// of its heroesInRange, itself included (cl::bmo); a hero's cooldown tick multiplies the buffs it holds while
// they are above 0 (cl::Update IL_0820-IL_0890); then each window counts down and at 0 clears its value and,
// for the warlock, the instant chance of its mastery (cl::Update IL_0A32-IL_0AEE); the instant roll at the end
// of the active time reads that chance (cl::Update IL_03F9).
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { laneMap, STRAIGHT } from './fixtures/team-sim-fixture.mjs'
import { context, models, neutralAccount, syntheticGameData, team, f } from './fixtures/team-eval-fixture.mjs'

const { runSkillTimers, castBuffs } = await loadTsModule('src/lib/team-sim/heroes.ts')
const { buildWorld } = await loadTsModule('src/lib/team-sim/world.ts')
const { createRng } = await loadTsModule('src/lib/rng.ts')

const FIELDS = models.skillTiming.cooldownSpeed.terms.filter((term) => term.buff).map((term) => term.id)
const WARLOCK = FIELDS.indexOf('warlockBuff')
const NECROMANCER = FIELDS.indexOf('necromancerBuff')
const STEP = 0.1

const simHero = (index, buffCast = null, skill = {}) => ({ index, skill: { activeTime: 10, cooldown: 30, instant: 0, ...skill }, buffCast })
const timers = (extra = {}) => ({
  attack: 0, retarget: 0, target: null, active: 0, cooldown: 0,
  buffValue: FIELDS.map(() => 0), buffLeft: FIELDS.map(() => 0), buffInstant: FIELDS.map(() => 0), ...extra,
})
const stateOf = (heroes, heroTimers, seed = 1) => ({ world: { step: STEP, heroes, buffFields: FIELDS.length }, rng: createRng(seed), heroes: heroTimers })

test('the table names the two buff fields the simulation keeps per hero', () => {
  assert.deepEqual(FIELDS.slice().sort(), ['necromancerBuff', 'warlockBuff'])
})

test('a warlock cast writes its value and its active time on every hero in its range, itself included', () => {
  const cast = { field: WARLOCK, lo: 2.5, hi: 2.5, targets: [0, 2], instant: null }
  const heroes = [simHero(0, cast), simHero(1), simHero(2)]
  const state = stateOf(heroes, [timers({ active: 10 }), timers(), timers()])
  castBuffs(state, heroes[0])
  for (const index of [0, 2]) {
    assert.equal(state.heroes[index].buffValue[WARLOCK], 2.5, `hero ${index}`)
    assert.equal(state.heroes[index].buffLeft[WARLOCK], 10, `hero ${index}`)
  }
  assert.deepEqual([state.heroes[1].buffValue[WARLOCK], state.heroes[1].buffLeft[WARLOCK]], [0, 0], 'out of range')
})

test('a necromancer cast rolls a value of [1.25, hi] for each target, and a later cast overwrites value and window', () => {
  const hi = f(1.5 + f(0.05 * 20))
  const cast = { field: NECROMANCER, lo: 1.25, hi, targets: [0, 1, 2], instant: null }
  const heroes = [simHero(0, cast), simHero(1), simHero(2)]
  const state = stateOf(heroes, [timers({ active: 10 }), timers(), timers()])
  castBuffs(state, heroes[0])
  const first = state.heroes.map((entry) => entry.buffValue[NECROMANCER])
  for (const value of first) assert.ok(value >= 1.25 && value <= hi && value === f(value), `${value}`)
  assert.ok(new Set(first).size === 3, 'one roll per target')
  state.heroes[0].active = 4
  castBuffs(state, heroes[0])
  assert.notDeepEqual(state.heroes.map((entry) => entry.buffValue[NECROMANCER]), first)
  for (const entry of state.heroes) assert.equal(entry.buffLeft[NECROMANCER], 4)
})

test('the cooldown tick multiplies the buffs held, then the windows count down and clear at 0', () => {
  const heroes = [simHero(0)]
  const held = timers({ cooldown: 30, buffValue: [0, 0], buffLeft: [0, 0] })
  held.buffValue[WARLOCK] = 2
  held.buffLeft[WARLOCK] = 1
  held.buffValue[NECROMANCER] = 3
  held.buffLeft[NECROMANCER] = 0.05
  const state = stateOf(heroes, [held])
  runSkillTimers(state, heroes[0], held)
  assert.ok(Math.abs(held.cooldown - (30 - STEP * 6)) < 1e-9, `${held.cooldown}: the window that ends this frame still counts`)
  assert.equal(held.buffValue[NECROMANCER], 0)
  assert.ok(held.buffLeft[NECROMANCER] <= 0)
  assert.ok(Math.abs(held.buffLeft[WARLOCK] - 0.9) < 1e-9)
  runSkillTimers(state, heroes[0], held)
  assert.ok(Math.abs(held.cooldown - (30 - STEP * 6 - STEP * 2)) < 1e-9, `${held.cooldown}: the warlock alone`)
})

test('the cooldown runs only once the active time is over, buffed or not', () => {
  const heroes = [simHero(0)]
  const held = timers({ active: 5, cooldown: 30 })
  held.buffValue[WARLOCK] = 2
  held.buffLeft[WARLOCK] = 10
  runSkillTimers(stateOf(heroes, [held]), heroes[0], held)
  assert.equal(held.cooldown, 30)
  assert.ok(Math.abs(held.buffLeft[WARLOCK] - (10 - STEP)) < 1e-9, 'the window counts down all the same')
})

test('the instant roll at the end of the active time adds the warlock mastery chance while it is set', () => {
  const heroes = [simHero(0)]
  const held = timers({ active: STEP / 2, cooldown: 30 })
  held.buffValue[WARLOCK] = 1.5
  held.buffLeft[WARLOCK] = 10
  held.buffInstant[WARLOCK] = 1
  runSkillTimers(stateOf(heroes, [held]), heroes[0], held)
  assert.equal(held.cooldown, 0, 'a chance of 100 % skips the cooldown')
  const plain = timers({ active: STEP / 2, cooldown: 30 })
  runSkillTimers(stateOf(heroes, [plain]), heroes[0], plain)
  assert.ok(plain.cooldown > 29, 'no chance without the buff')
})

test('the world gives each warlock and necromancer its buff cast: its range in slot order, itself included', () => {
  const map = laneMap([[0, 0], [1, 0], [0, 1], [60, 0]], [STRAIGHT])
  const gameData = syntheticGameData(['necromancer', 'warlock', 'archer', 'ballista'], [])
  const ctx = context(gameData, map, neutralAccount(gameData))
  const world = buildWorld(team(['necromancer', 0], ['warlock', 1], ['archer', 2], ['ballista', 3]), ctx, 1 / 60, 1)
  const [necromancer, warlock] = world.core.heroes
  const hi = (sp) => f(1.5 + f(0.05 * sp))
  assert.equal(world.buffFields, FIELDS.length)
  assert.deepEqual(world.heroes[0].buffCast, { field: NECROMANCER, lo: 1.25, hi: hi(necromancer.skillPower), targets: [0, 1, 2], instant: null })
  assert.deepEqual(world.heroes[1].buffCast, { field: WARLOCK, lo: hi(warlock.skillPower), hi: hi(warlock.skillPower), targets: [0, 1, 2], instant: null })
  assert.deepEqual([world.heroes[2].buffCast, world.heroes[3].buffCast], [null, null])
})

test('a hero takes its buff fields again at the next cast after its last window closed, cleared, instead of new ones', () => {
  const cast = { field: WARLOCK, lo: 2, hi: 2, targets: [0, 1], instant: null }
  const heroes = [simHero(0, cast), simHero(1)]
  const empty = () => ({ attack: 0, retarget: 0, target: null, active: 0, cooldown: 30, buffValue: [], buffLeft: [], buffInstant: [] })
  const state = stateOf(heroes, [{ ...empty(), active: 0.15 }, empty()])
  castBuffs(state, heroes[0])
  const held = state.heroes[1]
  const arrays = [held.buffValue, held.buffLeft, held.buffInstant]
  for (let frame = 0; frame < 3; frame += 1) runSkillTimers(state, heroes[1], held)
  assert.deepEqual([held.buffValue.length, held.buffLeft.length, held.buffInstant.length], [0, 0, 0], 'no buff held after the window')
  state.heroes[0].active = 5
  castBuffs(state, heroes[0])
  assert.deepEqual([held.buffValue, held.buffLeft, held.buffInstant].map((array, at) => array === arrays[at]), [true, true, true], 'the same arrays')
  assert.equal(held.buffValue[WARLOCK], 2)
  assert.equal(held.buffLeft[WARLOCK], 5)
  assert.equal(held.buffValue[NECROMANCER], 0)
  assert.ok(!(held.buffLeft[NECROMANCER] > 0))
})
