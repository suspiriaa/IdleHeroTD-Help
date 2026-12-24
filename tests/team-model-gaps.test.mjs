// Structured fields of the team-model tables that state what the code of the game does and the
// evaluator reads: the percent literal, the readBy order of milestone and synergy fields, list indexes,
// the perk and bonus each amount term reads, the one-role slots, the float32 range and crit weights,
// the instant cooldown roll range and the mulField convention. The first test checks the tables on
// their own; the others re-read the cited IL kept in forensics/research/ and skip without it.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(ROOT, ...parts), 'utf8'))
const model = (name) => readJson('pipeline', 'team-model', name)
const aggregation = model('aggregation.json')
const styles = model('styles.json')
const goals = model('goals.json')
const goalsMaps = model('goals-maps.json')
const skillPower = model('skill-power.json')
const gameData = readJson('src', 'data', 'game-data.json')

const RESEARCH = path.join(ROOT, 'forensics', 'research', '2026-10-27-team-formulas')
const IL_DIRS = ['styles', 'goals', 'skills'].map((dir) => path.join(RESEARCH, dir, 'il'))
const LOCAL = skipUnless(IL_DIRS.every((dir) => fs.existsSync(dir)), 'requires the local IL dumps in forensics/research')

const ilCache = new Map()
function rowsOf(method) {
  if (!ilCache.has(method)) {
    const file = IL_DIRS.map((dir) => path.join(dir, `${method.replace('::', '__')}.il.txt`)).find((candidate) => fs.existsSync(candidate))
    assert.ok(file, `an IL dump of ${method}`)
    const lines = fs.readFileSync(file, 'utf8').split(/\r?\n/)
    const rows = lines.flatMap((line) => {
      const match = /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)
      return match ? [{ off: match[1], op: match[2], arg: match[3] ?? '' }] : []
    })
    ilCache.set(method, { header: lines[0], rows })
  }
  return ilCache.get(method)
}
// The row an IL reference names, and its index.
function rowAt(ref) {
  const [method, off] = ref.split(' IL_')
  const { rows } = rowsOf(method)
  const i = rows.findIndex((row) => row.off === off)
  assert.ok(i >= 0, `${ref} is an instruction`)
  return { rows, i, row: rows[i] }
}
// The int an ldc.i4 row loads.
function intOf(row) {
  const short = /^ldc\.i4\.(\d)$/.exec(row.op)
  if (short) return Number(short[1])
  return /^ldc\.i4(\.s)?$/.test(row.op) ? Number(row.arg) : undefined
}
const effectsWithBoth = Object.entries(aggregation.effects).filter(([, effect]) => effect.aggregateField.milestone && effect.aggregateField.synergy)
const amountTerms = [...aggregation.amount.synergy.terms, ...aggregation.amount.milestone.terms]

test('the structured fields are present and consistent with the data', () => {
  assert.equal(aggregation.percentScale.value, 0.01)
  for (const op of ['mulPct', 'addPct']) assert.match(aggregation.ops[op], /× 0\.01f/, op)
  for (const shape of ['mulPct', 'mulReducePct', 'addPct']) assert.doesNotMatch(goalsMaps.mapPerks.shapes[shape], /\/100/, shape)
  assert.deepEqual(aggregation.readByOrder.fields, ['milestone', 'synergy'])
  for (const [name, effect] of effectsWithBoth) assert.equal(effect.readBy.length % 2, 0, `${name}: readBy pairs`)
  const byId = Object.fromEntries(amountTerms.map((term) => [term.id, term]))
  assert.deepEqual([byId.colorChallenge19.index, byId.styleChallenge2.index], [19, 2])
  assert.equal(skillPower.terms.find((term) => term.id === 'fontColorChallenge9').index, 9)
  const perks = new Set(goalsMaps.mapPerks.perks.map((perk) => perk.perk))
  const bonuses = new Set(goalsMaps.placementBonuses.bonuses.map((bonus) => bonus.bonus))
  for (const term of amountTerms.filter((entry) => entry.reads === 'ci::bjn')) assert.ok(perks.has(term.perk), `${term.id}: perk`)
  for (const term of amountTerms.filter((entry) => entry.reads === 'ci::bjo')) assert.ok(bonuses.has(term.bonus), `${term.id}: bonus`)
  // The one-role slots are the slots whose synergies list four heroes.
  const fourHero = [...new Set(gameData.ownedSynergies.filter((record) => record.memberHeroIds.length === 4).map((record) => record.slot))].sort()
  assert.deepEqual(aggregation.activation.roles.oneRolePerMember.slots, fourHero)
  assert.equal(styles.rangeRule.arithmetic.precision, 'float32')
  assert.equal(goals.damage.perHero.find((term) => term.term === 'critExpectation').weights.precision, 'float32')
  assert.equal(skillPower.symbols.p.rollRange.value, 100)
  for (const name of ['damage', 'energy', 'exp', 'gold', 'other']) {
    assert.match(model(`goals-account-${name}.json`).ops.mulField, /L = 0.*counts as 1/, name)
  }
})

