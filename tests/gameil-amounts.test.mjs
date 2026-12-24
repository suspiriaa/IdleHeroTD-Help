// GameIl `amounts`: runs the game's real synergy and milestone amount methods for every cell the
// master data uses, in the neutral context (pipeline/neutral-context.json), and checks the result
// against values read by hand from the IL (analysis/effect-amount-golden.json). The master data
// is the legacy forensics/master-game-data.json for every build, with heroes added for the golden
// cells it lacks (v17.1's milestones 17-19). Each Steam build's assertions run on the snapshot of
// that build (tests/helpers/env.mjs PINNED_BUILDS) and skip without it, so they hold before and after
// a build is accepted.
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { ToolError, buildFixtures, runGameIl } from '../scripts/pipeline/tools.mjs'
import {
  ROOT,
  legacyAssemblyPath,
  legacyMasterPath,
  PINNED_BUILDS,
  pinnedSnapshotDir,
  skipUnless,
  snapshotAssemblyPath,
} from './helpers/env.mjs'

const NEUTRAL = path.join(ROOT, 'pipeline', 'neutral-context.json')
const GOLDEN = JSON.parse(fs.readFileSync(path.join(ROOT, 'analysis', 'effect-amount-golden.json'), 'utf8'))
const FIXTURE_NEUTRAL = path.join(import.meta.dirname, 'fixtures', 'fixture-neutral.json')
const FIXTURE_MASTER = path.join(import.meta.dirname, 'fixtures', 'fixture-master.json')
const KINDS = ['synergy', 'milestone']

// The Steam builds with a golden section are the pinned builds of tests/helpers/env.mjs.
const STEAM_BUILDS = Object.keys(PINNED_BUILDS)
const ASSEMBLIES = {
  legacy: legacyAssemblyPath,
  ...Object.fromEntries(STEAM_BUILDS.map((label) => [label, () => snapshotAssemblyPath(pinnedSnapshotDir(label))])),
}

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-amounts-'))
after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

let dirCount = 0
function newDir() {
  dirCount += 1
  const dir = path.join(tempDir, `run-${dirCount}`)
  fs.mkdirSync(dir)
  return dir
}

const indexes = new Map()
// Indexes an assembly once per test process; resolves to the index.json path.
function indexFor(dll) {
  if (!indexes.has(dll)) {
    const out = path.join(newDir(), 'index.json')
    indexes.set(dll, runGameIl(['index', '--assembly', dll, '--out', out]).then(() => out))
  }
  return indexes.get(dll)
}

// Runs `amounts`; resolves to { out, run } where run is the settled tool result or ToolError.
async function runAmounts({ dll, master, neutral }) {
  const out = path.join(newDir(), 'amounts.json')
  const args = ['amounts', '--assembly', dll, '--index', await indexFor(dll), '--master', master, '--neutral', neutral, '--out', out]
  const run = await runGameIl(args).then(
    (result) => result,
    (error) => error,
  )
  return { out, run }
}

async function amountsJson(options) {
  const { out, run } = await runAmounts(options)
  if (run instanceof Error) throw run
  return JSON.parse(fs.readFileSync(out, 'utf8'))
}

const realRuns = new Map()
// The amounts of one game build with the real neutral table, computed once per test process.
function realAmounts(build, master = legacyMasterPath()) {
  const key = `${build}|${master}`
  if (!realRuns.has(key)) {
    realRuns.set(key, amountsJson({ dll: ASSEMBLIES[build](), master, neutral: NEUTRAL }))
  }
  return realRuns.get(key)
}

// A temp copy of the legacy master data plus heroes that use every golden cell of `golden`.
// amounts only writes the cells the master data uses, and some golden cells (damage_personal#16)
// are used by no real hero.
function masterWithGoldenCells(golden) {
  const master = JSON.parse(fs.readFileSync(legacyMasterPath(), 'utf8'))
  const synergies = Object.entries(golden.synergy).flatMap(([effect, slots]) =>
    Object.keys(slots).map((slot) => ({ slot: Number(slot), upgradeName: effect })),
  )
  // A milestone cell is a position in milestoneUpgrades, so each golden effect gets a hero whose
  // list repeats it up to the highest golden index.
  const milestoneHeroes = Object.entries(golden.milestone).map(([effect, indexes]) => ({
    id: `golden-${effect}`,
    synergies: [],
    milestoneUpgrades: Array.from({ length: Math.max(...Object.keys(indexes).map(Number)) + 1 }, () => ({ name: effect })),
  }))
  const heroes = [...master.heroes, { id: 'golden-synergies', synergies, milestoneUpgrades: [] }, ...milestoneHeroes]
  const file = path.join(newDir(), 'master.json')
  fs.writeFileSync(file, JSON.stringify({ ...master, heroes }))
  return file
}

