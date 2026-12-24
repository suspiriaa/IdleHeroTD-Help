// The hero level recurrences of dl::bpv (upgrade-model.json formulas.heroLevel): each level is paid at the
// copy's cost, then the level damage becomes round((d + dpsAdd) × dpsGrowth) and the cost round((c + costAdd) ×
// r) with r = f32(1 + f32(costGrowthPerBhd × ci.bhy)), every value rounded by BigDouble::cfc. levels.ts plays
// the small values level by level and takes the closed form of the affine recurrence once they are large.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT } from './helpers/env.mjs'

const { advanceLevels, levelCostGrowth } = await loadTsModule('src/lib/next-steps/levels.ts')
const { bigRoundValue } = await loadTsModule('src/lib/team-eval/big.ts')
const RULE = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'upgrade-model.json'), 'utf8')).formulas.heroLevel
const f32 = Math.fround

/** The recurrence level by level in doubles: the sum of the values paid and the value after. */
function loop(start, levels, growth, add) {
  let value = start
  let total = 0
  for (let k = 0; k < levels; k += 1) {
    total += value
    value = bigRoundValue((value + add) * growth)
  }
  return { end: value, total }
}

test('the cost growth is f32(1 + f32(costGrowthPerBhd × bhy)) of the economy helper', () => {
  assert.equal(levelCostGrowth(RULE, 1), f32(1 + f32(f32(RULE.costGrowthPerBhd) * 1)))
  assert.equal(levelCostGrowth(RULE, 0.5), f32(1 + f32(f32(RULE.costGrowthPerBhd) * f32(0.5))))
})

test('small values follow the recurrence level by level, rounding included', () => {
  const growth = levelCostGrowth(RULE, 1)
  for (const [start, levels] of [[10, 1], [10, 25], [47, 120], [1e6, 300]]) {
    const { end, total } = loop(start, levels, growth, RULE.costAdd)
    const result = advanceLevels(Math.log10(start), levels, growth, RULE.costAdd)
    assert.ok(Math.abs(result.endLog10 - Math.log10(end)) < 1e-12, `end of ${levels} from ${start}`)
    assert.ok(Math.abs(result.sumLog10 - Math.log10(total)) < 1e-12, `sum of ${levels} from ${start}`)
  }
})

test('large values take the closed form within a relative 1e-9 of the loop', () => {
  for (const growth of [levelCostGrowth(RULE, 1), levelCostGrowth(RULE, 0.3), f32(RULE.dpsGrowth)]) {
    const { end, total } = loop(1e12, 4000, growth, 10)
    const result = advanceLevels(12, 4000, growth, 10)
    assert.ok(Math.abs(result.endLog10 - Math.log10(end)) < 1e-9, `end at growth ${growth}: ${result.endLog10} vs ${Math.log10(end)}`)
    assert.ok(Math.abs(result.sumLog10 - Math.log10(total)) < 1e-9, `sum at growth ${growth}`)
  }
})

test('values past the double range stay in log10', () => {
  const growth = levelCostGrowth(RULE, 1)
  const result = advanceLevels(250, 5000, growth, 10)
  assert.ok(Number.isFinite(result.endLog10) && Number.isFinite(result.sumLog10))
  assert.ok(Math.abs(result.endLog10 - (250 + 5000 * Math.log10(growth))) < 1e-6)
  assert.ok(result.sumLog10 > result.endLog10 - Math.log10(growth) && result.sumLog10 < result.endLog10 + 2)
})

test('zero levels cost nothing and leave the value; a growth of 1 sums the levels', () => {
  assert.deepEqual(advanceLevels(20, 0, 1.07, 10), { endLog10: 20, sumLog10: -Infinity })
  const flat = advanceLevels(20, 1000, 1, 10)
  assert.ok(Math.abs(flat.sumLog10 - (20 + 3)) < 1e-9)
})
