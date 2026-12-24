// validateGameData checks a built payload structurally and against the reviewed build's expectations.
// The last tests check the shipped src/data/game-data.json, src/data/map-data.json,
// src/data/upgrade-data.json, the pictures under public/game-assets/ and pipeline/expectations.json;
// they need no game files, so every contributor runs them.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { buildGameData } from '../scripts/pipeline/build-game-data.mjs'
import { referencedAssets, validateMapData } from '../scripts/pipeline/build-map-data.mjs'
import { referencedUpgradeAssets, validateUpgradeData } from '../scripts/pipeline/build-upgrade-data.mjs'
import { findMissingFiles } from '../scripts/pipeline/publish.mjs'
import { validateGameData } from '../scripts/pipeline/validate.mjs'
import { ROOT } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const fixture = (name) => readJson(path.join(import.meta.dirname, 'fixtures', name))

// Built at runtime so this file holds no literal user path (npm run check:public scans it).
const BS = String.fromCharCode(92)

const GUID = 'b'.repeat(32)
const EXPECTATIONS = { buildGuid: GUID, heroCount: 2, synergyCount: 2, milestoneLevelCount: 2, combatStyleCellCount: 2 }

const validPayload = () =>
  buildGameData({
    master: fixture('mini-master.json'),
    amounts: fixture('mini-amounts.json'),
    source: { buildGuid: GUID, steamBuildId: null, unityVersion: '6000.0.0f1', label: null },
  })

test('valid payload gives no errors', () => {
  assert.deepEqual(validateGameData(validPayload()), [])
  assert.deepEqual(validateGameData(validPayload(), EXPECTATIONS), [])
})

