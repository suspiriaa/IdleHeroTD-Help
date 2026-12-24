// Master data extractor (scripts/extract-master-data.py): reads heroes, synergies, milestone levels
// and combat style unlocks from the integrity-checked snapshot of each pinned build
// (tests/helpers/env.mjs PINNED_BUILDS; a build's tests skip without its snapshot). Class identities
// and enum names come from the index.json written by `GameIl index`; everything else is read from the
// asset. Hero, synergy and milestone master data did not change between the legacy asset and
// v17.02, so the output is compared with the legacy forensics/master-game-data.json; v17.1 adds the
// 15000, 20000 and 25000 milestones to every hero and changes nothing else. The checks on synthetic
// inputs need only the Python venv.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { ToolError, runGameIl, runPython } from '../scripts/pipeline/tools.mjs'
import { PINNED_BUILDS, ROOT, legacyMasterPath, noPinnedSnapshot, pinnedSnapshotDir, skipUnless } from './helpers/env.mjs'

const EXTRACTOR = path.join(ROOT, 'scripts', 'extract-master-data.py')
const LEGACY_STYLE_UNLOCKS = path.join(ROOT, 'forensics', 'combat-style-unlocks.json')

const EXPECTED_RANK_BY_SLOT = {
  1: 0,
  2: 0,
  3: 15,
  4: 15,
  5: 50,
  6: 50,
  7: 100,
  8: 100,
  9: 150,
  10: 150,
  11: 250,
  12: 250,
  13: 500,
  14: 500,
  15: 1000,
  16: 1500,
}

// The milestone levels each pinned build adds after the legacy ones.
const ADDED_MILESTONE_LEVELS = { 'v17.02': [], 'v17.1': [15000, 20000, 25000] }

const BUILDS = Object.keys(PINNED_BUILDS)
const requirements = (build) => (pinnedSnapshotDir(build) && legacyMasterPath() ? true : null)
const noInputs = (build) => `${noPinnedSnapshot(build)} (or no legacy master data)`
// The checks of the tool itself run on one build: the first pinned build with a snapshot.
const ANY_BUILD = BUILDS.find(requirements)
const hasVenv = fs.existsSync(path.join(ROOT, '.venv', 'Scripts', 'python.exe'))

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-master-'))
after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

let dirCount = 0
function newDir() {
  dirCount += 1
  const dir = path.join(tempDir, `run-${dirCount}`)
  fs.mkdirSync(dir)
  return dir
}

const indexPromises = new Map()
// Indexes a build's Assembly-CSharp.dll once per test process; resolves to the index.json path.
function snapshotIndex(build) {
  if (!indexPromises.has(build)) {
    const dll = path.join(pinnedSnapshotDir(build), 'IdleHeroTD_Data', 'Managed', 'Assembly-CSharp.dll')
    const out = path.join(newDir(), 'index.json')
    indexPromises.set(build, runGameIl(['index', '--assembly', dll, '--out', out]).then(() => out))
  }
  return indexPromises.get(build)
}

const extractionPromises = new Map()
// Runs the extractor once per build and test process; resolves to { text, master }.
function extraction(build) {
  if (!extractionPromises.has(build)) {
    extractionPromises.set(build, (async () => {
      const out = path.join(newDir(), 'master.json')
      await runPython(EXTRACTOR, ['--snapshot', pinnedSnapshotDir(build), '--index', await snapshotIndex(build), '--out', out])
      const text = fs.readFileSync(out, 'utf8')
      return { text, master: JSON.parse(text) }
    })())
  }
  return extractionPromises.get(build)
}

const withoutComponentPathId = (heroes) => heroes.map(({ componentPathId, ...rest }) => rest)

// A build's heroes with only the legacy milestones, and the milestones past them.
function splitMilestones(heroes, legacyCount) {
  return {
    legacyPart: heroes.map((hero) => ({ ...hero, milestoneUpgrades: hero.milestoneUpgrades.slice(0, legacyCount) })),
    added: heroes.map((hero) => hero.milestoneUpgrades.slice(legacyCount)),
  }
}

for (const build of BUILDS) {
  test(
    `${build} heroes, synergies and milestone levels equal the legacy extraction plus the build's new milestones`,
    { ...skipUnless(requirements(build), noInputs(build)) },
    async () => {
      const { master } = await extraction(build)
      const legacy = JSON.parse(fs.readFileSync(legacyMasterPath(), 'utf8'))
      const added = ADDED_MILESTONE_LEVELS[build]
      assert.equal(master.heroes.length, 42)
      assert.deepEqual(master.milestoneRequiredLevels, [...legacy.milestoneRequiredLevels, ...added])
      const { legacyPart, added: newMilestones } = splitMilestones(master.heroes, legacy.milestoneRequiredLevels.length)
      assert.deepEqual(withoutComponentPathId(legacyPart), withoutComponentPathId(legacy.heroes))
      for (const milestones of newMilestones) assert.equal(milestones.length, added.length)
      assert.deepEqual(Object.keys(master.source), ['unityVersion'])
      assert.match(master.source.unityVersion, /^\d+\.\d+\.\d+[a-z]\d+$/)
    },
  )
}

