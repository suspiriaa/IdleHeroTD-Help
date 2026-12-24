// The time budget of the team search on clocks the tests drive, so nothing depends on the machine's speed
// or load: the local search stops at the first check at or past its deadline, which it may set again once; the
// reserve kept for the re-rank follows from the times one team's runs took; a budget below the fixed costs
// leaves no move; a budget below the minimum is raised. A real-time test checks the whole call with a
// generous bound, on the fastest of up to three runs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { DESERT, LAVA, neutral, PLANT_HEROES, PLANT_STYLES, plantedModel, realCtx, returned, SCREENSHOT, search, stepClock } from './fixtures/team-search-fixture.mjs'

const { searchTeam, reserveMs, MIN_TIME_BUDGET_MS } = search
const { anneal } = await loadTsModule('src/lib/team-search/anneal.ts')
const { moveTables } = await loadTsModule('src/lib/team-search/moves.ts')
const { buildSpace, genomeKey, toGenome } = await loadTsModule('src/lib/team-search/space.ts')
const { measureReserve, pickTier, MAX_STAGE2_SCALE } = await loadTsModule('src/lib/team-search/reserve.ts')
const { comparePresets } = await loadTsModule('src/lib/team-search/presets.ts')
const { stagePlan, RERANK_TIERS, STAGE_1, STAGE_2 } = await loadTsModule('src/lib/team-search/rerank.ts')
const { createScorer } = await loadTsModule('src/lib/team-search/scorer.ts')
const { createRng } = await loadTsModule('src/lib/team-sim/rng.ts')

/** The planted model ready for a walk: a scorer, the move tables and one start. */
function walkSetup() {
  const ctx = plantedModel()
  const space = buildSpace(ctx, false)
  const scorer = createScorer('dps', ctx, space)
  const tables = moveTables(ctx, space, { styles: PLANT_STYLES, heroes: PLANT_HEROES, skillHeroes: [] })
  const start = ['militia', 'viking', 'scout'].map((heroId) => ({ heroId, style: 'balanced', skillSupport: false, rangeSlider: 1 }))
  return { scorer, tables, start }
}

test('the local search stops at the first check at or past the deadline', () => {
  const { scorer, tables, start } = walkSetup()
  // Each check reads the clock once, 10 ms apart: the checks at 0, 10, 20 and 30 go on, the one at 40, the
  // deadline itself, stops.
  const clock = stepClock(10)
  const outcome = anneal([start], scorer, tables, createRng(1), { maxEvaluations: Infinity, maxIterations: Infinity, deadline: 40, now: () => clock.now() - 10 })
  assert.deepEqual(outcome, { iterations: 4, stoppedBy: 'time' })
})

test('the deadline is set again once, when the clock first reaches the revision time', () => {
  const { scorer, tables, start } = walkSetup()
  const clock = stepClock(10)
  let asked = 0
  // Checks at 0 and 10 go on; at 20 (past the revision time 15) the deadline becomes 55 and the clock,
  // read again, says 30; the checks at 40 and 50 go on; at 60 the search stops, the revision spent.
  const outcome = anneal([start], scorer, tables, createRng(1), {
    maxEvaluations: Infinity, maxIterations: Infinity, deadline: 35, now: () => clock.now() - 10, revise: { at: 15, deadline: () => { asked += 1; return 55 } },
  })
  assert.deepEqual(outcome, { iterations: 5, stoppedBy: 'time' })
  assert.equal(asked, 1)
  // A revised deadline already past stops the search at once.
  const late = stepClock(10)
  const stopped = anneal([start], scorer, tables, createRng(1), {
    maxEvaluations: Infinity, maxIterations: Infinity, deadline: 35, now: () => late.now() - 10, revise: { at: 15, deadline: () => 5 },
  })
  assert.deepEqual(stopped, { iterations: 2, stoppedBy: 'time' })
})

