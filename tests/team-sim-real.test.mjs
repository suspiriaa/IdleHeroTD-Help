// The wave simulation against the closed form of the team evaluator on the real data, and its speed. A
// single run's exp and gold are heavy-tailed (a few marked or proc kills carry much of a wave), so every
// comparison takes the mean of seeded runs (simulateMean) and pins its tolerance on that mean.
// - Three reference teams at wave 5000, where all three kill in one shot: the screenshot Barren Desert EXP
//   team on the slots of its saved preset, and two of the game's own example presets
//   (analysis/game-recommended-teams.json), snow_2 (push) and lava_2 (gold).
// - A mixed-regime team: lava_2 at wave 12000, 10 one-shot and 5 many-hit kills a wave in the closed form.
// - The screenshot team near its wall, wave 12000, mostly many hits.
// The account is neutral at level 6000 (the example presets at their own rank), as in the evaluator's
// real tests. Every wave draws its shield scenario by the wave model's weights.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { LOCAL_TIMING, ROOT } from './helpers/env.mjs'
import { context, evaluator, models, realGameData, realMapData } from './fixtures/team-eval-fixture.mjs'

const { simulateMean, simulateWaves } = await loadTsModule('src/lib/team-sim/index.ts')
const { neutralTeamAccount } = await loadTsModule('src/lib/team-account/neutral.ts')
const { waveSeconds } = await loadTsModule('src/lib/team-eval/tags.ts')
const { evaluateCore, goalYield, teamKills } = evaluator

const LEVEL = 6000
const GOALS = ['gold', 'energy', 'exp']
/**
 * Frame time of the comparisons: 1/60 s, a display frame at game speed 1. The closed form leaves frame
 * effects out (goals.json notModelled frameRateLoss), so it is compared where they are small.
 */
const COMPARE_DT = 1 / 60
/**
 * 12 runs of 40 waves. The yield gap (sim − closed, log10) of one such set still moves with the seeds:
 * over 70 disjoint sets (seeds 20261028 + 12k + i, k = 0 … 69; k = 0 is this set) the screenshot exp gap
 * runs from −0.016 to +0.034 (a range of 0.050, mean +0.002, sd 0.011), the lava_2@5000 gold gap from
 * −0.025 to +0.001 (mean −0.016, sd 0.006).
 */
const SEEDS = Array.from({ length: 12 }, (_, i) => 20261028 + i)
const WAVES = 40
/**
 * Largest gap between a slot's closed-form and simulated kill share (share of the enemies of a wave). The
 * mixed team's worst slot over the 70 sets: mean −0.030, sd 0.023, worst −0.076.
 */
const SHARE_TOLERANCE = 0.1
/**
 * Largest gap between a goal's closed-form yield and the simulated mean, log10 (a factor 1.10), for teams
 * that kill in one shot: about |mean| + 3 sd of the 70 sets (screenshot exp 0.036, lava_2 gold 0.033).
 */
const YIELD_TOLERANCE = 0.04
/**
 * The same for the mixed-regime team (a factor 1.23), whose many-hit deaths spread in play. lava_2@12000
 * gold over these 70 disjoint sets: mean −0.036, sd 0.014, worst −0.070; over another 70 from other seed
 * bases: mean −0.043, sd 0.015, worst −0.076, 5 of them past 0.06. The tolerance is about |mean| + 3 sd of
 * the second sweep (0.088). The near-wall check below uses it too.
 */
const MIXED_YIELD_TOLERANCE = 0.09

const SCREENSHOT = [
  ['ballista', 0], ['archer', 1], ['veteran', 2], ['viking', 3], ['veteran', 4], ['veteran', 5], ['wizard', 6], ['necromancer', 7], ['wizard', 8], ['wizard', 9],
].map(([heroId, slot]) => ({ heroId, slot, style: heroId === 'viking' ? 'industrialist' : 'tycoon' }))

function examplePreset(key, wave) {
  const { teams } = JSON.parse(fs.readFileSync(path.join(ROOT, 'analysis', 'game-recommended-teams.json'), 'utf8'))
  const entry = teams.find((item) => item.key === key)
  return {
    key: `${key}@${wave}`,
    rank: entry.rank ?? 1,
    wave,
    mapIndex: realMapData.maps.find((map) => map.key === entry.map).index,
    members: entry.placements.map((place) => ({
      heroId: place.heroId, slot: place.placement, style: place.style, skillSupport: place.target === 'support', rangeSlider: place.rangeSlider,
    })),
  }
}

