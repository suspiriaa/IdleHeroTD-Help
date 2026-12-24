// The live team buffs in the wave simulation (skills.json liveBuffs): the cast of a druid, wizard or necromancer
// writes its values and its active time on the heroes of its heroesInRange, itself included, and their live hit and
// attack interval are recomputed (cl::bkm); at the end of the window the values are cleared and recomputed again. The
// attack speed buffs multiply before the cap 10 + ascAttSpeedMax; the excess raises the hit by goals.json
// attackSpeedOverflow per point. The expected DPS (the damage goal, the clear test) leaves them out.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { laneMap, STRAIGHT } from './fixtures/team-sim-fixture.mjs'
import { context, evaluator, f, models, neutralAccount, syntheticGameData, team } from './fixtures/team-eval-fixture.mjs'

const await_heroes = await loadTsModule('src/lib/team-sim/heroes.ts')
const { castBuffs, liveStats, runSkillTimers, startTimers } = await_heroes
const { buildWorld, simulateWaves } = await loadTsModule('src/lib/team-sim/index.ts')
const { createRng } = await loadTsModule('src/lib/rng.ts')
const { ALIVE } = await loadTsModule('src/lib/team-sim/state.ts')
const { goalsValue, tablesOf } = await loadTsModule('src/lib/team-eval/tables.ts')

const DT = 1 / 60
const MAP = laneMap([[0, 0], [1, 0], [0, 1], [60, 0]], [STRAIGHT])
const ctxOf = (heroIds) => {
  const gameData = syntheticGameData(heroIds, [])
  return context(gameData, MAP, neutralAccount(gameData))
}
const stateOf = (world, seed = 1) => {
  const state = { world, rng: createRng(seed), heroes: [] }
  state.heroes = startTimers({ ...state, rng: () => 0.999 }).map((timers) => ({ ...timers, active: 0, cooldown: 0 }))
  return state
}
/** goals.json attackSpeedOverflow (cl::bkr IL_02FD). */
const OVERFLOW = f(goalsValue(tablesOf(models), 'attackSpeedOverflow'))
const hiOf = (sp) => f(1.5 + f(0.05 * sp))

test('a wizard cast writes its attack speed on the heroes of its range: their attack interval shortens for the window', () => {
  const world = buildWorld(team(['wizard', 0], ['archer', 1], ['ballista', 3]), ctxOf(['wizard', 'archer', 'ballista']), DT, 1)
  const [wizard, archer] = world.heroes
  assert.deepEqual(wizard.buffCast.targets, [0, 1], 'the ballista stands out of range')
  assert.deepEqual(wizard.buffCast.values, [{ stat: 'attackSpeed', lo: hiOf(world.core.heroes[0].skillPower), hi: hiOf(world.core.heroes[0].skillPower) }])
  const state = stateOf(world)
  state.heroes[0].active = world.core.heroes[0].skill.activeTime
  castBuffs(state, wizard)
  const value = hiOf(world.core.heroes[0].skillPower)
  const held = state.heroes[1]
  const speed = f(archer.speed.uncapped * value)
  assert.equal(held.interval, f(1 / Math.min(speed, archer.speed.cap)))
  assert.ok(held.interval < archer.interval)
  assert.equal(state.heroes[2].interval, world.heroes[2].interval, 'out of range: as before')
  // The window ends: the value is cleared and the interval comes back.
  held.buffLeft[wizard.buffCast.field] = world.step / 2
  runSkillTimers(state, archer, held)
  assert.deepEqual([held.interval, held.damageFactor], [archer.interval, 1])
})

test('a druid cast multiplies the live hit of the heroes of its range for the window', () => {
  const world = buildWorld(team(['druid', 0], ['archer', 1]), ctxOf(['druid', 'archer']), DT, 1)
  const state = stateOf(world)
  state.heroes[0].active = 10
  castBuffs(state, world.heroes[0])
  const value = hiOf(world.core.heroes[0].skillPower)
  assert.deepEqual(state.heroes.map((timers) => timers.damageFactor), [value, value], 'the druid itself and the archer')
  assert.deepEqual(state.heroes.map((timers) => timers.interval), world.heroes.map((hero) => hero.interval), 'no attack speed')
})

