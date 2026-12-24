// Big-number helpers of the economy model: amounts are carried as log10 because gold, prestige
// points and enemy HP go far past the range of a double.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'

const { log10Add, log10Sub, formatLog10 } = await loadTsModule('src/lib/economy/log-number.ts')

const near = (actual, expected, epsilon = 1e-12) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not within ${epsilon} of ${expected}`)

test('log10Add/Sub exact around 1e300 and with -Infinity', () => {
  near(log10Add(300, 300), 300 + Math.log10(2))
  near(log10Add(300, 299), 300 + Math.log10(1.1))
  near(log10Add(299, 300), 300 + Math.log10(1.1))
  near(log10Add(300, 280), 300)
  near(log10Add(400, 400), 400 + Math.log10(2))
  near(log10Add(1e6, 1e6 - 1), 1e6 + Math.log10(1.1), 1e-9)

  assert.equal(log10Add(-Infinity, 300), 300)
  assert.equal(log10Add(300, -Infinity), 300)
  assert.equal(log10Add(-Infinity, -Infinity), -Infinity)

  near(log10Sub(300 + Math.log10(2), 300), 300)
  near(log10Sub(300, 299), 300 + Math.log10(0.9))
  near(log10Sub(400 + Math.log10(3), 400 + Math.log10(2)), 400)
  assert.equal(log10Sub(300, 300), -Infinity)
  assert.equal(log10Sub(300, -Infinity), 300)
  assert.equal(log10Sub(-Infinity, -Infinity), -Infinity)
  assert.throws(() => log10Sub(299, 300), RangeError)
  assert.throws(() => log10Add(Number.NaN, 1), RangeError)
})

test('formatLog10 TR uses comma, 8.5e152 -> "8,5e152"; < 1e6 integers with thousands separator', () => {
  const big = 152 + Math.log10(8.5)
  assert.equal(formatLog10(big, 'tr'), '8,5e152')
  assert.equal(formatLog10(big, 'en'), '8.5e152')

  assert.equal(formatLog10(Math.log10(123456), 'tr'), '123.456')
  assert.equal(formatLog10(Math.log10(123456), 'en'), '123,456')
  assert.equal(formatLog10(Math.log10(999999), 'tr'), '999.999')
  assert.equal(formatLog10(Math.log10(42), 'en'), '42')
  assert.equal(formatLog10(0, 'tr'), '1')

  assert.equal(formatLog10(6, 'tr'), '1,0e6')
  assert.equal(formatLog10(6, 'en'), '1.0e6')
  // The rounded mantissa carries into the exponent: 9.96e10 is written 1.0e11, not 10.0e10.
  assert.equal(formatLog10(10 + Math.log10(9.96), 'en'), '1.0e11')

  assert.equal(formatLog10(-Infinity, 'tr'), '0')
  assert.throws(() => formatLog10(Number.NaN, 'en'), RangeError)
  assert.throws(() => formatLog10(Infinity, 'en'), RangeError)
})
