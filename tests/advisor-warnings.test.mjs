// Ban rule warnings of the advisor: a rule that already holds for the account is `over`; a rule that
// holds only for the value after a day's buy lists (all lists together) is `planCrosses`; a rule
// marked warnNear whose value is (or after the buy lists would be) at least 90% of its threshold is
// `near`. Rules that need a value only the running game has are skipped and named in the assumptions.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { buildAccount, buildModel, fieldOf, gameData, realModel, realUpgradeData } from './helpers/advisor.mjs'

const { buildAdvice } = await loadTsModule('src/lib/advisor.ts')

const rule = (id, warnNear, condition) => ({ id, warnNear, condition })
const RULES = [
  rule('WaveHigh', true, { field: 'statHighestWave', gt: 30000 }),
  rule('HeroNear', true, { field: 'statHighestHeroLevel', gt: 19888 }),
  rule('HeroBracket', true, { field: 'statHighestHeroLevel', gt: 6988, and: { field: 'statHighestWave', lt: 21000 } }),
  rule('GoldNear', true, { field: 'resGold_big', gt: 1e150 }),
  rule('GoldExponent', true, { field: 'resGold_big.exponent', gt: 5555 }),
  rule('GoldInfinite', true, { field: 'resGold_big', infinite: true }),
  rule('HpZero', false, { field: 'baseEnemyHp_big', lte: 0 }),
  rule('SpeedQuiet', false, { field: 'gameSpeedNormal', gt: 6 }),
  rule('TimeScale', false, { value: 'timeScale', gte: 1.1 }),
  rule('RanksNear', true, { value: 'heroRankSum', gte: 248000 }),
  rule('OverMaxWeekly', false, { value: 'cellLevel', tree: 'weekly', gt: 'maxLevel' }),
  rule('OverMaxSpells', false, { value: 'cellLevel', tree: 'spells', gt: 25 }),
  rule('Paid', false, { all: [{ field: 'statMoneySpent', lt: 40 }, { field: 'iapDamage', eq: true }] }),
  rule('AnyPaid', false, { all: [{ field: 'statMoneySpent', lt: 10 }, { any: [{ field: 'iapKillGold', eq: true }, { field: 'iapDamage', eq: true }] }] }),
  rule('AllNear', true, { all: [{ field: 'statMoneySpent', lt: 40 }, { field: 'statHighestHeroLevel', gt: 19000 }] }),
]

const BAN_INPUTS = {
  statHighestWave: 32749,
  statHighestHeroLevel: 18500,
  resGold_big: 149.98,
  'resGold_big.exponent': 140,
  baseEnemyHp_big: 300,
  gameSpeedNormal: 6,
  heroRankSum: 240000,
  statMoneySpent: 0,
  iapDamage: true,
  iapKillGold: false,
}

function warningsFor(banInputs, levels = { [fieldOf('weekly.dmg')]: 7 }, rules = RULES) {
  const { model, upgradeData } = buildModel([{ id: 'weekly.dmg', cell: { maxLevel: 5 } }], { banRules: rules })
  const account = buildAccount(model, { bestWave: 32749, banInputs: { ...BAN_INPUTS, ...banInputs }, levels })
  return buildAdvice(account, upgradeData, model, gameData, { horizon: '1h' })
}

const byRule = (view) => Object.fromEntries(view.warnings.map((warning) => [warning.ruleId, warning]))

test('a rule the account already meets is over; a warnNear rule at 90% of its threshold is near', () => {
  const warnings = byRule(warningsFor({}))
  assert.deepEqual(Object.keys(warnings).sort(), ['AllNear', 'AnyPaid', 'GoldNear', 'HeroNear', 'OverMaxWeekly', 'Paid', 'RanksNear', 'WaveHigh'])
  assert.deepEqual(warnings.WaveHigh, {
    ruleId: 'WaveHigh', field: 'statHighestWave', current: 32749, limit: 30000, after: 32749, kind: 'over', isLog10: false, brackets: [],
  })
  assert.deepEqual(warnings.HeroNear, {
    ruleId: 'HeroNear', field: 'statHighestHeroLevel', current: 18500, limit: 19888, after: null, kind: 'near', isLog10: false, brackets: [],
  })
  assert.deepEqual(warnings.RanksNear, {
    ruleId: 'RanksNear', field: 'heroRankSum', current: 240000, limit: 248000, after: null, kind: 'near', isLog10: false, brackets: [],
  })
  assert.equal(byRule(warningsFor({ statHighestHeroLevel: 17800 })).HeroNear, undefined, '17800 is below 90% of 19888')
})

