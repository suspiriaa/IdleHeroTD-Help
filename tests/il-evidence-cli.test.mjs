// The il-evidence CLI on a made-up repository in a temporary folder: remap writes nothing while a
// ref is unresolved, writes names and build guids once everything resolves, and refuses a map made
// for another build; dump moves the research il/ folder aside and dumps the mapped new methods.
import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { promisify } from 'node:util'
import { buildGameIl, buildMapFixture, runGameIl } from '../scripts/pipeline/tools.mjs'
import { ROOT } from './helpers/env.mjs'

const CLI = path.join(ROOT, 'scripts', 'pipeline', 'il-evidence.mjs')
const OLD_BUILD = 'a'.repeat(32)
const NEW_BUILD = 'b'.repeat(32)
const run = promisify(execFile)
const sha256 = (data) => crypto.createHash('sha256').update(data).digest('hex')

async function cli(args) {
  try {
    const { stdout, stderr } = await run(process.execPath, [CLI, ...args], { windowsHide: true })
    return { code: 0, stdout, stderr }
  } catch (error) {
    return { code: error.code, stdout: error.stdout, stderr: error.stderr }
  }
}

function tempRoot(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-il-evidence-'))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  return dir
}

function write(root, file, text) {
  fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true })
  fs.writeFileSync(path.join(root, file), text)
}

// A repository with two cited tables, the reviewed build in expectations.json and a snapshot of the
// new build; the map is made for that snapshot.
function fakeRepository(t) {
  const root = tempRoot(t)
  write(root, 'pipeline/expectations.json', JSON.stringify({ buildGuid: OLD_BUILD }))
  write(root, 'pipeline/team-model/goals.json', `{\n  "buildGuid": "${OLD_BUILD}",\n  "evidence": "cl::bju IL_0069; ci::bdm IL_0010"\n}\n`)
  write(root, 'pipeline/upgrade-model.json', `{\n  "buildGuid": "${OLD_BUILD}",\n  "il": "cl::bju IL_0001"\n}\n`)
  write(root, 'pipeline/neutral-context.json', '{ "why": "System.Math::Round" }\n')
  const assembly = 'not really an assembly'
  write(root, `forensics/snapshots/${NEW_BUILD}/IdleHeroTD_Data/Managed/Assembly-CSharp.dll`, assembly)
  const oldAssembly = 'not really the old assembly'
  write(root, `forensics/snapshots/${OLD_BUILD}/IdleHeroTD_Data/Managed/Assembly-CSharp.dll`, oldAssembly)
  const map = {
    old: { assemblySha256: sha256(oldAssembly) },
    new: { assemblySha256: crypto.createHash('sha256').update(assembly).digest('hex') },
    types: { cl: 'cl', ci: 'ci' },
    methods: {
      'cl::bju': { status: 'identical', new: 'cl::bkb' },
      'ci::bdm': { status: 'changed', new: 'ci::bdr' },
      'System.Math::Round': { status: 'external', new: 'System.Math::Round' },
    },
  }
  write(root, 'map.json', JSON.stringify(map))
  write(root, 'none.json', '{}')
  write(root, 'confirmed.json', JSON.stringify({ 'ci::bdm': 'ci::bdr' }))
  return root
}

const read = (root, file) => fs.readFileSync(path.join(root, file), 'utf8')
const remapArgs = (root, confirmed, ...more) =>
  ['remap', '--root', root, '--map', path.join(root, 'map.json'), '--confirmed', path.join(root, confirmed), '--new-build', NEW_BUILD, ...more]

test('remap writes nothing while a ref is unresolved', async (t) => {
  const root = fakeRepository(t)
  const before = ['pipeline/team-model/goals.json', 'pipeline/upgrade-model.json'].map((file) => read(root, file))
  const { code, stderr } = await cli(remapArgs(root, 'none.json'))
  assert.equal(code, 1)
  assert.match(stderr, /ci::bdm \(changed\)/)
  assert.match(stderr, /nothing was written/)
  assert.deepEqual(['pipeline/team-model/goals.json', 'pipeline/upgrade-model.json'].map((file) => read(root, file)), before)
})

test('remap writes the new names and build guid once every ref resolves', async (t) => {
  const root = fakeRepository(t)
  const { code } = await cli(remapArgs(root, 'confirmed.json'))
  assert.equal(code, 0)
  assert.equal(read(root, 'pipeline/team-model/goals.json'), `{\n  "buildGuid": "${NEW_BUILD}",\n  "evidence": "cl::bkb IL_0069; ci::bdr IL_0010"\n}\n`)
  assert.equal(read(root, 'pipeline/upgrade-model.json'), `{\n  "buildGuid": "${NEW_BUILD}",\n  "il": "cl::bkb IL_0001"\n}\n`)
  assert.equal(read(root, 'pipeline/neutral-context.json'), '{ "why": "System.Math::Round" }\n')
})