const screenshotAt = (wave) => ({ key: `screenshot@${wave}`, rank: 3139, wave, mapIndex: 2, members: SCREENSHOT })
const REFERENCE = [screenshotAt(5000), examplePreset('snow_2', 5000), examplePreset('lava_2', 5000)]
const ctxOf = (team) => context(realGameData, realMapData, neutralTeamAccount(team.rank, LEVEL, realGameData, models, team.wave), team.mapIndex)

/** Closed form: kill share by slot, the kill regimes, wave seconds and the yields. */
function closedForm(team) {
  const ctx = ctxOf(team)
  const core = evaluateCore(team.members, ctx)
  const kills = teamKills(core, ctx)
  const shares = Object.fromEntries(goalYield('dps', core.heroes, core.aggregates, kills, ctx, { info: false }).perHero.map((hero) => [hero.slot, hero.shareOfKills]))
  const regimes = {}
  for (const { enemy, kills: outcomes } of kills.enemies) for (const kill of outcomes) regimes[kill.regime] = (regimes[kill.regime] ?? 0) + enemy.perWave * kill.weight
  const yields = Object.fromEntries(GOALS.map((goal) => [goal, goalYield(goal, core.heroes, core.aggregates, kills, ctx, { info: false }).valueLog10]))
  return { shares, regimes, seconds: waveSeconds(kills), yields }
}

const show = (value, digits = 3) => (value >= 0 ? '+' : '') + value.toFixed(digits)
const worst = (entries) => entries.reduce((max, entry) => (Math.abs(entry[1]) > Math.abs(max[1]) ? entry : max))

function compare(team) {
  const closed = closedForm(team)
  const sim = simulateMean(team.members, ctxOf(team), { seeds: SEEDS, waves: WAVES, dt: COMPARE_DT })
  const shareGap = worst(Object.keys(closed.shares).map((slot) => [slot, sim.shareBySlot[slot] - closed.shares[slot]]))
  const yieldGap = worst(GOALS.map((goal) => [goal, sim.yieldLog10[goal] - closed.yields[goal]]))
  return { key: team.key, closed, sim, shareGap, yieldGap }
}

function report(t, { key, closed, sim, shareGap, yieldGap }) {
  const slots = Object.keys(closed.shares).filter((slot) => closed.shares[slot] > 0.005 || sim.shareBySlot[slot] > 0.005)
  t.diagnostic(`${key}: regimes ${JSON.stringify(closed.regimes)}; shares closed/sim ${slots.map((slot) => `${slot}:${closed.shares[slot].toFixed(3)}/${sim.shareBySlot[slot].toFixed(3)}`).join(' ')}; worst slot ${shareGap[0]} ${show(shareGap[1])}`)
  t.diagnostic(`${key}: yields closed/sim mean [run range] ${GOALS.map((goal) => `${goal} ${closed.yields[goal].toFixed(3)}/${sim.yieldLog10[goal].toFixed(3)} [${sim.yieldRange[goal].map((value) => value.toFixed(3)).join('..')}]`).join(', ')}; worst ${yieldGap[0]} ${show(yieldGap[1])}`)
  t.diagnostic(`${key}: leaks per wave sim ${sim.leakedPerWave.toFixed(2)}; seconds per wave closed ${closed.seconds.toFixed(2)} sim ${sim.secondsPerWave.toFixed(2)}`)
}

let rows = null
const referenceRows = () => (rows ??= REFERENCE.map(compare))

test('closed-form kill shares match simulation within tolerance on three reference teams', async (t) => {
  for (const row of referenceRows()) report(t, row)
  for (const row of referenceRows()) {
    await t.test(`${row.key}: every slot within ${SHARE_TOLERANCE} of the simulated share`, () => {
      assert.ok(Math.abs(row.shareGap[1]) <= SHARE_TOLERANCE, `${row.key}: slot ${row.shareGap[0]} gap ${row.shareGap[1]}`)
    })
  }
})

test(`closed-form goal yields match the simulation mean within ${YIELD_TOLERANCE} log10 on three reference teams`, async (t) => {
  for (const row of referenceRows()) {
    await t.test(`${row.key}: worst ${row.yieldGap[0]} ${show(row.yieldGap[1])}`, () => {
      assert.ok(Math.abs(row.yieldGap[1]) <= YIELD_TOLERANCE, `${row.key}: ${row.yieldGap[0]} gap ${row.yieldGap[1]}`)
    })
  }
})

