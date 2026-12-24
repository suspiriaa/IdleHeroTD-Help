// The Immortal Boss attempt played frame by frame (src/lib/pvp-boss/simulate.ts) on toy maps: one boss walks a
// lane at its speed while the team's heroes attack it the way the wave simulation plays them, and every hit is
// scored by the rules of goals-pvp-boss.json. Each expectation follows from the toy's numbers: a plain viking
// hits 10^40 every 0.8 s within a range of about 3.6, so each hit adds 40.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { laneMap, STRAIGHT, toyContext, toyData, withoutSelfBuffs } from './fixtures/team-sim-fixture.mjs'

const { buildBossWorld, simulateBoss, simulateBossMean } = await loadTsModule('src/lib/pvp-boss/index.ts')

const data = toyData(['viking', 'ballista'], ['viking'])
const critData = toyData(['viking', 'ballista'], [])
const toyCtx = (map, gameData = data) => withoutSelfBuffs(toyContext(gameData, map, 1))
const viking = (slot) => ({ heroId: 'viking', slot, style: 'balanced', levelDpsLog10: 40 })
const vikingClass = data.heroes.find((hero) => hero.id === 'viking').heroClassIndex
const otherClass = [0, 1, 2].find((cls) => cls !== vikingClass)

const ctx = toyCtx(laneMap([[10, 0]], [STRAIGHT]))
const world = buildBossWorld([viking(0)], ctx)
const modifierOf = (cls) => [world.table.enums.modifier.immuneMelee, world.table.enums.modifier.immuneMage, world.table.enums.modifier.immuneRange][cls]
const gold = { league: 3, modifier: world.table.enums.modifier.noImmunity }
const run = (event, seed = 1, w = world) => simulateBoss(w, { event, seed })

/** Game seconds the boss takes to walk a lane, by the world's own numbers. */
const walkSeconds = (w, length) => length / (w.table.movement.speed.value * w.sim.rules.walkFactor)

test('the boss walks the lane at its speed, and the attempt ends at the lane\'s end', () => {
  const result = run(gold)
  assert.equal(result.ended, 'path')
  assert.ok(Math.abs(result.seconds - walkSeconds(world, 20)) <= world.sim.step + 1e-9, `${result.seconds}`)
})

test('every hit of a hero without crits adds log10 of its damage', () => {
  const result = run(gold)
  assert.ok(result.hits > 0)
  assert.equal(result.score, 40 * result.hits)
  assert.deepEqual(result.crits, { normal: 0, super: 0, ultra: 0, divine: 0 })
})

test('the hero hits once an interval while the boss is in its range', () => {
  const [hero] = world.sim.heroes
  const inRange = walkSeconds(world, 2 * hero.range)
  const result = run(gold)
  assert.ok(Math.abs(result.hits - inRange / hero.interval) <= 1.5, `${result.hits} hits in ${inRange} s at ${hero.interval}`)
})

test('in Diamond a hero of the modifier\'s class never hits; another class does', () => {
  assert.equal(run({ league: 4, modifier: modifierOf(vikingClass) }).hits, 0)
  assert.equal(run({ league: 4, modifier: modifierOf(otherClass) }).score, run(gold).score)
})

test('in Silver and Gold the modifier\'s class scores half a hit', () => {
  const half = run({ league: 2, modifier: modifierOf(vikingClass) })
  assert.ok(half.hits > 0)
  assert.equal(half.score, 20 * half.hits)
})

test('in Master the attempt lasts the timer on a lane the boss would walk longer', () => {
  const long = buildBossWorld([viking(0)], toyCtx(laneMap([[10, 0]], [[[0, 0], [2000, 0]]])))
  const result = run({ league: 5, modifier: modifierOf(vikingClass) }, 1, long)
  assert.equal(result.ended, 'timer')
  assert.ok(Math.abs(result.seconds - long.table.duration.masterTimer.value) <= long.sim.step + 1e-9)
  assert.ok(walkSeconds(long, 2000) > long.table.duration.masterTimer.value)
})

test('in Master with no immunity the plain attacks of a hero without a damage skill count nothing', () => {
  const result = run({ league: 5, modifier: world.table.enums.modifier.noImmunity })
  assert.equal(result.hits, 0)
  assert.equal(result.score, 0)
})

test('a hero that crits counts each hit under its highest crit tier, and scores more per hit', () => {
  // The viking crits 3 % of its hits: 40 attempts of about 10 hits give about 12 crits.
  const crits = buildBossWorld([viking(0)], toyCtx(laneMap([[10, 0]], [STRAIGHT]), critData))
  const results = Array.from({ length: 40 }, (_, at) => run(gold, at + 1, crits))
  let counted = 0
  for (const result of results) {
    const these = Object.values(result.crits).reduce((sum, count) => sum + count, 0)
    assert.ok(these <= result.hits)
    assert.ok(these === 0 ? result.score === 40 * result.hits : result.score > 40 * result.hits)
    counted += these
  }
  assert.ok(counted > 0)
})

test('the same seed plays the same attempt; the mean runs every seed', () => {
  assert.deepEqual(run(gold, 7), run(gold, 7))
  const mean = simulateBossMean([viking(0)], ctx, { event: gold, seeds: [1, 2, 3] })
  assert.equal(mean.runs.length, 3)
  const scores = mean.runs.map((entry) => entry.score)
  assert.ok(Math.abs(mean.score - scores.reduce((a, b) => a + b, 0) / 3) < 1e-9)
  assert.deepEqual(mean.range, [Math.min(...scores), Math.max(...scores)])
})
