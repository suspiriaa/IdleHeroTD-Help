// `game:sync` orchestrator (scripts/game-sync.mjs). Every run writes to temp locations only: outFile,
// workDir and reportsDir are temp paths, so the tests never touch src/data/, forensics/work/ or
// forensics/reports/.
//
// - reviewed-build tests use the newest local snapshot of the build in pipeline/expectations.json
//   (tests/helpers/env.mjs reviewedSnapshotDir) and skip without one; they never look at the live
//   game install.
// - The real-install test needs IDLEHERO_REAL_TESTS=1 (it locates the game and reuses or creates a
//   snapshot under forensics/snapshots/).
// - fixture tests run the orchestrator in legacy mode on the synthetic GameIl.Fixtures assembly, so
//   the atomic write and failure paths are covered without any game files.
// - map data, upgrade data and pictures (mapOutFile / upgradeOutFile / assetsOut) go to temp folders
//   too; the shipped src/data/map-data.json, src/data/upgrade-data.json and public/game-assets/ are
//   never touched.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { defaultOptions, labelFor, runGameSync } from '../scripts/game-sync.mjs'
import { referencedAssets, validateMapData } from '../scripts/pipeline/build-map-data.mjs'
import { referencedUpgradeAssets, validateUpgradeData } from '../scripts/pipeline/build-upgrade-data.mjs'
import { GameNotFoundError, findGameDataDir, readBuildIdentity } from '../scripts/pipeline/locate-game.mjs'
import { buildFixtures } from '../scripts/pipeline/tools.mjs'
import { validateGameData } from '../scripts/pipeline/validate.mjs'
import { NO_REVIEWED_SNAPSHOT, ROOT, legacyAssemblyPath, legacyMasterPath, reviewedSnapshotDir, skipUnless } from './helpers/env.mjs'

const NEUTRAL = path.join(ROOT, 'pipeline', 'neutral-context.json')
const EXPECTATIONS = path.join(ROOT, 'pipeline', 'expectations.json')
const SHIPPED_DATA = path.join(ROOT, 'src', 'data', 'game-data.json')
const SHIPPED_MAP_DATA = path.join(ROOT, 'src', 'data', 'map-data.json')
const SHIPPED_UPGRADE_DATA = path.join(ROOT, 'src', 'data', 'upgrade-data.json')
const UPGRADE_MODEL = path.join(ROOT, 'pipeline', 'upgrade-model.json')
const SHIPPED_ASSETS = path.join(ROOT, 'public', 'game-assets')
const LEGACY_UNLOCKS = path.join(ROOT, 'forensics', 'combat-style-unlocks.json')
const SNAPSHOTS_ROOT = path.join(ROOT, 'forensics', 'snapshots')
const FIXTURE_NEUTRAL = path.join(import.meta.dirname, 'fixtures', 'fixture-neutral.json')
const FIXTURE_MASTER = path.join(import.meta.dirname, 'fixtures', 'fixture-master.json')

const REAL_TESTS_ENV = 'IDLEHERO_REAL_TESTS'
const FULL_RUN_TIMEOUT_MS = 600_000
const LEGACY_GUID = 'legacy-2026-03'

const reviewed = JSON.parse(fs.readFileSync(EXPECTATIONS, 'utf8'))

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-sync-'))
after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

let dirCount = 0
function newDir() {
  dirCount += 1
  const dir = path.join(tempDir, `run-${dirCount}`)
  fs.mkdirSync(dir)
  return dir
}

// Options that keep every output inside a fresh temp folder.
function runOptions(overrides = {}) {
  const dir = newDir()
  return {
    outFile: path.join(dir, 'game-data.json'),
    snapshotsRoot: path.join(dir, 'snapshots'),
    workDir: path.join(dir, 'work'),
    reportsDir: path.join(dir, 'reports'),
    neutralContextPath: NEUTRAL,
    expectationsPath: EXPECTATIONS,
    ...overrides,
  }
}

const writeJson = (file, value) => fs.writeFileSync(file, JSON.stringify(value))
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))

