// A team whose aggregates leave the float32 range (overflow.ts). The game keeps cq.synergyUltraGoldAmountAll
// as a C# float (cq.cs:240) and multiplies it by 1 + 0.01 × amount for each owner instance of an active
// synergy (cq::bmn IL_018B-IL_019F, ldfld/stfld System.Single), so two owners of a made-up synergy of
// amount 1e38 give (1 + 1e36)² ≈ 1e72, past the float32 maximum 3.4e38: +Infinity. Such a team breaks the
// game's numbers; it gets no valid yield for any goal, names the field, and its factors say why.
import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluator, synergy, syntheticGameData, team } from './fixtures/team-eval-fixture.mjs'
import { STRONG, laneMap, toyContext } from './fixtures/team-eval-goals-fixture.mjs'

const { LOG10_ZERO, evaluateCore, evaluateTeam, goalYield, teamResult } = evaluator

const gameData = syntheticGameData(['militia', 'viking'], [synergy('militia', 1, ['viking'], 'goldUltraAmount_global', 1e38)])
// One lane; slots 0 (0, 1), 1 (1, 1) and 2 (0, 2) stand within each other's ranges, so every militia owns
// an active copy with the viking.
const ctx = toyContext(gameData, laneMap([[0, 1], [1, 1], [0, 2]], [[[0, 0], [20, 0]]]))
const one = team(['militia', 0, 'balanced', STRONG], ['viking', 1])
const two = [...one, ...team(['militia', 2, 'balanced', STRONG])]

test('overflow: one owner stays inside float32 and yields as usual', () => {
  const value = evaluateCore(one, ctx).aggregates.global.synergyUltraGoldAmountAll
  assert.ok(Number.isFinite(value) && value > 1e35, String(value))
  const result = teamResult(one, 'gold', ctx, { info: false })
  assert.equal(result.yield.overflow, undefined)
  assert.ok(result.kills !== null && result.yield.valueLog10 > LOG10_ZERO)
})

test('overflow: two owners overflow the aggregate, and the team has no valid yield for any goal', () => {
  assert.equal(evaluateCore(two, ctx).aggregates.global.synergyUltraGoldAmountAll, Infinity)
  for (const goal of ['gold', 'exp', 'energy', 'dps']) {
    const result = teamResult(two, goal, ctx, { info: false })
    assert.equal(result.kills, null, goal)
    assert.equal(result.yield.valueLog10, LOG10_ZERO, goal)
    assert.equal(result.yield.clears, false, goal)
    assert.deepEqual(result.yield.overflow, ['synergyUltraGoldAmountAll'], goal)
  }
  const evaluation = evaluateTeam(two, 'gold', ctx)
  assert.deepEqual(evaluation.factors, [{ id: 'overflow', params: { fields: 'synergyUltraGoldAmountAll' }, impactLog10: 0 }])
  // The wave simulation pays its played kills through goalYield with kills of its own: the guard is there
  // too, before any kill is read.
  const core = evaluateCore(two, ctx)
  const played = { heroes: core.heroes, aggregates: core.aggregates }
  assert.deepEqual(goalYield('gold', core.heroes, core.aggregates, played, ctx).overflow, ['synergyUltraGoldAmountAll'])
})

test('overflow: a personal aggregate that overflows is flagged with its slot', () => {
  // Two made-up synergies of the same personal effect on one owner: its own cl.synergyGoldUltraAmountSolo is
  // multiplied by (1 + 1e36) twice, past the float32 maximum.
  const owned = [1, 2].map((slot) => synergy('militia', slot, ['viking'], 'goldUltraAmount_personal', 1e38))
  const personal = toyContext(syntheticGameData(['militia', 'viking'], owned), laneMap([[0, 1], [1, 1]], [[[0, 0], [20, 0]]]))
  const result = teamResult(one, 'gold', personal, { info: false })
  assert.deepEqual(result.yield.overflow, ['synergyGoldUltraAmountSolo@0'])
  assert.equal(result.yield.valueLog10, LOG10_ZERO)
})
