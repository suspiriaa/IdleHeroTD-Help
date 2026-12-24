// Upgrade costs per tree, as the game's upgrade panels price a level (the methods named in
// trees[*].evidence of pipeline/upgrade-model.json, such as if::car and ir::cbq). Every cell below is written out with the n, baseCost and
// multCost of the game cell it copies; the rule constants come from trees[*].costParams.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT } from './helpers/env.mjs'

const { costContext, costCurrency, costOfLevelsLog10, isMaxed, nextCostLog10 } = await loadTsModule('src/lib/economy/costs.ts')
const { log10Add } = await loadTsModule('src/lib/economy/log-number.ts')

const model = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'upgrade-model.json'), 'utf8'))
const { trees } = model

const cellOf = (fields) => ({
  cell: 'test cell', upgrade: 'damage', upgradeNum: 1, statAmt: 1, waveReq: 0, multCost: null, extra: {}, ...fields,
})
const ctxOf = (cell, maxBonus = 0) => ({ maxLevel: cell.maxLevel + maxBonus })

/** log10 of the cost of level n (the level being bought). */
const costLog10 = (tree, cell, n, maxBonus = 0) => nextCostLog10(trees[tree], cell, n - 1, ctxOf(cell, maxBonus))

const near = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not within ${epsilon} of ${expected}`)
const costIs = (tree, cell, n, expected, maxBonus = 0) => near(costLog10(tree, cell, n, maxBonus), Math.log10(expected))

test('research: round(baseCost x n^multCost); rank exp uses multCost 1.5 + min(n / 10000, 0.5)', () => {
  const damage6 = cellOf({ baseCost: 1500000026624, multCost: 3, maxLevel: 999999 })
  costIs('research', damage6, 2, 1500000026624 * 8)
  const damage4 = cellOf({ baseCost: 10000, multCost: 1, maxLevel: 999999 })
  costIs('research', damage4, 685001, 6850010000)

  const rankExp = cellOf({ cell: 'exp', upgrade: 'rank exp', baseCost: 25, multCost: 1.6, maxLevel: 999999 })
  costIs('research', rankExp, 100, Math.round(25 * 100 ** 1.51))
  costIs('research', rankExp, 20000, 25 * 20000 ** 2)
})

test('prestige: x3 from round(0.5 max), x24 in all from round(0.8 max), x(1 + 0.001n) when max > 999', () => {
  // damage 7: baseCost 1e52, multCost 2, max 999, overrideFormulaEndGameUpgrade -> 1e52 x 2^(n-1)
  const damage7 = cellOf({ upgradeNum: 7, baseCost: 1e52, multCost: 2, maxLevel: 999, extra: { overrideFormulaEndGameUpgrade: 1 } })
  near(costLog10('prestige', damage7, 1), 52)
  near(costLog10('prestige', damage7, 499), 52 + 498 * Math.log10(2))
  near(costLog10('prestige', damage7, 500), 52 + 499 * Math.log10(2) + Math.log10(3))
  near(costLog10('prestige', damage7, 798), 52 + 797 * Math.log10(2) + Math.log10(3))
  near(costLog10('prestige', damage7, 799), 52 + 798 * Math.log10(2) + Math.log10(24))

  // damage 1: baseCost 500, multCost 1.1 (single precision), max 999999 -> baseCost x n^1.1 x (1 + 0.001n)
  const mult = 1.100000023841858
  const damage1 = cellOf({ baseCost: 500, multCost: mult, maxLevel: 999999, extra: { overrideFormulaEndGameUpgrade: 0 } })
  costIs('prestige', damage1, 1, 500)
  // The cost is rounded at the end (BigDouble round, ib::cal).
  costIs('prestige', damage1, 1000, Math.round(500 * 1000 ** mult * 2))
  near(costLog10('prestige', damage1, 600000), Math.log10(500 * 3 * 601) + mult * Math.log10(600000))
  near(costLog10('prestige', damage1, 800000), Math.log10(500 * 24 * 801) + mult * Math.log10(800000))

  // kill exp: multCost 6 + min(n / 10000, 1.5)
  const killExp = cellOf({ cell: 'kill exp', upgrade: 'rank exp', baseCost: 1500, multCost: 6, maxLevel: 999999, extra: { overrideFormulaEndGameUpgrade: 0 } })
  near(costLog10('prestige', killExp, 100), Math.log10(1500 * 1.1) + 6.01 * 2)
  near(costLog10('prestige', killExp, 20000), Math.log10(1500 * 21) + 7.5 * Math.log10(20000))
})

test('tech: baseCost x n^multCost, x15 base and multCost + 1 above the base max, capped at 25 x base when the raised max > 999', () => {
  const damage1 = cellOf({ baseCost: 1, multCost: 1, maxLevel: 999999 })
  costIs('tech', damage1, 10, 10)
  costIs('tech', damage1, 25, 25)
  costIs('tech', damage1, 1801, 25)
  const damage2 = cellOf({ upgradeNum: 2, baseCost: 50, multCost: 1, maxLevel: 999999 })
  costIs('tech', damage2, 111, 1250)

  // enemy hp: baseCost 2, multCost 1, max 15, raised by supTechEnemyHpMaxLevel
  const enemyHp = cellOf({ upgrade: 'enemy hp', upgradeNum: 0, baseCost: 2, multCost: 1, maxLevel: 15 })
  costIs('tech', enemyHp, 15, 30, 2)
  costIs('tech', enemyHp, 16, 30 * 16 ** 2, 2)
  costIs('tech', enemyHp, 17, 30 * 17 ** 2, 2)
  assert.throws(() => costLog10('tech', enemyHp, 18, 2), RangeError)
  assert.throws(() => costLog10('tech', enemyHp, 16, 0), RangeError)

  // No cap while the raised max stays at or below 999.
  const small = cellOf({ baseCost: 1, multCost: 2, maxLevel: 100 })
  costIs('tech', small, 10, 100)

  // supreme tech: same rule, paid in supreme points
  const damage3 = cellOf({ upgradeNum: 3, baseCost: 5, multCost: 1, maxLevel: 999999 })
  costIs('supremeTech', damage3, 2, 10)
  costIs('supremeTech', damage3, 1000, 125)
})

test('tournament: min(baseCost x n^multCost, cap); cap 100 x base when max >= 9999, else 2e9', () => {
  const damage1 = cellOf({ baseCost: 50, multCost: 1, maxLevel: 999999 })
  costIs('tournament', damage1, 86, 4300)
  costIs('tournament', damage1, 100, 5000)
  costIs('tournament', damage1, 101, 5000)
  const skip = cellOf({ upgrade: 'enemy hp skip chance', upgradeNum: 0, baseCost: 1500000, multCost: 1, maxLevel: 10 })
  costIs('tournament', skip, 2, 3000000)
  const pricey = cellOf({ baseCost: 1e9, multCost: 2, maxLevel: 10 })
  costIs('tournament', pricey, 2, 2e9)
})

test('weekly and gems: a flat baseCost per level', () => {
  const damage2 = cellOf({ upgradeNum: 2, baseCost: 300, maxLevel: 999999 })
  costIs('weekly', damage2, 1, 300)
  costIs('weekly', damage2, 1000, 300)
  const gemsDamage = cellOf({ upgradeNum: null, baseCost: 50, maxLevel: 999999 })
  costIs('gems', gemsDamage, 1, 50)
  costIs('gems', gemsDamage, 500, 50)
})

test('ultimus: cap 250 x base; 50 x base when max > 999 (10 x base for upgradeNum 2); 250 x base above level 999999', () => {
  const damage1 = cellOf({ baseCost: 1, multCost: 1, maxLevel: 9999999, extra: { tokenColor: 0 } })
  costIs('ultimus', damage1, 13291, 50)
  costIs('ultimus', damage1, 1000000, 250)
  const dmg2 = cellOf({ upgradeNum: 2, baseCost: 5000, multCost: 1, maxLevel: 999999, extra: { tokenColor: 3 } })
  costIs('ultimus', dmg2, 1, 5000)
  costIs('ultimus', dmg2, 11, 50000)
  const scaling = cellOf({ upgradeNum: 0, baseCost: 35000, multCost: 1, maxLevel: 10, extra: { tokenColor: 3 } })
  costIs('ultimus', scaling, 1, 35000)
  costIs('ultimus', scaling, 10, 350000)
  const steep = cellOf({ upgradeNum: 0, baseCost: 10, multCost: 3, maxLevel: 100, extra: { tokenColor: 1 } })
  costIs('ultimus', steep, 6, 2160)
  costIs('ultimus', steep, 7, 2500)
  costIs('ultimus', steep, 10, 2500)
})

test('mastery: baseCost x min(n, stopCostIncreaseAtLevel)', () => {
  const damage = cellOf({ upgradeNum: null, baseCost: 1, maxLevel: 999, extra: { stopCostIncreaseAtLevel: 3 } })
  assert.deepEqual([1, 2, 3, 4, 100].map((n) => Math.round(10 ** costLog10('mastery', damage, n))), [1, 2, 3, 3, 3])
  const scaling = cellOf({ upgradeNum: null, baseCost: 5, maxLevel: 10, extra: { stopCostIncreaseAtLevel: 10 } })
  costIs('mastery', scaling, 1, 5)
  costIs('mastery', scaling, 10, 50)
})

// Sum of single-level costs, level by level, in log space.
function summedLog10(tree, cell, from, to, maxBonus = 0) {
  let total = -Infinity
  for (let level = from; level < to; level++) total = log10Add(total, nextCostLog10(trees[tree], cell, level, ctxOf(cell, maxBonus)))
  return total
}

test('costOfLevelsLog10 equals the sum of the single levels, across every rule breakpoint', () => {
  const cases = [
    ['tech', cellOf({ baseCost: 1, multCost: 1, maxLevel: 999999 }), 0, 1000],
    ['tech', cellOf({ upgrade: 'enemy hp', baseCost: 2, multCost: 1, maxLevel: 15 }), 3, 17, 2],
    ['prestige', cellOf({ baseCost: 500, multCost: 1.100000023841858, maxLevel: 999999, extra: { overrideFormulaEndGameUpgrade: 0 } }), 499900, 500100],
    ['prestige', cellOf({ baseCost: 500, multCost: 1.100000023841858, maxLevel: 999999, extra: { overrideFormulaEndGameUpgrade: 0 } }), 1000, 200000],
    ['prestige', cellOf({ baseCost: 1e52, multCost: 2, maxLevel: 999, extra: { overrideFormulaEndGameUpgrade: 1 } }), 400, 900],
    ['prestige', cellOf({ upgrade: 'rank exp', baseCost: 1500, multCost: 6, maxLevel: 999999, extra: { overrideFormulaEndGameUpgrade: 0 } }), 0, 20000],
    ['research', cellOf({ baseCost: 10000, multCost: 1, maxLevel: 999999 }), 685000, 785000],
    ['research', cellOf({ baseCost: 1500000026624, multCost: 3, maxLevel: 999999 }), 1, 50000],
    ['research', cellOf({ upgrade: 'rank exp', baseCost: 25, multCost: 1.6, maxLevel: 999999 }), 0, 30000],
    ['tournament', cellOf({ baseCost: 50, multCost: 1, maxLevel: 999999 }), 0, 200],
    ['ultimus', cellOf({ baseCost: 1, multCost: 1, maxLevel: 9999999, extra: { tokenColor: 0 } }), 0, 1000],
    ['ultimus', cellOf({ baseCost: 1, multCost: 1, maxLevel: 9999999, extra: { tokenColor: 0 } }), 999000, 1001000],
    ['ultimus', cellOf({ upgradeNum: 0, baseCost: 10, multCost: 3, maxLevel: 100, extra: { tokenColor: 1 } }), 0, 100],
    ['mastery', cellOf({ baseCost: 1, maxLevel: 999, extra: { stopCostIncreaseAtLevel: 3 } }), 0, 999],
    ['weekly', cellOf({ baseCost: 300, maxLevel: 999999 }), 10, 5000],
  ]
  for (const [tree, cell, from, to, maxBonus = 0] of cases) {
    const closed = costOfLevelsLog10(trees[tree], cell, from, to, ctxOf(cell, maxBonus))
    near(closed, summedLog10(tree, cell, from, to, maxBonus), 1e-9)
  }
  near(costOfLevelsLog10(trees.tech, cases[0][1], 0, 1000, ctxOf(cases[0][1])), Math.log10(300 + 25 * 976))
  near(costOfLevelsLog10(trees.tournament, cases[9][1], 0, 200, ctxOf(cases[9][1])), Math.log10(252500 + 500000))
  near(costOfLevelsLog10(trees.mastery, cases[13][1], 0, 10, ctxOf(cases[13][1])), Math.log10(1 + 2 + 3 * 8))
})

test('costOfLevelsLog10 of no level is -Infinity; a level above the max is refused', () => {
  const cell = cellOf({ baseCost: 300, maxLevel: 25 })
  assert.equal(costOfLevelsLog10(trees.weekly, cell, 5, 5, ctxOf(cell)), -Infinity)
  assert.throws(() => costOfLevelsLog10(trees.weekly, cell, 20, 26, ctxOf(cell)), RangeError)
  assert.throws(() => nextCostLog10(trees.weekly, cell, 25, ctxOf(cell)), RangeError)
})

test('an empty range costs nothing even at or above the max level; a non-whole level is still refused', () => {
  const cell = cellOf({ baseCost: 25, multCost: 3, maxLevel: 15 })
  for (const level of [0, 15, 17, 999999]) {
    assert.equal(costOfLevelsLog10(trees.research, cell, level, level, ctxOf(cell)), -Infinity, `level ${level}`)
  }
  assert.equal(costOfLevelsLog10(trees.research, cell, 20, 18, ctxOf(cell)), -Infinity)
  assert.throws(() => costOfLevelsLog10(trees.research, cell, 2.5, 2.5, ctxOf(cell)), RangeError)
  assert.throws(() => costOfLevelsLog10(trees.research, cell, -1, -1, ctxOf(cell)), RangeError)
  assert.throws(() => costOfLevelsLog10(trees.research, cell, 15, 16, ctxOf(cell)), RangeError)
})

test('the tech max-level raise comes from the save level of maxLevelBonus', () => {
  const upgrade = model.upgrades.find((entry) => entry.id === 'tech.enemyHp')
  const cell = cellOf({ cell: upgrade.cell, upgrade: 'enemy hp', upgradeNum: 0, baseCost: 2, multCost: 1, maxLevel: 15 })
  const raised = costContext(upgrade, cell, { [upgrade.maxLevelBonus.saveField]: 2 })
  assert.deepEqual(raised, { maxLevel: 17 })
  assert.equal(isMaxed(upgrade, cell, 16, raised), false)
  assert.equal(isMaxed(upgrade, cell, 17, raised), true)
  const plain = costContext(upgrade, cell, { [upgrade.maxLevelBonus.saveField]: 0 })
  assert.equal(isMaxed(upgrade, cell, 15, plain), true)
  assert.equal(isMaxed(upgrade, cell, 17, plain), true)
  assert.throws(() => costContext(upgrade, cell, {}), /supTechEnemyHpMaxLevel/)
  assert.throws(() => isMaxed(upgrade, cellOf({ cell: 'other', maxLevel: 15 }), 1, plain), /cell/)
})

test('costCurrency: the tree currency, or the token colour for ultimus cells', () => {
  assert.equal(costCurrency(trees.research, cellOf({ maxLevel: 1 })), 'energy')
  assert.equal(costCurrency(trees.mastery, cellOf({ maxLevel: 1 })), 'masteryPoints')
  assert.equal(costCurrency(trees.ultimus, cellOf({ maxLevel: 1, extra: { tokenColor: 3 } })), 'tokensSupreme')
  assert.equal(costCurrency(trees.ultimus, cellOf({ maxLevel: 1, extra: { tokenColor: 0 } })), 'tokensBlue')
  assert.throws(() => costCurrency(trees.ultimus, cellOf({ maxLevel: 1 })), /tokenColor/)
})

test('the prestige cumulative factors are the running product of the thresholds', () => {
  const { thresholds, cumulativeFactors } = trees.prestige.costParams
  let product = 1
  thresholds.forEach((threshold, index) => {
    product *= threshold.factor
    assert.equal(cumulativeFactors[index].fromFractionOfMax, threshold.fractionOfMax)
    assert.equal(cumulativeFactors[index].factor, product)
  })
})
