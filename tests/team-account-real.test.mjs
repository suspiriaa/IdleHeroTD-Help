// Checks the team account against the local decoded save (forensics/NewUserData.v17.json, written by
// `npm run save:decode`). Skips without that file. Assertion messages name fields and hero ids only,
// never a value of the save.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'
import { loadGameData, loadTeamModels } from './fixtures/team-account-fixture.mjs'

const SAVE_FILE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')
const REAL = skipUnless(fs.existsSync(SAVE_FILE), 'requires forensics/NewUserData.v17.json (npm run save:decode)')
const MAP_INDEX = 2

const models = loadTeamModels()
const gameData = loadGameData()
let loaded = null

async function load() {
  if (loaded) return loaded
  const raw = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8'))
  const [{ readTeamAccount }, { readMapPresets }, { neutralTeamAccount }, { deriveTeamFields }] = await Promise.all([
    loadTsModule('src/lib/team-account/read.ts'),
    loadTsModule('src/lib/team-account/presets.ts'),
    loadTsModule('src/lib/team-account/neutral.ts'),
    loadTsModule('src/lib/team-account/fields.ts'),
  ])
  const account = readTeamAccount(raw, models, gameData)
  loaded = { raw, account, readTeamAccount, readMapPresets, neutralTeamAccount, fields: deriveTeamFields(models) }
  return loaded
}

const isFiniteOrMinusInfinity = (value) => Number.isFinite(value) || value === -Infinity

test('all heroes finite; presets for map 2 decode', REAL, async () => {
  const { account, raw, readMapPresets } = await load()
  const ids = gameData.heroes.map((hero) => hero.id)
  assert.deepEqual(Object.keys(account.heroes), ids)
  for (const [heroId, hero] of Object.entries(account.heroes)) {
    for (const key of ['rank', 'level', 'masteryLevel', 'ascensionLevel']) {
      assert.ok(Number.isFinite(hero[key]) && hero[key] >= 0, `${heroId}.${key} is not a finite number from 0`)
    }
    assert.equal(hero.owned, hero.rank > 0, `${heroId}: owned follows the rank`)
    assert.equal(Object.keys(hero.attributes).length, 44, `${heroId}: attribute count`)
    for (const [name, value] of Object.entries(hero.attributes)) assert.ok(Number.isFinite(value), `${heroId}.${name} is not finite`)
  }
  assert.ok(Object.values(account.heroes).some((hero) => hero.owned), 'no owned hero')

  const { presets, unreadable } = readMapPresets(raw, MAP_INDEX, gameData, models)
  assert.deepEqual(unreadable, [], 'a preset of map 2 could not be read')
  assert.ok(presets.length >= 1, 'no preset decoded for map 2')
  const styleNames = new Set(Object.keys(models.styles.styles))
  for (const { preset, members } of presets) {
    assert.ok(Number.isInteger(preset) && preset >= 1, 'preset number')
    assert.ok(members.length >= 1 && members.length <= 10, `preset ${preset}: member count`)
    assert.equal(new Set(members.map((member) => member.slot)).size, members.length, `preset ${preset}: one hero per slot`)
    for (const member of members) {
      assert.ok(Number.isInteger(member.level) && member.level >= 0, `preset ${preset}: a member level`)
      assert.ok(ids.includes(member.heroId), `preset ${preset}: a hero id is not in the game data`)
      assert.ok(styleNames.has(member.style), `preset ${preset}: a style name is not in styles.json`)
      assert.ok(Number.isInteger(member.slot) && member.slot >= 0 && member.slot < 10, `preset ${preset}: slot`)
    }
  }
})