test('the percent literal and the roll range are the IL constants they cite', LOCAL, () => {
  for (const ref of Object.values(aggregation.percentScale.il)) {
    const { row } = rowAt(ref)
    assert.deepEqual([row.op, Number(row.arg)], ['ldc.r4', aggregation.percentScale.value], ref)
  }
  const { row } = rowAt(skillPower.symbols.p.rollRange.il)
  assert.equal(intOf(row), skillPower.symbols.p.rollRange.value)
})

test('readBy lists the milestone field, then the synergy field, as the readers load them', LOCAL, () => {
  let checked = 0
  for (const [name, effect] of effectsWithBoth) {
    effect.readBy.forEach((ref, at) => {
      const key = aggregation.readByOrder.fields[at % aggregation.readByOrder.fields.length]
      const field = effect.aggregateField[key].split('.')[1]
      const { row } = rowAt(ref)
      assert.ok(row.op === 'ldfld' && row.arg.endsWith(`::${field}`), `${name}: ${ref} loads ${field}`)
      checked++
    })
  }
  assert.ok(checked >= 86, `${checked} references checked`)
})

test('list indexes are the constants loaded right after the list', LOCAL, () => {
  const terms = [
    ...amountTerms.filter((term) => term.index !== undefined).map((term) => [term.id, term.reads, term.indexIl, term.index]),
    ...skillPower.terms.filter((term) => term.index !== undefined).map((term) => [term.id, term.loads, term.il.index, term.index]),
  ]
  assert.equal(terms.length, 3)
  for (const [id, field, ref, index] of terms) {
    const { rows, i, row } = rowAt(ref)
    assert.equal(intOf(row), index, `${id}: index`)
    assert.ok(rows[i - 1].op === 'ldfld' && rows[i - 1].arg.endsWith(field), `${id}: after the list ${field}`)
  }
})

test('the perk and bonus of an amount term are the ones its helper call reads', LOCAL, () => {
  const perks = Object.fromEntries(goalsMaps.mapPerks.perks.map((perk) => [perk.perk, perk]))
  const bonuses = Object.fromEntries(goalsMaps.placementBonuses.bonuses.map((bonus) => [bonus.bonus, bonus]))
  let checked = 0
  for (const term of amountTerms.filter((entry) => entry.perk || entry.bonus)) {
    const { rows, i, row } = rowAt(term.readAt)
    const spec = term.perk ? perks[term.perk] : bonuses[term.bonus]
    assert.ok(row.op === 'call' && row.arg.includes(term.reads), `${term.id}: ${term.readAt} calls ${term.reads}`)
    assert.ok(term.perk ? spec.readers.includes(term.readAt) : spec.reader === term.readAt, `${term.id}: the reader of ${term.perk ?? term.bonus}`)
    const loaded = rows.slice(Math.max(0, i - 4), i).map(intOf).filter((value) => value !== undefined)
    assert.equal(loaded.at(-1), spec.enumIndex, `${term.id}: the enum loaded for the call`)
    const [method, off] = term.il.split(' IL_')
    assert.ok(term.readAt.startsWith(`${method} `) && Number.parseInt(term.readAt.split(' IL_')[1], 16) < Number.parseInt(off, 16), `${term.id}: read before its constant`)
    checked++
  }
  assert.equal(checked, 7)
})

test('the range and the crit weights are float32 in the IL', LOCAL, () => {
  for (const method of ['cl::bkw', 'cl::bkx']) assert.match(rowsOf(method).header, new RegExp(`^METHOD System\\.Single ${method}\\(`), method)
  assert.deepEqual([rowAt(styles.rangeRule.arithmetic.il.range).row.op, rowAt(styles.rangeRule.arithmetic.il.sum).row.op], ['ldc.r4', 'ldc.r4'])
  const weights = goals.damage.perHero.find((term) => term.term === 'critExpectation').weights
  for (const ref of Object.values(weights.il)) {
    const { row } = rowAt(ref)
    assert.ok(row.op === 'call' && row.arg.includes('BigDouble::cfp(System.Single)'), `${ref}: a Single weight into the BigDouble`)
  }
})

test('the one-role slots are the slots whose roles the IL fills one member at a time', LOCAL, () => {
  const { il } = aggregation.activation.roles.oneRolePerMember
  for (const ref of Object.values(il)) assert.ok(rowAt(ref).row, ref)
  assert.ok(Number.parseInt(il.slot15.split(' IL_')[1], 16) < Number.parseInt(il.slot16.split(' IL_')[1], 16))
})
