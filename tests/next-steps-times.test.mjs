// How long a step of "what to do now" takes (src/lib/next-steps/times.ts): a milestone's gold at the gold rate the
// game measured, a rank's exp at the hero's part of the exp rate, the best rates while the run's rates have not
// settled, and no time for rank exp while the run farms waves it has passed. Times never reorder the steps.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT } from './helpers/env.mjs'

const TIME_MODEL = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'time-model.json'), 'utf8'))
const { ratesSettled, stepTime } = await loadTsModule('src/lib/next-steps/times.ts')
const { requiredRankExp } = await loadTsModule('src/lib/time/rank-exp.ts')

const close = (actual, expected) => assert.ok(Math.abs(actual - expected) <= 1e-9 * Math.max(1, Math.abs(expected)), `${actual} != ${expected}`)

const TIME = {
  speed: { setting: 6, runeMaster: 0, wavePerk: 0, spellLevel: 0, upgradeLevels: [1, 1, 1, 1] },
  tracked: { seconds: 3600, waves: 1000, goldLog10: 50, energy: 1e6, exp: 1e5 },
  best: { goldLog10: 51, energy: 2e6, exp: 4e5 },
  wavesPerHour: 1000,
  offline: { hasPerk: false, gemsLevel: 0, prestigeUnlocked: true, totalAscensions: 0 },
  runHighestWave: 4999,
  heroes: [{ rank: 3, ascension: 0, rankExp: 9300 }, { rank: 1, ascension: 0, rankExp: 0 }],
}
const INPUTS = {
  goldLog10: 40,
  rates: { gold: { currentLog10: 42, bestLog10: 43 }, exp: { currentLog10: 5, bestLog10: 6 } },
  time: TIME,
  runWave: 5000,
  expShares: { archer: 0.25, mage: 0 },
  heroIndex: { archer: 0, mage: 1 },
}
const milestone = (goldLog10) => ({ kind: 'milestone', heroId: 'archer', from: 100, to: 200, goldLog10, patches: [[]] })
const rank = (heroId, to) => ({ kind: 'rank', heroId, from: 3, to, patches: [[]] })

test('the rates count as settled once the ramp is full (20 minutes of play since the prestige)', () => {
  assert.equal(ratesSettled(TIME, TIME_MODEL), true)
  assert.equal(ratesSettled({ ...TIME, tracked: { ...TIME.tracked, seconds: 1199 } }, TIME_MODEL), false)
  assert.equal(ratesSettled({ ...TIME, tracked: { ...TIME.tracked, seconds: 30 } }, TIME_MODEL), false)
})

test('a milestone: now when the balance covers it, else the missing gold over the current gold rate', () => {
  assert.deepEqual(stepTime(milestone(39), INPUTS, TIME_MODEL), { kind: 'now' })
  const time = stepTime(milestone(45), INPUTS, TIME_MODEL)
  assert.deepEqual({ ...time, hours: undefined }, { kind: 'hours', hours: undefined, rate: 'gold', basis: 'current' })
  close(time.hours, (1e45 - 1e40) / 1e42)
  assert.equal(stepTime(milestone(null), INPUTS, TIME_MODEL), null, 'a hero not placed in the run has no cost')
})

test('while the rates have not settled the best rates are used, and said so', () => {
  const early = { ...INPUTS, time: { ...TIME, tracked: { ...TIME.tracked, seconds: 300 } } }
  const time = stepTime(milestone(45), early, TIME_MODEL)
  assert.equal(time.basis, 'best')
  close(time.hours, (1e45 - 1e40) / 1e43)
  const noCurrent = { ...INPUTS, rates: { ...INPUTS.rates, gold: { currentLog10: null, bestLog10: 43 } } }
  assert.equal(stepTime(milestone(45), noCurrent, TIME_MODEL).basis, 'best', 'no current rate: the best one')
  const none = { ...INPUTS, rates: { ...INPUTS.rates, gold: { currentLog10: null, bestLog10: null } } }
  assert.deepEqual(stepTime(milestone(45), none, TIME_MODEL), { kind: 'noRate', rate: 'gold' })
})

test('a rank: the missing exp over the hero part of the exp rate, while the run pushes new waves', () => {
  const time = stepTime(rank('archer', 4), INPUTS, TIME_MODEL)
  assert.equal(time.rate, 'exp')
  close(time.hours, (requiredRankExp(4, 0, TIME_MODEL) - 9300) / (1e5 * 0.25))
  assert.deepEqual(stepTime(rank('archer', 3), INPUTS, TIME_MODEL), { kind: 'now' }, 'the exp is there')
  assert.deepEqual(stepTime(rank('mage', 2), INPUTS, TIME_MODEL), { kind: 'noKills' }, 'a hero that lands no kill gains no exp')
})

test('a rank while the run farms waves it has passed: no time, rank exp comes only on new waves', () => {
  assert.deepEqual(stepTime(rank('archer', 4), { ...INPUTS, runWave: 4999 }, TIME_MODEL), { kind: 'newWavesOnly' })
  assert.deepEqual(stepTime(rank('archer', 4), { ...INPUTS, runWave: 4200 }, TIME_MODEL), { kind: 'newWavesOnly' })
})

test('no time where nothing can be said: a mastery step, a hero the save lacks, no exp shares measured', () => {
  assert.equal(stepTime({ kind: 'mastery', heroId: 'archer', from: 1, to: 2, rankNeeded: 1000, patches: [[]] }, INPUTS, TIME_MODEL), null)
  assert.equal(stepTime(rank('nobody', 4), INPUTS, TIME_MODEL), null)
  assert.equal(stepTime(rank('archer', 4), { ...INPUTS, expShares: null }, TIME_MODEL), null)
})
