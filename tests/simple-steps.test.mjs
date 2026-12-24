// The simple view of the upgrade guide: the first steps across every currency's rows, what they gain
// together, and the plain-language texts of a step. Synthetic upgrades on synthetic cells (see
// tests/helpers/advisor.mjs) next to the real formulas, so each expectation can be worked out here.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { buildAccount, buildModel, gameData } from './helpers/advisor.mjs'

const { buildAdvice } = await loadTsModule('src/lib/advisor.ts')
const { combineEffects } = await loadTsModule('src/lib/advisor/plan.ts')
const { NO_EFFECT, accountParams, upgradeEffect, wavesGained, wavesGainedFractional } = await loadTsModule('src/lib/economy/value.ts')
const { TOP_STEPS, simpleStepsOf } = await loadTsModule('src/components/advisor/simple-steps.ts')
const { balanceText, costText, friendlyAmountLog10, stepTexts, summaryTexts } = await loadTsModule('src/components/advisor/simple-text.ts')

const cheapRound = (id, perLevel, extra = {}) => ({ id, tree: id.split('.')[0], perLevel, cell: { baseCost: 10, maxLevel: 1, ...extra } })

function scenario(shapes, accountOptions = {}, { horizon = '1d', banRules } = {}) {
  const { model, upgradeData } = buildModel(shapes, { banRules })
  const account = buildAccount(model, accountOptions)
  const view = buildAdvice(account, upgradeData, model, gameData, { horizon })
  return { model, upgradeData, account, view, steps: simpleStepsOf(view, account, model, upgradeData) }
}

const idsOf = (list) => list.map((step) => step.row.upgradeId)
const THOUSAND = Math.log10(1000)
const RICH = { balances: { tickets: THOUSAND, tournamentPoints: THOUSAND, masteryPoints: THOUSAND } }

// Five one-level upgrades in three currencies; the gain grows with perLevel.
const FIVE = [
  cheapRound('weekly.small', 0.2),
  cheapRound('weekly.mid', 0.5),
  cheapRound('tournament.big', 3),
  cheapRound('tournament.tiny', 0.05),
  cheapRound('mastery.low', 1),
]

test('top 3 steps by waves across currencies', () => {
  const { steps, view } = scenario(FIVE, RICH)
  assert.equal(TOP_STEPS, 3)
  assert.deepEqual(idsOf(steps.top), ['tournament.big', 'mastery.low', 'weekly.mid'])
  assert.deepEqual(idsOf(steps.later), ['weekly.small', 'tournament.tiny'])
  assert.deepEqual(steps.top.map((step) => step.currency), ['tournamentPoints', 'masteryPoints', 'tickets'])
  const rows = view.buy.flatMap((list) => list.rows)
  assert.equal(steps.top.length + steps.later.length, rows.length, 'every row of the advisor is either a step or a later one')
  for (const step of [...steps.top, ...steps.later]) {
    assert.ok(rows.includes(step.row), `${step.row.upgradeId}: the row is the advisor's own`)
  }
  const waves = [...steps.top, ...steps.later].map((step) => step.row.waves)
  assert.deepEqual(waves, [...waves].sort((a, b) => b - a), 'most waves first, across the currencies')
})

test('with fewer than three rows every row is a step and nothing is later', () => {
  const { steps } = scenario(FIVE.slice(0, 2), RICH)
  assert.deepEqual(idsOf(steps.top), ['weekly.mid', 'weekly.small'])
  assert.deepEqual(steps.later, [])
})

test('equal whole waves are ordered by fractional waves, across currencies', () => {
  // Gains of about a wave or less: the whole waves tie, the fractional ones do not.
  const shapes = [cheapRound('weekly.low', 0.002), cheapRound('tournament.high', 0.004), cheapRound('mastery.mid', 0.003), cheapRound('mastery.big', 3)]
  const { steps, view, model, upgradeData, account } = scenario(shapes, RICH)
  const rows = view.buy.flatMap((list) => list.rows)
  const tied = rows.filter((row) => row.upgradeId !== 'mastery.big')
  assert.equal(new Set(tied.map((row) => row.waves)).size, 1, 'the three small rows tie on whole waves')
  const params = accountParams(account, model)
  const fractionalOf = (id) => {
    const row = rows.find((entry) => entry.upgradeId === id)
    const upgrade = model.upgrades.find((entry) => entry.id === id)
    const cell = upgradeData.trees[upgrade.tree].cells.find((entry) => entry.cell === upgrade.cell)
    return wavesGainedFractional(upgradeEffect(upgrade, cell, row.fromLevel, row.toLevel, params), params)
  }
  assert.ok(fractionalOf('tournament.high') > fractionalOf('mastery.mid') && fractionalOf('mastery.mid') > fractionalOf('weekly.low'))
  assert.deepEqual(idsOf(steps.top), ['mastery.big', 'tournament.high', 'mastery.mid'])
  assert.deepEqual(idsOf(steps.later), ['weekly.low'])
  assert.ok(steps.top[1].fractional > steps.top[2].fractional && steps.top[2].fractional > steps.later[0].fractional)
})

