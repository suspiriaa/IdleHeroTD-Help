// The team part of a loaded save: the team account and, map by map, the saved presets: those that can be
// read and those that cannot, each with its reason. A map whose presets cannot be read at all has none
// (null; the search then runs without them); a save whose team account cannot be read has no team part,
// and the upgrade guide is not affected. Synthetic saves only.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { buildSyntheticSave, loadGameData, loadTeamModels, presetEntry } from './fixtures/team-account-fixture.mjs'

const { readTeamSave } = await loadTsModule('src/components/team/team-save.ts')
const { deriveTeamFields } = await loadTsModule('src/lib/team-account/fields.ts')
const { readTeamAccount } = await loadTsModule('src/lib/team-account/read.ts')

const models = loadTeamModels()
const gameData = loadGameData()
const MAPS = [0, 1, 2, 3, 4, 5, 6]
const style = (name) => models.styles.styles[name].enumValue
const { raw } = buildSyntheticSave(deriveTeamFields(models))
const withPresets = {
  ...raw,
  map2Preset1HeroData: [presetEntry(32, 0, style('tycoon'), 'plain', 40, { targetSkillSupport: true }), presetEntry(1, 4, style('industrialist'))],
  map2Preset2HeroData: [],
  map2Preset5HeroData: [presetEntry(0, 2, style('balanced'))],
  // A preset that names a hero the game data does not have: that preset cannot be read, the next one can.
  map4Preset1HeroData: [presetEntry(999, 0, style('balanced'))],
  map4Preset2HeroData: [presetEntry(3, 1, style('balanced'))],
  // Saved presets that are all empty: nothing to compare.
  map5Preset1HeroData: [],
  map5Preset2HeroData: [],
}

test('the team part holds the account and the presets of each map, with their settings', () => {
  const save = readTeamSave(withPresets, models, gameData, MAPS)
  assert.deepEqual(save.account, readTeamAccount(withPresets, models, gameData))
  assert.deepEqual(save.presets[2].presets.map((preset) => preset.preset), [1, 5])
  assert.deepEqual(save.presets[2].presets[0].members.map((member) => [member.heroId, member.skillSupport]), [[gameData.heroes[32].id, true], [gameData.heroes[1].id, false]])
  assert.deepEqual(save.presets[2].unreadable, [])
})

test('a preset that cannot be read is listed with its reason; the map keeps its other presets', () => {
  const save = readTeamSave(withPresets, models, gameData, MAPS)
  assert.deepEqual(save.presets[4].presets.map((preset) => preset.preset), [2])
  assert.deepEqual(save.presets[4].unreadable.map(({ preset, reason }) => [preset, reason]), [[1, 'unknownHero']])
})

test('a map with only empty presets has none saved; a map whose presets cannot be read at all is null', () => {
  const save = readTeamSave(withPresets, models, gameData, MAPS)
  assert.deepEqual(save.presets[5], { presets: [], unreadable: [] })
  assert.equal(save.presets[0], null, 'no preset list of the map in the save')
  assert.deepEqual(Object.keys(save.presets).map(Number), MAPS)
})

test('a save whose team account cannot be read has no team part', () => {
  const missing = { ...withPresets }
  delete missing.listHeroDataPrefabs
  assert.equal(readTeamSave(missing, models, gameData, MAPS), null)
})

test('the save is not changed', () => {
  const before = JSON.stringify(withPresets)
  readTeamSave(withPresets, models, gameData, MAPS)
  assert.equal(JSON.stringify(withPresets), before)
})