test('a rule that is not warnNear gives nothing near its threshold, but still gives over', () => {
  assert.equal(byRule(warningsFor({})).SpeedQuiet, undefined, 'at 6 against > 6')
  assert.equal(byRule(warningsFor({ gameSpeedNormal: 7 })).SpeedQuiet.kind, 'over')
  assert.equal(byRule(warningsFor({ statMoneySpent: 39 })).Paid.kind, 'over')
  assert.throws(() => warningsFor({}, undefined, [{ id: 'NoFlag', condition: { field: 'statHighestWave', gt: 1 } }]), /warnNear/)
})

test('on the real model the normal game speed at its usual maximum gives no warning', () => {
  const account = buildAccount(realModel, { bestWave: 1000, heroes: [] })
  const advise = (speed) => buildAdvice({ ...account, banInputs: { ...account.banInputs, gameSpeedNormal: speed } }, realUpgradeData, realModel, gameData, { horizon: '1h' })
  assert.equal(advise(6).warnings.some((warning) => warning.ruleId === 'GS_Normal'), false)
  assert.equal(advise(7).warnings.find((warning) => warning.ruleId === 'GS_Normal')?.kind, 'over')
})

test('BigDouble fields compare in log10 and near is a ratio: within log10(1/0.9) of the threshold', () => {
  assert.deepEqual(byRule(warningsFor({})).GoldNear, {
    ruleId: 'GoldNear', field: 'resGold_big', current: 149.98, limit: 150, after: null, kind: 'near', isLog10: true, brackets: [],
  })
  assert.equal(byRule(warningsFor({ resGold_big: 149.9 })).GoldNear, undefined, 'gold at 0.79 of the threshold')
  assert.equal(byRule(warningsFor({ resGold_big: 151 })).GoldNear.kind, 'over')
  assert.equal(byRule(warningsFor({ baseEnemyHp_big: -Infinity })).HpZero.kind, 'over', 'an enemy HP of 0 is log10 -Infinity')
  assert.equal(byRule(warningsFor({ 'resGold_big.exponent': 5600 })).GoldExponent.kind, 'over', 'a stored exponent is a plain number')
})

test('a warning shows the leaf that matched or is near', () => {
  const warnings = byRule(warningsFor({}))
  assert.deepEqual([warnings.AnyPaid.field, warnings.AnyPaid.current], ['iapDamage', true])
  assert.equal(warnings.Paid.field, 'iapDamage')
  assert.deepEqual([warnings.AllNear.field, warnings.AllNear.kind], ['statHighestHeroLevel', 'near'])
})

test('near is measured after the buy lists: best wave plus the plan waves, spend statistic plus the plan spend', () => {
  const ahead = [rule('WaveAhead', true, { field: 'statHighestWave', gt: 36400 }), rule('SpentAhead', true, { field: 'statGemsSpent', gt: 10000 })]
  const shapes = [{ id: 'weekly.x2', perLevel: 1, cell: { baseCost: 10, maxLevel: 1 } }, { id: 'gems.dmg', tree: 'gems', perLevel: 0.01, cell: { baseCost: 50, maxLevel: 1000 } }]
  const { model, upgradeData } = buildModel(shapes, { banRules: ahead })
  const advise = (balances) => {
    const account = buildAccount(model, { bestWave: 32749, balances, banInputs: { statHighestWave: 32749, statGemsSpent: 8000 } })
    return buildAdvice(account, upgradeData, model, gameData, { horizon: '1h' })
  }
  assert.deepEqual(advise({}).warnings, [], 'neither 32749 nor 8000 is at 90% of its threshold')
  const view = advise({ tickets: 1, gems: 5 })
  const gems = view.buy.find((list) => list.currency === 'gems')
  assert.equal(gems.spendCapRuleId, 'SpentAhead')
  assert.deepEqual(view.warnings.map((warning) => [warning.ruleId, warning.kind, warning.current]).sort(), [['SpentAhead', 'near', 8000], ['WaveAhead', 'near', 32749]])
})

test('a bracket rule needs its account terms; cellLevel compares each cell of the tree with its max level', () => {
  assert.equal(byRule(warningsFor({ statHighestHeroLevel: 7000 })).HeroBracket, undefined)
  assert.equal(byRule(warningsFor({ statHighestHeroLevel: 7000, statHighestWave: 20000 })).HeroBracket.kind, 'over')
  assert.deepEqual(byRule(warningsFor({})).OverMaxWeekly, {
    ruleId: 'OverMaxWeekly', field: fieldOf('weekly.dmg'), current: 7, limit: 5, after: null, kind: 'over', isLog10: false, brackets: [],
  })
  assert.equal(byRule(warningsFor({}, { [fieldOf('weekly.dmg')]: 5 })).OverMaxWeekly, undefined, 'a cell at its max level is not near a ban')
})

