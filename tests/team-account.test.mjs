// The team account: read from a decoded save, or the neutral "new account, no bonuses". The synthetic
// save of tests/fixtures/team-account-fixture.mjs holds every field the reader needs, with made-up
// values; the real-save checks are in team-account-real.test.mjs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { deepFreeze, encodeSave } from './helpers/save.mjs'
import {
  ACTIVE_COPIES, ACTIVE_LIST, BEST_WAVE, CURRENT_WAVE, DECOY_PRESET_NAME, PREFAB_LIST, RUN_LEVEL, STRONG_CLASS, UNOWNED_HERO, WEAK_CLASS, ascensionLevelOf,
  ascensionValue, attributeValue, buildSyntheticSave, cardsOf, effectivePreset, loadGameData, loadTeamModels, masteryOf, rankOf,
} from './fixtures/team-account-fixture.mjs'

const { deriveTeamFields, requiredTeamSaveFields } = await loadTsModule('src/lib/team-account/fields.ts')
const { readTeamAccount } = await loadTsModule('src/lib/team-account/read.ts')
const { neutralTeamAccount } = await loadTsModule('src/lib/team-account/neutral.ts')

const models = loadTeamModels()
const gameData = loadGameData()
const fields = deriveTeamFields(models)
const { raw, expected } = buildSyntheticSave(fields)
const HERO_COUNT = gameData.heroes.length

const read = (save = raw, options) => readTeamAccount(save, models, gameData, options)
const withoutKey = (name) => Object.fromEntries(Object.entries(raw).filter(([key]) => key !== name))
const editedEntry = (list, at, edit) => {
  const entry = JSON.parse(raw[list][at])
  edit(entry)
  return { ...raw, [list]: raw[list].map((text, index) => (index === at ? JSON.stringify(entry) : text)) }
}
const errorOf = (save, options) => {
  try {
    read(save, options)
  } catch (error) {
    return error
  }
  return assert.fail('expected an error')
}

function expectedHero(heroId) {
  const preset = effectivePreset(heroId)
  const attributes = {}
  fields.hero.rankAttributes.forEach((name, at) => { attributes[name] = attributeValue(heroId, preset, at) })
  fields.hero.ascensionAttributes.forEach((name, at) => { attributes[name] = ascensionValue(heroId, at) })
  const levels = ACTIVE_COPIES.filter((copy) => copy.heroId === heroId).map((copy) => copy.level)
  return {
    heroId: gameData.heroes[heroId].id,
    owned: heroId !== UNOWNED_HERO,
    rank: heroId === UNOWNED_HERO ? 0 : rankOf(heroId),
    level: levels.length > 0 ? Math.max(...levels) : RUN_LEVEL,
    masteryLevel: masteryOf(heroId),
    ascensionLevel: ascensionLevelOf(heroId),
    cards: cardsOf(heroId),
    attributes,
  }
}

test('neutral account: every hero owned at the given rank and level, all account levels 0', () => {
  const account = neutralTeamAccount(3139, 6000, gameData, models, 4000)
  assert.equal(account.source, 'neutral')
  assert.deepEqual(Object.keys(account.heroes), gameData.heroes.map((hero) => hero.id))
  for (const [heroId, hero] of Object.entries(account.heroes)) {
    assert.equal(hero.heroId, heroId)
    assert.equal(hero.owned, true)
    assert.equal(hero.rank, 3139)
    assert.equal(hero.level, 6000)
    assert.equal(hero.masteryLevel, 0)
    assert.equal(hero.ascensionLevel, 0)
    assert.equal(Object.keys(hero.attributes).length, fields.hero.rankAttributes.length + fields.hero.ascensionAttributes.length)
    assert.ok(Object.values(hero.attributes).every((value) => value === 0), `${heroId}: an attribute is not 0`)
  }
  assert.equal(fields.hero.rankAttributes.length, 32)
  assert.equal(fields.hero.ascensionAttributes.length, 12)
  assert.ok(Object.keys(account.levels).length > 300)
  assert.ok(Object.values(account.levels).every((value) => value === 0), 'an account level is not 0')
  assert.ok(Object.keys(account.flags).length > 100)
  const onAtStart = new Set(fields.account.filter((entry) => entry.newAccount === true).map((entry) => entry.field))
  assert.ok(Object.entries(account.flags).every(([name, value]) => value === onAtStart.has(name)), 'a flag is on that a new account does not hold')
})

