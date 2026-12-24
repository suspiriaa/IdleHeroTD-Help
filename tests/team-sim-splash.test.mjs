// Splash in the wave simulation (skills.json liveBuffs splash): an attack's projectile adds up its splash share at the
// hit, in float32 and in the game's order: its own skill while active (the paladin, the warlord), the templar buff it
// holds, its style (crowdControl) and the map perk (map5_splashDmg, 0.01 per point). With bt.settingsSplashDmg on and a
// share above 0, every other living enemy within cl::bms(3) of the target takes share x the hit (the same crit), and the
// target takes share x the hit when that is more. The expected DPS (the damage goal, the clear test) leaves splash out.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { laneMap, STRAIGHT } from './fixtures/team-sim-fixture.mjs'
import { context, evaluator, f, HIGH_RANK, neutralAccount, realGameData, realMapData, syntheticGameData, team, withFlags } from './fixtures/team-eval-fixture.mjs'

const { castBuffs, runSkillTimers, startTimers } = await loadTsModule('src/lib/team-sim/heroes.ts')
const { buildWorld, simulateWaves } = await loadTsModule('src/lib/team-sim/index.ts')
const { landDue, queue, roundHit } = await loadTsModule('src/lib/team-sim/hits.ts')
const { splashShare } = await loadTsModule('src/lib/team-sim/splash.ts')
const { ALIVE } = await loadTsModule('src/lib/team-sim/state.ts')
const { add32, mul32 } = await loadTsModule('src/lib/team-eval/f32.ts')

const DT = 1 / 60
const SETTING = 'settingsSplashDmg'
const MAP = laneMap([[0, 0], [1, 0], [0, 1], [60, 0]], [STRAIGHT])
const ctxOf = (heroIds, flags = {}, level = 0) => {
  const gameData = syntheticGameData(heroIds, [])
  return context(gameData, MAP, withFlags(neutralAccount(gameData, HIGH_RANK, level), flags))
}
const spOf = (world, index) => world.core.heroes[index].skillPower
const linear = (a, b, sp) => f(a + f(b * sp))

// A bare run state over the given enemies, every hero idle with its cooldown spent and no active time.
const bareState = (world, enemies, rng = () => 1) => {
  const state = {
    world, rng, now: 0, enemies, pending: enemies.length, heroes: [], events: [], seq: 0, damage: world.damage[0],
    records: [], nextId: enemies.length, spawned: enemies.length, wasted: 0, trace: null,
  }
  state.heroes = startTimers({ ...state, rng: () => 0.999 }).map((timers) => ({ ...timers, active: 0, cooldown: 0 }))
  return state
}
// An enemy alive on the straight lane at x = arc.
const enemyAt = (id, arc) => ({
  id, wave: 0, kind: 0, lane: 0, delay: 0, state: ALIVE, spawnedAt: 0, arc, segment: 1, position: { x: arc, z: 0 },
  hp: 1, futureHp: 1, futureWait: 1, auraClock: 0, curse: 1, distance: 20 - arc, refresh: 0, marks: [],
})
// One projectile of `hero` landing now on `target` with a hit of `damage` (a share of the target's HP).
const shoot = (state, hero, target, damage) => {
  queue(state, { type: 'shot', at: 0, seq: state.seq++, hero, target, damage, multiplier: 1, radius: 0 })
  landDue(state)
}

test('the world: the setting and the radius, each hero\'s own, style and perk share, the templar\'s cast writes its share', () => {
  const world = buildWorld(team(['archer', 0, 'crowdControl'], ['paladin', 1], ['warlord', 2], ['templar', 3]), ctxOf(['archer', 'paladin', 'warlord', 'templar']), DT, 1)
  assert.deepEqual(world.splash, { on: true, radius: 3 }, 'a new account has the setting on')
  assert.deepEqual(world.heroes[0].splash, { own: 0, style: f(0.1), perk: 0 })
  assert.deepEqual(world.heroes[1].splash, { own: linear(0.5, 0.03, spOf(world, 1)), style: 0, perk: 0 })
  assert.deepEqual(world.heroes[2].splash, { own: linear(0.1, 0.01, spOf(world, 2)), style: 0, perk: 0 })
  const value = linear(0.1, 0.01, spOf(world, 3))
  assert.deepEqual(world.heroes[3].buffCast.values, [{ stat: 'splash', lo: value, hi: value }])
  assert.equal(world.heroes[3].buffCast.live, false, 'no live hit or attack speed to recompute')
  assert.ok(world.heroes[3].buffCast.targets.includes(3), 'the templar itself')
  const off = buildWorld(team(['archer', 0, 'crowdControl']), ctxOf(['archer'], { [SETTING]: false }), DT, 1)
  assert.equal(off.splash.on, false, 'the save\'s setting')
})

test('a splash hit: every other living enemy within the radius of the target takes share x the hit with the same crit', () => {
  const world = buildWorld(team(['archer', 0, 'crowdControl']), ctxOf(['archer']), DT, 1)
  world.heroes[0].crit = [1, 0, 0, 0]
  world.heroes[0].critDamage = [2, 1, 1, 1]
  let draws = 0
  const [target, near, far, dead] = [enemyAt(0, 10), enemyAt(1, 12.9), enemyAt(2, 13.5), enemyAt(3, 11)]
  dead.state = 3
  const state = bareState(world, [target, near, far, dead], () => { draws += 1; return 0 })
  shoot(state, 0, target, 0.25)
  assert.equal(draws, 1, 'one crit roll for the target and its neighbours')
  assert.equal(target.hp, 1 - roundHit(state, 0, 0.25 * 2), 'the target: the hit (a share below 1)')
  assert.equal(near.hp, 1 - roundHit(state, 0, 0.25 * f(0.1) * 2), 'within 3: share x the hit, crit included')
  assert.deepEqual([far.hp, dead.hp], [1, 1], 'beyond 3, or dead: untouched')
})

