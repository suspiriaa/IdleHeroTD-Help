// readMapPresets: the saved presets of a map (map{N}Preset{n}HeroData), read for the comparison. A preset
// that cannot be read is listed with its reason; the others are still read.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { deepFreeze } from './helpers/save.mjs'
import { DECOY_PRESET_NAME, loadGameData, loadTeamModels, presetEntry, presetLevelOf } from './fixtures/team-account-fixture.mjs'

const { readMapPresets } = await loadTsModule('src/lib/team-account/presets.ts')

const models = loadTeamModels()
const gameData = loadGameData()
const styleValue = (name) => models.styles.styles[name].enumValue
const idOf = (heroId) => gameData.heroes[heroId].id
const TYCOON = styleValue('tycoon')
const INDUSTRIALIST = styleValue('industrialist')
const BALANCED = styleValue('balanced')
const SLOTS = 10
const PLAIN = { skillSupport: false, rangeSlider: 1 }

const SAVE = {
  map2Preset1HeroData: [presetEntry(32, 0, TYCOON), presetEntry(1, 4, INDUSTRIALIST, 'plain', 5000), presetEntry(41, 9, BALANCED)],
  map2Preset2HeroData: [],
  map2Preset3HeroData: [presetEntry(0, 2, TYCOON), presetEntry(0, 3, TYCOON)],
  map2Preset10HeroData: [presetEntry(7, 1, BALANCED)],
  map3Preset1HeroData: [presetEntry(5, 0, TYCOON)],
  map2PresetNames: ['FAKE-NAME-VALUE-0003'],
  // The presets are numbered from map 0, the other map fields from map 1: map index 2 is map3.
  map3Slots_equipped: Array(SLOTS).fill(0),
  map4Slots_equipped: Array(SLOTS).fill(0),
}

const read = (save = SAVE, mapIndex = 2) => readMapPresets(save, mapIndex, gameData, models)
const withPreset = (entries) => ({ ...SAVE, map2Preset1HeroData: entries })
/** The one unreadable preset of a save (preset 1 by default). */
const unreadableOf = (save, preset = 1) => {
  const found = read(save).unreadable.filter((entry) => entry.preset === preset)
  assert.equal(found.length, 1, `preset ${preset} is listed once as unreadable`)
  return found[0]
}
const errorOf = (save, mapIndex = 2) => {
  try {
    read(save, mapIndex)
  } catch (error) {
    return error
  }
  return assert.fail('expected an error')
}

test('readMapPresets decodes heroId, placementNum, combatStyle names and the target settings', () => {
  const { presets, unreadable } = read()
  assert.deepEqual(unreadable, [])
  assert.deepEqual(presets[0], {
    preset: 1,
    otherTargeting: false,
    members: [
      { heroId: idOf(32), style: 'tycoon', slot: 0, level: presetLevelOf(32), ...PLAIN },
      { heroId: idOf(1), style: 'industrialist', slot: 4, level: 5000, ...PLAIN },
      { heroId: idOf(41), style: 'balanced', slot: 9, level: presetLevelOf(41), ...PLAIN },
    ],
  })
  assert.deepEqual(presets[1].members.map((member) => member.slot), [2, 3])
  assert.equal(models.styles.styles.tycoon.enumValue, 21)
  assert.equal(models.styles.styles.industrialist.enumValue, 24)
})

test('readMapPresets carries Skill Support and the range setting of each member as the save stores them', () => {
  const save = withPreset([
    presetEntry(32, 0, TYCOON, 'plain', 300, { targetSkillSupport: true }),
    presetEntry(1, 4, INDUSTRIALIST, 'plain', 5000, { rangeSlider: 0.8318427205085754 }),
    presetEntry(41, 9, BALANCED, 'plain', 12, { targetSkillSupport: true, rangeSlider: 0 }),
  ])
  const members = read(save).presets[0].members
  assert.deepEqual(members.map((member) => [member.skillSupport, member.rangeSlider]), [[true, 1], [false, 0.8318427205085754], [true, 0]])
})

test('readMapPresets flags a preset that uses a targeting setting the calculation does not cover', () => {
  for (const setting of ['targetNoSkills', 'targetSkillBossesOnly', 'targetFocusBosses']) {
    const save = withPreset([presetEntry(32, 0, TYCOON), presetEntry(1, 4, INDUSTRIALIST, 'plain', 5000, { [setting]: true })])
    const { presets } = read(save)
    assert.equal(presets[0].otherTargeting, true, setting)
    assert.equal(presets[1].otherTargeting, false, `${setting}: another preset is not flagged`)
  }
  assert.equal(read(withPreset([presetEntry(32, 0, TYCOON, 'plain', 1, { targetSkillSupport: true })])).presets[0].otherTargeting, false, 'Skill Support is modelled')
})

