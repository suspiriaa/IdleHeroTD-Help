// The mastery accumulators of the ballista and the veteran (skill-mastery.json accumulator): a copy of the
// type adds perLevel × mp × L (float32) on each kill of an enemy carrying the type's tag while its own skill is
// active and its own range covers the enemy, while below 100 steps, and is reset when its own active time
// ends; the enemy keeps the largest of the active copies covering it. The closed form takes the kills a
// copy's window covers as a Poisson stream: a kill in the window reads step × min(N, n), N the kills the
// copy covered earlier in the window.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'

const { accumulatorReads, accumulatorSpec, largestRead, meanSteps, readTails } = await loadTsModule('src/lib/team-eval/mastery-accumulator.ts')
const f = Math.fround

// The game's loop, replayed here on its own: add while m < step × 100, every value float32.
function replay(perLevel, mp, level) {
  const step = f(f(f(perLevel) * f(mp)) * level)
  const limit = f(step * 100)
  let m = 0
  let steps = 0
  while (m < limit) {
    m = f(m + step)
    steps += 1
  }
  return { step, steps, cap: m }
}

test('the float32 replay of m += step while m < step × 100 stops after 100 or 101 steps', () => {
  const rows = [
    // [perLevel, mp, L, step, steps, cap] (forensics task8-mastery.md §2.2)
    [0.002, 1, 1, 0.0020000001, 100, 0.2000000],
    [0.002, 1, 10, 0.0200000, 101, 2.0199988],
    [0.002, 1.5, 7, 0.0210000, 100, 2.1000016],
    [0.002, 2.2, 25, 0.1100000, 101, 11.1099977],
    [0.005, 1, 1, 0.0050000, 101, 0.5049997],
    [0.005, 1, 10, 0.0500000, 100, 5.0000010],
    [0.005, 1.5, 7, 0.0525000, 101, 5.3024950],
    [0.005, 2.2, 25, 0.2750000, 101, 27.7749748],
  ]
  for (const [perLevel, mp, level, step, steps, cap] of rows) {
    const spec = accumulatorSpec(perLevel, f(mp), level, 100)
    assert.deepEqual(spec, replay(perLevel, mp, level), `${perLevel} ${mp} ${level}`)
    assert.ok(Math.abs(spec.step - step) < 5e-8 * Math.max(1, step), `${perLevel} ${mp} ${level}: step ${spec.step}`)
    assert.equal(spec.steps, steps, `${perLevel} ${mp} ${level}: steps`)
    assert.ok(Math.abs(spec.cap - cap) < 5e-7 * Math.max(1, cap), `${perLevel} ${mp} ${level}: cap ${spec.cap}`)
  }
})

test('the accumulator is neutral at mastery level 0 and refuses a cap the loop cannot reach in 100 or 101 steps', () => {
  assert.deepEqual(accumulatorSpec(0.005, 1.5, 0, 100), { step: 0, steps: 0, cap: 0 })
  assert.throws(() => accumulatorSpec(0.005, 1.5, 7, 0), /cap/)
  assert.throws(() => accumulatorSpec(0.005, 1.5, 7, Number.NaN), /cap/)
})

const pmf = (mean, at) => {
  let p = Math.exp(-mean)
  for (let j = 1; j <= at; j += 1) p *= mean / j
  return p
}
// P(K ≥ k) of K ~ Poisson(lambda), summed term by term.
const atLeastBrute = (lambda, k) => 1 - Array.from({ length: k }, (_, j) => pmf(lambda, j)).reduce((a, b) => a + b, 0)

// E[Σ_{k=1..K} min(k − 1, n)] / Λ by summing the Poisson law term by term.
function bruteMean(lambda, steps) {
  let sum = 0
  for (let k = 1; k < 200; k += 1) sum += atLeastBrute(lambda, k) * Math.min(k - 1, steps)
  return sum / lambda
}

test('meanSteps: the kill-weighted mean step count of a window of Poisson(Λ) kills', () => {
  // forensics task8-mastery.md §7 B (Λ, n, mean)
  const rows = [
    [1, 100, 0.5], [5, 100, 2.5], [20, 100, 10], [50, 100, 25], [101, 100, 50.2236], [101, 101, 50.2632],
    [150, 100, 66.3333], [300, 100, 83.1667], [1000, 100, 94.95], [1000, 101, 95.849],
  ]
  for (const [lambda, steps, mean] of rows) assert.ok(Math.abs(meanSteps(lambda, steps) - mean) < 1e-3, `${lambda} ${steps}: ${meanSteps(lambda, steps)}`)
  for (const [lambda, steps] of [[0.5, 5], [3, 5], [12, 10], [40, 30]]) {
    assert.ok(Math.abs(meanSteps(lambda, steps) - bruteMean(lambda, steps)) < 1e-9, `${lambda} ${steps}`)
  }
  // Without kills the window reads nothing.
  assert.equal(meanSteps(0, 100), 0)
  assert.equal(meanSteps(5, 0), 0)
})

