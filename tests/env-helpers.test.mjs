import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  ROOT,
  latestSnapshotDir,
  legacyAssemblyPath,
  legacyMasterPath,
  reviewedSnapshotDir,
  skipUnless,
  snapshotAssemblyPath,
} from './helpers/env.mjs'

function makeTempRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-env-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

function writeFile(root, relativePath, content = '') {
  const target = path.join(root, ...relativePath.split('/'))
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, content)
  return target
}

test('ROOT points at the repository root', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'package.json')))
})

test('helpers return null on a machine without game files', (t) => {
  const root = makeTempRoot(t)
  assert.equal(legacyAssemblyPath(root), null)
  assert.equal(legacyMasterPath(root), null)
  assert.equal(latestSnapshotDir(root), null)
  assert.equal(reviewedSnapshotDir(root), null)
  assert.equal(snapshotAssemblyPath(null), null)
  assert.equal(typeof skipUnless(null).skip, 'string')
})

test('legacy helpers return the file path when it exists', (t) => {
  const root = makeTempRoot(t)
  const dll = writeFile(root, 'forensics/Assembly-CSharp.dll')
  const master = writeFile(root, 'forensics/master-game-data.json', '{}')
  assert.equal(legacyAssemblyPath(root), dll)
  assert.equal(legacyMasterPath(root), master)
})

test('latestSnapshotDir picks the newest folder that has a manifest', (t) => {
  const root = makeTempRoot(t)
  const older = writeFile(root, 'forensics/snapshots/guid-old/manifest.json', '{}')
  const newer = writeFile(root, 'forensics/snapshots/guid-new/manifest.json', '{}')
  writeFile(root, 'forensics/snapshots/guid-incomplete/notes.txt', 'no manifest here')
  fs.utimesSync(older, new Date('2026-01-01T00:00:00Z'), new Date('2026-01-01T00:00:00Z'))
  fs.utimesSync(newer, new Date('2026-06-01T00:00:00Z'), new Date('2026-06-01T00:00:00Z'))
  assert.equal(latestSnapshotDir(root), path.dirname(newer))
})

// Snapshots of two builds; `reviewedGuid` goes into pipeline/expectations.json when given.
function twoBuildRoot(t, reviewedGuid) {
  const root = makeTempRoot(t)
  const at = (iso) => new Date(iso)
  const reviewedOld = writeFile(root, 'forensics/snapshots/a-old/manifest.json', JSON.stringify({ buildGuid: 'reviewed' }))
  const reviewedNew = writeFile(root, 'forensics/snapshots/a-new/manifest.json', JSON.stringify({ buildGuid: 'reviewed' }))
  const unreviewed = writeFile(root, 'forensics/snapshots/b/manifest.json', JSON.stringify({ buildGuid: 'unreviewed' }))
  fs.utimesSync(reviewedOld, at('2026-01-01T00:00:00Z'), at('2026-01-01T00:00:00Z'))
  fs.utimesSync(reviewedNew, at('2026-03-01T00:00:00Z'), at('2026-03-01T00:00:00Z'))
  fs.utimesSync(unreviewed, at('2026-06-01T00:00:00Z'), at('2026-06-01T00:00:00Z'))
  if (reviewedGuid) writeFile(root, 'pipeline/expectations.json', JSON.stringify({ buildGuid: reviewedGuid }))
  return { root, reviewedNew: path.dirname(reviewedNew), unreviewed: path.dirname(unreviewed) }
}

test('reviewedSnapshotDir picks the newest snapshot of the build in pipeline/expectations.json', (t) => {
  const { root, reviewedNew, unreviewed } = twoBuildRoot(t, 'reviewed')

  assert.equal(latestSnapshotDir(root), unreviewed, 'a newer, unreviewed build was snapshotted')
  assert.equal(reviewedSnapshotDir(root), reviewedNew)
})

test('reviewedSnapshotDir is null without expectations or without a snapshot of that build', (t) => {
  assert.equal(reviewedSnapshotDir(twoBuildRoot(t, null).root), null)
  assert.equal(reviewedSnapshotDir(twoBuildRoot(t, 'another').root), null)
})

test('snapshotAssemblyPath returns the snapshot assembly only when it exists', (t) => {
  const root = makeTempRoot(t)
  const snapshot = path.join(root, 'snapshot')
  assert.equal(snapshotAssemblyPath(snapshot), null)

  const dll = writeFile(root, 'snapshot/IdleHeroTD_Data/Managed/Assembly-CSharp.dll')
  assert.equal(snapshotAssemblyPath(snapshot), dll)
})

test('skipUnless does not skip when the value is present', () => {
  assert.equal(skipUnless('some/path').skip, false)
  assert.equal(skipUnless(null, 'custom reason').skip, 'custom reason')
  assert.equal(skipUnless(null).skip, 'requires local game files')
})