test('remap --only rewrites only the tables it names', async (t) => {
  const root = fakeRepository(t)
  const untouched = read(root, 'pipeline/team-model/goals.json')
  const { code } = await cli(remapArgs(root, 'none.json', '--only', 'upgrade-model.json'))
  assert.equal(code, 0)
  assert.match(read(root, 'pipeline/upgrade-model.json'), /cl::bkb/)
  assert.equal(read(root, 'pipeline/team-model/goals.json'), untouched)
})

const TABLES = ['pipeline/team-model/goals.json', 'pipeline/upgrade-model.json', 'pipeline/neutral-context.json']
const contents = (root) => TABLES.map((file) => read(root, file))

test('second remap run refuses and changes nothing', async (t) => {
  const root = fakeRepository(t)
  assert.equal((await cli(remapArgs(root, 'confirmed.json'))).code, 0)
  const once = contents(root)
  const { code, stderr } = await cli(remapArgs(root, 'confirmed.json'))
  assert.equal(code, 1)
  assert.match(stderr, /already on the new build/)
  assert.deepEqual(contents(root), once)
})

test('a table already on the new build is refused', async (t) => {
  const root = fakeRepository(t)
  write(root, 'pipeline/team-model/goals.json', `{\n  "buildGuid": "${NEW_BUILD}",\n  "evidence": "cl::bkb IL_0069"\n}\n`)
  const before = contents(root)
  const { code, stderr } = await cli(remapArgs(root, 'confirmed.json'))
  assert.equal(code, 1)
  assert.match(stderr, /goals\.json.*already on the new build/)
  assert.deepEqual(contents(root), before)
})

test('remap --only refuses a file without a buildGuid field, which only a full remap may move', async (t) => {
  const root = fakeRepository(t)
  const before = contents(root)
  const { code, stderr } = await cli(remapArgs(root, 'confirmed.json', '--only', 'neutral-context.json'))
  assert.equal(code, 1)
  assert.match(stderr, /neutral-context\.json has no buildGuid field/)
  assert.deepEqual(contents(root), before)
})

test('remap refuses confirmed refs no table cites and new names the new build lacks', async (t) => {
  const root = fakeRepository(t)
  const before = contents(root)
  write(root, 'typo.json', JSON.stringify({ 'ci::bdm': 'ci::bdr', 'ci::bdmm': 'ci::bdr' }))
  const typo = await cli(remapArgs(root, 'typo.json'))
  assert.equal(typo.code, 1)
  assert.match(typo.stderr, /no table cites: ci::bdmm/)
  write(root, 'unknown.json', JSON.stringify({ 'ci::bdm': 'ci::zzz' }))
  const unknown = await cli(remapArgs(root, 'unknown.json'))
  assert.equal(unknown.code, 1)
  assert.match(unknown.stderr, /not in the new build: ci::zzz/)
  assert.deepEqual(contents(root), before)
})

test('remap refuses a map made for another build', async (t) => {
  const root = fakeRepository(t)
  write(root, `forensics/snapshots/${NEW_BUILD}/IdleHeroTD_Data/Managed/Assembly-CSharp.dll`, 'another build')
  const { code, stderr } = await cli(remapArgs(root, 'confirmed.json'))
  assert.equal(code, 1)
  assert.match(stderr, /not made for build/)
})

// The snapshots of both builds: a map is applied only between the builds it was made for.
function snapshots(root, oldDll, newDll) {
  for (const [build, dll] of [[OLD_BUILD, oldDll], [NEW_BUILD, newDll]]) {
    const target = path.join(root, `forensics/snapshots/${build}/IdleHeroTD_Data/Managed/Assembly-CSharp.dll`)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.copyFileSync(dll, target)
  }
}

