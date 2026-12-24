// Carries the model tables' IL evidence from one game build to the next, after `GameIl il-map`
// mapped the old build's methods onto the new one (the rules are in il-evidence-lib.mjs):
//
//   list   --out <file>                         every Type::member ref the tables cite, one per line
//   report --map <il-map.json> --out <md> [--callees <il-map.json>]
//                                               status counts and every ref that needs a person
//   dump   --map <il-map.json> --new-build <guid> [--gameil <GameIl.dll>]
//                                               moves each research il/ folder (every forensics/research
//                                               folder whose il/ holds BUILD) to il.<old build>/ and dumps
//                                               the mapped new methods into a fresh il/, marked by il/FROM
//                                               (the moved folder and the new build) until il/BUILD is
//                                               written once every dump succeeded; a later run resumes from
//                                               that mark and dumps only what is still missing
//   remap  --map <il-map.json> --confirmed <json> --new-build <guid> [--old-build <guid>] [--only <file,…>] [--gameil <dll>] [--dry-run]
//                                               rewrites the tables to the new names; writes nothing
//                                               while any ref is unresolved, any table is not on the old
//                                               build, or any confirmed name is unknown; --dry-run lists
//                                               all of that and never writes (exit 0 when nothing stands
//                                               in the way, 1 otherwise)
//                                               refs a table cites that the map lacks and that are not game
//                                               types, System, UnityEngine or CodeStage stand in the way too;
//                                               the originals go to forensics/backups/<stamp>-remap/ first and
//                                               come back from there when a replacement fails
//
// Every command also takes --root <dir> (the repository by default). Read-only toward the game.
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { promisify } from 'node:util'
import {
  buildGuids, citedRefs, evidenceReport, foreignRefs, ilFileName, knownNewNames, refFromIlHeader, refLocations, remapText,
  replaceBuildGuid, reportStatus,
} from './il-evidence-lib.mjs'
import { writeTables } from './il-evidence-write.mjs'
import { buildGameIl } from './tools.mjs'

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..')
const TEAM_MODEL_DIR = path.join('pipeline', 'team-model')
const SINGLE_TABLES = [path.join('pipeline', 'upgrade-model.json'), path.join('pipeline', 'neutral-context.json')]
const RESEARCH_ROOT = path.join('forensics', 'research')
// il/FROM: the moved folder a dump reads from and the build it dumps for, while il/BUILD is not written.
const FROM_FILE = 'FROM'
const MOVED_IL = /^il\.[0-9a-f]{32}$/
// Dumps run as separate GameIl processes; a few at a time keeps the machine responsive.
const DUMP_CONCURRENCY = 4
const DUMPED_STATUSES = new Set(['identical', 'calleesChanged', 'changed'])
const GUID = /^[0-9a-f]{32}$/
const OPTIONS = {
  list: ['out'],
  report: ['map', 'out', 'callees'],
  dump: ['map', 'new-build', 'gameil'],
  remap: ['map', 'confirmed', 'new-build', 'old-build', 'only', 'gameil'],
}
// Options that take no value.
const FLAGS = { remap: ['dry-run'] }
const runFile = promisify(execFile)

class UsageError extends Error {}

function parseArgs(argv) {
  const [command, ...rest] = argv
  if (!Object.hasOwn(OPTIONS, command ?? '')) throw new UsageError(`Unknown command '${command ?? ''}'.`)
  const allowed = new Set([...OPTIONS[command], 'root'])
  const flags = new Set(FLAGS[command] ?? [])
  const options = {}
  for (let i = 0; i < rest.length; i += 2) {
    const name = rest[i]?.startsWith('--') ? rest[i].slice(2) : null
    if (name && flags.has(name)) {
      options[name] = true
      i--
      continue
    }
    if (!name || !allowed.has(name)) throw new UsageError(`Unexpected argument '${rest[i]}'.`)
    if (rest[i + 1] === undefined || rest[i + 1].startsWith('--')) throw new UsageError(`Option '--${name}' needs a value.`)
    options[name] = rest[i + 1]
  }
  return { command, options }
}

function requireOption(options, name) {
  if (options[name] === undefined) throw new UsageError(`Missing required option '--${name}'.`)
  return options[name]
}

function requireGuid(options, name) {
  const value = requireOption(options, name)
  if (!GUID.test(value)) throw new UsageError(`--${name} must be a 32-digit lowercase hex build guid.`)
  return value
}

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const toPosix = (file) => file.split(path.sep).join('/')