test(
  'synergy ranks come from HeroManager and agree with synergy cells',
  { ...skipUnless(ANY_BUILD ? true : null, 'no snapshot of a pinned build (or no legacy master data)') },
  async () => {
    const { master } = await extraction(ANY_BUILD)
    assert.deepEqual(master.synergyRequiredRankBySlot, EXPECTED_RANK_BY_SLOT)
    for (const hero of master.heroes) {
      for (const synergy of hero.synergies) {
        assert.equal(synergy.requiredRank, EXPECTED_RANK_BY_SLOT[synergy.slot], `${hero.id} slot ${synergy.slot}`)
      }
    }
  },
)

test('rankOptions derived', { ...skipUnless(ANY_BUILD ? true : null, 'no snapshot of a pinned build (or no legacy master data)') }, async () => {
  const { master } = await extraction(ANY_BUILD)
  assert.deepEqual(master.rankOptions, [1, 15, 50, 100, 150, 250, 500, 1000, 1500])
})

test(
  'combat style unlocks match the legacy asset table',
  { ...skipUnless(ANY_BUILD && fs.existsSync(LEGACY_STYLE_UNLOCKS) ? true : null, 'no snapshot of a pinned build (or no legacy master data)') },
  async () => {
    const { master } = await extraction(ANY_BUILD)
    const legacy = JSON.parse(fs.readFileSync(LEGACY_STYLE_UNLOCKS, 'utf8')).unlocks
    const byStyleIndex = (a, b) => a.styleIndex - b.styleIndex
    assert.equal(master.combatStyleUnlocks.length, 28)
    assert.deepEqual(
      [...master.combatStyleUnlocks].sort(byStyleIndex).map(({ styleIndex, style, rankReq }) => ({ styleIndex, style, rankReq })),
      [...legacy].sort(byStyleIndex).map(({ styleIndex, style, rankReq }) => ({ styleIndex, style, rankReq })),
    )
  },
)

test('no absolute local path in output', { ...skipUnless(ANY_BUILD ? true : null, 'no snapshot of a pinned build (or no legacy master data)') }, async () => {
  const { text } = await extraction(ANY_BUILD)
  const jsonEscaped = (value) => JSON.stringify(value).slice(1, -1)
  const forbidden = [':\\Users\\', '\\Users\\', ':\\\\Users\\\\', '\\\\Users\\\\', jsonEscaped(ROOT), jsonEscaped(pinnedSnapshotDir(ANY_BUILD))]
  for (const fragment of forbidden) {
    assert.equal(text.includes(fragment), false, `output contains ${fragment}`)
  }
})

// Runs the extractor with an index changed by `mutate`; resolves to the settled run (result or ToolError).
async function extractWithIndex(mutate) {
  const index = JSON.parse(fs.readFileSync(await snapshotIndex(ANY_BUILD), 'utf8'))
  const dir = newDir()
  const changedIndex = path.join(dir, 'index.json')
  const out = path.join(dir, 'master.json')
  fs.writeFileSync(changedIndex, JSON.stringify(mutate(index)))
  const run = await runPython(EXTRACTOR, ['--snapshot', pinnedSnapshotDir(ANY_BUILD), '--index', changedIndex, '--out', out]).then(
    (result) => result,
    (error) => error,
  )
  return { run, out }
}

test(
  'a null role the extractor needs is an error that names the role',
  { ...skipUnless(ANY_BUILD ? true : null, 'no snapshot of a pinned build (or no legacy master data)') },
  async () => {
    const { run, out } = await extractWithIndex((index) => ({
      ...index,
      roles: { ...index.roles, combatStyleCell: null },
    }))
    assert.ok(run instanceof ToolError)
    assert.match(run.stderr, /combatStyleCell/)
    assert.equal(fs.existsSync(out), false)
  },
)

test('an index built from another assembly is rejected', { ...skipUnless(ANY_BUILD ? true : null, 'no snapshot of a pinned build (or no legacy master data)') }, async () => {
  const { run, out } = await extractWithIndex((index) => ({ ...index, assemblySha256: '0'.repeat(64) }))
  assert.ok(run instanceof ToolError)
  assert.match(run.stderr, /different Assembly-CSharp\.dll/)
  assert.equal(fs.existsSync(out), false)
})