test('neutral account: no map perks, no placement slots, the reference wave is the parameter', () => {
  const account = neutralTeamAccount(100, 500, gameData, models, 1234)
  assert.deepEqual(account.mapPerksEquipped, {})
  assert.deepEqual(account.mapPerkLevels, {})
  assert.deepEqual(account.placementSlots, {})
  assert.equal(account.referenceWave, 1234)
  assert.equal(account.bestWave, 1234)
  assert.equal(account.currentWave, 1234, 'the run of a neutral account is at the reference wave')
  assert.equal(account.currentShield, undefined, 'a neutral account has no shield pair')
  assert.equal(account.runLevel, 500, 'the level of the run is the chosen level')
})

test('neutral account: the flags are exactly the flag fields and the list entries the model names, off unless a table gives a new account\'s value', () => {
  const account = neutralTeamAccount(1, 0, gameData, models, 1)
  const names = fields.account.flatMap((entry) => {
    if (entry.kind === 'flag') return [entry.field]
    return entry.kind === 'list' ? entry.indexes.map((index) => `${entry.field}[${index}]`) : []
  })
  assert.ok(fields.account.some((entry) => entry.kind === 'list' && entry.indexes.length > 3))
  assert.deepEqual(Object.keys(account.flags).sort(), [...names].sort())
  const defaults = new Map(fields.account.filter((entry) => entry.newAccount !== undefined).map((entry) => [entry.field, entry.newAccount]))
  for (const [name, value] of Object.entries(account.flags)) assert.equal(value, defaults.get(name) ?? false, name)
  const levelNames = fields.account.filter((entry) => entry.kind === 'level').map((entry) => entry.field)
  assert.deepEqual(Object.keys(account.levels).sort(), [...levelNames].sort())
})

test('a table value a new account holds (newAccount, next to the field it loads) makes the field a flag the neutral account sets', () => {
  const withDefault = fields.account.filter((entry) => entry.newAccount !== undefined)
  // skills.json liveBuffs splash setting: a new account has splash damage on (the scene's save object).
  assert.ok(withDefault.some((entry) => entry.field === 'settingsSplashDmg' && entry.newAccount === true))
  const neutral = neutralTeamAccount(1, 0, gameData, models, 1)
  for (const entry of withDefault) {
    assert.equal(entry.kind, 'flag', entry.field)
    assert.equal(neutral.flags[entry.field], entry.newAccount, entry.field)
    assert.equal(typeof read().flags[entry.field], 'boolean', `${entry.field}: read from a save`)
  }
})

test('neutral account carries the keys of an account read from a save, apart from the open ones', () => {
  const neutral = neutralTeamAccount(1, 0, gameData, models, 1)
  const fromSave = read()
  const byField = new Map(fields.account.map((entry) => [entry.field, entry]))
  for (const key of Object.keys(neutral.levels)) assert.ok(Object.hasOwn(fromSave.levels, key), `levels.${key}`)
  for (const key of Object.keys(neutral.flags)) assert.ok(Object.hasOwn(fromSave.flags, key), `flags.${key}`)
  const onlyInSave = [...Object.keys(fromSave.levels), ...Object.keys(fromSave.flags)]
    .filter((key) => !Object.hasOwn(neutral.levels, key) && !Object.hasOwn(neutral.flags, key))
  assert.ok(onlyInSave.length > 0)
  for (const key of onlyInSave) {
    const entry = byField.get(key.replace(/\[\d+\]$/, ''))
    assert.ok(entry && (entry.kind === 'open' || entry.kind === 'list'), `${key} has a kind, so the neutral account must carry it`)
  }
  const first = gameData.heroes[0].id
  assert.deepEqual(Object.keys(neutral.heroes[first].attributes), Object.keys(fromSave.heroes[first].attributes))
})