test('combined gain equals wavesGained of combined effects', () => {
  const { steps, model, upgradeData, account } = scenario(FIVE, RICH)
  const params = accountParams(account, model)
  const effects = steps.top.map(({ row }) => {
    const upgrade = model.upgrades.find((entry) => entry.id === row.upgradeId)
    const cell = upgradeData.trees[upgrade.tree].cells.find((entry) => entry.cell === upgrade.cell)
    return upgradeEffect(upgrade, cell, row.fromLevel, row.toLevel, params)
  })
  const together = effects.reduce(combineEffects, NO_EFFECT)
  assert.equal(steps.topWaves, wavesGained(together, params))
  assert.ok(steps.topWaves >= Math.max(...steps.top.map((step) => step.row.waves)), 'together is never less than the best one alone')
  assert.ok(Number.isInteger(steps.topWaves))
})

test('when the steps are every row, the combined gain is the reach headline of the lists', () => {
  const { steps, view, account } = scenario(FIVE.slice(0, 3), RICH)
  assert.equal(steps.later.length, 0)
  assert.equal(account.progress.bestWave + steps.topWaves, view.reachWave)
})

test('the combined gain of nothing is zero', () => {
  const { steps } = scenario(FIVE, {})
  assert.deepEqual(steps.top, [])
  assert.deepEqual(steps.later, [])
  assert.equal(steps.topWaves, 0)
})

test('empty state: no budget, no rows, no steps', () => {
  const { steps, view } = scenario(FIVE, { balances: { tickets: Math.log10(1) } })
  assert.equal(view.buy.flatMap((list) => list.rows).length, 0)
  assert.deepEqual(steps, { top: [], later: [], topWaves: 0 })
})

test('the helper does not change the advice it reads', () => {
  const { model, upgradeData, account, view } = scenario(FIVE, RICH)
  const before = JSON.stringify([view, account.levels])
  simpleStepsOf(view, account, model, upgradeData)
  assert.equal(JSON.stringify([view, account.levels]), before)
})

// ---- Friendly texts ----

test('friendly cost text: 3,0e6 -> "3 milyon"', () => {
  assert.equal(friendlyAmountLog10(Math.log10(3e6), 'tr'), '3 milyon')
  assert.equal(friendlyAmountLog10(Math.log10(3e6), 'en'), '3 million')
  assert.equal(costText('tournamentPoints', Math.log10(3e6), 'tr'), '3 milyon turnuva puanı')
  assert.equal(costText('tournamentPoints', Math.log10(3e6), 'en'), '3 million tournament points')
})

test('a cost of one takes the singular in English', () => {
  assert.equal(costText('gems', 0, 'en'), '1 gem')
  assert.equal(costText('tickets', 0, 'en'), '1 ticket')
  assert.equal(costText('tournamentPoints', 0, 'en'), '1 tournament point')
  assert.equal(costText('tokensBlue', 0, 'en'), '1 blue token')
  assert.equal(costText('gold', 0, 'en'), '1 gold')
  assert.equal(costText('gems', 0, 'tr'), '1 gem')
  assert.equal(costText('gems', Math.log10(2), 'en'), '2 gems')
})

