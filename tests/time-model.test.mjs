// pipeline/time-model.json: the game speed, the per-hour rates the game measures, the offline pay and the rank
// exp curve. The first tests check the table's shape; the last ones re-read every cited instruction from the
// local IL dumps (forensics/research/2026-12-24-time-measure/il/, skipped without them).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const MODEL = readJson(path.join(ROOT, 'pipeline', 'time-model.json'))
const EXPECTATIONS = readJson(path.join(ROOT, 'pipeline', 'expectations.json'))
const IL_DIR = path.join(ROOT, 'forensics', 'research', '2026-12-24-time-measure', 'il')
const LOCAL = { ...skipUnless(fs.existsSync(path.join(IL_DIR, 'BUILD')), 'requires the local IL dumps in forensics/') }
const IL_REF = /^[\w.]+::[\w.]+ IL_[0-9A-F]{4}$/
const STATUSES = ['verified', 'inferred', 'modelChoice']

/** Every object of the table that carries an il object, with its JSON path. */
function* withIl(node, where) {
  if (node === null || typeof node !== 'object') return
  if (node.il && typeof node.il === 'object' && !Array.isArray(node.il)) yield [where, node]
  for (const [key, value] of Object.entries(node)) if (key !== 'il') yield* withIl(value, `${where}.${key}`)
}

/** Every instruction reference of an il object: [key, ref] pairs (a list gives one pair per entry). */
const refsOf = (il) => Object.entries(il).flatMap(([key, value]) => (Array.isArray(value) ? value.map((ref, at) => [`${key}[${at}]`, ref]) : [[key, value]]))

function* statusNodes(node, where) {
  if (node === null || typeof node !== 'object') return
  if ('status' in node) yield [where, node.status]
  for (const [key, value] of Object.entries(node)) yield* statusNodes(value, `${where}.${key}`)
}

test('the table is of the reviewed build, and every il names one instruction', () => {
  assert.equal(MODEL.buildGuid, EXPECTATIONS.buildGuid)
  const refs = [...withIl(MODEL, 'model')].flatMap(([where, node]) => refsOf(node.il).map(([key, ref]) => [`${where}.il.${key}`, ref]))
  assert.ok(refs.length >= 100, `${refs.length} references`)
  for (const [where, ref] of refs) assert.match(ref, IL_REF, where)
  const statuses = [...statusNodes(MODEL, 'model')]
  assert.ok(statuses.length >= 30)
  for (const [where, status] of statuses) assert.ok(STATUSES.includes(status), `${where}: ${status}`)
})

test('the rank exp steps ascend, the high steps follow them, every step is positive', () => {
  const { steps, highSteps, firstAbove, ascended } = MODEL.rankExp
  const thresholds = [firstAbove.value, ...steps.map((step) => step.threshold), ...highSteps.map((step) => step.threshold)]
  assert.deepEqual(thresholds, [...thresholds].sort((a, b) => a - b))
  assert.equal(new Set(thresholds).size, thresholds.length)
  for (const step of [...steps, ...highSteps, ascended.ownStep]) assert.ok(step.step > 0, String(step.threshold))
  assert.deepEqual(ascended.ownStep, { ...ascended.ownStep, threshold: highSteps[0].threshold, step: highSteps[0].step })
})

test('the offline caps, the minimum and the rate ramp are in order', () => {
  const { capSeconds, capSecondsWithPerk, minimumSeconds } = MODEL.offline
  assert.ok(minimumSeconds.value < capSeconds.value && capSeconds.value < capSecondsWithPerk.value)
  assert.equal(capSeconds.value / 3600, 8, 'the offline cap the game shows: 8 hours')
  const { rampStart, rampPerMinute, rampMax, rampScale } = MODEL.rates
  assert.ok(rampStart.value < rampMax.value && rampPerMinute.value > 0)
  assert.equal(rampMax.value * rampScale.value, 1)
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
/** The constant an ldc instruction loads, or null for any other instruction. */
function constantOf(row) {
  const short = /^ldc\.i4\.(m1|\d)$/.exec(row.op)
  if (short) return short[1] === 'm1' ? -1 : Number(short[1])
  return /^ldc\.(i4(\.s)?|r4|r8)$/.test(row.op) ? Number(row.arg) : null
}
const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))
const loads = (row, field) => /^ld(s)?fld$/.test(row.op) && row.arg.endsWith(`::${field}`)

test('every cited instruction is in the dumps of the table build', LOCAL, () => {
  for (const [where, node] of withIl(MODEL, 'model')) for (const [key, ref] of refsOf(node.il)) assert.ok(at(ref).row, `${where}.il.${key}`)
})

