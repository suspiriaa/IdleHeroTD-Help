// readProgressSave (src/lib/next-steps/read.ts): the map in play, the default preset of each map, the
// ascension statistics and the weekly tasks, read once at decode time (pipeline/progress-model.json).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'

const { readProgressSave } = await loadTsModule('src/lib/next-steps/read.ts')
const MODEL = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'progress-model.json'), 'utf8'))
const GAME_DATA = JSON.parse(fs.readFileSync(path.join(ROOT, 'src', 'data', 'game-data.json'), 'utf8'))
const SAVE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')
const obscured = (value) => ({ currentCryptoKey: 5, hiddenValue: value ^ 5, fakeValue: value, fakeValueActive: true, inited: true })
const id = (index) => GAME_DATA.heroes[index].id

/** A save with the fields the reader needs: 42 prefab entries, a run on map 2, two weekly tasks. */
function toySave(change = {}) {
  return {
    onMapNum: 2,
    listDefaultPresets: [1, 2, 3, 0, 7, 1, 7],
    statHeroRanks: 150000,
    statTotalAscensions: 0,
    ascendedHeroList: [27, 3],
    listHeroDataActive: [],
    listHeroDataPrefabs: GAME_DATA.heroes.map((_, at) => JSON.stringify({ rank: obscured(100 + at), numCards: 3, highestRankBeforeAscension: at === 5 ? 5200 : 0 })),
    weeklyTasks: [0, 2],
    weeklyTasksTier: [1, 3],
    weeklyTasksCurrValue: [4, 9000],
    weeklyTasksReqValue: [5, 8000],
    weeklyTasksParamValue: [4, 30],
    ...change,
  }
}

test('reads the map in play, the default presets, the ascension statistics and the weekly tasks', () => {
  const save = readProgressSave(toySave(), MODEL, GAME_DATA)
  assert.equal(save.mapIndex, 2)
  assert.deepEqual(save.defaultPresets, [1, 2, 3, 0, 7, 1, 7])
  assert.deepEqual(save.ascension.ascended, [id(27), id(3)])
  assert.equal(save.ascension.heroRanks, 150000)
  assert.equal(save.ascension.totalAscensions, 0)
  assert.equal(save.ascension.highestRankBeforeAscension[id(5)], 5200)
  assert.equal(Object.keys(save.ascension.highestRankBeforeAscension).length, GAME_DATA.heroes.length)
  assert.deepEqual(save.weekly, [
    { task: 'reachWaveOnMap', tier: 1, current: 4, required: 5, param: 4 },
    { task: 'passWavesWithHero', tier: 3, current: 9000, required: 8000, param: 30 },
  ])
})

test('an obscured statistic is read through its key', () => {
  const save = readProgressSave(toySave({ statHeroRanks: obscured(212600), statTotalAscensions: obscured(2) }), MODEL, GAME_DATA)
  assert.deepEqual([save.ascension.heroRanks, save.ascension.totalAscensions], [212600, 2])
})

test('a missing field names itself; a weekly list of another length or an unknown task is a bad shape', () => {
  const { weeklyTasksTier: _, ...withoutTier } = toySave()
  assert.throws(() => readProgressSave(withoutTier, MODEL, GAME_DATA), (error) => error.name === 'SaveFieldError' && error.code === 'missing-fields' && error.fields.includes('weeklyTasksTier'))
  assert.throws(() => readProgressSave(toySave({ weeklyTasksReqValue: [5] }), MODEL, GAME_DATA), (error) => error.name === 'SaveFieldError' && error.code === 'bad-shape')
  assert.throws(() => readProgressSave(toySave({ weeklyTasks: [0, 26] }), MODEL, GAME_DATA), (error) => error.name === 'SaveFieldError' && error.code === 'bad-shape')
  assert.throws(() => readProgressSave(toySave({ ascendedHeroList: [42] }), MODEL, GAME_DATA), (error) => error.name === 'SaveFieldError' && error.code === 'bad-shape')
})

test('the error messages carry no save value', () => {
  try {
    readProgressSave(toySave({ weeklyTasks: [0, 9999] }), MODEL, GAME_DATA)
    assert.fail('no error')
  } catch (error) {
    assert.ok(!String(error.message).includes('9999'))
  }
})

test('the owner save reads ten weekly tasks of known members and seven default presets', skipUnless(fs.existsSync(SAVE), 'requires forensics/NewUserData.v17.json'), () => {
  const save = readProgressSave(JSON.parse(fs.readFileSync(SAVE, 'utf8')), MODEL, GAME_DATA)
  assert.equal(save.weekly.length, 10)
  assert.ok(save.weekly.every((task) => MODEL.weeklyTasks.members.includes(task.task) && task.required > 0))
  assert.equal(save.defaultPresets.length, 7)
  assert.ok(save.mapIndex >= 0 && save.mapIndex < 7)
})

test('with the time model the time part is read too; a save without one of its fields keeps the rest and has no times', () => {
  const TIME_MODEL = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'time-model.json'), 'utf8'))
  const prefabs = toySave().listHeroDataPrefabs.map((text) => JSON.stringify({ ...JSON.parse(text), ascensionLevel: obscured(0), rankExp: 0 }))
  const timeFields = {
    gameSpeedNormal: 4, runeMasterGameSpeed: 0, wavePerkGameSpeed: 0, spellGameSpeed: 0,
    researchGameSpeed: 1, prestigeGameSpeed: 0, techGameSpeed: 0, gemsGameSpeed: 1,
    trackedTime: 2400, trackedWaveGains: 300, trackedGoldGains_big: { mantissa: 1, exponent: 30 }, trackedEnergyGains: 10, trackedExpGains: 20,
    currWavesPerHour: 450, bestGoldPerHour_big: { mantissa: 1, exponent: 31 }, bestEnergyPerHour: 30, bestExpPerHour: 40,
    iapOfflinePerk: false, gemsOfflineRewards: 0, functionUnlockedPrestige: false, statCurrRunHighestWave: 7000,
    listHeroDataPrefabs: prefabs,
  }
  const save = readProgressSave(toySave(timeFields), MODEL, GAME_DATA, TIME_MODEL)
  assert.equal(save.time.runHighestWave, 7000)
  assert.equal(save.time.tracked.seconds, 2400)
  assert.equal(save.time.heroes.length, GAME_DATA.heroes.length)
  assert.deepEqual(save.weekly, readProgressSave(toySave(), MODEL, GAME_DATA).weekly, 'the rest is read as before')
  const { trackedTime, ...withoutOne } = timeFields
  assert.equal(readProgressSave(toySave(withoutOne), MODEL, GAME_DATA, TIME_MODEL).time, null)
  assert.equal(readProgressSave(toySave(timeFields), MODEL, GAME_DATA).time, null, 'without the time model: no times')
})