test('amounts below a million are written in full, from a million on in words, from 1e15 on in the game form', () => {
  assert.equal(friendlyAmountLog10(Math.log10(3500), 'tr'), '3.500')
  assert.equal(friendlyAmountLog10(Math.log10(3500), 'en'), '3,500')
  assert.equal(costText('gems', Math.log10(3500), 'tr'), '3.500 gem')
  assert.equal(costText('gems', Math.log10(3500), 'en'), '3,500 gems')
  assert.equal(friendlyAmountLog10(Math.log10(30), 'tr'), '30')
  assert.equal(friendlyAmountLog10(Math.log10(999999.4), 'tr'), '999.999')
  assert.equal(friendlyAmountLog10(Math.log10(7.3e6), 'tr'), '7,3 milyon')
  assert.equal(friendlyAmountLog10(Math.log10(7.3e6), 'en'), '7.3 million')
  assert.equal(friendlyAmountLog10(Math.log10(1.5e9), 'tr'), '1,5 milyar')
  assert.equal(friendlyAmountLog10(Math.log10(1.5e9), 'en'), '1.5 billion')
  assert.equal(friendlyAmountLog10(Math.log10(2e12), 'tr'), '2 trilyon')
  assert.equal(friendlyAmountLog10(Math.log10(2e12), 'en'), '2 trillion')
  assert.equal(friendlyAmountLog10(Math.log10(1.2e15), 'tr'), '1,2e15')
  assert.equal(friendlyAmountLog10(152.93, 'en'), '8.5e152')
  assert.equal(friendlyAmountLog10(152.93, 'tr'), '8,5e152')
})

test('a rounded amount moves to the next unit instead of reading "1.000 milyon"', () => {
  assert.equal(friendlyAmountLog10(Math.log10(999.96e6), 'tr'), '1 milyar')
  assert.equal(friendlyAmountLog10(Math.log10(999.96e9), 'en'), '1 trillion')
  assert.equal(friendlyAmountLog10(Math.log10(999.96e12), 'tr'), '1,0e15')
  assert.equal(friendlyAmountLog10(Math.log10(999999.6), 'tr'), '1 milyon')
})

test('no amount shows Infinity or NaN; an empty balance is 0', () => {
  assert.equal(friendlyAmountLog10(-Infinity, 'tr'), '0')
  assert.equal(friendlyAmountLog10(NaN, 'en'), '—')
  assert.equal(friendlyAmountLog10(Infinity, 'en'), '—')
})

test('the balance reads "(sende X var)" and says when income has to make up the rest', () => {
  assert.equal(balanceText(Math.log10(7.3e6), Math.log10(3e6), 'tr'), '(sende 7,3 milyon var)')
  assert.equal(balanceText(Math.log10(7.3e6), Math.log10(3e6), 'en'), '(you have 7.3 million)')
  assert.equal(balanceText(Math.log10(47), Math.log10(30), 'tr'), '(sende 47 var)')
  assert.equal(balanceText(Math.log10(47), Math.log10(47), 'tr'), '(sende 47 var)', 'spending the whole balance needs no income')
  assert.equal(balanceText(Math.log10(2e6), Math.log10(3e6), 'tr'), '(sende 2 milyon var; kalanı gelirinle birikir)')
  assert.equal(balanceText(Math.log10(2e6), Math.log10(3e6), 'en'), '(you have 2 million; the rest comes in with your income)')
  assert.equal(balanceText(-Infinity, Math.log10(5), 'tr'), '(sende 0 var; kalanı gelirinle birikir)')
})

const KPIS = {
  wave: 32749, bestWave: 32749, ratesLog10: { gold: null, energy: null, exp: null },
  balances: [{ currency: 'masteryPoints', log10: Math.log10(47) }, { currency: 'tournamentPoints', log10: Math.log10(7.3e6) }],
}
const stepOf = (currency, row) => ({
  currency, fractional: row.waves + 0.25,
  row: { tree: row.upgradeId.split('.')[0], damageLog10Equivalent: 0, lessThanOneWave: false, banAtLevel: null, ...row },
})
const MASTERY_STEP = stepOf('masteryPoints', { upgradeId: 'mastery.enemyHpScaling', fromLevel: 5, toLevel: 8, costLog10: Math.log10(30), waves: 530 })
const TOURNAMENT_STEP = stepOf('tournamentPoints', { upgradeId: 'tournament.enemyHpSkip', fromLevel: 0, toLevel: 1, costLog10: Math.log10(3e6), waves: 182 })

