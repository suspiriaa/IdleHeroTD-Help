// GameIl il-map: maps the methods of one game build onto the next by body. The fixture tests map
// the Old build of tools/GameIl.Fixtures.Map onto its New build (one case per class, see Map.cs);
// the last test maps the two local game snapshots, when both are present.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { buildMapFixture, runGameIl } from '../scripts/pipeline/tools.mjs'
import { ROOT, reviewedSnapshotDir, skipUnless, snapshotAssemblyPath } from './helpers/env.mjs'

function tempDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-il-map-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

async function runIlMap(t, oldDll, newDll, methods) {
  const dir = tempDir(t)
  const out = path.join(dir, 'il-map.json')
  const args = ['il-map', '--old', oldDll, '--new', newDll, '--out', out]
  if (methods) {
    const list = path.join(dir, 'methods.txt')
    fs.writeFileSync(list, `${methods.join('\n')}\n`)
    args.push('--methods', list)
  }
  await runGameIl(args)
  return JSON.parse(fs.readFileSync(out, 'utf8'))
}

let fixtureMap = null
// Every fixture test reads the same map of the whole Old build; it is made once.
async function mapFixture(t) {
  fixtureMap ??= Promise.all([buildMapFixture('Old'), buildMapFixture('New')]).then(([oldDll, newDll]) =>
    runIlMap(t, oldDll, newDll),
  )
  return fixtureMap
}

test('il-map maps a renamed type and method with an identical body', async (t) => {
  const map = await mapFixture(t)
  assert.match(map.old.assemblySha256, /^[0-9a-f]{64}$/)
  assert.match(map.new.assemblySha256, /^[0-9a-f]{64}$/)
  assert.equal(map.types.aa, 'ab')
  assert.equal(map.methods['aa::ab'].status, 'identical')
  assert.equal(map.methods['aa::ab'].new, 'ab::ac')
  assert.deepEqual(map.methods['aa::ab'].changedCallees, [])
})

test('il-map marks a method whose constant changed as changed and names the called candidate', async (t) => {
  const entry = (await mapFixture(t)).methods['ba::bb']
  assert.equal(entry.status, 'changed')
  assert.equal(entry.new, 'ba::bf')
  assert.equal(entry.candidates[0].name, 'ba::bf')
  assert.ok(entry.candidates[0].callSites > 0)
  assert.ok(entry.candidates[0].similarity > 0 && entry.candidates[0].similarity < 1)
  // The uncalled clone repeats the Old body exactly, and still is no candidate.
  assert.ok(!entry.candidates.some((candidate) => candidate.name === 'ba::bd'))
  assert.ok(entry.candidates.every((candidate) => candidate.callSites > 0))
})

test('il-map does not map a clone the old build never calls', async (t) => {
  const entry = (await mapFixture(t)).methods['ba::bc']
  assert.equal(entry.status, 'uncalled')
  assert.equal(entry.new, null)
  assert.deepEqual(entry.candidates, [])
})

test('il-map reports changed callees', async (t) => {
  const entry = (await mapFixture(t)).methods['ca::cb']
  assert.equal(entry.status, 'calleesChanged')
  assert.equal(entry.new, 'cg::ch')
  assert.ok(entry.changedCallees.includes('ba::bb'), `changedCallees: ${entry.changedCallees}`)
})

test('il-map refuses to pick between two called identical bodies', async (t) => {
  const entry = (await mapFixture(t)).methods['da::db']
  assert.equal(entry.status, 'ambiguous')
  assert.equal(entry.new, null)
  assert.deepEqual(entry.candidates.map((candidate) => candidate.name).sort(), ['da::dd', 'da::de'])
})

test('il-map reports a removed method as missing', async (t) => {
  const entry = (await mapFixture(t)).methods['ea::ec']
  assert.equal(entry.status, 'missing')
  assert.equal(entry.new, null)
  assert.deepEqual(entry.candidates, [])
})

test('il-map follows a static field to the static constructor that sets its first value', async (t) => {
  const entry = (await mapFixture(t)).methods['ha::hb']
  assert.equal(entry.status, 'calleesChanged')
  assert.ok(entry.changedCallees.includes('ha::.cctor'), `changedCallees: ${entry.changedCallees}`)
})