test('used synergy cell with baseAmount null is reported with the cell', () => {
  const payload = validPayload()
  payload.synergies[0].baseAmount = null

  const errors = validateGameData(payload)

  assert.equal(errors.length, 1)
  assert.match(errors[0], /synergy:attSpeed_global#1/)
})

test('used milestone cell without a numeric baseAmount is reported with the cell and hero', () => {
  const payload = validPayload()
  payload.heroes[1].milestones[0].baseAmount = Number.NaN
  payload.heroes[0].milestones[1].baseAmount = '5'

  const errors = validateGameData(payload)

  assert.equal(errors.length, 2)
  assert.ok(errors.some((error) => error.includes('milestone:killExp_global#0') && error.includes('beta')))
  assert.ok(errors.some((error) => error.includes('milestone:killExp_global#1') && error.includes('alpha')))
})

test('a synergy cell shared by several synergies is reported once', () => {
  const payload = validPayload()
  payload.synergies.push({ ...payload.synergies[0], id: 'attSpeed_global::other', baseAmount: null })
  payload.synergies[0].baseAmount = null

  assert.equal(validateGameData(payload).length, 1)
})

test('empty milestoneLevels is an error', () => {
  const payload = { ...validPayload(), milestoneLevels: [] }

  assert.match(validateGameData(payload).join('\n'), /milestoneLevels/)
})

test('synergy member that is not a known hero is an error', () => {
  const payload = validPayload()
  payload.synergies[1].memberIds = ['alpha', 'ghost']

  const errors = validateGameData(payload)

  assert.equal(errors.length, 1)
  assert.match(errors[0], /ghost/)
})

test('empty combatStyleUnlockRanks is an error', () => {
  const payload = { ...validPayload(), combatStyleUnlockRanks: {} }

  assert.match(validateGameData(payload).join('\n'), /combatStyleUnlockRanks/)
})

test('a path in source is an error', () => {
  const payload = validPayload()
  payload.source = { ...payload.source, label: 'C:' + BS + 'Users' + BS + 'someone' + BS + 'game' }

  assert.match(validateGameData(payload).join('\n'), /source/)
})

test('a numeric hero stat that is not a finite number is reported with the hero and stat', () => {
  const payload = validPayload()
  payload.heroes[0].baseCost = { fakeValue: 5 }
  payload.heroes[0].baseDpsRatio = Number.POSITIVE_INFINITY
  payload.heroes[1].baseSkillCooldownTime = null
  delete payload.heroes[1].skillDurationTimeEffect
  payload.heroes[1].rarity = '2'

  assert.deepEqual(validateGameData(payload), [
    'hero alpha: baseCost is [object Object], not a finite number',
    'hero alpha: baseDpsRatio is Infinity, not a finite number',
    'hero beta: rarity is "2", not a finite number',
    'hero beta: skillDurationTimeEffect is undefined, not a finite number',
    'hero beta: baseSkillCooldownTime is null, not a finite number',
  ])
})

test('every numeric hero stat is checked; text stats are not', () => {
  const stats = [
    'rarity', 'heroClassIndex', 'baseCost', 'baseDpsRatio', 'baseAttSpeed', 'baseRangeRatio', 'baseCritChance',
    'skillDurationTimeEffect', 'baseSkillCooldownTime', 'baseSkillActiveTime',
  ]
  const payload = validPayload()
  for (const stat of stats) payload.heroes[0][stat] = Number.NaN
  payload.heroes[0].skillTitle = 'any text'

  const errors = validateGameData(payload)

  assert.equal(errors.length, stats.length)
  for (const stat of stats) assert.ok(errors.some((error) => error.includes(`: ${stat} is NaN`)), `${stat} is not checked`)
})

test('a milestone without a numeric level is reported per index with its heroes', () => {
  const payload = validPayload()
  payload.heroes[0].milestones[1].level = null
  payload.heroes[1].milestones[1].level = undefined
  payload.heroes[1].milestones[0].level = '25'

  assert.deepEqual(validateGameData(payload), [
    'milestone #1 has no numeric level (heroes: alpha, beta)',
    'milestone #0 has no numeric level (heroes: beta)',
  ])
})

test('a synergy without a numeric requiredRank is reported with its slot', () => {
  const payload = validPayload()
  payload.synergies[0].requiredRank = null
  payload.synergies[1].requiredRank = Number.NaN

  assert.deepEqual(validateGameData(payload), [
    'synergy slot 1: requiredRank is null, not a finite number (1 synergy)',
    'synergy slot 3: requiredRank is NaN, not a finite number (1 synergy)',
  ])
})

test('a milestoneLevels entry that is not a finite number is an error', () => {
  const payload = { ...validPayload(), milestoneLevels: [25, null] }

  assert.deepEqual(validateGameData(payload), ['milestoneLevels has an entry that is not a finite number: [25, null]'])
})

test('rankOptions must be a non-empty ascending list of finite numbers', () => {
  const errorsFor = (rankOptions) => validateGameData({ ...validPayload(), rankOptions })

  assert.deepEqual(errorsFor([]), ['rankOptions is empty'])
  assert.deepEqual(errorsFor(undefined), ['rankOptions is empty'])
  assert.deepEqual(errorsFor([1, 50, 15]), ['rankOptions is not an ascending list of finite numbers: [1, 50, 15]'])
  assert.deepEqual(errorsFor([1, 15, 15]), ['rankOptions is not an ascending list of finite numbers: [1, 15, 15]'])
  assert.deepEqual(errorsFor([1, '15']), ['rankOptions is not an ascending list of finite numbers: [1, "15"]'])
  assert.deepEqual(errorsFor([1, Number.NaN]), ['rankOptions is not an ascending list of finite numbers: [1, NaN]'])
  assert.deepEqual(errorsFor([1]), [])
})

test('expectation heroCount 43 is reported', () => {
  const errors = validateGameData(validPayload(), { ...EXPECTATIONS, heroCount: 43 })

  assert.equal(errors.length, 1)
  assert.match(errors[0], /heroCount/)
  assert.match(errors[0], /43/)
})

test('every counted expectation is checked', () => {
  const errors = validateGameData(validPayload(), {
    ...EXPECTATIONS,
    synergyCount: 3,
    ownedSynergyCount: 4,
    milestoneLevelCount: 17,
    combatStyleCellCount: 28,
  })

  for (const name of ['synergyCount', 'ownedSynergyCount', 'milestoneLevelCount', 'combatStyleCellCount']) {
    assert.ok(errors.some((error) => error.includes(name)), `${name} is not reported`)
  }
})

test('a different buildGuid is an unreviewed build', () => {
  const errors = validateGameData(validPayload(), { ...EXPECTATIONS, buildGuid: 'c'.repeat(32) })

  assert.equal(errors.length, 1)
  assert.match(errors[0], /unreviewed build/)
})

test('expectations are optional per field', () => {
  assert.deepEqual(validateGameData(validPayload(), { heroCount: 2 }), [])
})

test('the map expectations are left to the map data check', () => {
  const mapExpectations = { mapCount: 8, placementsPerMap: 11, heroArtCount: 43 }

  assert.deepEqual(validateGameData(validPayload(), { ...EXPECTATIONS, ...mapExpectations }), [])
})

// ---- the shipped files (no game files needed) ----

const SHIPPED_EXPECTATIONS = readJson(path.join(ROOT, 'pipeline', 'expectations.json'))
const SHIPPED_DATA = readJson(path.join(ROOT, 'src', 'data', 'game-data.json'))
const SHIPPED_MAP_DATA = readJson(path.join(ROOT, 'src', 'data', 'map-data.json'))
const SHIPPED_UPGRADE_DATA = readJson(path.join(ROOT, 'src', 'data', 'upgrade-data.json'))
const UPGRADE_MODEL = readJson(path.join(ROOT, 'pipeline', 'upgrade-model.json'))
const SHIPPED_ASSETS = path.join(ROOT, 'public', 'game-assets')

// Shape only: the values change with every reviewed build (see the README, "new game build").
test('pipeline/expectations.json has the expected shape', () => {
  const {
    buildGuid, steamBuildId, label, unityVersion, heroCount, synergyCount, ownedSynergyCount, milestoneLevelCount,
    combatStyleCellCount, mapCount, placementsPerMap, heroArtCount, upgradeCellCounts,
  } = SHIPPED_EXPECTATIONS

  assert.deepEqual(Object.keys(SHIPPED_EXPECTATIONS).sort(), [
    'buildGuid', 'combatStyleCellCount', 'heroArtCount', 'heroCount', 'label', 'mapCount', 'milestoneLevelCount',
    'ownedSynergyCount', 'placementsPerMap', 'steamBuildId', 'synergyCount', 'unityVersion', 'upgradeCellCounts',
  ])
  assert.match(buildGuid, /^[0-9a-f]{32}$/, 'buildGuid is a 32-digit hex GUID')
  assert.ok(steamBuildId === null || /^\d+$/.test(steamBuildId), 'steamBuildId is null or a numeric string')
  assert.ok(typeof label === 'string' && label.trim() !== '', 'label is a non-empty string')
  assert.match(unityVersion, /^\d+\.\d+\.\d+[a-z]\d+$/)
  const counts = {
    heroCount, synergyCount, ownedSynergyCount, milestoneLevelCount, combatStyleCellCount, mapCount, placementsPerMap, heroArtCount,
  }
  for (const [name, count] of Object.entries(counts)) {
    assert.ok(Number.isInteger(count) && count > 0, `${name} is a positive integer`)
  }
  assert.equal(heroArtCount, heroCount, 'every hero has a picture')
  assert.deepEqual(Object.keys(upgradeCellCounts), Object.keys(UPGRADE_MODEL.trees), 'one cell count per upgrade tree')
  for (const [tree, count] of Object.entries(upgradeCellCounts)) {
    assert.ok(Number.isInteger(count) && count > 0, `upgradeCellCounts.${tree} is a positive integer`)
  }
})

test('the shipped src/data/game-data.json passes validation against pipeline/expectations.json', () => {
  assert.deepEqual(validateGameData(SHIPPED_DATA, SHIPPED_EXPECTATIONS), [])
  assert.equal(SHIPPED_DATA.source.label, SHIPPED_EXPECTATIONS.label, 'the shipped data carries the reviewed build label')
})

test('the shipped src/data/map-data.json passes validation against pipeline/expectations.json', () => {
  assert.deepEqual(validateMapData(SHIPPED_MAP_DATA, SHIPPED_EXPECTATIONS), [])
})

test('the shipped map data carries the source of the shipped game data', () => {
  assert.deepEqual(SHIPPED_MAP_DATA.source, SHIPPED_DATA.source)
})

test('the shipped map data describes the heroes of the shipped game data', () => {
  assert.deepEqual(Object.keys(SHIPPED_MAP_DATA.heroes), SHIPPED_DATA.heroes.map((hero) => hero.id))
})

test('every picture the shipped map data refers to exists under public/game-assets/', () => {
  const pictures = referencedAssets(SHIPPED_MAP_DATA)

  assert.ok(pictures.length > 0, 'the map data refers to no picture at all')
  assert.deepEqual(findMissingFiles(SHIPPED_ASSETS, pictures), [])
})

test('the shipped src/data/upgrade-data.json passes validation against the upgrade model and the expectations', () => {
  assert.deepEqual(validateUpgradeData(SHIPPED_UPGRADE_DATA, UPGRADE_MODEL, SHIPPED_EXPECTATIONS), [])
})

test('the shipped upgrade data carries the source of the shipped game data', () => {
  assert.deepEqual(SHIPPED_UPGRADE_DATA.source, SHIPPED_DATA.source)
})

test('every currency icon the shipped upgrade data refers to exists under public/game-assets/', () => {
  const icons = referencedUpgradeAssets(SHIPPED_UPGRADE_DATA)

  assert.ok(icons.length > 0, 'the upgrade data refers to no icon at all')
  assert.deepEqual(findMissingFiles(SHIPPED_ASSETS, icons), [])
})