test('a necromancer cast draws the hit and the attack speed of each target on its own', () => {
  const world = buildWorld(team(['necromancer', 0], ['archer', 1], ['archer', 2]), ctxOf(['necromancer', 'archer']), DT, 1)
  const state = stateOf(world, 7)
  state.heroes[0].active = 10
  castBuffs(state, world.heroes[0])
  const field = world.heroes[0].buffCast.field
  const hi = hiOf(world.core.heroes[0].skillPower)
  const damage = state.heroes.map((timers) => timers.buffDamage[field])
  const speed = state.heroes.map((timers) => timers.buffSpeed[field])
  for (const value of [...damage, ...speed]) assert.ok(value >= 1.25 && value <= hi && value === f(value), `${value}`)
  assert.equal(new Set([...damage, ...speed]).size, 6, 'one draw per value and target')
  state.heroes.forEach((timers, index) => {
    const { uncapped, cap } = world.heroes[index].speed
    const over = (value) => (value > cap ? f(1 + f(f(value - cap) * OVERFLOW)) : 1)
    const buffed = f(uncapped * speed[index])
    assert.equal(timers.damageFactor, (damage[index] * over(buffed)) / over(uncapped), `hero ${index}: the hit`)
    assert.equal(timers.interval, f(1 / Math.min(buffed, cap)), `hero ${index}: the interval`)
  })
})

test('an attack speed buff past the cap keeps the interval at the cap and raises the hit by the overflow', () => {
  const timers = { buffDamage: [0, 0], buffSpeed: [0, 3], damageFactor: 1, interval: 0 }
  const hero = { speed: { uncapped: 9, cap: 10 }, interval: f(1 / 9) }
  liveStats({ overflowStep: OVERFLOW }, hero, timers)
  const speed = f(9 * 3)
  assert.equal(timers.interval, f(1 / 10))
  assert.equal(timers.damageFactor, f(1 + f(f(speed - 10) * OVERFLOW)))
  // A hero already past the cap without buffs carries that overflow in its hit already.
  const over = { buffDamage: [2, 0], buffSpeed: [0, 2], damageFactor: 1, interval: 0 }
  liveStats({ overflowStep: OVERFLOW }, { speed: { uncapped: 12, cap: 10 }, interval: f(1 / 10) }, over)
  assert.equal(over.damageFactor, (2 * f(1 + f(f(24 - 10) * OVERFLOW))) / f(1 + f(f(12 - 10) * OVERFLOW)))
  assert.equal(OVERFLOW, f(0.1))
})

test('a buffed hero fires more often while the wizard window is open', () => {
  const ctx = ctxOf(['wizard', 'archer'])
  const members = team(['wizard', 0], ['archer', 1])
  const result = simulateWaves(members, ctx, { seed: 3, waves: 6, dt: DT, trace: true })
  const casts = result.trace.casts.filter((cast) => cast.index === 0)
  assert.ok(casts.length > 0, 'the wizard casts')
  const world = buildWorld(members, ctx, DT, 1)
  const active = world.core.heroes[0].skill.activeTime
  const shots = result.trace.shots.filter((shot) => shot.index === 1).map((shot) => shot.firedAt)
  const inside = (at) => casts.some((cast) => at >= cast.at && at < cast.at + active)
  const gaps = (filter) => shots.slice(1).map((at, k) => [at - shots[k], at]).filter(([, at]) => filter(at)).map(([gap]) => gap)
  const min = (list) => Math.min(...list)
  assert.ok(gaps(inside).length > 0 && gaps((at) => !inside(at)).length > 0, 'shots inside and outside a window')
  assert.ok(min(gaps(inside)) < min(gaps((at) => !inside(at))) - 1e-9, 'shorter gaps inside')
})

const team2 = () => team(['warlord', 0], ['warden', 1], ['deadeye', 2], ['viking', 3])

test('the damage goal and the clear test do not read the live buffs', () => {
  const ctx = ctxOf(['druid', 'wizard', 'necromancer', 'viking', 'warlord', 'warden', 'deadeye'])
  const members = team(['druid', 0], ['wizard', 1], ['necromancer', 2], ['viking', 3])
  const plain = { ...ctx, models: { ...ctx.models, skills: { ...ctx.models.skills, liveBuffs: { ...ctx.models.skills.liveBuffs, buffs: [], self: { ...ctx.models.skills.liveBuffs.self, heroes: [] } } } } }
  for (const team of [members, team2()]) {
    const [a, b] = [ctx, plain].map((c) => evaluator.evaluateTeam(team, 'dps', c, { factors: false }).yield)
    assert.deepEqual([a.valueLog10, a.clears, a.clearRatioLog10], [b.valueLog10, b.clears, b.clearRatioLog10])
  }
})

