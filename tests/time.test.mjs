// src/lib/time/: the rank exp a hero needs, the speed the game runs at, the measured rates, how long a buy takes
// at a rate, what a stay away pays, and the save fields those read. The rank exp values below were worked out by
// hand from the constants of ci::bcb (pipeline/time-model.json rankExp), not taken from the code under test.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'
import { bigDouble, obscuredInt } from './helpers/save.mjs'

const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(ROOT, ...parts), 'utf8'))
const MODEL = readJson('pipeline', 'time-model.json')
const { expToRank, rankFromExp, requiredRankExp } = await loadTsModule('src/lib/time/rank-exp.ts')
const { gameSpeedOf, highestSpeedSetting, realSeconds } = await loadTsModule('src/lib/time/game-speed.ts')
const { hoursTo, rampOf } = await loadTsModule('src/lib/time/rates.ts')
const { offlineGain } = await loadTsModule('src/lib/time/offline.ts')
const { readTimeSave, timeSaveFields } = await loadTsModule('src/lib/time/read.ts')

const close = (actual, expected, where = '') => assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)), `${where} ${actual} != ${expected}`)

// ---- rank exp (ci::bcb) ----

test('rank exp without ascension: 1000 × (r − 1)^3, × (1 + r × 0.05) above 2, × each step above its threshold', () => {
  close(requiredRankExp(1, 0, MODEL), 0)
  close(requiredRankExp(2, 0, MODEL), 1000, 'r 2 is not above 2:')
  close(requiredRankExp(3, 0, MODEL), 8000 * 1.15)
  close(requiredRankExp(100, 0, MODEL), 970299000 * 6, 'r 100 is not above 100:')
  close(requiredRankExp(101, 0, MODEL), 1e9 * 6.05 * 1.02)
  close(requiredRankExp(251, 0, MODEL), 1.5625e10 * 13.55 * 4.02 * 1.01)
  // r 5001: every step, the 5000 high step once.
  const steps = [[100, 0.02], [250, 0.01], [400, 0.01], [500, 0.01], [1000, 0.01], [1500, 0.02], [2000, 0.03], [2500, 0.05], [3000, 0.07], [3500, 0.1], [4250, 0.13], [4500, 0.15], [4750, 0.2]]
  const byHand = steps.reduce((value, [t, s]) => value * (1 + (5001 - t) * s), 1000 * 5000 ** 3 * (1 + 5001 * 0.05)) * 1.25
  close(requiredRankExp(5001, 0, MODEL), byHand)
})

test('rank exp of an ascended hero: 8.9e40 × Π(10 + i) / 5000^3 × (r − 1)^3, and the 5000 step applies twice', () => {
  close(requiredRankExp(2, 1, MODEL), 8.9e41 / 1.25e11)
  close(requiredRankExp(5001, 1, MODEL), 8.9e41 * 1.25 * 1.25)
  close(requiredRankExp(5001, 2, MODEL), 8.9e40 * 10 * 11 * 1.5625)
  close(requiredRankExp(5000, 1, MODEL), 8.9e41 / 1.25e11 * 4999 ** 3, 'r 5000 is not above 5000:')
})

test('a rank is the highest one the exp reaches; the exp to a target rank is what is still missing', () => {
  assert.equal(rankFromExp(0, 0, MODEL), 1)
  assert.equal(rankFromExp(999, 0, MODEL), 1)
  assert.equal(rankFromExp(1000, 0, MODEL), 2)
  assert.equal(rankFromExp(9199, 0, MODEL), 2)
  assert.equal(rankFromExp(9200, 0, MODEL), 3)
  assert.equal(expToRank(500, 3, 0, MODEL), 9200 - 500)
  assert.equal(expToRank(9200, 3, 0, MODEL), 0, 'already there')
  assert.equal(expToRank(20000, 2, 0, MODEL), 0, 'past it')
  for (const rank of [2, 57, 999, 3500, 6100]) assert.equal(rankFromExp(requiredRankExp(rank, 0, MODEL), 0, MODEL), rank, String(rank))
})

// ---- game speed ----