test('neutral account rejects a rank, level or wave that is not a whole number', () => {
  const make = (rank, level, wave) => () => neutralTeamAccount(rank, level, gameData, models, wave)
  assert.doesNotThrow(make(1, 0, 1))
  for (const bad of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '5']) assert.throws(make(bad, 10, 10), RangeError, `rank ${String(bad)}`)
  for (const bad of [-1, 2.5, Number.NaN, '5']) assert.throws(make(10, bad, 10), RangeError, `level ${String(bad)}`)
  for (const bad of [0, -3, 2.5, Number.NaN, undefined]) assert.throws(make(10, 10, bad), RangeError, `wave ${String(bad)}`)
})

test('readTeamAccount maps every model field; missing field -> explicit error', () => {
  const account = read()
  assert.equal(account.source, 'save')
  assert.deepEqual(account.levels, expected.levels)
  assert.deepEqual(account.flags, expected.flags)
  assert.deepEqual(account.mapPerksEquipped, expected.mapPerksEquipped)
  assert.deepEqual(account.mapPerkLevels, expected.mapPerkLevels)
  assert.deepEqual(account.placementSlots, expected.placementSlots)
  assert.equal(account.bestWave, BEST_WAVE)
  assert.equal(account.currentWave, CURRENT_WAVE)
  assert.equal(account.referenceWave, CURRENT_WAVE)
  assert.deepEqual(account.currentShield, { strong: STRONG_CLASS, weak: WEAK_CLASS })
  assert.ok(fields.account.length > 400)
  for (const entry of fields.account.filter((item) => item.kind === 'level')) {
    assert.ok(Object.hasOwn(account.levels, entry.field), `${entry.field} has no level`)
  }
  for (const entry of fields.account.filter((item) => item.kind === 'flag')) {
    assert.ok(Object.hasOwn(account.flags, entry.field), `${entry.field} has no flag`)
  }

  const levelField = fields.account.find((entry) => entry.kind === 'level').field
  const error = errorOf(withoutKey(levelField))
  assert.equal(error.name, 'SaveFieldError')
  assert.equal(error.code, 'missing-fields')
  assert.deepEqual(error.fields, [levelField])
  assert.ok(error.message.includes(levelField))
})

test('every hero: rank, level, mastery, ascension and the attributes of its attribute preset', () => {
  const { heroes } = read()
  assert.equal(Object.keys(heroes).length, HERO_COUNT)
  for (let heroId = 0; heroId < HERO_COUNT; heroId += 1) {
    assert.deepEqual(heroes[gameData.heroes[heroId].id], expectedHero(heroId), `hero ${heroId}`)
  }
})

test('a hero without rank is not owned; the plain attribute fields and the entry heroId are not read', () => {
  const unowned = read().heroes[gameData.heroes[UNOWNED_HERO].id]
  assert.equal(unowned.owned, false)
  assert.equal(unowned.rank, 0)
  const values = Object.values(read().heroes).flatMap((hero) => Object.values(hero.attributes))
  assert.ok(!values.includes(999999), 'a plain rank<Attr> field was read instead of the preset field')
})

test('level: an active hero has its highest copy level, even 0; the others have the level of the run', () => {
  const account = read()
  const { heroes } = account
  assert.equal(account.runLevel, RUN_LEVEL)
  assert.equal(heroes[gameData.heroes[3].id].level, 9000, 'the larger of two copies, whichever comes first')
  assert.equal(heroes[gameData.heroes[14].id].level, 200)
  assert.equal(heroes[gameData.heroes[29].id].level, 55)
  assert.equal(heroes[gameData.heroes[20].id].level, 0, 'active at level 0 is not "not active"')
  for (const heroId of [0, 1, 5, 40]) assert.equal(heroes[gameData.heroes[heroId].id].level, RUN_LEVEL, `hero ${heroId} is not active`)
})

test('a save with no active hero has run level 0 and every hero at level 0', () => {
  const account = read({ ...raw, [ACTIVE_LIST]: [] })
  assert.equal(account.runLevel, 0)
  assert.ok(Object.values(account.heroes).every((hero) => hero.level === 0))
})

