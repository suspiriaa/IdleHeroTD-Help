// The mastery accumulators in the exp yield (skill-mastery.json accumulator, timeAverage): the tag model
// gives every ballista and veteran copy its kill-weighted mean accumulator over the kills its window covers,
// an enemy reads the largest mean among the active copies covering it, the ballista's mean multiplies the
// kill exp of its tagged kills and the veteran's the super exp amount. Toy maps as in team-eval-goals-tags.test.mjs;
// the means are recomputed here from the closed-form kills.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator, syntheticGameData, team, withHero } from './fixtures/team-eval-fixture.mjs'
import { STRONG, TWO_LANES, accountAt, toyContext } from './fixtures/team-eval-goals-fixture.mjs'

const { evaluateCore, goalYield, inReach, tagModel, tagStates, tagTiming, teamKills } = evaluator
const { accumulatorSpec, meanSteps, readTails } = await loadTsModule('src/lib/team-eval/mastery-accumulator.ts')
const { waveSeconds } = await loadTsModule('src/lib/team-eval/tags.ts')
const PER_LEVEL = { ballista: 0.002, veteran: 0.005 }
const SLOT = { ballista: 'killExpMastery', veteran: 'superExpMastery' }

const two = () => team(['militia', 0, 'balanced', STRONG], ['militia', 1, 'balanced', STRONG])
const support = (heroId, slot, style = 'balanced') => team([heroId, slot, style, { skillSupport: true }])

function setup(heroId, level, extra) {
  const gameData = syntheticGameData(['militia', heroId], [])
  const ctx = toyContext(gameData, TWO_LANES, withHero(accountAt(gameData), heroId, { masteryLevel: level }))
  const members = [...two(), ...extra]
  const core = evaluateCore(members, ctx)
  return { ctx, core, kills: teamKills(core, ctx) }
}

// The time average recomputed: a copy grows only on the kills it covers while its window is open (by::zt
// IL_323C-IL_325A), so it starts each window at 0 and counts the kills per second it covers over a window of A.
// Each copy: its mean accumulator, its step and the law of the steps its kills read.
function expectedReads(kills, heroId, level) {
  const seconds = waveSeconds(kills)
  const copies = kills.instances.flatMap((inst, index) => (inst.heroId === heroId ? [index] : [])).map((index) => ({
    index, hero: kills.heroes[index], uptime: tagTiming(kills, index).uptime, position: kills.positions[index],
  }))
  const covers = (copy, point) => inReach(copy.position, point, copy.hero.rangeWorld)
  return copies.map((copy) => {
    let covered = 0
    for (const { enemy, kills: outcomes } of kills.enemies) {
      for (const kill of outcomes) if (kill.point && covers(copy, kill.point)) covered += enemy.perWave * kill.weight
    }
    const spec = accumulatorSpec(PER_LEVEL[heroId], copy.hero.skill.masteryPower, level, 100)
    const perWindow = (covered / seconds) * copy.hero.skill.activeTime
    return { mean: spec.step * meanSteps(perWindow, spec.steps), step: spec.step, tails: readTails(perWindow, spec.steps) }
  })
}
const expectedMeans = (kills, heroId, level) => expectedReads(kills, heroId, level).map((read) => read.mean)

const near = (a, b, tolerance = 1e-12) => Math.abs(a - b) <= tolerance * Math.max(1, Math.abs(a), Math.abs(b))
const sourcesOf = (model, heroId) => model.auras.flat().filter((source) => source.heroId === heroId)
const yieldOf = (goal, { ctx, core, kills }, options = {}) => goalYield(goal, core.heroes, core.aggregates, kills, ctx, { info: false, ...options }).valueLog10

