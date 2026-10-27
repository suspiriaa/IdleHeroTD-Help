import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ToolError, buildFixtures, runGameIl } from '../scripts/pipeline/tools.mjs'
import { NO_REVIEWED_SNAPSHOT, legacyAssemblyPath, reviewedSnapshotDir, skipUnless, snapshotAssemblyPath } from './helpers/env.mjs'

// The assembly of the reviewed build (pipeline/expectations.json); the v17.02 names below pin it.
const reviewedAssembly = snapshotAssemblyPath(reviewedSnapshotDir())

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-gameil-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function indexOf(t, dll) {
  const out = path.join(makeTempDir(t), 'index.json')
  await runGameIl(['index', '--assembly', dll, '--out', out])
  return JSON.parse(fs.readFileSync(out, 'utf8'))
}

async function dumpIl(t, dll, selector) {
  const out = path.join(makeTempDir(t), 'method.txt')
  await runGameIl(['dump-il', '--assembly', dll, ...selector, '--out', out])
  return fs.readFileSync(out, 'utf8')
}

test('fixture: resolves roles, enums and the called amount methods, ignores the decoy', async (t) => {
  const idx = await indexOf(t, await buildFixtures())
  assert.deepEqual(idx.roles, {
    hero: 'FxHero',
    heroData: 'FxHeroData',
    heroManager: 'FxHeroManager',
    dataManager: 'FxDataManager',
    combatStyleCell: 'FxStyleCell',
    synergyCell: 'FxSynergyCell',
  })
  assert.equal(idx.enums.heroId.type, 'FxHeroId')
  assert.equal(idx.enums.heroId.members.length, 3)
  assert.equal(idx.enums.combatStyle.type, 'FxStyle')
  assert.deepEqual(idx.enums.combatStyle.members, [
    { name: 'Balanced', value: 0 },
    { name: 'Fighter', value: 1 },
    { name: 'Synergist', value: 2 },
  ])
  assert.equal(idx.enums.heroUpgrade.type, 'FxUpgrade')
  assert.equal(idx.enums.heroUpgrade.members.length, 12)
  assert.equal(idx.enums.heroUpgrade.members[11].name, 'e11')
  assert.equal(idx.amountMethods.synergy.name, 'RealSynergy')
  assert.equal(idx.amountMethods.synergy.declaringType, 'FxAmounts')
  assert.equal(idx.amountMethods.synergy.callSites, 1)
  assert.equal(idx.amountMethods.milestone.name, 'RealMilestone')
  assert.equal(idx.amountMethods.milestone.callSites, 1)
})

test('fixture: assemblySha256 is the SHA-256 of the assembly file', async (t) => {
  const dll = await buildFixtures()
  const idx = await indexOf(t, dll)
  assert.equal(idx.assemblySha256, crypto.createHash('sha256').update(fs.readFileSync(dll)).digest('hex'))
})

test('v17.02: roles, enums and amount methods', { ...skipUnless(reviewedAssembly, NO_REVIEWED_SNAPSHOT) }, async (t) => {
  const idx = await indexOf(t, reviewedAssembly)
  assert.deepEqual(idx.roles, {
    hero: 'cl',
    heroData: 'cp',
    heroManager: 'cq',
    dataManager: 'bt',
    combatStyleCell: 'dg',
    synergyCell: 'db',
  })
  assert.equal(idx.enums.heroId.members.length, 42)
  assert.equal(idx.enums.combatStyle.members.length, 29)
  assert.equal(idx.enums.heroUpgrade.members.length, 64)
  assert.equal(idx.enums.heroUpgrade.members[40].name, 'energyIncome_global')
  assert.deepEqual([idx.amountMethods.synergy.declaringType, idx.amountMethods.synergy.name], ['ci', 'bcq'])
  assert.deepEqual([idx.amountMethods.milestone.declaringType, idx.amountMethods.milestone.name], ['ci', 'bco'])
  assert.ok(idx.amountMethods.synergy.callSites >= 1)
  assert.ok(idx.amountMethods.milestone.callSites >= 1)
})

test('legacy build: same enum member names, readable roles', { ...skipUnless(legacyAssemblyPath()) }, async (t) => {
  const idx = await indexOf(t, legacyAssemblyPath())
  assert.equal(idx.roles.hero, 'Hero')
  assert.equal(idx.roles.heroData, 'HeroData')
  assert.equal(idx.enums.heroUpgrade.type, 'GAONBCBNHEF')
  assert.equal(idx.amountMethods.synergy.name, 'JGMGIHLJBFI')
  assert.equal(idx.amountMethods.milestone.name, 'DAJHKHHJAGK')
})

test('dump-il prints float operands culture-invariant', async (t) => {
  const text = await dumpIl(t, await buildFixtures(), ['--method-name', 'Half'])
  assert.match(text, /^METHOD System\.Single FxHelpers::Half\(\)$/m)
  assert.match(text, /^[0-9A-F]{4}: ldc\.r4 2\.5$/m)
  assert.ok(!text.includes('2,5'), 'decimal comma leaked into the IL text')
})

test('dump-il resolves the amount methods through index.json', async (t) => {
  const dll = await buildFixtures()
  const indexPath = path.join(makeTempDir(t), 'index.json')
  await runGameIl(['index', '--assembly', dll, '--out', indexPath])

  const synergy = await dumpIl(t, dll, ['--index', indexPath, '--method', 'synergy'])
  assert.match(synergy.split('\n')[0], /^METHOD System\.Int32 FxAmounts::RealSynergy\(FxHero,FxUpgrade,System\.Int32\)$/)
  const milestone = await dumpIl(t, dll, ['--index', indexPath, '--method', 'milestone'])
  assert.match(milestone.split('\n')[0], /^METHOD System\.Int32 FxAmounts::RealMilestone\(FxUpgrade,System\.Int32,FxHero\)$/)
})

test('dump-il accepts Type::name and rejects unknown method names', async (t) => {
  const dll = await buildFixtures()
  const qualified = await dumpIl(t, dll, ['--method-name', 'FxAmounts::DecoySynergy'])
  assert.match(qualified, /^METHOD System\.Int32 FxAmounts::DecoySynergy\(/)

  await assert.rejects(
    () => dumpIl(t, dll, ['--method-name', 'NoSuchMethod']),
    (error) => error instanceof ToolError && /NoSuchMethod/.test(error.message),
  )
})

test('index fails with the error on stderr when the assembly is missing', async (t) => {
  const dir = makeTempDir(t)
  await assert.rejects(
    () => runGameIl(['index', '--assembly', path.join(dir, 'missing.dll'), '--out', path.join(dir, 'index.json')]),
    (error) => error instanceof ToolError && error.exitCode !== 0 && error.stderr.includes('missing.dll'),
  )
})
