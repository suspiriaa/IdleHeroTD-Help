// v17.1 milestone bases may be fractional (0.5, 1.5): ci::bcx keeps the base in a Single from the start
// (aggregation.json amount.milestone, base term) and rounds half up last (ci::bby), so 0.5 pays 1 and 1.5 pays 2.
import assert from 'node:assert/strict'
import test from 'node:test'
import { context, evaluator, neutralAccount, syntheticGameData, syntheticMap, team } from './fixtures/team-eval-fixture.mjs'

const { evaluateCore, milestoneAmount } = evaluator
const gameData = syntheticGameData(['militia'], [])
const ctx = context(gameData, syntheticMap([[0, 0]]), neutralAccount(gameData), 0)
const core = evaluateCore(team(['militia', 0]), ctx)
const amountOf = (base) => milestoneAmount(base, core.instances[0], core.aggregates, ctx)

test('a fractional milestone base is a float32 amount rounded half up after every factor', () => {
  assert.equal(amountOf(0.5), 1)
  assert.equal(amountOf(1.5), 2)
  assert.equal(amountOf(0.4), 0)
  // whole bases keep their value, as in v17.02
  assert.equal(amountOf(25), 25)
})
