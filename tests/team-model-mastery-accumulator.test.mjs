// skill-mastery.json accumulator of the ballista and the veteran: the table shape, its modelChoice, and every
// cited offset re-read from the IL dumps of the model's build (forensics/research/2026-10-27-team-formulas/skills/il,
// skipped without them).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const MASTERY_FILE = path.join(ROOT, 'pipeline', 'team-model', 'skill-mastery.json')
const SKILLS_FILE = path.join(ROOT, 'pipeline', 'team-model', 'skills.json')
const IL_DIR = path.join(ROOT, 'forensics', 'research', '2026-10-27-team-formulas', 'skills', 'il')
const LOCAL = skipUnless(fs.existsSync(path.join(IL_DIR, 'BUILD')), 'requires the skill IL dumps in forensics/research')
const RANGE = /^([\w.]+::[\w.]+) IL_([0-9A-F]{4})(?:-IL_([0-9A-F]{4}))?$/

// hero → [the hero's field, the enemy's tag field the gate tests, what a read multiplies]
const HEROES = {
  ballista: { field: 'ballistaMasteryExp', tag: 'ballistaSkillExpAmt', reads: ['killExp', 'trainerKillExp'] },
  veteran: { field: 'veteranMasterySuperExp', tag: 'veteranSkillSuperExpChance', reads: ['superExpAmount', 'trainerSuperExpAmount'] },
}

test('the ballista and veteran accumulators are modelled: rule, reads and a modelChoice time average', () => {
  const { mastery } = readJson(MASTERY_FILE)
  for (const [id, expected] of Object.entries(HEROES)) {
    const entry = mastery[id]
    const acc = entry.accumulator
    assert.ok(acc, `${id}: accumulator`)
    assert.equal(acc.field, `cl::${expected.field}`)
    assert.equal(acc.step.value, entry.perLevel, `${id}: the step is the term's perLevel`)
    assert.equal(acc.cap.value, entry.cap.value, `${id}: the cap is the term's cap`)
    for (const key of ['step', 'gate', 'each', 'cap', 'reset', 'read']) {
      assert.match(acc[key].il, RANGE, `${id}: accumulator.${key}.il`)
      if (key !== 'step') assert.ok(acc[key].rule?.length > 20, `${id}: accumulator.${key}.rule`)
    }
    assert.match(acc.each.guard?.il ?? '', RANGE, `${id}: accumulator.each.guard.il`)
    assert.ok(acc.each.guard.rule?.length > 20, `${id}: accumulator.each.guard.rule`)
    for (const text of [acc.each.rule, acc.timeAverage.rule, acc.timeAverage.reason, entry.formula]) {
      assert.doesNotMatch(text, /not checked|does not check|every (ballista|veteran)'s accumulator grows|other copies tagged|carry the kills/, `${id}: a copy grows only while active and covering`)
    }
    assert.deepEqual(entry.reads.map((read) => read.applies), expected.reads, `${id}: reads`)
    for (const read of entry.reads) {
      assert.match(read.il, RANGE, `${id} ${read.applies}: il`)
      assert.match(read.factor, /^1 \+ (0\.5 )?m$/, `${id} ${read.applies}: factor`)
      if (read.applies.startsWith('trainer')) assert.equal(read.k?.value, 0.5, `${id} ${read.applies}: k`)
    }
    assert.equal(acc.timeAverage.status, 'modelChoice')
    assert.ok(acc.timeAverage.reason.length > 60 && acc.timeAverage.rule.includes('Poisson'), `${id}: timeAverage`)
    assert.ok(!(entry.dependsOn ?? []).includes('killRateDependent'), `${id}: no longer kill-rate dependent`)
    assert.doesNotMatch(entry.formula, /per kill in range/, `${id}: the growth is not limited to the copy's range`)
  }
  const killRate = readJson(SKILLS_FILE).notModelled.find((entry) => entry.id === 'killRateDependent')
  for (const id of Object.keys(HEROES)) assert.ok(!killRate.heroes.includes(id), `skills.json killRateDependent: ${id}`)
})

function rowsOf(method) {
  const file = path.join(IL_DIR, `${method.replace('::', '__')}.il.txt`)
  return fs.readFileSync(file, 'utf8').split(/\r?\n/).flatMap((line) => {
    const match = /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)
    return match ? [{ off: match[1], op: match[2], arg: match[3] ?? '' }] : []
  })
}

// The rows a cited "Type::method IL_a[-IL_b]" covers (one row without a range).
function span(ref) {
  const [, method, from, to] = RANGE.exec(ref)
  const rows = rowsOf(method)
  const a = rows.findIndex((row) => row.off === from)
  const b = to ? rows.findIndex((row) => row.off === to) : a
  assert.ok(a >= 0 && b >= a, `${ref}: no such rows`)
  return rows.slice(a, b + 1)
}

