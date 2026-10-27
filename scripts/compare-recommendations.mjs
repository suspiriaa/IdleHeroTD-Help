// `npm run analysis:compare`: runs the real recommendation engine (src/lib/team-builder.ts) on two
// game-data files and writes a markdown report: data differences (amounts, added/removed entries,
// hero stats, levels, ranks; see scripts/pipeline/diff-report.mjs), which scenarios of the fixed
// matrix (SCENARIO_MATRIX) changed their recommended preset or score, and the energy test cases.
// Used twice per game update: shipped data -> corrected extractor (effect of the extractor fixes),
// then old build -> new build (the game's own balance changes).
//
// The engine needs `combatStyleUnlockRanks`. A dataset without it is refused, unless the CLI gets
// `--unlocks <combat-style-unlocks.json>`: that table is then injected into the datasets that lack
// one (an existing table is never replaced).
//
// Exit codes: 0 report written, 1 failed (unreadable input, refused dataset), 2 bad arguments.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual, parseArgs as parseNodeArgs } from 'node:util'
import { SCENARIO_MATRIX, loadEngine, pickRecommendation } from './lib/load-engine.mjs'
import { diffGameData, formatDiff } from './pipeline/diff-report.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const TEST_CASES_PATH = path.join(ROOT, 'analysis', 'energy-test-cases.json')

const SCORE_DECIMALS = 2
const REQUIRED_OPTIONS = ['before', 'after', 'title', 'out']
const USAGE =
  'Usage: node scripts/compare-recommendations.mjs --before <A.json> --after <B.json> --title "<title>" --out <report.md> [--unlocks <combat-style-unlocks.json>]'

// ---- engine runs ----

/**
 * Runs every scenario on both datasets. `changed` is true when the target synergy, the preset
 * or the total score differs.
 * @param {{ selectBestRecommendation: Function }} engine
 * @param {object} before game data, with combatStyleUnlockRanks
 * @param {object} after game data, with combatStyleUnlockRanks
 * @param {Array<{ rank: number, effect: string, milestone: number, cap: number }>} scenarios
 */
export function compareDatasets(engine, before, after, scenarios) {
  const recommend = (dataset, { rank, effect, milestone, cap }) =>
    pickRecommendation(engine.selectBestRecommendation(dataset, rank, effect, milestone, cap))

  return scenarios.map((scenario) => {
    const beforePick = recommend(before, scenario)
    const afterPick = recommend(after, scenario)
    return { scenario, before: beforePick, after: afterPick, changed: !isDeepStrictEqual(beforePick, afterPick) }
  })
}

/**
 * Scores each test case's preset on both datasets with the case's own rank, effect and milestone.
 * The hero rank cap is the case's `cap` when it has one, its `rank` otherwise.
 * @param {{ analyzePreset: Function }} engine
 * @param {object} before game data, with combatStyleUnlockRanks
 * @param {object} after game data, with combatStyleUnlockRanks
 * @param {Array<{ id: string, rank: number, effect: string, milestone: number, cap?: number, presetEntries: Array<{ heroId: string, count: number }> }>} cases
 */
export function compareTestCases(engine, before, after, cases) {
  const score = (dataset, testCase) => {
    const analysis = engine.analyzePreset(
      dataset,
      testCase.presetEntries,
      testCase.rank,
      testCase.effect,
      testCase.milestone,
      testCase.cap ?? testCase.rank,
    )
    return { score: analysis?.totalScore ?? null }
  }

  return cases.map((testCase) => ({ id: testCase.id, before: score(before, testCase), after: score(after, testCase) }))
}

export function summaryLine(results) {
  return `${results.filter((result) => result.changed).length} of ${results.length} scenarios changed`
}

// ---- report ----

const formatScore = (score) => (score === null ? 'none' : score.toFixed(SCORE_DECIMALS))

const formatPick = (pick) =>
  pick.targetSynergyId === null ? 'none' : `\`${pick.targetSynergyId}\` (${formatScore(pick.totalScore)})`

// Windows and POSIX separators both count: the report must not print the directories of its inputs.
const fileName = (file) => file.split(/[\\/]/).pop()

