// The farm wave first: a team that does not pass the farm wave by the game's offline clear test ranks
// below every team that does, whatever its yield, in the search's objective, in both re-rank stages and in
// the merge of several searches. Among the teams that do not pass, the one closer to passing (the clear
// test's margin) ranks first, whether it earns or not; a team with no valid yield (overflow, over the copy
// cap) ranks below every one. When no team the search scored passes, the result says so (noClear) and
// shows the one closest to passing. Raw yields stay what they are everywhere they are shown.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator, synergy, syntheticGameData, team } from './fixtures/team-eval-fixture.mjs'
import { laneMap, toyContext } from './fixtures/team-eval-goals-fixture.mjs'
import { DESERT, gameTeams, LAVA, neutral, realCtx, returned, SCREENSHOT, search } from './fixtures/team-search-fixture.mjs'

const { searchTeam, mergeResults } = search
const { rerank, stagePlan, STAGE_1, STAGE_2 } = await loadTsModule('src/lib/team-search/rerank.ts')
const { createScorer, INVALID_OBJECTIVE, NO_CLEAR_OFFSET, objectiveOf } = await loadTsModule('src/lib/team-search/scorer.ts')
const { buildSpace, membersOf, toGenome } = await loadTsModule('src/lib/team-search/space.ts')
const { LOG10_ZERO } = await loadTsModule('src/lib/team-eval/log10.ts')

const ISLAND = 0
const score = (value) => ({ yieldLog10: value, rangeLog10: [value - 0.1, value + 0.1], runs: 8, waves: 10 })
const standing = (valueLog10, clears, clearRatioLog10 = clears ? 1 : -1) => ({ valueLog10, clears, clearRatioLog10 })
const scored = (key, value, clears, margin) => ({ key, value, clears, objective: objectiveOf(standing(value, clears, margin)), genome: [], use: null })
const plans = { stage1: stagePlan(STAGE_1, 1, 1), stage2: stagePlan(STAGE_2, 1, 2) }

test('the objective puts a team that does not clear below every team that does, by more than the whole log10 span', () => {
  assert.ok(NO_CLEAR_OFFSET > 2 * Math.abs(LOG10_ZERO) + 1e4, 'larger than the span from a nil yield to a yield past wave 1,000,000')
  const passing = scored('pass', LOG10_ZERO, true)
  const failing = scored('fail', 1e4, false, -1e-9)
  assert.ok(passing.objective > failing.objective)
  assert.equal(objectiveOf(standing(4, true)), 4, 'a clearing team ranks by its yield')
})

test('among teams that do not clear, the one closer to clearing ranks first, whether it earns or not', () => {
  const closeNil = objectiveOf(standing(LOG10_ZERO, false, -0.5))
  const farRich = objectiveOf(standing(12, false, -3))
  assert.ok(closeNil > farRich, 'a team that earns nothing but is closer ranks above a far one that earns')
  assert.equal(objectiveOf(standing(12, false, -2)), -2 - NO_CLEAR_OFFSET, 'the margin, not the yield')
  assert.equal(objectiveOf(standing(LOG10_ZERO, false, -2)), -2 - NO_CLEAR_OFFSET, 'the same margin, the same objective')
  assert.equal(objectiveOf(standing(5, false, 3)), -NO_CLEAR_OFFSET, 'a margin above 0 never lifts a team that does not clear')
})

test('a team with no valid yield (overflow, over the copy cap) ranks below every real team, whatever its margin', () => {
  const overflow = objectiveOf({ ...standing(LOG10_ZERO, false, LOG10_ZERO), overflow: ['synergyUltraGoldAmountAll'] })
  const overCap = objectiveOf({ ...standing(LOG10_ZERO, false, LOG10_ZERO), overCap: ['apprentice'] })
  assert.equal(overflow, INVALID_OBJECTIVE)
  assert.equal(overCap, INVALID_OBJECTIVE)
  // A real team's margin passes LOG10_ZERO from about wave 50000 (-324.9 there) and reaches about -8500 at wave 1,000,000.
  for (const margin of [LOG10_ZERO, -324.9, -8466, -1e9, -Infinity]) {
    assert.ok(objectiveOf(standing(LOG10_ZERO, false, margin)) > INVALID_OBJECTIVE, `margin ${margin}`)
  }
})

