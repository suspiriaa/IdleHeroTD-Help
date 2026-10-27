// Integrity-checked local snapshot of the game's IdleHeroTD_Data folder.
// Layout: <snapshotsRoot>/<buildGuid>/IdleHeroTD_Data/... plus <snapshotsRoot>/<buildGuid>/manifest.json.
// The game folder is only ever read; every write happens under snapshotsRoot.
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { DATA_DIR_NAME, readBuildIdentity } from './locate-game.mjs'

const STEAM_FULLY_INSTALLED = 4
const MANIFEST_NAME = 'manifest.json'
const PARTIAL_SUFFIX = '.partial'
const SAFE_BUILD_GUID = /^[A-Za-z0-9_-]+$/
const MAX_LISTED_DIFFERENCES = 10

export class GameUpdatingError extends Error {
  constructor(message) {
    super(message)
    this.name = 'GameUpdatingError'
  }
}

export class SnapshotIntegrityError extends Error {
  constructor(message) {
    super(message)
    this.name = 'SnapshotIntegrityError'
  }
}

// ---- hashing ----

async function hashFile(filePath) {
  const hash = createHash('sha256')
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk)
  return hash.digest('hex')
}

async function listFiles(root, relativeDir = '') {
  const entries = await fs.promises.readdir(path.join(root, relativeDir), { withFileTypes: true })
  const files = []
  for (const entry of entries) {
    const relative = relativeDir ? `${relativeDir}/${entry.name}` : entry.name
    if (entry.isDirectory()) files.push(...(await listFiles(root, relative)))
    else if (entry.isFile()) files.push(relative)
    else throw new Error(`Unsupported entry (not a regular file or folder): ${relative}`)
  }
  return files
}

/** SHA-256 of every file under root, keyed by '/'-separated relative path in sorted order. */
async function hashTree(root) {
  const files = (await listFiles(root)).sort()
  const hashes = {}
  for (const relative of files) hashes[relative] = await hashFile(path.join(root, ...relative.split('/')))
  return hashes
}

// Relative paths whose hash is missing on one side or differs, sorted.
function differingPaths(expected, actual) {
  const paths = new Set([...Object.keys(expected), ...Object.keys(actual)])
  return [...paths].filter((relative) => expected[relative] !== actual[relative]).sort()
}

function describeDifferences(relativePaths) {
  const listed = relativePaths.slice(0, MAX_LISTED_DIFFERENCES).join(', ')
  const more = relativePaths.length - MAX_LISTED_DIFFERENCES
  return more > 0 ? `${listed} (and ${more} more)` : listed
}

// ---- identity ----

function assertFullyInstalled({ stateFlags }) {
  if (stateFlags !== null && stateFlags !== STEAM_FULLY_INSTALLED) {
    throw new GameUpdatingError(
      `Steam reports the game is not fully installed (StateFlags=${stateFlags}, expected ${STEAM_FULLY_INSTALLED}). ` +
        'Wait for the update to finish, then run again.',
    )
  }
}

function assertSafeBuildGuid(buildGuid) {
  if (!SAFE_BUILD_GUID.test(buildGuid)) {
    throw new Error(`Refusing to use build guid "${buildGuid}" as a folder name`)
  }
}

function sameIdentity(a, b) {
  return a.buildGuid === b.buildGuid && a.steamBuildId === b.steamBuildId && a.stateFlags === b.stateFlags
}

// ---- reuse of an existing snapshot ----

async function readStoredManifest(dir) {
  let stored
  try {
    stored = JSON.parse(await fs.promises.readFile(path.join(dir, MANIFEST_NAME), 'utf8'))
  } catch (error) {
    throw new SnapshotIntegrityError(
      `Existing snapshot ${dir} has no readable ${MANIFEST_NAME} (${error.message}). Remove the folder and run again.`,
    )
  }
  if (typeof stored?.files !== 'object' || stored.files === null) {
    throw new SnapshotIntegrityError(`Existing snapshot ${dir}: ${MANIFEST_NAME} has no file table. Remove the folder and run again.`)
  }
  return stored
}