test('a warning names the guard terms of its rule (the bracket it applies in), other than the field it shows', () => {
  const bracket = byRule(warningsFor({ statHighestHeroLevel: 7000, statHighestWave: 20000 })).HeroBracket
  assert.deepEqual(bracket.brackets, [{ field: 'statHighestWave', op: 'lt', limit: 21000, isLog10: false }])
  const warnings = byRule(warningsFor({}))
  assert.deepEqual(warnings.AllNear.brackets, [{ field: 'statMoneySpent', op: 'lt', limit: 40, isLog10: false }])
  assert.deepEqual(warnings.AnyPaid.brackets, [{ field: 'statMoneySpent', op: 'lt', limit: 10, isLog10: false }], 'terms inside any are not brackets')
  const real = realModel.banRules.find((entry) => entry.id === 'Wave3')
  const view = advise3Lists([real], { statDailyGiftsClaimed: 5, statMoneySpent: 0 })
  assert.deepEqual(view.warnings[0].brackets, [
    { field: 'statDailyGiftsClaimed', op: 'lt', limit: 10, isLog10: false },
    { field: 'statMoneySpent', op: 'lt', limit: 75, isLog10: false },
  ])
})

test('rules that need a run-time value or data the advisor does not have are skipped and listed', () => {
  const view = warningsFor({})
  assert.ok(view.assumptions.includes('runtimeBanRulesSkipped:TimeScale'))
  assert.ok(view.assumptions.includes('banRulesWithoutData:OverMaxSpells'))
  assert.ok(view.assumptions.includes('overMaxModelledCellsOnly'))
  assert.equal(byRule(view).TimeScale, undefined)
})

test('the real ban rules skip exactly the ones whose values exist only at run time', () => {
  const account = buildAccount(realModel, { bestWave: 32749, heroes: [] })
  const view = buildAdvice(account, realUpgradeData, realModel, gameData, { horizon: '1h' })
  const listed = (prefix) => view.assumptions.find((line) => line.startsWith(prefix))?.slice(prefix.length).split(',').sort()
  assert.deepEqual(listed('runtimeBanRulesSkipped:'), ['1Rank_99', 'GS_Adjusted', 'Time'])
  assert.deepEqual(listed('banRulesWithoutData:'), ['OverMax_Spells'])
})

test('a ban rule that names a value the account does not have is an error, not a silent pass', () => {
  const { model, upgradeData } = buildModel([], { banRules: [rule('Odd', true, { field: 'statNothing', gt: 1 })] })
  const account = buildAccount(buildModel([]).model, {})
  assert.throws(() => buildAdvice(account, upgradeData, model, gameData, { horizon: '1h' }), /statNothing/)
})

// ---- The best wave after all buy lists together ----

// Three currencies, each with one cheap x1e6 damage level: each list alone gains 700 waves from 10000.
const BEST = 10000
const THREE_LISTS = [
  { id: 'weekly.a', tree: 'weekly', perLevel: 1e6, cell: { maxLevel: 1 } },
  { id: 'gems.b', tree: 'gems', perLevel: 1e6, cell: { maxLevel: 1 } },
  { id: 'tournament.c', tree: 'tournament', perLevel: 1e6, cell: { maxLevel: 1 } },
]
const ALL_BALANCES = { tickets: 0, gems: 0, tournamentPoints: 0 }

function advise3Lists(rules, banInputs = {}, { balances = ALL_BALANCES, horizon = '1d' } = {}) {
  const { model, upgradeData } = buildModel(THREE_LISTS, { banRules: rules })
  const account = buildAccount(model, { bestWave: BEST, balances, banInputs: { statHighestWave: BEST, ...banInputs } })
  return buildAdvice(account, upgradeData, model, gameData, { horizon })
}

test('a wave rule the lists cross only together is planCrosses: a young-account bracket (Wave3)', () => {
  const wave3 = realModel.banRules.find((entry) => entry.id === 'Wave3')
  assert.equal(wave3.condition.gt, 11999)
  for (const horizon of ['1h', '1d']) {
    const view = advise3Lists([wave3], { statDailyGiftsClaimed: 5, statMoneySpent: 0 }, { horizon })
    assert.deepEqual(view.buy.map((list) => list.totalWaves), [700, 700, 700], 'each list alone stays below 11999')
    assert.equal(view.reachWave, 12100)
    const [warning] = view.warnings
    assert.deepEqual([warning.ruleId, warning.kind, warning.current, warning.after, warning.limit], ['Wave3', 'planCrosses', BEST, 12100, 11999], horizon)
  }
  const outside = advise3Lists([wave3], { statDailyGiftsClaimed: 50, statMoneySpent: 0 })
  assert.deepEqual(outside.warnings, [], 'no warning outside the bracket')
})