test('the reserve: the rest of the re-rank and the final evaluations at the times one team took', () => {
  const pieces = { stage1Ms: 1, stage2Ms: 10, fullMs: 100 }
  // 7 more stage-1 runs, 3 stage-2 runs, 8 full evaluations.
  assert.equal(reserveMs('exp', pieces), 7 + 30 + 800)
  assert.equal(reserveMs('gold', pieces), 7 + 30 + 800)
  // dps plays no stage.
  assert.equal(reserveMs('dps', pieces), 800)
  // A smaller re-rank, chosen on a slow machine, counts every run of its set.
  assert.deepEqual(RERANK_TIERS.map((tier) => ({ ...tier })), [{ stage1: 8, stage2: 3 }, { stage1: 4, stage2: 2 }, { stage1: 2, stage2: 1 }])
  assert.equal(reserveMs('exp', pieces, RERANK_TIERS[0]), 7 + 30 + 800)
  assert.equal(reserveMs('exp', pieces, RERANK_TIERS[1]), 4 + 20 + 400)
  assert.equal(reserveMs('gold', pieces, RERANK_TIERS[2]), 2 + 10 + 200)
})

test('the re-rank shrinks only as far as the walk needs to keep its share, never grows back, and never for dps', () => {
  // Reserves: the full set 70 + 300 + 40 = 410, four teams 40 + 200 + 20 = 260, two teams 20 + 100 + 10 = 130.
  const pieces = { stage1Ms: 10, stage2Ms: 100, fullMs: 5 }
  const [full, four, two] = RERANK_TIERS.map((tier) => ({ ...tier }))
  const pick = (...args) => ({ ...pickTier(...args) })
  assert.deepEqual(pick('exp', pieces, 1000, 400), full, '590 ms left for the walk')
  assert.deepEqual(pick('exp', pieces, 700, 400), four, '290 ms with the full set, 440 with four teams')
  assert.deepEqual(pick('exp', pieces, 550, 400), two, '420 ms with two teams')
  assert.deepEqual(pick('exp', pieces, 100, 400), two, 'none keeps the share: the smallest')
  assert.deepEqual(pick('exp', pieces, 1000, 0, four), four, 'from four teams, never back to eight')
  assert.deepEqual(pick('exp', pieces, 200, 0, four), two)
  assert.deepEqual(pick('dps', pieces, 0, 400), full, 'dps plays no stage')
})

test('a budget below the fixed costs leaves no move, and one below the minimum is raised', () => {
  // Every read of this clock moves 1 s: the starts, the presets and the timed runs are past any budget.
  const clock = stepClock(1000)
  const result = searchTeam({ goal: 'gold', mapIndex: LAVA, seed: 2, timeBudgetMs: 1000, ownedOnly: false }, realCtx(neutral(), LAVA), { now: clock.now })
  assert.equal(result.stats.iterations, 0)
  assert.equal(result.stats.stoppedBy, 'time')
  assert.equal(result.stats.timeBudgetMs, MIN_TIME_BUDGET_MS)
  assert.equal(result.stats.budgetClamped, true)
  // So slow a clock leaves no time for the full re-rank either: it plays its smallest set.
  assert.deepEqual([result.rerank.stage1.candidates, result.rerank.stage2.candidates], [2, 1])
  assert.deepEqual({ ...result.stats.timings.reserve.tier }, { stage1: 2, stage2: 1 })
  assert.equal(returned(result).length, 2)
  assert.equal(returned(result).filter((team) => team.stage2).length, 1)
})

test('with maxEvaluations the re-rank keeps its full set however slow the clock, so the result follows from the request', () => {
  const clock = stepClock(1000)
  const result = searchTeam({ goal: 'gold', mapIndex: LAVA, seed: 2, timeBudgetMs: 1000, maxEvaluations: 5, ownedOnly: false }, realCtx(neutral(), LAVA), { now: clock.now })
  assert.deepEqual([result.rerank.stage1.candidates, result.rerank.stage2.candidates], [8, 3])
  assert.deepEqual({ ...result.stats.timings.reserve.tier }, { stage1: 8, stage2: 3 })
})

/** Real-time searches the test tries at most; it stops at the first one that ends in time. */
const TIMED_ATTEMPTS = 3