test('dump finds every research il/ folder, moves it aside and dumps each mapped method under its new name', async (t) => {
  const root = tempRoot(t)
  const [oldDll, newDll, gameIl] = await Promise.all([buildMapFixture('Old'), buildMapFixture('New'), buildGameIl()])
  const research = path.join(root, 'forensics', 'research', '2026-11-30-copy-cap', 'probes')
  fs.mkdirSync(path.join(research, 'il'), { recursive: true })
  fs.writeFileSync(path.join(research, 'il', 'BUILD'), `${OLD_BUILD}\n`)
  for (const [ref, file] of [['aa::ab', 'aa__ab.il.txt'], ['ea::ec', 'ea__ec.il.txt']]) {
    await runGameIl(['dump-il', '--assembly', oldDll, '--method-name', ref, '--out', path.join(research, 'il', file)])
  }
  snapshots(root, oldDll, newDll)
  const mapFile = path.join(root, 'map.json')
  await runGameIl(['il-map', '--old', oldDll, '--new', newDll, '--out', mapFile])

  const { code, stdout, stderr } = await cli(['dump', '--root', root, '--map', mapFile, '--new-build', NEW_BUILD, '--gameil', gameIl])
  assert.equal(code, 0, stdout)
  assert.match(stderr, /WARNING: forensics\/research\/2026-11-30-copy-cap\/probes: 1 old dump not mapped/)
  assert.deepEqual(fs.readdirSync(path.join(research, `il.${OLD_BUILD}`)).sort(), ['BUILD', 'aa__ab.il.txt', 'ea__ec.il.txt'])
  assert.deepEqual(fs.readdirSync(path.join(research, 'il')).sort(), ['BUILD', 'ab__ac.il.txt'])
  assert.equal(read(research, 'il/BUILD'), `${NEW_BUILD}\n`)
  assert.match(read(research, 'il/ab__ac.il.txt'), /^METHOD System\.Int32 ab::ac\(System\.Int32\)/)
  assert.match(stdout, /not mapped: ea::ec: missing/)
})

test('dump with a failed dump writes no BUILD, marks il/ with the build it came from, and a later run resumes from that mark', async (t) => {
  const root = tempRoot(t)
  const [oldDll, newDll, gameIl] = await Promise.all([buildMapFixture('Old'), buildMapFixture('New'), buildGameIl()])
  const research = path.join(root, 'forensics', 'research', '2026-10-27-save-economy')
  fs.mkdirSync(path.join(research, 'il'), { recursive: true })
  fs.writeFileSync(path.join(research, 'il', 'BUILD'), `${OLD_BUILD}\n`)
  for (const [ref, file] of [['aa::ab', 'aa__ab.il.txt'], ['ca::cb', 'ca__cb.il.txt']]) {
    await runGameIl(['dump-il', '--assembly', oldDll, '--method-name', ref, '--out', path.join(research, 'il', file)])
  }
  snapshots(root, oldDll, newDll)
  const mapFile = path.join(root, 'map.json')
  await runGameIl(['il-map', '--old', oldDll, '--new', newDll, '--out', mapFile])
  const map = JSON.parse(fs.readFileSync(mapFile, 'utf8'))
  const broken = structuredClone(map)
  broken.methods['ca::cb'] = { ...map.methods['ca::cb'], new: 'cg::nothing' }
  fs.writeFileSync(mapFile, JSON.stringify(broken))
  const args = ['dump', '--root', root, '--map', mapFile, '--new-build', NEW_BUILD, '--gameil', gameIl]

  const failed = await cli(args)
  assert.equal(failed.code, 1)
  assert.match(failed.stdout, /failed: cg::nothing/)
  assert.ok(!fs.existsSync(path.join(research, 'il', 'BUILD')), 'no BUILD while a dump is missing')
  assert.deepEqual(fs.readdirSync(path.join(research, 'il')).sort(), ['FROM', 'ab__ac.il.txt'])
  assert.deepEqual(JSON.parse(read(research, 'il/FROM')), { from: `il.${OLD_BUILD}`, to: NEW_BUILD })
  // an older build's moved folder next to it: the mark, not a count of moved folders, says where to resume from
  fs.mkdirSync(path.join(research, `il.${'c'.repeat(32)}`))

  fs.writeFileSync(path.join(research, 'il', 'ab__ac.il.txt'), 'kept')
  fs.writeFileSync(mapFile, JSON.stringify(map))
  const resumed = await cli(args)
  assert.equal(resumed.code, 0, resumed.stdout + resumed.stderr)
  assert.deepEqual(fs.readdirSync(path.join(research, 'il')).sort(), ['BUILD', 'ab__ac.il.txt', 'cg__ch.il.txt'])
  assert.equal(read(research, 'il/ab__ac.il.txt'), 'kept')
  assert.equal(read(research, 'il/BUILD'), `${NEW_BUILD}\n`)
})

