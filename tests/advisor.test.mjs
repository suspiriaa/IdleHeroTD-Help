// buildAdvice: the advisor view of an account. Synthetic upgrades on synthetic cells (see
// tests/helpers/advisor.mjs) next to the real formulas, so every expectation can be worked out here.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import {
  EMPTY_AMOUNT_PATH, buildAccount, buildModel, fieldOf, gameData, numbersOf, realModel, realUpgradeData,
} from './helpers/advisor.mjs'

const { buildAdvice } = await loadTsModule('src/lib/advisor.ts')
const { accountParams } = await loadTsModule('src/lib/economy/value.ts')
const { log10HpAt } = await loadTsModule('src/lib/economy/enemy-hp.ts')

const near = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not within ${epsilon} of ${expected}`)

function advise(shapes, accountOptions = {}, { horizon = '1d', banRules } = {}) {
  const { model, upgradeData } = buildModel(shapes, { banRules })
  const account = buildAccount(model, accountOptions)
  return { view: buildAdvice(account, upgradeData, model, gameData, { horizon }), model, account }
}

const listOf = (view, currency) => view.buy.find((list) => list.currency === currency)
const idsOf = (list) => list.rows.map((row) => row.upgradeId)
const ticket = (id, perLevel, baseCost, extra = {}) => ({ id, perLevel, cell: { baseCost, maxLevel: 1, ...extra } })

test('greedy picks highest waves-per-cost first and stops at budget', () => {
  // x1.5 for 10 tickets, x2 for 100, x11 for 1000: by waves per ticket small > big > dear.
  const shapes = [ticket('weekly.big', 1, 100), ticket('weekly.dear', 10, 1000), ticket('weekly.small', 0.5, 10)]
  // 105 tickets: buying small first leaves 95, too little for big; buying big first would leave 5.
  assert.deepEqual(idsOf(listOf(advise(shapes, { balances: { tickets: Math.log10(105) } }).view, 'tickets')), ['weekly.small'])
  const tickets = listOf(advise(shapes, { balances: { tickets: Math.log10(115) } }).view, 'tickets')
  assert.deepEqual(idsOf(tickets), ['weekly.big', 'weekly.small'], 'rows sorted by waves; the 1000-ticket step does not fit')
  near(tickets.rows[0].costLog10, 2)
  near(tickets.rows[1].costLog10, 1)
  assert.ok(tickets.totalWaves >= 50, `x3 in all gains ${tickets.totalWaves} waves`)
  for (const row of tickets.rows) assert.ok(Number.isInteger(row.waves) && row.waves >= 0)

  const rich = listOf(advise(shapes, { balances: { tickets: Math.log10(1200) } }).view, 'tickets')
  assert.deepEqual(idsOf(rich), ['weekly.dear', 'weekly.big', 'weekly.small'])
  near(rich.rows[0].damageLog10Equivalent, Math.log10(11), 1e-6)
  assert.deepEqual(idsOf(listOf(advise(shapes, { balances: { tickets: Math.log10(9) } }).view, 'tickets')), [])
})

test('one row per upgrade: steps that alternate between two upgrades are added up, rows sorted by waves', () => {
  // Two linear upgrades of near-equal value per ticket: the greedy alternates between their blocks.
  const shapes = [
    { id: 'weekly.dmg', perLevel: 0.1, cell: { baseCost: 1, maxLevel: 100000 } },
    { id: 'weekly.gold', effect: 'gold', perLevel: 0.1, cell: { baseCost: 1, maxLevel: 100000 } },
  ]
  const { view, account, model } = advise(shapes, { balances: { tickets: 4 } })
  const tickets = listOf(view, 'tickets')
  assert.deepEqual(idsOf(tickets).sort(), ['weekly.dmg', 'weekly.gold'])
  const params = accountParams(account, model)
  for (const row of tickets.rows) {
    assert.equal(row.fromLevel, 0)
    assert.ok(row.toLevel > 1, `${row.upgradeId}: several steps`)
    const [shape] = shapes.filter((entry) => entry.id === row.upgradeId)
    const k = shape.perLevel
    const exponent = shape.effect === 'gold' ? params.goldExponent : 1
    near(row.damageLog10Equivalent, exponent * Math.log10(1 + row.toLevel * k), 1e-6)
  }
  assert.ok(tickets.rows[0].waves >= tickets.rows[1].waves)
  near(tickets.rows.reduce((sum, row) => sum + 10 ** (row.costLog10 - 4), 0), 1, 1e-3)
})

test('merges consecutive steps of the same upgrade', () => {
  // One level costs 1 ticket and a step spends at most 1/20 of what is left, so 100 tickets take many steps.
  const { view } = advise([{ id: 'weekly.cheap', perLevel: 0.01, cell: { baseCost: 1, maxLevel: 1000 } }], { balances: { tickets: Math.log10(100.5) } })
  const [row, ...rest] = listOf(view, 'tickets').rows
  assert.equal(rest.length, 0)
  assert.equal(row.fromLevel, 0)
  assert.equal(row.toLevel, 100)
  near(row.costLog10, 2)
})

test('1d budget = balance + 24 x rate for a currency with a stored rate (energy); others balance only (hasRate false)', () => {
  const shapes = [{ id: 'research.dmg', tree: 'research', cell: { baseCost: 1e9, maxLevel: 1 } }, ticket('weekly.dmg', 1, 1e9)]
  const options = { balances: { energy: 3, tickets: Math.log10(50) }, rates: { energy: { currentLog10: 2, bestLog10: 4 }, gold: { currentLog10: null, bestLog10: 150 } } }
  const day = advise(shapes, options).view
  assert.deepEqual(day.buy.map((list) => list.currency), ['energy', 'tickets'], 'only currencies the upgrades spend, never gold or exp')
  near(listOf(day, 'energy').budgetLog10, Math.log10(1000 + 24 * 100))
  assert.equal(listOf(day, 'energy').hasRate, true)
  near(listOf(day, 'tickets').budgetLog10, Math.log10(50))
  assert.equal(listOf(day, 'tickets').hasRate, false)
  near(listOf(advise(shapes, options, { horizon: '1h' }).view, 'energy').budgetLog10, Math.log10(1100))

  const bestOnly = advise(shapes, { ...options, rates: { energy: { currentLog10: null, bestLog10: 1 } } }, { horizon: '1h' }).view
  near(listOf(bestOnly, 'energy').budgetLog10, Math.log10(1010))
  const noRate = advise(shapes, { ...options, rates: {} }).view
  assert.equal(listOf(noRate, 'energy').hasRate, false)
  near(listOf(noRate, 'energy').budgetLog10, 3)
  assert.deepEqual(day.kpis.ratesLog10, { gold: 150, energy: 2, exp: null })
  assert.equal(day.kpis.balances.length, Object.keys(realModel.currencies).length)
  assert.ok(day.assumptions.includes('rateOnlyForEnergy'))
})

test('never lists gate unknown, above waveReq, maxed or prerequisite-missing upgrades', () => {
  const step = (id, extra) => ({ id, perLevel: 0.1, cell: { baseCost: 1, maxLevel: 5, ...extra?.cell }, gate: extra?.gate })
  const shapes = [
    step('weekly.unknown', { gate: 'unknown' }),
    step('weekly.waveReq', { cell: { waveReq: 20000 } }),
    step('weekly.minWave', { gate: { kind: 'minWave', wave: 20000 } }),
    step('weekly.maxed'),
    step('weekly.prereq', { gate: { kind: 'prereq', saveField: 'otherCell', minLevel: 3 } }),
    step('weekly.flag', { gate: { kind: 'flag', saveField: 'someUnlock' } }),
    step('weekly.rank', { gate: { kind: 'heroRank', minRank: 2000, listField: 'listHeroDataPrefabs', heroField: 'highestRankBeforeAscension' } }),
    step('weekly.byLevel', { cell: { waveReq: 20000 }, gate: { kind: 'waveByLevel', base: 9000, perLevel: 1000 } }),
    step('weekly.open'),
    step('weekly.prereqMet', { gate: { kind: 'all', conditions: [{ kind: 'minWave', wave: 500 }, { kind: 'prereq', saveField: 'metCell', minLevel: 3 }] } }),
  ]
  const options = {
    bestWave: 10000,
    balances: { tickets: 6 },
    levels: { [fieldOf('weekly.maxed')]: 5, otherCell: 2, metCell: 3 },
    flags: { someUnlock: false },
    banInputs: { maxRankBeforeAscension: 1500 },
  }
  const rows = listOf(advise(shapes, options).view, 'tickets').rows
  assert.deepEqual(idsOf({ rows }).sort(), ['weekly.byLevel', 'weekly.open', 'weekly.prereqMet'])
  assert.ok(rows.find((row) => row.upgradeId === 'weekly.byLevel').toLevel <= 2, 'wave 10000 opens levels 1 and 2 only')

  const opened = advise(shapes, { ...options, flags: { someUnlock: true }, banInputs: { maxRankBeforeAscension: 2000 } }).view
  assert.ok(idsOf(listOf(opened, 'tickets')).includes('weekly.flag'))
  assert.ok(idsOf(listOf(opened, 'tickets')).includes('weekly.rank'))
  assert.throws(() => advise([step('weekly.odd', { gate: { kind: 'moonPhase' } })], options), /unknown gate kind/)
  assert.throws(() => advise([step('weekly.odd', { gate: 'later' })], options), /gate/)
})

test('ban caps are hard limits: an active cap stops one level below it and rides on the row', () => {
  const capped = (id, gate, level = 0) => ({ shape: { id, perLevel: 0.1, cell: { baseCost: 1, maxLevel: 6 }, gate }, level })
  const gifts = (below) => [{ saveField: 'statDailyGiftsClaimed', below }]
  const cases = [
    capped('weekly.always', { kind: 'banCap', banAtLevel: 4 }),
    capped('weekly.whenHolds', { kind: 'banCap', banAtLevel: 3, when: gifts(50) }),
    capped('weekly.whenNot', { kind: 'banCap', banAtLevel: 3, when: gifts(5) }),
    capped('weekly.unreadable', { kind: 'banCap', banAtLevel: 2, when: [{ saveField: 'statNotInTheSave', below: 1 }] }),
    capped('weekly.two', { kind: 'all', conditions: [{ kind: 'banCap', banAtLevel: 5 }, { kind: 'banCap', banAtLevel: 3, when: gifts(50) }] }),
    capped('weekly.atCap', { kind: 'banCap', banAtLevel: 4 }, 4),
  ]
  const levels = Object.fromEntries(cases.map(({ shape, level }) => [fieldOf(shape.id), level]))
  const { view } = advise(cases.map((entry) => entry.shape), { balances: { tickets: 6 }, levels, banInputs: { statDailyGiftsClaimed: 10 } })
  const rowOf = (id) => listOf(view, 'tickets').rows.find((row) => row.upgradeId === id)
  assert.deepEqual([rowOf('weekly.always').toLevel, rowOf('weekly.always').banAtLevel], [3, 4])
  assert.deepEqual([rowOf('weekly.whenHolds').toLevel, rowOf('weekly.whenHolds').banAtLevel], [2, 3])
  assert.deepEqual([rowOf('weekly.whenNot').toLevel, rowOf('weekly.whenNot').banAtLevel], [6, null])
  assert.deepEqual([rowOf('weekly.unreadable').toLevel, rowOf('weekly.unreadable').banAtLevel], [1, 2], 'a term the save cannot answer keeps the cap')
  assert.deepEqual([rowOf('weekly.two').toLevel, rowOf('weekly.two').banAtLevel], [2, 3])
  assert.equal(rowOf('weekly.atCap'), undefined)
})

const masteryHpScale = { id: 'mastery.hpScale', tree: 'mastery', effect: 'hpScale', perLevel: 0.005, cell: { baseCost: 5, maxLevel: 10 } }

test('bottleneck order: cheapBigBuy (>=100 waves) > shield (wave>=500 and >half active heroes of weak class) > damage', () => {
  // HeroIds 1, 4, 7 are class 1; 0, 3, 6, 9 class 0.
  const shieldTeam = { heroes: [1, 4, 7, 0, 3], weakClass: 1, bestWave: 32749 }
  const cheap = advise([masteryHpScale], { ...shieldTeam, balances: { masteryPoints: Math.log10(47) } }).view
  assert.equal(cheap.bottleneck.kind, 'cheapBigBuy')
  assert.equal(cheap.bottleneck.upgradeId, 'mastery.hpScale')
  assert.equal(cheap.bottleneck.currency, 'masteryPoints')
  near(cheap.bottleneck.costLog10, Math.log10(5))
  assert.ok(cheap.bottleneck.waves >= 100, `one level gains ${cheap.bottleneck.waves} waves`)

  const shield = advise([masteryHpScale], { ...shieldTeam, balances: { masteryPoints: Math.log10(4) } }).view
  assert.deepEqual(shield.bottleneck, { kind: 'shield', heroClassIndex: 1, reductionPct: 99 })
  const early = advise([masteryHpScale], { ...shieldTeam, bestWave: 2000 }).view
  assert.deepEqual(early.bottleneck, { kind: 'shield', heroClassIndex: 1, reductionPct: 50 })
  // The stored shield belongs to the block of the current run: its wave sets the card and the percentage.
  const midRun = advise([masteryHpScale], { ...shieldTeam, wave: 2000 }).view
  assert.deepEqual(midRun.bottleneck, { kind: 'shield', heroClassIndex: 1, reductionPct: 50 })
  assert.equal(advise([masteryHpScale], { ...shieldTeam, wave: 300 }).view.bottleneck.kind, 'damage', 'no shield below wave 500 of this run')

  const half = advise([masteryHpScale], { ...shieldTeam, heroes: [1, 4, 0, 3] })
  assert.equal(half.view.bottleneck.kind, 'damage', 'exactly half is not more than half')
  const curve = accountParams(half.account, half.model)
  near(half.view.bottleneck.hpFactorNext10, 10 ** (log10HpAt(32759, curve) - log10HpAt(32749, curve)))
  assert.ok(half.view.bottleneck.hpFactorNext10 > 1)
  assert.equal(advise([masteryHpScale], { ...shieldTeam, bestWave: 499 }).view.bottleneck.kind, 'damage')
})

test('the cheap big buy card carries the levels of its step and the ban cap it stops below', () => {
  const plain = advise([masteryHpScale], { balances: { masteryPoints: Math.log10(47) }, levels: { [fieldOf('mastery.hpScale')]: 2 } }).view.bottleneck
  assert.deepEqual([plain.kind, plain.fromLevel, plain.toLevel, plain.banAtLevel], ['cheapBigBuy', 2, 3, null])
  const capped = { ...masteryHpScale, gate: { kind: 'banCap', banAtLevel: 6 } }
  const card = advise([capped], { balances: { masteryPoints: Math.log10(1e6) }, levels: { [fieldOf('mastery.hpScale')]: 2 } }).view.bottleneck
  assert.equal(card.kind, 'cheapBigBuy')
  assert.equal(card.fromLevel, 2)
  assert.ok(card.toLevel > 2 && card.toLevel < 6, `the step stops below the cap (to ${card.toLevel})`)
  assert.equal(card.banAtLevel, 6)
})

test('goals: best+100 and next multiple of 1000', () => {
  const { view, account, model } = advise([ticket('weekly.x2', 1, 10)], { bestWave: 32749, balances: { tickets: 1 } })
  const curve = accountParams(account, model)
  assert.deepEqual(view.goals.map((goal) => goal.wave), [32849, 33000])
  for (const goal of view.goals) {
    near(goal.damageLog10Needed, log10HpAt(goal.wave, curve) - log10HpAt(32749, curve))
    near(goal.coveredLog10, Math.log10(2), 1e-9)
  }
  assert.deepEqual(advise([], { bestWave: 32900 }).view.goals.map((goal) => goal.wave), [33000])
  assert.deepEqual(advise([], { bestWave: 33000 }).view.goals.map((goal) => goal.wave), [33100, 34000])

  // A curve change counts through the HP it removes at the goal, which grows with the wave.
  const scaled = advise([masteryHpScale], { bestWave: 32749, balances: { masteryPoints: Math.log10(5) } })
  const after = { ...accountParams(scaled.account, scaled.model), bhc: 0.995 }
  const [near100, next1000] = scaled.view.goals
  near(next1000.coveredLog10, log10HpAt(33000, curve) - log10HpAt(33000, after), 1e-9)
  assert.ok(next1000.coveredLog10 > near100.coveredLog10)
})

test('new account gives an empty-but-valid view', () => {
  const account = buildAccount(realModel, { bestWave: 0, wave: 0, heroes: [] })
  const view = buildAdvice(account, realUpgradeData, realModel, gameData, { horizon: '1h' })
  assert.ok(view.buy.length > 0)
  for (const list of view.buy) {
    assert.deepEqual([list.rows, list.totalWaves, list.budgetLog10], [[], 0, -Infinity], list.currency)
  }
  assert.equal(view.buy.some((list) => list.currency === 'gold' || list.currency === 'exp'), false)
  assert.equal(view.bottleneck.kind, 'damage')
  assert.deepEqual(view.goals.map((goal) => goal.wave), [100, 1000])
  assert.deepEqual(view.goals.map((goal) => goal.coveredLog10), [0, 0])
  assert.deepEqual(view.warnings, [])
  assert.equal(view.reachWave, account.progress.bestWave, 'no list, no waves beyond the best')
  assert.deepEqual(view.notModelled, realModel.notModelled)
  assert.ok(view.assumptions.includes('damageLimitedAtBest'))
  for (const [where, value] of numbersOf(view)) {
    assert.ok(Number.isFinite(value) || (value === -Infinity && EMPTY_AMOUNT_PATH.test(where)), where)
  }
})

test('reachWave: the best wave plus every buy list together; a longer horizon reaches further with a rated currency', () => {
  const shapes = [
    { id: 'research.dmg', tree: 'research', perLevel: 0.1, cell: { baseCost: 100, multCost: 1, maxLevel: 1000 } },
    ticket('weekly.dmg', 1, 10),
  ]
  const options = { balances: { energy: 3, tickets: Math.log10(50) }, rates: { energy: { currentLog10: 4, bestLog10: null } } }
  const hour = advise(shapes, options, { horizon: '1h' }).view
  const day = advise(shapes, options, { horizon: '1d' }).view
  for (const view of [hour, day]) {
    assert.ok(Number.isInteger(view.reachWave))
    const best = Math.max(...view.buy.map((list) => list.totalWaves))
    assert.ok(view.reachWave >= view.kpis.bestWave + best, `${view.reachWave}: at least the best wave plus the longest list`)
  }
  assert.ok(listOf(day, 'energy').rows[0].toLevel > listOf(hour, 'energy').rows[0].toLevel, 'a day buys more levels')
  assert.ok(day.reachWave > hour.reachWave, `${day.reachWave} after a day, ${hour.reachWave} after an hour`)
  assert.equal(listOf(day, 'tickets').totalWaves, listOf(hour, 'tickets').totalWaves, 'tickets have no rate')
})

test('stops after 200 steps', () => {
  // Each step spends at most 1/20 of what is left, so 1e9 one-ticket levels need far more than 200 steps.
  const { view } = advise([{ id: 'weekly.endless', perLevel: 1e-6, cell: { baseCost: 1, maxLevel: 2e9 } }], { balances: { tickets: 9 } })
  const [row] = listOf(view, 'tickets').rows
  let left = 1e9
  let bought = 0
  for (let step = 0; step < 200; step++) {
    const levels = Math.max(1, Math.floor(left / 20))
    bought += levels
    left -= levels
  }
  assert.ok(Math.abs(row.toLevel - bought) <= 200, `${row.toLevel} levels after 200 steps, about ${bought} expected`)
  assert.ok(1e9 - row.toLevel > 1000, 'the budget was not used up')
})

test('rows flag a gain below one whole wave', () => {
  // x1.01 is about half a wave: something, but not a whole wave.
  const { view } = advise([ticket('weekly.tiny', 0.01, 1)], { bestWave: 32740, balances: { tickets: 0 } })
  const [row] = listOf(view, 'tickets').rows
  assert.deepEqual([row.waves, row.lessThanOneWave], [0, true])
  const whole = listOf(advise([ticket('weekly.x2', 1, 1)], { balances: { tickets: 0 } }).view, 'tickets').rows[0]
  assert.equal(whole.lessThanOneWave, false)
})

test('a level cost buy refreshes the economy inputs: later gold is worth more damage', () => {
  // The level cost step is far better per point, so it comes first; the gold step after it sees the cheaper levels.
  const shapes = [
    { id: 'mastery.levelCost', tree: 'mastery', effect: 'levelCost', perLevel: 0.005, cell: { baseCost: 3, maxLevel: 1 } },
    { id: 'mastery.gold', tree: 'mastery', effect: 'gold', perLevel: 1, cell: { baseCost: 100, maxLevel: 1 } },
  ]
  const { view, account, model } = advise(shapes, { balances: { masteryPoints: Math.log10(103.5) } })
  const gold = listOf(view, 'masteryPoints').rows.find((row) => row.upgradeId === 'mastery.gold')
  const before = accountParams(account, model).goldExponent
  const after = Math.log(1.05) / Math.log(1 + 0.065 * 0.995)
  near(gold.damageLog10Equivalent, after * Math.log10(2), 1e-9)
  assert.ok(Math.abs(after - before) > 1e-3)
})

test('ultimus cells are paid in the token colour each cell names', () => {
  const ultimus = (id, tokenColor) => ({ id, tree: 'ultimus', perLevel: 0.1, cell: { baseCost: 1, multCost: 1, maxLevel: 5, extra: { tokenColor } } })
  const { view } = advise([ultimus('ultimus.blue', 0), ultimus('ultimus.supreme', 3)], { balances: { tokensBlue: 2, tokensSupreme: 2, tokensRed: 2 } })
  assert.deepEqual(view.buy.map((list) => list.currency), ['tokensBlue', 'tokensSupreme'])
  assert.deepEqual(idsOf(listOf(view, 'tokensBlue')), ['ultimus.blue'])
  assert.deepEqual(idsOf(listOf(view, 'tokensSupreme')), ['ultimus.supreme'])
})

test('assumptions say noRates when no buy currency has a stored rate', () => {
  const { view } = advise([ticket('weekly.x2', 1, 10)], { balances: { tickets: 1 } })
  assert.ok(view.assumptions.includes('noRates'))
  assert.ok(!view.assumptions.some((line) => line.startsWith('rateOnlyFor')))
})

test('a ban cap term on a BigDouble field compares in log10, as banInputs holds it', () => {
  const gate = { kind: 'banCap', banAtLevel: 3, when: [{ saveField: 'resGold_big', below: 1e10 }] }
  const shapes = [{ id: 'weekly.capped', perLevel: 0.1, cell: { baseCost: 1, maxLevel: 6 }, gate }]
  const rowWith = (goldLog10) => listOf(advise(shapes, { balances: { tickets: 6 }, banInputs: { resGold_big: goldLog10 } }).view, 'tickets').rows[0]
  assert.deepEqual([rowWith(9).toLevel, rowWith(9).banAtLevel], [2, 3], 'gold 1e9 is below 1e10: the cap applies')
  assert.deepEqual([rowWith(11).toLevel, rowWith(11).banAtLevel], [6, null], 'gold 1e11 is not below 1e10')
})
