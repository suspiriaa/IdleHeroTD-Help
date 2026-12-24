// The game version check of the upgrade guide: ban caps, ban rules and costs come from one game
// build (upgrade data `source.label`). A save of another version gets the advice without the buys
// those limits guard: every upgrade a ban cap applies to, and every currency a spend rule reads.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { DATA_VERSION, OTHER_VERSION, buildAccount, buildModel, gameData, realModel, realUpgradeData } from './helpers/advisor.mjs'

const { buildAdvice } = await loadTsModule('src/lib/advisor.ts')
const { isKeptForVersion, versionCheck, versionNumber } = await loadTsModule('src/lib/advisor/version.ts')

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

test('on another version only offers without a ban cap and without a spend rule are kept', () => {
  const same = { save: '17.02', supported: 'v17.02', matches: true }
  const other = { save: '17.03', supported: 'v17.02', matches: false }
  for (const banCapped of [false, true]) {
    for (const spendCapped of [false, true]) {
      assert.equal(isKeptForVersion(same, { banCapped, spendCapped }), true)
      assert.equal(isKeptForVersion(other, { banCapped, spendCapped }), !banCapped && !spendCapped, `${banCapped} ${spendCapped}`)
    }
  }
})

const CAP = { kind: 'banCap', banAtLevel: 50 }
const SHAPES = [
  { id: 'weekly.free', perLevel: 0.5, cell: { maxLevel: 10, baseCost: 1 } },
  { id: 'weekly.capped', perLevel: 0.5, gate: CAP, cell: { maxLevel: 100, baseCost: 1 } },
  // A cap whose bracket term does not hold for this account (it has more than 10 daily gifts).
  { id: 'weekly.bracketed', perLevel: 0.5, gate: { ...CAP, when: [{ saveField: 'statDailyGiftsClaimed', below: 10 }] }, cell: { maxLevel: 10, baseCost: 1 } },
  // A capped upgrade that opens only after the plan buys weekly.free.
  { id: 'weekly.later', perLevel: 0.5, gate: { kind: 'all', conditions: [{ kind: 'prereq', saveField: 'weekly_free', minLevel: 1 }, CAP] }, cell: { maxLevel: 10, baseCost: 1 } },
  { id: 'gems.dmg', tree: 'gems', perLevel: 0.5, cell: { maxLevel: 10, baseCost: 1 } },
]

function advise(version) {
  const { model, upgradeData } = buildModel(SHAPES)
  const account = { ...buildAccount(model, { balances: { tickets: 3, gems: 3 } }), version }
  return buildAdvice(account, upgradeData, model, gameData, { horizon: '1d' })
}

const rowIds = (view) => view.buy.flatMap((list) => list.rows.map((row) => row.upgradeId)).sort()

const SUPPORTED = realUpgradeData.source.label

test('a save of the data version gets every buy, ban-capped rows included', () => {
  const view = advise(DATA_VERSION)
  assert.deepEqual(view.version, { save: DATA_VERSION, supported: SUPPORTED, matches: true })
  assert.deepEqual(rowIds(view), ['gems.dmg', 'weekly.bracketed', 'weekly.capped', 'weekly.free', 'weekly.later'])
})

test('a save of another version gets no ban-capped row and no gems list; the other rows stay', () => {
  const view = advise(OTHER_VERSION)
  assert.deepEqual(view.version, { save: OTHER_VERSION, supported: SUPPORTED, matches: false })
  assert.deepEqual(rowIds(view), ['weekly.bracketed', 'weekly.free'])
  assert.equal(view.buy.some((list) => list.currency === 'gems'), false, 'the gems tab is gone')
  for (const list of view.buy) for (const row of list.rows) assert.equal(row.banAtLevel, null, row.upgradeId)
  assert.ok(view.bottleneck.kind !== 'cheapBigBuy' || !['weekly.capped', 'weekly.later', 'gems.dmg'].includes(view.bottleneck.upgradeId))
})

test('on the real model a save of another version gets no row with a ban cap and no gems list', () => {
  const balances = { tickets: 6, gems: 6, tournamentPoints: 8, masteryPoints: 6, tokensBlue: 6, tokensRed: 6, tokensGreen: 6, prestigePoints: 30, tech: 6 }
  const account = buildAccount(realModel, { bestWave: 25000, balances, banInputs: { statTimePlayed: 1e5 } })
  const same = buildAdvice(account, realUpgradeData, realModel, gameData, { horizon: '1d' })
  assert.ok(same.buy.some((list) => list.rows.some((row) => row.banAtLevel !== null)), 'the matching save sees capped rows')
  assert.ok(same.buy.some((list) => list.currency === 'gems'))
  const newer = buildAdvice({ ...account, version: OTHER_VERSION }, realUpgradeData, realModel, gameData, { horizon: '1d' })
  assert.equal(newer.version.matches, false)
  assert.ok(newer.buy.every((list) => list.currency !== 'gems' && list.rows.every((row) => row.banAtLevel === null)))
  assert.ok(newer.buy.some((list) => list.rows.length > 0), 'rows without a cap stay')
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
