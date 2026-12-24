// scripts/pipeline/il-evidence-write.mjs: remap replaces the tables only after it wrote every new text
// to a temporary file and a copy of every original to forensics/backups/<stamp>-remap/; when a
// replacement fails, every table goes back to its original and the backup stays.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { writeTables } from '../scripts/pipeline/il-evidence-write.mjs'

function tempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-il-evidence-write-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

const FILES = [path.join('pipeline', 'team-model', 'goals.json'), path.join('pipeline', 'upgrade-model.json')]

function repository(t) {
  const root = tempRoot(t)
  for (const file of FILES) {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
    fs.writeFileSync(path.join(root, file), `old ${path.basename(file)}\n`)
  }
  return root
}

const changed = () => FILES.map((file) => ({ file, after: `new ${path.basename(file)}\n` }))
const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8')
const leftovers = (root) => FILES.flatMap((file) => fs.readdirSync(path.dirname(path.join(root, file))).filter((name) => name.endsWith('.tmp')))

test('writeTables replaces every table and keeps a backup of the originals', (t) => {
  const root = repository(t)
  const backup = writeTables(root, changed(), { stamp: '2026-12-24T10-00-00' })
  assert.equal(backup, path.join(root, 'forensics', 'backups', '2026-12-24T10-00-00-remap'))
  for (const file of FILES) {
    assert.equal(read(root, file), `new ${path.basename(file)}\n`)
    assert.equal(fs.readFileSync(path.join(backup, file), 'utf8'), `old ${path.basename(file)}\n`)
  }
  assert.deepEqual(leftovers(root), [])
})

test('writeTables puts every table back from the backup when a replacement fails', (t) => {
  const root = repository(t)
  let calls = 0
  const renameSync = (from, to) => {
    calls++
    if (calls === 2) throw new Error('disk full')
    fs.renameSync(from, to)
  }
  assert.throws(() => writeTables(root, changed(), { stamp: '2026-12-24T10-00-01', renameSync }), /disk full/)
  for (const file of FILES) assert.equal(read(root, file), `old ${path.basename(file)}\n`)
  const backup = path.join(root, 'forensics', 'backups', '2026-12-24T10-00-01-remap')
  for (const file of FILES) assert.equal(fs.readFileSync(path.join(backup, file), 'utf8'), `old ${path.basename(file)}\n`)
  assert.deepEqual(leftovers(root), [])
})

test('writeTables writes nothing when a temporary file cannot be written', (t) => {
  const root = repository(t)
  const writeFileSync = (file, text) => {
    if (file.includes('upgrade-model')) throw new Error('no space')
    fs.writeFileSync(file, text)
  }
  assert.throws(() => writeTables(root, changed(), { stamp: '2026-12-24T10-00-02', writeFileSync }), /no space/)
  for (const file of FILES) assert.equal(read(root, file), `old ${path.basename(file)}\n`)
  assert.deepEqual(leftovers(root), [])
})
