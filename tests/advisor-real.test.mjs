// The advisor on the local decoded save (forensics/NewUserData.v17.json, written by
// `npm run save:decode`). Skips without that file. Assertion messages name upgrades and fields only,
// never values of the save.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'
import { EMPTY_AMOUNT_PATH, numbersOf } from './helpers/advisor.mjs'

const SAVE_FILE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')
const REAL = skipUnless(fs.existsSync(SAVE_FILE), 'requires forensics/NewUserData.v17.json (npm run save:decode)')
/** Full advice budget in Node; the timing test fails only at 10x. */
const ADVICE_BUDGET_MS = 300
/** Effects that act on the HP curve or the level cost: per level they gain the most waves. */
const HP_EFFECTS = new Set(['hpScale', 'hpSkip', 'levelCost'])

const readJson = (...segments) => JSON.parse(fs.readFileSync(path.join(ROOT, ...segments), 'utf8'))

let loaded = null
async function load() {
  if (loaded) return loaded
  const { readAccount } = await loadTsModule('src/lib/save/account.ts')
  const { buildAdvice } = await loadTsModule('src/lib/advisor.ts')
  const { stepLimit } = await loadTsModule('src/lib/advisor/gates.ts')
  const costs = await loadTsModule('src/lib/economy/costs.ts')
  const model = readJson('pipeline', 'upgrade-model.json')
  const upgradeData = readJson('src', 'data', 'upgrade-data.json')
  const gameData = readJson('src', 'data', 'game-data.json')
  const account = readAccount(readJson('forensics', 'NewUserData.v17.json'), model, gameData)
  const advise = (horizon) => buildAdvice(account, upgradeData, model, gameData, { horizon })
  loaded = { model, upgradeData, account, advise, stepLimit, ...costs }
  return loaded
}

const upgradeOf = (model, id) => model.upgrades.find((upgrade) => upgrade.id === id)

test('buildAdvice on the real save: finite numbers, one row per upgrade, rows sorted by waves', REAL, async () => {
  const { advise } = await load()
  for (const horizon of ['1h', '1d']) {
    const view = advise(horizon)
    for (const [where, value] of numbersOf(view)) {
      assert.ok(Number.isFinite(value) || (value === -Infinity && EMPTY_AMOUNT_PATH.test(where)), `${horizon}: ${where}`)
    }
    for (const list of view.buy) {
      const spentLog10 = Math.log10(list.rows.reduce((sum, row) => sum + 10 ** (row.costLog10 - list.budgetLog10), 0)) + list.budgetLog10
      assert.ok(list.rows.length === 0 || spentLog10 <= list.budgetLog10 + 1e-9, `${list.currency}: within the budget`)
      const ids = list.rows.map((row) => row.upgradeId)
      assert.equal(new Set(ids).size, ids.length, `${list.currency}: each upgrade once`)
      list.rows.forEach((row, index) => {
        assert.ok(row.toLevel > row.fromLevel && row.waves >= 0, `${row.upgradeId}: levels and waves`)
        assert.ok(index === 0 || list.rows[index - 1].waves >= row.waves, `${list.currency}: sorted by waves, highest first`)
      })
    }
    assert.ok(!view.buy.some((list) => list.currency === 'gold' || list.currency === 'exp'))
  }
})

test('no out-of-scope upgrade is proposed for the real account, and there is no gems list', REAL, async () => {
  const { advise, model } = await load()
  const outside = new Set(model.upgrades.filter((upgrade) => JSON.stringify(upgrade.gate.extra ?? null).includes('"outOfScope"')).map((upgrade) => upgrade.id))
  assert.ok(outside.size > 20)
  for (const horizon of ['1h', '1d']) {
    const view = advise(horizon)
    assert.deepEqual(new Set(view.outOfScope), outside)
    assert.equal(view.buy.some((list) => list.currency === 'gems'), false, `${horizon}: gems list`)
    for (const list of view.buy) for (const row of list.rows) assert.ok(!outside.has(row.upgradeId), `${horizon}: ${row.upgradeId}`)
    if (view.bottleneck.kind === 'cheapBigBuy') assert.ok(!outside.has(view.bottleneck.upgradeId), 'the card')
  }
})

test('mastery and tournament: every affordable HP-scale, skip and level cost step is bought, and they lead per level', REAL, async () => {
  const { advise, model, upgradeData, account, stepLimit, costContext, nextCostLog10, isMaxed } = await load()
  const view = advise('1d')
  for (const currency of ['masteryPoints', 'tournamentPoints']) {
    const list = view.buy.find((entry) => entry.currency === currency)
    const listed = new Set(list.rows.map((row) => row.upgradeId))
    const hpUpgrades = model.upgrades.filter((upgrade) => HP_EFFECTS.has(upgrade.effect) && model.trees[upgrade.tree].currency === currency)
    for (const upgrade of hpUpgrades) {
      const cell = upgradeData.trees[upgrade.tree].cells.find((entry) => entry.cell === upgrade.cell)
      const level = account.levels[upgrade.saveField]
      const ctx = costContext(upgrade, cell, account.levels)
      const inputs = { bestWave: account.progress.bestWave, levels: account.levels, flags: account.flags, rankValues: account.rankValues }
      const limit = isMaxed(upgrade, cell, level, ctx) ? null : stepLimit(upgrade, cell, ctx.maxLevel, inputs)
      const affordable = limit && limit.topLevel > level && nextCostLog10(model.trees[upgrade.tree], cell, level, ctx) <= list.budgetLog10
      if (affordable) assert.ok(listed.has(upgrade.id), `${upgrade.id}: affordable but not in the plan`)
    }
    const perLevel = (row) => row.waves / (row.toLevel - row.fromLevel)
    const top = [...list.rows].sort((a, b) => perLevel(b) - perLevel(a))[0]
    if (top) assert.ok(HP_EFFECTS.has(upgradeOf(model, top.upgradeId).effect), `${currency}: ${top.upgradeId} gains the most waves per level`)
  }
  const { bottleneck } = view
  if (bottleneck.kind === 'cheapBigBuy') assert.ok(HP_EFFECTS.has(upgradeOf(model, bottleneck.upgradeId).effect), 'the cheap big buy is an HP upgrade')
})

test(`the full advice on the real save stays fast (budget ${ADVICE_BUDGET_MS} ms, fails only at 10x)`, REAL, async (t) => {
  const { advise } = await load()
  const started = performance.now()
  advise('1d')
  const took = performance.now() - started
  t.diagnostic(`buildAdvice: ${took.toFixed(1)} ms`)
  assert.ok(took < ADVICE_BUDGET_MS * 10, 'buildAdvice took more than 10x the budget')
})