test('readMapPresets carries the level each member has in the preset; it differs from member to member', () => {
  const levels = read().presets.flatMap((preset) => preset.members.map((member) => member.level))
  assert.ok(new Set(levels).size > 2, 'the stored levels differ')
  assert.ok(levels.every((level) => Number.isInteger(level) && level >= 0))
})

test('readMapPresets skips empty presets and lists the rest by preset number', () => {
  assert.deepEqual(read().presets.map((entry) => entry.preset), [1, 3, 10])
  assert.deepEqual(read(SAVE, 3).presets.map((entry) => entry.preset), [1])
  const allEmpty = { ...SAVE, map2Preset1HeroData: [], map2Preset3HeroData: [], map2Preset10HeroData: [] }
  assert.deepEqual(read(allEmpty), { presets: [], unreadable: [] }, 'a map whose presets are all empty has none, and none unreadable')
})

test('readMapPresets reads values stored as Obscured numbers the same way', () => {
  const mixed = withPreset([presetEntry(32, 0, TYCOON, 'mixed', 300), presetEntry(1, 4, INDUSTRIALIST, 'mixed', 5000)])
  assert.deepEqual(read(mixed).presets[0].members, [
    { heroId: idOf(32), style: 'tycoon', slot: 0, level: 300, ...PLAIN },
    { heroId: idOf(1), style: 'industrialist', slot: 4, level: 5000, ...PLAIN },
  ])
})

test('one preset that cannot be read is listed with its reason; the other presets of the map are still read', () => {
  const save = withPreset([presetEntry(32, 0, TYCOON), presetEntry(gameData.heroes.length, 1, TYCOON)])
  const { presets, unreadable } = read(save)
  assert.deepEqual(presets.map((entry) => entry.preset), [3, 10])
  assert.deepEqual(unreadable, [{ preset: 1, reason: 'unknownHero', member: 1, fields: ['map2Preset1HeroData[1].heroId'] }])
})

test('readMapPresets: a heroId outside the heroes of the game data is unknownHero', () => {
  const last = gameData.heroes.length
  for (const heroId of [last, last + 5, -1]) {
    const entry = unreadableOf(withPreset([presetEntry(32, 0, TYCOON), presetEntry(heroId, 1, TYCOON)]))
    assert.equal(entry.reason, 'unknownHero')
    assert.equal(entry.member, 1)
    assert.deepEqual(entry.fields, ['map2Preset1HeroData[1].heroId'])
  }
  const noHero = JSON.stringify({ placementNum: 0, combatStyle: TYCOON, level: 1 })
  const missing = unreadableOf(withPreset([noHero]))
  assert.equal(missing.reason, 'memberShape')
  assert.ok(missing.fields.includes('map2Preset1HeroData[].heroId'))
})

test('readMapPresets: an unknown combat style is unknownStyle', () => {
  const known = new Set(Object.values(models.styles.styles).map((style) => style.enumValue))
  const gap = [...Array(known.size + 1).keys()].find((value) => !known.has(value))
  assert.ok(gap !== undefined && gap < known.size, 'the style values have a gap (a retired enum member)')
  for (const style of [gap, 99, -1]) {
    const entry = unreadableOf(withPreset([presetEntry(32, 0, style)]))
    assert.deepEqual([entry.reason, entry.member, entry.fields], ['unknownStyle', 0, ['map2Preset1HeroData[0].combatStyle']])
  }
})

test('readMapPresets: a slot outside the placement slots of the map is slotOffMap', () => {
  assert.deepEqual(read(withPreset([presetEntry(32, SLOTS - 1, TYCOON)])).unreadable, [])
  for (const slot of [-1, 2.5, SLOTS, SLOTS + 4]) {
    const entry = unreadableOf(withPreset([presetEntry(32, 0, TYCOON), presetEntry(33, slot, TYCOON)]))
    assert.deepEqual([entry.reason, entry.member, entry.fields], ['slotOffMap', 1, ['map2Preset1HeroData[1].placementNum']])
  }
})

test('readMapPresets: the number of slots is that of the map in the save; a map without that list cannot be read', () => {
  const small = { ...SAVE, map3Slots_equipped: Array(4).fill(0) }
  assert.equal(readMapPresets({ ...small, map2Preset1HeroData: [presetEntry(32, 3, TYCOON)] }, 2, gameData, models).presets[0].members[0].slot, 3)
  assert.deepEqual(unreadableOf({ ...small, map2Preset1HeroData: [presetEntry(32, 4, TYCOON)] }).fields, ['map2Preset1HeroData[0].placementNum'])
  const { map3Slots_equipped: _omitted, ...without } = SAVE
  const missing = errorOf(without)
  assert.equal(missing.code, 'missing-fields')
  assert.deepEqual(missing.fields, ['map3Slots_equipped'])
  assert.equal(errorOf({ ...SAVE, map3Slots_equipped: 'FAKE-NOT-A-LIST' }).code, 'bad-shape')
})