test('attribute preset: 0 counts as 1; a preset outside 1 to 3 is an explicit error', () => {
  const heroId = 1
  assert.equal(effectivePreset(0), 1)
  const first = read().heroes[gameData.heroes[heroId].id]
  const [rankName] = fields.hero.rankAttributes
  assert.equal(first.attributes[rankName], attributeValue(heroId, 1, 0))
  const bad = editedEntry(PREFAB_LIST, 7, (entry) => { entry[fields.hero.preset] = 4 })
  const error = errorOf(bad)
  assert.equal(error.code, 'bad-shape')
  assert.deepEqual(error.fields, [`${PREFAB_LIST}[7].${fields.hero.preset}`])
})

test('an attribute preset that is not a number is an explicit bad-shape error, not a crash', () => {
  const error = errorOf(editedEntry(PREFAB_LIST, 7, (entry) => { entry[fields.hero.preset] = 'FAKE-PRESET-TEXT' }))
  assert.equal(error.code, 'bad-shape')
  assert.deepEqual(error.fields, [`${PREFAB_LIST}[7].${fields.hero.preset}`])
  assert.ok(!error.message.includes('FAKE-PRESET-TEXT'))
})

test('a field of the preset in use that an entry lacks is listed; one of another preset is not needed', () => {
  const [name] = fields.hero.rankAttributes
  const inUse = editedEntry(PREFAB_LIST, 2, (entry) => { delete entry[`${name}_p${effectivePreset(2)}`] })
  assert.deepEqual(errorOf(inUse).fields, [`${PREFAB_LIST}[].${name}_p${effectivePreset(2)}`])
  const other = editedEntry(PREFAB_LIST, 2, (entry) => { delete entry[`${name}_p${effectivePreset(2) % 3 + 1}`] })
  assert.doesNotThrow(() => read(other))
})

test('missing fields are listed by name, sorted', () => {
  const list = fields.account.find((entry) => entry.kind === 'list')
  const broken = { ...raw }
  broken[PREFAB_LIST] = editedEntry(PREFAB_LIST, 4, (entry) => { delete entry[fields.hero.mastery] })[PREFAB_LIST]
  broken[ACTIVE_LIST] = editedEntry(ACTIVE_LIST, 1, (entry) => { delete entry.level })[ACTIVE_LIST]
  broken[list.field] = broken[list.field].slice(0, 2)
  delete broken[fields.maps[0].slotsEquipped]
  delete broken[fields.maps[1].perks[0].levelField]
  const error = errorOf(broken)
  const maxIndex = Math.max(...list.indexes)
  const names = [
    `${ACTIVE_LIST}[].level`, `${PREFAB_LIST}[].${fields.hero.mastery}`, `${list.field}[${maxIndex}]`,
    fields.maps[0].slotsEquipped, fields.maps[1].perks[0].levelField,
  ]
  assert.deepEqual(error.fields, [...names].sort())
  for (const name of names) assert.ok(error.message.includes(name), `${name} not in the message`)
})

test('removing any single required field is reported by name', () => {
  const required = requiredTeamSaveFields(models)
  assert.ok(required.length > 600)
  assert.deepEqual(required, [...new Set(required)].sort(), 'the list is sorted and has no duplicates')
  for (const name of required) {
    const indexed = /^(\w+)\[(\d+)\]$/.exec(name)
    const broken = indexed ? { ...raw, [indexed[1]]: raw[indexed[1]].slice(0, Number(indexed[2])) } : withoutKey(name)
    assert.ok(errorOf(broken).fields.includes(name), name)
  }
})

test('a save without the hero lists is refused and names them', () => {
  const error = errorOf(Object.fromEntries(Object.entries(raw).filter(([key]) => key !== PREFAB_LIST && key !== ACTIVE_LIST)))
  assert.equal(error.code, 'missing-fields')
  assert.ok(error.fields.includes(PREFAB_LIST) && error.fields.includes(ACTIVE_LIST))
})

test('numbers stored plainly or as Obscured values give the same account', () => {
  const plain = buildSyntheticSave(fields, { mode: 'plain' })
  assert.deepEqual(read(plain.raw), read(raw))
  assert.notDeepEqual(plain.raw, raw, 'the two saves must differ in storage')
})

