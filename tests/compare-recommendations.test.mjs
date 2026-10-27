// scripts/compare-recommendations.mjs runs the real recommendation engine on two datasets and
// reports what changed. The engine tests use forensics/baselines/game-data.A.json (plus the unlock
// table from forensics/combat-style-unlocks.json, which A lacks) and skip without them; everything
// the tests write goes to temp dirs. The full 120-scenario run takes ~14 s per dataset, so only the
// identical-datasets test runs it; the other engine tests use a few scenarios.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { SCENARIO_MATRIX, loadEngine } from '../scripts/lib/load-engine.mjs'
import {
  compareDatasets,
  compareTestCases,
  formatReport,
  parseArgs,
  prepareDataset,
  readUnlockRanks,
  runComparison,
  summaryLine,
} from '../scripts/compare-recommendations.mjs'
import { diffGameData } from '../scripts/pipeline/diff-report.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'

const execFileAsync = promisify(execFile)

const SCRIPT = path.join(ROOT, 'scripts', 'compare-recommendations.mjs')
const DATA_A = path.join(ROOT, 'forensics', 'baselines', 'game-data.A.json')
const STYLE_UNLOCKS = path.join(ROOT, 'forensics', 'combat-style-unlocks.json')
const TEST_CASES = path.join(ROOT, 'analysis', 'energy-test-cases.json')
const hasInputs = fs.existsSync(DATA_A) && fs.existsSync(STYLE_UNLOCKS)
const engineOptions = skipUnless(hasInputs ? true : null, 'requires forensics/baselines and combat-style-unlocks.json')

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const datasetA = () => ({ ...readJson(DATA_A), combatStyleUnlockRanks: readUnlockRanks(STYLE_UNLOCKS) })

// A copy of the dataset in which every synergy picked by `isScaled` has its baseAmount multiplied.
const scaleAmounts = (dataset, isScaled, factor) => ({
  ...dataset,
  synergies: dataset.synergies.map((synergy) =>
    isScaled(synergy) && synergy.baseAmount !== null
      ? { ...synergy, baseAmount: synergy.baseAmount * factor }
      : synergy,
  ),
})

function makeTempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-compare-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function writeJson(dir, name, value) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, JSON.stringify(value))
  return file
}

async function runCli(args) {
  try {
    const { stdout, stderr } = await execFileAsync(process.execPath, [SCRIPT, ...args])
    return { code: 0, stdout, stderr }
  } catch (error) {
    return { code: error.code, stdout: error.stdout ?? '', stderr: error.stderr ?? '' }
  }
}

// ---- engine runs ----

test('identical datasets yield no changed scenarios', { ...engineOptions }, async () => {
  const engine = await loadEngine()
  const A = datasetA()

  const results = compareDatasets(engine, A, A, SCENARIO_MATRIX)

  assert.deepEqual(
    results.map((result) => result.scenario),
    SCENARIO_MATRIX,
    'one result per scenario, in matrix order',
  )
  assert.equal(results.length, 120)
  assert.ok(results.every((result) => result.changed === false))
  assert.ok(results.some((result) => result.before.targetSynergyId !== null), 'the engine recommended something')
  assert.equal(summaryLine(results), '0 of 120 scenarios changed')
})

test('a changed amount is reported', { ...engineOptions }, async () => {
  const engine = await loadEngine()
  const A = datasetA()
  const scenarios = [
    { rank: 1500, effect: 'energy', milestone: 2500, cap: 1500 },
    { rank: 1500, effect: 'dps', milestone: 2500, cap: 1500 },
  ]
  const [baseline] = compareDatasets(engine, A, A, scenarios)
  const targetId = baseline.before.targetSynergyId
  assert.ok(targetId, 'the first scenario has a target synergy to modify')

  const boosted = scaleAmounts(A, (synergy) => synergy.id === targetId, 10)
  const results = compareDatasets(engine, A, boosted, scenarios)

  assert.equal(results[0].changed, true)
  assert.notEqual(results[0].after.totalScore, results[0].before.totalScore)
  assert.deepEqual(results[0].before, baseline.before, 'the before side is the unmodified dataset')
})

