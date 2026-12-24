// The parts of a search result: the presets (chosen by stage 1, at the account's levels with their
// settings, a preset the context cannot read marked), the old engine's start as the result screen places
// it, the re-rank set (at most two teams of one hero line-up), the stages left out (every stage for dps,
// stage 2 when stage 1 gave the closed form), no recommendation when nothing yields, and the merge of
// several searches.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadEngine, loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator, models, realGameData, realMapData } from './fixtures/team-eval-fixture.mjs'
import { DESERT, LAVA, neutral, PLANT_PRESET, plantedModel, realCtx, returned, SCREENSHOT, search, simulateMean, SNOW } from './fixtures/team-search-fixture.mjs'

const { searchTeam, mergeResults, PER_LINEUP } = search
const { matchesFormula, rerank, rerankSet, stagePlan, STAGE_1, STAGE_2 } = await loadTsModule('src/lib/team-search/rerank.ts')
const { comparePresets } = await loadTsModule('src/lib/team-search/presets.ts')
const { buildSpace, genomeKey, toGenome } = await loadTsModule('src/lib/team-search/space.ts')
const { placeBuild } = await loadTsModule('src/lib/team-view.ts')
const { selectBestRecommendation } = await loadEngine()

/** A Barren Desert EXP team of the search: a ballista kills at the lane entry while archers mark. */
const MARK_TEAM = [
  ['ballista', 'industrialist'], ['archer', 'grandArcanist'], ['archer', 'grandArcanist'], ['ranger', 'grandArcanist'], ['warlord', 'grandArcanist'],
  ['necromancer', 'grandArcanist'], ['archer', 'grandArcanist'], ['archer', 'grandArcanist'], ['druid', 'grandArcanist'], ['archer', 'grandArcanist'],
].map(([heroId, style], slot) => ({ heroId, slot, style }))
/** Heroes that take the place of an archer, in order, each while the team holds fewer than the copy cap of it. */
const STAND_INS = ['ranger', 'scout', 'hunter']
/** The team with only its first `count` archers (slot order); each other one gives way to the first stand-in with a copy left. */
function withArchers(count) {
  const cap = models.aggregation.activation.copyCap.value
  const kept = MARK_TEAM.filter((member) => member.heroId === 'archer').slice(0, count).map((member) => member.slot)
  const dropped = (member) => member.heroId === 'archer' && !kept.includes(member.slot)
  const counts = new Map()
  for (const member of MARK_TEAM) if (!dropped(member)) counts.set(member.heroId, (counts.get(member.heroId) ?? 0) + 1)
  return MARK_TEAM.map((member) => {
    if (!dropped(member)) return member
    const heroId = STAND_INS.find((candidate) => (counts.get(candidate) ?? 0) < cap)
    counts.set(heroId, (counts.get(heroId) ?? 0) + 1)
    return { ...member, heroId }
  })
}
/** The screenshot team with a shortened range on slot 0 and Skill Support on slot 9. */
const SET_SCREENSHOT = SCREENSHOT.map((member) => (member.slot === 0 ? { ...member, rangeSlider: 0.5 } : member.slot === 9 ? { ...member, skillSupport: true } : member))

let desert = null
// One archer leads two archers in the closed form (5.43 against 5.32), but not in stage 1 (5.39 against
// 5.42 on the stage-1 seeds of this request).
const desertRun = () => (desert ??= searchTeam(
  { goal: 'exp', mapIndex: DESERT, seed: 20261028, timeBudgetMs: 120000, maxEvaluations: 1, ownedOnly: false, extraSeeds: [withArchers(1), withArchers(2), SET_SCREENSHOT] },
  realCtx(neutral()),
))

test('the best preset is the best by stage 1, not by the closed form', () => {
  const [one, two] = desertRun().compared
  assert.ok(one.evaluation.yield.valueLog10 > two.evaluation.yield.valueLog10, 'the closed form puts one archer first')
  assert.ok(two.stage1.yieldLog10 > one.stage1.yieldLog10, 'stage 1 puts two archers first')
  assert.ok(two.stage2, 'the two-archer preset gets stage 2')
  assert.equal(one.stage2, undefined)
})