// The cells of `expected` (kind → effect → slot → value), read from `actual`.
function pickCells(actual, expected) {
  return Object.fromEntries(
    Object.entries(expected).map(([kind, effects]) => [
      kind,
      Object.fromEntries(
        Object.entries(effects).map(([effect, slots]) => [
          effect,
          Object.fromEntries(Object.keys(slots).map((slot) => [slot, actual[kind]?.[effect]?.[slot]])),
        ]),
      ),
    ]),
  )
}

// Every distinct cell the master data uses: synergy (upgradeName, slot), milestone (name, index).
function usedCells(masterPath) {
  const master = JSON.parse(fs.readFileSync(masterPath, 'utf8'))
  const cells = new Set()
  for (const hero of master.heroes) {
    for (const synergy of hero.synergies) cells.add(`synergy|${synergy.upgradeName}|${synergy.slot}`)
    hero.milestoneUpgrades.forEach((upgrade, index) => cells.add(`milestone|${upgrade.name}|${index}`))
  }
  return [...cells].map((cell) => cell.split('|'))
}

const sha256Of = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')

// A temp copy of a neutral table without one fields entry.
function neutralWithout(neutralPath, fieldName) {
  const table = JSON.parse(fs.readFileSync(neutralPath, 'utf8'))
  assert.ok(fieldName in table.fields, `${fieldName} is not in ${neutralPath}`)
  const { [fieldName]: _removed, ...fields } = table.fields
  const file = path.join(newDir(), 'neutral.json')
  fs.writeFileSync(file, JSON.stringify({ ...table, fields }))
  return file
}

async function expectFailure(options) {
  const { out, run } = await runAmounts(options)
  assert.ok(run instanceof ToolError, `amounts should have failed, got ${JSON.stringify(run)}`)
  assert.notEqual(run.exitCode, 0)
  assert.equal(fs.existsSync(out), false, '--out must not be written when a cell fails')
  return run.stderr
}

const hasLegacy = legacyAssemblyPath() && legacyMasterPath()
const hasBuild = (label) => Boolean(ASSEMBLIES[label]() && legacyMasterPath())
const hasV17 = STEAM_BUILDS.some(hasBuild)
const noSnapshot = (label) => `no snapshot of ${label} (${PINNED_BUILDS[label]}), or no legacy master data`
const NO_BOTH_BUILDS = 'requires the legacy files and a snapshot of a Steam build'

for (const build of Object.keys(GOLDEN)) {
  const available = build === 'legacy' ? hasLegacy : hasBuild(build)
  test(`${build} amounts match golden`, { ...skipUnless(available, build === 'legacy' ? undefined : noSnapshot(build)) }, async () => {
    const amounts = await realAmounts(build, masterWithGoldenCells(GOLDEN[build]))
    assert.deepEqual(pickCells(amounts, GOLDEN[build]), GOLDEN[build])
  })
}

// A cell's dependencies: { changes, reads, unresolved }, sorted, with every change also a read.
function assertDependencyShape(dependencies, label) {
  assert.deepEqual(Object.keys(dependencies ?? {}), ['changes', 'reads', 'unresolved'], `${label} dependency shape`)
  const { changes, reads, unresolved } = dependencies
  for (const list of [changes, reads]) assert.deepEqual(list, [...list].sort(), `${label} lists are sorted`)
  for (const change of changes) assert.ok(reads.includes(change), `${label}: change ${change} is not a read`)
  for (const entry of unresolved) {
    assert.deepEqual(Object.keys(entry), ['input', 'needs'], `${label} unresolved entry shape`)
    assert.ok(reads.includes(entry.input) && reads.includes(entry.needs), `${label}: unresolved ${JSON.stringify(entry)} is not in reads`)
  }
}