test('every constant equals the instruction that loads it', LOCAL, () => {
  let checked = 0
  for (const [where, node] of withIl(MODEL, 'model')) {
    for (const [key, ref] of Object.entries(node.il)) {
      if (typeof node[key] !== 'number') continue
      const { row } = at(ref)
      const constant = constantOf(row)
      assert.notEqual(constant, null, `${where}.${key}: ${ref} is ${row.op}`)
      assert.ok(near(constant, node[key]), `${where}.${key}: ${ref} loads ${constant}, the table says ${node[key]}`)
      checked += 1
    }
  }
  assert.ok(checked >= 70, `${checked} constants`)
})

test('every read loads the save field it names', LOCAL, () => {
  let checked = 0
  for (const [where, node] of withIl(MODEL, 'model')) {
    if (typeof node.il.read === 'string') {
      assert.ok(loads(at(node.il.read).row, node.saveField), `${where}: ${node.il.read} loads ${node.saveField}`)
      checked += 1
    }
    if (Array.isArray(node.il.reads)) {
      node.il.reads.forEach((ref, k) => assert.ok(loads(at(ref).row, node.saveFields[k]), `${where}: ${ref} loads ${node.saveFields[k]}`))
      checked += node.il.reads.length
    }
  }
  assert.ok(checked >= 20, `${checked} reads`)
})

test('a rank up never lowers rankExp, and the requirement is ci::bcb of the next rank', LOCAL, () => {
  const stores = rowsOf('cl::bmd').filter((row) => row.op === 'stfld' && row.arg.endsWith('cp::rankExp'))
  assert.deepEqual(stores.map((row) => row.off), ['0013'], 'cl::bmd stores rankExp once, at the add')
  const { il } = MODEL.rankExp.rankUp
  assert.match(at(il.required).row.arg, /ci::bcb\(/)
  assert.ok(at(il.store).row.arg.endsWith('cl::rankReqExp') && at(il.next).row.arg.endsWith('cl::rankReqExp'))
  assert.match(at(il.compare).row.op, /^bge/)
  const rank = at(il.ascendRank)
  assert.ok(rank.row.arg.endsWith('cp::rank') && constantOf(rank.rows[rank.i - 2]) === 1, 'an ascension sets rank 1')
  assert.ok(at(il.ascendExp).row.arg.endsWith('cp::rankExp') && near(constantOf(at(il.ascendExp).rows[at(il.ascendExp).i - 1]), 0))
})

test('the ascended branch falls through into the high steps: its own 5000 step and the shared one both apply', LOCAL, () => {
  const rows = rowsOf('ci::bcb')
  const end = rows.findIndex((row) => row.off === '0346')
  assert.equal(rows[end].op, 'stloc.0', 'the ascended branch ends with the store of its value')
  assert.equal(rows[end + 1].off, '0347', 'and the next instruction is the shared 5000 test, with no branch between')
  const skip = rows.find((row) => row.off === '0323')
  assert.deepEqual([skip.op, skip.arg], ['ble.un.s', 'IL_0347'], 'r <= 5000 skips only the own step')
  const branch = at(MODEL.rankExp.ascended.il.branch).row
  assert.deepEqual([branch.op, branch.arg], ['bgt', 'IL_02B7'])
})

test('offline play stops at the best wave and at a wave with more HP than the threshold', LOCAL, () => {
  const { il } = MODEL.offline.play
  assert.match(at(il.call).row.arg, /cf::bbd\(System\.Boolean,System\.Int32,/)
  assert.ok(loads(at(il.best).row, 'statHighestWave'))
  assert.match(at(il.stopAtBest).row.op, /^bge/)
  assert.match(at(il.hp).row.arg, /BigDouble::/)
  const off = at(il.bossRush).row
  assert.ok(off.op === 'stfld' && off.arg.endsWith('bt::isBossRushActive'))
})

test('the rates are the save fields the upgrade model reads as the current rates', () => {
  const upgrades = readJson(path.join(ROOT, 'pipeline', 'upgrade-model.json'))
  for (const [id, tracked] of Object.entries(MODEL.rates.tracked).filter(([, value]) => typeof value === 'object')) {
    assert.equal(tracked.rate, upgrades.rates[id].current, id)
  }
  assert.equal(MODEL.offline.gold.saveField, upgrades.rates.gold.best)
  assert.equal(MODEL.offline.energy.saveField, upgrades.rates.energy.best)
  assert.equal(MODEL.offline.exp.saveField, upgrades.rates.exp.best)
  assert.equal(MODEL.offline.wavesPerHour.saveField, upgrades.rates.waves.current)
})
