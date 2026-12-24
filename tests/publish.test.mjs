// scripts/pipeline/publish.mjs: replacing the pipeline's outputs (data files and a folder of pictures)
// together, with the old versions kept until every new one is in place. Temp folders only.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { findMissingFiles, publishOutputs, renameWithRetry, writeFileAtomically } from '../scripts/pipeline/publish.mjs'

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-publish-'))
after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

let dirCount = 0
function newDir() {
  dirCount += 1
  const dir = path.join(tempDir, `case-${dirCount}`)
  fs.mkdirSync(dir)
  return dir
}

// Writes { 'relative/path': 'text' } below dir.
function writeTree(dir, tree) {
  for (const [relative, text] of Object.entries(tree)) {
    const file = path.join(dir, relative)
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(file, text)
  }
  return dir
}

// Every file below dir as { 'relative/path': 'text' }.
function readTree(dir) {
  const tree = {}
  const visit = (current) => {
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const full = path.join(current, entry.name)
      if (entry.isDirectory()) visit(full)
      else tree[path.relative(dir, full).split(path.sep).join('/')] = fs.readFileSync(full, 'utf8')
    }
  }
  visit(dir)
  return tree
}

const errorWithCode = (code) => Object.assign(new Error(`${code}: simulated`), { code })

const FAST = { attempts: 3, delayMs: 1 }

// ---- renameWithRetry ----

test('renameWithRetry succeeds after transient failures', async () => {
  const calls = []
  const flaky = async (from, to) => {
    calls.push([from, to])
    if (calls.length < 3) throw errorWithCode(calls.length === 1 ? 'EPERM' : 'EBUSY')
  }

  await renameWithRetry('a', 'b', { rename: flaky, attempts: 5, delayMs: 1 })

  assert.equal(calls.length, 3)
})

test('renameWithRetry gives up after the last attempt with the last error', async () => {
  let calls = 0
  const stuck = async () => {
    calls += 1
    throw errorWithCode('EBUSY')
  }

  await assert.rejects(renameWithRetry('a', 'b', { rename: stuck, attempts: 4, delayMs: 1 }), { code: 'EBUSY' })
  assert.equal(calls, 4)
})

test('renameWithRetry does not retry other errors', async () => {
  let calls = 0
  const missing = async () => {
    calls += 1
    throw errorWithCode('ENOENT')
  }

  await assert.rejects(renameWithRetry('a', 'b', { rename: missing, attempts: 5, delayMs: 1 }), { code: 'ENOENT' })
  assert.equal(calls, 1)
})

// ---- writeFileAtomically ----

test('writeFileAtomically creates folders, replaces the file and leaves no temp file', () => {
  const dir = newDir()
  const file = path.join(dir, 'deep', 'er', 'data.json')

  writeFileAtomically(file, 'one')
  writeFileAtomically(file, 'two')

  assert.equal(fs.readFileSync(file, 'utf8'), 'two')
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['data.json'])
})

// ---- publishOutputs ----

test('files and folder are replaced together; nothing else is left next to them', async () => {
  const dir = newDir()
  const mapFile = path.join(dir, 'map-data.json')
  const dataFile = path.join(dir, 'game-data.json')
  const target = writeTree(path.join(dir, 'game-assets'), { '.gitkeep': '', 'old.webp': 'old picture' })
  const source = writeTree(path.join(dir, 'work-assets'), { '.gitkeep': '', 'maps/0.webp': 'new map' })
  writeTree(dir, { 'map-data.json': 'old map data', 'game-data.json': 'old game data' })

  const result = await publishOutputs(
    { files: [{ file: mapFile, text: 'new map data' }, { file: dataFile, text: 'new game data' }], directory: { target, source } },
    FAST,
  )

  assert.deepEqual(result.warnings, [])
  assert.equal(fs.readFileSync(mapFile, 'utf8'), 'new map data')
  assert.equal(fs.readFileSync(dataFile, 'utf8'), 'new game data')
  assert.deepEqual(readTree(target), { '.gitkeep': '', 'maps/0.webp': 'new map' })
  assert.deepEqual(readTree(source), { '.gitkeep': '', 'maps/0.webp': 'new map' }, 'the source folder is left as it was')
  assert.deepEqual(fs.readdirSync(dir).sort(), ['game-assets', 'game-data.json', 'map-data.json', 'work-assets'])
})

