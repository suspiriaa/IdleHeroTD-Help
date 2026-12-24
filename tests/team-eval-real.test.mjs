// The evaluator on the real data (src/data/game-data.json, map-data.json and the model tables), checked
// against teams of the game: the Barren Desert EXP preset of a player's screenshot (Necromancer, 3×
// Wizard, Archer, Viking, 3× Veteran, Ballista; nine Tycoon, the Viking Industrialist; slots 0 to 9 in
// that order) and the game's own example presets (analysis/game-recommended-teams.json). Each must
// score above the median of 200 random teams drawn with a seeded generator for the same goal, map and
// account: ten heroes with replacement, a combat style unlocked at the rank, a random placement.
// The account is neutral at rank 3139 and level 6000 (the example presets at their own rank). A saved
// account is evaluated at the wave of its run by default (TeamAccount.currentWave), the wave a team farms;
// a neutral account has no run, so the reference wave is chosen: 5000 and 1000, waves the screenshot
// team clears (the screenshot preset is checked at both, the example presets at 5000). The comparison
// with the old engine's pick is written to the test log, not asserted.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadEngine, loadTsModule } from '../scripts/lib/load-engine.mjs'
import { LOCAL_TIMING, ROOT } from './helpers/env.mjs'
import { context, evaluator, models, realGameData, realMapData } from './fixtures/team-eval-fixture.mjs'

const { evaluateTeam } = evaluator
const { neutralTeamAccount } = await loadTsModule('src/lib/team-account/neutral.ts')
const { placeTeam } = await loadTsModule('src/lib/placement.ts')

const RANK = 3139
const LEVEL = 6000
const WAVE = 5000
const SEED = 20261027
const RANDOM_TEAMS = 200
const BARREN_DESERT = 2
const SCREENSHOT = ['necromancer', 'wizard', 'wizard', 'wizard', 'archer', 'viking', 'veteran', 'veteran', 'veteran', 'ballista']
const screenshotTeam = SCREENSHOT.map((heroId, slot) => ({ heroId, slot, style: heroId === 'viking' ? 'industrialist' : 'tycoon' }))
/** The goal of an example preset; `battlepass` is not a goal of the evaluator. */
const GOALS = { push: 'dps', exp: 'exp', gold: 'gold', energy: 'energy' }

const neutralCtx = (rank, mapIndex, wave = WAVE) => context(realGameData, realMapData, neutralTeamAccount(rank, LEVEL, realGameData, models, wave), mapIndex)

/** mulberry32: a small seeded generator, uniform in [0, 1). */
function seeded(seed) {
  let state = seed
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function randomTeams(rank, mapIndex) {
  const random = seeded(SEED)
  const heroIds = realGameData.heroes.map((hero) => hero.id)
  const styles = Object.entries(realGameData.combatStyleUnlockRanks).filter(([, unlock]) => unlock <= rank).map(([style]) => style).sort()
  const slots = realMapData.maps.find((map) => map.index === mapIndex).placements.map((placement) => placement.num)
  return Array.from({ length: RANDOM_TEAMS }, () => {
    const order = [...slots]
    for (let i = order.length - 1; i > 0; i -= 1) {
      const j = Math.floor(random() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]]
    }
    return order.slice(0, 10).map((slot) => ({
      heroId: heroIds[Math.floor(random() * heroIds.length)], style: styles[Math.floor(random() * styles.length)], slot,
    }))
  })
}

function randomMedian(goal, rank, mapIndex, wave = WAVE) {
  const ctx = neutralCtx(rank, mapIndex, wave)
  const scores = randomTeams(rank, mapIndex).map((members) => evaluateTeam(members, goal, ctx, { factors: false }).yield.valueLog10).sort((a, b) => a - b)
  return (scores[RANDOM_TEAMS / 2 - 1] + scores[RANDOM_TEAMS / 2]) / 2
}

const show = (value) => value.toFixed(3)

test('screenshot EXP preset scores above the median of 200 seeded random teams on Barren Desert', (t) => {
  for (const wave of [WAVE, 1000]) {
    const result = evaluateTeam(screenshotTeam, 'exp', neutralCtx(RANK, BARREN_DESERT, wave)).yield
    const median = randomMedian('exp', RANK, BARREN_DESERT, wave)
    t.diagnostic(`reference wave ${wave}: screenshot exp log10 ${show(result.valueLog10)} (clears ${result.clears}, margin ${show(result.clearRatioLog10)}), random median ${show(median)}`)
    assert.equal(result.clears, true, `wave ${wave}`)
    assert.ok(result.valueLog10 > median, `wave ${wave}`)
  }
})

