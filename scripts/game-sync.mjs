// `npm run game:sync`: rebuilds src/data/game-data.json from the installed game, and only replaces it
// when every check passes. Order: locate -> snapshot -> `GameIl index` -> master data (Python) ->
// `GameIl amounts` -> buildGameData -> validateGameData -> diff report -> map data and pictures
// (Python extractor -> buildMapData -> validateMapData) -> upgrade data (Python extractor ->
// buildUpgradeData -> validateUpgradeData against pipeline/upgrade-model.json) -> atomic write of
// all outputs.
// `--legacy` rebuilds the March-2026 dataset from the legacy forensics files instead (no snapshot,
// no Python steps, no map data or pictures) so it can be compared with the current one.
//
// The map step starts only after the game data passed its checks, so a build that has not been
// reviewed yet produces no map data and no pictures; the upgrade step follows the map step, whose
// pictures include the currency icons. src/data/map-data.json, src/data/upgrade-data.json and
// public/game-assets/ are replaced together with the game data, or not at all. The diff report is
// written before the map step; when a later step fails, the report is written again with that
// failure listed.
//
// Any failing step stops the run with status 'failed': no output is touched and no temp file is
// left behind. The game, Steam and the registry are only ever read.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { MissingAmountError, buildGameData } from './pipeline/build-game-data.mjs'
import { MissingHeroArtError, buildMapData, referencedAssets, validateMapData } from './pipeline/build-map-data.mjs'
import {
  UpgradeDataError,
  buildUpgradeData,
  referencedUpgradeAssets,
  validateUpgradeData,
} from './pipeline/build-upgrade-data.mjs'
import { diffGameData, formatDiff } from './pipeline/diff-report.mjs'
import { DATA_DIR_NAME, GAME_DIR_ENV, findGameDataDir } from './pipeline/locate-game.mjs'
import { findMissingFiles, publishOutputs } from './pipeline/publish.mjs'
import { createSnapshot } from './pipeline/snapshot.mjs'
import { runGameIl, runPython } from './pipeline/tools.mjs'
import { validateGameData } from './pipeline/validate.mjs'

const ROOT = path.resolve(import.meta.dirname, '..')
const EXTRACTOR_SCRIPT = path.join(ROOT, 'scripts', 'extract-master-data.py')
const MAP_EXTRACTOR_SCRIPT = path.join(ROOT, 'scripts', 'extract-map-assets.py')
const UPGRADE_EXTRACTOR_SCRIPT = path.join(ROOT, 'scripts', 'extract-upgrade-data.py')
const WORK_ROOT = path.join(ROOT, 'forensics', 'work')
const REPORTS_DIR = path.join(ROOT, 'forensics', 'reports')

// Kept in the pictures folder so git tracks it even before the first extraction.
const KEEP_FILE_NAME = '.gitkeep'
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

const toJsonText = (value) => `${JSON.stringify(value, null, 2)}
`

// Intermediate outputs live in workDir. Old ones are removed first so a stale file can never be
// mistaken for the output of this run (`GameIl` writes its --out only on success).
function prepareWorkDir(workDir) {
  fs.mkdirSync(workDir, { recursive: true })
  const files = {
    index: path.join(workDir, 'index.json'),
    master: path.join(workDir, 'master.json'),
    amounts: path.join(workDir, 'amounts.json'),
    rawMaps: path.join(workDir, 'raw-maps.json'),
    rawUpgrades: path.join(workDir, 'raw-upgrades.json'),
    assets: path.join(workDir, 'assets'),
  }
  for (const file of Object.values(files)) fs.rmSync(file, { recursive: true, force: true })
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
  return { payload: buildGameData({ master, amounts, source }), build, files }
}

// ---- map data and pictures ----

/**
 * The map and upgrade steps need a snapshot (the extractors read it), so legacy mode never has one.
 * The map outputs belong together: giving only one of them is a mistake, not a request to skip the
 * step. The upgrade data is optional, but needs the map step (its currency icons are among the
 * pictures) and the upgrade model it is checked against.
 * @returns {{ mapOutFile: string, assetsOut: string, upgrade: { outFile: string, modelPath: string } | null } | null}
 */