test('test cases are scored with the case rank, effect and milestone', { ...engineOptions }, async () => {
  const engine = await loadEngine()
  const A = datasetA()
  const cases = readJson(TEST_CASES)

  const same = compareTestCases(engine, A, A, cases)
  const boosted = compareTestCases(engine, A, scaleAmounts(A, (synergy) => synergy.tags.includes('energy'), 10), cases)

  assert.deepEqual(
    same.map((result) => result.id),
    cases.map((testCase) => testCase.id),
  )
  for (const result of same) {
    assert.equal(typeof result.before.score, 'number')
    assert.equal(result.after.score, result.before.score)
  }
  assert.ok(boosted.some((result) => result.after.score !== result.before.score))
})

test('a test case uses its own hero rank cap when it has one, its rank otherwise', { ...engineOptions }, async () => {
  const engine = await loadEngine()
  const A = datasetA()
  const [base] = readJson(TEST_CASES)
  const uncapped = { ...base, id: 'uncapped', rank: 1500 }
  const capped = { ...base, id: 'capped', rank: 1500, cap: 1 }

  const [uncappedResult, cappedResult] = compareTestCases(engine, A, A, [uncapped, capped])
  const direct = (cap) =>
    engine.analyzePreset(A, base.presetEntries, 1500, base.effect, base.milestone, cap).totalScore

  assert.equal(uncappedResult.before.score, direct(1500), 'no cap: the rank is the cap')
  assert.equal(cappedResult.before.score, direct(1), 'explicit cap wins')
  assert.notEqual(cappedResult.before.score, uncappedResult.before.score)
})

// ---- dataset preparation ----

test('a dataset without combatStyleUnlockRanks is refused unless a table is given', () => {
  assert.throws(
    () => prepareDataset({ heroes: [], synergies: [] }, null, 'A.json'),
    /A\.json.*combatStyleUnlockRanks.*--unlocks/s,
  )
})

test('the unlock table is injected only into a dataset that lacks one', () => {
  const unlocks = { balanced: 0, skiller: 5 }
  const lacking = { heroes: [], synergies: [] }
  const own = { heroes: [], synergies: [], combatStyleUnlockRanks: { balanced: 0, goldFarmer: 10 } }

  const injected = prepareDataset(lacking, unlocks, 'A.json')
  const kept = prepareDataset(own, unlocks, 'B.json')

  assert.deepEqual(injected.dataset.combatStyleUnlockRanks, unlocks)
  assert.equal(injected.unlocksInjected, true)
  assert.equal(lacking.combatStyleUnlockRanks, undefined, 'the input is not mutated')
  assert.deepEqual(kept.dataset.combatStyleUnlockRanks, { balanced: 0, goldFarmer: 10 })
  assert.equal(kept.unlocksInjected, false)
})

test('readUnlockRanks maps style to rankReq and rejects other shapes', (t) => {
  const dir = makeTempDir(t)
  const good = writeJson(dir, 'good.json', {
    unlocks: [
      { styleIndex: 0, style: 'balanced', rankReq: 0 },
      { styleIndex: 3, style: 'skiller', rankReq: 5 },
    ],
  })
  const noList = writeJson(dir, 'no-list.json', { source: 'x' })
  const badEntry = writeJson(dir, 'bad-entry.json', { unlocks: [{ style: 'balanced', rankReq: 'zero' }] })

  assert.deepEqual(readUnlockRanks(good), { balanced: 0, skiller: 5 })
  assert.throws(() => readUnlockRanks(noList), /no-list\.json.*unlocks/s)
  assert.throws(() => readUnlockRanks(badEntry), /bad-entry\.json/)
  assert.throws(() => readUnlockRanks(path.join(dir, 'missing.json')), /Cannot read/)
})

// ---- report text ----

const pick = (targetSynergyId, totalScore, heroId = 'archer') => ({
  targetSynergyId,
  presetEntries: [{ heroId, count: 10 }],
  totalScore,
})

const NO_PICK = { targetSynergyId: null, presetEntries: null, totalScore: null }

// A diff report with every section empty, in the shape diffGameData returns.
const NO_DIFFERENCES = diffGameData({ heroes: [], synergies: [] }, { heroes: [], synergies: [] })