test('every saved preset of every map is read, with the Skill Support and range settings the save stores', REAL, async () => {
  const { raw, readMapPresets } = await load()
  const entriesOf = (mapIndex, preset) => raw[`map${mapIndex}Preset${preset}HeroData`].map((entry) => (typeof entry === 'string' ? JSON.parse(entry) : entry))
  let supported = 0
  for (let mapIndex = 0; mapIndex < 7; mapIndex += 1) {
    const { presets, unreadable } = readMapPresets(raw, mapIndex, gameData, models)
    assert.deepEqual(unreadable.map(({ preset, reason }) => `${preset}:${reason}`), [], `map ${mapIndex}: presets that could not be read`)
    for (const { preset, members, otherTargeting } of presets) {
      const entries = entriesOf(mapIndex, preset)
      assert.deepEqual(members.map((member) => member.skillSupport), entries.map((entry) => entry.targetSkillSupport), `map ${mapIndex} preset ${preset}: Skill Support`)
      assert.deepEqual(members.map((member) => member.rangeSlider), entries.map((entry) => entry.rangeSlider), `map ${mapIndex} preset ${preset}: range setting`)
      const flagged = entries.some((entry) => entry.targetNoSkills || entry.targetSkillBossesOnly || entry.targetFocusBosses)
      assert.equal(otherTargeting, flagged, `map ${mapIndex} preset ${preset}: other targeting flag`)
      supported += members.filter((member) => member.skillSupport).length
    }
  }
  assert.ok(supported > 0, 'no saved hero has Skill Support')
})

test('levels, flags, maps and waves of the real save are well formed', REAL, async () => {
  const { account } = await load()
  for (const [field, level] of Object.entries(account.levels)) assert.ok(isFiniteOrMinusInfinity(level), `level of ${field}`)
  for (const [field, flag] of Object.entries(account.flags)) assert.equal(typeof flag, 'boolean', `flag ${field}`)
  assert.ok(Object.keys(account.levels).length > 300 && Object.keys(account.flags).length > 150)
  assert.equal(Object.keys(account.mapPerksEquipped).length, 7)
  for (const [map, perks] of Object.entries(account.mapPerksEquipped)) {
    for (const perk of perks) assert.ok(Object.hasOwn(account.mapPerkLevels, perk), `map ${map}: a perk without a level`)
  }
  const perkIds = new Set(models.goalsMaps.mapPerks.perks.map((perk) => perk.perk))
  assert.deepEqual(new Set(Object.keys(account.mapPerkLevels)), perkIds)
  for (const level of Object.values(account.mapPerkLevels)) assert.ok(Number.isInteger(level) && level >= -1, 'perk level')
  const bonusNames = new Set(['empty', ...models.goalsMaps.placementBonuses.bonuses.map((bonus) => bonus.bonus)])
  for (const [map, slots] of Object.entries(account.placementSlots)) {
    assert.ok(slots.length > 0, `map ${map}: no slots`)
    for (const slot of slots) assert.ok(bonusNames.has(slot.bonus) && Number.isInteger(slot.level) && slot.level >= 0, `map ${map}: slot`)
  }
  assert.ok(Number.isInteger(account.bestWave) && account.bestWave >= 1)
  assert.ok(Number.isInteger(account.currentWave) && account.currentWave >= 0 && account.currentWave <= account.bestWave)
  assert.equal(account.referenceWave, Math.max(1, account.currentWave))
  const classes = new Set(gameData.heroes.map((hero) => hero.heroClassIndex))
  assert.ok(classes.has(account.currentShield.strong) && classes.has(account.currentShield.weak), 'the shield pair names hero classes')
  assert.ok(Number.isInteger(account.runLevel) && account.runLevel >= 1, 'the level of the run')
  assert.equal(account.source, 'save')
})

test('the active heroes carry their own levels; every other hero type has the level of the run', REAL, async () => {
  const { raw, account } = await load()
  const active = raw.listHeroDataActive.map((text) => JSON.parse(text))
  assert.ok(active.length >= 1)
  const activeIds = new Set(active.map((entry) => entry.heroId))
  const highest = Math.max(...Object.entries(account.heroes).filter(([, hero]) => hero.level > 0).map(([, hero]) => hero.level))
  assert.equal(account.runLevel, highest, 'the level of the run is the highest active level')
  const own = Object.values(account.heroes).filter((hero) => hero.level !== account.runLevel)
  assert.ok(own.length <= activeIds.size, 'only active hero types can differ from the level of the run')
  for (const heroId of activeIds) assert.ok(account.heroes[gameData.heroes[heroId].id].level > 0, `active hero ${heroId} has no level`)
  for (let heroId = 0; heroId < gameData.heroes.length; heroId += 1) {
    if (!activeIds.has(heroId)) assert.equal(account.heroes[gameData.heroes[heroId].id].level, account.runLevel, `hero ${heroId} is not active`)
  }
})