test('a real-time search ends well within the budget plus 4 s: the fastest of up to three runs', (t) => {
  const budget = 4000
  const times = []
  for (let attempt = 0; attempt < TIMED_ATTEMPTS; attempt += 1) {
    const started = performance.now()
    const result = searchTeam({ goal: 'gold', mapIndex: LAVA, seed: 5, timeBudgetMs: budget, ownedOnly: false }, realCtx(neutral(), LAVA))
    times.push(performance.now() - started)
    t.diagnostic(`run ${attempt + 1}: ${times[attempt].toFixed(0)} ms of ${budget}; ${JSON.stringify(result.stats)}`)
    // What the search itself decides holds on every run, whatever the machine is doing.
    assert.equal(result.stats.budgetClamped, false)
    assert.equal(result.stats.stoppedBy, 'time')
    assert.ok(result.stats.timings.msPerEvaluation > 0)
    if (times[attempt] <= budget + 4000) break
  }
  // The wall time also measures the machine: other programs and the suite's own parallel tests take cores
  // from a run, so one run over the bound proves nothing. The fastest run is the one the load disturbed
  // least; the test fails only when every run is over the bound.
  const fastest = Math.min(...times)
  assert.ok(fastest <= budget + 4000, `fastest of ${times.length} runs: ${fastest.toFixed(0)} ms (${times.map((ms) => ms.toFixed(0)).join(', ')})`)
})

test('the reserve takes the slowest stage-1 run of the likely finalists and scales stage 2 by it', () => {
  // Three teams whose runs have been timed already: the measure reads their times and plays nothing.
  const teams = ['a', 'b', 'c'].map((heroId) => [{ heroId, style: 'balanced', skillSupport: false, rangeSlider: 1 }])
  // The lead's stage-2 seed took 25 ms: a stage-2 run of 12 seeds, 300 ms.
  const times = new Map([
    [genomeKey(teams[0]), { stage1Ms: 50, stage2SeedMs: 25, fullMs: 20 }],
    [genomeKey(teams[1]), { stage1Ms: 80 }],
    [genomeKey(teams[2]), { stage1Ms: 70 }],
  ])
  // The lead team's stage-1 runs spread, so stage 2 will be played.
  const cache = { stage1: new Map([[genomeKey(teams[0]), { yieldLog10: 5, rangeLog10: [4.9, 5.1], runs: 8, waves: 10 }]]), stage2: new Map() }
  const run = { goal: 'exp', times, cache, scorer: { score: () => 5 }, now: () => 0, plans: { stage2: stagePlan(STAGE_2, 1, 2) } }
  const reserve = measureReserve(run, teams, 'best')
  // Stage 2: 300 ms on a team whose stage-1 run took 50 ms, scaled to the slowest of the three, 80 ms.
  assert.deepEqual({ ...reserve, tier: { ...reserve.tier } }, { stage1Ms: 80, stage2Ms: 480, fullMs: 20, ms: 7 * 80 + 3 * 480 + 8 * 20, teams: 3, measuredOn: 'best', tier: { stage1: 8, stage2: 3 } })
  // For a smaller re-rank, the same times and that set's reserve.
  assert.equal(measureReserve(run, teams, 'best', RERANK_TIERS[1]).ms, 4 * 80 + 2 * 480 + 4 * 20)
  // A lead team whose stage-1 runs all gave the closed form (near the wall, one that earns nothing) still
  // leaves stage 2 in the reserve: the teams the walk finds after it earn, and the finalists play stage 2.
  const settled = { ...run, cache: { ...cache, stage1: new Map([[genomeKey(teams[0]), { yieldLog10: 5, rangeLog10: [5, 5], runs: 8, waves: 10 }]]) } }
  assert.deepEqual(measureReserve(settled, teams, 'best'), reserve)
})

/** A clock whose step grows with every read: a time measured later is longer, so a kept time and a new one differ. */
function growingClock() {
  let reads = 0
  let time = 0
  return () => (time += ++reads)
}

