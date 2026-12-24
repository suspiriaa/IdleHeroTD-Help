// Per-hero gold and exp stats of the evaluator with literal anchors: the killer's gold factor and procs,
// the kill exp multiplier and flat part, the super and ultra procs with their chance overflow, the
// account ops of those methods, the team aggregates of the rank and ascension attributes, and the
// purchase flags. Expected numbers are written from hand arithmetic on the table constants.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  context, evaluator, models, neutralAccount, syntheticGameData, syntheticMap, team, withAttribute, withFlags, withHero, withLevels,
} from './fixtures/team-eval-fixture.mjs'

const { accountFactors, evaluateCore, teamBase, tablesOf } = evaluator

const MAP = syntheticMap([[0, 0], [1, 0], [0, 1], [1, 1], [0, -1], [10, 0], [4, 0], [3.6, 0], [0, -2], [-1, 0]])
const gameData = syntheticGameData(['militia', 'viking'], [])
const base = neutralAccount(gameData)
const tables = tablesOf(models)

const militia = (account, style = 'balanced') => evaluateCore(team(['militia', 0, style]), context(gameData, MAP, account)).heroes[0]
const entryOf = (field) => Object.values(models.goalsAccount).flatMap((table) => table.entries).find((entry) => entry.field === field)
// The factors that change the value (a neutral level gives × 1 or + 0).
const effective = (factors) => factors.filter((factor) => !(factor.op === 'mul' && factor.value === 1) && !(factor.op === 'add' && factor.value === 0))

test('the killer style sets the gold factor and the gold procs', () => {
  // goldFactory: killGold × 3, super gold chance + 10, super gold amount × 1.25f → 3 × 1.25 = 3.75.
  const factory = militia(base, 'goldFactory')
  assert.equal(factory.killGoldMult, 3)
  assert.deepEqual(factory.superGold, { chance: 10, amount: 3.75 })
  assert.deepEqual(factory.ultraGold, { chance: 0, amount: 3 })
  // commerceBaron: killGold × 6, super + 25 × 2, ultra chance + 10.
  const baron = militia(base, 'commerceBaron')
  assert.equal(baron.killGoldMult, 6)
  assert.deepEqual(baron.superGold, { chance: 25, amount: 6 })
  assert.deepEqual(baron.ultraGold, { chance: 10, amount: 3 })
})

test('the killer style sets the exp multiplier and the exp procs', () => {
  // industrialist: killExp × 1.4f, super exp + 15 and × 1.75f (3 × 1.75 = 5.25), ultra exp + 5, gold × 0.01.
  const industrialist = militia(base, 'industrialist')
  assert.equal(industrialist.killExpMult, 1.399999976158142)
  assert.equal(industrialist.killGoldMult, 0.01)
  assert.deepEqual(industrialist.superExp, { chance: 15, amount: 5.25 })
  assert.deepEqual(industrialist.ultraExp, { chance: 5, amount: 3 })
  // expProducer: killExp × 1.4f and super exp chance + 5.
  const producer = militia(base, 'expProducer')
  assert.equal(producer.killExpMult, 1.399999976158142)
  assert.deepEqual(producer.superExp, { chance: 5, amount: 3 })
  assert.deepEqual(militia(base).superExp, { chance: 0, amount: 3 })
})

test('rank and ascension attributes of the killer: gold, gold procs and flat exp', () => {
  let account = withAttribute(base, 'militia', 'rankKillGold', 10)
  account = withAttribute(account, 'militia', 'ascGoldMult', 1)
  // goldFactory 3 × (1 + 0.1f × 10) × 5^1 = 30.
  assert.equal(militia(account, 'goldFactory').killGoldMult, 30)
  // rankSuperGoldChance and rankSuperGoldAmount count from hero rank 100: + 10 and × (1 + 0.1f × 10) = 2.
  let procs = withAttribute(withAttribute(base, 'militia', 'rankSuperGoldChance', 10), 'militia', 'rankSuperGoldAmount', 10)
  assert.deepEqual(militia(procs).superGold, { chance: 10, amount: 6 })
  procs = withHero(procs, 'militia', { rank: 99 })
  assert.deepEqual(militia(procs).superGold, { chance: 0, amount: 3 })
  // rankKillExp 5: 2 × 5 flat exp.
  assert.equal(militia(withAttribute(base, 'militia', 'rankKillExp', 5)).killExpFlat, 10)
})

