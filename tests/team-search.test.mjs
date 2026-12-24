// The team search: a seeded local search over the closed form of the team evaluator, started from the
// old engine's pick, the game's example teams of the map, the player's presets and goal cores; the
// best teams are re-ranked by the wave simulation in two stages. Real cases run on the shipped data with
// a neutral account (rank 3139, level 6000, wave 5000); the planted-optimum case runs on a three-slot toy
// map whose optimum is found by brute force. The moves, the time budget and the parts of the result have
// their own files (team-search-moves, -budget, -results).
import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluator, realGameData, withHero } from './fixtures/team-eval-fixture.mjs'
import {
  bruteForce, DESERT, gameTeams, neutral, plantedModel, realCtx, returned, SCREENSHOT, search, simulateMean, stepClock, withoutTimings,
} from './fixtures/team-search-fixture.mjs'

const { searchTeam, handleSearchMessage, respondToSearch, reserveMs, STAGE_1, STAGE_2, RERANK_DT } = search
const UNLOCK = realGameData.combatStyleUnlockRanks

/** The screenshot team as a saved preset stores it, every hero at a level of its own (not the account's). */
const SAVED_SCREENSHOT = SCREENSHOT.map((member, at) => ({ ...member, level: 4000 + 10 * at }))
/** A weaker preset: three militia, the most copies of one hero a team may hold. */
const MILITIA = Array.from({ length: 3 }, (_, slot) => ({ heroId: 'militia', slot, style: 'balanced', level: 100 }))

const REQUEST = { goal: 'exp', mapIndex: DESERT, seed: 20261028, timeBudgetMs: 120000, maxEvaluations: 150, ownedOnly: false, extraSeeds: [MILITIA, SAVED_SCREENSHOT] }
let firstRun = null
const desertRun = () => (firstRun ??= searchTeam(REQUEST, realCtx(neutral())))

test('deterministic for same seed and budget', () => {
  const again = searchTeam(REQUEST, realCtx(neutral()))
  assert.equal(desertRun().stats.stoppedBy, 'evaluations')
  assert.deepEqual(withoutTimings(again), withoutTimings(desertRun()))
  // On a fixed clock the timings are fixed too: the whole result is the same.
  const fixed = { now: () => 0 }
  const once = searchTeam(REQUEST, realCtx(neutral()), fixed)
  assert.deepEqual(searchTeam(REQUEST, realCtx(neutral()), fixed), once)
  assert.equal(once.stats.timings.msPerEvaluation, 0)
  assert.deepEqual(withoutTimings(once), withoutTimings(desertRun()))
})

test('never worse than its best seed', (t) => {
  const result = desertRun()
  const ctx = realCtx(neutral())
  const formulaBest = Math.max(...returned(result).map((team) => team.yield.valueLog10))
  const seeds = [SCREENSHOT, ...gameTeams(DESERT).map((team) => team.members)].map((members) => evaluator.evaluateTeam(members, 'exp', ctx, { factors: false }).yield.valueLog10)
  t.diagnostic(`formula best ${formulaBest.toFixed(4)}; screenshot ${seeds[0].toFixed(4)}; game teams ${seeds.slice(1).map((value) => value.toFixed(4)).join(' ')}; starts ${result.starts.map((start) => `${start.label} ${start.yieldLog10.toFixed(4)}`).join(', ')}`)
  for (const value of [...seeds, ...result.starts.map((start) => start.yieldLog10)]) assert.ok(formulaBest >= value, `${formulaBest} < seed ${value}`)
  assert.ok(result.starts.some((start) => start.source === 'oldEngine'), 'the old engine pick is a start')
  assert.equal(result.starts.filter((start) => start.source === 'game').length, gameTeams(DESERT).length)
  assert.equal(result.noRecommendation, false)
})

test('ownedOnly never uses rank-0 heroes', () => {
  // The heroes of the screenshot team and of the old engine's EXP pick are not owned.
  const unowned = ['ballista', 'archer', 'veteran', 'viking', 'wizard', 'necromancer', 'titan', 'praetorian', 'dicemaster', 'warlock', 'ranger', 'militia']
  const account = unowned.reduce((acc, heroId) => withHero(acc, heroId, { rank: 0, owned: false }), neutral())
  const result = searchTeam({ ...REQUEST, maxEvaluations: 100, ownedOnly: true }, realCtx(account))
  const teams = [...returned(result), ...result.starts]
  for (const team of teams) for (const member of team.members) assert.ok(account.heroes[member.heroId].rank > 0, `${member.heroId} has rank 0`)
  assert.equal(result.compared.length, 2, 'the presets are still compared as they are')
})

test('styles respect each hero rank unlock', () => {
  const ranks = [1, 4, 12, 30, 120, 300, 800, 1300, 2600, 5000]
  const account = realGameData.heroes.reduce((acc, hero, at) => withHero(acc, hero.id, { rank: ranks[at % ranks.length] }), neutral())
  const result = searchTeam({ ...REQUEST, goal: 'gold', mapIndex: 4, maxEvaluations: 100, extraSeeds: [SCREENSHOT] }, realCtx(account, 4))
  const teams = [...returned(result), ...result.starts]
  for (const team of teams) {
    for (const member of team.members) {
      const rank = account.heroes[member.heroId].rank
      assert.ok(UNLOCK[member.style] <= rank, `${member.heroId} (rank ${rank}) has ${member.style} (unlock ${UNLOCK[member.style]})`)
    }
  }
})