test('each game-recommended team scores above the median of 200 seeded random teams for its goal and map', (t) => {
  const { teams } = JSON.parse(fs.readFileSync(path.join(ROOT, 'analysis', 'game-recommended-teams.json'), 'utf8'))
  const scored = teams.filter((entry) => GOALS[entry.goal])
  assert.ok(scored.length >= 9)
  for (const entry of teams.filter((item) => !GOALS[item.goal])) t.diagnostic(`${entry.key}: goal ${entry.goal} is not an evaluator goal`)
  for (const entry of scored) {
    const goal = GOALS[entry.goal]
    const mapIndex = realMapData.maps.find((map) => map.key === entry.map).index
    const rank = entry.rank ?? 1
    const members = entry.placements.map((place) => ({
      heroId: place.heroId, slot: place.placement, style: place.style, skillSupport: place.target === 'support', rangeSlider: place.rangeSlider,
    }))
    const value = evaluateTeam(members, goal, neutralCtx(rank, mapIndex), { factors: false }).yield.valueLog10
    const median = randomMedian(goal, rank, mapIndex)
    t.diagnostic(`${entry.key} (${goal}, rank ${rank}): ${show(value)} vs random median ${show(median)}`)
    assert.ok(value > median, entry.key)
  }
})

test('screenshot EXP preset vs the old engine pick on Barren Desert (reported, not asserted)', async (t) => {
  const { selectBestRecommendation } = await loadEngine()
  const ctx = neutralCtx(RANK, BARREN_DESERT)
  const pick = selectBestRecommendation(realGameData, RANK, 'exp', LEVEL, RANK).recommendationPack.recommendation
  const map = realMapData.maps.find((entry) => entry.index === BARREN_DESERT)
  const members = new Set(pick.activeSynergyStacks?.flatMap((stack) => realGameData.synergies.find((record) => record.id === stack.synergyId)?.memberIds ?? []))
  const placed = placeTeam({ presetEntries: pick.presetEntries, map, heroes: realMapData.heroes, heroRecords: realGameData.heroes, effect: 'exp', synergyHeroIds: members })
  const styleOf = new Map(pick.presetEntries.map((entry) => [entry.heroId, entry.combatStyle ?? 'balanced']))
  const old = evaluateTeam(placed.map((hero) => ({ heroId: hero.heroId, slot: hero.num, style: styleOf.get(hero.heroId) })), 'exp', ctx)
  const screenshot = evaluateTeam(screenshotTeam, 'exp', ctx)
  const line = (label, result) => `${label}: exp log10 ${show(result.yield.valueLog10)}, clears ${result.yield.clears}; ` +
    result.factors.map((factor) => `${factor.id} ${show(factor.impactLog10)}`).join(', ')
  t.diagnostic(line('screenshot', screenshot))
  t.diagnostic(`old engine pick ${placed.map((hero) => `${hero.heroId}/${styleOf.get(hero.heroId)}@${hero.num}`).join(' ')}`)
  t.diagnostic(line('old engine pick', old))
  assert.ok(Number.isFinite(old.yield.valueLog10) && Number.isFinite(screenshot.yield.valueLog10))
})

test('evaluateTeam stays fast: fastest of 30 runs per team without factors and with them', LOCAL_TIMING, (t) => {
  const ctx = neutralCtx(RANK, BARREN_DESERT)
  const timesOf = (factors) => {
    evaluateTeam(screenshotTeam, 'exp', ctx, { factors })
    return Array.from({ length: 30 }, () => {
      const start = performance.now()
      evaluateTeam(screenshotTeam, 'exp', ctx, { factors })
      return performance.now() - start
    }).sort((a, b) => a - b)
  }
  const plain = timesOf(false)
  const full = timesOf(true)
  t.diagnostic(`per team: fastest ${plain[0].toFixed(2)} ms, median ${plain[15].toFixed(2)} ms; with factors fastest ${full[0].toFixed(2)} ms, median ${full[15].toFixed(2)} ms`)
  // Cost budgets, not accuracy tolerances. The whole suite runs in parallel and other programs share the
  // machine, so the median also measures the load: the fastest run is the one the load disturbed least.
  // - Without factors, 8 ms: the worst fastest run of five, measured 2026-12-24 (6.97 ms), times about 1.1. On
  //   this team the necromancer casts and speeds up a wizard of the race, so the cooldown buffs (skill-timing.json
  //   cooldownSpeed) add the second race pass and the replay of its skill timers (team-kills.ts): the same code
  //   without the buffs ran 5.7 ms that day. The team search pays it too: on the owner's v17.1 save (Barren
  //   Desert exp, 800 evaluations, one worker) 18 % fewer evaluations a second (100 → 82), on a neutral gold search
  //   that leaves the necromancer none.
  // - With factors, 30 ms: about twice the 15 ms budget (28.2–29.5 ms measured that day).
  assert.ok(plain[0] < 8, `${plain[0]} ms`)
  assert.ok(full[0] < 30, `${full[0]} ms`)
})