test('closed form and simulation agree on a mixed-regime team (lava_2 at wave 12000)', (t) => {
  const row = compare(examplePreset('lava_2', 12000))
  report(t, row)
  assert.ok(row.closed.regimes.oneShot > 1 && row.closed.regimes.manyHits > 1, 'both regimes')
  assert.ok(Math.abs(row.shareGap[1]) <= SHARE_TOLERANCE, `slot ${row.shareGap[0]} gap ${row.shareGap[1]}`)
  assert.ok(Math.abs(row.yieldGap[1]) <= MIXED_YIELD_TOLERANCE, `${row.yieldGap[0]} gap ${row.yieldGap[1]}`)
})

let wallRow = null
const wall = () => (wallRow ??= compare(screenshotAt(12000)))

test('closed-form kill shares match simulation near the wall, where most kills take many hits', (t) => {
  report(t, wall())
  assert.ok(Math.abs(wall().shareGap[1]) <= SHARE_TOLERANCE, `slot ${wall().shareGap[0]} gap ${wall().shareGap[1]}`)
})

// Known gap of the closed form near the wall: its many-hits death point puts every covering hero on one
// enemy at a time; in play the overkill guard and the leading-enemy rule spread their damage over the
// enemies in range, so enemies die further along the lane and more of them inside later auras (the
// veterans of the screenshot team).
test(`closed-form goal yields match the simulation mean near the wall within ${MIXED_YIELD_TOLERANCE} log10`, {
  todo: 'many-hits death point near the wall: kills spread past it in play, so later auras count more (screenshot exp)',
}, (t) => {
  t.diagnostic(`screenshot@12000: worst yield gap ${wall().yieldGap[0]} ${show(wall().yieldGap[1])}`)
  assert.ok(Math.abs(wall().yieldGap[1]) <= MIXED_YIELD_TOLERANCE, `${wall().yieldGap[0]} gap ${wall().yieldGap[1]}`)
})

// The mastery accumulators (skill-mastery.json accumulator): the simulation plays them exactly, the closed
// form takes each copy's time average (a modelChoice). What the accumulators add to the exp (mastery 10
// against mastery 0, the same seeds) is compared, so the check holds whatever the rest of the closed form
// gives these teams (the reference teams above check that). Teams with an active accumulator hero: the
// screenshot team (its ballista kills at the lane entry, its veterans never cast), sunny_2 (one veteran) and
// sunny_2 with one and two of its rogues made veterans. Each copy counts only the kills it covers in its own
// window (by::zt IL_323C-IL_325A). Over 10 disjoint seed sets (seeds 20261028 + 12k + i, k = 0 … 9) the gain
// gap (sim − closed, read at 0.001) had mean / sd: screenshot −0.0030 / 0.0011, one veteran −0.0003 / 0.0005,
// two −0.0008 / 0.0009, three −0.0021 / 0.0017 (range −0.005 … +0.001).
/** Largest gap between the closed-form and the simulated exp the accumulators add, log10: about |mean| + 3 sd of three veterans (0.007). */
const ACCUMULATOR_TOLERANCE = 0.01
const withMastery = (team, levels, key) => ({ ...team, key, levels })
// sunny_2 with its first `count` rogues made veterans of the preset's veteran style.
function sunnyVeterans(count) {
  const team = examplePreset('sunny_2', 5000)
  const veteran = team.members.find((member) => member.heroId === 'veteran')
  const rogues = team.members.filter((member) => member.heroId === 'rogue').slice(0, count)
  return { ...team, members: team.members.map((member) => (rogues.includes(member) ? { ...member, heroId: 'veteran', style: veteran.style } : member)) }
}
const ACCUMULATOR_TEAMS = [
  withMastery(screenshotAt(5000), { ballista: 10, veteran: 10 }, 'screenshot@5000 mastery 10'),
  withMastery(sunnyVeterans(0), { veteran: 10 }, 'sunny_2@5000 one veteran, mastery 10'),
  withMastery(sunnyVeterans(1), { veteran: 10 }, 'sunny_2@5000 two veterans, mastery 10'),
  withMastery(sunnyVeterans(2), { veteran: 10 }, 'sunny_2@5000 three veterans, mastery 10'),
]
const masteredCtx = (team) => {
  const ctx = ctxOf(team)
  const heroes = Object.fromEntries(Object.entries(ctx.account.heroes).map(([id, hero]) => [id, team.levels[id] ? { ...hero, masteryLevel: team.levels[id] } : hero]))
  return { ...ctx, account: { ...ctx.account, heroes } }
}
const expOf = (team, ctx) => {
  const core = evaluateCore(team.members, ctx)
  return goalYield('exp', core.heroes, core.aggregates, teamKills(core, ctx), ctx, { info: false }).valueLog10
}
const simExp = (team, ctx) => simulateMean(team.members, ctx, { seeds: SEEDS, waves: WAVES, dt: COMPARE_DT }).yieldLog10.exp

