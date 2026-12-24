// The team of a search on the map: one pin per member on its placement slot with its settings and share
// of the kills, a strip that shows copies with the same style and settings once, and one card per active
// synergy with its owner and the number of owner copies that activate it. Real game and map data.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator, realGameData, realMapData } from './fixtures/team-eval-fixture.mjs'
import { DESERT, neutral, realCtx, SCREENSHOT } from './fixtures/team-search-fixture.mjs'

const { buildResultView, teamNamesOf } = await loadTsModule('src/components/team/result-view.ts')

const desert = realMapData.maps.find((map) => map.index === DESERT)
const pxOf = (slot) => desert.placements.find((placement) => placement.num === slot).px
const archerSynergy = realGameData.ownedSynergies.find((record) => record.ownerHeroId === 'archer' && record.effectName.startsWith('exp'))
const otherSynergy = realGameData.ownedSynergies.find((record) => record.ownerHeroId === 'druid')

const TEAM = {
  members: [
    { heroId: 'archer', slot: 3, style: 'tycoon' },
    { heroId: 'druid', slot: 0, style: 'balanced', rangeSlider: 0.5 },
    { heroId: 'archer', slot: 1, style: 'tycoon' },
    { heroId: 'archer', slot: 5, style: 'tycoon', skillSupport: true },
  ],
  yield: {
    perHero: [
      { slot: 3, heroId: 'archer', shareOfKills: 0.5, contributionLog10: 1 },
      { slot: 0, heroId: 'druid', shareOfKills: 0.1, contributionLog10: 1 },
      { slot: 1, heroId: 'archer', shareOfKills: 0.4, contributionLog10: 1 },
      { slot: 5, heroId: 'archer', shareOfKills: 0, contributionLog10: 1 },
    ],
  },
  activeSynergies: [
    { synergyId: otherSynergy.id, ownerSlot: 0, ownerHeroId: 'druid', synergySlot: otherSynergy.slot, effectName: otherSynergy.effectName, scope: otherSynergy.scope, amount: 7 },
    { synergyId: archerSynergy.id, ownerSlot: 3, ownerHeroId: 'archer', synergySlot: archerSynergy.slot, effectName: archerSynergy.effectName, scope: archerSynergy.scope, amount: 40 },
    { synergyId: archerSynergy.id, ownerSlot: 1, ownerHeroId: 'archer', synergySlot: archerSynergy.slot, effectName: archerSynergy.effectName, scope: archerSynergy.scope, amount: 40 },
  ],
}

const view = (team = TEAM, goal = 'exp') => buildResultView({ team, goal, gameData: realGameData, mapData: realMapData, mapIndex: DESERT })

test('one pin per member on its slot of the map, in slot order, with its settings and share of kills', () => {
  const { pins } = view()
  assert.deepEqual(pins.map((pin) => pin.slot), [0, 1, 3, 5])
  assert.deepEqual(pins.map((pin) => pin.px), [pxOf(0), pxOf(1), pxOf(3), pxOf(5)])
  assert.deepEqual(pins[0], {
    stripKey: 'druid|balanced|false|0.5', heroId: 'druid', name: 'Druid', head: realMapData.heroes.druid.head, slot: 0, px: pxOf(0), style: 'balanced', skillSupport: false, rangeSlider: 0.5, shareOfKills: 0.1,
  })
  assert.equal(pins[1].rangeSlider, 1, 'no range setting is the full range')
  assert.equal(pins[3].skillSupport, true)
})

test('copies with the same style and settings share one strip entry with their count', () => {
  const { strip } = view()
  assert.deepEqual(strip.map((entry) => [entry.heroId, entry.count, entry.skillSupport, entry.rangeSlider]), [
    ['druid', 1, false, 0.5],
    ['archer', 2, false, 1],
    ['archer', 1, true, 1],
  ])
  assert.equal(new Set(strip.map((entry) => entry.key)).size, strip.length)
  assert.deepEqual(new Set(view().pins.map((pin) => pin.stripKey)), new Set(strip.map((entry) => entry.key)))
})

test('a synergy card names its owner and counts the owner copies that activate it', () => {
  const { synergies } = view()
  assert.equal(synergies.length, 2)
  const [first, second] = synergies
  assert.equal(first.id, archerSynergy.id)
  assert.equal(first.ownerId, 'archer')
  assert.equal(first.count, 2)
  assert.equal(first.amount, 40)
  assert.deepEqual(first.heroIds, archerSynergy.memberHeroIds)
  assert.equal(first.heads.length, archerSynergy.memberHeroIds.length)
  assert.equal(first.effectKey, 'exp')
  assert.equal(second.ownerId, 'druid')
  assert.equal(second.count, 1)
})

test('a synergy takes the goal as its card colour only when it serves the goal', () => {
  const card = view(TEAM, 'gold').synergies.find((entry) => entry.id === archerSynergy.id)
  assert.notEqual(card.effectKey, 'gold')
})

test('a synergy or a slot the data lacks is an explicit error', () => {
  const badSynergy = { ...TEAM, activeSynergies: [{ ...TEAM.activeSynergies[0], synergyId: 'nosuch:1:x' }] }
  assert.throws(() => view(badSynergy), /nosuch:1:x/)
  const badSlot = { ...TEAM, members: [{ heroId: 'archer', slot: 99, style: 'tycoon' }] }
  assert.throws(() => view(badSlot), /placement 99/)
})

test('the view of a real evaluation has ten pins and a card for every active synergy', () => {
  const evaluation = evaluator.evaluateTeam(SCREENSHOT, 'exp', realCtx(neutral()), { factors: false })
  const result = view(evaluation)
  assert.equal(result.pins.length, 10)
  assert.equal(result.strip.reduce((sum, entry) => sum + entry.count, 0), 10)
  assert.equal(result.synergies.reduce((sum, card) => sum + card.count, 0), evaluation.activeSynergies.length)
})

test('the names look up heroes, synergy owners and effects in the game data', () => {
  const names = teamNamesOf(realGameData)
  assert.equal(names.hero('archer'), 'Archer')
  assert.equal(names.hero('nosuch'), null)
  assert.equal(names.synergyOwner(archerSynergy.id), 'archer')
  assert.equal(names.synergyOwner('nosuch'), null)
  assert.deepEqual(names.effect('damage_global'), { label: 'Damage (global)', token: 'damage', tag: 'dps' })
  assert.equal(names.effect('nosuch'), null)
})

test('the view does not change its inputs', () => {
  const before = JSON.stringify(TEAM)
  view()
  assert.equal(JSON.stringify(TEAM), before)
})
