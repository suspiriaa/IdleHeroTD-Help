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

// The tight wall-clock budgets (about twice the measured time) check the code on this machine: shared CI
// runners vary in speed and load, so those tests run locally only. GitHub Actions sets CI=true.
export const LOCAL_TIMING = process.env.CI ? { skip: 'wall-clock budget: shared CI runners vary in speed' } : {}

// Spread into a test's options: test('name', { ...skipUnless(legacyAssemblyPath()) }, () => { ... })
export function skipUnless(value, reason = 'requires local game files') {
  return { skip: value ? false : reason }
}

// The Steam builds whose values tests pin, by label: the reviewed build and the one under review. A
// test runs a build's assertions when that build's snapshot is present, so the tests hold before and
// after pipeline/expectations.json moves to the newer build.
export const PINNED_BUILDS = {
  'v17.02': '19a1cc8d410a425f8187e49b6ec86038',
  'v17.1': 'c597294a228a43e8bbde7b33d029fb64',
}

// The snapshot folder of a pinned build (by its manifest's buildGuid), or null without one.
export function pinnedSnapshotDir(label, root = ROOT) {
  const guid = PINNED_BUILDS[label]
  if (!guid) throw new Error(`unknown pinned build ${label}`)
  return snapshotDirsNewestFirst(root).find((dir) => readJsonIfExists(path.join(dir, 'manifest.json'))?.buildGuid === guid) ?? null
}

export const noPinnedSnapshot = (label) => `no snapshot of ${label} (${PINNED_BUILDS[label]})`
