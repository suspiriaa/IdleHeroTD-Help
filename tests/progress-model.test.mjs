// pipeline/progress-model.json: the preset a map loads, the gates of an ascension and the weekly tasks. The
// first tests check the table's shape, the last ones re-read every cited instruction from the local IL dumps
// (forensics/research/2026-12-24-v17-1/next-steps/il/, skipped without them).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const MODEL = readJson(path.join(ROOT, 'pipeline', 'progress-model.json'))
const EXPECTATIONS = readJson(path.join(ROOT, 'pipeline', 'expectations.json'))
const GAME_DATA = readJson(path.join(ROOT, 'src', 'data', 'game-data.json'))
const SKILLS = ['skills-damage', 'skills-economy', 'skills-support'].map((name) => readJson(path.join(ROOT, 'pipeline', 'team-model', `${name}.json`)).skills)
const IL_DIR = path.join(ROOT, 'forensics', 'research', '2026-12-24-v17-1', 'next-steps', 'il')
const LOCAL = { ...skipUnless(fs.existsSync(path.join(IL_DIR, 'BUILD')), 'requires the local IL dumps in forensics/') }
const IL_REF = /^[\w.]+::[\w.]+ IL_[0-9A-F]{4}$/
const PARAM_KINDS = ['map', 'hero', 'spell']
const enumValueOf = (heroId) => SKILLS.map((skills) => skills[heroId]?.enumValue).find((value) => value !== undefined)

/** Every { il } reference of the table, with its JSON path. */
function* ilRefs(node, where) {
  if (typeof node === 'string' && /::/.test(node) && / IL_/.test(node) && !/ /.test(node.replace(/ IL_[0-9A-F]{4}$/, ''))) yield [where, node]
  if (node === null || typeof node !== 'object') return
  for (const [key, value] of Object.entries(node)) {
    if (key === 'evidence' || key === 'rule') continue
    yield* ilRefs(value, `${where}.${key}`)
  }
}

test('the table is of the reviewed build and names each instruction it reads', () => {
  assert.equal(MODEL.buildGuid, EXPECTATIONS.buildGuid)
  const refs = [...ilRefs(MODEL, 'model')]
  assert.ok(refs.length >= 20, `${refs.length} references`)
  for (const [where, ref] of refs) assert.match(ref, IL_REF, where)
  for (const section of [MODEL.defaultPreset, MODEL.ascension, MODEL.weeklyTasks]) assert.equal(section.status, 'verified')
})

test('the weekly tasks list the 26 members of WeeklyTasks once each, and name the param of four of them', () => {
  const { members, params, stars, saveFields } = MODEL.weeklyTasks
  assert.equal(members.length, 26)
  assert.equal(new Set(members).size, members.length)
  for (const [task, param] of Object.entries(params)) {
    assert.ok(members.includes(task), task)
    assert.ok(PARAM_KINDS.includes(param.kind), `${task}: ${param.kind}`)
  }
  assert.deepEqual(Object.keys(saveFields).sort(), ['current', 'param', 'required', 'tier', 'type'])
  assert.equal(stars.value, 3)
})

test('the ascension gates name heroes of the game data', () => {
  const ids = GAME_DATA.heroes.map((hero) => hero.id)
  const { panel, limit } = MODEL.ascension
  for (const hero of limit.oneOf.heroes) assert.ok(ids.includes(hero), hero)
  assert.equal(panel.heroesAtRank.count, ids.length, 'the panel counts every hero')
  assert.ok(limit.leaveAtRank.value < MODEL.ascension.hero.rank)
})

// ---- the IL dumps (forensics/, not in git) ----
const ilCache = new Map()
function rowsOf(method) {
  if (!ilCache.has(method)) {
    assert.equal(fs.readFileSync(path.join(IL_DIR, 'BUILD'), 'utf8').trim(), MODEL.buildGuid, 'the dumps are of the table build')
    const text = fs.readFileSync(path.join(IL_DIR, `${method.replace('::', '__')}.il.txt`), 'utf8')
    ilCache.set(method, text.split(/\r?\n/).map((line) => /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)).filter(Boolean).map((m) => ({ off: m[1], op: m[2], arg: m[3] ?? '' })))
  }
  return ilCache.get(method)
}
function at(ref) {
  const [method, off] = ref.split(' IL_')
  const rows = rowsOf(method)
  const i = rows.findIndex((row) => row.off === off)
  assert.ok(i >= 0, `${ref}: no such instruction`)
  return { rows, i, row: rows[i] }
}
const intOf = (row) => (/^ldc\.i4\.(\d)$/.test(row.op) ? Number(row.op.at(-1)) : /^ldc\.i4(\.s)?$/.test(row.op) ? Number(row.arg) : null)
const field = (row) => row.arg.split(' ').at(-1)
const calls = (row, name) => /^call/.test(row.op) && row.arg.includes(`${name}(`)