test('the scorer ranks two teams that do not clear by their clear-test margin, not by their yield', () => {
  // Island Hideout energy at rank 1500, wave 13100: energy pays the wave whatever the kills, so both earn.
  const ctx = realCtx(neutral(1500, 6000, 13100), ISLAND)
  const space = buildSpace(ctx, false)
  const scorer = createScorer('energy', ctx, space)
  const [screenshot, forest] = [SCREENSHOT, gameTeams(ISLAND)[0].members].map((members) => toGenome(members, space))
  for (const genome of [screenshot, forest]) {
    const { yield: teamYield } = evaluator.teamResult(membersOf(genome, space), 'energy', ctx, { info: false })
    assert.equal(teamYield.clears, false)
    assert.equal(scorer.score(genome), teamYield.valueLog10, 'score is the raw yield')
    assert.equal(scorer.objective(genome), teamYield.clearRatioLog10 - NO_CLEAR_OFFSET, 'the margin, offset')
  }
  assert.ok(scorer.score(screenshot) > scorer.score(forest), 'the screenshot team earns more')
  assert.ok(scorer.objective(forest) > scorer.objective(screenshot), 'the game team is closer to clearing and ranks first')
  assert.equal(scorer.top(1)[0].objective, scorer.objective(forest), 'and leads the scorer')
})

test('the scorer puts a team whose aggregates overflow below a real team whose margin is past LOG10_ZERO', () => {
  // Two owners of a made-up synergy of amount 1e38 overflow the float32 aggregate (team-eval-overflow).
  const gameData = syntheticGameData(['militia', 'viking'], [synergy('militia', 1, ['viking'], 'goldUltraAmount_global', 1e38)])
  const toy = toyContext(gameData, laneMap([[0, 1], [1, 1], [0, 2]], [[[0, 0], [20, 0]]]))
  const toySpace = buildSpace(toy, false)
  const toyScorer = createScorer('gold', toy, toySpace)
  const overflowing = toGenome(team(['militia', 0], ['viking', 1], ['militia', 2]), toySpace)
  assert.equal(toyScorer.score(overflowing), LOG10_ZERO)
  assert.equal(toyScorer.objective(overflowing), INVALID_OBJECTIVE)
  // Barren Desert exp at wave 50000: the screenshot team earns nothing and its margin is below LOG10_ZERO.
  const ctx = realCtx(neutral(3139, 6000, 50000))
  const space = buildSpace(ctx, false)
  const genome = toGenome(SCREENSHOT, space)
  const { yield: far } = evaluator.teamResult(membersOf(genome, space), 'exp', ctx, { info: false })
  assert.ok(far.clearRatioLog10 < LOG10_ZERO, String(far.clearRatioLog10))
  assert.ok(createScorer('exp', ctx, space).objective(genome) > toyScorer.objective(overflowing))
})

test('near the wall, where nearly every team earns nothing, the walk climbs to a team that earns and clears', () => {
  // Barren Desert exp at rank 1500, wave 12800: every team of copies of one hero earns nothing there, so only
  // the clear-test margin tells the walk which way to go.
  const result = searchTeam(
    { goal: 'exp', mapIndex: DESERT, seed: 11, timeBudgetMs: 600000, ownedOnly: false, maxEvaluations: 800 },
    realCtx(neutral(1500, 6000, 12800)),
  )
  assert.ok(result.best.yield.valueLog10 > LOG10_ZERO, 'the best team earns')
  assert.equal(result.best.yield.clears, true)
  assert.equal(result.noRecommendation, false)
})

test('near the wall of a goal whose teams earn without clearing (energy), the walk climbs to a team that clears', () => {
  // Island Hideout energy at rank 1500, wave 12900: every team earns the wave's energy, so the yield gives the
  // walk no pull toward clearing; the margin does.
  const result = searchTeam(
    { goal: 'energy', mapIndex: ISLAND, seed: 11, timeBudgetMs: 600000, ownedOnly: false, maxEvaluations: 800 },
    realCtx(neutral(1500, 6000, 12900), ISLAND),
  )
  assert.equal(result.best.yield.clears, true)
  assert.equal(result.noClear, false)
})

test('in both stages a team that clears goes first, then, of two that do not, the one closer to clearing, whatever their means', () => {
  // Formula order b, d, c, a, f, e; a and c fail the clear test though a has the highest yield and stage scores;
  // e and f fail it at the same margin, and the higher mean (e) goes first.
  const top = [scored('a', 12, false, -3), scored('b', 11, true), scored('c', 10, false, -1), scored('d', 9, true), scored('e', 5, false, -4), scored('f', 6, false, -4)]
    .sort((x, y) => y.objective - x.objective || y.value - x.value)
  const cache = {
    stage1: new Map([['a', score(12)], ['b', score(10)], ['c', score(11)], ['d', score(9)], ['e', score(7)], ['f', score(6)]]),
    stage2: new Map([['a', score(12.5)], ['b', score(10.5)], ['c', score(11.5)], ['d', score(9.5)]]),
  }
  const outcome = rerank({ top, goal: 'exp', ctx: null, space: null, plans, cache, now: () => 0 })
  assert.deepEqual(outcome.ranked.map((entry) => entry.scored.key), ['b', 'd', 'c', 'a', 'e', 'f'])
  // dps plays no stage: the objective's order stands, equal objectives by yield.
  const dps = rerank({ top, goal: 'dps', ctx: null, space: null, plans, cache, now: () => 0 })
  assert.deepEqual(dps.ranked.map((entry) => entry.scored.key), ['b', 'd', 'c', 'a', 'f', 'e'])
})

