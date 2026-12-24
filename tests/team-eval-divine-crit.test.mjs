// The divine crit of v17.1: a fifth tier after the ultra crit. Its chance is cl::blk (milestones and
// bt.researchDivineCritChance), its damage cl::blm (3 × cl::bln × the instance's own milestones, the
// overflow above 100); the closed form cl::bkq weighs it in with c·s·u·(1 − d) and c·s·u·d. Without a divine
// chance the expectation is the v17.02 sum bit for bit; the simulation rolls the tier only after an ultra crit.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { realCtx, neutral, DESERT } from './fixtures/team-search-fixture.mjs'
import { evaluator, withLevels } from './fixtures/team-eval-fixture.mjs'

const { evaluateCore } = evaluator
const { mul32, sub32 } = await loadTsModule('src/lib/team-eval/f32.ts')
const { critShares } = await loadTsModule('src/lib/team-eval/stats.ts')
const { tablesOf } = await loadTsModule('src/lib/team-eval/tables.ts')
const { critFactor } = await loadTsModule('src/lib/team-sim/hits.ts')

const TEAM = [['ballista', 0, 'tycoon'], ['archer', 1, 'heavyHitter'], ['viking', 2, 'industrialist'], ['wizard', 3, 'attacker']]
const members = TEAM.map(([heroId, slot, style]) => ({ heroId, slot, style }))
const critsOf = (account) => {
  const ctx = realCtx(account, DESERT)
  return { ctx, crits: evaluateCore(members, ctx).heroes.map((hero) => hero.crit) }
}

test('without a divine chance the expectation is the v17.02 four-weight sum, bit for bit', () => {
  const { ctx, crits } = critsOf(neutral())
  for (const crit of crits) {
    assert.equal(crit.divineChance, 0)
    const [c, s, u, d] = critShares(tablesOf(ctx.models), crit)
    assert.equal(d, 0)
    const cs = mul32(c, s)
    const v1702 = sub32(1, c) + crit.damage * mul32(c, sub32(1, s)) + crit.damage * crit.superDamage * mul32(cs, sub32(1, u))
      + crit.damage * crit.superDamage * crit.ultraDamage * mul32(cs, u)
    assert.equal(crit.expectation, v1702)
  }
})

test('a divine chance and damage from the account enter as the fifth tier', () => {
  // bt.researchDivineCritChance adds its level to the chance (cl::bll); bt.prestigeDivineCritDmg and
  // bt.ultimusDivineCritDmg each multiply the team damage by 1 + 0.1 × level (cl::bln), which the instance
  // takes times its start of 3 (cl::blm).
  const account = withLevels(neutral(), { researchDivineCritChance: 40, prestigeDivineCritDmg: 10, ultimusDivineCritDmg: 5, critChance: 0 })
  const { ctx, crits } = critsOf(account)
  for (const crit of crits) {
    assert.equal(crit.divineChance, 40)
    assert.equal(crit.divineDamage, 3 * (1 * Math.fround(1 + Math.fround(10 * Math.fround(0.1))) * Math.fround(1 + Math.fround(5 * Math.fround(0.1)))))
    const [c, s, u, d] = critShares(tablesOf(ctx.models), crit)
    assert.equal(d, Math.fround(40 * Math.fround(0.01)))
    const cs = mul32(c, s)
    const csu = mul32(cs, u)
    const csuDamage = crit.damage * crit.superDamage * crit.ultraDamage
    const expected = sub32(1, c) + crit.damage * mul32(c, sub32(1, s)) + crit.damage * crit.superDamage * mul32(cs, sub32(1, u))
      + csuDamage * mul32(csu, sub32(1, d)) + csuDamage * crit.divineDamage * mul32(csu, d)
    assert.equal(crit.expectation, expected)
  }
})

test('the simulation rolls the divine crit only after an ultra crit, and not at all without a divine chance', () => {
  // Shares [c, s, u, d], damages [2, 3, 4, 5]; each list ends with a spare draw that passes any roll, and a
  // roll past it throws, so the count of draws shows which rolls were made.
  const SPARE = 0.01
  const factor = (shares, draws) => {
    const queue = [...draws, SPARE]
    const rng = () => {
      if (queue.length === 0) throw new Error('more draws than the test provides')
      return queue.shift()
    }
    return [critFactor({ rng, world: { heroes: [{ crit: shares, critDamage: [2, 3, 4, 5] }] } }, 0), draws.length + 1 - queue.length]
  }
  assert.deepEqual(factor([0.5, 0.5, 0.5, 0.5], [0.4, 0.4, 0.4, 0.4]), [120, 4])
  assert.deepEqual(factor([0.5, 0.5, 0.5, 0.5], [0.4, 0.4, 0.4, 0.6]), [24, 4])
  assert.deepEqual(factor([0.5, 0.5, 0.5, 0.5], [0.4, 0.4, 0.6]), [6, 3])
  // Without a divine chance an ultra crit draws nothing more: the v17.02 count of draws.
  assert.deepEqual(factor([0.5, 0.5, 0.5, 0], [0.4, 0.4, 0.4]), [24, 3])
})