/** The tables that cite IL evidence, relative to the root, in a fixed order. */
function evidenceFiles(root) {
  const teamModel = fs.readdirSync(path.join(root, TEAM_MODEL_DIR))
    .filter((name) => name.endsWith('.json'))
    .sort()
    .map((name) => path.join(TEAM_MODEL_DIR, name))
  return [...teamModel, ...SINGLE_TABLES].filter((file) => fs.existsSync(path.join(root, file)))
}

function snapshotAssembly(root, build) {
  return path.join(root, 'forensics', 'snapshots', build, 'IdleHeroTD_Data', 'Managed', 'Assembly-CSharp.dll')
}

function snapshotSha(root, build) {
  const dll = snapshotAssembly(root, build)
  if (!fs.existsSync(dll)) throw new Error(`No snapshot of build ${build}: ${dll}`)
  return { dll, sha: crypto.createHash('sha256').update(fs.readFileSync(dll)).digest('hex') }
}

// A map is only applied to the build it was made for, from the build it was made from.
function checkMapBuild(map, root, build) {
  const { dll, sha } = snapshotSha(root, build)
  if (map.new?.assemblySha256 !== sha) throw new Error(`The map was not made for build ${build} (its new assembly differs).`)
  return dll
}

function checkMapOldBuild(map, root, build) {
  if (map.old?.assemblySha256 !== snapshotSha(root, build).sha) {
    throw new Error(`The map was not made from build ${build} (its old assembly differs).`)
  }
}

function list(root, options) {
  const refs = new Set()
  for (const file of evidenceFiles(root)) {
    for (const ref of citedRefs(fs.readFileSync(path.join(root, file), 'utf8'))) refs.add(ref)
  }
  const sorted = [...refs].sort()
  fs.writeFileSync(requireOption(options, 'out'), `${sorted.join('\n')}\n`)
  console.log(`${sorted.length} refs`)
}

function report(root, options) {
  const mapPath = requireOption(options, 'map')
  const map = readJson(mapPath)
  const locations = evidenceFiles(root).flatMap((file) => refLocations(readJson(path.join(root, file)), toPosix(file)))
  const calleeMap = options.callees ? readJson(options.callees) : map
  const title = `IL evidence: ${path.basename(mapPath)}`
  fs.writeFileSync(requireOption(options, 'out'), evidenceReport({ map, mapPath: toPosix(mapPath), locations, calleeMap, title }))
  const counts = {}
  for (const ref of new Set(locations.map((l) => l.ref))) counts[reportStatus(map, ref)] = (counts[reportStatus(map, ref)] ?? 0) + 1
  console.log(JSON.stringify(counts))
}

// Every research folder of the pipeline: one whose il/ holds BUILD, or FROM while a dump is half done, or
// (left by an older run) no mark but one moved il.<build>/ folder beside it.
function researchDirs(root) {
  const found = []
  const walk = (dir) => {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).filter((entry) => entry.isDirectory())
    const il = path.join(dir, 'il')
    if (entries.some((entry) => entry.name === 'il')
      && (fs.existsSync(path.join(il, 'BUILD')) || fs.existsSync(path.join(il, FROM_FILE)) || entries.some((entry) => MOVED_IL.test(entry.name)))) {
      found.push(dir)
    }
    for (const entry of entries) {
      if (entry.name !== 'il' && !MOVED_IL.test(entry.name)) walk(path.join(dir, entry.name))
    }
  }
  const top = path.join(root, RESEARCH_ROOT)
  if (fs.existsSync(top)) walk(top)
  return found.sort()
}

function readFrom(il, newBuild) {
  const mark = JSON.parse(fs.readFileSync(path.join(il, FROM_FILE), 'utf8'))
  if (!MOVED_IL.test(mark?.from ?? '') || !GUID.test(mark?.to ?? '')) throw new Error(`${il}/${FROM_FILE} is not a dump mark.`)
  if (mark.to !== newBuild) throw new Error(`${il} holds a half-done dump for build ${mark.to}, not ${newBuild}.`)
  return mark.from
}