// A temp copy of an existing file the run is about to replace (or must leave alone).
function seedOutFile(options, source = SHIPPED_DATA) {
  fs.copyFileSync(source, options.outFile)
  return fs.readFileSync(options.outFile)
}

function assertUntouched(options, before) {
  assert.ok(fs.readFileSync(options.outFile).equals(before), 'outFile changed')
  assertNoTempFiles(options.outFile)
}

function assertNoTempFiles(outFile) {
  const leftovers = fs.readdirSync(path.dirname(outFile)).filter((name) => name.includes('.tmp-'))
  assert.deepEqual(leftovers, [], 'a temp file was left behind')
}

function withNeutralWithout(neutralPath, fieldName) {
  const table = readJson(neutralPath)
  assert.ok(fieldName in table.fields, `${fieldName} is not in ${neutralPath}`)
  const { [fieldName]: _removed, ...fields } = table.fields
  const file = path.join(newDir(), 'neutral.json')
  writeJson(file, { ...table, fields })
  return file
}

function withExpectations(expectations) {
  const file = path.join(newDir(), 'expectations.json')
  writeJson(file, expectations)
  return file
}

// runOptions plus the map data file, the upgrade data file and the pictures folder, all in the run's
// temp folder.
function mapRunOptions(overrides = {}) {
  const options = runOptions(overrides)
  const dir = path.dirname(options.outFile)
  return {
    mapOutFile: path.join(dir, 'map-data.json'),
    upgradeOutFile: path.join(dir, 'upgrade-data.json'),
    upgradeModelPath: UPGRADE_MODEL,
    assetsOut: path.join(dir, 'game-assets'),
    ...options,
  }
}

// Every file below dir as { 'relative/path': 'text' }.
function readTree(dir) {
  const tree = {}
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) visit(full)
      else tree[path.relative(dir, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8')
    }
  }
  visit(dir)
  return tree
}

// Existing map data, upgrade data and pictures that a failing run must leave alone.
function seedMapOutputs(options) {
  fs.writeFileSync(options.mapOutFile, 'old map data')
  fs.writeFileSync(options.upgradeOutFile, 'old upgrade data')
  fs.mkdirSync(options.assetsOut)
  fs.writeFileSync(path.join(options.assetsOut, 'old.txt'), 'old picture')
  fs.writeFileSync(path.join(options.assetsOut, '.gitkeep'), '')
  return {
    mapData: fs.readFileSync(options.mapOutFile),
    upgradeData: fs.readFileSync(options.upgradeOutFile),
    assets: readTree(options.assetsOut),
  }
}

// No temp file or folder, and no kept copy of an old folder, next to the outputs.
function assertNoLeftovers(dir) {
  const leftovers = fs.readdirSync(dir).filter((name) => /\.(tmp|old)-/.test(name))
  assert.deepEqual(leftovers, [], 'a temp file or folder was left behind')
}

function assertMapOutputsUntouched(options, before) {
  assert.ok(fs.readFileSync(options.mapOutFile).equals(before.mapData), 'map data changed')
  assert.ok(fs.readFileSync(options.upgradeOutFile).equals(before.upgradeData), 'upgrade data changed')
  assert.deepEqual(readTree(options.assetsOut), before.assets, 'the pictures folder changed')
  assertNoLeftovers(path.dirname(options.assetsOut))
}

// ---- the reviewed build (pipeline/expectations.json), from the local snapshot ----

const snapshotDir = reviewedSnapshotDir()
const noSnapshot = NO_REVIEWED_SNAPSHOT

test('writes validated output for the reviewed build', { ...skipUnless(snapshotDir, noSnapshot), timeout: FULL_RUN_TIMEOUT_MS }, async (t) => {
  const options = runOptions({ snapshotDir })
  seedOutFile(options)

  const startedAt = Date.now()
  const result = await runGameSync(options)
  t.diagnostic(`full ${reviewed.label} run: ${Date.now() - startedAt} ms`)

  assert.deepEqual(result.errors, [])
  assert.equal(result.status, 'written')
  assert.equal(result.outFile, options.outFile)
  const payload = readJson(options.outFile)
  assert.deepEqual(validateGameData(payload, reviewed), [])
  assert.equal(payload.source.buildGuid, reviewed.buildGuid)
  assert.equal(payload.source.label, reviewed.label)
  assert.equal(result.reportFile, path.join(options.reportsDir, `game-data-diff-${reviewed.buildGuid}.md`))
  assert.ok(fs.existsSync(result.reportFile))
  assertNoTempFiles(options.outFile)
})

