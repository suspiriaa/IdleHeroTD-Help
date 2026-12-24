// Presets that use a targeting setting the model leaves out (no skills, skills on bosses only, focus on
// bosses: team-account otherTargeting): they stay starting points, but the comparison never shows one,
// so the best preset by stage 1 is taken among the others and a flagged preset plays no stage.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator } from './fixtures/team-eval-fixture.mjs'
import { DESERT, neutral, PLANT_PRESET, plantedModel, realCtx, SCREENSHOT, search } from './fixtures/team-search-fixture.mjs'

const { searchTeam } = search
const { stagePlan, STAGE_1, STAGE_2 } = await loadTsModule('src/lib/team-search/rerank.ts')
const { comparePresets } = await loadTsModule('src/lib/team-search/presets.ts')
const { buildSpace, genomeKey, toGenome } = await loadTsModule('src/lib/team-search/space.ts')

/** A weaker preset of the planted model than PLANT_PRESET: one scout. */
const LONE_SCOUT = [{ heroId: 'scout', slot: 2, style: 'balanced' }]

test('the shown preset is the best one without an unmodelled targeting setting, however high a flagged one scores', () => {
  const ctx = plantedModel()
  const req = { goal: 'dps', mapIndex: 0, seed: 3, timeBudgetMs: 60000, maxEvaluations: 20, ownedOnly: false, extraSeeds: [PLANT_PRESET, LONE_SCOUT], extraSeedOtherTargeting: [true, false] }
  const [flagged, plain] = searchTeam(req, ctx).compared
  assert.ok(flagged.evaluation.yield.valueLog10 > plain.evaluation.yield.valueLog10, 'the flagged preset scores higher by the closed form')
  assert.equal(flagged.otherTargeting, true)
  assert.equal(flagged.stage2, undefined, 'the flagged preset is not the one the comparison shows')
  assert.ok(plain.stage2, 'the best preset without such a setting is')
  assert.equal(plain.otherTargeting, undefined)
})

test('a flagged preset plays no stage: its scores are the closed form, and with no other preset nothing gets stage 2', () => {
  const ctx = realCtx(neutral())
  const space = buildSpace(ctx, false)
  const cache = { stage1: new Map(), stage2: new Map() }
  const plans = { stage1: stagePlan(STAGE_1, 1, 1), stage2: stagePlan(STAGE_2, 1, 2) }
  const req = { goal: 'exp', mapIndex: DESERT, seed: 1, timeBudgetMs: 5000, ownedOnly: false, extraSeeds: [SCREENSHOT], extraSeedOtherTargeting: [true] }
  const { compared } = comparePresets({ goal: 'exp', ctx, space, plans, cache, now: () => 0, req, problems: [null], times: new Map() })
  const value = evaluator.evaluateTeam(SCREENSHOT, 'exp', ctx, { factors: false }).yield.valueLog10
  assert.equal(compared[0].stage1.runs, 0)
  assert.equal(compared[0].simYieldLog10, value)
  assert.equal(compared[0].stage2, undefined)
  assert.equal(cache.stage1.has(genomeKey(toGenome(SCREENSHOT, space))), false, 'no stage-1 run was played')
  assert.equal(cache.stage2.size, 0)
})

test('the targeting flags must be a list of true or false', () => {
  const ctx = plantedModel()
  const req = { goal: 'dps', mapIndex: 0, seed: 3, timeBudgetMs: 60000, maxEvaluations: 5, ownedOnly: false, extraSeeds: [PLANT_PRESET] }
  assert.throws(() => searchTeam({ ...req, extraSeedOtherTargeting: 'yes' }, ctx), /extraSeedOtherTargeting/)
  assert.throws(() => searchTeam({ ...req, extraSeedOtherTargeting: [1] }, ctx), /extraSeedOtherTargeting/)
})