// Imports the extractor by path and judges synergy_rank_by_slot on synthetic tiers and cells.
// Bytecode writing is off: a .pyc next to the script would embed the absolute path of the checkout.
const RANK_CHECK_DRIVER = `
import importlib.util, json, sys

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('extractor', sys.argv[1])
extractor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extractor)

TIERS = [0, 15, 50, 100]
CELLS = {1: 0, 2: 0, 3: 15, 4: 15, 5: 50, 6: 100}

def outcome(tiers, cells):
    try:
        ranks = extractor.synergy_rank_by_slot(tiers, cells)
        return {'ranks': {str(slot): rank for slot, rank in ranks.items()}}
    except extractor.ExtractionError as error:
        return {'error': str(error)}

print(json.dumps({
    'consistent': outcome(TIERS, CELLS),
    'unknownRank': outcome(TIERS, {**CELLS, 4: 20, 5: 99}),
    'skippedTier': outcome(TIERS, {1: 0, 2: 0, 3: 50, 4: 100}),
    'firstSlotNotTierZero': outcome(TIERS, {1: 15, 2: 15, 3: 50, 4: 100}),
    'slotGap': outcome(TIERS, {1: 0, 2: 0, 4: 15}),
    'lastTierUnused': outcome(TIERS, {1: 0, 2: 15, 3: 50}),
    'tiersNotAscending': outcome([15, 0], {1: 0, 2: 15}),
}))
`

test(
  'synergy rank check names the slots that disagree with the cells',
  { ...skipUnless(hasVenv ? true : null, 'requires the Python venv') },
  async () => {
    const driver = path.join(newDir(), 'rank-check.py')
    fs.writeFileSync(driver, RANK_CHECK_DRIVER)
    const { stdout } = await runPython(driver, [EXTRACTOR])
    const outcomes = JSON.parse(stdout)

    assert.deepEqual(outcomes.consistent, { ranks: { 1: 0, 2: 0, 3: 15, 4: 15, 5: 50, 6: 100 } })
    assert.match(outcomes.unknownRank.error, /slot\(s\) \[4, 5\]/)
    assert.match(outcomes.skippedTier.error, /slot\(s\) \[3\].*skips a tier/)
    assert.match(outcomes.firstSlotNotTierZero.error, /slot 1 uses synergyRequiredRanks\[1\]/)
    assert.match(outcomes.slotGap.error, /without gaps: \[1, 2, 4\]/)
    assert.match(outcomes.lastTierUnused.error, /slot 3 uses tier 2, but synergyRequiredRanks has 4 tiers/)
    assert.match(outcomes.tiersNotAscending.error, /not strictly ascending/)
  },
)

// Imports the extractor by path and judges hero stats and milestone counts on synthetic data.
const HERO_CHECK_DRIVER = `
import importlib.util, json, sys

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('extractor', sys.argv[1])
extractor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extractor)

def obscured(value, active=1, inited=1):
    return {'currentCryptoKey': 7, 'fakeValue': value, 'fakeValueActive': active, 'hiddenValue': 3, 'inited': inited}

GOOD = {
    'heroRarity': 1, 'heroClass': 0, 'pronoun': 'him', 'backstory': 'Fixture hero.',
    'baseCost': obscured(5), 'baseDpsRatio': obscured(1.5), 'baseAttSpeed': obscured(1.0),
    'baseRangeRatio': obscured(0.9), 'baseCritChance': obscured(1), 'skillTitle': 'Strike',
    'baseSkillActiveTime': obscured(1.0), 'baseSkillCooldownTime': obscured(24.0),
    'skillPowerBonusEffect': '+30%', 'skillDurationTimeEffect': 0.0, 'skillMasteryBaseReqVal': 35000,
}

def outcome(action):
    try:
        return {'value': action()}
    except extractor.ExtractionError as error:
        return {'error': str(error)}

def stats_with(**changes):
    return outcome(lambda: extractor.hero_stats({**GOOD, **changes}, "hero 'Alpha'"))

def hero(name, count):
    return {'name': name, 'milestoneUpgrades': [{'id': 0, 'name': 'damage_personal'}] * count}

print(json.dumps({
    'valid': stats_with(),
    'fakeValueInactive': stats_with(baseDpsRatio=obscured(2.0, active=0)),
    'notInited': stats_with(baseCost=obscured(5, inited=False)),
    'noFakeValue': stats_with(baseAttSpeed={'currentCryptoKey': 7, 'hiddenValue': 3, 'inited': 1}),
    'plainWhereObscured': stats_with(baseRangeRatio=0.9),
    'dictWhereNumber': stats_with(skillDurationTimeEffect=obscured(0.0)),
    'noneWhereNumber': stats_with(heroRarity=None),
    'nanFakeValue': stats_with(baseCritChance=obscured(float('nan'))),
    'infWhereNumber': stats_with(skillMasteryBaseReqVal=float('inf')),
    'boolWhereNumber': stats_with(heroClass=True),
    'numberWhereText': stats_with(skillTitle=5),
    'milestonesMatch': outcome(lambda: extractor.check_milestone_counts([hero('Alpha', 2)], [25, 75])),
    'milestonesMismatch': outcome(lambda: extractor.check_milestone_counts(
        [hero('Alpha', 2), hero('Beta', 1), hero('Gamma', 3)], [25, 75])),
    'noMilestoneLevels': outcome(lambda: extractor.check_milestone_counts([hero('Alpha', 2)], [])),
}))
`

