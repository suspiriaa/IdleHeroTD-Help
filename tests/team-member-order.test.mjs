// The order of a team's member list changes nothing: the closed form, the simulation and a compared preset
// sort the members by placement slot (goals.json killRules.killShare.memberOrder), so every order of the
// same team gives the same numbers, and the evaluation returns its members in slot order.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator, models } from './fixtures/team-eval-fixture.mjs'
import { DESERT, neutral, realCtx, simulateMean } from './fixtures/team-search-fixture.mjs'

const { simulateWaves } = await loadTsModule('src/lib/team-sim/index.ts')
const { createRng } = await loadTsModule('src/lib/rng.ts')
const { comparePresets } = await loadTsModule('src/lib/team-search/presets.ts')
const { stagePlan, STAGE_1, STAGE_2 } = await loadTsModule('src/lib/team-search/rerank.ts')
const { buildSpace } = await loadTsModule('src/lib/team-search/space.ts')

/** A Barren Desert EXP team whose kills depend on the order of shots: a ballista, marking archers, Skill Support on two. */
const TEAM = [
  ['ballista', 'industrialist'], ['archer', 'grandArcanist'], ['archer', 'grandArcanist'], ['ranger', 'grandArcanist'], ['warlord', 'grandArcanist'],
  ['necromancer', 'grandArcanist'], ['archer', 'grandArcanist'], ['archer', 'grandArcanist'], ['druid', 'grandArcanist'], ['archer', 'grandArcanist'],
].map(([heroId, style], slot) => ({ heroId, slot, style, skillSupport: slot === 5 || slot === 8, rangeSlider: slot === 1 ? 0.8 : 1 }))

function shuffled(members, seed) {
  const rng = createRng(seed)
  const out = [...members]
  for (let at = out.length - 1; at > 0; at -= 1) {
    const pick = Math.floor(rng() * (at + 1))
    ;[out[at], out[pick]] = [out[pick], out[at]]
  }
  return out
}

const ORDERS = [['reversed', [...TEAM].reverse()], ['shuffled 1', shuffled(TEAM, 1)], ['shuffled 2', shuffled(TEAM, 2)]]
const ctx = realCtx(neutral())

test('the closed form gives the same yield for any member order and returns the members in slot order', () => {
  const base = evaluator.evaluateTeam(TEAM, 'exp', ctx)
  for (const [label, order] of ORDERS) {
    const other = evaluator.evaluateTeam(order, 'exp', ctx)
    assert.deepEqual(other, base, label)
    assert.deepEqual(other.members.map((member) => member.slot), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9], `${label}: members in slot order`)
    for (const goal of ['gold', 'energy', 'dps']) {
      assert.equal(evaluator.teamResult(order, goal, ctx, { info: false }).yield.valueLog10, evaluator.teamResult(TEAM, goal, ctx, { info: false }).yield.valueLog10, `${label}: ${goal}`)
    }
  }
})

test('the simulation gives the same runs for any member order', () => {
  const options = { seeds: [3, 4, 5, 6], waves: 6, dt: 1 / 60 }
  const base = simulateMean(TEAM, ctx, options)
  const run = simulateWaves(TEAM, ctx, { seed: 9, waves: 4, dt: 1 / 60 })
  for (const [label, order] of ORDERS) {
    assert.deepEqual(simulateMean(order, ctx, options), base, label)
    assert.deepEqual(simulateWaves(order, ctx, { seed: 9, waves: 4, dt: 1 / 60 }), run, `${label}: one run`)
  }
})

test('a compared preset gives the same closed form and stage 1 in any order', () => {
  const space = buildSpace(ctx, false)
  const plans = { stage1: stagePlan(STAGE_1, 1, 1), stage2: stagePlan(STAGE_2, 1, 2) }
  const compare = (preset) => comparePresets({
    goal: 'exp', ctx, space, plans, cache: { stage1: new Map(), stage2: new Map() }, now: () => 0, times: new Map(), problems: [null],
    req: { goal: 'exp', mapIndex: DESERT, seed: 1, timeBudgetMs: 5000, ownedOnly: false, extraSeeds: [preset] },
  }).compared[0]
  const base = compare(TEAM)
  for (const [label, order] of ORDERS.slice(0, 2)) {
    const other = compare(order)
    assert.deepEqual(other.evaluation, base.evaluation, `${label}: closed form`)
    assert.deepEqual(other.stage1, base.stage1, `${label}: stage 1`)
  }
})

test('the slot order is a recorded model choice with its evidence', () => {
  const choice = models.goals.killRules.killShare.memberOrder
  assert.equal(choice.status, 'modelChoice')
  assert.match(choice.rule, /placement slot/)
  assert.match(choice.evidence, /aggregation.json activation.activeInstances.joins/)
  assert.match(choice.evidence, /cl::Update IL_0000 .* IL_0DBA-IL_0E45/)
  assert.match(choice.reason, /Unity/)
})