// The notes explain the three lists and must not overstate reads: inputs behind two or more
// simultaneous gates (e.g. mapPerkBonus, map<n>Slots_equipped) are read in no run.
function assertDependencyNotes(notes) {
  assert.match(notes, /reads = .+changes = .+unresolved = /)
  assert.match(
    notes,
    /Inputs reached only when two or more other inputs are non-neutral at the same time \(e\.g\. behind onMapNum == 6 && astralMapPerks == misc, or placementNum >= 0 && statHighestWave >= 25000\) are read in none of these runs and can be absent from all three lists\./,
  )
  assert.doesNotMatch(notes, /superset/)
}

// Single-input probing cannot see every input, so the lists are never complete: a consumer must not
// read an input missing from all three lists as "no effect". The flag says so in machine-readable form.
const AMOUNTS_TOP_LEVEL_KEYS = ['synergy', 'milestone', 'dependencies', 'dependenciesComplete', 'dependencyNotes', 'neutralContextSha256']
function assertDependenciesIncomplete(amounts) {
  assert.deepEqual(Object.keys(amounts), AMOUNTS_TOP_LEVEL_KEYS)
  assert.equal(amounts.dependenciesComplete, false)
}

const synergyDependencies = (amounts) => Object.values(amounts.dependencies.synergy).flatMap((slots) => Object.values(slots))
const availableBuilds = () => Object.keys(ASSEMBLIES).filter((name) => ASSEMBLIES[name]())

test('every used cell resolves on every build', { ...skipUnless(hasLegacy && hasV17, NO_BOTH_BUILDS) }, async () => {
  const cells = usedCells(legacyMasterPath())
  for (const build of availableBuilds()) {
    const amounts = await realAmounts(build)
    for (const [kind, effect, slot] of cells) {
      const value = amounts[kind]?.[effect]?.[slot]
      assert.ok(Number.isFinite(value), `${build} ${kind} ${effect}#${slot} is ${value}`)
      assertDependencyShape(amounts.dependencies[kind]?.[effect]?.[slot], `${build} ${kind} ${effect}#${slot}`)
    }
    const written = KINDS.reduce((sum, kind) => sum + Object.values(amounts[kind]).reduce((n, slots) => n + Object.keys(slots).length, 0), 0)
    assert.equal(written, cells.length, `${build}: only the used cells are written`)
    assert.equal(amounts.neutralContextSha256, sha256Of(NEUTRAL))
    assertDependencyNotes(amounts.dependencyNotes)
    assertDependenciesIncomplete(amounts)
  }
})

test('dependencies report combat style for at least one synergy cell', { ...skipUnless(hasLegacy || hasV17) }, async () => {
  for (const build of availableBuilds()) {
    const cells = synergyDependencies(await realAmounts(build))
    assert.ok(cells.some(({ changes }) => changes.includes('heroData.combatStyle')), `${build}: no synergy cell changes with heroData.combatStyle`)
  }
})

test('reads list gated and rounding-hidden inputs', { ...skipUnless(hasLegacy || hasV17) }, async () => {
  for (const build of availableBuilds()) {
    const cells = synergyDependencies(await realAmounts(build))
    // The placement bonus needs placementNum >= 0 and a high wave at once: no single probe changes
    // an amount, but the placement helper reads both.
    assert.ok(cells.some(({ reads }) => reads.includes('heroData.placementNum')), `${build}: no synergy cell reads heroData.placementNum`)
    assert.ok(cells.every(({ reads }) => reads.includes('heroData.combatStyle')), `${build}: a synergy cell does not read heroData.combatStyle`)
    // An equipped map-1 perk needs the perk cells (asset data), so that probe is unresolved.
    assert.ok(
      cells.some(({ unresolved }) =>
        unresolved.some(({ input, needs }) => input === 'dataManager.map1Perks_equipped' && needs.endsWith('.listCells_map0'))),
      `${build}: no unresolved map1Perks_equipped probe`,
    )
  }
})

