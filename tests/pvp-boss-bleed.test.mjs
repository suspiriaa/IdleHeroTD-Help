// The bleeds on the Immortal Boss (src/lib/pvp-boss/bleed.ts, goals-pvp-boss.json bleeds): the constants come from
// the tables; the forester's bleed is replaced by one not smaller, ticks once an interval while the forester is
// active, each tick grown by its mastery, and is cleared once it is not; the militia's bleed needs a mastery level
// and gives its ticks on the boss's own clock, without crit; and on toy maps each tick is a hit of its own, and
// where only skill hits count the forester's cast hit and every tick count while plain shots do not.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { loadTeamModels } from './fixtures/team-account-fixture.mjs'
import { withHero } from './fixtures/team-eval-fixture.mjs'
import { laneMap, toyContext, toyData, withoutSelfBuffs } from './fixtures/team-sim-fixture.mjs'

const { bleedSpec, newBleeds, setForesterBleed, setMilitiaBleed, tickBleeds } = await loadTsModule('src/lib/pvp-boss/bleed.ts')
const { buildBossWorld, simulateBoss } = await loadTsModule('src/lib/pvp-boss/index.ts')
const models = loadTeamModels()
const table = models.goalsPvpBoss

const near = (a, b) => Math.abs(a - b) <= 1e-12 * Math.max(1, Math.abs(a), Math.abs(b))

/** Plays `frames` frames of `step` and returns the ticks [hero, share, crit]. */
function play(spec, state, heroes, frames, step, active) {
  const ticks = []
  for (let i = 0; i < frames; i += 1) tickBleeds(spec, state, heroes, step, active, (hero, share, crit) => ticks.push([hero, share, crit]))
  return ticks
}

test('the bleed constants are the skill tables\' and the boss table\'s', () => {
  const spec = bleedSpec(models, table)
  const forester = models.skillsDamage.skills.forester.effect
  const mastery = models.skillMastery.mastery
  assert.deepEqual(spec.forester, { a: forester.a, b: forester.b, growth: mastery.forester.perLevel, interval: table.bleeds.forester.interval })
  assert.deepEqual(spec.militia, { perLevel: mastery.militia.perLevel, ticks: mastery.militia.ticks.value, interval: table.bleeds.militia.interval })
})

test('the forester\'s bleed: replaced by one not smaller, a tick each interval while active, grown by its mastery, cleared once inactive', () => {
  const spec = bleedSpec(models, table)
  const hero = { role: 'forester', power: 10, mastery: 2, masteryPower: 1.5 }
  const state = newBleeds()
  const quarter = spec.forester.interval / 4
  setForesterBleed(spec, state, 0, hero, 1)
  const share = spec.forester.a + spec.forester.b * hero.power
  assert.ok(near(state.forester.share, share))
  setForesterBleed(spec, state, 1, hero, 0.5)
  assert.equal(state.forester.hero, 0, 'a smaller bleed does not replace it')
  const first = play(spec, state, [hero], 4, quarter, () => true)
  assert.equal(first.length, 1)
  assert.deepEqual([first[0][0], first[0][2]], [0, true])
  assert.ok(near(first[0][1], share))
  const second = play(spec, state, [hero], 4, quarter, () => true)
  assert.equal(second.length, 1)
  assert.ok(near(second[0][1], share * (1 + spec.forester.growth * hero.masteryPower * hero.mastery)), 'the second tick grows by one step')
  setForesterBleed(spec, state, 1, hero, 1)
  assert.deepEqual([state.forester.hero, state.forester.growth], [1, 0], 'one as large replaces it and starts its growth again')
  assert.deepEqual(play(spec, state, [hero, hero], 1, quarter, (index) => index !== 1), [])
  assert.deepEqual([state.forester.hero, state.forester.share], [-1, 0], 'cleared once its forester is not active')
  assert.deepEqual(play(spec, state, [hero, hero], 8, quarter, () => true), [])
})

