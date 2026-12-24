import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { GameUpdatingError, SnapshotIntegrityError, createSnapshot } from '../scripts/pipeline/snapshot.mjs'

const BUILD_GUID = 'abc123'
const SOURCE_FILES = {
  'boot.config': `gfx-enable-gfx-jobs=1\nbuild-guid=${BUILD_GUID}\n`,
  'data.unity3d': 'pretend asset bundle',
  'app.info': 'Swell Games\nIdle Hero TD\n',
  'Managed/Assembly-CSharp.dll': 'pretend assembly',
}

function sha256(content) {
  return createHash('sha256').update(content).digest('hex')
}

function writeFile(target, content = '') {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, content)
  return target
}

function makeWorkspace(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-snapshot-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))

  const dataDir = path.join(root, 'game', 'IdleHeroTD_Data')
  for (const [relPath, content] of Object.entries(SOURCE_FILES)) {
    writeFile(path.join(dataDir, ...relPath.split('/')), content)
  }
  const snapshotsRoot = path.join(root, 'snapshots')
  return { root, dataDir, snapshotsRoot, snapshotDir: path.join(snapshotsRoot, BUILD_GUID) }
}

function writeAppManifest(root, stateFlags) {
  return writeFile(
    path.join(root, 'appmanifest_2897580.acf'),
    `"AppState"\n{\n\t"StateFlags"\t\t"${stateFlags}"\n\t"buildid"\t\t"26180061"\n}\n`,
  )
}

function snapshotTree(dir) {
  const files = {}
  const walk = (current, prefix) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const rel = prefix ? `${prefix}/${entry.name}` : entry.name
      if (entry.isDirectory()) walk(path.join(current, entry.name), rel)
      else files[rel] = sha256(fs.readFileSync(path.join(current, entry.name)))
    }
  }
  walk(dir, '')
  return files
}

test('copies all files and writes manifest with sha256', async (t) => {
  const { dataDir, snapshotsRoot, snapshotDir } = makeWorkspace(t)

  const manifest = await createSnapshot(dataDir, null, snapshotsRoot)

  assert.equal(manifest.buildGuid, BUILD_GUID)
  assert.equal(manifest.steamBuildId, null)
  assert.equal(manifest.dir, snapshotDir)
  assert.ok(!Number.isNaN(Date.parse(manifest.createdAt)))
  assert.deepEqual(Object.keys(manifest.files).sort(), Object.keys(SOURCE_FILES).sort())
  for (const [relPath, content] of Object.entries(SOURCE_FILES)) {
    assert.equal(manifest.files[relPath], sha256(content), relPath)
    const copied = fs.readFileSync(path.join(snapshotDir, 'IdleHeroTD_Data', ...relPath.split('/')), 'utf8')
    assert.equal(copied, content, relPath)
  }
  const onDisk = JSON.parse(fs.readFileSync(path.join(snapshotDir, 'manifest.json'), 'utf8'))
  assert.deepEqual(onDisk, manifest)
  assert.ok(!fs.existsSync(`${snapshotDir}.partial`))
})

test('records the Steam build id from the app manifest', async (t) => {
  const { root, dataDir, snapshotsRoot } = makeWorkspace(t)
  const appManifestPath = writeAppManifest(root, 4)

  const manifest = await createSnapshot(dataDir, appManifestPath, snapshotsRoot)

  assert.equal(manifest.steamBuildId, '26180061')
})

test('reuses an existing valid snapshot without copying', async (t) => {
  const { dataDir, snapshotsRoot } = makeWorkspace(t)
  const first = await createSnapshot(dataDir, null, snapshotsRoot)

  fs.rmSync(path.join(dataDir, 'data.unity3d'))
  const second = await createSnapshot(dataDir, null, snapshotsRoot)

  assert.deepEqual(second, first)
})

test('refuses to start while the game is updating', async (t) => {
  const { root, dataDir, snapshotsRoot, snapshotDir } = makeWorkspace(t)
  const appManifestPath = writeAppManifest(root, 6)

  await assert.rejects(createSnapshot(dataDir, appManifestPath, snapshotsRoot), GameUpdatingError)
  assert.ok(!fs.existsSync(snapshotDir))
  assert.ok(!fs.existsSync(`${snapshotDir}.partial`))
})

