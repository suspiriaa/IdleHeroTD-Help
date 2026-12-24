// The rank gate of the hero attributes in v17.1 (hero-attributes.json gateRule): an attribute counts from
// the rank its rank panel cell asks for, and for an ascended hero type (ascension level above 0) at any rank.
import assert from 'node:assert/strict'
import test from 'node:test'
import { context, evaluator, neutralAccount, syntheticGameData, syntheticMap, team, withAttribute, withHero } from './fixtures/team-eval-fixture.mjs'

const { evaluateCore } = evaluator
const MAP = syntheticMap([[0, 0]])
const gameData = syntheticGameData(['militia'], [])

// rankSuperCritChance: + L points of super crit chance, gated at rank 100 (cl::blc IL_0029).
const superChance = (rank, ascensionLevel) => {
  const account = withHero(withAttribute(neutralAccount(gameData, rank), 'militia', 'rankSuperCritChance', 12), 'militia', { ascensionLevel })
  return evaluateCore(team(['militia', 0]), context(gameData, MAP, account)).heroes[0].crit.superChance
}

test('below the rank its cell asks for, an attribute counts only for an ascended hero type', () => {
  assert.equal(superChance(50, 0), 0)
  assert.equal(superChance(50, 1), 12)
})

test('from that rank it counts whether or not the hero type ascended', () => {
  assert.equal(superChance(100, 0), 12)
  assert.equal(superChance(100, 2), 12)
})