test('il-map tells obfuscated fields of one type apart by their place', async (t) => {
  const entry = (await mapFixture(t)).methods['ia::ib']
  assert.equal(entry.status, 'changed')
  assert.equal(entry.new, 'ia::ib')
})

test('il-map flags a same-body match that uses an obfuscated field it cannot place', async (t) => {
  const { methods } = await mapFixture(t)
  assert.equal(methods['ja::jb'].status, 'identical')
  assert.equal(methods['ja::jb'].unplacedFields, true)
  assert.equal(methods['aa::ab'].unplacedFields, undefined)
})

test('il-map refuses a build that defines generic types', async (t) => {
  const [genericDll, newDll] = await Promise.all([buildMapFixture('Generic'), buildMapFixture('New')])
  const out = path.join(tempDir(t), 'il-map.json')
  const error = await runGameIl(['il-map', '--old', genericDll, '--new', newDll, '--out', out]).then(
    () => assert.fail('il-map should refuse a generic class'),
    (caught) => caught,
  )
  assert.equal(error.exitCode, 1)
  assert.match(error.stderr, /generic types or methods/)
  assert.ok(!fs.existsSync(out), 'a refused map must not be written')
})

// The names a list of evidence quotes: methods, fields, overloaded names, types of other
// assemblies and a name the Old build does not have.
const TOKENS = ['aa::ab', 'ca::cb', 'aa::score', 'aa::ad', 'FxGame::bonus', 'System.Math::Round', 'fa::fc', 'fa::fd', 'aa::nothing', 'Big::ka', 'ma::mb', 'ma::mc', 'pa::pb']
let tokenMap = null
async function mapTokens(t) {
  tokenMap ??= Promise.all([buildMapFixture('Old'), buildMapFixture('New')]).then(([oldDll, newDll]) =>
    runIlMap(t, oldDll, newDll, TOKENS),
  )
  return tokenMap
}

test('il-map maps only the names it is given', async (t) => {
  const map = await mapTokens(t)
  assert.deepEqual(Object.keys(map.methods).sort(), [...TOKENS].sort())
  assert.equal(map.methods['aa::ab'].status, 'identical')
  assert.equal(map.methods['ca::cb'].status, 'calleesChanged')
})

test('il-map maps a field by name, an obfuscated field by its place, and reports a removed field as missing', async (t) => {
  const { methods } = await mapTokens(t)
  assert.equal(methods['aa::score'].status, 'field')
  assert.equal(methods['aa::score'].new, 'ab::score')
  assert.equal(methods['aa::ad'].status, 'field')
  assert.equal(methods['aa::ad'].new, 'ab::ae')
  assert.equal(methods['FxGame::bonus'].status, 'missing')
  assert.equal(methods['FxGame::bonus'].new, null)
})

test('il-map passes a type of another assembly through as external', async (t) => {
  const entry = (await mapTokens(t)).methods['System.Math::Round']
  assert.equal(entry.status, 'external')
  assert.equal(entry.new, 'System.Math::Round')
})

test('il-map finds a namespaced game type by its short name and keeps that spelling', async (t) => {
  const entry = (await mapTokens(t)).methods['Big::ka']
  assert.equal(entry.status, 'identical')
  assert.equal(entry.new, 'Big::kb')
})

test('il-map maps obfuscated fields without a place by the methods that use them', async (t) => {
  const { methods } = await mapTokens(t)
  assert.equal(methods['ma::mb'].status, 'field')
  assert.equal(methods['ma::mb'].new, 'ma::mj')
  assert.equal(methods['ma::mc'].status, 'field')
  assert.equal(methods['ma::mc'].new, 'ma::mi')
  const fixture = await mapFixture(t)
  assert.equal(fixture.methods['ma::mf'].status, 'identical')
  assert.equal(fixture.methods['ma::mf'].unplacedFields, undefined)
})

test('il-map leaves a field with conflicting votes ambiguous and lists the votes', async (t) => {
  const { methods } = await mapTokens(t)
  const entry = methods['pa::pb']
  assert.equal(entry.status, 'ambiguous')
  assert.equal(entry.new, null)
  assert.deepEqual(entry.candidates.map(({ name, votes }) => ({ name, votes })), [{ name: 'pa::ph', votes: 1 }, { name: 'pa::pi', votes: 1 }])
  assert.equal((await mapFixture(t)).methods['pa::pe'].unplacedFields, true)
})