test('no splash with the setting off, or with no share', () => {
  for (const [ctx, style] of [[ctxOf(['archer'], { [SETTING]: false }), 'crowdControl'], [ctxOf(['archer']), 'balanced']]) {
    const world = buildWorld(team(['archer', 0, style]), ctx, DT, 1)
    world.heroes[0].crit = [0, 0, 0, 0]
    const [target, near] = [enemyAt(0, 10), enemyAt(1, 11)]
    const state = bareState(world, [target, near])
    assert.equal(splashShare(state, 0), 0)
    shoot(state, 0, target, 0.25)
    assert.deepEqual([target.hp, near.hp], [1 - roundHit(state, 0, 0.25), 1], style)
  }
})

test('a paladin splashes only while its own skill is active; above 1 its share is the target\'s hit too', () => {
  const world = buildWorld(team(['paladin', 0]), ctxOf(['paladin']), DT, 1)
  world.heroes[0].crit = [0, 0, 0, 0]
  // 0.5 + 0.03 sp passes 1 from a skill power of 17; set a share above 1 here.
  const share = f(1.75)
  world.heroes[0].splash.own = share
  const [target, near] = [enemyAt(0, 10), enemyAt(1, 11)]
  const state = bareState(world, [target, near])
  shoot(state, 0, target, 0.01)
  assert.deepEqual([target.hp, near.hp], [1 - roundHit(state, 0, 0.01), 1], 'inactive: no share')
  state.heroes[0].active = 5
  assert.equal(splashShare(state, 0), share)
  shoot(state, 0, target, 0.01)
  assert.equal(target.hp, 1 - roundHit(state, 0, 0.01) - roundHit(state, 0, 0.01 * share), 'the target takes share x the hit')
  assert.equal(near.hp, 1 - roundHit(state, 0, 0.01 * share))
})

test('the templar writes its share on the heroes of its range for its active time; the shares add in the game\'s order', () => {
  const world = buildWorld(team(['templar', 0], ['archer', 1, 'crowdControl']), ctxOf(['templar', 'archer']), DT, 1)
  const state = bareState(world, [])
  const value = linear(0.1, 0.01, spOf(world, 0))
  state.heroes[0].active = world.core.heroes[0].skill.activeTime
  castBuffs(state, world.heroes[0])
  assert.equal(splashShare(state, 1), add32(value, f(0.1)), 'templar, then the style')
  assert.equal(splashShare(state, 0), value, 'the templar itself')
  const held = state.heroes[1]
  held.buffLeft[world.heroes[0].buffCast.field] = world.step / 2
  runSkillTimers(state, world.heroes[1], held)
  assert.equal(splashShare(state, 1), f(0.1), 'the window ended: cleared')
})

test('the map perk adds 0.01 per point of its value on its own map, equipped', () => {
  const account = neutralAccount(realGameData)
  const equipped = { ...account, mapPerksEquipped: { 4: ['map5_splashDmg'] }, mapPerkLevels: { map5_splashDmg: 5 } }
  const members = team(['archer', 0])
  const perk = (acc, map) => buildWorld(members, context(realGameData, realMapData, acc, map), DT, 1).heroes[0].splash.perk
  // round((10 + 2 x 5) x mapPerkBonus 1) = 20 points.
  assert.equal(perk(equipped, 4), mul32(20, f(0.01)))
  assert.equal(perk(equipped, 3), 0, 'another map')
  assert.equal(perk({ ...equipped, mapPerksEquipped: { 4: [] } }, 4), 0, 'not equipped')
})

test('the damage goal and the clear test do not read splash', () => {
  const heroIds = ['archer', 'paladin', 'warlord', 'templar']
  const members = team(['archer', 0, 'crowdControl'], ['paladin', 1], ['warlord', 2], ['templar', 3])
  const [on, off] = [ctxOf(heroIds), ctxOf(heroIds, { [SETTING]: false })].map((ctx) => evaluator.evaluateTeam(members, 'dps', ctx, { factors: false }).yield)
  assert.deepEqual([on.valueLog10, on.clears, on.clearRatioLog10], [off.valueLog10, off.clears, off.clearRatioLog10])
})

test('in play, enemies no shot aimed at die to splash only with the setting on', () => {
  const members = team(['archer', 0, 'crowdControl'], ['archer', 1, 'crowdControl'], ['archer', 2, 'crowdControl'])
  const unaimed = (flags) => {
    // At level 2500 a tenth of the hit kills an enemy (at level 0 the hit is 2.5 HP and its splash 0.25).
    const result = simulateWaves(members, ctxOf(['archer'], flags, 2500), { seed: 5, waves: 4, dt: DT, trace: true })
    const aimed = new Set(result.trace.shots.map((shot) => shot.enemy))
    return result.records.filter((record) => record.killer >= 0 && !aimed.has(record.id)).length
  }
  assert.ok(unaimed({}) > 0, 'splash kills')
  assert.equal(unaimed({ [SETTING]: false }), 0)
})