test('game speed: the setting; rune master (and wave perks) only above a setting of 1; the spell multiplies; at most 17.5', () => {
  assert.equal(gameSpeedOf({ setting: 1, runeMaster: 5 }, MODEL), 1)
  close(gameSpeedOf({ setting: 6, runeMaster: 5 }, MODEL), 7)
  close(gameSpeedOf({ setting: 6, runeMaster: 5, wavePerk: 3, wavePerkEffect: 2 }, MODEL), 10)
  close(gameSpeedOf({ setting: 6, runeMaster: 0, spellLevel: 4 }, MODEL), 6 * 1.4)
  close(gameSpeedOf({ setting: 6, runeMaster: 0, spellLevel: 40 }, MODEL), 6 * 2.5, 'the spell level counts up to 15:')
  assert.equal(gameSpeedOf({ setting: 12, runeMaster: 10, spellLevel: 15 }, MODEL), 17.5)
  assert.equal(highestSpeedSetting([1, 2, 0, 1], MODEL, false), 6)
  assert.equal(highestSpeedSetting([0, 0, 0, 0], MODEL, true), 6)
  assert.equal(realSeconds(36, 6), 6)
  assert.throws(() => realSeconds(10, 0))
})

// ---- rates ----

test('the rate ramp: nothing under a minute, 40% + 3% a minute, full from 20 minutes', () => {
  assert.equal(rampOf(59, MODEL), null)
  close(rampOf(60, MODEL), 0.43)
  close(rampOf(600, MODEL), 0.7)
  close(rampOf(1200, MODEL), 1)
  close(rampOf(7200, MODEL), 1)
})

test('hours to a cost at a rate: 0 when affordable, null without a rate, log space throughout', () => {
  assert.equal(hoursTo(5, 6, 3), 0)
  assert.equal(hoursTo(5, 5, 3), 0)
  assert.equal(hoursTo(5, 4, null), null)
  assert.equal(hoursTo(5, 4, -Infinity), null)
  close(hoursTo(6, -Infinity, 3), 1000)
  close(hoursTo(6, Math.log10(4e5), 5), 6)
  close(hoursTo(300, 299, 297), 900, 'amounts past the double range stay finite:')
})

// ---- offline ----

const OFFLINE = {
  secondsAway: 7200, hasPerk: false, wavesPerHour: 300, highestSetting: 6, runWave: 3000, bestWave: 3050, lastPassableWave: 3040,
  bestGoldLog10: 10, bestEnergy: 1e6, bestExp: 1e5, prestigeUnlocked: true, gemsLevel: 2, totalAscensions: 0, maxRankBeforeAscension: 1000,
  activeHeroes: ['archer', 'archer', 'mage'],
}

test('offline: waves until the threshold or the best wave, gold for every hour, energy and exp by the waves played', () => {
  const gain = offlineGain(OFFLINE, MODEL)
  assert.deepEqual([gain.seconds, gain.attemptedWaves, gain.waves], [7200, 600, 40])
  close(gain.goldLog10, Math.log10(2 * 1e10 * 0.007 * 1.2))
  close(gain.energy, 2 * 0.23 * 1e6 * 1.2, 'the stuck part pays in full once prestige is unlocked:')
  const f = 40 / 600
  close(gain.exp, Math.round((2 * f * 0.12 + 2 * (1 - f) * 0.06) * 1e5 * 1.2))
  close(gain.rankExpByHero.archer, 2 * Math.round(gain.exp * 0.1), 'two copies share one pool:')
  close(gain.rankExpByHero.mage, Math.round(gain.exp * 0.1))
})

test('offline: the cap, the minimum, the boost, the stuck factor before prestige, the exp factors and the wave fallback', () => {
  assert.equal(offlineGain({ ...OFFLINE, secondsAway: 179 }, MODEL), null)
  assert.equal(offlineGain({ ...OFFLINE, secondsAway: 40000 }, MODEL).seconds, 28800)
  assert.equal(offlineGain({ ...OFFLINE, secondsAway: 40000, hasPerk: true }, MODEL).seconds, 40000)
  assert.equal(offlineGain({ ...OFFLINE, runWave: 3045, lastPassableWave: 4000 }, MODEL).waves, 5, 'never past the best wave')
  const early = offlineGain({ ...OFFLINE, bestWave: 500, runWave: 400, lastPassableWave: 600 }, MODEL)
  close(early.goldLog10, Math.log10(2 * 1e10 * 0.007 * (1 + (1 - 500 / 2000)) * 1.2))
  const f = 40 / 600
  close(offlineGain({ ...OFFLINE, prestigeUnlocked: false }, MODEL).energy, Math.round((2 * f * 0.23 + 2 * (1 - f) * 0.23 * 0.5) * 1e6 * 1.2))
  const expAt = (extra) => offlineGain({ ...OFFLINE, ...extra }, MODEL).exp
  close(expAt({ totalAscensions: 1 }), Math.round((2 * f * 0.09 + 2 * (1 - f) * 0.045) * 1e5 * 1.2))
  close(expAt({ maxRankBeforeAscension: 3500 }), Math.round((2 * f * 0.105 + 2 * (1 - f) * 0.0525) * 1e5 * 1.2))
  assert.equal(offlineGain({ ...OFFLINE, wavesPerHour: 119 }, MODEL).attemptedWaves, 60 * 6 * 2, 'below 120 an hour: 60 × the highest setting')
  assert.equal(offlineGain({ ...OFFLINE, lastPassableWave: 2990 }, MODEL).waves, 0, 'a team that cannot pass the next wave stays')
})