test('a preset keeps the range and Skill Support settings of its members', () => {
  const ctx = realCtx(neutral())
  const preset = desertRun().compared[2]
  const bySlot = new Map(preset.evaluation.members.map((member) => [member.slot, member]))
  assert.equal(bySlot.get(0).rangeSlider, 0.5)
  assert.equal(bySlot.get(9).skillSupport, true)
  assert.equal(preset.evaluation.yield.valueLog10, evaluator.evaluateTeam(SET_SCREENSHOT, 'exp', ctx, { factors: false }).yield.valueLog10)
  assert.notEqual(preset.evaluation.yield.valueLog10, evaluator.evaluateTeam(SCREENSHOT, 'exp', ctx, { factors: false }).yield.valueLog10)
})

test('the old engine start stands where the placement engine puts it', () => {
  const recommendation = selectBestRecommendation(realGameData, 3139, 'exp', 6000, 3139)
  const placed = placeBuild(recommendation.recommendationPack.recommendation, realGameData, realMapData, DESERT, 'exp').map((hero) => `${hero.heroId}@${hero.num}`).sort()
  const start = desertRun().starts.find((entry) => entry.source === 'oldEngine')
  assert.deepEqual(start.members.map((member) => `${member.heroId}@${member.slot}`).sort(), placed)
})

test('a preset the context cannot read is marked, and the search goes on', () => {
  const ctx = plantedModel()
  const bad = [
    [],
    [{ heroId: 'nosuchhero', slot: 0, style: 'balanced' }],
    [{ heroId: 'scout', slot: 0, style: 'balanced' }, { heroId: 'viking', slot: 0, style: 'balanced' }],
    [{ heroId: 'scout', slot: 0, style: 'balanced' }, { heroId: 'viking', slot: 7, style: 'balanced' }],
    [{ heroId: 'scout', slot: 0, style: 'wizardry' }],
    [{ heroId: 'scout', slot: 0 }],
    [{ heroId: 'scout', slot: 0, style: 'balanced', rangeSlider: 2 }],
    'not a team',
  ]
  const result = searchTeam({ goal: 'dps', mapIndex: 0, seed: 1, timeBudgetMs: 60000, maxEvaluations: 30, ownedOnly: false, extraSeeds: [PLANT_PRESET, ...bad] }, ctx)
  assert.ok(result.compared[0].evaluation, 'the readable preset is compared')
  assert.deepEqual(result.compared.slice(1).map((entry) => entry.invalid), [
    { reason: 'notATeam', member: null }, { reason: 'unknownHero', member: 0 }, { reason: 'duplicateSlot', member: 1 }, { reason: 'slotOffMap', member: 1 },
    { reason: 'unknownStyle', member: 0 }, { reason: 'memberShape', member: 0 }, { reason: 'memberShape', member: 0 }, { reason: 'notATeam', member: null },
  ])
  assert.deepEqual(result.compared.map((entry) => entry.label), Array.from({ length: 9 }, (_, at) => `extra-${at + 1}`))
  assert.deepEqual(result.starts.filter((start) => start.source === 'extra').map((start) => start.label), ['extra-1'])
})

test('dps plays no stage: its simulated yield is the closed form on every team', () => {
  // The simulation's dps yield on a few teams is the closed form's value.
  const snow = realCtx(neutral(), SNOW)
  const planted = plantedModel()
  const teams = [
    [planted, PLANT_PRESET],
    [planted, ['apprentice', 'sorcerer', 'apprentice'].map((heroId, slot) => ({ heroId, slot, style: 'attacker' }))],
    [snow, ['druid', 'spelldancer', 'warlock', 'druid', 'witch', 'druid', 'spelldancer', 'druid', 'champion', 'druid'].map((heroId, slot) => ({ heroId, slot, style: slot % 2 ? 'tycoon' : 'commander' }))],
  ]
  for (const [ctx, members] of teams) {
    const formula = evaluator.evaluateTeam(members, 'dps', ctx).yield.valueLog10
    assert.equal(simulateMean(members, ctx, { seeds: [3, 4], waves: 3, dt: 1 / 60 }).yieldLog10.dps, formula)
  }
  // The search reports the closed form as the simulated value, with no spread and no run.
  const result = searchTeam({ goal: 'dps', mapIndex: 0, seed: 2, timeBudgetMs: 60000, maxEvaluations: 60, ownedOnly: false, extraSeeds: [PLANT_PRESET] }, planted)
  assert.equal(result.rerank.stage1.played, false)
  assert.equal(result.rerank.stage2.played, false)
  assert.equal(result.best.simYieldLog10, result.best.yield.valueLog10)
  assert.equal(result.best.simSpreadLog10, 0)
  for (const team of returned(result)) assert.deepEqual(team.stage1, { yieldLog10: team.yield.valueLog10, rangeLog10: [team.yield.valueLog10, team.yield.valueLog10], runs: 0, waves: 0 })
  assert.equal(result.compared[0].simYieldLog10, result.compared[0].evaluation.yield.valueLog10)
})