let lava = null
// Gold on Lava Dungeon near the wall: the formula's best team fails the clear test, two teams of the set pass.
const lavaRun = () => (lava ??= searchTeam(
  { goal: 'gold', mapIndex: LAVA, seed: 11, timeBudgetMs: 600000, ownedOnly: false, maxEvaluations: 800 },
  realCtx(neutral(1500, 6000, 12000), LAVA),
))

test('near the wall the search returns a team that clears the farm wave when it scored one', () => {
  const result = lavaRun()
  assert.equal(result.best.yield.clears, true)
  assert.equal(result.noClear, false)
  assert.equal(result.noRecommendationReason, null)
  // The clearing teams come first; every team keeps its raw closed-form yield.
  const teams = returned(result)
  const firstFailing = teams.findIndex((team) => !team.yield.clears)
  if (firstFailing >= 0) assert.ok(teams.slice(firstFailing).every((team) => !team.yield.clears), 'no clearing team after a failing one')
  assert.ok(teams.every((team) => team.yield.valueLog10 < 100), 'the yields shown are raw, not offset')
  const ctx = realCtx(neutral(1500, 6000, 12000), LAVA)
  const scorer = createScorer('gold', ctx, buildSpace(ctx, false))
  const genome = toGenome(result.best.members, buildSpace(ctx, false))
  assert.equal(scorer.score(genome), result.best.yield.valueLog10, 'score is the raw yield')
  assert.equal(scorer.objective(genome), result.best.yield.valueLog10, 'a clearing team keeps its yield as its objective')
})

let island = null
// Island Hideout energy at rank 1500, wave 14000, past the wall: every team earns energy, none passes.
const islandRun = () => (island ??= searchTeam(
  { goal: 'energy', mapIndex: ISLAND, seed: 11, timeBudgetMs: 600000, ownedOnly: false, maxEvaluations: 300 },
  realCtx(neutral(1500, 6000, 14000), ISLAND),
))

test('when no team the search scored clears the farm wave, the result says so, and shows the one closest to passing', () => {
  const result = islandRun()
  const teams = returned(result)
  assert.equal(result.best.yield.clears, false)
  assert.equal(result.noClear, true)
  assert.equal(result.noRecommendation, false, 'the team still earns energy: it is shown, with the no-clear line')
  assert.ok(teams.every((team) => !team.yield.clears))
  const margins = teams.map((team) => team.yield.clearRatioLog10)
  assert.equal(margins[0], Math.max(...margins), 'the shown team is the closest to passing')
  margins.slice(1).forEach((margin, at) => assert.ok(margin <= margins[at], `the teams follow their margin (${at + 1})`))
  assert.ok(teams.every((team) => team.yield.valueLog10 > LOG10_ZERO && team.yield.valueLog10 < 100), 'the yields shown are raw')
})

test('mergeResults takes a clearing best over a higher one that does not clear, and the winner\'s noClear', () => {
  const base = lavaRun()
  const failing = returned(base).find((team) => !team.yield.clears) ?? { ...base.best, yield: { ...base.best.yield, clears: false } }
  const higher = {
    ...base,
    best: { ...base.best, ...failing, yield: { ...failing.yield, clears: false }, stage2: score(99), simYieldLog10: 99, simSpreadLog10: 0.2 },
    noClear: true,
  }
  for (const order of [[higher, base], [base, higher]]) {
    const merged = mergeResults(order)
    assert.equal(merged.best.yield.clears, true)
    assert.equal(merged.noClear, false)
  }
})

test('mergeResults, when no best clears, takes the one closest to clearing over a higher mean, and never a team with no valid yield', () => {
  const base = islandRun()
  const margin = base.best.yield.clearRatioLog10
  const variant = (members, teamYield, mean) => ({
    ...base,
    best: { ...base.best, members, yield: { ...base.best.yield, ...teamYield }, stage2: score(mean), simYieldLog10: mean, simSpreadLog10: 0.2 },
  })
  const fartherRicher = variant(SCREENSHOT, { clearRatioLog10: margin - 1 }, base.best.simYieldLog10 + 5)
  for (const order of [[fartherRicher, base], [base, fartherRicher]]) assert.deepEqual(mergeResults(order).best.members, base.best.members)
  // A margin far past LOG10_ZERO (a farm wave of about 100000) still ranks above a team that overflows.
  const far = variant(base.best.members, { clearRatioLog10: -753 }, 1)
  const overflowing = variant(SCREENSHOT, { valueLog10: LOG10_ZERO, clearRatioLog10: LOG10_ZERO, overflow: ['synergyUltraGoldAmountAll'] }, 2)
  for (const order of [[overflowing, far], [far, overflowing]]) assert.deepEqual(mergeResults(order).best.members, base.best.members)
})
