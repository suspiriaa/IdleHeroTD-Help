// View model of a recommended team (pins on the map picture, team strip, synergy cards) and the TR/EN dictionary.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadEngine, loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT } from './helpers/env.mjs'

const { selectBestRecommendation } = await loadEngine()
const { buildTeamView } = await loadTsModule('src/lib/team-view.ts')
const { placeTeam } = await loadTsModule('src/lib/placement.ts')
const { MESSAGE_KEYS, detectLang, t } = await loadTsModule('src/i18n.ts')

const readJson = (...segments) => JSON.parse(fs.readFileSync(path.join(ROOT, ...segments), 'utf8'))
const dataset = readJson('src', 'data', 'game-data.json')
const mapData = readJson('src', 'data', 'map-data.json')

const RANK = 250
const MILESTONE = 2500
const EFFECT = 'energy'
const MAP_INDEX = 0

const recommend = (effect = EFFECT, rank = RANK) =>
  selectBestRecommendation(dataset, rank, effect, MILESTONE, rank)

const viewOf = (overrides = {}) =>
  buildTeamView({
    recommendation: recommend(),
    dataset,
    mapData,
    mapIndex: MAP_INDEX,
    effect: EFFECT,
    ...overrides,
  })

const presetOf = (recommendation) => recommendation.recommendationPack.recommendation.presetEntries
const stacksOf = (recommendation) => recommendation.recommendationPack.recommendation.activeSynergyStacks

const totalCopies = (entries) => entries.reduce((sum, entry) => sum + entry.count, 0)

// Copy of the map data in which one hero has lost its head picture (the range stays).
const withoutHead = (heroId) => ({
  ...mapData,
  heroes: { ...mapData.heroes, [heroId]: { ...mapData.heroes[heroId], head: '' } },
})

// Copy of the dataset in which the given synergy carries other tags.
const withTags = (synergyId, tags) => ({
  ...dataset,
  synergies: dataset.synergies.map((synergy) => (synergy.id === synergyId ? { ...synergy, tags } : synergy)),
})

test('a recommendation becomes a team view with one pin per hero copy', () => {
  const recommendation = recommend()
  const view = viewOf({ recommendation })

  assert.equal(view.kind, 'team')
  assert.equal(view.pins.length, totalCopies(presetOf(recommendation)))
  assert.equal(view.pins.length, view.strip.reduce((sum, entry) => sum + entry.count, 0))
  assert.deepEqual(view.totals, { effect: EFFECT, synergyCount: view.synergies.length })
})

test('pins stand on distinct placements of the chosen map', () => {
  const view = viewOf()
  const map = mapData.maps[MAP_INDEX]

  for (const pin of view.pins) {
    assert.ok(pin.px.x >= 0 && pin.px.x <= map.size.w, `${pin.heroId} x=${pin.px.x} is outside the map`)
    assert.ok(pin.px.y >= 0 && pin.px.y <= map.size.h, `${pin.heroId} y=${pin.px.y} is outside the map`)
  }
  const spots = new Set(view.pins.map((pin) => `${pin.px.x},${pin.px.y}`))
  assert.equal(spots.size, view.pins.length)
  const mapSpots = new Set(map.placements.map((placement) => `${placement.px.x},${placement.px.y}`))
  for (const spot of spots) assert.ok(mapSpots.has(spot), `${spot} is not a placement of the map`)
})

test('pins and strip follow the order of the engine preset', () => {
  const recommendation = recommend()
  const view = viewOf({ recommendation })
  const preset = presetOf(recommendation)

  assert.deepEqual(
    view.strip.map(({ heroId, count }) => ({ heroId, count })),
    preset.map(({ heroId, count }) => ({ heroId, count })),
  )
  const expectedPinHeroes = preset.flatMap(({ heroId, count }) => Array.from({ length: count }, () => heroId))
  assert.deepEqual(view.pins.map((pin) => pin.heroId), expectedPinHeroes)
})