test('stage 2 is left out when stage 1 gave the closed form, and nothing to recommend is flagged', () => {
  // A rank-1, level-1 account at wave 200000: every team yields nothing, in the closed form and in play.
  const result = searchTeam({ goal: 'gold', mapIndex: LAVA, seed: 1, timeBudgetMs: 120000, maxEvaluations: 30, ownedOnly: false }, realCtx(neutral(1, 1, 200000), LAVA))
  assert.equal(result.rerank.stage1.played, true)
  assert.equal(result.rerank.stage2.played, false)
  assert.deepEqual(result.best.stage2, result.best.stage1)
  assert.equal(result.noRecommendation, true)
})

test('the re-rank set takes at most two teams of one hero line-up, then the best of the rest', () => {
  const team = (heroId, value) => ({ key: `${heroId}${value}`, value, clears: true, objective: value, genome: [{ heroId }, { heroId: 'x' }], use: null })
  // Eight teams of line-up a lead, then one each of b and c.
  const entries = [...Array.from({ length: 8 }, (_, at) => team('a', 20 - at)), team('b', 5), team('c', 4)]
  const set = rerankSet({ top: () => entries }, 8)
  assert.deepEqual(set.map((entry) => entry.key), ['a20', 'a19', 'a18', 'a17', 'a16', 'a15', 'b5', 'c4'])
  assert.equal(PER_LINEUP, 2)
  // With fewer line-ups than room, the set fills from the rest in formula order.
  assert.deepEqual(rerankSet({ top: () => entries.slice(0, 8) }, 8).map((entry) => entry.key), entries.slice(0, 8).map((entry) => entry.key))
})

test('mergeResults keeps the best stage-2 team and each other team once, whatever the order', () => {
  const ctx = plantedModel()
  const results = [4, 5, 6].map((seed) => searchTeam({ goal: 'dps', mapIndex: 0, seed, timeBudgetMs: 60000, maxEvaluations: 40, ownedOnly: false, extraSeeds: [PLANT_PRESET] }, ctx))
  const merged = mergeResults(results)
  assert.deepEqual(mergeResults([...results].reverse()), merged, 'the order of the results does not matter')
  assert.deepEqual(mergeResults([results[1], results[2], results[0]]), merged)
  const top = Math.max(...results.map((result) => result.best.simYieldLog10))
  assert.equal(merged.best.simYieldLog10, top)
  const keyOf = (team) => JSON.stringify(team.members.map((member) => [member.slot, member.heroId, member.style, member.skillSupport, member.rangeSlider]))
  // On a tie the smaller team key wins.
  const tied = results.filter((result) => result.best.simYieldLog10 === top).map((result) => keyOf(result.best)).sort()
  assert.equal(keyOf(merged.best), tied[0])
  const keys = merged.runnersUp.map(keyOf)
  assert.equal(new Set(keys).size, keys.length, 'each team once')
  assert.ok(!keys.includes(keyOf(merged.best)), 'the best is not a runner-up')
  assert.equal(keys.length, new Set(results.flatMap((result) => returned(result)).map(keyOf)).size - 1, 'every other team of every result')
  assert.equal(merged.stats.evaluations, results.reduce((sum, result) => sum + result.stats.evaluations, 0))
  assert.throws(() => mergeResults([]), RangeError)
  // The presets come from the winning result, whatever its place in the list.
  const marked = results.map((result, at) => ({ ...result, compared: [{ label: `result-${at}`, invalid: { reason: 'notATeam', member: null } }] }))
  const winner = marked[results.indexOf(results.find((result) => keyOf(result.best) === keyOf(merged.best) && result.best === merged.best))]
  for (const order of [marked, [...marked].reverse()]) assert.equal(mergeResults(order).compared, winner.compared)
})

test('mergeResults keeps the stage-2 entry of a team that comes with and without it', () => {
  const ctx = plantedModel()
  const result = searchTeam({ goal: 'dps', mapIndex: 0, seed: 4, timeBudgetMs: 60000, maxEvaluations: 40, ownedOnly: false }, ctx)
  const finalists = result.runnersUp.filter((team) => team.stage2)
  assert.ok(finalists.length > 0)
  // The same search with the stage-2 scores of its runners-up taken away, given first.
  const bare = { ...result, runnersUp: result.runnersUp.map(({ stage2: _stage2, ...team }) => team) }
  for (const merged of [mergeResults([bare, result]), mergeResults([result, bare])]) {
    assert.deepEqual(merged.runnersUp.filter((team) => team.stage2).map((team) => team.members), finalists.map((team) => team.members))
  }
})