test(`the exp the mastery accumulators add matches the simulation within ${ACCUMULATOR_TOLERANCE} log10`, async (t) => {
  for (const team of ACCUMULATOR_TEAMS) {
    const [plain, mastered] = [ctxOf(team), masteredCtx(team)]
    const closed = expOf(team, mastered) - expOf(team, plain)
    const sim = simExp(team, mastered) - simExp(team, plain)
    t.diagnostic(`${team.key}: the accumulators add closed ${show(closed)}, sim ${show(sim)}, gap ${show(sim - closed)}`)
    await t.test(`${team.key}: gap ${show(sim - closed)}`, () => {
      assert.ok(closed > 0.01, `${team.key}: the accumulators raise the exp (${closed})`)
      assert.ok(Math.abs(sim - closed) <= ACCUMULATOR_TOLERANCE, `${team.key}: gain gap ${sim - closed}`)
    })
  }
})

/** An Island Hideout gold team of the search (at most two copies of a hero), a forester commerce baron killing. */
const ISLAND_FORESTER = {
  key: 'island forester gold@5000', rank: 3139, wave: 5000, mapIndex: 0,
  members: [
    ['forester', 0, 'commerceBaron'], ['warlock', 1, 'tycoon'], ['chieftan', 2, 'tycoon'], ['chieftan', 3, 'tycoon'], ['sovereign', 4, 'tycoon'],
    ['rogue', 5, 'commander'], ['elementalist', 6, 'tycoon'], ['sovereign', 7, 'tycoon'], ['sorcerer', 8, 'tycoon'], ['paladin', 9, 'tycoon'],
  ].map(([heroId, slot, style]) => ({ heroId, slot, style })),
}

// Known gap of the closed form on bistable kill roles: the race keeps the kills with one hero, while in
// play they go back and forth between two, so the closed form pays this team too much.
test(`closed-form gold matches the simulation mean within ${YIELD_TOLERANCE} log10 on a team whose kill role switches`, {
  todo: 'bistable kill role: the race keeps the kills with one hero, play hands them back and forth (gold gap -0.11)',
}, (t) => {
  const row = compare(ISLAND_FORESTER)
  report(t, row)
  const gap = row.sim.yieldLog10.gold - row.closed.yields.gold
  assert.ok(Math.abs(gap) <= YIELD_TOLERANCE, `gold gap ${gap}`)
})

// The fastest of 30 timed runs (after one warm-up), as for evaluateTeam in team-eval-real.test.mjs: the whole
// suite runs in parallel and other programs share the machine, so a median also measures the load; the
// fastest run is the one it disturbed least.
const TIMED_RUNS = 30
const fastest = (run) => {
  run(0)
  const times = Array.from({ length: TIMED_RUNS }, (_, index) => {
    const start = performance.now()
    run(index + 1)
    return performance.now() - start
  })
  return Math.min(...times)
}

test('simulating 3 waves of a full team takes < 50 ms', LOCAL_TIMING, (t) => {
  const team = REFERENCE[0]
  const ctx = ctxOf(team)
  const ms = fastest((seed) => simulateWaves(team.members, ctx, { seed, waves: 3 }))
  t.diagnostic(`3 waves of the screenshot team at wave ${team.wave}, frame 0.05 s: fastest ${ms.toFixed(2)} ms`)
  assert.ok(ms < 50, `${ms} ms`)
})

test('a re-rank mean of a full team (8 seeds × 10 waves at 1/60 s) takes < 100 ms', LOCAL_TIMING, (t) => {
  const team = REFERENCE[0]
  const ctx = ctxOf(team)
  const ms = fastest((run) => simulateMean(team.members, ctx, { seeds: Array.from({ length: 8 }, (_, i) => 100 * run + i), waves: 10, dt: COMPARE_DT }))
  t.diagnostic(`simulateMean 8 × 10 waves of the screenshot team: fastest ${ms.toFixed(2)} ms`)
  assert.ok(ms < 100, `${ms} ms`)
})