test('the multipliers of the review: ballista 1.21 and veteran 1.525 at Λ 20, veteran 5.40 at Λ 300', () => {
  const ballista = accumulatorSpec(0.002, f(1.5), 7, 100)
  const veteran = accumulatorSpec(0.005, f(1.5), 7, 100)
  assert.ok(Math.abs(1 + ballista.step * meanSteps(20, ballista.steps) - 1.21) < 1e-6)
  assert.ok(Math.abs(1 + veteran.step * meanSteps(20, veteran.steps) - 1.525) < 1e-6)
  assert.ok(Math.abs(1 + veteran.step * meanSteps(300, veteran.steps) - 5.4010749) < 1e-3)
})

// P(X ≥ j), X = min(k − 1, n) read by a kill of the window, kill-weighted, by summing the Poisson law.
function bruteTails(lambda, steps) {
  const tails = Array.from({ length: steps }, () => 0)
  for (let k = 1; k < 200; k += 1) {
    const atLeast = atLeastBrute(lambda, k)
    for (let j = 1; j <= Math.min(k - 1, steps); j += 1) tails[j - 1] += atLeast / lambda
  }
  return tails
}

test('readTails: the kill-weighted law of the steps a kill reads, whose sum is meanSteps', () => {
  for (const [lambda, steps] of [[3, 5], [12, 10], [40, 30], [0.5, 10]]) {
    const tails = readTails(lambda, steps)
    const brute = bruteTails(lambda, steps)
    tails.forEach((tail, j) => assert.ok(Math.abs(tail - brute[j]) < 1e-9, `${lambda} ${steps} j ${j + 1}: ${tail} vs ${brute[j]}`))
    assert.ok(Math.abs(tails.reduce((a, b) => a + b, 0) - meanSteps(lambda, steps)) < 1e-9, `${lambda} ${steps}: sum`)
    tails.forEach((tail, j) => assert.ok(tail <= (j > 0 ? tails[j - 1] : 1) + 1e-15, 'non-increasing'))
  }
  assert.deepEqual(readTails(0, 3), [0, 0, 0])
})

test('largestRead: the mean of the largest of independent reads, at least the largest mean', () => {
  const a = readTails(20, 100)
  const b = readTails(30, 100)
  const sum = (tails) => tails.reduce((x, y) => x + y, 0)
  assert.equal(largestRead([a]), sum(a))
  const both = largestRead([a, b])
  assert.ok(both > Math.max(sum(a), sum(b)))
  assert.ok(Math.abs(both - a.reduce((total, tail, j) => total + 1 - (1 - tail) * (1 - b[j]), 0)) < 1e-12)
  assert.equal(largestRead([]), 0)
})

test("accumulatorReads: a copy counts only the tagged kills it covers in its own window, whatever the other copies do (by::zt IL_323C-IL_325A)", () => {
  // A copy grows only while its own skill is active and its own range covers the death, so it starts each
  // window at 0 and its read is the one it has alone. Two death points; the first copy covers A, the second
  // A and B, the third B.
  const spec = accumulatorSpec(0.002, f(1.5), 7, 100)
  const [A, B] = [{ x: 0, z: 0 }, { x: 10, z: 0 }]
  const deaths = [{ point: A, perWave: 60 }, { point: B, perWave: 30 }]
  const copy = (covered) => ({ uptime: 0.5, activeTime: 10, covers: (point) => covered.includes(point) })
  const copies = [copy([A]), copy([A, B]), copy([B])]
  const seconds = 40
  const together = accumulatorReads(spec, copies, deaths, seconds)
  copies.forEach((one, at) => assert.deepEqual(together[at], accumulatorReads(spec, [one], deaths, seconds)[0], `copy ${at}`))
  // Its window of A = 10 s covers 60 / 40 × 10 = 15 tagged kills of A on average.
  assert.ok(Math.abs(together[0].mean - spec.step * meanSteps(15, spec.steps)) < 1e-12, `copy 0: ${together[0].mean}`)
  // Three copies at the same place read what one reads there.
  const same = accumulatorReads(spec, [copies[1], copies[1], copies[1]], deaths, seconds)
  for (const read of same) assert.deepEqual(read, together[1])
})

test('largestRead: a copy that reads nothing adds nothing, whichever place it has', () => {
  const law = readTails(20, 100)
  const sum = law.reduce((x, y) => x + y, 0)
  assert.ok(Math.abs(largestRead([[], law]) - sum) < 1e-12)
  assert.ok(Math.abs(largestRead([law, []]) - sum) < 1e-12)
})
