// The combat style unlock table moved from a constant in team-builder.ts into game-data.json
// (combatStyleUnlockRanks). The first test is a characterization test: with the same values the engine
// recommends exactly the recorded picks for game-data.A.json (see SCENARIO_MATRIX). The move itself was
// checked against the pre-change engine's picks (forensics/baselines/engine-matrix.A.json). The combat
// style priors are an input of the engine too: when they were rebuilt from a v17 save, the picks were
// recorded again with the unchanged engine (engine-matrix.A.priors-v17.json), so the test keeps catching
// any other change to the engine. The others show the engine really reads the table from the dataset and
// still falls back to observed ranks for styles missing from it.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { SCENARIO_MATRIX, loadEngine, pickRecommendation } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'

const DATA_A = path.join(ROOT, 'forensics', 'baselines', 'game-data.A.json')
const ENGINE_MATRIX_A = path.join(ROOT, 'forensics', 'baselines', 'engine-matrix.A.priors-v17.json')
const STYLE_UNLOCKS = path.join(ROOT, 'forensics', 'combat-style-unlocks.json')
const STYLE_PRIORS = path.join(ROOT, 'src', 'data', 'combat-style-priors.json')
const hasInputs = fs.existsSync(ENGINE_MATRIX_A) && fs.existsSync(STYLE_UNLOCKS) && fs.existsSync(DATA_A)
const options = skipUnless(hasInputs ? true : null, 'requires forensics/baselines and combat-style-unlocks.json')

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

// { style: rankReq } from the asset-derived unlock list (same values the old constant held).
const legacyUnlocks = () =>
  Object.fromEntries(readJson(STYLE_UNLOCKS).unlocks.map((unlock) => [unlock.style, unlock.rankReq]))

const presetStyles = (engine, unlockRanks, effect, cap) => {
  const dataset = { ...readJson(DATA_A), combatStyleUnlockRanks: unlockRanks }
  const result = engine.selectBestRecommendation(dataset, 1500, effect, 2500, cap)
  return result.recommendationPack.recommendation.presetEntries
}

test('with the unlock table read from data the engine keeps its recorded recommendations', { ...options }, async () => {
  const engine = await loadEngine()
  const A = { ...readJson(DATA_A), combatStyleUnlockRanks: legacyUnlocks() }
  const before = readJson(ENGINE_MATRIX_A)

  const after = SCENARIO_MATRIX.map((scenario) =>
    pickRecommendation(
      engine.selectBestRecommendation(A, scenario.rank, scenario.effect, scenario.milestone, scenario.cap),
    ),
  )

  assert.equal(SCENARIO_MATRIX.length, 120)
  assert.deepEqual(after, before)
})

test('combat styles follow the unlock table of the dataset', { ...options }, async () => {
  const engine = await loadEngine()
  const legacy = legacyUnlocks()
  const allLocked = Object.fromEntries(Object.keys(legacy).map((style) => [style, Number.MAX_SAFE_INTEGER]))

  const unlocked = presetStyles(engine, legacy, 'dps', 1500).map((entry) => entry.combatStyle)
  const locked = presetStyles(engine, allLocked, 'dps', 1500).map((entry) => entry.combatStyle)

  assert.ok(unlocked.some((style) => style !== 'balanced'), 'legacy table lets heroes use their best style')
  assert.deepEqual([...new Set(locked)], ['balanced'], 'a table locking every style leaves only the default style')
})

test('a style missing from the table is gated by its observed rank', { ...options }, async () => {
  const engine = await loadEngine()
  const priors = readJson(STYLE_PRIORS)
  const dropped = ['terminator', 'commander', 'expFactory', 'archmage', 'capitalist']
  const partial = Object.fromEntries(Object.entries(legacyUnlocks()).filter(([style]) => !dropped.includes(style)))
  const observedMinRank = (heroId, style) => {
    const ranks = (priors.heroPriors[heroId]?.rankSamples ?? []).filter((sample) => sample.style === style)
    return ranks.length === 0 ? 0 : Math.min(...ranks.map((sample) => sample.rank))
  }

  let fallbackChoices = 0
  for (const cap of [1, 400, 1500]) {
    for (const effect of ['dps', 'energy']) {
      for (const { heroId, combatStyle } of presetStyles(engine, partial, effect, cap)) {
        const requiredRank = partial[combatStyle] ?? observedMinRank(heroId, combatStyle)
        assert.ok(requiredRank <= cap, `${heroId} uses ${combatStyle} (needs ${requiredRank}) above cap ${cap}`)
        if (!(combatStyle in partial)) fallbackChoices += 1
      }
    }
  }

  assert.ok(fallbackChoices > 0, 'the fallback path was exercised')
})