test('one ballista: its tagged kills carry its mean accumulator, and the exp yield grows with the mastery level', () => {
  const zero = setup('ballista', 0, support('ballista', 2))
  const eight = setup('ballista', 8, support('ballista', 2))
  const [source] = sourcesOf(tagModel(eight.kills, 'exp'), 'ballista')
  const [expected] = expectedMeans(eight.kills, 'ballista', 8)
  assert.ok(expected > 0, 'the ballista covers kills')
  assert.ok(near(source.masteryMean, expected), `${source.masteryMean} vs ${expected}`)
  // On an outcome it covers, the state with its aura active carries the mean; the one without, none.
  const kill = eight.kills.enemies[0].kills.find((outcome) => outcome.point && inReach(source.position, outcome.point, source.range))
  const states = tagStates(tagModel(eight.kills, 'exp'), kill)
  assert.deepEqual(states.map((state) => [state.killExpMastery, state.superExpMastery]).sort(), [[0, 0], [expected, 0]].sort())
  assert.ok(sourcesOf(tagModel(zero.kills, 'exp'), 'ballista').every((entry) => entry.masteryMean === 0), 'no accumulator at level 0')
  assert.ok(yieldOf('exp', eight) > yieldOf('exp', zero), 'exp grows')
  assert.equal(yieldOf('gold', eight), yieldOf('gold', zero), 'gold does not change')
})

test('two ballistas: each copy counts only the kills it covers in its own window; an enemy reads the largest accumulator of the active copies', () => {
  const both = setup('ballista', 8, [...support('ballista', 2), ...support('ballista', 6, 'terminator')])
  const model = tagModel(both.kills, 'exp')
  const sources = sourcesOf(model, 'ballista')
  const expected = expectedMeans(both.kills, 'ballista', 8)
  sources.forEach((source, at) => assert.ok(near(source.masteryMean, expected[at]), `${source.index}: ${source.masteryMean} vs ${expected[at]}`))
  // Both cover the same kills over windows of the same length, so they have the same mean although their
  // uptimes differ: the other copy's kills do not reach a copy.
  assert.notEqual(sources[0].uptime, sources[1].uptime)
  assert.ok(near(sources[0].masteryMean, sources[1].masteryMean), 'the same mean')
  // A death both cover: active together, the mean of the larger of their reads (taken as independent); one
  // active, its own mean; none, 0.
  const kill = both.kills.enemies.flatMap((entry) => entry.kills).find((outcome) => outcome.point && sources.every((source) => inReach(source.position, outcome.point, source.range)))
  assert.ok(kill, 'a death point both ballistas cover')
  const states = tagStates(model, kill)
  const [u, v] = sources.map((source) => source.uptime)
  const [m, n] = sources.map((source) => source.masteryMean)
  const [first, second] = expectedReads(both.kills, 'ballista', 8)
  const together = first.step * first.tails.reduce((sum, tail, j) => sum + 1 - (1 - tail) * (1 - second.tails[j]), 0)
  assert.ok(together > Math.max(m, n), 'the largest of two reads exceeds the larger mean')
  const byMean = (target) => states.filter((state) => near(state.killExpMastery, target)).reduce((sum, state) => sum + state.probability, 0)
  assert.ok(near(states.reduce((sum, state) => sum + state.probability, 0), 1))
  assert.ok(near(byMean(together), u * v), 'both active: the mean of the larger read')
  assert.ok(near(byMean(m), u * (1 - v) + (1 - u) * v), 'one active: its mean')
  assert.ok(near(byMean(0), (1 - u) * (1 - v)), 'none while both are shut')
})

test('veteran: the mean multiplies the super exp amount only, so without super procs the mastery changes nothing', () => {
  const zero = setup('veteran', 0, support('veteran', 2))
  const ten = setup('veteran', 10, support('veteran', 2))
  const [source] = sourcesOf(tagModel(ten.kills, 'exp'), 'veteran')
  const [expected] = expectedMeans(ten.kills, 'veteran', 10)
  assert.ok(expected > 0 && near(source.masteryMean, expected), `${source.masteryMean} vs ${expected}`)
  const kill = ten.kills.enemies[0].kills.find((outcome) => outcome.point && inReach(source.position, outcome.point, source.range))
  assert.ok(tagStates(tagModel(ten.kills, 'exp'), kill).some((state) => near(state.superExpMastery, expected) && state.killExpMastery === 0))
  assert.ok(yieldOf('exp', ten) > yieldOf('exp', zero), 'exp grows with the super procs')
  assert.equal(yieldOf('exp', ten, { superProcs: false }), yieldOf('exp', zero, { superProcs: false }), 'without super procs nothing changes')
})