test('a step card says what to buy, where, the cost with the balance, and the waves', () => {
  assert.deepEqual(stepTexts(MASTERY_STEP, KPIS, 'tr'), {
    name: 'Düşman HP ölçeği', buy: '3 seviye al', title: 'Düşman HP ölçeği · 3 seviye al', tree: 'Mastery', where: 'Mastery sekmesi',
    levels: '3 seviye', cost: '30 mastery puanı', balance: '(sende 47 var)', gain: '+530 dalga', banNote: null,
  })
  const english = stepTexts(TOURNAMENT_STEP, KPIS, 'en')
  assert.equal(english.title, 'Enemy HP Skip Chance · buy 1 level')
  assert.equal(english.where, 'Tournament tab')
  assert.equal(english.levels, '1 level')
  assert.equal(english.cost, '3 million tournament points')
  assert.equal(english.balance, '(you have 7.3 million)')
  assert.equal(english.gain, '+182 waves')
  assert.equal(stepTexts(TOURNAMENT_STEP, KPIS, 'tr').cost, '3 milyon turnuva puanı')
})

test('a step without a known balance has no balance text; small and single gains read plainly', () => {
  const noBalance = stepTexts(stepOf('tickets', { upgradeId: 'weekly.damage2', fromLevel: 0, toLevel: 2, costLog10: 2, waves: 1 }), KPIS, 'tr')
  assert.equal(noBalance.balance, null)
  assert.equal(noBalance.gain, '+1 dalga')
  assert.equal(stepTexts(stepOf('tickets', { upgradeId: 'weekly.damage2', fromLevel: 0, toLevel: 2, costLog10: 2, waves: 1 }), KPIS, 'en').gain, '+1 wave')
  const small = stepOf('tickets', { upgradeId: 'weekly.damage2', fromLevel: 0, toLevel: 2, costLog10: 2, waves: 0, lessThanOneWave: true })
  assert.equal(stepTexts(small, KPIS, 'tr').gain, '<1 dalga')
  assert.equal(stepTexts(small, KPIS, 'en').gain, '<1 wave')
})

test('ban note kept', () => {
  const capped = { ...cheapRound('weekly.capped', 0.1, { maxLevel: 6 }), gate: { kind: 'banCap', banAtLevel: 4 } }
  const free = cheapRound('weekly.free', 0.05, { maxLevel: 6 })
  const { steps, view } = scenario([capped, free, cheapRound('mastery.a', 3), cheapRound('mastery.b', 2), cheapRound('mastery.c', 1)], {
    balances: { tickets: 6, masteryPoints: 6 },
  })
  const all = [...steps.top, ...steps.later]
  const cappedStep = all.find((step) => step.row.upgradeId === 'weekly.capped')
  const freeStep = all.find((step) => step.row.upgradeId === 'weekly.free')
  assert.equal(cappedStep.row.banAtLevel, 4, 'the advisor marks the row with its cap')
  assert.ok(cappedStep.row.toLevel < 4, 'and stops below it')
  assert.equal(stepTexts(cappedStep, view.kpis, 'tr').banNote, 'Oyun Lv 4 ve üstünü banlıyor')
  assert.equal(stepTexts(cappedStep, view.kpis, 'en').banNote, 'The game bans from level 4')
  assert.equal(stepTexts(freeStep, view.kpis, 'tr').banNote, null)
  // The note rides on the step wherever it lands, among the first three or later.
  for (const step of all) assert.equal(stepTexts(step, view.kpis, 'tr').banNote === null, step.row.banAtLevel === null)
})

test('the summary: best wave, the wave after the steps with their gain, the wave after the whole list', () => {
  const summary = { bestWave: 32749, topWaves: 909, stepCount: 3, reachWave: 34913, hasMore: true }
  assert.deepEqual(summaryTexts(summary, 'tr'), {
    best: '32.749', after: 'Bu 3 adımla (+909)', afterWave: '≈ 33.658', allList: 'tüm listeyle ≈ 34.913',
  })
  assert.deepEqual(summaryTexts(summary, 'en'), {
    best: '32,749', after: 'With these 3 steps (+909)', afterWave: '≈ 33,658', allList: 'with the whole list ≈ 34,913',
  })
  assert.equal(summaryTexts({ ...summary, hasMore: false }, 'tr').allList, null, 'no second line when the steps are the whole list')
  assert.equal(summaryTexts({ ...summary, stepCount: 1 }, 'tr').after, 'Bu adımla (+909)')
  assert.equal(summaryTexts({ ...summary, stepCount: 1 }, 'en').after, 'With this step (+909)')
})
