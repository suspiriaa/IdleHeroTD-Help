// Helpers that locate local-only game files so tests can skip on machines without them.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function existingFile(root, ...segments) {
  const candidate = path.join(root, ...segments)
  return fs.existsSync(candidate) ? candidate : null
}

export function legacyAssemblyPath(root = ROOT) {
  return existingFile(root, 'forensics', 'Assembly-CSharp.dll')
}

export function legacyMasterPath(root = ROOT) {
  return existingFile(root, 'forensics', 'master-game-data.json')
}

// Snapshot folders with a manifest.json under forensics/snapshots/, newest manifest first.
function snapshotDirsNewestFirst(root) {
  const snapshotsDir = path.join(root, 'forensics', 'snapshots')
  if (!fs.existsSync(snapshotsDir)) return []

  return fs
    .readdirSync(snapshotsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => path.join(snapshotsDir, entry.name))
    .filter((dir) => fs.existsSync(path.join(dir, 'manifest.json')))
    .map((dir) => ({ dir, modifiedMs: fs.statSync(path.join(dir, 'manifest.json')).mtimeMs }))
    .sort((a, b) => b.modifiedMs - a.modifiedMs || a.dir.localeCompare(b.dir))
    .map(({ dir }) => dir)
}

// Newest snapshot folder (by manifest.json modification time) under forensics/snapshots/.
export function latestSnapshotDir(root = ROOT) {
  return snapshotDirsNewestFirst(root)[0] ?? null
}

// A missing file is null; a file that exists but is not valid JSON is an error.
function readJsonIfExists(file) {
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null
}

export const NO_REVIEWED_SNAPSHOT = 'no snapshot of the reviewed build'

// Newest snapshot of the reviewed build: the one whose manifest buildGuid is the buildGuid in
// pipeline/expectations.json. Tests that pin values of that build use it, so once a newer build
// is snapshotted (and not reviewed yet) they keep testing the reviewed one or skip, never fail.
export function reviewedSnapshotDir(root = ROOT) {
  const reviewedGuid = readJsonIfExists(path.join(root, 'pipeline', 'expectations.json'))?.buildGuid
  if (!reviewedGuid) return null

  const isReviewed = (dir) => readJsonIfExists(path.join(dir, 'manifest.json'))?.buildGuid === reviewedGuid
  return snapshotDirsNewestFirst(root).find(isReviewed) ?? null
}

// The snapshot's Assembly-CSharp.dll, or null without that file.
export function snapshotAssemblyPath(snapshotDir) {
  if (!snapshotDir) return null
  const dll = path.join(snapshotDir, 'IdleHeroTD_Data', 'Managed', 'Assembly-CSharp.dll')
  return fs.existsSync(dll) ? dll : null
}

// Spread into a test's options: test('name', { ...skipUnless(legacyAssemblyPath()) }, () => { ... })
export function skipUnless(value, reason = 'requires local game files') {
  return { skip: value ? false : reason }
}