test('the default preset of the map in play is loaded when a run starts', LOCAL, () => {
  const { il, saveField, mapField } = MODEL.defaultPreset
  const read = at(il.read)
  assert.equal(field(read.row), `bt::${saveField}`)
  assert.equal(field(read.rows[read.i + 2]), `bt::${mapField}`)
  assert.match(at(il.test).row.op, /^ble/)
  assert.ok(calls(at(il.load).row, 'gi::bvz'), `${il.load}: loads the preset`)
})

test('the ascension gates are re-read from the panel, the counter and the rank-up', LOCAL, () => {
  const { panel, hero, limit, reset } = MODEL.ascension
  const ranks = at(panel.heroRanks.il)
  assert.equal(intOf(ranks.row), panel.heroRanks.atLeast)
  assert.equal(field(ranks.rows[ranks.i - 1]), `bt::${panel.heroRanks.saveField}`)
  const rank = at(panel.heroesAtRank.il.rank)
  assert.equal(intOf(rank.row), panel.heroesAtRank.rank)
  assert.ok(calls(rank.rows[rank.i + 1], 'ci::bdu'))
  assert.equal(intOf(at(panel.heroesAtRank.il.count).row), panel.heroesAtRank.count)
  assert.equal(field(at(panel.heroesAtRank.il.counter).row), `cp::${panel.heroesAtRank.field}`)
  const ascended = at(panel.orAscended.il)
  assert.equal(field(ascended.row), `bt::${panel.orAscended.saveField}`)
  assert.equal(intOf(ascended.rows[ascended.i + 1]), panel.orAscended.above)
  assert.equal(intOf(at(hero.il).row), hero.rank)
  assert.equal(intOf(at(limit.il.max).row), limit.max)
  assert.deepEqual(limit.oneOf.il.map((ref) => intOf(at(ref).row)), limit.oneOf.heroes.map(enumValueOf))
  assert.equal(intOf(at(limit.leaveAtRank.il).row), limit.leaveAtRank.value)
  assert.ok(calls(at(limit.il.add).row, 'List`1<HeroId>::Add'), 'an ascension adds the hero')
  assert.ok(calls(at(limit.il.remove).row, 'List`1<HeroId>::Remove'), 'the rank-up removes it')
  assert.equal(field(at(reset.il).row), 'cp::rank')
})

test('the weekly task members and their params are re-read from the enum and the cell text', LOCAL, () => {
  const { members, params, stars } = MODEL.weeklyTasks
  const listed = fs.readFileSync(path.join(IL_DIR, `${MODEL.weeklyTasks.enum}.enum.txt`), 'utf8').split(/\r?\n/)
    .map((line) => /^static public WeeklyTasks (\w+) = (\d+)$/.exec(line)).filter(Boolean).map((m) => [m[1], Number(m[2])])
  assert.deepEqual(listed, members.map((name, value) => [name, value]))
  const readers = { map: 'ci::bjv', spell: 'ci::bjx' }
  for (const [task, param] of Object.entries(params)) {
    const { row, rows, i } = at(param.il)
    if (param.kind === 'hero') {
      assert.ok(calls(row, 'List`1<cl>::get_Item') && field(rows[i - 2]) === 'cq::listAllHeroPrefabs', `${task}: the hero of the param`)
    } else {
      assert.ok(calls(row, readers[param.kind]), `${task}: ${readers[param.kind]}`)
    }
    const title = rows.slice(0, i).reverse().find((r) => r.op === 'ldstr' && /_title"$/.test(r.arg))
    assert.equal(title?.arg, `"MissionsWeeklyCell_${task}_title"`, `${param.il} is in the cell text of ${task}`)
  }
  assert.equal(intOf(at(stars.il).row), stars.value)
})