async function reuseSnapshot(dir, identity) {
  const stored = await readStoredManifest(dir)
  if (stored.buildGuid !== identity.buildGuid) {
    throw new SnapshotIntegrityError(
      `Existing snapshot ${dir} belongs to build ${stored.buildGuid}, expected ${identity.buildGuid}. Remove the folder and run again.`,
    )
  }
  let actual
  try {
    actual = await hashTree(path.join(dir, DATA_DIR_NAME))
  } catch (error) {
    throw new SnapshotIntegrityError(`Existing snapshot ${dir} cannot be read (${error.message}). Remove the folder and run again.`)
  }
  const differences = differingPaths(stored.files, actual)
  if (differences.length > 0) {
    throw new SnapshotIntegrityError(
      `Existing snapshot ${dir} no longer matches its manifest: ${describeDifferences(differences)}. Remove the folder and run again.`,
    )
  }
  return { ...stored, dir }
}

// ---- building a new snapshot ----

async function removeQuietly(target) {
  try {
    await fs.promises.rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 })
  } catch {
    // Best effort: the error that triggered the cleanup is the one worth reporting.
  }
}

async function buildSnapshot({ dataDir, appManifestPath, identity, dir, readIdentity, afterCopy }) {
  const partialDir = `${dir}${PARTIAL_SUFFIX}`
  const copyDir = path.join(partialDir, DATA_DIR_NAME)

  await fs.promises.cp(dataDir, copyDir, { recursive: true })
  await afterCopy?.()

  const sourceHashes = await hashTree(dataDir)
  const copyHashes = await hashTree(copyDir)
  const differences = differingPaths(sourceHashes, copyHashes)
  if (differences.length > 0) {
    throw new SnapshotIntegrityError(`Copy differs from the game files: ${describeDifferences(differences)}`)
  }

  const identityAfter = readIdentity(dataDir, appManifestPath)
  if (!sameIdentity(identity, identityAfter)) {
    throw new SnapshotIntegrityError(
      `Game build identity changed while copying (${JSON.stringify(identity)} -> ${JSON.stringify(identityAfter)}); the game may have updated.`,
    )
  }

  const manifest = {
    buildGuid: identity.buildGuid,
    steamBuildId: identity.steamBuildId,
    dir,
    files: copyHashes,
    createdAt: new Date().toISOString(),
  }
  await fs.promises.writeFile(path.join(partialDir, MANIFEST_NAME), `${JSON.stringify(manifest, null, 2)}\n`)
  await fs.promises.rename(partialDir, dir)
  return manifest
}

/**
 * Copies dataDir into <snapshotsRoot>/<buildGuid>, verifies every file by SHA-256 and re-checks the
 * build identity, then publishes the folder atomically. An existing valid snapshot is returned as is.
 * @param {string} dataDir the game's IdleHeroTD_Data folder
 * @param {string | null} appManifestPath the Steam appmanifest_*.acf, if known
 * @param {string} snapshotsRoot
 * @param {{ readIdentity?: typeof readBuildIdentity, afterCopy?: () => void | Promise<void> }} [deps]
 *   afterCopy runs after the copy and before the hash comparison; it exists for tests only.
 */
export async function createSnapshot(dataDir, appManifestPath, snapshotsRoot, deps = {}) {
  const readIdentity = deps.readIdentity ?? readBuildIdentity
  const identity = readIdentity(dataDir, appManifestPath)
  assertFullyInstalled(identity)
  assertSafeBuildGuid(identity.buildGuid)

  const dir = path.join(path.resolve(snapshotsRoot), identity.buildGuid)
  if (fs.existsSync(dir)) return reuseSnapshot(dir, identity)

  const partialDir = `${dir}${PARTIAL_SUFFIX}`
  try {
    await fs.promises.rm(partialDir, { recursive: true, force: true })
    return await buildSnapshot({ dataDir, appManifestPath, identity, dir, readIdentity, afterCopy: deps.afterCopy })
  } catch (error) {
    await removeQuietly(partialDir)
    throw error
  }
}