test('a folder that does not exist yet is created', async () => {
  const dir = newDir()
  const source = writeTree(path.join(dir, 'work-assets'), { 'icons/gold.webp': 'gold' })
  const target = path.join(dir, 'public', 'game-assets')
  fs.mkdirSync(path.dirname(target))

  await publishOutputs({ files: [], directory: { target, source } }, FAST)

  assert.deepEqual(readTree(target), { 'icons/gold.webp': 'gold' })
  assert.deepEqual(fs.readdirSync(path.dirname(target)), ['game-assets'])
})

test('files alone can be published without a folder', async () => {
  const dir = newDir()
  const file = path.join(dir, 'game-data.json')

  await publishOutputs({ files: [{ file, text: 'data' }] }, FAST)

  assert.equal(fs.readFileSync(file, 'utf8'), 'data')
})

test('a transient folder rename failure is retried', async () => {
  const dir = newDir()
  const target = writeTree(path.join(dir, 'game-assets'), { 'old.webp': 'old' })
  const source = writeTree(path.join(dir, 'work-assets'), { 'new.webp': 'new' })
  let failuresLeft = 2
  const rename = async (from, to) => {
    if (failuresLeft > 0) {
      failuresLeft -= 1
      throw errorWithCode('EBUSY')
    }
    return fs.promises.rename(from, to)
  }

  await publishOutputs({ files: [], directory: { target, source } }, { rename, attempts: 5, delayMs: 1 })

  assert.deepEqual(readTree(target), { 'new.webp': 'new' })
})

// Renames that always fail the way Windows fails them while a watcher holds a folder open.
const lockedRename = async () => {
  throw errorWithCode('EPERM')
}

test('a folder that cannot be renamed has its content replaced in place', async () => {
  const dir = newDir()
  const file = path.join(dir, 'map-data.json')
  writeTree(dir, { 'map-data.json': 'old map data' })
  const target = writeTree(path.join(dir, 'game-assets'), { '.gitkeep': '', 'old.webp': 'old', 'maps/old.webp': 'old map' })
  const source = writeTree(path.join(dir, 'work-assets'), { '.gitkeep': '', 'new.webp': 'new', 'maps/0.webp': 'new map' })

  const result = await publishOutputs(
    { files: [{ file, text: 'new map data' }], directory: { target, source } },
    { rename: lockedRename, attempts: 2, delayMs: 1 },
  )

  assert.deepEqual(result.warnings, [])
  assert.deepEqual(readTree(target), { '.gitkeep': '', 'new.webp': 'new', 'maps/0.webp': 'new map' })
  assert.equal(fs.readFileSync(file, 'utf8'), 'new map data')
  assert.deepEqual(fs.readdirSync(dir).sort(), ['game-assets', 'map-data.json', 'work-assets'])
})

test('a folder that does not exist yet is created even when renames fail', async () => {
  const dir = newDir()
  const source = writeTree(path.join(dir, 'work-assets'), { 'icons/gold.webp': 'gold' })
  const target = path.join(dir, 'game-assets')

  await publishOutputs({ files: [], directory: { target, source } }, { rename: lockedRename, attempts: 2, delayMs: 1 })

  assert.deepEqual(readTree(target), { 'icons/gold.webp': 'gold' })
  assert.deepEqual(fs.readdirSync(dir).sort(), ['game-assets', 'work-assets'])
})

test('an in-place replacement is undone when a file cannot be written', async () => {
  const dir = newDir()
  const blocked = path.join(dir, 'game-data.json')
  fs.mkdirSync(blocked)
  const target = writeTree(path.join(dir, 'game-assets'), { 'old.webp': 'old', 'maps/old.webp': 'old map' })
  const source = writeTree(path.join(dir, 'work-assets'), { 'new.webp': 'new' })

  await assert.rejects(
    publishOutputs({ files: [{ file: blocked, text: 'x' }], directory: { target, source } }, { rename: lockedRename, attempts: 2, delayMs: 1 }),
  )

  assert.deepEqual(readTree(target), { 'old.webp': 'old', 'maps/old.webp': 'old map' })
  assert.deepEqual(fs.readdirSync(dir).sort(), ['game-assets', 'game-data.json', 'work-assets'])
})

