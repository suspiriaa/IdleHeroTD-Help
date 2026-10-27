// `npm run game:sync`: rebuilds src/data/game-data.json from the installed game, and only replaces it
// when every check passes. Order: locate -> snapshot -> `GameIl index` -> master data (Python) ->
// `GameIl amounts` -> buildGameData -> validateGameData -> diff report -> atomic write.
// `--legacy` rebuilds the March-2026 dataset from the legacy forensics files instead (no snapshot,
// no Python step) so it can be compared with the current one.
//
// Any failing step stops the run with status 'failed': outFile is never touched and no temp file is
// left behind. The game, Steam and the registry are only ever read.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MissingAmountError, buildGameData } from './pipeline/build-game-data.mjs'
import { diffGameData, formatDiff } from './pipeline/diff-report.mjs'
import { DATA_DIR_NAME, GAME_DIR_ENV, findGameDataDir } from './pipeline/locate-game.mjs'
import { createSnapshot } from './pipeline/snapshot.mjs'
import { runGameIl, runPython } from './pipeline/tools.mjs'
import { validateGameData } from './pipeline/validate.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const EXTRACTOR_SCRIPT = path.join(ROOT, 'scripts', 'extract-master-data.py')
const WORK_ROOT = path.join(ROOT, 'forensics', 'work')
const REPORTS_DIR = path.join(ROOT, 'forensics', 'reports')

const MANIFEST_NAME = 'manifest.json'
const ASSEMBLY_RELATIVE_PATH = [DATA_DIR_NAME, 'Managed', 'Assembly-CSharp.dll']
// The build guid names the work folder and the report, so it must be safe as a file name.
const SAFE_BUILD_GUID = /^[A-Za-z0-9_-]+$/

// The dataset built from the legacy forensics files is not a Steam build; this is its identity.
const LEGACY_SOURCE = { buildGuid: 'legacy-2026-03', steamBuildId: null, label: 'legacy (2026-03)' }
const LEGACY_FILES = {
  assembly: path.join(ROOT, 'forensics', 'Assembly-CSharp.dll'),
  master: path.join(ROOT, 'forensics', 'master-game-data.json'),
  unlocks: path.join(ROOT, 'forensics', 'combat-style-unlocks.json'),
}
const LEGACY_OUT_FILE = path.join(ROOT, 'forensics', 'baselines', 'game-data.B.json')

const USAGE = 'Usage: node scripts/game-sync.mjs [--legacy]'

// ---- files ----

function readJson(file, label) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'))
  } catch (error) {
    throw new Error(`Cannot read ${label} ${file}: ${error.message}`)
  }
}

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

// Intermediate outputs live in workDir. Old ones are removed first so a stale file can never be
// mistaken for the output of this run (`GameIl` writes its --out only on success).
function prepareWorkDir(workDir) {
  fs.mkdirSync(workDir, { recursive: true })
  const files = {
    index: path.join(workDir, 'index.json'),
    master: path.join(workDir, 'master.json'),
    amounts: path.join(workDir, 'amounts.json'),
  }
  for (const file of Object.values(files)) fs.rmSync(file, { force: true })
  return files
}

// ---- build identity and assembly ----

function readSnapshotManifest(snapshotDir) {
  const dir = path.resolve(snapshotDir)
  const manifest = readJson(path.join(dir, MANIFEST_NAME), 'snapshot manifest')
  if (typeof manifest.buildGuid !== 'string' || !SAFE_BUILD_GUID.test(manifest.buildGuid)) {
    throw new Error(`Snapshot ${dir}: ${MANIFEST_NAME} has no usable buildGuid`)
  }
  return { dir, buildGuid: manifest.buildGuid, steamBuildId: manifest.steamBuildId ?? null }
}

async function snapshotInstalledGame({ envDir, snapshotsRoot }) {
  // Without envDir the locator falls back to IDLEHERO_GAME_DIR and then to the Steam libraries.
  const { dataDir, appManifestPath } = findGameDataDir(envDir === undefined ? {} : { envDir })
  return createSnapshot(dataDir, appManifestPath, snapshotsRoot)
}