/** What the reserve and the presets read on Barren Desert exp, with empty caches. */
function desertRun(now, ctx = realCtx(neutral())) {
  const space = buildSpace(ctx, false)
  return {
    goal: 'exp', ctx, space, now, scorer: createScorer('exp', ctx, space, now), evaluations: new Map(), times: new Map(),
    plans: { stage1: stagePlan(STAGE_1, 7, 1), stage2: stagePlan(STAGE_2, 7, 2) }, cache: { stage1: new Map(), stage2: new Map() },
  }
}

test('the reserve takes the stage-1 time a preset recorded, not the time of a cache hit, and times one stage-2 seed', () => {
  const run = desertRun(growingClock())
  const req = { goal: 'exp', mapIndex: DESERT, seed: 7, timeBudgetMs: 5000, ownedOnly: false, extraSeeds: [SCREENSHOT] }
  comparePresets({ ...run, req, problems: [null] })
  const genome = toGenome(SCREENSHOT, run.space)
  const recorded = { ...run.times.get(genomeKey(genome)) }
  assert.ok(recorded.stage1Ms > 0 && recorded.stage2Ms > 0, 'the preset recorded both of its runs')
  const reserve = measureReserve(run, [genome], 'start')
  assert.equal(reserve.stage1Ms, recorded.stage1Ms)
  const { stage2SeedMs } = run.times.get(genomeKey(genome))
  assert.ok(stage2SeedMs > 0, 'one stage-2 seed was played and timed')
  assert.equal(reserve.stage2Ms, stage2SeedMs * STAGE_2.seeds)
})

test('the stage-2 seed the reserve times is not kept as a score', () => {
  const run = workRun()
  const genome = toGenome(SCREENSHOT, run.space)
  const reserve = measureReserve(run, [genome], 'start')
  assert.equal(run.cache.stage2.size, 0, 'no stage-2 score in the cache')
  assert.equal(run.cache.stage1.size, 1, 'the stage-1 run is kept')
  assert.equal(reserve.stage2Ms, run.times.get(genomeKey(genome)).stage2SeedMs * STAGE_2.seeds)
})

/**
 * Barren Desert exp on a clock that moves one step each time the evaluator or the simulation reads the
 * account from the context: its time is the work done, so a cache hit takes none.
 */
function workRun() {
  const base = realCtx(neutral())
  let steps = 0
  const ctx = { ...base }
  Object.defineProperty(ctx, 'account', { enumerable: true, get: () => { steps += 1; return base.account } })
  return desertRun(() => steps, ctx)
}

test('a preset that is the best start gives the reserve the same team gives without presets', () => {
  const withPresets = workRun()
  const without = workRun()
  const req = { goal: 'exp', mapIndex: DESERT, seed: 7, timeBudgetMs: 5000, ownedOnly: false, extraSeeds: [SCREENSHOT] }
  comparePresets({ ...withPresets, req, problems: [null] })
  const reserveOf = (run) => measureReserve(run, [toGenome(SCREENSHOT, run.space)], 'start')
  const [reserve, alone] = [reserveOf(withPresets), reserveOf(without)]
  // The same work, read for read, except a few values the evaluator keeps once read: which run reads them
  // first depends on the order (8 reads of about 2000 in stage 1). A cache hit would read none.
  for (const piece of ['stage1Ms', 'stage2Ms', 'fullMs', 'ms']) {
    assert.ok(alone[piece] > 0, `${piece} of the team alone`)
    assert.ok(Math.abs(reserve[piece] - alone[piece]) <= 0.01 * alone[piece], `${piece}: ${reserve[piece]} with the presets, ${alone[piece]} without`)
  }
  assert.deepEqual([reserve.teams, reserve.measuredOn], [alone.teams, alone.measuredOn])
})

test('a run already cached with no time kept is played again to be timed', () => {
  // The real clock: a played stage-1 run of this team takes tens of milliseconds, a cache hit a few microseconds.
  const run = desertRun(() => performance.now())
  const genome = toGenome(SCREENSHOT, run.space)
  const key = genomeKey(genome)
  const cached = { yieldLog10: 4, rangeLog10: [3.9, 4.1], runs: 8, waves: 10 }
  run.cache.stage1.set(key, cached)
  const reserve = measureReserve(run, [genome], 'start')
  assert.ok(reserve.stage1Ms > 1, `stage 1 timed at ${reserve.stage1Ms} ms`)
  assert.equal(run.cache.stage1.get(key), cached, 'the cached score is kept as it was')
})