// What a dump does with one research folder, decided before anything moves: skip it (il/ already holds
// the new build), start (move il/ to il.<its build>/) or resume (read from the moved folder il/FROM
// names; without a mark, from the one moved folder an older run left).
function planIlDir(dir, newBuild) {
  const il = path.join(dir, 'il')
  const buildFile = path.join(il, 'BUILD')
  if (fs.existsSync(buildFile)) {
    const current = fs.readFileSync(buildFile, 'utf8').trim()
    if (current === newBuild) return { action: 'skip' }
    if (!GUID.test(current)) throw new Error(`${buildFile} does not name a build.`)
    if (fs.existsSync(path.join(dir, `il.${current}`))) throw new Error(`${path.join(dir, `il.${current}`)} already exists; not moving ${il} over it.`)
    return { action: 'start', from: `il.${current}`, oldBuild: current }
  }
  if (fs.existsSync(path.join(il, FROM_FILE))) {
    const from = readFrom(il, newBuild)
    if (!fs.existsSync(path.join(dir, from))) throw new Error(`${il}/${FROM_FILE} names ${from}, which ${dir} lacks.`)
    return { action: 'resume', from, oldBuild: from.slice(3) }
  }
  const movedDirs = fs.readdirSync(dir).filter((name) => MOVED_IL.test(name) && name !== `il.${newBuild}`)
  if (movedDirs.length !== 1) throw new Error(`${il} has no BUILD or ${FROM_FILE} file and ${dir} has ${movedDirs.length} moved il folders.`)
  return { action: 'resume', from: movedDirs[0], oldBuild: movedDirs[0].slice(3) }
}

// Moves il/ aside for a start and marks the fresh il/ with where it reads from; returns that folder.
function openIlDir(dir, plan, newBuild) {
  const il = path.join(dir, 'il')
  if (plan.action === 'start') {
    fs.renameSync(il, path.join(dir, plan.from))
    fs.mkdirSync(il)
  } else {
    fs.mkdirSync(il, { recursive: true })
  }
  fs.writeFileSync(path.join(il, FROM_FILE), `${JSON.stringify({ from: plan.from, to: newBuild })}\n`)
  return path.join(dir, plan.from)
}

// What to dump for each old dump: the mapped new method (the closest candidate of a changed one),
// every candidate of an ambiguous one; anything else is listed as not mapped.
function dumpTargets(source, map) {
  const targets = new Map()
  const unmapped = []
  for (const name of fs.readdirSync(source).filter((n) => n.endsWith('.il.txt')).sort()) {
    const ref = refFromIlHeader(fs.readFileSync(path.join(source, name), 'utf8'))
    const entry = ref && Object.hasOwn(map.methods, ref) ? map.methods[ref] : undefined
    const news = entry && DUMPED_STATUSES.has(entry.status) && entry.new ? [entry.new]
      : entry?.status === 'ambiguous' ? (entry.candidates ?? []).map((c) => c.name) : []
    if (news.length === 0) unmapped.push(`${ref ?? name}: ${entry?.status ?? 'not in map'}`)
    for (const newRef of news) targets.set(newRef, ref)
  }
  return { targets, unmapped }
}

async function inPool(items, worker) {
  const queue = [...items]
  const run = async () => {
    while (queue.length > 0) await worker(queue.shift())
  }
  await Promise.all(Array.from({ length: Math.min(DUMP_CONCURRENCY, items.length) }, run))
}

// Dumps each target not in il/ yet. A dump goes to a temporary file first, so a file in il/ is
// always a whole dump and a later run can keep it.
async function dumpMissing(il, targets, assembly, gameIl) {
  const failed = []
  const missing = [...targets.keys()].filter((newRef) => !fs.existsSync(path.join(il, ilFileName(newRef))))
  await inPool(missing, async (newRef) => {
    const out = path.join(il, ilFileName(newRef))
    const temporary = `${out}.tmp`
    try {
      await runFile('dotnet', [gameIl, 'dump-il', '--assembly', assembly, '--method-name', newRef, '--out', temporary],
        { windowsHide: true, maxBuffer: 64 * 1024 * 1024 })
      fs.renameSync(temporary, out)
    } catch (error) {
      fs.rmSync(temporary, { force: true })
      failed.push(`${newRef} (for ${targets.get(newRef)}): ${String(error.stderr || error.message).trim().split('\n')[0]}`)
    }
  })
  return { dumped: missing.length - failed.length, kept: targets.size - missing.length, failed }
}

