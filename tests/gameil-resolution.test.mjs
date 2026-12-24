// GameIl's "stop instead of guessing" behaviour: role ambiguity, missing roles, enum fallback and
// the called-amount-method rules. Each case indexes a variant of tools/GameIl.Fixtures.Variants
// that changes exactly one thing (see Variants.cs).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { ToolError, buildFixtureVariant, runGameIl } from '../scripts/pipeline/tools.mjs'

const BASELINE_ROLES = {
  hero: 'FxHero',
  heroData: 'FxHeroData',
  heroManager: 'FxHeroManager',
  dataManager: 'FxDataManager',
  combatStyleCell: 'FxStyleCell',
  synergyCell: 'FxSynergyCell',
  mapIconList: 'FxMapIconList',
  enemyManager: 'FxEnemyManager',
  researchCell: 'FxResearchCell',
  prestigeCell: 'FxPrestigeCell',
  techCell: 'FxTechCell',
  tournamentCell: 'FxTournamentCell',
  weeklyCell: 'FxWeeklyCell',
  ultimusCell: 'FxUltimusCell',
  gemsCell: 'FxGemsCell',
  masteryCell: 'FxMasteryCell',
}
const FAILURE_EXIT_CODE = 1

// The upgrade tree cell roles, the tree that names their variants (Ambiguous<Tree>Cell adds a twin of
// the cell class, No<Tree>Cell drops it) and the signature the messages show. Research is told apart
// from the look-alike cells by the type of baseCost; tournament, weekly and gems by a field they lack.
const CELL_ROLE_CASES = [
  { role: 'researchCell', tree: 'Research', signature: 'upgradeNum, waveReq, baseCost:System.Single; without upgCategory' },
  { role: 'prestigeCell', tree: 'Prestige', signature: 'upgradeNum, baseCost, overrideFormulaEndGameUpgrade' },
  { role: 'techCell', tree: 'Tech', signature: 'upgradeNum, isSupremeCell, prevReqCell1, prevReqLevel1' },
  { role: 'tournamentCell', tree: 'Tournament', signature: 'upgradeNum, waveReq, baseCost, multCost:System.Int32; without tokenColor' },
  { role: 'weeklyCell', tree: 'Weekly', signature: 'upgradeNum, waveReq, baseCost; without multCost' },
  { role: 'ultimusCell', tree: 'Ultimus', signature: 'upgradeNum, tokenColor, baseCost, multCost' },
  { role: 'gemsCell', tree: 'Gems', signature: 'upgrade, baseCost, waveReq, maxCover; without upgradeNum, stopCostIncreaseAtLevel' },
  { role: 'masteryCell', tree: 'Mastery', signature: 'upgrade, baseCost, stopCostIncreaseAtLevel' },
]

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

function makeIndexPath(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-gameil-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return path.join(dir, 'index.json')
}

// Indexes a variant that must resolve; returns the parsed index and what the tool said on stderr.
async function indexVariant(t, variant) {
  const out = makeIndexPath(t)
  const { stderr } = await runGameIl(['index', '--assembly', await buildFixtureVariant(variant), '--out', out])
  return { index: JSON.parse(fs.readFileSync(out, 'utf8')), stderr }
}

// Indexes a variant that must be refused; returns stderr after checking the exit code and that
// no (partial) index.json was left behind.
async function indexRefusal(t, variant) {
  const out = makeIndexPath(t)
  const dll = await buildFixtureVariant(variant)
  const error = await runGameIl(['index', '--assembly', dll, '--out', out]).then(
    () => assert.fail(`indexing variant ${variant} should have failed`),
    (caught) => caught,
  )
  assert.ok(error instanceof ToolError, `expected a ToolError, got ${error}`)
  assert.equal(error.exitCode, FAILURE_EXIT_CODE)
  assert.ok(!fs.existsSync(out), 'a refused index must not write index.json')
  return error.stderr
}