const constant = (row) => (row.op === 'ldc.r4' ? Number(row.arg) : null)
const stores = (rows, field) => rows.some((row) => row.op === 'stfld' && row.arg.endsWith(`::${field}`))
const loads = (rows, field) => rows.some((row) => row.op === 'ldfld' && row.arg.endsWith(`::${field}`))

test('the accumulator offsets are re-read from the IL dumps', LOCAL, () => {
  assert.equal(fs.readFileSync(path.join(IL_DIR, 'BUILD'), 'utf8').trim(), readJson(MASTERY_FILE).buildGuid, 'the dumps are of the model build')
  const { mastery } = readJson(MASTERY_FILE)
  for (const [id, expected] of Object.entries(HEROES)) {
    const { accumulator: acc, reads } = mastery[id]
    assert.equal(constant(span(acc.step.il)[0]), acc.step.value, `${id}: step`)
    assert.equal(constant(span(acc.cap.il)[0]), acc.cap.value, `${id}: cap`)
    const gate = span(acc.gate.il)
    assert.ok(loads(gate, expected.tag) && loads(gate, 'skillMasteryLevel'), `${id}: the gate tests the enemy's tag and the type's mastery level`)
    const each = span(acc.each.il)
    assert.ok(loads(each, 'listActiveHeroes') && stores(each, expected.field), `${id}: every active hero of the type adds`)
    // The guard: a hero whose skill is not active, or whose range does not cover the dying enemy, goes on to
    // the next hero; no branch of the loop before it leads past it to the hero's add.
    const guard = span(acc.each.guard.il)
    const next = guard.at(-1).arg
    assert.ok(loads(guard, 'skillActiveTime') && guard.some((row) => /^ble/.test(row.op) && row.arg === next), `${id}: an inactive hero is skipped`)
    assert.ok(guard.some((row) => row.op === 'callvirt' && row.arg.includes('cl::bmk(')) && loads(guard, 'cachedPosition'), `${id}: the hero's range is tested at the enemy's position`)
    assert.equal(guard.at(-1).op, 'brfalse', `${id}: a hero out of range is skipped`)
    const loop = rowsOf('by::zt')
    const nextAt = loop.findIndex((row) => row.off === next.slice(3))
    assert.ok(loop.slice(nextAt, nextAt + 3).some((row) => row.arg.includes('MoveNext')), `${id}: the guard goes on to the next hero`)
    const [first, last] = [guard[0].off, guard.at(-1).off]
    const add = each.findIndex((row) => row.op === 'stfld' && row.arg.endsWith(`::${expected.field}`))
    assert.ok(each[add].off > last, `${id}: the add comes after the guard`)
    for (const row of each.filter((entry) => entry.off < first && /^(b[a-z]+|leave)(\.s)?$/.test(entry.op) && /^IL_/.test(entry.arg))) {
      const target = row.arg.slice(3)
      assert.ok(target <= first || target >= next.slice(3), `${id}: IL_${row.off} ${row.op} ${row.arg} leads past the guard`)
    }
    assert.ok(stores(span(acc.reset.il), expected.field) && span(acc.reset.il).some((row) => row.op === 'ldc.r4' && Number(row.arg) === 0), `${id}: reset to 0`)
    const read = span(acc.read.il)
    assert.ok(loads(read, expected.field) && stores(read, expected.field) && read.some((row) => /^ble/.test(row.op)), `${id}: the enemy keeps the largest`)
    for (const entry of reads) {
      const rows = span(entry.il)
      assert.ok(loads(rows, expected.field), `${id} ${entry.applies}: reads the enemy's accumulator`)
      assert.ok(rows.some((row) => row.op === 'ldc.r4' && Number(row.arg) === 1) && rows.some((row) => row.op === 'add'), `${id} ${entry.applies}: 1 + m`)
      if (entry.k) assert.equal(constant(span(entry.k.il)[0]), entry.k.value, `${id} ${entry.applies}: k`)
    }
  }
  // The enemy's tags are rebuilt at its death, before the accumulators grow.
  const zt = rowsOf('by::zt')
  const death = zt.findIndex((row) => row.op === 'call' && row.arg.includes('by::bag()') && row.off === '1C7C')
  assert.ok(death >= 0, 'by::zt IL_1C7C calls by::bag')
  for (const id of Object.keys(HEROES)) {
    const grow = zt.findIndex((row) => row.off === RANGE.exec(mastery[id].accumulator.each.il)[2])
    assert.ok(grow > death, `${id}: the accumulators grow after the tags are rebuilt`)
  }
})