async function dump(root, options) {
  const newBuild = requireGuid(options, 'new-build')
  const map = readJson(requireOption(options, 'map'))
  const assembly = checkMapBuild(map, root, newBuild)
  const dirs = researchDirs(root)
  // Every folder is planned and every old build checked against the map before anything moves.
  const plans = dirs.map((dir) => ({ dir, relative: toPosix(path.relative(root, dir)), plan: planIlDir(dir, newBuild) }))
  for (const oldBuild of new Set(plans.filter(({ plan }) => plan.action !== 'skip').map(({ plan }) => plan.oldBuild))) {
    checkMapOldBuild(map, root, oldBuild)
  }
  if (dirs.length === 0) console.log(`no research il/ folder under ${toPosix(RESEARCH_ROOT)}`)
  const gameIl = options.gameil ?? (await buildGameIl())
  let failures = 0
  for (const { dir, relative, plan } of plans) {
    if (plan.action === 'skip') {
      console.log(`${relative}: il/ already holds build ${newBuild}, skipped`)
      continue
    }
    const source = openIlDir(dir, plan, newBuild)
    const il = path.join(dir, 'il')
    const { targets, unmapped } = dumpTargets(source, map)
    const { dumped, kept, failed } = await dumpMissing(il, targets, assembly, gameIl)
    if (failed.length === 0) {
      fs.writeFileSync(path.join(il, 'BUILD'), `${newBuild}\n`)
      fs.rmSync(path.join(il, FROM_FILE), { force: true })
    }
    failures += failed.length
    console.log(`${relative}: ${dumped} dumped, ${kept} kept, ${unmapped.length} not mapped, ${failed.length} failed`
      + (failed.length > 0 ? '; no il/BUILD written, run again once fixed' : ''))
    for (const line of [...unmapped.map((u) => `  not mapped: ${u}`), ...failed.map((f) => `  failed: ${f}`)]) console.log(line)
    if (unmapped.length > 0) {
      console.error(`WARNING: ${relative}: ${unmapped.length} old dump${unmapped.length === 1 ? '' : 's'} not mapped; il/ holds no new dump for ${unmapped.length === 1 ? 'it' : 'them'} (see the "not mapped" lines)`)
    }
  }
  return failures > 0 ? 1 : 0
}

function selectFiles(root, only) {
  const files = evidenceFiles(root)
  if (!only) return files
  return only.split(',').map((wanted) => {
    const match = files.find((file) => toPosix(file) === toPosix(wanted) || path.basename(file) === wanted)
    if (!match) throw new UsageError(`--only names '${wanted}', which is not an evidence table.`)
    return match
  })
}

function readConfirmed(file) {
  const confirmed = readJson(file)
  const bad = Object.entries(confirmed ?? {}).filter(([from, to]) => typeof to !== 'string' || !from.includes('::') || !to.includes('::'))
  if (!confirmed || typeof confirmed !== 'object' || Array.isArray(confirmed) || bad.length > 0) {
    throw new Error(`${file} must map old Type::member refs to new ones${bad.length ? `; bad: ${bad.map(([k]) => k).join(', ')}` : ''}.`)
  }
  return confirmed
}

// Every table that names a build must name the old one: a table already on the new build means a
// remap ran before, and running it again would move names a second time. A file without a buildGuid
// field (neutral-context.json) cannot show that, so it moves only in a full remap, where every table
// guards the run; --only may not name it.
function buildProblems(texts, oldBuild, newBuild, partial) {
  const problems = []
  for (const [file, text] of texts) {
    const guids = buildGuids(text)
    const other = guids.find((guid) => guid !== oldBuild)
    if (guids.length === 0 && partial) {
      problems.push(`${toPosix(file)} has no buildGuid field; it moves only in a full remap (without --only), which the tables' builds guard`)
    } else if (guids.includes(newBuild)) {
      problems.push(`${toPosix(file)} is already on the new build ${newBuild}`)
    } else if (other !== undefined) {
      problems.push(`${toPosix(file)} names build ${other}, not the old build ${oldBuild}`)
    }
  }
  if (!partial && ![...texts.values()].some((text) => buildGuids(text).length > 0)) {
    problems.push('no table names a build, so nothing guards against a second remap')
  }
  return problems
}

// Whether a Type::name is a method or a field of the assembly (GameIl member). An assembly the query
// cannot read answers no, so the name is refused.
async function memberExists(gameIl, assembly, ref) {
  try {
    const { stdout } = await runFile('dotnet', [gameIl, 'member', '--assembly', assembly, '--name', ref], { windowsHide: true })
    return JSON.parse(stdout).kind !== 'none'
  } catch {
    return false
  }
}