test('baseline variant: a valid structure resolves with nothing to report', async (t) => {
  const { index, stderr } = await indexVariant(t, 'Baseline')
  assert.deepEqual(index.roles, BASELINE_ROLES)
  assert.equal(index.amountMethods.synergy.name, 'RealSynergy')
  assert.equal(index.amountMethods.milestone.name, 'RealMilestone')
  assert.equal(stderr, '')
})

test('hero role matched by two classes: error naming both', async (t) => {
  const stderr = await indexRefusal(t, 'AmbiguousHero')
  assert.match(stderr, /error: Role 'hero' is ambiguous: 2 classes declare the fields \(heroName, synergyHero1, listMilestoneUpgrades\)/)
  assert.match(stderr, /\bFxHero\b/)
  assert.match(stderr, /\bFxHeroTwin\b/)
})

test('a non-hero role matched by two classes is an error too', async (t) => {
  const stderr = await indexRefusal(t, 'AmbiguousSynergyCell')
  assert.match(stderr, /error: Role 'synergyCell' is ambiguous: 2 classes declare the fields \(synergyNum, rankReq\)/)
  assert.match(stderr, /\bFxSynergyCell\b/)
  assert.match(stderr, /\bFxSynergyCellTwin\b/)
})

test('the map icon list role matched by two classes is an error', async (t) => {
  const stderr = await indexRefusal(t, 'AmbiguousMapIconList')
  assert.match(stderr, /error: Role 'mapIconList' is ambiguous: 2 classes declare the fields \(mapIcon0, mapIcon6, listMapIcons\)/)
  assert.match(stderr, /\bFxMapIconList\b/)
  assert.match(stderr, /\bFxMapIconListTwin\b/)
})

test('without a map icon list class the role is null, with a note on stderr', async (t) => {
  const { index, stderr } = await indexVariant(t, 'NoMapIconList')
  assert.deepEqual(index.roles, { ...BASELINE_ROLES, mapIconList: null })
  assert.match(stderr, /^note: role 'mapIconList' matches no class \(fields: mapIcon0, mapIcon6, listMapIcons\); written as null\.$/m)
})

for (const { role, tree, signature } of CELL_ROLE_CASES) {
  test(`the ${role} role matched by two classes is an error`, async (t) => {
    const stderr = await indexRefusal(t, `Ambiguous${tree}Cell`)
    const twin = `${BASELINE_ROLES[role]}Twin`
    assert.match(stderr, new RegExp(`error: Role '${role}' is ambiguous: 2 classes declare the fields \\(${escapeRegExp(signature)}\\)`))
    assert.match(stderr, new RegExp(`\\b${BASELINE_ROLES[role]}\\b`))
    assert.match(stderr, new RegExp(`\\b${twin}\\b`))
  })

  // Without its class the role is null, and no look-alike cell class takes its place.
  test(`without a ${role} class the role is null, with a note, and the other roles still resolve`, async (t) => {
    const { index, stderr } = await indexVariant(t, `No${tree}Cell`)
    assert.deepEqual(index.roles, { ...BASELINE_ROLES, [role]: null })
    assert.equal(stderr.trim(), `note: role '${role}' matches no class (fields: ${signature}); written as null.`)
  })
}

// v17.1 ships a second research panel that no button opens; its cells have the research fields and a
// category. The research role stays with the cells of the panel the game opens.
test('a research-like cell with an upgCategory field does not take the research role, and the index names it', async (t) => {
  const { index, stderr } = await indexVariant(t, 'ResearchCellRedesign')
  assert.deepEqual(index.roles, BASELINE_ROLES)
  assert.equal(stderr, '')
  // the class a Without field kept out of the role, for the extractor to check that it lies dormant
  assert.deepEqual(index.excludedSiblings.researchCell, ['FxResearchCellRedesign'])
})

test('the index lists, for each role with Without fields, the classes those fields kept out', async (t) => {
  const { index } = await indexVariant(t, 'Baseline')
  assert.deepEqual(Object.keys(index.excludedSiblings).sort(), ['gemsCell', 'researchCell', 'tournamentCell', 'weeklyCell'])
  assert.deepEqual(index.excludedSiblings.researchCell, [])
  // a sibling may itself hold another role: the tournament cell's sibling is the ultimus cell
  assert.ok(index.excludedSiblings.tournamentCell.includes(index.roles.ultimusCell), JSON.stringify(index.excludedSiblings))
})