test('the stage-2 scale stays between 1 and its bound, even after a near-zero lead time', () => {
  const teams = ['a', 'b'].map((heroId) => [{ heroId, style: 'balanced', skillSupport: false, rangeSlider: 1 }])
  const spread = { yieldLog10: 5, rangeLog10: [4.9, 5.1], runs: 8, waves: 10 }
  const runWith = (leadStage1) => ({
    goal: 'exp', scorer: { score: () => 5 }, now: () => 0,
    cache: { stage1: new Map([[genomeKey(teams[0]), spread]]), stage2: new Map() },
    times: new Map([[genomeKey(teams[0]), { stage1Ms: leadStage1, stage2SeedMs: 25, fullMs: 20 }], [genomeKey(teams[1]), { stage1Ms: 114 }]]),
    plans: { stage2: stagePlan(STAGE_2, 1, 2) },
  })
  assert.equal(MAX_STAGE2_SCALE, 3)
  for (const lead of [0.005, 0]) {
    const reserve = measureReserve(runWith(lead), teams, 'best')
    assert.equal(reserve.stage2Ms, 300 * MAX_STAGE2_SCALE)
    assert.ok(Number.isFinite(reserve.ms))
  }
  // A lead slower than the others is not scaled down.
  assert.equal(measureReserve(runWith(200), teams, 'best').stage2Ms, 300)
})

test('with two presets in the opposite stage-1 order, the reserve stays finite and within its bound', () => {
  // The two- and one-archer Barren Desert teams: the closed form puts two archers first, stage 1 one archer.
  const markTeam = [['ballista', 'industrialist'], ['archer', 'grandArcanist'], ['archer', 'grandArcanist'], ['ranger', 'grandArcanist'], ['warlord', 'grandArcanist'],
    ['necromancer', 'grandArcanist'], ['archer', 'grandArcanist'], ['archer', 'grandArcanist'], ['druid', 'grandArcanist'], ['archer', 'grandArcanist']].map(([heroId, style], slot) => ({ heroId, slot, style }))
  const withArchers = (count) => {
    const kept = markTeam.filter((member) => member.heroId === 'archer').slice(0, count).map((member) => member.slot)
    return markTeam.map((member) => (member.heroId === 'archer' && !kept.includes(member.slot) ? { ...member, heroId: 'ranger' } : member))
  }
  const run = desertRun(growingClock())
  const req = { goal: 'exp', mapIndex: DESERT, seed: 20261028, timeBudgetMs: 5000, ownedOnly: false, extraSeeds: [withArchers(2), withArchers(1)] }
  comparePresets({ ...run, req, problems: [null, null] })
  const teams = [withArchers(2), withArchers(1)].map((members) => toGenome(members, run.space))
  const reserve = measureReserve(run, teams, 'best')
  const times = teams.map((genome) => run.times.get(genomeKey(genome)))
  const leadStage2 = times[0].stage2SeedMs * STAGE_2.seeds
  assert.ok(Number.isFinite(reserve.ms))
  assert.equal(reserve.stage1Ms, Math.max(times[0].stage1Ms, times[1].stage1Ms))
  assert.ok(reserve.stage2Ms <= MAX_STAGE2_SCALE * leadStage2)
  assert.ok(reserve.stage2Ms >= leadStage2)
})

test('the deadline is set again at a check exactly at the revision time', () => {
  const { scorer, tables, start } = walkSetup()
  const clock = stepClock(10)
  // The check at 20 is the revision time itself: the deadline becomes 25, the clock read again says 30.
  const outcome = anneal([start], scorer, tables, createRng(1), {
    maxEvaluations: Infinity, maxIterations: Infinity, deadline: 1000, now: () => clock.now() - 10, revise: { at: 20, deadline: () => 25 },
  })
  assert.deepEqual(outcome, { iterations: 2, stoppedBy: 'time' })
})