test('remap --dry-run lists what stands in the way and writes nothing', async (t) => {
  const root = fakeRepository(t)
  const before = contents(root)
  const open = await cli(remapArgs(root, 'none.json', '--dry-run'))
  assert.equal(open.code, 1)
  assert.match(open.stderr, /pipeline\/team-model\/goals\.json: ci::bdm \(changed\)/)
  assert.deepEqual(contents(root), before)

  const clear = await cli(remapArgs(root, 'confirmed.json', '--dry-run'))
  assert.equal(clear.code, 0, clear.stderr)
  assert.match(clear.stdout, /dry run: 2 of 3 files would be rewritten; nothing was written/)
  assert.deepEqual(contents(root), before)
})

test('remap accepts a confirmed new name that is a field of the new build, and refuses one that is nothing', async (t) => {
  const root = tempRoot(t)
  const newDll = await buildMapFixture('New')
  write(root, 'pipeline/expectations.json', JSON.stringify({ buildGuid: OLD_BUILD }))
  write(root, 'pipeline/team-model/goals.json', `{\n  "buildGuid": "${OLD_BUILD}",\n  "il": "aa::score IL_0001"\n}\n`)
  const snapshot = path.join(root, `forensics/snapshots/${NEW_BUILD}/IdleHeroTD_Data/Managed/Assembly-CSharp.dll`)
  fs.mkdirSync(path.dirname(snapshot), { recursive: true })
  fs.copyFileSync(newDll, snapshot)
  const sha = crypto.createHash('sha256').update(fs.readFileSync(snapshot)).digest('hex')
  write(root, `forensics/snapshots/${OLD_BUILD}/IdleHeroTD_Data/Managed/Assembly-CSharp.dll`, 'old')
  write(root, 'map.json', JSON.stringify({ old: { assemblySha256: sha256('old') }, new: { assemblySha256: sha }, types: { aa: 'ab' }, methods: { 'aa::score': { status: 'ambiguous', new: null } } }))
  write(root, 'field.json', JSON.stringify({ 'aa::score': 'ab::score' }))
  write(root, 'nothing.json', JSON.stringify({ 'aa::score': 'ab::nothing' }))

  const refused = await cli(remapArgs(root, 'nothing.json', '--dry-run'))
  assert.equal(refused.code, 1)
  assert.match(refused.stderr, /not in the new build: ab::nothing/)
  const accepted = await cli(remapArgs(root, 'field.json', '--dry-run'))
  assert.equal(accepted.code, 0, accepted.stderr)
})

test('remap refuses a map whose old assembly is not the old build snapshot', async (t) => {
  const root = fakeRepository(t)
  write(root, `forensics/snapshots/${OLD_BUILD}/IdleHeroTD_Data/Managed/Assembly-CSharp.dll`, 'a third build')
  const before = contents(root)
  const { code, stderr } = await cli(remapArgs(root, 'confirmed.json'))
  assert.equal(code, 1)
  assert.match(stderr, /not made from build a{32} \(its old assembly differs\)/)
  assert.deepEqual(contents(root), before)
})

test('remap lists refs the map lacks outside System, UnityEngine, CodeStage and the game types, and writes nothing', async (t) => {
  const root = fakeRepository(t)
  write(root, 'pipeline/team-model/goals.json', `{\n  "buildGuid": "${OLD_BUILD}",\n  "evidence": "cl::bju IL_0069; BigDouble::cfx; UnityEngine.Time::get_deltaTime"\n}\n`)
  const before = contents(root)
  const { code, stderr } = await cli(remapArgs(root, 'none.json'))
  assert.equal(code, 1)
  assert.match(stderr, /goals\.json: refs the map does not know: BigDouble::cfx/)
  assert.doesNotMatch(stderr, /UnityEngine\.Time::get_deltaTime/)
  assert.deepEqual(contents(root), before)
})

test('dump refuses a map whose old assembly is not the build of the il/ folders', async (t) => {
  const root = tempRoot(t)
  const [oldDll, newDll, gameIl] = await Promise.all([buildMapFixture('Old'), buildMapFixture('New'), buildGameIl()])
  const research = path.join(root, 'forensics', 'research', '2026-10-27-save-economy')
  fs.mkdirSync(path.join(research, 'il'), { recursive: true })
  fs.writeFileSync(path.join(research, 'il', 'BUILD'), `${OLD_BUILD}\n`)
  snapshots(root, newDll, newDll)
  const mapFile = path.join(root, 'map.json')
  await runGameIl(['il-map', '--old', oldDll, '--new', newDll, '--out', mapFile])
  const { code, stderr } = await cli(['dump', '--root', root, '--map', mapFile, '--new-build', NEW_BUILD, '--gameil', gameIl])
  assert.equal(code, 1)
  assert.match(stderr, /not made from build a{32}/)
  assert.deepEqual(fs.readdirSync(research), ['il'], 'nothing moved')
})
