// The DPS chain of the evaluator with literal anchors: the level damage recurrence, the per-hit
// rounding, crit overflow and the crit share cap, the attack speed cap and its overflow, rarity, and the
// account, attribute and map terms of the damage methods. Every expected number is written here from
// hand arithmetic on the table constants (the comments give it), not computed by the code under test.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  HIGH_RANK, context, evaluator, log10Of, models, near, neutralAccount, syntheticGameData, syntheticMap, team, withAttribute, withFlags,
  withHero, withLevels,
} from './fixtures/team-eval-fixture.mjs'

const { evaluateCore, levelDpsAt, tablesOf, BIG_ZERO } = evaluator

const POSITIONS = [[0, 0], [1, 0], [0, 1], [1, 1], [0, -1], [10, 0], [4, 0], [3.6, 0], [0, -2], [-1, 0]]
const MAP = syntheticMap(POSITIONS)
const HEROES = ['militia', 'viking', 'ballista']
const gameData = syntheticGameData(HEROES, [])
// A neutral account at level 0: every hero has the level damage of level 1, 10.
const base = neutralAccount(gameData)
const formula = tablesOf(models).levelDps

const statsOf = (account, members, mapData = MAP, mapIndex = 0) => evaluateCore(members, context(gameData, mapData, account, mapIndex)).heroes
const dpsOf = (account, members = team(['militia', 0])) => statsOf(account, members)[0].dps
const valueOf = (big) => big.mantissa * 10 ** big.exponent

test('level damage: 10 at level 1, then round((x + 10) × 1.05f) half to even', () => {
  assert.deepEqual([1, 2, 3, 4].map((level) => levelDpsAt(level, formula).value), [10, 21, 33, 45])
  // 10 → (10 + 10) × 1.0499999523 = 20.99999905 → 21 → 32.5499985 → 33 → 45.1499978 → 45; level 100 gives 27305.
  assert.equal(levelDpsAt(100, formula).value, 27305)
  // Past 1e17 the steps no longer round; level 6000 is 10^129.4563249626208 (the steps iterated in double).
  const high = levelDpsAt(6000, formula)
  assert.equal(high.value, null)
  assert.ok(Math.abs(high.log10 - 129.4563249626208) < 1e-9, String(high.log10))
  assert.equal(levelDpsAt(0, formula).value, 10, 'below level 1 a hero has its start value')
})

test('per-hit rounding: a level-1 tycoon viking hit of 0.48 rounds to 0, a balanced one to 10', () => {
  // viking: baseDpsRatio 1.2f, baseAttSpeed 1.25f, baseCritChance 3; tycoon damage × 0.05f.
  // tycoon hit = 10 × 1.2f / 1.25f × 0.05f = 0.4800000262 → cfc → 0, so the DPS is 0.
  assert.deepEqual(dpsOf(base, team(['viking', 0, 'tycoon'])), BIG_ZERO)
  // balanced hit = 9.6000004 → 10; crit c = 0.03f, C = 2: weights 0.97f and 0.03f → 1.030000027269125;
  // DPS = 10 × 1.030000027269125 × 1.25 = 12.875000340864062.
  assert.ok(near(valueOf(dpsOf(base, team(['viking', 0]))), 12.875000340864062))
  // At level 4 the level damage is 45: hit 43.2000017 → 43, DPS = 43 × 1.030000027269125 × 1.25.
  const level4 = withHero(base, 'viking', { level: 4 })
  assert.ok(near(valueOf(dpsOf(level4, team(['viking', 0]))), 55.36250146571547))
})

test('a saved level damage counts only at its own level; a member value comes first', () => {
  const saved = withHero(base, 'viking', { level: 4, levelDpsLog10: 3 })
  // At the saved level 4 the saved 1000 is used: hit 960.0000381 → 960.
  assert.ok(near(valueOf(dpsOf(saved, team(['viking', 0]))), 960 * 1.030000027269125 * 1.25))
  // A preset member at another level takes the formula: level 2 → 21, hit 20.16 → 20.
  assert.ok(near(valueOf(dpsOf(saved, team(['viking', 0, 'balanced', { level: 2 }]))), 20 * 1.030000027269125 * 1.25))
  // The member's own value wins: 10^2 → hit 96.0000038 → 96.
  assert.ok(near(valueOf(dpsOf(saved, team(['viking', 0, 'balanced', { levelDpsLog10: 2 }]))), 96 * 1.030000027269125 * 1.25))
})

test('crit overflow and the crit share cap: chance 151 gives C = 2 × 3.55 and c = 1', () => {
  // militia: baseCritChance 1 + researchCritChance 150 = 151; C = 2 × (1 + 0.05f × 51) = 7.099999904632568;
  // c = min(1, 1.51) = 1, so the expectation is C and the DPS is 10 × C × attack speed 1.
  const [militia] = statsOf(withLevels(base, { researchCritChance: 150 }), team(['militia', 0]))
  assert.equal(militia.crit.chance, 151)
  assert.equal(militia.crit.damage, 7.099999904632568)
  assert.equal(militia.crit.expectation, 7.099999904632568)
  assert.ok(near(valueOf(militia.dps), 70.99999904632568))
})