let heroChecksPromise = null
// Runs HERO_CHECK_DRIVER once per test process; resolves to its outcomes by case name.
function heroChecks() {
  if (!heroChecksPromise) {
    heroChecksPromise = (async () => {
      const driver = path.join(newDir(), 'hero-check.py')
      fs.writeFileSync(driver, HERO_CHECK_DRIVER)
      const { stdout } = await runPython(driver, [EXTRACTOR])
      return JSON.parse(stdout)
    })()
  }
  return heroChecksPromise
}

const venvOnly = { ...skipUnless(hasVenv ? true : null, 'requires the Python venv') }

test('hero stats: obscured values are read from fakeValue when active and inited', venvOnly, async () => {
  const { valid } = await heroChecks()

  assert.deepEqual(valid.value, {
    rarity: 1,
    heroClassIndex: 0,
    pronoun: 'him',
    backstory: 'Fixture hero.',
    baseCost: 5,
    baseDpsRatio: 1.5,
    baseAttSpeed: 1,
    baseRangeRatio: 0.9,
    baseCritChance: 1,
    skillTitle: 'Strike',
    baseSkillActiveTime: 1,
    baseSkillCooldownTime: 24,
    skillPowerBonusEffect: '+30%',
    skillDurationTimeEffect: 0,
    skillMasteryBaseReqVal: 35000,
  })
})

test('hero stats: an untrusted or malformed obscured value is an error naming the hero and field', venvOnly, async () => {
  const outcomes = await heroChecks()

  const expected = {
    fakeValueInactive: [/'baseDpsRatio'/, /fakeValueActive unset/],
    notInited: [/'baseCost'/, /inited unset/],
    noFakeValue: [/'baseAttSpeed'/, /expected an obscured value with fakeValue, found dict/],
    plainWhereObscured: [/'baseRangeRatio'/, /expected an obscured value with fakeValue, found float/],
    nanFakeValue: [/'baseCritChance'/, /expected a finite number, found float nan/],
  }
  for (const [name, patterns] of Object.entries(expected)) {
    assert.ok(outcomes[name].error, `${name} did not fail`)
    assert.match(outcomes[name].error, /^hero 'Alpha' field /, name)
    for (const pattern of patterns) assert.match(outcomes[name].error, pattern, name)
  }
})

test('hero stats: a numeric stat that is a dict, None, non-finite or a flag is an error', venvOnly, async () => {
  const outcomes = await heroChecks()

  const expected = {
    dictWhereNumber: [/'skillDurationTimeEffect'/, /found dict/],
    noneWhereNumber: [/'heroRarity'/, /found NoneType/],
    infWhereNumber: [/'skillMasteryBaseReqVal'/, /found float inf/],
    boolWhereNumber: [/'heroClass'/, /found bool/],
    numberWhereText: [/'skillTitle'/, /expected text, found int/],
  }
  for (const [name, patterns] of Object.entries(expected)) {
    assert.ok(outcomes[name].error, `${name} did not fail`)
    for (const pattern of patterns) assert.match(outcomes[name].error, pattern, name)
  }
})

test('every hero needs one milestone upgrade per milestone level', venvOnly, async () => {
  const { milestonesMatch, milestonesMismatch, noMilestoneLevels } = await heroChecks()

  assert.deepEqual(milestonesMatch, { value: null })
  assert.match(milestonesMismatch.error, /milestoneRequiredLevels has 2 levels/)
  assert.match(milestonesMismatch.error, /hero 'Beta' has 1 milestone upgrades/)
  assert.match(milestonesMismatch.error, /hero 'Gamma' has 3 milestone upgrades/)
  assert.doesNotMatch(milestonesMismatch.error, /Alpha/)
  assert.match(noMilestoneLevels.error, /milestoneRequiredLevels is not a non-empty list/)
})