// Where the build comes from: the legacy files, a given snapshot, or the installed game (snapshotted).
async function resolveBuild(options) {
  if (options.legacy) {
    return { ...LEGACY_SOURCE, assembly: options.legacy.assembly, snapshotDir: null }
  }
  const snapshot = options.snapshotDir ? readSnapshotManifest(options.snapshotDir) : await snapshotInstalledGame(options)
  return {
    buildGuid: snapshot.buildGuid,
    steamBuildId: snapshot.steamBuildId ?? null,
    assembly: path.join(snapshot.dir, ...ASSEMBLY_RELATIVE_PATH),
    snapshotDir: snapshot.dir,
  }
}

// ---- pipeline steps ----

// Legacy master data has no combat style table; it sits in its own file. Copied into workDir so the
// legacy forensics files stay untouched and `amounts` reads the same master as the build.
function prepareLegacyMaster(legacy, masterFile) {
  const master = readJson(legacy.master, 'legacy master data')
  const { unlocks } = readJson(legacy.unlocks, 'legacy combat style unlocks')
  if (!Array.isArray(unlocks)) throw new Error(`${legacy.unlocks} has no "unlocks" array`)
  const withUnlocks = { ...master, combatStyleUnlocks: unlocks }
  fs.writeFileSync(masterFile, JSON.stringify(withUnlocks))
  return withUnlocks
}

async function extractMaster(options, build, files) {
  if (options.legacy) return prepareLegacyMaster(options.legacy, files.master)
  await runPython(EXTRACTOR_SCRIPT, ['--snapshot', build.snapshotDir, '--index', files.index, '--out', files.master])
  return readJson(files.master, 'master data')
}

async function computeAmounts(options, build, files) {
  await runGameIl([
    'amounts',
    '--assembly', build.assembly,
    '--index', files.index,
    '--master', files.master,
    '--neutral', options.neutralContextPath,
    '--out', files.amounts,
  ])
  return readJson(files.amounts, 'amounts')
}

/**
 * The label for a build's data. The expectations' label names the reviewed build, so it is only
 * stamped on that build's data; any other build (an update not reviewed yet) gets none.
 * @param {{ buildGuid: string }} build
 * @param {{ buildGuid?: string, label?: string | null } | null} expectations
 * @returns {string | null}
 */
export function labelFor(build, expectations) {
  return expectations?.buildGuid === build.buildGuid ? (expectations.label ?? null) : null
}

// Everything up to the built payload. Throws on the first failing step.
async function buildDataset(options, expectations) {
  const build = await resolveBuild(options)
  const files = prepareWorkDir(options.workDir ?? path.join(WORK_ROOT, build.buildGuid))

  await runGameIl(['index', '--assembly', build.assembly, '--out', files.index])
  const master = await extractMaster(options, build, files)
  const amounts = await computeAmounts(options, build, files)

  const source = {
    buildGuid: build.buildGuid,
    steamBuildId: build.steamBuildId,
    unityVersion: master.source?.unityVersion,
    label: options.legacy ? LEGACY_SOURCE.label : labelFor(build, expectations),
  }
  return buildGameData({ master, amounts, source })
}

// ---- diff report ----

function reportTitle({ buildGuid, label }) {
  return `Game data diff: ${label ? `${label} (${buildGuid})` : buildGuid}`
}

function formatReport(payload, previous, validationErrors) {
  const title = reportTitle(payload.source)
  const comparison = previous
    ? formatDiff(diffGameData(previous, payload), title)
    : `# ${title}\n\nNo previous data file to compare with.\n`
  if (validationErrors.length === 0) return comparison
  return `${comparison}\n## Validation errors (${validationErrors.length})\n\n${validationErrors.map((error) => `- ${error}`).join('\n')}\n`
}

function writeReport(reportsDir, payload, previous, validationErrors) {
  const reportFile = path.join(reportsDir, `game-data-diff-${payload.source.buildGuid}.md`)
  fs.mkdirSync(reportsDir, { recursive: true })
  fs.writeFileSync(reportFile, formatReport(payload, previous, validationErrors))
  return reportFile
}

// ---- entry point ----