test('map perks, perk levels and placement slots are read per map', () => {
  const account = read()
  const [first, second] = fields.maps
  assert.equal(Object.keys(account.mapPerksEquipped).length, fields.maps.length)
  assert.deepEqual(account.mapPerksEquipped[first.mapIndex], first.perks.slice(0, 2).map((perk) => perk.perk))
  const withoutList = fields.maps.filter((entry) => entry.equipped === null)
  assert.ok(withoutList.length >= 1, 'a map the save keeps no equipped list for')
  for (const map of withoutList) assert.deepEqual(account.mapPerksEquipped[map.mapIndex], [])
  assert.equal(Object.keys(account.mapPerkLevels).length, models.goalsMaps.mapPerks.perks.length)
  assert.ok(Object.values(account.mapPerkLevels).includes(-1), 'a locked perk keeps its level -1')
  assert.equal(account.placementSlots[second.mapIndex].length, 10)
  assert.ok(account.placementSlots[second.mapIndex].some((slot) => slot.bonus === 'empty' && slot.level === 0))
  assert.ok(account.placementSlots[second.mapIndex].some((slot) => slot.bonus !== 'empty' && slot.level > 0))
})

test('an unknown perk or placement bonus value is an explicit error naming the entry', () => {
  const map = fields.maps.find((entry) => entry.equipped)
  const perk = errorOf({ ...raw, [map.equipped]: [999] })
  assert.equal(perk.code, 'bad-shape')
  assert.deepEqual(perk.fields, [`${map.equipped}[0]`])
  const bonus = errorOf({ ...raw, [fields.maps[0].slotsEquipped]: [0, 99] })
  assert.deepEqual(bonus.fields, [`${fields.maps[0].slotsEquipped}[1]`])
  assert.ok(bonus.message.includes('99'))
})

test('a save with another number of heroes than the game data is refused', () => {
  const error = errorOf({ ...raw, [PREFAB_LIST]: raw[PREFAB_LIST].slice(1) })
  assert.equal(error.code, 'bad-shape')
  assert.deepEqual(error.fields, [PREFAB_LIST])
})

test('an active hero that is not in the game data is an explicit error', () => {
  const bad = editedEntry(ACTIVE_LIST, 0, (entry) => { entry.heroId = 9999 })
  assert.throws(() => read(bad), (error) => error.code === 'bad-shape' && /9999/.test(error.message))
})

test('referenceWave defaults to the wave of the saved run and can be overridden', () => {
  assert.equal(read().referenceWave, CURRENT_WAVE)
  assert.notEqual(CURRENT_WAVE, BEST_WAVE, 'the synthetic run is below its best wave')
  const account = read(raw, { referenceWave: 3000 })
  assert.equal(account.referenceWave, 3000)
  assert.equal(account.bestWave, BEST_WAVE)
  assert.equal(account.currentWave, CURRENT_WAVE)
  for (const bad of [0, -5, 12.5, Number.NaN, '100']) assert.throws(() => read(raw, { referenceWave: bad }), RangeError, String(bad))
})

test('a save that never reached a wave is evaluated at wave 1', () => {
  const account = read({ ...raw, statHighestWave: 0, onWaveNum: 0 })
  assert.equal(account.bestWave, 0)
  assert.equal(account.currentWave, 0)
  assert.equal(account.referenceWave, 1)
  assert.equal(read({ ...raw, statHighestWave: 0, onWaveNum: 0 }, { referenceWave: 7 }).referenceWave, 7)
})

test('the run wave and the shield pair are read from their fields; a bad value names the field', () => {
  const account = read({ ...raw, onWaveNum: 812, strongDmgType: 1, weakDmgType: 2 })
  assert.equal(account.currentWave, 812)
  assert.equal(account.referenceWave, 812)
  assert.deepEqual(account.currentShield, { strong: 1, weak: 2 })
  for (const field of ['onWaveNum', 'strongDmgType', 'weakDmgType']) {
    assert.ok(errorOf(withoutKey(field)).fields.includes(field), `${field} missing`)
    assert.deepEqual(errorOf({ ...raw, [field]: -1 }).fields, [field], `${field} below 0`)
  }
})

