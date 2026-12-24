// The game version check of the upgrade guide: costs and gates come from one game build (upgrade
// data `source.label`). A save of another version gets the same advice and a note on the page.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { DATA_VERSION, OTHER_VERSION, buildAccount, buildModel, gameData, realModel, realUpgradeData } from './helpers/advisor.mjs'

const { buildAdvice } = await loadTsModule('src/lib/advisor.ts')
const { versionCheck, versionNumber } = await loadTsModule('src/lib/advisor/version.ts')

test('versions compare as numbers, with or without the leading v; text that is not a version never matches', () => {
  assert.equal(versionNumber('v17.02'), 17.02)
  assert.equal(versionNumber(' 17.020 '), 17.02)
  assert.equal(versionNumber('V18'), 18)
  for (const text of ['', 'v', '17.02b', 'abc', '17..2', '-17']) assert.equal(versionNumber(text), null, text)
  assert.deepEqual(versionCheck('17.02', 'v17.02'), { save: '17.02', supported: 'v17.02', matches: true })
  assert.equal(versionCheck('17.020', 'v17.02').matches, true)
  assert.equal(versionCheck('17.03', 'v17.02').matches, false)
  assert.equal(versionCheck('17.1', 'v17.10').matches, true, 'the game stores the version as a float')
  assert.equal(versionCheck('17.02', 'build 17.02').matches, false)
})

const SHAPES = [
  { id: 'weekly.free', perLevel: 0.5, cell: { maxLevel: 10, baseCost: 1 } },
  { id: 'weekly.other', perLevel: 0.5, cell: { maxLevel: 100, baseCost: 1 } },
  { id: 'weekly.outside', perLevel: 0.5, gate: { kind: 'outOfScope' }, cell: { maxLevel: 10, baseCost: 1 } },
]

function advise(version) {
  const { model, upgradeData } = buildModel(SHAPES)
  const account = { ...buildAccount(model, { balances: { tickets: 3 } }), version }
  return buildAdvice(account, upgradeData, model, gameData, { horizon: '1d' })
}

const rowIds = (view) => view.buy.flatMap((list) => list.rows.map((row) => row.upgradeId)).sort()

const SUPPORTED = realUpgradeData.source.label

test('a save of another version gets the same buys as a save of the data version; only the version check differs', () => {
  const same = advise(DATA_VERSION)
  const other = advise(OTHER_VERSION)
  assert.deepEqual(same.version, { save: DATA_VERSION, supported: SUPPORTED, matches: true })
  assert.deepEqual(other.version, { save: OTHER_VERSION, supported: SUPPORTED, matches: false })
  assert.deepEqual(rowIds(same), ['weekly.free', 'weekly.other'])
  assert.deepEqual(rowIds(other), rowIds(same))
  assert.deepEqual(other.outOfScope, ['weekly.outside'], 'an out-of-scope upgrade stays out on every version')
})

test('upgrade data without a version label is an error, not a silent match', () => {
  const { model, upgradeData } = buildModel(SHAPES)
  const account = buildAccount(model, {})
  assert.throws(() => buildAdvice(account, { trees: upgradeData.trees }, model, gameData, { horizon: '1d' }), /source\.label/)
})

test('a save older than the data version is old: a 17.02 save on the v17.1 data gets the update message, not advice', async () => {
  // The loader (useSaveLoader) reads the version first and shows "update the game and save again" for an
  // old save, before readAccount; such a save never reaches buildAdvice.
  const { readVersion } = await loadTsModule('src/lib/save/account.ts')
  assert.equal(realUpgradeData.source.label, 'v17.1')
  assert.deepEqual(readVersion({ lastVersionPlayed: Math.fround(Number(DATA_VERSION)) }), { version: DATA_VERSION, isOldVersion: false })
  assert.deepEqual(readVersion({ lastVersionPlayed: Math.fround(17.02) }), { version: '17.02', isOldVersion: true }, 'a 17.02 save on the v17.1 data')
})
