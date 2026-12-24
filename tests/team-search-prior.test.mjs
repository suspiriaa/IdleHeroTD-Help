// Teams an earlier answer found, given back as starting points (the request's priorSeeds): the screen
// hands the shown team to the next search of the same goal and map, so a quick search after a change of
// the rank, the level or the farm wave starts where the last one ended. They are starts only: never
// compared, and a team the context cannot read is left out.
import assert from 'node:assert/strict'
import test from 'node:test'
import { PLANT_PRESET, plantedModel, search } from './fixtures/team-search-fixture.mjs'

const { searchTeam } = search

const request = (extra = {}) => ({ goal: 'dps', mapIndex: 0, seed: 9, timeBudgetMs: 60000, ownedOnly: false, ...extra })
const plain = ({ heroId, slot, style, skillSupport, rangeSlider }) => ({ heroId, slot, style, skillSupport, rangeSlider })

test('a prior team is a start of its own, and is not compared', () => {
  const ctx = plantedModel()
  const result = searchTeam(request({ maxEvaluations: 5, priorSeeds: [PLANT_PRESET] }), ctx)
  const prior = result.starts.filter((start) => start.source === 'prior')
  assert.deepEqual(prior.map((start) => start.label), ['prior-1'])
  assert.deepEqual(prior[0].members.map(({ heroId, slot, style }) => ({ heroId, slot, style })), PLANT_PRESET)
  assert.deepEqual(result.compared, [], 'only the presets are compared')
})

test('a short search from the team a long one found ends no worse than that team', () => {
  const ctx = plantedModel()
  const long = searchTeam(request({ maxEvaluations: 400 }), ctx)
  const short = searchTeam(request({ seed: 10, maxEvaluations: 1 }), ctx)
  const carried = searchTeam(request({ seed: 10, maxEvaluations: 1, priorSeeds: [long.best.members.map(plain)] }), ctx)
  assert.ok(long.best.yield.valueLog10 > short.best.yield.valueLog10, 'the short search alone does not reach the long one')
  assert.equal(carried.best.yield.valueLog10, long.best.yield.valueLog10)
})

test('a prior team the context cannot read is left out without an error; a list that is not one is refused', () => {
  const ctx = plantedModel()
  const twoOnOne = [{ heroId: 'militia', slot: 0, style: 'attacker' }, { heroId: 'viking', slot: 0, style: 'attacker' }]
  const unknown = [{ heroId: 'nobody', slot: 0, style: 'attacker' }]
  const result = searchTeam(request({ maxEvaluations: 5, priorSeeds: [twoOnOne, unknown, PLANT_PRESET] }), ctx)
  assert.deepEqual(result.starts.filter((start) => start.source === 'prior').map((start) => start.label), ['prior-3'])
  assert.throws(() => searchTeam(request({ maxEvaluations: 5, priorSeeds: 'last team' }), ctx), /priorSeeds/)
})

test('the same request with the same prior teams gives the same result', () => {
  const ctx = plantedModel()
  const req = request({ goal: 'dps', maxEvaluations: 30, priorSeeds: [PLANT_PRESET] })
  const strip = (result) => JSON.stringify({ ...result, stats: { ...result.stats, timings: null } })
  assert.equal(strip(searchTeam(req, ctx)), strip(searchTeam(req, ctx)))
})