test(
  'expectation mismatch stops and keeps the existing file',
  { ...skipUnless(snapshotDir, noSnapshot), timeout: FULL_RUN_TIMEOUT_MS },
  async () => {
    const options = runOptions({ snapshotDir, expectationsPath: withExpectations({ ...reviewed, heroCount: reviewed.heroCount + 1 }) })
    const before = seedOutFile(options)
    const mismatch = `heroCount: expected ${reviewed.heroCount + 1}, got ${reviewed.heroCount}`

    const result = await runGameSync(options)

    assert.equal(result.status, 'failed')
    assert.ok(result.errors.includes(mismatch), result.errors.join('\n'))
    assertUntouched(options, before)
    assert.ok(result.reportFile && fs.existsSync(result.reportFile), 'the diff report is written even when validation fails')
    assert.ok(fs.readFileSync(result.reportFile, 'utf8').includes(`- ${mismatch}`))
  },
)

test(
  'unresolvable cell stops and keeps the existing file',
  { ...skipUnless(snapshotDir, noSnapshot), timeout: FULL_RUN_TIMEOUT_MS },
  async () => {
    const options = runOptions({ snapshotDir, neutralContextPath: withNeutralWithout(NEUTRAL, 'masterySynergy12Bonus') })
    const before = seedOutFile(options)

    const result = await runGameSync(options)

    assert.equal(result.status, 'failed')
    assert.match(result.errors.join('\n'), /masterySynergy12Bonus/)
    assertUntouched(options, before)
    assert.equal(result.reportFile, null, 'no payload was built, so there is nothing to diff')
  },
)

test(
  'writes map data and pictures together with the game data',
  { ...skipUnless(snapshotDir, noSnapshot), timeout: FULL_RUN_TIMEOUT_MS },
  async (t) => {
    const options = mapRunOptions({ snapshotDir })
    seedOutFile(options)
    seedMapOutputs(options)

    const startedAt = Date.now()
    const result = await runGameSync(options)
    t.diagnostic(`full ${reviewed.label} run with maps: ${Date.now() - startedAt} ms`)

    assert.deepEqual(result.errors, [])
    assert.equal(result.status, 'written')
    assert.equal(result.mapOutFile, options.mapOutFile)
    assert.equal(result.assetsOut, options.assetsOut)
    assert.deepEqual(result.warnings, [])
    const payload = readJson(options.outFile)
    const mapData = readJson(options.mapOutFile)
    assert.deepEqual(validateMapData(mapData, reviewed), [])
    assert.deepEqual(mapData.source, payload.source, 'map data carries the source of the same run')
    assert.deepEqual(Object.keys(mapData.heroes), payload.heroes.map((hero) => hero.id))
    assert.ok(fs.existsSync(path.join(options.assetsOut, 'maps', '0.webp')))
    for (const relative of referencedAssets(mapData)) {
      assert.ok(fs.existsSync(path.join(options.assetsOut, relative)), `${relative} is missing`)
    }
    assert.ok(fs.existsSync(path.join(options.assetsOut, '.gitkeep')), 'the folder keeps its .gitkeep')
    assert.equal(fs.existsSync(path.join(options.assetsOut, 'old.txt')), false, 'the old pictures are replaced')
    assert.equal(result.upgradeOutFile, options.upgradeOutFile)
    const upgradeData = readJson(options.upgradeOutFile)
    assert.deepEqual(validateUpgradeData(upgradeData, readJson(UPGRADE_MODEL), reviewed), [])
    assert.deepEqual(upgradeData.source, payload.source, 'upgrade data carries the source of the same run')
    for (const relative of referencedUpgradeAssets(upgradeData)) {
      assert.ok(fs.existsSync(path.join(options.assetsOut, relative)), `${relative} is missing`)
    }
    assertNoLeftovers(path.dirname(options.outFile))
  },
)

