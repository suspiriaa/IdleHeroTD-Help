// Synergy and milestone amounts and the range terms of the evaluator with literal anchors: the team
// milestone multiplier of grandMaster and the owner multiplier of annihilator on milestones, the owner
// style factor of terminator on synergies, the map perk of each synergy slot range, and the range
// slider, challenge flags, placement slot and map perk (with its rounding and bonus) in the range sum.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  HIGH_RANK, context, evaluator, models, neutralAccount, synergy, syntheticGameData, syntheticMap, team, withFlags, withLevels,
} from './fixtures/team-eval-fixture.mjs'

const { activeSynergies, evaluateCore, teamBase } = evaluator

const MAP = syntheticMap([[0, 0], [1, 0], [0, 1], [1, 1], [0, -1], [10, 0], [4, 0], [3.6, 0], [0, -2], [-1, 0]])

test('milestone amounts: grandMaster × 1.1 for the team, annihilator × 1.25 for its own', () => {
  // viking at level 3000: its damage_personal milestone has base 125.
  const gameData = syntheticGameData(['viking'], [], { keepMilestones: true })
  const ctx = context(gameData, MAP, neutralAccount(gameData, HIGH_RANK, 3000))
  const solo = (style) => teamBase(team(['viking', 0, style]), ctx).aggregates.personal[0].milestoneDamageSolo
  // 125 × 1.1f = 137.5 → 138 → 1 + 0.01f × 138 = 2.380000114440918.
  assert.equal(solo('grandMaster'), 2.380000114440918)
  // 125 × 1.25 = 156.25 → 156 → 2.559999942779541.
  assert.equal(solo('annihilator'), 2.559999942779541)
  // balanced: 125 → 2.25.
  assert.equal(solo('balanced'), 2.25)
})

test('synergy amount: the terminator owner × 1.15f lands on 57.5 (58), where double gives 57.49999 (57)', () => {
  assert.deepEqual(models.aggregation.amount.arithmetic.example, {
    ...models.aggregation.amount.arithmetic.example, base: 50, factor: 1.15, amount: 58, doubleAmount: 57,
  })
  const gameData = syntheticGameData(['militia', 'viking'], [synergy('militia', 1, ['viking'], 'damage_global', 50)])
  const ctx = context(gameData, MAP, neutralAccount(gameData))
  assert.equal(activeSynergies(team(['militia', 0, 'terminator'], ['viking', 1]), ctx)[0].amount, 58)
  assert.equal(activeSynergies(team(['militia', 0], ['viking', 1]), ctx)[0].amount, 50)
})

test('the map perk of a synergy amount follows the synergy slot', () => {
  const owned = [1, 5, 9].map((slot) => synergy('militia', slot, ['viking'], 'damage_global', 100))
  const gameData = syntheticGameData(['militia', 'viking'], owned)
  // On map 0 with map1_synergy12 and map1_synergy34 at level 0 (25 % and 20 %) and a map 1 perk equipped.
  const account = {
    ...neutralAccount(gameData),
    mapPerkLevels: { map1_synergy12: 0, map1_synergy34: 0, map2_synergy56: 0 },
    mapPerksEquipped: { 0: ['map1_synergy12', 'map1_synergy34'], 1: ['map2_synergy56'] },
  }
  const amounts = activeSynergies(team(['militia', 0], ['viking', 1]), context(gameData, MAP, account)).map((entry) => entry.amount)
  assert.deepEqual(amounts, [125, 120, 100])
})

test('range terms: rangeSlider, the challenge flags, the placement slot', () => {
  const gameData = syntheticGameData(['militia'], [])
  const base = neutralAccount(gameData)
  const rangeOf = (account, members = team(['militia', 0])) => evaluateCore(members, context(gameData, MAP, account)).heroes[0].rangeWorld
  // militia: 4 × 0.9f = 3.5999999046325684.
  assert.equal(rangeOf(base), 3.5999999046325684)
  assert.equal(rangeOf(base, team(['militia', 0, 'balanced', { rangeSlider: 0.5 }])), 1.7999999523162842)
  // bgChal_noPerksSpellsSkills_wave50k + 0.25 and bgChalHighestWaveMap3b + 0.1: × 1.35.
  const flags = withFlags(base, { bgChal_noPerksSpellsSkills_wave50k: true, bgChalHighestWaveMap3b: true })
  assert.equal(rangeOf(flags), 4.860000133514404)
  // A range slot bonus at level 2 (5 × 2 = 10 %) from best wave 25000: × 1.1.
  const slots = { ...base, bestWave: 25000, placementSlots: { 0: [{ bonus: 'range', level: 2 }] } }
  assert.equal(rangeOf(slots), 3.9600000381469727)
  assert.equal(rangeOf({ ...slots, bestWave: 24999 }), 3.5999999046325684)
})

test('a map perk value is round((base + stat × L) × mapPerkBonus)', () => {
  const gameData = syntheticGameData(['militia'], [])
  // ultimusMapPerks 5: mapPerkBonus = 1 + 0.02f × 5 = 1.1f; map1_range level 1: (20 + 2) × 1.1 = 24.2 → 24.
  const account = {
    ...withLevels(neutralAccount(gameData), { ultimusMapPerks: 5 }),
    mapPerkLevels: { map1_range: 1 },
    mapPerksEquipped: { 0: ['map1_range'] },
  }
  // range × (1 + 0.01f × 24) = 4.4639997482299805.
  assert.equal(evaluateCore(team(['militia', 0]), context(gameData, MAP, account)).heroes[0].rangeWorld, 4.4639997482299805)
})
