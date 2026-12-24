// Spend caps: every gem purchase adds its price to statGemsSpent, and ban rules flag accounts above
// set amounts of it (in some gift / money brackets, and above 4,988,888 for everyone). The gems buy
// list must keep the statistic below every rule that applies to the account. Real model and upgrade
// data; made-up accounts.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { buildAccount, buildModel, gameData, realModel as model, realUpgradeData as upgradeData } from './helpers/advisor.mjs'

const { buildAdvice } = await loadTsModule('src/lib/advisor.ts')

const SPENT = 'statGemsSpent'

function gemsAdvice({ gifts, money = 0, spent, balance, wave }) {
  const account = buildAccount(model, { bestWave: wave, balances: { gems: Math.log10(balance) } })
  const banInputs = { ...account.banInputs, statDailyGiftsClaimed: gifts, statMoneySpent: money, [SPENT]: spent, resGems: balance, statHighestWave: wave }
  const view = buildAdvice({ ...account, banInputs }, upgradeData, model, gameData, { horizon: '1d' })
  const gems = view.buy.find((list) => list.currency === 'gems')
  return { view, gems, planSpend: gems.rows.reduce((sum, row) => sum + 10 ** row.costLog10, 0) }
}

// The statGemsSpent rules whose bracket terms hold for these gift and money counts.
function activeSpendRules(gifts, money) {
  const terms = (rule) => rule.condition.and?.all ?? []
  const value = { statDailyGiftsClaimed: gifts, statMoneySpent: money }
  return model.banRules.filter((rule) => rule.condition.field === SPENT && terms(rule).every((term) => value[term.field] < term.lt))
}

test('the gems plan of a bracket account stops below GemsUpg4: spent + plan stays under the threshold', () => {
  const { gems, planSpend } = gemsAdvice({ gifts: 15, spent: 30000, balance: 24000, wave: 25000 })
  const limit = model.banRules.find((rule) => rule.id === 'GemsUpg4').condition.gt
  assert.ok(gems.rows.length > 0, 'a plan within the headroom')
  assert.ok(30000 + planSpend < limit, 'spent + plan stays below the GemsUpg4 threshold')
  assert.ok(planSpend < 24000, 'the balance alone would have crossed it')
  assert.equal(gems.spendCapRuleId, 'GemsUpg4')
})

test('an account at or over a spend threshold gets no gems plan: over past it, at the limit on it or one below', () => {
  // GemsUpg4 flags statGemsSpent > 44888; the plan keeps the statistic strictly below the threshold.
  for (const [spent, kind] of [[50000, 'over'], [44889, 'over'], [44888, 'atLimit'], [44887, 'atLimit']]) {
    const { view, gems } = gemsAdvice({ gifts: 15, spent, balance: 24000, wave: 25000 })
    assert.deepEqual(gems.rows, [], `spent ${spent}`)
    assert.equal(gems.budgetLog10, -Infinity)
    const warning = view.warnings.find((entry) => entry.ruleId === 'GemsUpg4')
    assert.equal(warning?.kind, kind, `spent ${spent}: GemsUpg4 warning`)
    assert.deepEqual([warning.field, warning.current, warning.limit], [SPENT, spent, 44888])
  }
  const roomLeft = gemsAdvice({ gifts: 15, spent: 44886, balance: 24000, wave: 25000 })
  assert.equal(roomLeft.view.warnings.find((entry) => entry.ruleId === 'GemsUpg4')?.kind, 'near', 'one gem of room: a plan, and near')
})

test('the everyone rule GemsSpent caps the plan when no bracket applies', () => {
  const { gems, planSpend } = gemsAdvice({ gifts: 500, money: 500, spent: 4980000, balance: 60000, wave: 30000 })
  const limit = model.banRules.find((rule) => rule.id === 'GemsSpent').condition.gt
  assert.equal(gems.spendCapRuleId, 'GemsSpent')
  assert.ok(4980000 + planSpend < limit)
})

test('no gems plan crosses a spend rule that applies to the account', () => {
  const cases = [[40, 140000, 64000, 20000], [40, 150000, 64000, 20000], [15, 30000, 24000, 15000], [0, 0, 7777, 2500], [3, 8000, 50000, 22000]]
  for (const [gifts, spent, balance, wave] of cases) {
    const { planSpend } = gemsAdvice({ gifts, spent, balance, wave })
    for (const rule of activeSpendRules(gifts, 0)) {
      if (spent > rule.condition.gt) continue
      assert.ok(spent + planSpend <= rule.condition.gt, `gifts ${gifts}, spent ${spent}: ${rule.id} crossed`)
    }
  }
})

test('a currency without a spend statistic keeps its whole budget', () => {
  const { view } = gemsAdvice({ gifts: 15, spent: 30000, balance: 24000, wave: 25000 })
  for (const list of view.buy.filter((entry) => entry.currency !== 'gems')) assert.equal(list.spendCapRuleId, null, list.currency)
})

test('a near gem warning shows the spend after the list; the list notes the room it leaves', () => {
  // The rule flags statGemsSpent > 8888 in a gift bracket; 8000 spent, and a list of 886 one-gem levels.
  const rules = [{ id: 'GemsUpgX', warnNear: true, condition: { field: SPENT, gt: 8888, and: { field: 'statDailyGiftsClaimed', lt: 10 } } }]
  const built = buildModel([{ id: 'gems.d', tree: 'gems', perLevel: 0.5, cell: { maxLevel: 100000, baseCost: 1 } }], { banRules: rules })
  const account = buildAccount(built.model, { bestWave: 5000, balances: { gems: Math.log10(5000) }, banInputs: { [SPENT]: 8000, statDailyGiftsClaimed: 3 } })
  const view = buildAdvice(account, built.upgradeData, built.model, gameData, { horizon: '1d' })
  const gems = view.buy.find((list) => list.currency === 'gems')
  assert.deepEqual(gems.rows.map((row) => [row.fromLevel, row.toLevel]), [[0, 886]])
  assert.deepEqual(gems.spendRoom, { field: SPENT, roomLeft: 1 }, 'the statistic stays below 8888 with one gem to spare')
  const [warning] = view.warnings
  assert.deepEqual([warning.ruleId, warning.kind, warning.current, warning.after, warning.limit], ['GemsUpgX', 'near', 8000, 8886, 8888])
})

test('on the real rules the gems list reports its room left and the spend after it', () => {
  const { view, gems, planSpend } = gemsAdvice({ gifts: 15, spent: 30000, balance: 24000, wave: 25000 })
  const spentAfter = 30000 + Math.round(planSpend)
  assert.deepEqual(gems.spendRoom, { field: SPENT, roomLeft: 44888 - 1 - spentAfter }, 'GemsUpg4: room below 44888')
  const warning = view.warnings.find((entry) => entry.ruleId === 'GemsUpg4')
  assert.deepEqual([warning?.kind, warning?.current, warning?.after], ['near', 30000, spentAfter])
  const none = gemsAdvice({ gifts: 500, money: 500, spent: 0, balance: 100, wave: 25000 }).gems
  const everyone = model.banRules.find((rule) => rule.id === 'GemsSpent').condition.gt
  assert.deepEqual(none.spendRoom, { field: SPENT, roomLeft: everyone - 1 - Math.round(none.rows.reduce((sum, row) => sum + 10 ** row.costLog10, 0)) })
  for (const list of view.buy.filter((entry) => entry.currency !== 'gems')) assert.equal(list.spendRoom, null, list.currency)
})
