// Enemy base HP per wave (cf::bau): growth = base x band x bhc, HP = Round((HP + 4) x (1 + growth))
// from HP 10 at the start of a run, with the skip chance taken as its expected effect.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT } from './helpers/env.mjs'

const { growth, log10HpAt, nextWaveHpLog10, reachableWave } = await loadTsModule('src/lib/economy/enemy-hp.ts')

const model = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'upgrade-model.json'), 'utf8'))
const formula = model.formulas.enemyHp
const curve = (bhc = 1, skipChance = 0) => ({ bhc, skipChance, model })

const near = (actual, expected, epsilon) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not within ${epsilon} of ${expected}`)

test('growth matches the band table at waves 1, 5, 10, 99, 100, 499, 500, 2999, 3000, 32749', () => {
  const table = [
    [1, 0.04 * 0.7],
    [5, 0.1 * 0.7],
    [10, 0.25 * 0.7],
    [99, 0.04 * 0.7],
    [100, 0.25 * 0.8],
    [499, 0.04 * 1],
    [500, 0.25 * 0.9],
    [2999, 0.04 * 0.4],
    [3000, 0.25 * 0.3],
    [32749, 0.04 * 0.3],
  ]
  for (const [wave, expected] of table) near(growth(wave, 1, formula), expected, 1e-7)
  near(growth(3000, 0.995, formula), 0.25 * 0.3 * 0.995, 1e-7)
  near(growth(755, 0.9, formula), 0.1 * 0.8 * 0.9, 1e-7)
})

// The recurrence written out with plain numbers: every wave below 100 is in the 0.7 band.
function plainHpList(lastWave) {
  const list = [10]
  for (let wave = 2; wave <= lastWave; wave++) {
    const base = wave % 10 === 0 ? 0.25 : wave % 5 === 0 ? 0.1 : 0.04
    list.push(Math.round((list.at(-1) + 4) * (1 + base * 0.7)))
  }
  return list
}

test('log10HpAt(1..30) matches the exact Round((hp+4)(1+g)) recurrence from 10', () => {
  const golden = plainHpList(30)
  assert.deepEqual(golden.slice(0, 10), [10, 14, 19, 24, 30, 35, 40, 45, 50, 63])
  assert.equal(golden[29], 293)
  for (let wave = 1; wave <= 30; wave++) {
    assert.equal(Math.round(10 ** log10HpAt(wave, curve())), golden[wave - 1], `wave ${wave}`)
  }
})

test('log10HpAt above 3000 grows ~log10(1.2181) per 10 waves', () => {
  for (const wave of [3000, 5000, 32740, 100000, 2_000_000]) {
    near(log10HpAt(wave + 10, curve()) - log10HpAt(wave, curve()), Math.log10(1.2181), 1e-4)
  }
  // The expected skip scales the growth exponent: 3% skip keeps 97% of it.
  near(log10HpAt(5010, curve(1, 3)) - log10HpAt(5000, curve(1, 3)), 0.97 * Math.log10(1.2181192), 1e-6)
  // A lower bhc slows the growth.
  assert.ok(log10HpAt(5000, curve(0.95)) < log10HpAt(5000, curve()))
})

test('log10HpAt steps by log10(1 + growth) once HP is large, across the switch to log space', () => {
  for (let wave = 401; wave <= 900; wave++) {
    const step = log10HpAt(wave, curve()) - log10HpAt(wave - 1, curve())
    near(step, Math.log10(1 + growth(wave, 1, formula)), 1e-6)
  }
})

test('nextWaveHpLog10 steps one wave exactly: integers while small, log space when large', () => {
  for (let wave = 2; wave <= 700; wave++) {
    near(nextWaveHpLog10(log10HpAt(wave - 1, curve()), wave, 1, formula), log10HpAt(wave, curve()), 1e-9)
  }
  // The game adds the 1 in single precision too (num17 += 1f).
  near(nextWaveHpLog10(200, 3000, 1, formula), 200 + Math.log10(Math.fround(1 + growth(3000, 1, formula))), 1e-12)
})

test('reachableWave is the inverse of log10HpAt', () => {
  for (const params of [curve(), curve(0.95, 3), curve(1, 13.5)]) {
    for (const wave of [1, 2, 29, 30, 99, 534, 535, 536, 750, 1000, 2999, 3000, 32749, 250000]) {
      const at = log10HpAt(wave, params)
      assert.equal(reachableWave(at, params), wave, `wave ${wave}`)
      assert.equal(reachableWave(at - 1e-9, params), wave - 1, `below wave ${wave}`)
    }
  }
  assert.equal(reachableWave(0, curve()), 0)
  assert.equal(reachableWave(-Infinity, curve()), 0)
})

test('log10HpAt and reachableWave reject waves and targets that are not numbers', () => {
  assert.throws(() => log10HpAt(10.5, curve()), RangeError)
  assert.throws(() => reachableWave(Number.NaN, curve()), RangeError)
})