test('readMapPresets: two heroes on one slot of a preset is duplicateSlot', () => {
  const entry = unreadableOf(withPreset([presetEntry(32, 0, TYCOON), presetEntry(33, 5, TYCOON), presetEntry(34, 5, TYCOON)]))
  assert.deepEqual([entry.reason, entry.member, entry.fields], ['duplicateSlot', 2, ['map2Preset1HeroData[2].placementNum']])
  // The same slot in two different presets is fine: each preset is a team of its own.
  assert.deepEqual(read({ ...SAVE, map2Preset3HeroData: [presetEntry(0, 2, TYCOON)], map2Preset1HeroData: [presetEntry(32, 2, TYCOON)] }).unreadable, [])
})

test('readMapPresets: a level or a setting that cannot be read is memberShape', () => {
  for (const level of [-1, 2.5]) {
    const entry = unreadableOf(withPreset([presetEntry(32, 0, TYCOON, 'plain', level)]))
    assert.deepEqual([entry.reason, entry.member, entry.fields], ['memberShape', 0, ['map2Preset1HeroData[0].level']])
  }
  const bad = [
    ['targetSkillSupport', 'FAKE-NOT-A-BOOLEAN'], ['targetSkillSupport', 1], ['rangeSlider', -0.1], ['rangeSlider', 1.5], ['rangeSlider', 'FAKE-NOT-A-NUMBER'],
    ['targetNoSkills', 'FAKE-NOT-A-BOOLEAN'], ['targetSkillBossesOnly', 0], ['targetFocusBosses', null],
  ]
  for (const [field, value] of bad) {
    const entry = unreadableOf(withPreset([presetEntry(32, 0, TYCOON), presetEntry(33, 1, TYCOON, 'plain', 5, { [field]: value })]))
    assert.deepEqual([entry.reason, entry.member, entry.fields], ['memberShape', 1, [`map2Preset1HeroData[1].${field}`]], `${field} = ${String(value)}`)
  }
})

test('readMapPresets: a missing entry field, a setting among them, is named; a save without presets of the map cannot be read', () => {
  const noStyle = JSON.stringify({ heroId: 3, placementNum: 0, level: 1 })
  const missing = unreadableOf(withPreset([JSON.stringify({ ...JSON.parse(presetEntry(3, 0, TYCOON)), combatStyle: undefined })]))
  assert.equal(missing.reason, 'memberShape')
  assert.deepEqual(missing.fields, ['map2Preset1HeroData[].combatStyle'])
  assert.ok(unreadableOf(withPreset([noStyle])).fields.includes('map2Preset1HeroData[].combatStyle'))
  for (const setting of ['targetSkillSupport', 'rangeSlider', 'targetNoSkills', 'targetSkillBossesOnly', 'targetFocusBosses']) {
    const entry = JSON.parse(presetEntry(3, 0, TYCOON))
    delete entry[setting]
    const unread = unreadableOf(withPreset([presetEntry(5, 1, TYCOON), JSON.stringify(entry)]))
    assert.deepEqual([unread.reason, unread.member, unread.fields], ['memberShape', 1, [`map2Preset1HeroData[].${setting}`]], setting)
  }
  const none = errorOf({ map3Preset1HeroData: [], map3Slots_equipped: [] })
  assert.equal(none.code, 'missing-fields')
  assert.deepEqual(none.fields, ['map2Preset1HeroData'])
})

test('readMapPresets: an entry that is not a JSON object, or a list that is not a list, is listed without its text', () => {
  const entry = unreadableOf(withPreset(['{FAKE-BROKEN-ENTRY']))
  assert.deepEqual([entry.reason, entry.member, entry.fields], ['memberShape', 0, ['map2Preset1HeroData[0]']])
  assert.ok(!JSON.stringify(read(withPreset(['{FAKE-BROKEN-ENTRY']))).includes('FAKE-BROKEN-ENTRY'))
  const list = unreadableOf({ ...SAVE, map2Preset1HeroData: 'FAKE-NOT-A-LIST' })
  assert.deepEqual([list.reason, list.member, list.fields], ['notATeam', null, ['map2Preset1HeroData']])
  assert.ok(!JSON.stringify(read({ ...SAVE, map2Preset1HeroData: 'FAKE-NOT-A-LIST' })).includes('FAKE-NOT-A-LIST'))
})

test('readMapPresets rejects a map index that is not a map', () => {
  for (const bad of [-1, 7, 1.5, Number.NaN, '2']) assert.throws(() => read(SAVE, bad), RangeError, String(bad))
})

test('readMapPresets carries no preset name and does not change its input', () => {
  const frozen = deepFreeze(structuredClone(SAVE))
  const presets = readMapPresets(frozen, 2, deepFreeze(structuredClone(gameData)), deepFreeze(structuredClone(models)))
  const text = JSON.stringify(presets)
  assert.ok(!text.includes(DECOY_PRESET_NAME) && !text.includes('presetName') && !text.includes('FAKE-NAME'))
})