// formatDiff opens with a top-level heading of its own; inside the report it sits one level lower.
const demoteHeadings = (markdown) => markdown.replace(/^(#{1,5}) /gm, '#$1 ')

function describeSource(source) {
  const parts = [source?.label && `label: ${source.label}`, source?.buildGuid && `buildGuid: ${source.buildGuid}`]
  const present = parts.filter(Boolean)
  return present.length > 0 ? ` (${present.join(', ')})` : ''
}

function inputLine({ role, file, source, unlocksInjected }) {
  const injected = unlocksInjected ? '; combatStyleUnlockRanks injected from the --unlocks file' : ''
  return `- ${role}: \`${fileName(file)}\`${describeSource(source)}${injected}`
}

function scenarioRow({ scenario, before, after }) {
  const presetChanged = isDeepStrictEqual(before.presetEntries, after.presetEntries) ? 'no' : 'yes'
  return `| ${scenario.rank} | ${scenario.effect} | ${scenario.milestone} | ${scenario.cap} | ${formatPick(before)} | ${formatPick(after)} | ${presetChanged} |`
}

function scenarioSection(scenarios) {
  const summary = ['## Recommendation changes', '', summaryLine(scenarios)]
  const changed = scenarios.filter((result) => result.changed)
  if (changed.length === 0) return summary.join('\n')

  return [
    ...summary,
    '',
    '| Rank | Effect | Milestone | Cap | Before | After | Preset changed |',
    '| --- | --- | --- | --- | --- | --- | --- |',
    ...changed.map(scenarioRow),
  ].join('\n')
}

function testCaseSection(testCases) {
  if (testCases.length === 0) return '## Test cases\n\nNo test cases.'

  const rows = testCases.map((result) => `| ${result.id} | ${formatScore(result.before.score)} | ${formatScore(result.after.score)} |`)
  return ['## Test cases', '', '| Case | Before | After |', '| --- | --- | --- |', ...rows].join('\n')
}

/**
 * @param {object} report
 * @param {string} report.title
 * @param {Array<{ role: string, file: string, source?: object, unlocksInjected: boolean }>} report.inputs
 * @param {import('./pipeline/diff-report.mjs').DiffReport} report.diff
 * @param {ReturnType<typeof compareDatasets>} report.scenarios
 * @param {ReturnType<typeof compareTestCases>} report.testCases
 * @param {string} report.testCasesFile
 * @returns {string} markdown
 */
export function formatReport({ title, inputs, diff, scenarios, testCases, testCasesFile }) {
  const testCaseLine = `- Test cases: \`${testCasesFile}\`; each is scored with its own rank, effect and milestone, and the hero rank cap is the case's cap, or its rank when it has none`
  const sections = [
    `# ${title}`,
    ['## Inputs', '', ...inputs.map(inputLine), testCaseLine].join('\n'),
    demoteHeadings(formatDiff(diff, 'Data differences')).trimEnd(),
    scenarioSection(scenarios),
    testCaseSection(testCases),
  ]

  return `${sections.join('\n\n')}\n`
}

// ---- inputs ----

function readJson(file, label) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`Cannot read ${label} ${file}: ${error.message}`)
  }
}

/**
 * `{ style: rankReq }` from a combat-style-unlocks.json file.
 * @param {string} file
 * @returns {Record<string, number>}
 */
export function readUnlockRanks(file) {
  const parsed = readJson(file, 'combat style unlocks')
  if (!Array.isArray(parsed?.unlocks)) throw new Error(`${file} has no "unlocks" array`)

  return Object.fromEntries(
    parsed.unlocks.map((unlock) => {
      if (typeof unlock?.style !== 'string' || !Number.isFinite(unlock.rankReq)) {
        throw new Error(`${file}: every unlock needs a style name and a numeric rankReq`)
      }
      return [unlock.style, unlock.rankReq]
    }),
  )
}

/**
 * The dataset as the engine needs it. A table the dataset already has is kept; otherwise the given
 * one is injected (into a copy), and without one the dataset is refused.
 * @param {object} dataset
 * @param {Record<string, number> | null} unlockRanks
 * @param {string} name used in error messages
 * @returns {{ dataset: object, unlocksInjected: boolean }}
 */