const REPORT_SCENARIOS = [
  { scenario: { rank: 1, effect: 'dps', milestone: 500, cap: 1500 }, before: pick('s::a+b', 10.5), after: pick('s::a+b', 10.5), changed: false },
  { scenario: { rank: 250, effect: 'energy', milestone: 2500, cap: 1500 }, before: pick('s::a+b', 12.3456), after: pick('t::c', 15, 'knight'), changed: true },
  { scenario: { rank: 1500, effect: 'gold', milestone: 7500, cap: 1500 }, before: pick('u::d', 100), after: pick('u::d', 101.999), changed: true },
  { scenario: { rank: 1500, effect: 'exp', milestone: 7500, cap: 1500 }, before: NO_PICK, after: pick('v::e', 3), changed: true },
]

const buildReport = () =>
  formatReport({
    title: 'Old build to new build',
    inputs: [
      { role: 'Before', file: 'C:\\somewhere\\private\\A.json', source: { label: 'old build', buildGuid: 'abc123' }, unlocksInjected: true },
      { role: 'After', file: 'B.json', source: {}, unlocksInjected: false },
    ],
    diff: {
      ...NO_DIFFERENCES,
      amountChanges: [{ kind: 'synergy', effectName: 'energyIncome_global', position: 1, members: ['a', 'b'], before: 3, after: 30 }],
    },
    scenarios: REPORT_SCENARIOS,
    testCases: [
      { id: 'case-one', before: { score: 1.2345 }, after: { score: 2 } },
      { id: 'case-two', before: { score: 5 }, after: { score: null } },
    ],
    testCasesFile: 'energy-test-cases.json',
  })

test('the report has its sections in order', () => {
  const report = buildReport()
  const positions = ['# Old build to new build', '## Inputs', '## Data differences', '## Recommendation changes', '## Test cases'].map(
    (heading) => report.indexOf(heading),
  )

  assert.ok(positions.every((position) => position >= 0), `all sections present: ${positions}`)
  assert.deepEqual(positions, [...positions].sort((left, right) => left - right))
  assert.equal(positions[0], 0, 'the title opens the report')
  assert.ok(report.endsWith('\n'))
})

test('the report names the inputs by file name and build identity', () => {
  const report = buildReport()

  assert.match(report, /Before: `A\.json`.*old build.*abc123/)
  assert.match(report, /After: `B\.json`/)
  assert.doesNotMatch(report, /somewhere/, 'directories are not printed')
  assert.match(report, /combatStyleUnlockRanks.*injected/i)
  assert.match(report, /hero rank cap.*case.*cap.*rank/i)
})