test('strip entries carry name, head path, count and combat style of the preset entry', () => {
  const recommendation = recommend()
  const view = viewOf({ recommendation })

  presetOf(recommendation).forEach((entry, index) => {
    const stripEntry = view.strip[index]
    assert.equal(stripEntry.name, entry.heroName)
    assert.equal(stripEntry.head, mapData.heroes[entry.heroId].head)
    assert.equal(stripEntry.count, entry.count)
    assert.equal(stripEntry.style, entry.combatStyle)
  })
  for (const pin of view.pins) {
    const entry = presetOf(recommendation).find((candidate) => candidate.heroId === pin.heroId)
    assert.equal(pin.name, entry.heroName)
    assert.equal(pin.head, mapData.heroes[pin.heroId].head)
    assert.equal(pin.style, entry.combatStyle)
  }
})

test('every pin explains itself with a whole-number coverage percentage', () => {
  const view = viewOf()

  for (const pin of view.pins) {
    assert.equal(pin.reasonKey, 'coverage')
    assert.ok(Number.isInteger(pin.coveragePct), `${pin.heroId}: ${pin.coveragePct}`)
    assert.ok(pin.coveragePct >= 0 && pin.coveragePct <= 100, `${pin.heroId}: ${pin.coveragePct}`)
  }
  assert.ok(view.pins.some((pin) => pin.coveragePct > 0))
})

test('pins match the placement engine for the recommended team', () => {
  const recommendation = recommend()
  const view = viewOf({ recommendation })
  const map = mapData.maps[MAP_INDEX]

  const goalHeroIds = new Set(
    stacksOf(recommendation)
      .map((stack) => dataset.synergies.find((synergy) => synergy.id === stack.synergyId))
      .filter((synergy) => synergy.tags.includes(EFFECT))
      .flatMap((synergy) => synergy.memberIds),
  )
  assert.ok(goalHeroIds.size > 0)

  const placed = placeTeam({
    presetEntries: presetOf(recommendation),
    map,
    heroes: mapData.heroes,
    heroRecords: dataset.heroes,
    effect: EFFECT,
    synergyHeroIds: goalHeroIds,
  })
  const pxOfNum = new Map(map.placements.map((placement) => [placement.num, placement.px]))
  const placedByHero = new Map()
  for (const { heroId, num, coverage } of placed) {
    placedByHero.set(heroId, [...(placedByHero.get(heroId) ?? []), { px: pxOfNum.get(num), coverage }])
  }

  const seen = new Map()
  for (const pin of view.pins) {
    const copy = seen.get(pin.heroId) ?? 0
    seen.set(pin.heroId, copy + 1)
    const expected = placedByHero.get(pin.heroId)[copy]
    assert.deepEqual(pin.px, expected.px, `${pin.heroId} #${copy}`)
    assert.equal(pin.coveragePct, Math.round(expected.coverage * 100))
  }
})

// Three heroes on map 0 whose spots change with the economy discount for synergy members.
const TRIO = ['militia', 'viking', 'assassin']
const TRIO_SYNERGY_ID = 'test_global::assassin+viking'

const trioCase = (tags) => {
  const synergy = {
    id: TRIO_SYNERGY_ID,
    effectName: 'test_global',
    effectToken: 'test',
    effectFamily: EFFECT,
    effectLabel: 'Test (global)',
    tags,
    scope: 'global',
    slot: 1,
    requiredRank: 1,
    baseAmount: 5,
    memberIds: ['viking', 'assassin'],
    memberNames: ['Viking', 'Assassin'],
    memberCount: 2,
  }
  const presetEntries = TRIO.map((heroId) => ({ heroId, heroName: heroId, count: 1 }))
  const stack = {
    synergyId: synergy.id,
    effectLabel: synergy.effectLabel,
    scope: synergy.scope,
    requiredRank: 1,
    memberNames: synergy.memberNames,
    baseAmount: synergy.baseAmount,
    count: 1,
  }
  return {
    recommendation: {
      targetSynergy: synergy,
      recommendationPack: { recommendation: { presetEntries, activeSynergyStacks: [stack] } },
    },
    dataset: { ...dataset, synergies: [...dataset.synergies, synergy] },
    presetEntries,
  }
}

const pinsByHero = (view) => Object.fromEntries(view.pins.map((pin) => [pin.heroId, pin.px]))