test('open fields are read as they are stored: a boolean, a list of booleans or a number', () => {
  const open = fields.account.filter((entry) => entry.kind === 'open' && entry.field !== 'statHighestWave')
  const account = read()
  const booleans = open.filter((entry) => Object.hasOwn(expected.flags, entry.field))
  const lists = open.filter((entry) => Object.hasOwn(expected.flags, `${entry.field}[0]`))
  const numbers = open.filter((entry) => Object.hasOwn(expected.levels, entry.field))
  assert.ok(booleans.length >= 1 && lists.length >= 1 && numbers.length >= 1, 'the synthetic save stores open fields in all three ways')
  for (const entry of booleans) assert.equal(account.flags[entry.field], expected.flags[entry.field], entry.field)
  for (const entry of lists) assert.equal(account.flags[`${entry.field}[2]`], expected.flags[`${entry.field}[2]`], entry.field)
  for (const entry of numbers) assert.equal(account.levels[entry.field], expected.levels[entry.field], entry.field)
})

test('a field with the wrong shape is an explicit error naming the field, without the stored text', () => {
  const level = fields.account.find((entry) => entry.kind === 'level').field
  const text = errorOf({ ...raw, [level]: 'FAKE-LEVEL-TEXT' })
  assert.equal(text.code, 'bad-shape')
  assert.deepEqual(text.fields, [level])
  assert.ok(!text.message.includes('FAKE-LEVEL-TEXT'))
  const flag = fields.account.find((entry) => entry.kind === 'flag').field
  assert.deepEqual(errorOf({ ...raw, [flag]: 5 }).fields, [flag])
  const list = fields.account.find((entry) => entry.kind === 'list').field
  const longList = Array.from({ length: 30 }, (_, at) => (at === 1 ? 'x' : true))
  assert.deepEqual(errorOf({ ...raw, [list]: longList }).fields, [`${list}[1]`])
  const rank = editedEntry(PREFAB_LIST, 2, (entry) => { entry[fields.hero.rank] = 'FAKE-RANK-TEXT' })
  const rankError = errorOf(rank)
  assert.deepEqual(rankError.fields, [`${PREFAB_LIST}[2].${fields.hero.rank}`])
  assert.ok(!rankError.message.includes('FAKE-RANK-TEXT'))
})

test('the account holds no text of the save', () => {
  const text = JSON.stringify(read())
  assert.ok(!text.includes(DECOY_PRESET_NAME) && !text.includes('presetName'))
  for (const name of ['playerName', 'lastDeviceIdentifier', 'banReason', 'accCreationDate']) assert.ok(!text.includes(name), name)
})

test('readTeamAccount does not change its input', () => {
  const frozen = deepFreeze(structuredClone(raw))
  assert.doesNotThrow(() => readTeamAccount(frozen, deepFreeze(structuredClone(models)), deepFreeze(structuredClone(gameData))))
})

test('the same input gives the same account', () => {
  assert.deepEqual(read(), read())
})

test('a save decoded from its text, personal fields and preset names dropped there, gives the same account', async () => {
  const { decodeSaveText } = await loadTsModule('src/lib/save/decode.ts')
  const withPersonal = {
    ...raw,
    lastVersionPlayed: 17.02,
    playerName: 'FAKE-NAME-VALUE-0003',
    lastDeviceIdentifier: 'FAKE-DEVICE-VALUE-0004',
    map2PresetNames: ['FAKE-PRESET-TITLE-0007'],
  }
  const decoded = await decodeSaveText(encodeSave(withPersonal))
  assert.ok(!Object.hasOwn(decoded, 'playerName') && !Object.hasOwn(decoded, 'map2PresetNames'))
  assert.ok(!decoded[PREFAB_LIST].some((text) => text.includes('presetName')), 'the hero preset names are dropped by the decoder')
  const account = read(decoded)
  assert.deepEqual(account, read())
  assert.ok(!JSON.stringify(account).includes('FAKE-'))
})

test('the empty placement slot value follows goals-maps.json', () => {
  const changed = structuredClone(models)
  changed.goalsMaps.placementBonuses.empty = { bonus: 'none', enumIndex: 77 }
  const other = buildSyntheticSave(deriveTeamFields(changed))
  const account = readTeamAccount(other.raw, changed, gameData)
  assert.deepEqual(account.placementSlots, other.expected.placementSlots)
  const slots = Object.values(account.placementSlots).flat()
  assert.ok(slots.some((slot) => slot.bonus === 'none' && slot.level === 0))
  assert.ok(!slots.some((slot) => slot.bonus === 'empty'))
})