test('the report embeds the amount diff under its own heading level', () => {
  const report = buildReport()

  assert.match(report, /^## Data differences$/m)
  assert.match(report, /^### Amount changes \(1\)$/m)
  assert.match(report, /synergy:energyIncome_global#1 \| 3 → 30/)
  assert.equal(report.match(/^# /gm).length, 1, 'only the title is a top-level heading')
})

test('the report lists changed scenarios only, rounded to 2 decimals, in matrix order', () => {
  const report = buildReport()

  assert.match(report, /^3 of 4 scenarios changed$/m)
  const rows = report.split('\n').filter((line) => /^\| \d+ \| /.test(line) && line.includes('`'))
  assert.deepEqual(rows, [
    '| 250 | energy | 2500 | 1500 | `s::a+b` (12.35) | `t::c` (15.00) | yes |',
    '| 1500 | gold | 7500 | 1500 | `u::d` (100.00) | `u::d` (102.00) | no |',
    '| 1500 | exp | 7500 | 1500 | none | `v::e` (3.00) | yes |',
  ])
})

test('the report omits the scenario table when nothing changed', () => {
  const report = formatReport({
    title: 'Same',
    inputs: [],
    diff: NO_DIFFERENCES,
    scenarios: REPORT_SCENARIOS.slice(0, 1),
    testCases: [],
    testCasesFile: 'energy-test-cases.json',
  })

  assert.match(report, /^0 of 1 scenarios changed$/m)
  assert.doesNotMatch(report, /Preset changed/)
})

test('the report lists the test case scores before and after', () => {
  const report = buildReport()

  assert.match(report, /^\| case-one \| 1\.23 \| 2\.00 \|$/m)
  assert.match(report, /^\| case-two \| 5\.00 \| none \|$/m)
})

// ---- command line ----

const CLI_ARGS = ['--before', 'a.json', '--after', 'b.json', '--title', 'T', '--out', 'r.md']

test('parseArgs reads the options and treats --unlocks as optional', () => {
  assert.deepEqual(parseArgs(CLI_ARGS), { before: 'a.json', after: 'b.json', title: 'T', out: 'r.md', unlocks: undefined })
  assert.equal(parseArgs([...CLI_ARGS, '--unlocks', 'u.json']).unlocks, 'u.json')
})

test('parseArgs rejects a missing option, an unknown option and stray arguments', () => {
  assert.throws(() => parseArgs(CLI_ARGS.slice(0, 6)), /--out/)
  assert.throws(() => parseArgs([...CLI_ARGS, '--nope']), /nope/)
  assert.throws(() => parseArgs([...CLI_ARGS, 'stray']), /stray/)
  assert.throws(() => parseArgs([...CLI_ARGS.slice(0, 7), '']), /--out/)
  assert.throws(() => parseArgs(['--before']), /before/)
})

test('the CLI exits 2 with the usage on bad arguments', async () => {
  const result = await runCli(['--before', 'a.json'])

  assert.equal(result.code, 2, result.stdout + result.stderr)
  assert.match(result.stderr, /Usage: node scripts\/compare-recommendations\.mjs/)
})

test('the CLI exits 1 and writes nothing when an input is unreadable', async (t) => {
  const dir = makeTempDir(t)
  const out = path.join(dir, 'reports', 'r.md')

  const result = await runCli(['--before', path.join(dir, 'missing.json'), '--after', path.join(dir, 'missing.json'), '--title', 'T', '--out', out])

  assert.equal(result.code, 1, result.stdout + result.stderr)
  assert.match(result.stderr, /Cannot read/)
  assert.equal(fs.existsSync(path.dirname(out)), false, 'no output directory is created on failure')
})

// ---- whole run ----

test('runComparison writes the report atomically, creating the output directory', { ...engineOptions }, async (t) => {
  const dir = makeTempDir(t)
  const A = datasetA()
  const scenarios = [{ rank: 1500, effect: 'energy', milestone: 2500, cap: 1500 }]
  const [{ before }] = compareDatasets(await loadEngine(), A, A, scenarios)
  const boosted = scaleAmounts(A, (synergy) => synergy.id === before.targetSynergyId, 10)
  const { combatStyleUnlockRanks: _ignored, ...withoutTable } = boosted
  const beforeFile = writeJson(dir, 'before.json', readJson(DATA_A))
  const afterFile = writeJson(dir, 'after.json', withoutTable)
  const outFile = path.join(dir, 'nested', 'reports', 'report.md')

  const result = await runComparison({
    before: beforeFile,
    after: afterFile,
    title: 'Test run',
    out: outFile,
    unlocks: STYLE_UNLOCKS,
    scenarios,
  })

  const report = fs.readFileSync(outFile, 'utf8')
  assert.equal(result.outFile, outFile)
  assert.equal(result.summary, '1 of 1 scenarios changed')
  assert.match(report, /^# Test run$/m)
  assert.match(report, /^1 of 1 scenarios changed$/m)
  assert.match(report, /^## Data differences$/m)
  assert.match(report, /^## Test cases$/m)
  assert.match(report, /combatStyleUnlockRanks.*injected/i)
  assert.deepEqual(fs.readdirSync(path.dirname(outFile)), ['report.md'], 'no temp file is left behind')
})

test('runComparison refuses a dataset without an unlock table when none is given', { ...engineOptions }, async (t) => {
  const dir = makeTempDir(t)
  const file = writeJson(dir, 'A.json', readJson(DATA_A))
  const out = path.join(dir, 'out', 'report.md')

  await assert.rejects(
    runComparison({ before: file, after: file, title: 'T', out, scenarios: [] }),
    /combatStyleUnlockRanks.*--unlocks/s,
  )
  assert.equal(fs.existsSync(path.dirname(out)), false)
})