test('aborts when build identity changes during copy', async (t) => {
  const { dataDir, snapshotsRoot, snapshotDir } = makeWorkspace(t)
  let calls = 0
  const readIdentity = () => {
    calls += 1
    return { buildGuid: calls === 1 ? BUILD_GUID : 'def456', steamBuildId: null, stateFlags: null }
  }

  await assert.rejects(createSnapshot(dataDir, null, snapshotsRoot, { readIdentity }), SnapshotIntegrityError)
  assert.equal(calls, 2)
  assert.ok(!fs.existsSync(snapshotDir))
  assert.ok(!fs.existsSync(`${snapshotDir}.partial`))
})

test('aborts when the Steam build id changes during copy', async (t) => {
  const { dataDir, snapshotsRoot, snapshotDir } = makeWorkspace(t)
  let calls = 0
  const readIdentity = () => {
    calls += 1
    return { buildGuid: BUILD_GUID, steamBuildId: calls === 1 ? '1' : '2', stateFlags: 4 }
  }

  await assert.rejects(createSnapshot(dataDir, null, snapshotsRoot, { readIdentity }), SnapshotIntegrityError)
  assert.ok(!fs.existsSync(snapshotDir))
})

test('aborts when a copied file hash differs from the source', async (t) => {
  const { dataDir, snapshotsRoot, snapshotDir } = makeWorkspace(t)
  const afterCopy = () => fs.writeFileSync(path.join(dataDir, 'data.unity3d'), 'changed while copying')

  await assert.rejects(createSnapshot(dataDir, null, snapshotsRoot, { afterCopy }), (error) => {
    return error instanceof SnapshotIntegrityError && error.message.includes('data.unity3d')
  })
  assert.ok(!fs.existsSync(snapshotDir))
  assert.ok(!fs.existsSync(`${snapshotDir}.partial`))
})

test('aborts when a file appears in the source during copy', async (t) => {
  const { dataDir, snapshotsRoot, snapshotDir } = makeWorkspace(t)
  const afterCopy = () => writeFile(path.join(dataDir, 'late.bin'), 'late arrival')

  await assert.rejects(createSnapshot(dataDir, null, snapshotsRoot, { afterCopy }), SnapshotIntegrityError)
  assert.ok(!fs.existsSync(snapshotDir))
})

test('rejects an existing snapshot whose files no longer match the manifest', async (t) => {
  const { dataDir, snapshotsRoot, snapshotDir } = makeWorkspace(t)
  await createSnapshot(dataDir, null, snapshotsRoot)
  fs.writeFileSync(path.join(snapshotDir, 'IdleHeroTD_Data', 'data.unity3d'), 'corrupted')

  await assert.rejects(createSnapshot(dataDir, null, snapshotsRoot), SnapshotIntegrityError)
  assert.ok(fs.existsSync(snapshotDir), 'an invalid snapshot is reported, not silently deleted')
})

test('rejects an existing snapshot folder that has no manifest', async (t) => {
  const { dataDir, snapshotsRoot, snapshotDir } = makeWorkspace(t)
  writeFile(path.join(snapshotDir, 'IdleHeroTD_Data', 'boot.config'), 'half written')

  await assert.rejects(createSnapshot(dataDir, null, snapshotsRoot), SnapshotIntegrityError)
})

test('replaces a stale .partial folder left by an interrupted run', async (t) => {
  const { dataDir, snapshotsRoot, snapshotDir } = makeWorkspace(t)
  writeFile(path.join(`${snapshotDir}.partial`, 'IdleHeroTD_Data', 'leftover.bin'), 'stale')

  const manifest = await createSnapshot(dataDir, null, snapshotsRoot)

  assert.ok(!('leftover.bin' in manifest.files))
  assert.ok(!fs.existsSync(`${snapshotDir}.partial`))
})

test('never modifies the source folder', async (t) => {
  const { dataDir, snapshotsRoot } = makeWorkspace(t)
  const before = snapshotTree(dataDir)

  await createSnapshot(dataDir, null, snapshotsRoot)

  assert.deepEqual(snapshotTree(dataDir), before)
})

test('refuses a build guid that is not a safe folder name', async (t) => {
  const { dataDir, snapshotsRoot } = makeWorkspace(t)
  const readIdentity = () => ({ buildGuid: '..\\escape', steamBuildId: null, stateFlags: null })

  await assert.rejects(createSnapshot(dataDir, null, snapshotsRoot, { readIdentity }), /build guid/i)
})