test('il-map reports a name the old build does not have as unknown', async (t) => {
  const entry = (await mapTokens(t)).methods['aa::nothing']
  assert.equal(entry.status, 'unknown')
  assert.equal(entry.new, null)
})

test('il-map maps overloads that all go to one new name as one method', async (t) => {
  const entry = (await mapTokens(t)).methods['fa::fc']
  assert.equal(entry.status, 'identical')
  assert.equal(entry.new, 'fb::fe')
  assert.deepEqual(Object.keys(entry.overloads).sort(), ['fa::fc(System.Int32)', 'fa::fc(System.String)'])
  // a new name is a Type::name dump-il and the tables can use; the candidate names the overload
  assert.equal(entry.overloads['fa::fc(System.String)'].new, 'fb::fe')
  assert.deepEqual(entry.overloads['fa::fc(System.String)'].candidates.map((candidate) => candidate.name), ['fb::fe(System.String)'])
})

test('il-map leaves a method ambiguous when only its new name is overloaded, and never writes a parameter list as a new name', async (t) => {
  const map = await mapFixture(t)
  const entry = map.methods['ra::rc']
  assert.equal(entry.status, 'ambiguous')
  assert.equal(entry.new, null)
  assert.deepEqual(entry.candidates.map((candidate) => candidate.name), ['rb::rd(System.Int32)'])
  for (const [name, mapped] of Object.entries(map.methods)) {
    assert.ok(!String(mapped.new ?? '').includes('('), `${name}: new ${mapped.new}`)
  }
})

test('il-map reports overloads that go to different new names as ambiguous', async (t) => {
  const entry = (await mapTokens(t)).methods['fa::fd']
  assert.equal(entry.status, 'ambiguous')
  assert.equal(entry.new, null)
  assert.deepEqual(entry.candidates.map((candidate) => candidate.name).sort(), ['fb::ff', 'fb::fg'])
  assert.equal(entry.overloads['fa::fd(System.Single)'].new, 'fb::fg')
})

// A local game snapshot: its build, its Assembly-CSharp.dll and the index the pipeline wrote for it.
function snapshotBuild(dir) {
  const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'))
  const index = path.join(ROOT, 'forensics', 'work', manifest.buildGuid, 'index.json')
  return { guid: manifest.buildGuid, createdAt: manifest.createdAt, dll: snapshotAssemblyPath(dir), index }
}

// The reviewed build (pipeline/expectations.json) and the most recently snapshotted other build,
// when both have their assembly and index; otherwise null.
function realBuildPair() {
  const reviewedDir = reviewedSnapshotDir()
  const snapshotsDir = path.join(ROOT, 'forensics', 'snapshots')
  if (!reviewedDir) return null
  const reviewed = snapshotBuild(reviewedDir)
  const newest = fs
    .readdirSync(snapshotsDir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(snapshotsDir, entry.name, 'manifest.json')))
    .map((entry) => snapshotBuild(path.join(snapshotsDir, entry.name)))
    .filter((build) => build.guid !== reviewed.guid)
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))[0]
  const usable = (build) => build?.dll && fs.existsSync(build.index)
  return usable(reviewed) && usable(newest) ? { oldBuild: reviewed, newBuild: newest } : null
}

const realPair = realBuildPair()

test('il-map runs on the real snapshots', { ...skipUnless(realPair, 'requires the reviewed and a newer game snapshot with their indexes') }, async (t) => {
  const { oldBuild, newBuild } = realPair
  const [oldIndex, newIndex] = [oldBuild, newBuild].map((build) => JSON.parse(fs.readFileSync(build.index, 'utf8')))
  const nameOf = (entry) => `${entry.declaringType}::${entry.name}`
  const kinds = Object.keys(oldIndex.amountMethods)
  assert.deepEqual(kinds.sort(), ['milestone', 'synergy'])

  const map = await runIlMap(t, oldBuild.dll, newBuild.dll, kinds.map((kind) => nameOf(oldIndex.amountMethods[kind])))
  for (const kind of kinds) {
    const entry = map.methods[nameOf(oldIndex.amountMethods[kind])]
    assert.equal(entry.new, nameOf(newIndex.amountMethods[kind]), `${kind}: ${JSON.stringify(entry)}`)
  }
})