test('the militia\'s bleed: none without a mastery level; its ticks on the boss\'s clock, without crit, whether the militia is active or not', () => {
  const spec = bleedSpec(models, table)
  const state = newBleeds()
  setMilitiaBleed(spec, state, 0, { role: 'militia', power: 0, mastery: 0, masteryPower: 1 }, 2)
  assert.equal(state.militia.left, 0)
  const hero = { role: 'militia', power: 0, mastery: 3, masteryPower: 1 }
  setMilitiaBleed(spec, state, 0, hero, 2)
  const share = 2 * spec.militia.perLevel * hero.masteryPower * hero.mastery
  const ticks = play(spec, state, [hero], 4 * spec.militia.ticks + 4, spec.militia.interval / 2, () => false)
  assert.equal(ticks.length, spec.militia.ticks)
  for (const [index, value, crit] of ticks) {
    assert.deepEqual([index, crit], [0, false])
    assert.ok(near(value, share))
  }
})

// ---- toy attempts ----

const data = toyData(['forester', 'militia'])
const LANE = [[0, 0], [60, 0]]
const member = (heroId) => ({ heroId, slot: 0, style: 'balanced', levelDpsLog10: 40 })
const gold = { league: 3, modifier: table.enums.modifier.noImmunity }
const master = { league: 5, modifier: table.enums.modifier.noImmunity }

/** A toy world of one hero at the lane's middle, with the hero's mastery level. */
function world(heroId, mastery) {
  const ctx = withoutSelfBuffs(toyContext(data, laneMap([[30, 1]], [LANE]), 1))
  return buildBossWorld([member(heroId)], { ...ctx, account: withHero(ctx.account, heroId, { masteryLevel: mastery }) })
}

/** The same world without its bleeds (and without the forester's cast hit). */
const withoutBleeds = (bossWorld) => ({ ...bossWorld, bleedHeroes: bossWorld.bleedHeroes.map((hero) => ({ ...hero, role: null })) })

test('each forester tick is a hit of its own, scored, at most one an interval; the walk is unchanged', () => {
  const bleeding = world('forester', 0)
  for (const seed of [1, 2, 3]) {
    // The toy heroes never crit, so both attempts draw the same numbers and differ by the ticks only.
    const a = simulateBoss(bleeding, { event: gold, seed })
    const b = simulateBoss(withoutBleeds(bleeding), { event: gold, seed })
    const ticks = a.hits - b.hits
    assert.ok(ticks > 0, `seed ${seed}: ${a.hits} hits against ${b.hits}`)
    assert.ok(ticks <= Math.ceil(a.seconds / table.bleeds.forester.interval))
    assert.ok(a.score > b.score)
    assert.equal(a.seconds, b.seconds)
  }
})

test('where only skill hits count, the forester\'s cast hit and its ticks count and its plain shots do not', () => {
  const bleeding = world('forester', 0)
  for (const seed of [1, 2, 3]) {
    assert.equal(simulateBoss(withoutBleeds(bleeding), { event: master, seed }).hits, 0)
    const counted = simulateBoss(bleeding, { event: master, seed })
    assert.ok(counted.hits > 1 && counted.score > 0, `seed ${seed}: ${counted.hits} hits`)
  }
})

test('each militia cast with a mastery level gives its ticks, and none without', () => {
  const ticks = models.skillMastery.mastery.militia.ticks.value
  for (const seed of [1, 2, 3]) {
    // In the master league only the militia's area casts count, so the plain attempt counts the casts.
    const casts = simulateBoss(withoutBleeds(world('militia', 3)), { event: master, seed }).hits
    assert.ok(casts > 0)
    assert.equal(simulateBoss(world('militia', 3), { event: master, seed }).hits, casts * (1 + ticks))
    assert.equal(simulateBoss(world('militia', 0), { event: master, seed }).hits, casts)
  }
})