test('a failed first publish with failing renames leaves no folder behind', async () => {
  const dir = newDir()
  const blocked = path.join(dir, 'game-data.json')
  fs.mkdirSync(blocked)
  const source = writeTree(path.join(dir, 'work-assets'), { 'new.webp': 'new' })
  const target = path.join(dir, 'game-assets')

  await assert.rejects(
    publishOutputs({ files: [{ file: blocked, text: 'x' }], directory: { target, source } }, { rename: lockedRename, attempts: 2, delayMs: 1 }),
  )

  assert.equal(fs.existsSync(target), false)
  assert.deepEqual(fs.readdirSync(dir).sort(), ['game-data.json', 'work-assets'])
})

test('a rename failure that is not a transient lock is not worked around', async () => {
  const dir = newDir()
  const target = writeTree(path.join(dir, 'game-assets'), { 'old.webp': 'old' })
  const source = writeTree(path.join(dir, 'work-assets'), { 'new.webp': 'new' })
  const diskFull = async () => {
    throw errorWithCode('ENOSPC')
  }

  await assert.rejects(publishOutputs({ files: [], directory: { target, source } }, { rename: diskFull, ...FAST }), { code: 'ENOSPC' })

  assert.deepEqual(readTree(target), { 'old.webp': 'old' })
  assert.deepEqual(fs.readdirSync(dir).sort(), ['game-assets', 'work-assets'])
})

test('a missing source folder stops before anything is replaced', async () => {
  const dir = newDir()
  const file = path.join(dir, 'map-data.json')
  writeTree(dir, { 'map-data.json': 'old map data' })
  const target = writeTree(path.join(dir, 'game-assets'), { 'old.webp': 'old' })

  await assert.rejects(
    publishOutputs({ files: [{ file, text: 'new map data' }], directory: { target, source: path.join(dir, 'no-such-folder') } }, FAST),
    { code: 'ENOENT' },
  )

  assert.equal(fs.readFileSync(file, 'utf8'), 'old map data')
  assert.deepEqual(readTree(target), { 'old.webp': 'old' })
  assert.deepEqual(fs.readdirSync(dir).sort(), ['game-assets', 'map-data.json'])
})

test('a file that cannot be written restores the earlier files and the old folder', async () => {
  const dir = newDir()
  const mapFile = path.join(dir, 'map-data.json')
  const newFile = path.join(dir, 'fresh.json')
  const blocked = path.join(dir, 'game-data.json')
  writeTree(dir, { 'map-data.json': 'old map data' })
  fs.mkdirSync(blocked) // a folder where a file must go: the final rename cannot succeed
  const target = writeTree(path.join(dir, 'game-assets'), { 'old.webp': 'old' })
  const source = writeTree(path.join(dir, 'work-assets'), { 'new.webp': 'new' })

  await assert.rejects(
    publishOutputs(
      {
        files: [{ file: mapFile, text: 'new map data' }, { file: newFile, text: 'fresh' }, { file: blocked, text: 'new game data' }],
        directory: { target, source },
      },
      FAST,
    ),
  )

  assert.equal(fs.readFileSync(mapFile, 'utf8'), 'old map data')
  assert.equal(fs.existsSync(newFile), false, 'a file that did not exist before is removed again')
  assert.deepEqual(readTree(target), { 'old.webp': 'old' })
  assert.deepEqual(fs.readdirSync(dir).sort(), ['game-assets', 'game-data.json', 'map-data.json', 'work-assets'])
})

test('a failed first publish removes the new folder again', async () => {
  const dir = newDir()
  const blocked = path.join(dir, 'game-data.json')
  fs.mkdirSync(blocked)
  const source = writeTree(path.join(dir, 'work-assets'), { 'new.webp': 'new' })
  const target = path.join(dir, 'game-assets')

  await assert.rejects(publishOutputs({ files: [{ file: blocked, text: 'x' }], directory: { target, source } }, FAST))

  assert.equal(fs.existsSync(target), false)
  assert.deepEqual(fs.readdirSync(dir).sort(), ['game-data.json', 'work-assets'])
})

// ---- findMissingFiles ----

test('findMissingFiles lists the relative paths that are not files in the folder', () => {
  const dir = writeTree(newDir(), { 'maps/0.webp': 'x', 'icons/gold.webp': 'y' })
  fs.mkdirSync(path.join(dir, 'heroes'))

  assert.deepEqual(findMissingFiles(dir, ['maps/0.webp', 'maps/1.webp', 'heroes', 'icons/gold.webp']), ['maps/1.webp', 'heroes'])
  assert.deepEqual(findMissingFiles(dir, []), [])
})