test('attack speed caps at 10 + ascAttSpeedMax and the excess multiplies the hit by 1 + 0.1 × excess', () => {
  // researchAttSpeed 400: 1 + 0.03f × 400 = 13 → capped at 10; hit × (1 + 0.1f × 3) = 1.2999999523 → 13.
  // expectation (crit 1 %) = 0.99f + 2 × 0.01f = 1.0100000090897083; DPS = 13 × 1.0100000090897083 × 10.
  const fast = withLevels(base, { researchAttSpeed: 400 })
  const [capped] = statsOf(fast, team(['militia', 0]))
  assert.equal(capped.attackSpeed, 10)
  assert.ok(near(valueOf(capped.dps), 131.30000118166208))
  // ascAttSpeedMax 2: cap 12, hit × 1.1f = 11.000000238 → 11; DPS = 11 × 1.0100000090897083 × 12.
  const [raised] = statsOf(withAttribute(fast, 'militia', 'ascAttSpeedMax', 2), team(['militia', 0]))
  assert.equal(raised.attackSpeed, 12)
  assert.ok(near(valueOf(raised.dps), 133.3200011998415))
})

test('rarity: a rarity-5 ballista hit is × (1 + 0.2f × 4)', () => {
  // ballista: baseDpsRatio 1.2f, baseAttSpeed 0.65f, baseCritChance 3, rarity 5 → × 1.7999999523.
  // Level 4: 45 × 1.2f / 0.65f × 1.8f = 149.538469 → 150; DPS = 150 × 1.030000027269125 × 0.65f.
  const [ballista] = statsOf(withHero(base, 'ballista', { level: 4 }), team(['ballista', 0]))
  assert.ok(near(valueOf(ballista.dps), 100.42499897517254))
})

test('account terms of the global damage: purchase flag, mulStep, triangularMul scale, scaledLinear', () => {
  const e = 1.0100000090897083
  // iapDamage (flagPurchase, k 3) set: hit 30.
  assert.equal(base.flags.iapDamage, false)
  assert.ok(near(valueOf(dpsOf(withFlags(base, { iapDamage: true }))), 30 * e))
  // adsWatched 12 (mulStep k 0.1, step 5): × (1 + 0.1f × floor(12 / 5)) = 1.2000000477; at level 4 (45)
  // the hit is 54.0000021 → 54 (without the floor it would be 45 × 1.24 = 55.8 → 56).
  const level4 = withHero(base, 'militia', { level: 4 })
  assert.ok(near(valueOf(dpsOf(withLevels(level4, { adsWatched: 12 }))), 54 * e))
  // runeMasterDmg7 2 (triangularMul k 250, scale 0.01): × 0.01 × 250 × 3 = 7.5 → hit 75.
  assert.ok(near(valueOf(dpsOf(withLevels(base, { runeMasterDmg7: 2 }))), 75 * e))
  // techDmg1 10 after supTechDmg1Bonus (scaleFactor of tech.damage1: 0.1 × (1 + 0.1 × bonus)): × (1 + c × 10).
  assert.ok(near(valueOf(dpsOf(withLevels(base, { techDmg1: 10 }))), 20 * e))
  assert.ok(near(valueOf(dpsOf(withLevels(base, { techDmg1: 10, supTechDmg1Bonus: 10 }))), 30 * e))
})

test('attribute terms of the damage methods: pow and the rank gate', () => {
  const e = 1.0100000090897083
  // ascDamageMult 2: × 5^2 → hit 250.
  assert.ok(near(valueOf(dpsOf(withAttribute(base, 'militia', 'ascDamageMult', 2))), 250 * e))
  // rankSuperCritChance 10 counts from hero rank 100 only.
  const withSuper = withAttribute(base, 'militia', 'rankSuperCritChance', 10)
  assert.equal(statsOf(withHero(withSuper, 'militia', { rank: 99 }), team(['militia', 0]))[0].crit.superChance, 0)
  assert.equal(statsOf(withHero(withSuper, 'militia', { rank: 100 }), team(['militia', 0]))[0].crit.superChance, 10)
  assert.equal(HIGH_RANK >= 100, true)
})

test('a fixed map term: on Snow Fort every attack speed is × 0.8f', () => {
  const snow = syntheticMap(POSITIONS)
  snow.maps[0].index = 1
  const [militia] = statsOf(base, team(['militia', 0]), snow, 1)
  assert.equal(militia.attackSpeed, 0.800000011920929)
  assert.equal(statsOf(base, team(['militia', 0]))[0].attackSpeed, 1)
})

test('the DPS of the rounding path and the log path agree past the double range of the start', () => {
  const huge = withHero(base, 'viking', { level: 6000 })
  const [viking] = statsOf(huge, team(['viking', 0]))
  // 10^129.4563249626208 × 1.2f / 1.25f × 1.030000027269125 × 1.25 (no rounding above 1e17).
  const expected = 129.4563249626208 + Math.log10((Math.fround(1.2) / 1.25) * 1.030000027269125 * 1.25)
  assert.ok(Math.abs(log10Of(viking.dps) - expected) < 1e-9)
})