// A confirmed old ref no table cites is a typo; a confirmed new name must be one the map gives, or a
// method or field of the new build's assembly.
async function confirmedProblems(root, confirmed, map, assembly, gameIlOption) {
  const cited = new Set(evidenceFiles(root).flatMap((file) => citedRefs(fs.readFileSync(path.join(root, file), 'utf8'))))
  const uncited = Object.keys(confirmed).filter((ref) => !cited.has(ref)).sort()
  const known = knownNewNames(map)
  const unknown = [...new Set(Object.values(confirmed))].filter((ref) => !known.has(ref)).sort()
  const absent = []
  if (unknown.length > 0) {
    const gameIl = gameIlOption ?? (await buildGameIl())
    for (const ref of unknown) {
      if (!(await memberExists(gameIl, assembly, ref))) absent.push(ref)
    }
  }
  return [
    ...(uncited.length > 0 ? [`confirmed refs no table cites: ${uncited.join(', ')}`] : []),
    ...(absent.length > 0 ? [`confirmed new names not in the new build: ${absent.join(', ')} (no name the map gives, no method or field of the assembly)`] : []),
  ]
}

async function remap(root, options) {
  const newBuild = requireGuid(options, 'new-build')
  const oldBuild = options['old-build'] ?? readJson(path.join(root, 'pipeline', 'expectations.json')).buildGuid
  if (oldBuild === newBuild) throw new UsageError('The old build and the new build are the same.')
  const map = readJson(requireOption(options, 'map'))
  const assembly = checkMapBuild(map, root, newBuild)
  checkMapOldBuild(map, root, oldBuild)
  const confirmed = readConfirmed(requireOption(options, 'confirmed'))
  const texts = new Map(selectFiles(root, options.only).map((file) => [file, fs.readFileSync(path.join(root, file), 'utf8')]))
  const problems = [
    ...buildProblems(texts, oldBuild, newBuild, Boolean(options.only)),
    ...(await confirmedProblems(root, confirmed, map, assembly, options.gameil)),
    ...[...texts].flatMap(([file, text]) => {
      const foreign = foreignRefs(text, map, confirmed)
      return foreign.length > 0 ? [`${toPosix(file)}: refs the map does not know: ${foreign.join(', ')} (not a game type, not System, UnityEngine or CodeStage; confirm each or write it as the map names it)`] : []
    }),
  ]
  const results = [...texts].map(([file, before]) => {
    const moved = remapText(before, map, confirmed)
    const guids = replaceBuildGuid(moved.text, oldBuild, newBuild)
    return { file, before, after: guids.text, unresolved: moved.unresolved, guids: guids.count }
  })
  const open = results.filter((result) => result.unresolved.length > 0)
  for (const problem of problems) console.error(problem)
  for (const { file, unresolved } of open) {
    console.error(`${toPosix(file)}: ${unresolved.map((ref) => `${ref} (${reportStatus(map, ref)})`).join(', ')}`)
  }
  if (open.length > 0) console.error(`${open.reduce((n, r) => n + r.unresolved.length, 0)} unresolved refs.`)

  const changed = results.filter((result) => result.after !== result.before)
  const blocked = problems.length > 0 || open.length > 0
  if (options['dry-run']) {
    console.log(`dry run: ${changed.length} of ${results.length} files would be rewritten; nothing was written`)
    return blocked ? 1 : 0
  }
  if (blocked) {
    console.error('nothing was written.')
    return 1
  }
  const backup = writeTables(root, changed)
  console.log(`${changed.length} of ${results.length} files rewritten; ${results.reduce((n, r) => n + r.guids, 0)} buildGuid fields set to ${newBuild}; originals in ${toPosix(path.relative(root, backup))}`)
  return 0
}

async function main(argv) {
  const { command, options } = parseArgs(argv)
  const root = path.resolve(options.root ?? REPO_ROOT)
  if (command === 'list') return list(root, options) ?? 0
  if (command === 'report') return report(root, options) ?? 0
  if (command === 'dump') return (await dump(root, options)) ?? 0
  return remap(root, options)
}

main(process.argv.slice(2)).then(
  (code) => {
    process.exitCode = code
  },
  (error) => {
    console.error(`error: ${error.message}`)
    process.exitCode = error instanceof UsageError ? 2 : 1
  },
)