const trioPlacement = (presetEntries, synergyHeroIds) => {
  const map = mapData.maps[MAP_INDEX]
  const pxOfNum = new Map(map.placements.map((placement) => [placement.num, placement.px]))
  const placed = placeTeam({
    presetEntries,
    map,
    heroes: mapData.heroes,
    heroRecords: dataset.heroes,
    effect: EFFECT,
    synergyHeroIds: new Set(synergyHeroIds),
  })
  return Object.fromEntries(placed.map(({ heroId, num }) => [heroId, pxOfNum.get(num)]))
}

test('members of a synergy that serves the goal are placed with the economy discount', () => {
  const { recommendation, dataset: custom, presetEntries } = trioCase([EFFECT])
  const view = viewOf({ recommendation, dataset: custom })

  const discounted = trioPlacement(presetEntries, ['viking', 'assassin'])
  assert.notDeepEqual(discounted, trioPlacement(presetEntries, []), 'the case must depend on the discount')
  assert.deepEqual(pinsByHero(view), discounted)
})

test('members of a synergy that serves another goal get no economy discount', () => {
  const { recommendation, dataset: custom, presetEntries } = trioCase(['gold'])
  const view = viewOf({ recommendation, dataset: custom })

  assert.deepEqual(pinsByHero(view), trioPlacement(presetEntries, []))
})

test('synergy cards come from the active synergy stacks of the recommendation', () => {
  const recommendation = recommend()
  const view = viewOf({ recommendation })
  const stacks = stacksOf(recommendation)
  const stripHeroIds = new Set(view.strip.map((entry) => entry.heroId))

  assert.ok(view.synergies.length >= 1)
  assert.equal(view.synergies.length, stacks.length)
  view.synergies.forEach((card, index) => {
    const stack = stacks[index]
    const record = dataset.synergies.find((synergy) => synergy.id === stack.synergyId)
    assert.equal(card.id, stack.synergyId)
    assert.deepEqual(card.heroIds, record.memberIds)
    assert.deepEqual(card.heads, record.memberIds.map((heroId) => mapData.heroes[heroId].head))
    assert.equal(card.amount, stack.baseAmount)
    assert.equal(card.count, stack.count)
    assert.equal(card.scope, stack.scope)
    assert.equal(card.label, stack.effectLabel)
    assert.equal(card.effectToken, record.effectToken)
    for (const heroId of card.heroIds) assert.ok(stripHeroIds.has(heroId), `${card.id}: ${heroId} is not in the strip`)
  })
})

test('a synergy card takes the goal as effect key when its tags include it, else its first tag', () => {
  const view = viewOf()
  const keyOf = (id) => view.synergies.find((card) => card.id === id).effectKey

  assert.equal(keyOf('energyUltraAmount_global::druid+witch'), 'energy')
  assert.equal(keyOf('damage_global::ballista+ranger+witch'), 'dps')
  // Tags [dps, skill] and the goal is energy: the first tag wins.
  assert.equal(keyOf('skillPower_global::ballista+ranger+witch'), 'dps')
  assert.equal(keyOf('killGold_global::ranger+wizard'), 'gold')
})

test('the goal wins over an earlier tag and an untagged synergy is utility', () => {
  const recommendation = recommend()
  const id = 'energyUltraAmount_global::druid+witch'

  const goalSecond = viewOf({ recommendation, dataset: withTags(id, ['gold', 'energy']) })
  assert.equal(goalSecond.synergies.find((card) => card.id === id).effectKey, 'energy')

  const untagged = viewOf({ recommendation, dataset: withTags(id, []) })
  assert.equal(untagged.synergies.find((card) => card.id === id).effectKey, 'utility')
})

test('a synergy without a known amount keeps amount null', () => {
  const recommendation = recommend()
  const id = 'energyUltraAmount_global::druid+witch'
  const nulled = structuredClone(recommendation)
  const stack = stacksOf(nulled).find((candidate) => candidate.synergyId === id)
  stack.baseAmount = null

  const view = viewOf({ recommendation: nulled })
  assert.equal(view.synergies.find((card) => card.id === id).amount, null)
})

test('no recommendation gives the empty view', () => {
  assert.deepEqual(viewOf({ recommendation: null }), { kind: 'empty', reasonKey: 'noRecommendation' })
})