function resolveMapTargets(options) {
  const { mapOutFile, assetsOut, upgradeOutFile, upgradeModelPath } = options
  if ((mapOutFile === undefined) !== (assetsOut === undefined)) {
    throw new Error('mapOutFile and assetsOut must be given together')
  }
  if (options.legacy) return null
  const wantsUpgrades = upgradeOutFile !== undefined
  if (wantsUpgrades && mapOutFile === undefined) throw new Error('upgradeOutFile needs mapOutFile and assetsOut')
  if (wantsUpgrades && upgradeModelPath === undefined) throw new Error('upgradeOutFile needs upgradeModelPath')
  if (mapOutFile === undefined) return null
  const upgrade = wantsUpgrades ? { outFile: path.resolve(upgradeOutFile), modelPath: path.resolve(upgradeModelPath) } : null
  return { mapOutFile: path.resolve(mapOutFile), assetsOut: path.resolve(assetsOut), upgrade }
}

// Extracts the pictures and map geometry into workDir, builds the map data and checks it, and that
// every picture it refers to was written.
async function buildMapOutputs(build, files, payload, expectations) {
  await runPython(MAP_EXTRACTOR_SCRIPT, [
    '--snapshot', build.snapshotDir,
    '--index', files.index,
    '--assets-out', files.assets,
    '--out', files.rawMaps,
  ])
  const mapData = buildMapData(readJson(files.rawMaps, 'raw map data'), payload)
  const missingPictures = findMissingFiles(files.assets, referencedAssets(mapData)).map((file) => `Missing picture ${file}`)
  return { mapData, errors: [...validateMapData(mapData, expectations ?? undefined), ...missingPictures] }
}

// Extracts the upgrade cells into workDir, builds the upgrade data and checks it against the model
// and the expectations, and that every currency icon it refers to was written by the map step.
async function buildUpgradeOutputs(build, files, payload, upgradeModel, expectations) {
  await runPython(UPGRADE_EXTRACTOR_SCRIPT, [
    '--snapshot', build.snapshotDir,
    '--index', files.index,
    '--out', files.rawUpgrades,
  ])
  const upgradeData = buildUpgradeData(readJson(files.rawUpgrades, 'raw upgrade data'), upgradeModel, payload.source)
  const missingPictures = findMissingFiles(files.assets, referencedUpgradeAssets(upgradeData)).map((file) => `Missing picture ${file}`)
  const errors = [...validateUpgradeData(upgradeData, upgradeModel, expectations ?? undefined), ...missingPictures]
  return { upgradeData, errors }
}

// Replaces the outputs together. The upgrade and map data files go before the game data so the file
// the app reads first is the last one to change; the pictures folder is swapped before all of them.
function publishAll({ outFile, payload, mapTargets, mapData, upgradeData, assetsDir }) {
  const gameDataFile = { file: outFile, text: toJsonText(payload) }
  if (!mapTargets) return publishOutputs({ files: [gameDataFile] })

  fs.writeFileSync(path.join(assetsDir, KEEP_FILE_NAME), '')
  const upgradeFile = mapTargets.upgrade ? [{ file: mapTargets.upgrade.outFile, text: toJsonText(upgradeData) }] : []
  return publishOutputs({
    files: [...upgradeFile, { file: mapTargets.mapOutFile, text: toJsonText(mapData) }, gameDataFile],
    directory: { target: mapTargets.assetsOut, source: assetsDir },
  })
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
  if (error instanceof MissingHeroArtError) return error.heroIds.map((id) => `No picture or range for hero ${id}`)
  if (error instanceof UpgradeDataError) return [`Upgrade data: ${error.message}`]
  return [error instanceof Error ? error.message : String(error)]
}

/**
 * @param {object} options
 * @param {string} options.outFile the dataset to replace; only touched when every check passes
 * @param {string} [options.mapOutFile] the map data to replace together with outFile; needs assetsOut
 * @param {string} [options.assetsOut] the pictures folder to replace together with outFile; needs mapOutFile
 *   (both are ignored in legacy mode, and left out together to skip the map data and pictures)
 * @param {string} [options.upgradeOutFile] the upgrade data to replace together with outFile; needs the
 *   map outputs and upgradeModelPath (ignored in legacy mode, left out to skip the upgrade data)
 * @param {string} [options.upgradeModelPath] pipeline/upgrade-model.json, the model the upgrade data is checked against
 * @param {string} options.snapshotsRoot where game snapshots live (unused with snapshotDir or legacy)
 * @param {string} [options.workDir] intermediate outputs; defaults to forensics/work/<buildGuid>
 * @param {string} options.neutralContextPath the neutral context table for `GameIl amounts`
 * @param {string | null} options.expectationsPath the reviewed build's expectations, or null for none
 * @param {string} [options.envDir] game folder to use instead of IDLEHERO_GAME_DIR / the Steam libraries
 * @param {string} [options.snapshotDir] an existing snapshot to use; skips locating the game
 * @param {string} [options.reportsDir] where the diff report goes; defaults to forensics/reports
 * @param {{ assembly: string, master: string, unlocks: string }} [options.legacy] legacy mode inputs
 * @returns {Promise<{
 *   status: 'written' | 'failed', outFile: string, mapOutFile: string | null, upgradeOutFile: string | null,
 *   assetsOut: string | null, reportFile: string | null, errors: string[], warnings: string[]
 * }>} mapOutFile, upgradeOutFile and assetsOut are null when their step does not apply; warnings are
 *   leftovers of a run that did write its outputs
 */