test('the real account and the neutral account carry the same classified keys', REAL, async () => {
  const { account, neutralTeamAccount } = await load()
  const neutral = neutralTeamAccount(1, 0, gameData, models, 1)
  for (const key of Object.keys(neutral.levels)) assert.ok(Object.hasOwn(account.levels, key), `levels.${key}`)
  for (const key of Object.keys(neutral.flags)) assert.ok(Object.hasOwn(account.flags, key), `flags.${key}`)
  const id = gameData.heroes[0].id
  assert.deepEqual(Object.keys(neutral.heroes[id].attributes), Object.keys(account.heroes[id].attributes))
})

test('the reference wave can be set for the real save', REAL, async () => {
  const { raw, readTeamAccount, account } = await load()
  const other = readTeamAccount(raw, models, gameData, { referenceWave: 1000 })
  assert.equal(other.referenceWave, 1000)
  assert.equal(other.bestWave, account.bestWave)
})

// The decoded save has its personal fields dropped, so their values cannot be looked up in it. What can be
// shown is that the account holds no string but the vocabulary of the tables and the game data: a hero
// id, a perk id, a bonus name, the source, and the field names (keys) of the derived list.
test('every string in the account of the real save is a name from the tables or the game data', REAL, async () => {
  const { account, fields } = await load()
  const heroIds = new Set(gameData.heroes.map((hero) => hero.id))
  const perkIds = new Set(models.goalsMaps.mapPerks.perks.map((perk) => perk.perk))
  const bonuses = new Set(['empty', ...models.goalsMaps.placementBonuses.bonuses.map((bonus) => bonus.bonus)])
  const attributeNames = new Set([...fields.hero.rankAttributes, ...fields.hero.ascensionAttributes])
  const accountNames = new Set(fields.account.map((entry) => entry.field))
  const base = (key) => key.replace(/\[\d+\]$/, '')

  assert.equal(account.source, 'save')
  for (const [key, hero] of Object.entries(account.heroes)) {
    assert.ok(heroIds.has(key) && hero.heroId === key, 'a hero key and id from the game data')
    for (const name of Object.keys(hero.attributes)) assert.ok(attributeNames.has(name), 'an attribute name from hero-attributes.json')
  }
  for (const key of [...Object.keys(account.levels), ...Object.keys(account.flags)]) assert.ok(accountNames.has(base(key)), `a key that is no derived field: ${base(key)}`)
  for (const perks of Object.values(account.mapPerksEquipped)) for (const perk of perks) assert.ok(perkIds.has(perk), 'a perk id from goals-maps.json')
  for (const key of Object.keys(account.mapPerkLevels)) assert.ok(perkIds.has(key), 'a perk id from goals-maps.json')
  for (const slots of Object.values(account.placementSlots)) for (const slot of slots) assert.ok(bonuses.has(slot.bonus), 'a bonus name from goals-maps.json')

  const strings = []
  const collect = (value) => {
    if (typeof value === 'string') strings.push(value)
    else if (Array.isArray(value)) value.forEach(collect)
    else if (value && typeof value === 'object') Object.values(value).forEach(collect)
  }
  collect(account)
  const vocabulary = new Set(['save', ...heroIds, ...perkIds, ...bonuses])
  const foreign = strings.filter((text) => !vocabulary.has(text))
  assert.equal(foreign.length, 0, `${foreign.length} strings outside the vocabulary of the tables`)
  const text = JSON.stringify(account)
  for (const field of ['playerName', 'lastDeviceIdentifier', 'banTriggers', 'banReason', 'successfulServerBan', 'accCreationDate']) {
    assert.ok(!text.includes(field), `${field} is in the account`)
  }
})
