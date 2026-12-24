// The Immortal Boss rules of src/lib/pvp-boss/rules.ts, read from goals-pvp-boss.json: who can hit the boss in
// a league under the event's modifier, whose hits count half, when only skill hits count, what one hit adds to
// the score (round half to even of log10 of the rounded damage times the crit tier, halved first) and how the
// running score stops at the cap or at a kill.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { loadTeamModels } from './fixtures/team-account-fixture.mjs'

const { canHit, halved, skillsOnly, hitValue, addHit, newTally, TIER } = await loadTsModule('src/lib/pvp-boss/rules.ts')
const models = loadTeamModels()
const table = models.goalsPvpBoss
const { melee, mage, range } = table.enums.heroClass
const MOD = table.enums.modifier
const event = (league, modifier) => ({ league, modifier })

test('who can hit: everyone up to Gold, all but the modifier\'s class in Diamond, only its class in Master', () => {
  for (const league of [1, 2, 3]) for (const cls of [melee, mage, range]) assert.equal(canHit(table, event(league, MOD.immuneMage), cls), true)
  assert.deepEqual([melee, mage, range].map((cls) => canHit(table, event(4, MOD.immuneMage), cls)), [true, false, true])
  assert.deepEqual([melee, mage, range].map((cls) => canHit(table, event(4, MOD.noImmunity), cls)), [true, true, true])
  assert.deepEqual([melee, mage, range].map((cls) => canHit(table, event(5, MOD.immuneRange), cls)), [false, false, true])
  assert.deepEqual([melee, mage, range].map((cls) => canHit(table, event(6, MOD.immuneMelee), cls)), [true, false, false])
  assert.deepEqual([melee, mage, range].map((cls) => canHit(table, event(5, MOD.noImmunity), cls)), [true, true, true])
  assert.deepEqual([melee, mage, range].map((cls) => canHit(table, event(5, MOD.empty), cls)), [false, false, false], 'no modifier read: the game lets no class hit')
})

test('half damage in Silver and Gold for the modifier\'s class; skill hits only in Master with no immunity', () => {
  assert.deepEqual([1, 2, 3, 4, 5].map((league) => halved(table, event(league, MOD.immuneMelee), melee)), [false, true, true, false, false])
  assert.equal(halved(table, event(2, MOD.immuneMelee), mage), false)
  assert.equal(halved(table, event(3, MOD.noImmunity), mage), false)
  assert.deepEqual([4, 5, 6].map((league) => skillsOnly(table, event(league, MOD.noImmunity))), [false, true, true])
  assert.equal(skillsOnly(table, event(5, MOD.immuneMage)), false)
})

test('a hit adds round(log10(round(D)) × tier), halved before the rounding, half to even', () => {
  // A hit of 1e40: 40 plain, × 1.1f, 1.25, 1.5 and 1.6f by tier.
  assert.deepEqual([TIER.none, TIER.normal, TIER.super, TIER.ultra, TIER.divine].map((tier) => hitValue(table, 40, tier, false).score), [40, 44, 50, 60, 64])
  assert.equal(hitValue(table, 40, TIER.normal, true).score, 22)
  // 12.5 rounds to 12 and 7.5 to 8 (Math.Round, to even).
  assert.equal(hitValue(table, 10, TIER.super, false).score, 12)
  assert.equal(hitValue(table, 6, TIER.super, false).score, 8)
  // The value the boss's hit points lose is the one before the rounding.
  assert.ok(Math.abs(hitValue(table, 10, TIER.super, false).value - 12.5) < 1e-12)
  // A hit below 10^17 is rounded first: 2.6 counts as 3.
  assert.ok(Math.abs(hitValue(table, Math.log10(2.6), TIER.none, false).value - Math.log10(3)) < 1e-12)
})

test('the running score stops at the cap, and a kill sets it to the kill value', () => {
  const tally = newTally(table)
  addHit(tally, { score: 40, value: 40 }, TIER.none)
  addHit(tally, { score: 44, value: 44.000001 }, TIER.normal)
  assert.deepEqual([tally.score, tally.hits, tally.crits.normal], [84, 2, 1])
  const near = { ...newTally(table), score: table.score.cap.value - 10 }
  addHit(near, { score: 40, value: 40 }, TIER.none)
  assert.equal(near.score, table.score.cap.value)
  assert.equal(near.killed, false)
  const dying = { ...newTally(table), hpLeft: 30 }
  addHit(dying, { score: 40, value: 40 }, TIER.divine)
  assert.equal(dying.killed, true)
  assert.equal(dying.score, table.score.kill.value)
  assert.equal(dying.crits.divine, 1)
})