export async function runGameSync(options) {
  const outFile = path.resolve(options.outFile)
  const reportsDir = options.reportsDir ?? REPORTS_DIR
  let mapTargets = null
  let reportFile = null
  // What the diff report is made of, once the payload exists; later failures are added to it.
  let reportInputs = null
  const result = (status, errors, warnings = []) => ({
    status,
    outFile,
    mapOutFile: mapTargets?.mapOutFile ?? null,
    upgradeOutFile: mapTargets?.upgrade?.outFile ?? null,
    assetsOut: mapTargets?.assetsOut ?? null,
    reportFile,
    errors,
    warnings,
  })
  // A run that fails after the report was written writes it again with its errors, so the report
  // on disk always says why the run failed.
  const failed = (errors) => {
    if (!reportInputs) return result('failed', errors)
    try {
      reportFile = writeReport(reportsDir, reportInputs.payload, reportInputs.previous, errors)
      return result('failed', errors)
    } catch (error) {
      return result('failed', [...errors, `Cannot update the diff report: ${error.message}`])
    }
  }

  try {
    // Cheap input checks first, so a bad file fails before any tool starts.
    mapTargets = resolveMapTargets(options)
    const expectations = options.expectationsPath ? readJson(options.expectationsPath, 'expectations') : null
    const upgradeModel = mapTargets?.upgrade ? readJson(mapTargets.upgrade.modelPath, 'upgrade model') : null
    const previous = fs.existsSync(outFile) ? readJson(outFile, 'existing data file') : null

    const { payload, build, files } = await buildDataset(options, expectations)
    const errors = validateGameData(payload, expectations ?? undefined)
    reportFile = writeReport(reportsDir, payload, previous, errors)
    reportInputs = { payload, previous }
    if (errors.length > 0) return result('failed', errors)

    // Only a build whose game data passed its checks gets this far, so an unreviewed build never
    // reaches the extractor.
    const maps = mapTargets ? await buildMapOutputs(build, files, payload, expectations) : null
    if (maps && maps.errors.length > 0) return failed(maps.errors)
    const upgrades = mapTargets?.upgrade
      ? await buildUpgradeOutputs(build, files, payload, upgradeModel, expectations)
      : null
    if (upgrades && upgrades.errors.length > 0) return failed(upgrades.errors)

    const { warnings } = await publishAll({
      outFile,
      payload,
      mapTargets,
      mapData: maps?.mapData,
      upgradeData: upgrades?.upgradeData,
      assetsDir: files.assets,
    })
    return result('written', [], warnings)
  } catch (error) {
    return failed(describeError(error))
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
  if (!legacy) {
    return {
      ...options,
      mapOutFile: path.join(ROOT, 'src', 'data', 'map-data.json'),
      upgradeOutFile: path.join(ROOT, 'src', 'data', 'upgrade-data.json'),
      upgradeModelPath: path.join(ROOT, 'pipeline', 'upgrade-model.json'),
      assetsOut: path.join(ROOT, 'public', 'game-assets'),
    }
  }
  return { ...options, outFile: LEGACY_OUT_FILE, expectationsPath: null, legacy: { ...LEGACY_FILES } }
}

function printSummary({ status, outFile, mapOutFile, upgradeOutFile, assetsOut, reportFile, errors, warnings }) {
  const outputs = [outFile, mapOutFile, upgradeOutFile, assetsOut].filter(Boolean)
  if (status === 'written') {
    console.log(`game:sync written: ${outputs.join(', ')}`)
  } else {
    console.error(`game:sync FAILED: not changed: ${outputs.join(', ')}`)
  }
  if (reportFile) console.log(`Diff report: ${reportFile}`)
  for (const warning of warnings) console.warn(`warning: ${warning}`)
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