export function prepareDataset(dataset, unlockRanks, name) {
  if (!Array.isArray(dataset?.heroes) || !Array.isArray(dataset?.synergies)) {
    throw new Error(`${name} is not a game data file (it has no heroes and synergies lists)`)
  }
  if (dataset.combatStyleUnlockRanks != null) return { dataset, unlocksInjected: false }
  if (!unlockRanks) {
    throw new Error(`${name} has no combatStyleUnlockRanks; pass --unlocks <combat-style-unlocks.json> to supply the table`)
  }
  return { dataset: { ...dataset, combatStyleUnlockRanks: unlockRanks }, unlocksInjected: true }
}

// ---- output ----

// Temp file next to the target, then rename: readers see the old or the new file, never half of one.
function writeFileAtomically(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tempFile = `${file}.tmp-${process.pid}`
  try {
    fs.writeFileSync(tempFile, text)
    fs.renameSync(tempFile, file)
  } catch (error) {
    fs.rmSync(tempFile, { force: true })
    throw error
  }
}

// ---- entry point ----

/**
 * @param {object} options
 * @param {string} options.before game data file the recommendations are compared from
 * @param {string} options.after game data file they are compared to
 * @param {string} options.title report title
 * @param {string} options.out report file; its directory is created when missing
 * @param {string} [options.unlocks] combat-style-unlocks.json, for datasets without combatStyleUnlockRanks
 * @param {Array<{ rank: number, effect: string, milestone: number, cap: number }>} [options.scenarios] defaults to SCENARIO_MATRIX
 * @returns {Promise<{ outFile: string, summary: string }>}
 */
export async function runComparison({ before, after, title, out, unlocks, scenarios = SCENARIO_MATRIX }) {
  // Everything that can fail on input comes before the (slow) engine run and before anything is written.
  const beforeData = readJson(before, 'game data')
  const afterData = readJson(after, 'game data')
  const unlockRanks = unlocks ? readUnlockRanks(unlocks) : null
  const testCases = readJson(TEST_CASES_PATH, 'test cases')
  const preparedBefore = prepareDataset(beforeData, unlockRanks, before)
  const preparedAfter = prepareDataset(afterData, unlockRanks, after)

  const engine = await loadEngine()
  const scenarioResults = compareDatasets(engine, preparedBefore.dataset, preparedAfter.dataset, scenarios)
  const testCaseResults = compareTestCases(engine, preparedBefore.dataset, preparedAfter.dataset, testCases)

  const report = formatReport({
    title,
    inputs: [
      { role: 'Before', file: before, source: beforeData.source, unlocksInjected: preparedBefore.unlocksInjected },
      { role: 'After', file: after, source: afterData.source, unlocksInjected: preparedAfter.unlocksInjected },
    ],
    diff: diffGameData(beforeData, afterData),
    scenarios: scenarioResults,
    testCases: testCaseResults,
    testCasesFile: fileName(TEST_CASES_PATH),
  })

  const outFile = path.resolve(out)
  writeFileAtomically(outFile, report)
  return { outFile, summary: summaryLine(scenarioResults) }
}

// ---- CLI ----

/**
 * @param {string[]} argv
 * @returns {{ before: string, after: string, title: string, out: string, unlocks: string | undefined }}
 * @throws {Error} on an unknown option, a stray argument or a missing required option
 */
export function parseArgs(argv) {
  const { values } = parseNodeArgs({
    args: argv,
    options: {
      before: { type: 'string' },
      after: { type: 'string' },
      title: { type: 'string' },
      out: { type: 'string' },
      unlocks: { type: 'string' },
    },
    allowPositionals: false,
    strict: true,
  })

  const missing = REQUIRED_OPTIONS.filter((name) => !values[name])
  if (missing.length > 0) throw new Error(`Missing ${missing.map((name) => `--${name}`).join(', ')}`)

  return { before: values.before, after: values.after, title: values.title, out: values.out, unlocks: values.unlocks }
}

async function main(argv) {
  let options
  try {
    options = parseArgs(argv)
  } catch (error) {
    console.error(`${error.message}\n${USAGE}`)
    process.exitCode = 2
    return
  }

  const { outFile, summary } = await runComparison(options)
  console.log(`Report: ${outFile}`)
  console.log(summary)
}

// Node resolves the main module through symlinks and junctions, so compare real paths.
function isMainModule() {
  const entry = process.argv[1]
  if (!entry) return false
  return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url))
}

if (isMainModule()) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`analysis:compare error: ${error.message}`)
    process.exitCode = 1
  })
}