test('one list alone stays near a wave limit; the same lists together cross it', () => {
  const rules = [rule('WaveMid', true, { field: 'statHighestWave', gt: 11000 })]
  const one = advise3Lists(rules, {}, { balances: { tickets: 0 } })
  assert.equal(one.reachWave, 10700)
  assert.deepEqual(one.warnings.map((warning) => [warning.kind, warning.after]), [['near', 10700]], 'one list: 10700 is near 11000')
  const all = advise3Lists(rules)
  assert.deepEqual(all.warnings.map((warning) => [warning.kind, warning.after]), [['planCrosses', 12100]], 'three lists: 12100 is past 11000')
  const two = advise3Lists(rules, {}, { balances: { tickets: 0, gems: 0 } })
  assert.equal(two.warnings[0].kind, 'planCrosses', 'two lists: 11400 is past 11000')
  assert.equal(two.warnings[0].after, two.reachWave, 'the projection is the reach headline of the 1-day lists')
})

test('a rule the account already meets stays over, and a wave far below the limit gives nothing', () => {
  const over = advise3Lists([rule('WaveLow', true, { field: 'statHighestWave', gt: 9000 })])
  assert.deepEqual(over.warnings.map((warning) => warning.kind), ['over'])
  assert.deepEqual(advise3Lists([rule('WaveFar', true, { field: 'statHighestWave', gt: 20000 })]).warnings, [])
})

test('on the 1-hour view the wave projection still uses a day of income', () => {
  const shapes = [{ id: 'research.e', tree: 'research', perLevel: 1e6, cell: { maxLevel: 1, baseCost: 1e6 } }]
  const { model, upgradeData } = buildModel(shapes, { banRules: [rule('WaveDay', true, { field: 'statHighestWave', gt: 10500 })] })
  // 1e5 energy now and 1e5 per hour: one hour (2e5) cannot pay 1e6, a day (2.5e6) can.
  const account = buildAccount(model, { bestWave: BEST, balances: { energy: 5 }, rates: { energy: { currentLog10: 5 } }, banInputs: { statHighestWave: BEST } })
  const hour = buildAdvice(account, upgradeData, model, gameData, { horizon: '1h' })
  assert.equal(hour.reachWave, BEST, 'nothing to buy within the hour')
  assert.deepEqual(hour.warnings.map((warning) => [warning.kind, warning.after]), [['planCrosses', 10700]])
  const day = buildAdvice(account, upgradeData, model, gameData, { horizon: '1d' })
  assert.equal(day.reachWave, 10700)
})

// ---- The most energy held ----

test('the most energy held is projected as the larger of its value and a day of energy (balance + 24 h income)', () => {
  const energy3 = realModel.banRules.find((entry) => entry.id === 'Energy3')
  assert.equal(energy3.condition.gt, 8188188188)
  const { model, upgradeData } = buildModel([], { banRules: [energy3] })
  const advise = (heldNow, balanceLog10, rateLog10) => {
    const banInputs = { statMostEnergyHeld: heldNow, statDailyGiftsClaimed: 5, statMoneySpent: 0 }
    const rates = rateLog10 === null ? {} : { energy: { currentLog10: rateLog10 } }
    const account = buildAccount(model, { bestWave: BEST, balances: { energy: balanceLog10 }, rates, banInputs })
    return buildAdvice(account, upgradeData, model, gameData, { horizon: '1h' }).warnings
  }
  // 1e9 held now, 1e9 balance and 5e8 per hour: a day brings 1.3e10, past 8,188,188,188.
  const [crossing] = advise(1e9, 9, Math.log10(5e8))
  assert.deepEqual([crossing.ruleId, crossing.kind, crossing.current], ['Energy3', 'planCrosses', 1e9])
  assert.ok(Math.abs(crossing.after - 1.3e10) < 1, 'balance + 24 h of income')
  assert.deepEqual(crossing.brackets.map((bracket) => bracket.field), ['statDailyGiftsClaimed', 'statMoneySpent'])
  // A day brings 7.5e9: at least 90% of the threshold, not past it.
  const [near] = advise(1e9, Math.log10(3e9), Math.log10(1.875e8))
  assert.deepEqual([near.kind, Math.round(near.after)], ['near', 7.5e9])
  // A held value above the day's budget stays as it is; no rate means the balance alone.
  const [kept] = advise(7.9e9, 9, null)
  assert.deepEqual([kept.kind, kept.after], ['near', 7.9e9])
  assert.deepEqual(advise(1e6, 6, null), [], 'far below the threshold')
})