test(
  'an upgrade cell count mismatch stops and keeps every output, and the report lists it',
  { ...skipUnless(snapshotDir, noSnapshot), timeout: FULL_RUN_TIMEOUT_MS },
  async () => {
    const counts = { ...reviewed.upgradeCellCounts, research: reviewed.upgradeCellCounts.research + 1 }
    const options = mapRunOptions({ snapshotDir, expectationsPath: withExpectations({ ...reviewed, upgradeCellCounts: counts }) })
    const before = seedOutFile(options)
    const beforeMaps = seedMapOutputs(options)
    const mismatch = `upgradeCellCounts.research: expected ${counts.research}, got ${reviewed.upgradeCellCounts.research}`

    const result = await runGameSync(options)

    assert.equal(result.status, 'failed')
    assert.deepEqual(result.errors, [mismatch])
    assertUntouched(options, before)
    assertMapOutputsUntouched(options, beforeMaps)
    assert.ok(fs.existsSync(path.join(options.workDir, 'raw-upgrades.json')), 'the upgrade extractor ran')
    assert.ok(fs.readFileSync(result.reportFile, 'utf8').endsWith(`## Validation errors (1)\n\n- ${mismatch}\n`))
  },
)

test(
  'a map expectation mismatch stops and keeps game data, map data and pictures',
  { ...skipUnless(snapshotDir, noSnapshot), timeout: FULL_RUN_TIMEOUT_MS },
  async () => {
    const options = mapRunOptions({ snapshotDir, expectationsPath: withExpectations({ ...reviewed, mapCount: 8 }) })
    const before = seedOutFile(options)
    const beforeMaps = seedMapOutputs(options)

    const result = await runGameSync(options)

    assert.equal(result.status, 'failed')
    assert.ok(result.errors.includes('mapCount: expected 8, got 7'), result.errors.join('\n'))
    assertUntouched(options, before)
    assertMapOutputsUntouched(options, beforeMaps)
    // The report is first written before the map step, which is where this error is found.
    assert.equal(result.reportFile, path.join(options.reportsDir, `game-data-diff-${reviewed.buildGuid}.md`))
    assert.match(fs.readFileSync(result.reportFile, 'utf8'), /## Validation errors \(1\)\n\n- mapCount: expected 8, got 7\n$/)
  },
)

test(
  'a failure while publishing is listed in the diff report and restores the pictures',
  { ...skipUnless(snapshotDir, noSnapshot), timeout: FULL_RUN_TIMEOUT_MS },
  async () => {
    const options = mapRunOptions({ snapshotDir })
    const before = seedOutFile(options)
    const { assets: beforePictures, upgradeData: beforeUpgrades } = seedMapOutputs(options)
    // A folder where the map data file belongs: the file cannot be written, after the pictures were
    // swapped and the upgrade data was written.
    fs.rmSync(options.mapOutFile)
    fs.mkdirSync(options.mapOutFile)

    const result = await runGameSync(options)

    assert.equal(result.status, 'failed')
    assert.equal(result.errors.length, 1, result.errors.join('\n'))
    assertUntouched(options, before)
    assert.deepEqual(readTree(options.assetsOut), beforePictures, 'the old pictures are back')
    assert.ok(fs.readFileSync(options.upgradeOutFile).equals(beforeUpgrades), 'the old upgrade data is back')
    assertNoLeftovers(path.dirname(options.assetsOut))
    const report = fs.readFileSync(result.reportFile, 'utf8')
    assert.ok(report.includes(`## Validation errors (1)\n\n- ${result.errors[0]}\n`), report)
  },
)

test(
  'an unreviewed build stops before map data or pictures are produced',
  { ...skipUnless(snapshotDir, noSnapshot), timeout: FULL_RUN_TIMEOUT_MS },
  async () => {
    const unreviewed = { ...reviewed, buildGuid: 'f'.repeat(32), label: 'next build' }
    const options = mapRunOptions({ snapshotDir, expectationsPath: withExpectations(unreviewed) })
    const before = seedOutFile(options)
    const beforeMaps = seedMapOutputs(options)

    const result = await runGameSync(options)

    assert.equal(result.status, 'failed')
    assert.match(result.errors.join('\n'), /unreviewed build/)
    assertUntouched(options, before)
    assertMapOutputsUntouched(options, beforeMaps)
    assert.equal(fs.existsSync(path.join(options.workDir, 'raw-maps.json')), false, 'the extractor did not run')
    assert.equal(fs.existsSync(path.join(options.workDir, 'assets')), false, 'no pictures were extracted')
    assert.equal(fs.existsSync(path.join(options.workDir, 'raw-upgrades.json')), false, 'the upgrade extractor did not run')
  },
)

// ---- legacy mode on the real legacy files ----

const hasLegacy = legacyAssemblyPath() && legacyMasterPath() && fs.existsSync(LEGACY_UNLOCKS)

test('legacy mode builds dataset B', { ...skipUnless(hasLegacy), timeout: FULL_RUN_TIMEOUT_MS }, async (t) => {
  const legacyOptions = defaultOptions({ legacy: true }).legacy
  const options = runOptions({ expectationsPath: null, legacy: legacyOptions })

  const startedAt = Date.now()
  const result = await runGameSync(options)
  t.diagnostic(`full legacy run: ${Date.now() - startedAt} ms`)

  assert.deepEqual(result.errors, [])
  assert.equal(result.status, 'written')
  const payload = readJson(options.outFile)
  assert.deepEqual(payload.source, {
    buildGuid: LEGACY_GUID,
    steamBuildId: null,
    unityVersion: '2022.3.62f2',
    label: 'legacy (2026-03)',
  })
  // The legacy heroes have no damage_personal synergy in slot 16 (the golden file covers that cell
  // with a synthetic hero), so the corrected slot 9-16 sequence (400, 450, 500, 600, 700, 800, 1000,
  // 1250) is checked on the slots that exist. The shipped dataset A shows 350 for all of them.
  const damagePersonal = payload.synergies.filter((synergy) => synergy.effectName === 'damage_personal' && synergy.slot >= 9)
  const slotAmounts = new Set(damagePersonal.map(({ slot, baseAmount }) => `${slot}:${baseAmount}`))
  assert.deepEqual([...slotAmounts].sort(), ['10:450', '11:500', '12:600', '13:700', '15:1000', '9:400'])
  assert.equal(result.reportFile, path.join(options.reportsDir, `game-data-diff-${LEGACY_GUID}.md`))
  assertNoTempFiles(options.outFile)
})

// ---- the real install (opt-in) ----

const isOptedIn = process.env[REAL_TESTS_ENV] === '1'

function locateInstalledGame() {
  try {
    return findGameDataDir()
  } catch (error) {
    if (error instanceof GameNotFoundError) return null
    throw error
  }
}

// Not looked up at all unless opted in, so the default run does no registry or Steam folder access.
function usableInstalledGame() {
  const game = isOptedIn ? locateInstalledGame() : null
  if (!game) return { game: null, reason: isOptedIn ? 'Idle Hero TD is not installed on this machine' : `set ${REAL_TESTS_ENV}=1 to run against the installed game` }
  if (!/\s/.test(game.dataDir)) return { game: null, reason: 'the installed game path has no spaces' }
  if (readBuildIdentity(game.dataDir, game.appManifestPath).buildGuid !== reviewed.buildGuid) {
    return { game: null, reason: 'the installed game is not the reviewed build' }
  }
  return { game, reason: null }
}

const installed = usableInstalledGame()

test(
  'works with the real install path containing spaces',
  { ...skipUnless(installed.game, installed.reason), timeout: FULL_RUN_TIMEOUT_MS },
  async (t) => {
    const options = runOptions({ envDir: installed.game.dataDir, snapshotsRoot: SNAPSHOTS_ROOT })
    seedOutFile(options)

    const startedAt = Date.now()
    const result = await runGameSync(options)
    t.diagnostic(`real install run: ${Date.now() - startedAt} ms`)

    assert.deepEqual(result.errors, [])
    assert.equal(result.status, 'written')
    assert.deepEqual(validateGameData(readJson(options.outFile), reviewed), [])
  },
)

// ---- fixtures: the orchestrator on the synthetic assembly, no game files needed ----

const FIXTURE_UNLOCKS = [{ styleIndex: 0, style: 'balanced', rankReq: 0 }]

// The heroes and cells of tests/fixtures/fixture-master.json, filled in with what buildGameData reads.
// A synergy is identified by its effect and member set, so each cell gets its own members.
const FIXTURE_SYNERGY_MEMBERS = { 'e2#1': ['h0', 'h1'], 'e2#7': ['h0'], 'e11#1': ['h1'] }
// Numeric stats every hero needs to pass validation.
const FIXTURE_HERO_STATS = {
  rarity: 1,
  heroClassIndex: 0,
  baseCost: 5,
  baseDpsRatio: 1,
  baseAttSpeed: 1,
  baseRangeRatio: 1,
  baseCritChance: 1,
  skillDurationTimeEffect: 0,
  baseSkillCooldownTime: 20,
  baseSkillActiveTime: 1,
}

function fixtureMaster() {
  const heroes = readJson(FIXTURE_MASTER).heroes.map((hero) => ({
    ...hero,
    ...FIXTURE_HERO_STATS,
    name: `Hero ${hero.id}`,
    synergies: hero.synergies.map((synergy) => {
      const memberIds = FIXTURE_SYNERGY_MEMBERS[`${synergy.upgradeName}#${synergy.slot}`]
      return { ...synergy, requiredRank: synergy.slot === 1 ? 0 : 100, memberIds, members: memberIds.map((id) => `Hero ${id}`) }
    }),
  }))
  return { source: { unityVersion: '6000.0.0f1' }, rankOptions: [1, 100], milestoneRequiredLevels: [10, 20], heroes }
}

async function fixtureOptions(overrides = {}) {
  const dir = newDir()
  const master = path.join(dir, 'master.json')
  const unlocks = path.join(dir, 'unlocks.json')
  writeJson(master, fixtureMaster())
  writeJson(unlocks, { unlocks: FIXTURE_UNLOCKS })
  return runOptions({
    expectationsPath: null,
    neutralContextPath: FIXTURE_NEUTRAL,
    legacy: { assembly: await buildFixtures(), master, unlocks },
    ...overrides,
  })
}

test('fixture: a run writes the dataset atomically and reports the diff', async () => {
  const options = await fixtureOptions()

  const first = await runGameSync(options)

  assert.deepEqual(first.errors, [])
  assert.equal(first.status, 'written')
  const payload = readJson(options.outFile)
  assert.deepEqual(payload.source, { buildGuid: LEGACY_GUID, steamBuildId: null, unityVersion: '6000.0.0f1', label: 'legacy (2026-03)' })
  assert.deepEqual(payload.synergies.map(({ effectName, slot, baseAmount }) => [effectName, slot, baseAmount]).sort(), [
    ['e11', 1, 3],
    ['e2', 1, 3],
    ['e2', 7, 40],
  ])
  assert.deepEqual(payload.combatStyleUnlockRanks, { balanced: 0 })
  assert.match(fs.readFileSync(first.reportFile, 'utf8'), /No previous data file/)
  assertNoTempFiles(options.outFile)

  const written = fs.readFileSync(options.outFile)
  const second = await runGameSync(options)
  assert.equal(second.status, 'written')
  assert.ok(fs.readFileSync(options.outFile).equals(written), 'the same inputs give the same bytes')
  assert.match(fs.readFileSync(second.reportFile, 'utf8'), /No changes\./)
})

test('fixture: a validation failure keeps the existing file and still writes the report', async () => {
  const options = await fixtureOptions()
  assert.equal((await runGameSync(options)).status, 'written')
  const before = fs.readFileSync(options.outFile)

  const result = await runGameSync({ ...options, expectationsPath: withExpectations({ heroCount: 3 }) })

  assert.equal(result.status, 'failed')
  assert.deepEqual(result.errors, ['heroCount: expected 3, got 2'])
  assertUntouched(options, before)
  assert.match(fs.readFileSync(result.reportFile, 'utf8'), /## Validation errors \(1\)\n\n- heroCount: expected 3, got 2/)
})

test('fixture: an unresolvable cell stops and keeps the existing file', async () => {
  const options = await fixtureOptions()
  assert.equal((await runGameSync(options)).status, 'written')
  const before = fs.readFileSync(options.outFile)

  const result = await runGameSync({ ...options, neutralContextPath: withNeutralWithout(FIXTURE_NEUTRAL, 'bonus') })

  assert.equal(result.status, 'failed')
  assert.match(result.errors.join('\n'), /synergy e2#1/)
  assertUntouched(options, before)
  assert.equal(result.reportFile, null)
})

test('fixture: unusable legacy inputs stop and keep the existing file', async () => {
  const options = await fixtureOptions()
  const before = seedOutFile(options)
  const missing = path.join(newDir(), 'no-such-file.json')

  const result = await runGameSync({ ...options, legacy: { ...options.legacy, unlocks: missing } })

  assert.equal(result.status, 'failed')
  assert.match(result.errors.join('\n'), /legacy combat style unlocks/)
  assertUntouched(options, before)
})

test('fixture: an existing file that is not valid JSON stops the run and is kept', async () => {
  const options = await fixtureOptions()
  fs.writeFileSync(options.outFile, '{ not json')
  const before = fs.readFileSync(options.outFile)

  const result = await runGameSync(options)

  assert.equal(result.status, 'failed')
  assert.match(result.errors.join('\n'), /existing data file/)
  assertUntouched(options, before)
})

test('fixture: legacy mode skips the map data, upgrade data and picture step', async () => {
  const dir = newDir()
  const mapOutFile = path.join(dir, 'map-data.json')
  const upgradeOutFile = path.join(dir, 'upgrade-data.json')
  const assetsOut = path.join(dir, 'game-assets')
  const options = await fixtureOptions({ mapOutFile, upgradeOutFile, upgradeModelPath: UPGRADE_MODEL, assetsOut })

  const result = await runGameSync(options)

  assert.deepEqual(result.errors, [])
  assert.equal(result.status, 'written')
  assert.equal(result.mapOutFile, null)
  assert.equal(result.upgradeOutFile, null)
  assert.equal(result.assetsOut, null)
  assert.equal(fs.existsSync(mapOutFile), false)
  assert.equal(fs.existsSync(upgradeOutFile), false)
  assert.equal(fs.existsSync(assetsOut), false)
})

// ---- no game or tools needed ----

test('a snapshot folder without a manifest stops the run and keeps the existing file', async () => {
  const options = runOptions({ snapshotDir: newDir() })
  const before = seedOutFile(options)

  const result = await runGameSync(options)

  assert.equal(result.status, 'failed')
  assert.match(result.errors.join('\n'), /snapshot manifest/)
  assertUntouched(options, before)
  assert.equal(result.reportFile, null)
})

test('an unreadable expectations file stops the run before any tool starts', async () => {
  const options = runOptions({ snapshotDir: newDir(), expectationsPath: path.join(newDir(), 'missing.json') })

  const result = await runGameSync(options)

  assert.equal(result.status, 'failed')
  assert.match(result.errors.join('\n'), /expectations/)
  assert.equal(fs.existsSync(options.outFile), false)
})

test('map data and pictures are given together or not at all', async () => {
  for (const left of ['mapOutFile', 'assetsOut']) {
    const { [left]: _omitted, ...options } = mapRunOptions({ snapshotDir: newDir() })
    const before = seedOutFile(options)

    const result = await runGameSync(options)

    assert.equal(result.status, 'failed', left)
    assert.match(result.errors.join('\n'), /mapOutFile and assetsOut/, left)
    assertUntouched(options, before)
  }
})

test('upgrade data needs the map data, the pictures folder and the upgrade model', async () => {
  const options = mapRunOptions({ snapshotDir: newDir() })
  const { mapOutFile: _map, assetsOut: _assets, ...withoutMaps } = options
  const { upgradeModelPath: _model, ...withoutModel } = options

  for (const [label, given, message] of [
    ['without map outputs', withoutMaps, /upgradeOutFile needs mapOutFile and assetsOut/],
    ['without the model', withoutModel, /upgradeOutFile needs upgradeModelPath/],
  ]) {
    const before = seedOutFile(given)
    const result = await runGameSync(given)
    assert.equal(result.status, 'failed', label)
    assert.match(result.errors.join('\n'), message, label)
    assertUntouched(given, before)
  }
})

test('an unreadable upgrade model stops the run before any tool starts', async () => {
  const options = mapRunOptions({ snapshotDir: newDir(), upgradeModelPath: path.join(newDir(), 'missing.json') })
  const before = seedOutFile(options)

  const result = await runGameSync(options)

  assert.equal(result.status, 'failed')
  assert.match(result.errors.join('\n'), /upgrade model/)
  assertUntouched(options, before)
  assert.equal(result.reportFile, null)
})

test('the expectations label is stamped only on the reviewed build', () => {
  const expectations = { buildGuid: 'a'.repeat(32), label: 'v1.0' }

  assert.equal(labelFor({ buildGuid: 'a'.repeat(32) }, expectations), 'v1.0')
  assert.equal(labelFor({ buildGuid: 'b'.repeat(32) }, expectations), null, 'an unreviewed build gets no label')
  assert.equal(labelFor({ buildGuid: 'a'.repeat(32) }, { buildGuid: 'a'.repeat(32) }), null, 'no label in the expectations')
  assert.equal(labelFor({ buildGuid: 'a'.repeat(32) }, { label: 'v1.0' }), null, 'expectations without a buildGuid name no build')
  assert.equal(labelFor({ buildGuid: 'a'.repeat(32) }, null), null)
})

test('CLI defaults: normal mode targets the app data, legacy mode dataset B', () => {
  const env = { IDLEHERO_GAME_DIR: 'D:\\Games\\Idle Hero TD' }
  const normal = defaultOptions({ env })
  assert.equal(normal.outFile, SHIPPED_DATA)
  assert.equal(normal.snapshotsRoot, SNAPSHOTS_ROOT)
  assert.equal(normal.neutralContextPath, NEUTRAL)
  assert.equal(normal.expectationsPath, EXPECTATIONS)
  assert.equal(normal.mapOutFile, SHIPPED_MAP_DATA)
  assert.equal(normal.upgradeOutFile, SHIPPED_UPGRADE_DATA)
  assert.equal(normal.upgradeModelPath, UPGRADE_MODEL)
  assert.equal(normal.assetsOut, SHIPPED_ASSETS)
  assert.equal(normal.envDir, 'D:\\Games\\Idle Hero TD')
  assert.equal(normal.legacy, undefined)
  assert.equal(normal.workDir, undefined, 'the work folder depends on the build guid')

  const legacy = defaultOptions({ legacy: true, env: {} })
  assert.equal(legacy.outFile, path.join(ROOT, 'forensics', 'baselines', 'game-data.B.json'))
  assert.equal(legacy.expectationsPath, null)
  assert.equal(legacy.mapOutFile, undefined)
  assert.equal(legacy.upgradeOutFile, undefined)
  assert.equal(legacy.assetsOut, undefined)
  assert.equal(legacy.envDir, undefined)
  assert.deepEqual(legacy.legacy, {
    assembly: path.join(ROOT, 'forensics', 'Assembly-CSharp.dll'),
    master: path.join(ROOT, 'forensics', 'master-game-data.json'),
    unlocks: LEGACY_UNLOCKS,
  })
})