function describeError(error) {
  if (error instanceof MissingAmountError) return error.cells.map((cell) => `No amount for used cell ${cell}`)
  return [error instanceof Error ? error.message : String(error)]
}

/**
 * @param {object} options
 * @param {string} options.outFile the dataset to replace; only touched when every check passes
 * @param {string} options.snapshotsRoot where game snapshots live (unused with snapshotDir or legacy)
 * @param {string} [options.workDir] intermediate outputs; defaults to forensics/work/<buildGuid>
 * @param {string} options.neutralContextPath the neutral context table for `GameIl amounts`
 * @param {string | null} options.expectationsPath the reviewed build's expectations, or null for none
 * @param {string} [options.envDir] game folder to use instead of IDLEHERO_GAME_DIR / the Steam libraries
 * @param {string} [options.snapshotDir] an existing snapshot to use; skips locating the game
 * @param {string} [options.reportsDir] where the diff report goes; defaults to forensics/reports
 * @param {{ assembly: string, master: string, unlocks: string }} [options.legacy] legacy mode inputs
 * @returns {Promise<{ status: 'written' | 'failed', outFile: string, reportFile: string | null, errors: string[] }>}
 */
export async function runGameSync(options) {
  const outFile = path.resolve(options.outFile)
  let reportFile = null
  try {
    // Cheap input checks first, so a bad file fails before any tool starts.
    const expectations = options.expectationsPath ? readJson(options.expectationsPath, 'expectations') : null
    const previous = fs.existsSync(outFile) ? readJson(outFile, 'existing data file') : null

    const payload = await buildDataset(options, expectations)
    const errors = validateGameData(payload, expectations ?? undefined)
    reportFile = writeReport(options.reportsDir ?? REPORTS_DIR, payload, previous, errors)
    if (errors.length > 0) return { status: 'failed', outFile, reportFile, errors }

    writeFileAtomically(outFile, `${JSON.stringify(payload, null, 2)}\n`)
    return { status: 'written', outFile, reportFile, errors: [] }
  } catch (error) {
    return { status: 'failed', outFile, reportFile, errors: describeError(error) }
  }
}

// ---- CLI ----

/**
 * The CLI's options. `workDir` is left out on purpose: it depends on the build guid, which is only
 * known after the game is located (runGameSync then uses forensics/work/<buildGuid>).
 * @param {{ legacy?: boolean, env?: Record<string, string | undefined> }} [settings]
 */
export function defaultOptions({ legacy = false, env = process.env } = {}) {
  const options = {
    outFile: path.join(ROOT, 'src', 'data', 'game-data.json'),
    snapshotsRoot: path.join(ROOT, 'forensics', 'snapshots'),
    neutralContextPath: path.join(ROOT, 'pipeline', 'neutral-context.json'),
    expectationsPath: path.join(ROOT, 'pipeline', 'expectations.json'),
    envDir: env[GAME_DIR_ENV] || undefined,
  }
  if (!legacy) return options
  return { ...options, outFile: LEGACY_OUT_FILE, expectationsPath: null, legacy: { ...LEGACY_FILES } }
}

function printSummary({ status, outFile, reportFile, errors }) {
  if (status === 'written') {
    console.log(`game:sync written: ${outFile}`)
  } else {
    console.error(`game:sync FAILED: ${outFile} was not changed`)
  }
  if (reportFile) console.log(`Diff report: ${reportFile}`)
  for (const error of errors) console.error(`error: ${error}`)
}

async function main(argv) {
  const unknown = argv.filter((argument) => argument !== '--legacy')
  if (unknown.length > 0) {
    console.error(`Unknown argument: ${unknown.join(' ')}\n${USAGE}`)
    process.exitCode = 2
    return
  }

  const result = await runGameSync(defaultOptions({ legacy: argv.includes('--legacy') }))
  printSummary(result)
  if (result.status !== 'written') process.exitCode = 1
}

// Node resolves the main module through symlinks and junctions, so compare real paths.
function isMainModule() {
  const entry = process.argv[1]
  if (!entry) return false
  return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url))
}

if (isMainModule()) {
  main(process.argv.slice(2)).catch((error) => {
    console.error(`game:sync error: ${error.message}`)
    process.exitCode = 2
  })
}
