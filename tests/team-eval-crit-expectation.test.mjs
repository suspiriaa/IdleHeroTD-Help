// The crit expectation of cl::bkq (goals.json critExpectation): Σ weight × damage over the five outcomes. A
// weight of 0 adds nothing even when the damage product of its outcome overflows to Infinity (Infinity × 0 would
// be NaN and stop the DPS); finite inputs give the same sum as before, bit for bit.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'

const { critExpectation } = await loadTsModule('src/lib/team-eval/stats.ts')
const { createRng } = await loadTsModule('src/lib/rng.ts')

// The sum as cl::bkq takes it, without the guard.
const plain = ([w0, w1, w2, w3, w4], [c, s, u, d]) => w0 + c * w1 + c * s * w2 + c * s * u * w3 + c * s * u * d * w4

test('a zero weight drops its outcome, even when its damage product overflows', () => {
  assert.equal(critExpectation([1, 0, 0, 0, 0], [Infinity, Infinity, Infinity, Infinity]), 1)
  // d = 0: the divine weight is 0 while the divine damage product overflows
  const value = critExpectation([0.5, 0.25, 0.125, 0.125, 0], [2, 3, 1e300, 1e300])
  assert.ok(Number.isFinite(value), `${value}`)
  assert.equal(value, 0.5 + 2 * 0.25 + 6 * 0.125 + 6e300 * 0.125)
})

test('finite weights and damages give the plain sum bit for bit', () => {
  const draw = createRng(11)
  for (let trial = 0; trial < 200; trial += 1) {
    const weights = Array.from({ length: 5 }, () => (draw() < 0.2 ? 0 : draw()))
    const damages = Array.from({ length: 4 }, () => 1 + draw() * 10 ** Math.floor(draw() * 30))
    assert.equal(critExpectation(weights, damages), plain(weights, damages), `trial ${trial}`)
  }
})