// ---- the save ----

const saveWith = (extra = {}) => ({
  gameSpeedNormal: 6, runeMasterGameSpeed: 3, wavePerkGameSpeed: 0, spellGameSpeed: 4,
  researchGameSpeed: 1, prestigeGameSpeed: 1, techGameSpeed: 1, gemsGameSpeed: 0,
  trackedTime: 1800.5, trackedWaveGains: 900, trackedGoldGains_big: bigDouble(2.5, 40), trackedEnergyGains: 5e6, trackedExpGains: 2e5,
  currWavesPerHour: 1700, bestGoldPerHour_big: bigDouble(1, 41), bestEnergyPerHour: 1.2e7, bestExpPerHour: 4e5,
  iapOfflinePerk: false, gemsOfflineRewards: 2, functionUnlockedPrestige: true, statTotalAscensions: 0, lastTimePlayed: '12/24/2026 8:00:00 PM',
  statCurrRunHighestWave: 4120,
  listHeroDataPrefabs: [JSON.stringify({ rank: obscuredInt(3), ascensionLevel: obscuredInt(0), rankExp: 9300 }), JSON.stringify({ rank: obscuredInt(1), ascensionLevel: obscuredInt(1), rankExp: 0 })],
  ...extra,
})

test('the save fields the time model reads, and what readTimeSave makes of them', () => {
  const fields = timeSaveFields(MODEL)
  for (const field of ['gameSpeedNormal', 'runeMasterGameSpeed', 'trackedTime', 'trackedGoldGains_big', 'currWavesPerHour', 'iapOfflinePerk', 'listHeroDataPrefabs']) {
    assert.ok(fields.includes(field), field)
  }
  assert.deepEqual(fields, [...new Set(fields)].sort())
  const save = readTimeSave(saveWith(), MODEL)
  assert.deepEqual(save.speed, { setting: 6, runeMaster: 3, wavePerk: 0, spellLevel: 4, upgradeLevels: [1, 1, 1, 0] })
  assert.deepEqual({ ...save.tracked, goldLog10: undefined }, { seconds: 1800.5, waves: 900, goldLog10: undefined, energy: 5e6, exp: 2e5 })
  close(save.tracked.goldLog10, 40 + Math.log10(2.5))
  close(save.best.goldLog10, 41)
  assert.deepEqual([save.best.energy, save.best.exp, save.wavesPerHour], [1.2e7, 4e5, 1700])
  assert.deepEqual(save.offline, { hasPerk: false, gemsLevel: 2, prestigeUnlocked: true, totalAscensions: 0 })
  assert.deepEqual(save.heroes, [{ rank: 3, ascension: 0, rankExp: 9300 }, { rank: 1, ascension: 1, rankExp: 0 }])
  assert.equal(save.runHighestWave, 4120)
})

test('a missing save field is an explicit error naming it', () => {
  const raw = saveWith()
  delete raw.trackedTime
  delete raw.gemsOfflineRewards
  assert.throws(() => readTimeSave(raw, MODEL), (error) => {
    assert.equal(error.name, 'SaveFieldError')
    assert.deepEqual(error.fields, ['gemsOfflineRewards', 'trackedTime'])
    return true
  })
})

// ---- the owner's save (local) ----

const SAVE_FILE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')
const REAL = skipUnless(fs.existsSync(SAVE_FILE), 'requires forensics/NewUserData.v17.json (npm run save:decode)')

test('on a real save every hero stands at the rank its exp gives, and the time values are finite', REAL, () => {
  const save = readTimeSave(readJson('forensics', 'NewUserData.v17.json'), MODEL)
  assert.ok(save.heroes.length > 30)
  for (const [heroId, hero] of save.heroes.entries()) {
    assert.equal(rankFromExp(hero.rankExp, hero.ascension, MODEL), hero.rank, `HeroId ${heroId}`)
  }
  assert.ok(Number.isFinite(save.tracked.seconds) && save.tracked.seconds >= 0)
  assert.ok(Number.isFinite(gameSpeedOf({ setting: save.speed.setting, runeMaster: save.speed.runeMaster }, MODEL)))
  assert.ok(highestSpeedSetting(save.speed.upgradeLevels, MODEL, false) >= 2)
})
