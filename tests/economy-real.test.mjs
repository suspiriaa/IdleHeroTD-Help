// The economy model against the local decoded save (forensics/NewUserData.v17.json, written by
// `npm run save:decode`). Skips without that file. Assertion messages name fields only, never values.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'

const SAVE_FILE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')
const REAL = skipUnless(fs.existsSync(SAVE_FILE), 'requires forensics/NewUserData.v17.json (npm run save:decode)')

const readJson = (...segments) => JSON.parse(fs.readFileSync(path.join(ROOT, ...segments), 'utf8'))

let loaded = null
async function load() {
  if (loaded) return loaded
  const { readAccount } = await loadTsModule('src/lib/save/account.ts')
  const { readBigLog10, readInteger } = await loadTsModule('src/lib/save/obscured.ts')
  const value = await loadTsModule('src/lib/economy/value.ts')
  const enemyHp = await loadTsModule('src/lib/economy/enemy-hp.ts')
  const costs = await loadTsModule('src/lib/economy/costs.ts')
  const raw = readJson('forensics', 'NewUserData.v17.json')
  const model = readJson('pipeline', 'upgrade-model.json')
  const upgradeData = readJson('src', 'data', 'upgrade-data.json')
  const account = readAccount(raw, model, readJson('src', 'data', 'game-data.json'))
  loaded = { raw, model, upgradeData, account, readBigLog10, readInteger, ...value, ...enemyHp, ...costs }
  return loaded
}

// Waves 1, 11, 21, ...: the game keeps the HP at the start of each set of ten waves.
const setStartWave = (wave) => wave - ((wave - 1) % 10)

const bitCount = (mask) => mask.toString(2).replaceAll('0', '').length

test('stepping the recurrence from savedEnemyHpBeginningOfWave_big reproduces baseEnemyHp_big within the run skip count', REAL, async () => {
  const { raw, model, account, accountParams, nextWaveHpLog10, readBigLog10, readInteger } = await load()
  const { bhc } = accountParams(account, model)
  const savedLog10 = readBigLog10(raw.savedEnemyHpBeginningOfWave_big, 'savedEnemyHpBeginningOfWave_big')
  const baseLog10 = readBigLog10(raw.baseEnemyHp_big, 'baseEnemyHp_big')
  const runSkips = readInteger(raw.statCurrRunEnemyHpSkips, 'statCurrRunEnemyHpSkips')
  const wave = account.progress.wave
  const stepped = []
  for (let next = setStartWave(wave) + 1; next <= wave; next++) stepped.push(next)

  // A skip hit leaves one wave's HP unchanged; try every set of skipped waves the run allows.
  let best = { error: Infinity, skips: 0 }
  for (let mask = 0; mask < 2 ** stepped.length; mask++) {
    if (bitCount(mask) > runSkips) continue
    let log10Hp = savedLog10
    stepped.forEach((next, index) => {
      if ((mask & (1 << index)) === 0) log10Hp = nextWaveHpLog10(log10Hp, next, bhc, model.formulas.enemyHp)
    })
    const error = Math.abs(log10Hp - baseLog10)
    if (error < best.error) best = { error, skips: bitCount(mask) }
  }
  assert.ok(best.error < 1e-9, 'no skip pattern of this set of waves reproduces baseEnemyHp_big')
  assert.ok(best.skips <= runSkips, 'more skipped waves than statCurrRunEnemyHpSkips')
})

test('the expected-skip curve lands within the random spread of the saved enemy HP', REAL, async () => {
  const { model, account, accountParams, log10HpAt } = await load()
  const params = accountParams(account, model)
  const modelled = log10HpAt(Math.max(1, account.progress.wave), params)
  assert.ok(Math.abs(modelled - account.enemy.baseHpLog10) < 1, 'the HP curve is far from baseEnemyHp_big')
})

test('every model upgrade gives a finite cost and a finite, non-negative wave gain on the real save', REAL, async () => {
  const { model, upgradeData, account, accountParams, upgradeEffect, wavesGained, costContext, isMaxed, nextCostLog10, NO_EFFECT } = await load()
  const params = accountParams(account, model)
  for (const upgrade of model.upgrades) {
    const cell = upgradeData.trees[upgrade.tree].cells.find((entry) => entry.cell === upgrade.cell)
    const level = account.levels[upgrade.saveField]
    const ctx = costContext(upgrade, cell, account.levels)
    const effect = upgradeEffect(upgrade, cell, level, level + 1, params)
    if (isMaxed(upgrade, cell, level, ctx)) {
      assert.deepEqual(effect, NO_EFFECT, `${upgrade.id}: a maxed upgrade has an effect`)
      continue
    }
    assert.ok(Number.isFinite(nextCostLog10(model.trees[upgrade.tree], cell, level, ctx)), `${upgrade.id}: cost`)
    const gained = wavesGained(effect, params)
    assert.ok(Number.isInteger(gained) && gained >= 0, `${upgrade.id}: wave gain`)
  }
})

test('accountParams and 100 wavesGained calls on the real save stay fast (budget 100 ms, fails only at 10x)', REAL, async (t) => {
  const { model, upgradeData, account, accountParams, upgradeEffect, wavesGained } = await load()
  const pairs = model.upgrades.map((upgrade) => [upgrade, upgradeData.trees[upgrade.tree].cells.find((cell) => cell.cell === upgrade.cell)])
  const started = performance.now()
  const params = accountParams(account, model)
  let slowest = 0
  for (let call = 0; call < 100; call++) {
    const [upgrade, cell] = pairs[call % pairs.length]
    const level = account.levels[upgrade.saveField]
    const one = performance.now()
    wavesGained(upgradeEffect(upgrade, cell, level, level + 1 + (call % 3), params), params)
    slowest = Math.max(slowest, performance.now() - one)
  }
  const total = performance.now() - started
  t.diagnostic(`accountParams + 100 wavesGained: ${total.toFixed(2)} ms, slowest call ${slowest.toFixed(3)} ms`)
  assert.ok(total < 1000, 'accountParams + 100 wavesGained took more than 10x the budget')
  assert.ok(slowest < 10, 'one wavesGained call took more than 10x the budget')
})