for (const build of STEAM_BUILDS) {
  test(`${build}: skillPower_personal#1 reads the multipliers rounding hides`, { ...skipUnless(hasBuild(build), noSnapshot(build)) }, async () => {
    // 2 * 1.1 (synergizer) and 2 * 1.05 (font colour challenge) both round back to 2.
    const { changes, reads } = (await realAmounts(build)).dependencies.synergy.skillPower_personal['1']
    for (const input of ['heroData.combatStyle', 'dataManager.fontColorChallengeCompleted', 'dataManager.fontStyleChallengeCompleted']) {
      assert.ok(reads.includes(input), `reads lacks ${input}`)
    }
    assert.ok(!changes.includes('heroData.combatStyle'), 'combatStyle unexpectedly changes the rounded amount')
  })
}

test('missing neutral entry stops the tool', { ...skipUnless(hasLegacy) }, async () => {
  const stderr = await expectFailure({
    dll: legacyAssemblyPath(),
    master: legacyMasterPath(),
    neutral: neutralWithout(NEUTRAL, 'masterySynergy12Bonus'),
  })
  assert.match(stderr, /masterySynergy12Bonus/)
})

test('fixture: amounts lists every used cell with its dependencies', async () => {
  const amounts = await amountsJson({ dll: await buildFixtures(), master: FIXTURE_MASTER, neutral: FIXTURE_NEUTRAL })
  assert.deepEqual(amounts.synergy, { e2: { 1: 3, 7: 40 }, e11: { 1: 3 } })
  assert.deepEqual(amounts.milestone, { e0: { 0: 0 }, e5: { 0: 1, 1: 2 } })

  // Probes: bonus [10, 100]; combatStyle each member; challengeFlags true at the index read (2);
  // equippedPerks each perk alone (Doubler doubles; Leveled needs the unmodeled perkCells).
  const reads = [
    'dataManager.bonus', 'dataManager.challengeFlags', 'dataManager.equippedPerks', 'dataManager.perkCells',
    'hero.heroData', 'heroData.combatStyle',
  ]
  const unresolved = [{ input: 'dataManager.equippedPerks', needs: 'dataManager.perkCells' }]
  // 3 * 1.1 (Synergist) still rounds to 3, so combatStyle is a read but not a change there.
  const small = { changes: ['dataManager.bonus', 'dataManager.challengeFlags', 'dataManager.equippedPerks'], reads, unresolved }
  assert.deepEqual(amounts.dependencies.synergy, {
    e2: {
      1: small,
      7: { changes: [...small.changes, 'heroData.combatStyle'], reads, unresolved },
    },
    e11: { 1: small },
  })
  const none = { changes: [], reads: [], unresolved: [] }
  assert.deepEqual(amounts.dependencies.milestone, { e0: { 0: none }, e5: { 0: none, 1: none } })
  assertDependencyNotes(amounts.dependencyNotes)
  assertDependenciesIncomplete(amounts)
  assert.equal(amounts.neutralContextSha256, sha256Of(FIXTURE_NEUTRAL))
})

test('fixture: an unmodeled field read in the neutral run stops the tool', async () => {
  const table = JSON.parse(fs.readFileSync(FIXTURE_NEUTRAL, 'utf8'))
  const neutral = path.join(newDir(), 'neutral.json')
  fs.writeFileSync(neutral, JSON.stringify({ ...table, fields: { ...table.fields, bonus: { neutral: 'unmodeled', why: 'asset data' } } }))
  const stderr = await expectFailure({ dll: await buildFixtures(), master: FIXTURE_MASTER, neutral })
  assert.match(stderr, /synergy e2#1: UnmodeledFieldException: Field FxDataManager::bonus is "unmodeled"/)
  assert.doesNotMatch(stderr, /milestone/)
})

test('fixture: unresolved cells are all listed and nothing is written', async () => {
  const stderr = await expectFailure({
    dll: await buildFixtures(),
    master: FIXTURE_MASTER,
    neutral: neutralWithout(FIXTURE_NEUTRAL, 'bonus'),
  })
  for (const cell of ['synergy e2#1', 'synergy e2#7', 'synergy e11#1']) assert.ok(stderr.includes(cell), `stderr does not list ${cell}`)
  assert.match(stderr, /'bonus'/)
  assert.doesNotMatch(stderr, /milestone e5#0/)
})