test('the engine finds nothing for energy at rank 1, which is the empty view', () => {
  const recommendation = recommend('energy', 1)
  assert.equal(recommendation, null)
  assert.equal(viewOf({ recommendation }).kind, 'empty')
})

test('a hero without a head picture gets head null everywhere', () => {
  const recommendation = recommend()
  const heroId = presetOf(recommendation)[0].heroId
  const view = viewOf({ recommendation, mapData: withoutHead(heroId) })

  assert.equal(view.strip.find((entry) => entry.heroId === heroId).head, null)
  for (const pin of view.pins.filter((candidate) => candidate.heroId === heroId)) assert.equal(pin.head, null)
  const cards = view.synergies.filter((card) => card.heroIds.includes(heroId))
  assert.ok(cards.length > 0)
  for (const card of cards) assert.equal(card.heads[card.heroIds.indexOf(heroId)], null)

  const other = presetOf(recommendation)[1].heroId
  assert.equal(view.strip.find((entry) => entry.heroId === other).head, mapData.heroes[other].head)
})

test('head paths stay relative to public/game-assets', () => {
  const view = viewOf()
  for (const entry of view.strip) {
    assert.ok(!entry.head.startsWith('/') && !entry.head.includes(':'), entry.head)
    assert.ok(fs.existsSync(path.join(ROOT, 'public', 'game-assets', entry.head)), `${entry.head} is missing on disk`)
  }
})

test('an unknown map index or a synergy missing from the dataset is an explicit error', () => {
  assert.throws(() => viewOf({ mapIndex: 99 }), /Map index 99/)
  assert.throws(
    () => viewOf({ dataset: { ...dataset, synergies: [] } }),
    /energyUltraAmount_global::druid\+witch|damage_global::ballista\+ranger\+witch/,
  )
})

test('the view does not change its inputs', () => {
  const recommendation = recommend()
  const before = JSON.stringify([recommendation, mapData])
  viewOf({ recommendation })
  assert.equal(JSON.stringify([recommendation, mapData]), before)
})

test('every message key has a text in both languages', () => {
  assert.ok(MESSAGE_KEYS.length >= 15)
  for (const key of MESSAGE_KEYS) {
    for (const lang of ['tr', 'en']) {
      const text = t(lang, key)
      assert.equal(typeof text, 'string')
      assert.ok(text.trim().length > 0, `${lang}:${key} is empty`)
    }
  }
})

test('the dictionary has the keys the interface needs', () => {
  const required = [
    'goal.title', 'goal.dps', 'goal.gold', 'goal.energy', 'goal.exp', 'map.title', 'rank.title', 'rank.tier',
    'rank.styles', 'level.title', 'team.title', 'synergies.title', 'reason.coverage', 'empty.noRecommendation',
    'lang.switch',
  ]
  for (const key of required) assert.ok(MESSAGE_KEYS.includes(key), `missing key ${key}`)
})

test('the Turkish texts use Turkish characters', () => {
  const turkish = MESSAGE_KEYS.map((key) => t('tr', key)).join(' ')
  assert.match(turkish, /[ığşüöçİĞŞÜÖÇ]/)
  assert.equal(t('tr', 'goal.dps'), 'Hasar')
  assert.equal(t('en', 'goal.dps'), 'Damage')
})

test('t fills {name} placeholders and leaves unknown ones in place', () => {
  assert.match(t('en', 'reason.coverage', { pct: 37 }), /37/)
  assert.match(t('tr', 'reason.coverage', { pct: 37 }), /37/)
  assert.ok(!t('en', 'reason.coverage', { pct: 37 }).includes('{pct}'))
  assert.ok(t('en', 'reason.coverage').includes('{pct}'))
  assert.ok(!t('en', 'reason.coverage', { pct: 0 }).includes('{pct}'))
})

test('detectLang picks Turkish for tr locales and English for everything else', () => {
  assert.equal(detectLang('tr-TR'), 'tr')
  assert.equal(detectLang('tr'), 'tr')
  assert.equal(detectLang('TR_tr'), 'tr')
  assert.equal(detectLang('de-DE'), 'en')
  assert.equal(detectLang('en-US'), 'en')
  assert.equal(detectLang(''), 'en')
  assert.equal(detectLang('trp'), 'en')
})