test('stage 1 orders the set and picks three, stage 2 orders those three', () => {
  // Scores already played: stage 1 puts c, a, b, d first; stage 2 puts b above c and a.
  const scores = { a: [3, 1], b: [2, 9], c: [4, 2], d: [1, 0] }
  const score = (value) => ({ yieldLog10: value, rangeLog10: [value - 0.5, value + 0.5], runs: 8, waves: 10 })
  const top = Object.keys(scores).map((key, at) => ({ key, value: 10 - at, clears: true, objective: 10 - at, genome: [], use: null }))
  const cache = {
    stage1: new Map(Object.entries(scores).map(([key, [first]]) => [key, score(first)])),
    stage2: new Map(Object.entries(scores).map(([key, [, second]]) => [key, score(second)])),
  }
  const plans = { stage1: stagePlan(STAGE_1, 1, 1), stage2: stagePlan(STAGE_2, 1, 2) }
  let time = 0
  const outcome = rerank({ top, goal: 'exp', ctx: null, space: null, plans, cache, now: () => (time += 1) })
  assert.deepEqual(outcome.ranked.map((entry) => entry.scored.key), ['b', 'c', 'a', 'd'])
  assert.deepEqual(outcome.ranked.map((entry) => Boolean(entry.stage2)), [true, true, true, false])
  assert.deepEqual(outcome.played, { stage1: true, stage2: true })
})

const score = (low, high = low) => ({ yieldLog10: (low + high) / 2, rangeLog10: [low, high], runs: 8, waves: 10 })

test('a stage-1 score stands for the closed form only when every run gave it, within 1e-9', () => {
  assert.equal(matchesFormula(score(5, 5), 5), true)
  assert.equal(matchesFormula(score(5 + 1e-10, 5 - 1e-10), 5), true)
  assert.equal(matchesFormula(score(5.01, 5.01), 5), false, 'a hundredth off')
  assert.equal(matchesFormula(score(5, 5.1), 5), false, 'the highest run off')
  assert.equal(matchesFormula(score(4.9, 5), 5), false, 'the lowest run off')
})

test('stage 2 is played when one of the three finalists is not settled by stage 1', () => {
  // Formula values 10, 9, 8; a and b gave their closed form in every run, c did not.
  const top = [['a', 10], ['b', 9], ['c', 8]].map(([key, value]) => ({ key, value, clears: true, objective: value, genome: [], use: null }))
  const cache = {
    stage1: new Map([['a', score(10)], ['b', score(9)], ['c', score(7.5, 8.5)]]),
    stage2: new Map([['a', score(9.9)], ['b', score(8.9)], ['c', score(10.5)]]),
  }
  const plans = { stage1: stagePlan(STAGE_1, 1, 1), stage2: stagePlan(STAGE_2, 1, 2) }
  const outcome = rerank({ top, goal: 'gold', ctx: null, space: null, plans, cache, now: () => 0 })
  assert.equal(outcome.played.stage2, true)
  assert.deepEqual(outcome.ranked.map((entry) => [entry.scored.key, entry.stage2.yieldLog10]), [['c', 10.5], ['a', 9.9], ['b', 8.9]])
})

test('the best preset skips stage 2 when its stage-1 runs all gave its closed form', () => {
  // The screenshot team on Barren Desert, its stage 1 already in the cache at its closed-form value.
  const ctx = realCtx(neutral())
  const space = buildSpace(ctx, false)
  const value = evaluator.evaluateTeam(SCREENSHOT, 'exp', ctx, { factors: false }).yield.valueLog10
  const key = genomeKey(toGenome(SCREENSHOT, space))
  const settled = score(value)
  const cache = { stage1: new Map([[key, settled]]), stage2: new Map() }
  const plans = { stage1: stagePlan(STAGE_1, 1, 1), stage2: stagePlan(STAGE_2, 1, 2) }
  const req = { goal: 'exp', mapIndex: DESERT, seed: 1, timeBudgetMs: 5000, ownedOnly: false, extraSeeds: [SCREENSHOT] }
  const { compared } = comparePresets({ goal: 'exp', ctx, space, plans, cache, now: () => 0, req, problems: [null], times: new Map() })
  assert.ok(value > 0)
  assert.equal(compared[0].stage2, settled)
  assert.equal(cache.stage2.size, 0, 'no stage-2 run was played')
})