test('finds the planted optimum on a tiny synthetic model', (t) => {
  const ctx = plantedModel()
  const optimum = bruteForce(ctx)
  for (const seed of [1, 2, 3, 4, 5, 6]) {
    const result = searchTeam({ goal: 'dps', mapIndex: 0, seed, timeBudgetMs: 60000, maxEvaluations: 400, ownedOnly: false }, ctx)
    const heroes = result.best.members.map((member) => member.heroId)
    t.diagnostic(`seed ${seed}: ${heroes.join(' ')} ${result.best.yield.valueLog10} (optimum ${optimum}); evaluations ${result.stats.evaluations}`)
    assert.ok(result.starts.every((start) => !(start.members.some((m) => m.heroId === 'apprentice') && start.members.some((m) => m.heroId === 'sorcerer'))), 'no start holds the planted pair')
    assert.equal(result.best.yield.valueLog10, optimum)
    assert.ok(heroes.includes('apprentice') && heroes.includes('sorcerer'))
  }
})

// A clock that moves 100 ms on every read: each timed run then reads 100 ms, so the reserve is known, each
// formula evaluation 200 ms (the scorer reads it twice), and the local search ends on the first check at
// or past the deadline. The re-rank and the final evaluations read the clock a few times only, so under
// this clock the call ends within the budget. The starts and the goal analysis read about 22 s of it, so a
// budget of 60 s leaves the walk its share with the full re-rank (search.ts WALK_SHARE).
test('returns within 1.5× time budget', (t) => {
  const clock = stepClock(100)
  const budget = 60000
  const result = searchTeam({ goal: 'exp', mapIndex: DESERT, seed: 5, timeBudgetMs: budget, ownedOnly: false }, realCtx(neutral()), { now: clock.now })
  const { timings } = result.stats
  t.diagnostic(JSON.stringify(result.stats))
  assert.equal(result.stats.stoppedBy, 'time')
  assert.ok(result.stats.iterations > 0, 'the local search ran')
  assert.ok(timings.totalMs <= 1.5 * budget)
  assert.ok(timings.totalMs <= budget, 'the reserve kept the re-rank inside the budget')
  // Each timed run read 100 ms, the one stage-2 seed as well (a stage-2 run of 12 seeds, 1200 ms): 7 stage-1
  // runs, 3 stage-2 runs and 8 full evaluations still to come, the full re-rank.
  assert.deepEqual([timings.reserve.stage1Ms, timings.reserve.stage2Ms, timings.reserve.fullMs], [100, 1200, 100])
  assert.equal(timings.reserve.ms, reserveMs('exp', timings.reserve))
  assert.equal(timings.reserve.ms, 700 + 3600 + 800)
  assert.deepEqual({ ...timings.reserve.tier }, { stage1: 8, stage2: 3 })
  assert.equal(timings.reserve.measuredOn, 'best', 'measured again on the likely finalists on the way to the deadline')
  assert.equal(timings.reserve.teams, 3)
})

test('re-ranks the formula top 8 by 8 seeds × 10 waves, then the top 3 by 12 seeds × 40 waves', () => {
  assert.deepEqual({ ...STAGE_1 }, { candidates: 8, seeds: 8, waves: 10 })
  assert.deepEqual({ ...STAGE_2 }, { candidates: 3, seeds: 12, waves: 40 })
  const result = desertRun()
  const { stage1, stage2 } = result.rerank
  assert.equal(stage1.seeds.length, 8)
  assert.equal(stage1.waves, 10)
  assert.equal(stage2.seeds.length, 12)
  assert.equal(stage2.waves, 40)
  assert.equal(stage1.dt, RERANK_DT)
  assert.ok(stage1.played && stage2.played)
  assert.equal(new Set([...stage1.seeds, ...stage2.seeds]).size, 20, 'stage 2 draws fresh seeds')

  const teams = returned(result)
  assert.equal(teams.length, 8)
  for (const team of teams) assert.equal(team.stage1.runs, 8)
  assert.equal(teams.filter((team) => team.stage2).length, 3)
  // The finalists are stage 1's top 3, and the best is the top of stage 2.
  const byStage1 = [...teams].sort((a, b) => b.stage1.yieldLog10 - a.stage1.yieldLog10)
  assert.deepEqual(new Set(byStage1.slice(0, 3)), new Set(teams.filter((team) => team.stage2)))
  for (const team of teams.filter((entry) => entry.stage2)) assert.ok(result.best.stage2.yieldLog10 >= team.stage2.yieldLog10)

  // The reported numbers are those of simulateMean with the reported seeds.
  const ctx = realCtx(neutral())
  const best = simulateMean(result.best.members, ctx, { seeds: stage2.seeds, waves: stage2.waves, dt: stage2.dt })
  assert.equal(result.best.simYieldLog10, best.yieldLog10.exp)
  assert.equal(result.best.simSpreadLog10, best.yieldRange.exp[1] - best.yieldRange.exp[0])
  const last = teams.at(-1)
  assert.equal(last.stage1.yieldLog10, simulateMean(last.members, ctx, { seeds: stage1.seeds, waves: stage1.waves, dt: stage1.dt }).yieldLog10.exp)

  // The presets: the best by stage 1 (the screenshot team, the second) also gets stage 2, on the best team's seeds.
  const [militia, preset] = result.compared
  assert.ok(preset.stage1.yieldLog10 > militia.stage1.yieldLog10)
  assert.equal(preset.stage2.yieldLog10, simulateMean(SCREENSHOT, ctx, { seeds: stage2.seeds, waves: stage2.waves, dt: stage2.dt }).yieldLog10.exp)
  assert.equal(preset.simYieldLog10, preset.stage2.yieldLog10)
  assert.equal(militia.stage2, undefined)
  assert.equal(militia.simYieldLog10, militia.stage1.yieldLog10)
  assert.equal(militia.stage1.runs, 8)
  assert.ok(result.best.factors.length > 0, 'the best team carries its factors')
})