test('chance overflow: a proc chance above 100 multiplies its amount by 1 + 0.05f × (chance − 100)', () => {
  // super exp 150: 3 × (1 + 0.05f × 50) = 10.5; ultra exp 120: 3 × 2 = 6.
  const exp = militia(withLevels(base, { prestigeBonusExpChance: 150, ultimusUltraExpChance: 120 }))
  assert.deepEqual(exp.superExp, { chance: 150, amount: 10.5 })
  assert.deepEqual(exp.ultraExp, { chance: 120, amount: 6 })
  // super gold 150: 3 × 3.5 = 10.5; ultra gold 110: 3 × 1.5 = 4.5.
  const gold = militia(withLevels(base, { prestigeBonusGoldChance: 150, prestigeUltraGoldChance: 110 }))
  assert.deepEqual(gold.superGold, { chance: 150, amount: 10.5 })
  assert.deepEqual(gold.ultraGold, { chance: 110, amount: 4.5 })
})

test('account ops of the exp methods: flagMul, baseLinear → scaledLinear', () => {
  // lbIconPrestige12 (flagMul 1.01) in the kill exp multiplier.
  assert.equal(militia(withFlags(base, { lbIconPrestige12: true })).killExpMult, 1.0099999904632568)
  // techKillExp 5 after supTechExp1Bonus (baseLinear base 2, k 3): + (2 + 3 × bonus) × 5.
  assert.equal(militia(withLevels(base, { techKillExp: 5 })).killExpFlat, 10)
  assert.equal(militia(withLevels(base, { techKillExp: 5, supTechExp1Bonus: 1 })).killExpFlat, 25)
})

test('account ops read by other methods: mulReduceLinear and the gold purchase flag', () => {
  // masteryEnemySpawnSpeed 4 (mulReduceLinear k 0.05): × (1 − 0.05f × 4) = 0.800000011920929.
  const reduce = entryOf('masteryEnemySpawnSpeed')
  assert.deepEqual(effective(accountFactors(reduce.method, withLevels(base, { masteryEnemySpawnSpeed: 4 }), 'single', tables)), [{ op: 'mul', value: 0.800000011920929 }])
  // iapKillGold (flagPurchase k 2) is account state: × 2 while set, nothing while not.
  const purchase = entryOf('iapKillGold')
  assert.equal(purchase.op, 'flagPurchase')
  assert.deepEqual(effective(accountFactors(purchase.method, withFlags(base, { iapKillGold: true }), 'log', tables)), [{ op: 'mul', value: 2 }])
  assert.deepEqual(effective(accountFactors(purchase.method, base, 'log', tables)), [])
})

test('team aggregates of the attributes: mulTriangular, add with its per-level step, addTriangular', () => {
  let account = withAttribute(base, 'militia', 'ascDamageProg', 3)
  account = withAttribute(account, 'militia', 'rankEnergyIncome', 4)
  account = withAttribute(account, 'militia', 'rankKillExp2', 3)
  const ctx = context(gameData, MAP, account)
  // One instance: × (1 + 3·4/2) = 7, + 1 × 4, + 3·4/2 = 6; copies stack.
  const one = teamBase(team(['militia', 0]), ctx).aggregates.global
  assert.deepEqual([one.ascDamageProgressiveAll, one.rankEnergyIncomeAll, one.rankKillExpAll], [7, 4, 6])
  const two = teamBase(team(['militia', 0], ['militia', 1]), ctx).aggregates.global
  assert.deepEqual([two.ascDamageProgressiveAll, two.rankEnergyIncomeAll, two.rankKillExpAll], [49, 8, 12])
  // rankEnergyIncome counts from hero rank 150.
  const low = teamBase(team(['militia', 0]), context(gameData, MAP, withHero(account, 'militia', { rank: 149 }))).aggregates.global
  assert.equal(low.rankEnergyIncomeAll, 0)
})

test('a stat method applies a mulReduce attribute as × (1 − perLevel × L)', () => {
  // The current tables read their only mulReduce attribute in the cooldown; a copy of the models where
  // rankKillGold (perLevel 0.1) is a mulReduce shows the stat method rule: × (1 − 0.1f × 5) = 0.5.
  const reduced = structuredClone(models)
  reduced.heroAttributes.rankAttributes.rankKillGold.op = 'mulReduce'
  const account = withAttribute(base, 'militia', 'rankKillGold', 5)
  const ctx = { ...context(gameData, MAP, account), models: reduced }
  assert.equal(evaluateCore(team(['militia', 0]), ctx).heroes[0].killGoldMult, 0.5)
  assert.equal(militia(account).killGoldMult, 1.5)
})