test('the re-rank set counts a line-up by its heroes, whatever their styles, two at most', () => {
  const team = (heroId, value, style = 'balanced') => ({ key: `${heroId}${style}${value}`, value, clears: true, objective: value, genome: [{ heroId, style }, { heroId: 'x', style }], use: null })
  // Line-up a four times, then six other line-ups once: two of a, then the six others.
  const entries = [team('a', 20), team('a', 19), team('a', 18), team('a', 17), ...['b', 'c', 'd', 'e', 'f', 'g'].map((heroId, at) => team(heroId, 16 - at))]
  assert.deepEqual(rerankSet({ top: () => entries }, 8).map((entry) => entry.key), ['abalanced20', 'abalanced19', 'bbalanced16', 'cbalanced15', 'dbalanced14', 'ebalanced13', 'fbalanced12', 'gbalanced11'])
  // The same heroes in three styles are one line-up.
  const styled = [team('a', 20, 's1'), team('a', 19, 's2'), team('a', 18, 's3'), ...['b', 'c', 'd', 'e', 'f', 'g'].map((heroId, at) => team(heroId, 16 - at))]
  assert.deepEqual(rerankSet({ top: () => styled }, 8).map((entry) => entry.key), ['as120', 'as219', 'bbalanced16', 'cbalanced15', 'dbalanced14', 'ebalanced13', 'fbalanced12', 'gbalanced11'])
})

test('mergeResults keeps the higher of two stage-2 entries of one team, and the winner\'s noRecommendation', () => {
  const ctx = plantedModel()
  const base = searchTeam({ goal: 'dps', mapIndex: 0, seed: 4, timeBudgetMs: 60000, maxEvaluations: 40, ownedOnly: false }, ctx)
  const finalist = base.runnersUp.find((team) => team.stage2)
  const lower = { ...finalist, stage2: { ...finalist.stage2, yieldLog10: finalist.stage2.yieldLog10 - 1 } }
  const first = { ...base, runnersUp: base.runnersUp.map((team) => (team === finalist ? lower : team)) }
  for (const order of [[first, base], [base, first]]) {
    const merged = mergeResults(order)
    const kept = merged.runnersUp.find((team) => JSON.stringify(team.members) === JSON.stringify(finalist.members))
    assert.equal(kept.stage2.yieldLog10, finalist.stage2.yieldLog10)
  }
  // A weaker result that found nothing comes first; the winner's flag is the merged one.
  const weak = { ...base, best: { ...base.best, stage2: { ...base.best.stage2, yieldLog10: base.best.stage2.yieldLog10 - 5 }, simYieldLog10: base.best.simYieldLog10 - 5 }, noRecommendation: true }
  assert.equal(mergeResults([weak, base]).noRecommendation, false)
})

test('a preset with Skill Support on a hero without the setting is marked memberShape', () => {
  // Tables without the apprentice's skill, and an account that does not own it: the search never meets it,
  // only the presets do.
  const base = plantedModel()
  const skills = Object.fromEntries(Object.entries(base.models.skillsSupport.skills).filter(([heroId]) => heroId !== 'apprentice'))
  const account = { ...base.account, heroes: { ...base.account.heroes, apprentice: { ...base.account.heroes.apprentice, rank: 0, owned: false } } }
  const ctx = { ...base, account, models: { ...base.models, skillsSupport: { ...base.models.skillsSupport, skills } } }
  const supported = [{ heroId: 'militia', slot: 0, style: 'attacker' }, { heroId: 'apprentice', slot: 1, style: 'balanced', skillSupport: true }, { heroId: 'scout', slot: 2, style: 'balanced' }]
  const attacking = supported.map(({ skillSupport: _setting, ...member }) => member)
  const readable = [{ heroId: 'militia', slot: 0, style: 'attacker' }, { heroId: 'viking', slot: 1, style: 'balanced' }, { heroId: 'scout', slot: 2, style: 'balanced' }]
  const result = searchTeam({ goal: 'dps', mapIndex: 0, seed: 1, timeBudgetMs: 60000, maxEvaluations: 20, ownedOnly: true, extraSeeds: [supported, attacking, readable] }, ctx)
  assert.deepEqual(result.compared[0].invalid, { reason: 'memberShape', member: 1 })
  assert.deepEqual(result.compared[1].invalid, { reason: 'unknownHero', member: 1 })
  assert.ok(result.compared[2].evaluation, 'a preset the evaluator can read is compared')
})
