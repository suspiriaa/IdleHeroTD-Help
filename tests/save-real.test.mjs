// Checks readAccount against the local decoded save (forensics/NewUserData.v17.json, written by
// `npm run save:decode`). Skips without that file. Assertion messages name fields only, never values.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { REG_EXE } from '../scripts/decode-reg-save.mjs'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'

const SAVE_FILE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')
const REGISTRY_KEY = 'HKCU\\Software\\Swell Games LLC\\IdleHeroTD'
const HIGHEST_WAVE_VALUE = 'HighestWave_h1358383212'
const PERSONAL_FIELDS = ['playerName', 'lastDeviceIdentifier', 'banTriggers', 'banReason', 'successfulServerBan', 'accCreationDate']

const REAL = skipUnless(fs.existsSync(SAVE_FILE), 'requires forensics/NewUserData.v17.json (npm run save:decode)')

const readJson = (...segments) => JSON.parse(fs.readFileSync(path.join(ROOT, ...segments), 'utf8'))

// HighestWave is stored twice by the game: inside the save and as its own registry DWORD.
// Null when reg.exe or the value is not available on this machine.
function registryHighestWave() {
  if (process.platform !== 'win32') return null
  try {
    const output = execFileSync(REG_EXE, ['query', REGISTRY_KEY, '/v', HIGHEST_WAVE_VALUE], { encoding: 'utf8' })
    const match = /REG_DWORD\s+0x([0-9a-f]+)/i.exec(output)
    return match ? Number.parseInt(match[1], 16) : null
  } catch {
    return null
  }
}

// Paths of NaN numbers anywhere in a value.
function nanPaths(value, where = 'state') {
  if (typeof value === 'number') return Number.isNaN(value) ? [where] : []
  if (!value || typeof value !== 'object') return []
  return Object.entries(value).flatMap(([key, inner]) => nanPaths(inner, `${where}.${key}`))
}

let state = null
function loadState() {
  if (state) return state
  const raw = readJson('forensics', 'NewUserData.v17.json')
  const model = readJson('pipeline', 'upgrade-model.json')
  return loadTsModule('src/lib/save/account.ts').then(({ readAccount }) => {
    state = { raw, model, account: readAccount(raw, model, readJson('src', 'data', 'game-data.json')) }
    return state
  })
}

test('the saved file has no personal field', REAL, async () => {
  const { raw } = await loadState()
  for (const field of PERSONAL_FIELDS) assert.ok(!Object.hasOwn(raw, field), `${field} is present`)
})

test('the saved file holds no player-typed name', REAL, async () => {
  const { raw } = await loadState()
  assert.ok(!/PresetNames?\b|PresetName_|presetName_p/.test(JSON.stringify(raw)), 'a preset name field is present')
})

// bt::saveData writes the DWORD and the save in one call, both from statHighestWave, so right after a
// save they are equal. The save file is decoded earlier than the DWORD is read here; if the game saves
// in between, the DWORD is the newer one. The best wave never goes down, so the saved best wave can be
// behind the DWORD but never ahead of it.
test('bestWave is at most the registry DWORD HighestWave', REAL, async (t) => {
  const { account } = await loadState()
  const registryWave = registryHighestWave()
  if (registryWave === null) return t.skip('reg.exe or the HighestWave value is not available')
  assert.ok(account.progress.bestWave >= 1, 'bestWave was not read')
  assert.ok(registryWave >= account.progress.bestWave, 'the saved bestWave is ahead of the registry DWORD')
  t.diagnostic(registryWave === account.progress.bestWave ? 'bestWave equals the registry DWORD' : 'the registry DWORD is newer than the save')
  return undefined
})

test('all model levels are finite', REAL, async () => {
  const { account, model } = await loadState()
  for (const upgrade of model.upgrades) {
    assert.ok(Number.isFinite(account.levels[upgrade.saveField]), `level of ${upgrade.saveField} is not finite`)
  }
  for (const [field, level] of Object.entries(account.levels)) assert.ok(Number.isFinite(level), `level of ${field}`)
})

test('all currencies are finite or -Infinity', REAL, async () => {
  const { account, model } = await loadState()
  assert.deepEqual(Object.keys(account.currencies).sort(), Object.keys(model.currencies).sort())
  for (const [id, { log10 }] of Object.entries(account.currencies)) {
    assert.ok(log10 === -Infinity || Number.isFinite(log10), `currency ${id} is neither finite nor -Infinity`)
  }
})

test('rates, progress, heroes and flags are readable', REAL, async () => {
  const { account } = await loadState()
  for (const [id, rate] of Object.entries(account.rates)) {
    for (const [key, value] of Object.entries(rate)) assert.ok(value === null || Number.isFinite(value), `rate ${id}.${key}`)
  }
  assert.equal(account.isOldVersion, false)
  assert.equal(account.progress.bestWaveByMap.length, 7)
  assert.ok(account.progress.bestWave >= account.progress.wave, 'the best wave is at least the current wave')
  assert.ok(Math.max(...account.progress.bestWaveByMap) <= account.progress.bestWave)
  assert.ok(account.activeHeroes.length >= 1 && account.activeHeroes.length <= 10)
  for (const hero of account.activeHeroes) {
    assert.ok([0, 1, 2].includes(hero.heroClassIndex), 'hero class index')
    assert.ok(hero.level >= 1 && Number.isFinite(hero.levelDpsLog10) && Number.isFinite(hero.levelCostLog10), 'hero level data')
  }
  assert.equal(account.heroRanks.length, readJson('src', 'data', 'game-data.json').heroes.length)
  assert.ok(account.heroRanks.every((rank) => Number.isFinite(rank) && rank >= 0), 'hero ranks')
  assert.ok(Object.values(account.flags).every((flag) => typeof flag === 'boolean'), 'flags')
  assert.ok(Object.values(account.banInputs).every((value) => typeof value === 'boolean' || !Number.isNaN(value)), 'ban inputs')
  assert.deepEqual(nanPaths(account), [], 'NaN in the account state')
})