// v17.1 gives the mastery cells a wave requirement and a max cover, the gems cell fields; the gems
// cells are still the ones without the mastery cells' stopCostIncreaseAtLevel.
test('mastery cells with a wave requirement do not take the gems role', async (t) => {
  const { index, stderr } = await indexVariant(t, 'MasteryCellWaveReq')
  assert.deepEqual(index.roles, BASELINE_ROLES)
  assert.equal(stderr, '')
})

test('hero role matched by no class: error', async (t) => {
  const stderr = await indexRefusal(t, 'NoHero')
  assert.match(stderr, /error: Role 'hero' matches no class \(fields: heroName, synergyHero1, listMilestoneUpgrades\)/)
})

test('a non-hero role matched by no class is written as null, with a note on stderr', async (t) => {
  const { index, stderr } = await indexVariant(t, 'NoSynergyCell')
  assert.deepEqual(index.roles, { ...BASELINE_ROLES, synergyCell: null })
  assert.match(stderr, /^note: role 'synergyCell' matches no class \(fields: synergyNum, rankReq\); written as null\.$/m)
})

test('without a combat style cell the combatStyle enum comes from heroData', async (t) => {
  const { index, stderr } = await indexVariant(t, 'NoStyleCell')
  assert.deepEqual(index.roles, { ...BASELINE_ROLES, combatStyleCell: null })
  assert.equal(index.enums.combatStyle.type, 'FxStyle')
  assert.deepEqual(index.enums.combatStyle.members, [
    { name: 'Balanced', value: 0 },
    { name: 'Fighter', value: 1 },
  ])
  assert.match(stderr, /note: role 'combatStyleCell' matches no class/)
  assert.match(stderr, /note: role 'combatStyleCell' is unresolved; the combatStyle enum is derived from heroData\.combatStyle\./)
})

test('a nested class repeating the role fields is not a second match', async (t) => {
  const { index, stderr } = await indexVariant(t, 'NestedLookalike')
  assert.deepEqual(index.roles, BASELINE_ROLES)
  assert.equal(stderr, '')
})

test('two called methods of the amount shape: error listing both with their call counts', async (t) => {
  const stderr = await indexRefusal(t, 'TwoCalled')
  assert.match(stderr, /error: Amount method 'synergy' static Int32 \(FxHero, FxUpgrade, System\.Int32\): 2 candidates are called/)
  assert.match(stderr, /FxAmounts::RealSynergy\(FxHero,FxUpgrade,System\.Int32\) \(1 call sites\)/)
  assert.match(stderr, /FxAmounts::DecoySynergy\(FxHero,FxUpgrade,System\.Int32\) \(1 call sites\)/)
})

test('no called method of the amount shape: error listing the candidates with zero calls', async (t) => {
  const stderr = await indexRefusal(t, 'NoneCalled')
  assert.match(stderr, /error: Amount method 'synergy' static Int32 \(FxHero, FxUpgrade, System\.Int32\): none of the candidates is called/)
  assert.match(stderr, /FxAmounts::RealSynergy\(FxHero,FxUpgrade,System\.Int32\) \(0 call sites\)/)
  assert.match(stderr, /FxAmounts::DecoySynergy\(FxHero,FxUpgrade,System\.Int32\) \(0 call sites\)/)
})

test('no method of the amount shape at all: error says so', async (t) => {
  const stderr = await indexRefusal(t, 'NoMilestone')
  assert.match(stderr, /error: Amount method 'milestone' static Int32 \(FxUpgrade, System\.Int32, FxHero\): no method has this shape/)
})

test('an unused clone that only calls itself does not count as called', async (t) => {
  // If self-calls counted, the clone would look called and the index would fail with 2 candidates.
  const { index, stderr } = await indexVariant(t, 'RecursiveDecoy')
  assert.equal(index.amountMethods.synergy.name, 'RealSynergy')
  assert.equal(index.amountMethods.synergy.callSites, 1)
  assert.equal(stderr, '')
})