test('presets compare at the account levels, on the numbers the search gives the same line-up', () => {
  const result = desertRun()
  const ctx = realCtx(neutral())
  const [, preset] = result.compared
  const start = result.starts.find((entry) => entry.label === 'extra-2')
  // The stored levels are dropped: the preset is the screenshot team at the account's levels.
  assert.ok(preset.evaluation.members.every((member) => member.level === undefined))
  assert.equal(preset.evaluation.yield.valueLog10, evaluator.evaluateTeam(SCREENSHOT, 'exp', ctx, { factors: false }).yield.valueLog10)
  // The search's own scoring of that line-up: the start's closed form and its simulation on the same seeds.
  assert.equal(start.yieldLog10, preset.evaluation.yield.valueLog10)
  assert.equal(evaluator.evaluateTeam(start.members, 'exp', ctx, { factors: false }).yield.valueLog10, preset.evaluation.yield.valueLog10)
  const { stage1, stage2 } = result.rerank
  assert.equal(preset.stage1.yieldLog10, simulateMean(start.members, ctx, { seeds: stage1.seeds, waves: stage1.waves, dt: stage1.dt }).yieldLog10.exp)
  assert.equal(preset.stage2.yieldLog10, simulateMean(start.members, ctx, { seeds: stage2.seeds, waves: stage2.waves, dt: stage2.dt }).yieldLog10.exp)
})

test('a game team as set is a start with its settings, scored as through evaluateTeam', () => {
  const ctx = realCtx(neutral(), 4)
  const result = searchTeam({ goal: 'gold', mapIndex: 4, seed: 3, timeBudgetMs: 120000, maxEvaluations: 90, ownedOnly: false }, ctx)
  for (const team of gameTeams(4)) {
    const start = result.starts.find((entry) => entry.label === 'game:' + team.key)
    const bySlot = new Map(start.members.map((member) => [member.slot, member]))
    for (const member of team.members) {
      assert.equal(bySlot.get(member.slot).skillSupport, member.skillSupport, team.key + ' slot ' + member.slot)
      assert.equal(bySlot.get(member.slot).rangeSlider, member.rangeSlider, team.key + ' slot ' + member.slot)
    }
    assert.equal(start.yieldLog10, evaluator.evaluateTeam(team.members, 'gold', ctx, { factors: false }).yield.valueLog10, team.key)
  }
  assert.ok(gameTeams(4).some((team) => team.members.some((member) => member.skillSupport)), 'the map has a team with Skill Support')
  assert.ok(gameTeams(4).some((team) => team.members.some((member) => member.rangeSlider < 1)), 'the map has a team with a shortened range')
})

test('the worker handler answers ok with the result, or an error, and never throws', () => {
  const ctx = plantedModel()
  const { mapIndex, ...ctxInput } = ctx
  const req = { goal: 'dps', mapIndex, seed: 1, timeBudgetMs: 60000, maxEvaluations: 60, ownedOnly: false }

  const answer = handleSearchMessage(structuredClone({ req, ctxInput }))
  assert.equal(answer.ok, true)
  assert.deepEqual(withoutTimings(structuredClone(answer.result)), withoutTimings(searchTeam(req, ctx)))

  for (const bad of [null, 42, {}, { req }, { req: { ...req, mapIndex: 9 }, ctxInput }, { req: { ...req, goal: 'fame' }, ctxInput }, { req: { ...req, seed: 1.5 }, ctxInput }]) {
    const reply = handleSearchMessage(bad)
    assert.equal(reply.ok, false)
    assert.equal(typeof reply.error, 'string')
  }

  // A reply the channel cannot carry is answered with an error, not thrown.
  const posted = []
  respondToSearch({ req, ctxInput }, (message) => {
    if (message.ok) throw new Error('DataCloneError')
    posted.push(message)
  })
  assert.equal(posted.length, 1)
  assert.equal(posted[0].ok, false)
})