// ---- the heroes' own buffs while their own skill is active (skills.json liveBuffs self) ----
const selfWorld = (heroIds, members) => buildWorld(team(...members), ctxOf(heroIds), DT, 1)

test('a viking holds its attack speed buff while its own skill is active, recomputed at its cast and at the end', () => {
  const world = selfWorld(['viking'], [['viking', 0]])
  const [viking] = world.heroes
  const value = f(2 + f(0.1 * world.core.heroes[0].skillPower))
  assert.deepEqual(viking.self, { damage: 1, attackSpeed: value, range: null })
  const state = stateOf(world)
  const timers = state.heroes[0]
  timers.active = 5
  liveStats(world, viking, timers)
  assert.equal(timers.interval, f(1 / Math.min(f(viking.speed.uncapped * value), viking.speed.cap)))
  timers.active = world.step / 2
  runSkillTimers(state, viking, timers)
  assert.deepEqual([timers.active, timers.interval, timers.damageFactor], [0, viking.interval, 1], 'back at the end of the active time')
})

test('a warlord multiplies its own hit and attack speed first, then the team buffs it holds', () => {
  const world = selfWorld(['warlord', 'wizard', 'druid'], [['warlord', 0], ['wizard', 1], ['druid', 2]])
  const [warlord, wizard, druid] = world.heroes
  const sp = world.core.heroes[0].skillPower
  assert.deepEqual(warlord.self, { damage: f(2 + f(0.1 * sp)), attackSpeed: f(1.5 + f(0.05 * sp)), range: null })
  const state = stateOf(world)
  for (const index of [1, 2]) state.heroes[index].active = 10
  castBuffs(state, wizard)
  castBuffs(state, druid)
  const timers = state.heroes[0]
  timers.active = 5
  liveStats(world, warlord, timers)
  const wizardValue = wizard.buffCast.values[0].lo
  const druidValue = druid.buffCast.values[0].lo
  const speed = f(f(warlord.speed.uncapped * warlord.self.attackSpeed) * wizardValue)
  const { cap } = warlord.speed
  const over = (value) => (value > cap ? f(1 + f(f(value - cap) * OVERFLOW)) : 1)
  assert.equal(timers.interval, f(1 / Math.min(speed, cap)))
  assert.equal(timers.damageFactor, (warlord.self.damage * druidValue * over(speed)) / over(warlord.speed.uncapped))
})

test('a warden reaches further while its own skill is active: the range buff joins its range sum', () => {
  const world = selfWorld(['warden'], [['warden', 0]])
  const [warden] = world.heroes
  const { range } = warden.self
  assert.ok(range > warden.range, `${range} > ${warden.range}`)
  const state = stateOf(world)
  const timers = state.heroes[0]
  timers.active = 5
  liveStats(world, warden, timers)
  assert.equal(timers.range, range)
  const reach = (live) => ({ ...timers, range: live, cooldown: 1 })
  const enemy = { state: ALIVE, position: { x: warden.position.x + (range + warden.range) / 2, z: warden.position.z }, marks: [], futureHp: 1 }
  const { eligible } = await_heroes
  assert.equal(eligible(warden, reach(warden.range), enemy), false, 'out of the plain range')
  assert.equal(eligible(warden, reach(timers.range), enemy), true, 'inside the buffed range')
  timers.active = world.step / 2
  runSkillTimers(state, warden, timers)
  assert.equal(timers.range, warden.range)
})

test('a hero that starts inside its own active time holds its own buffs from the first frame', () => {
  const world = selfWorld(['deadeye'], [['deadeye', 0]])
  const [deadeye] = world.heroes
  const state = { world, rng: () => 0, heroes: [] }
  const [timers] = startTimers(state)
  assert.ok(timers.active > 0)
  const speed = f(deadeye.speed.uncapped * deadeye.self.attackSpeed)
  const { cap } = deadeye.speed
  const over = (value) => (value > cap ? f(1 + f(f(value - cap) * OVERFLOW)) : 1)
  assert.equal(timers.damageFactor, (deadeye.self.damage * over(speed)) / over(deadeye.speed.uncapped))
  assert.equal(timers.interval, f(1 / Math.min(speed, cap)))
})
