// pipeline/team-model/skill-mastery.json whens: when a mastery term acts. The stat methods of a hero (crit,
// super, ultra and divine crit chance and damage, the hit and the attack speed) take a switch: true adds the
// skill, mastery, spell and ad buffs, false leaves them out. The expected DPS cl::bkq (the damage goal and the
// offline clear test) passes false, the live crit fields cl::bko stores for the hits (by::zt) pass true. The
// first tests check the table, the last ones re-read the switch and the terms behind it from the local IL dumps.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const MASTERY_FILE = path.join(ROOT, 'pipeline', 'team-model', 'skill-mastery.json')
const RESEARCH_DIR = path.join(ROOT, 'forensics', 'research', '2026-10-27-team-formulas')
const IL_DIRS = ['skills', 'goals'].map((part) => path.join(RESEARCH_DIR, part, 'il'))
const LOCAL = { ...skipUnless(IL_DIRS.every((dir) => fs.existsSync(path.join(dir, 'BUILD'))), 'requires the local IL dumps in forensics/') }
const IL_REF = /^[\w.]+(?:\/[\w.]+)?::[\w.]+ IL_[0-9A-F]{4}$/
const WHENS = ['window', 'cast', 'aura', 'always', 'liveHits']
/** The stat methods behind the switch: their first argument is it. */
const STAT_METHODS = ['cl::bky', 'cl::bla', 'cl::blc', 'cl::ble', 'cl::blg', 'cl::bli', 'cl::blk', 'cl::blm', 'cl::bkr', 'cl::bkt']
/** Where the live code of a skill runs: the hit, the cast, the frames of a hero and of an enemy. */
const LIVE_CODE = ['by::zt', 'cl::bmo', 'cl::Update', 'by::Update', 'by::bag']
/** The mastery terms the race and the wave simulation apply: hero → applies. */
const APPLIED = { scout: ['castHitMultiplier'], praetorian: ['ultraCritDamage'] }

const table = readJson(MASTERY_FILE)
const termsOf = (entry) => (entry.none ? [] : [entry, ...(entry.also ?? []).map((term) => ({ ...term, when: term.when ?? entry.when }))])

test('every mastery term acts at a named time (whens), liveHits with its evidence', () => {
  assert.deepEqual(Object.keys(table.whens).sort(), [...WHENS].sort())
  for (const [key, when] of Object.entries(table.whens)) assert.ok(when.meaning?.length > 20, `whens.${key}: meaning`)
  for (const [id, entry] of Object.entries(table.mastery)) {
    for (const term of termsOf(entry)) assert.ok(WHENS.includes(term.when), `${id} ${term.applies}: when ${term.when}`)
  }
  const { liveHits } = table.whens
  for (const key of ['expected', 'live', 'store', 'roll', 'switch', 'refresh']) assert.match(liveHits.il?.[key] ?? '', IL_REF, `liveHits.il.${key}`)
  assert.equal(liveHits.status, 'verified')
  assert.ok(liveHits.evidence.includes(liveHits.il.switch), 'the evidence names the switch')
})

test('the praetorian ultra crit damage acts on live hits; its ultra crit chance in the window', () => {
  const [chance, damage] = termsOf(table.mastery.praetorian)
  assert.deepEqual([chance.applies, chance.when], ['ultraCritChance', 'window'])
  assert.deepEqual([damage.applies, damage.when, damage.form, damage.perLevel], ['ultraCritDamage', 'liveHits', 'perLevel*mp*L', 1.5])
  assert.equal(damage.closedForm?.status, 'modelChoice', 'the closed form leaves it to the simulation, a model choice')
  assert.ok(damage.closedForm.reason.length > 100, 'with the measurement')
  const liveTerms = Object.entries(table.mastery).flatMap(([id, entry]) => termsOf(entry).filter((term) => term.when === 'liveHits').map((term) => `${id} ${term.applies}`))
  assert.deepEqual(liveTerms, ['praetorian ultraCritDamage'])
})

test('damageMastery lists every damage-goal mastery hero with a term the race and the simulation leave out', () => {
  const entry = table.notModelled.find((item) => item.id === 'damageMastery')
  const expected = ['militia', 'ninja', 'warlord', 'druid', 'wizard', 'templar', 'necromancer', 'forester', 'ranger', 'praetorian', 'titan', 'dicemaster', 'deadeye']
  assert.deepEqual([...entry.heroes].sort(), [...expected].sort())
  for (const hero of entry.heroes) assert.ok(table.mastery[hero] && !table.mastery[hero].none, `${hero}: a mastery entry`)
  for (const [hero, applies] of Object.entries(APPLIED)) {
    const left = termsOf(table.mastery[hero]).filter((term) => !applies.includes(term.applies))
    assert.equal(entry.heroes.includes(hero), left.length > 0, `${hero}: listed only while a term stays out`)
  }
  assert.ok(entry.reason.includes('cl::bkq') && entry.reason.includes('temporaryBuffs'), 'the reason names the expected DPS and the buffs left out')
})

// ---- the switch, re-read from the local IL dumps (forensics/, not in git) ----
const ilCache = new Map()
function ilOf(method) {
  if (ilCache.has(method)) return ilCache.get(method)
  const name = `${method.replace('/', '_').replace('::', '__')}.il.txt`
  const dir = IL_DIRS.find((candidate) => fs.existsSync(path.join(candidate, name)))
  assert.ok(dir, `${method}: no IL dump`)
  assert.equal(fs.readFileSync(path.join(dir, 'BUILD'), 'utf8').trim(), table.buildGuid, `${dir}: the dumps are of another build than the table`)
  const rows = fs.readFileSync(path.join(dir, name), 'utf8').split(/\r?\n/)
    .map((line) => /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)).filter(Boolean).map((m) => ({ off: m[1], op: m[2], arg: m[3] ?? '' }))
  ilCache.set(method, rows)
  return rows
}
function refOf(ref) {
  const [method, off] = ref.split(' IL_')
  const rows = ilOf(method)
  const i = rows.findIndex((row) => row.off === off)
  assert.ok(i >= 0, `${ref}: no such instruction`)
  return { rows, i, method, at: parseInt(off, 16) }
}
const callee = (row) => /^call/.test(row.op) ? /\s([\w.]+::[\w.]+)\(/.exec(row.arg)?.[1] ?? null : null
const fieldOf = (row) => row.arg.split(' ').at(-1)
/** The bool pushed for the first parameter of a call at rows[i] (the stat methods take one, cl::bkt two). */
const firstBool = (rows, i) => rows[i - (rows[i].arg.includes('(System.Boolean,System.Boolean)') ? 2 : 1)].op

test('the expected DPS cl::bkq calls every stat method with false, the live crit fields cl::bko with true', LOCAL, () => {
  for (const [method, flag] of [['cl::bkq', 'ldc.i4.0'], ['cl::bko', 'ldc.i4.1']]) {
    const rows = ilOf(method)
    const sites = rows.map((row, i) => [callee(row), i]).filter(([name]) => STAT_METHODS.includes(name))
    assert.ok(sites.length >= 8, `${method}: ${sites.length} stat calls`)
    for (const [name, i] of sites) assert.equal(firstBool(rows, i), flag, `${method} IL_${rows[i].off}: ${name}(${flag})`)
  }
  const { il } = table.whens.liveHits
  const expected = refOf(il.expected)
  assert.deepEqual([callee(expected.rows[expected.i + 1]), expected.rows[expected.i].op], ['cl::bli', 'ldc.i4.0'], `${il.expected}: cl::bli(false)`)
  const live = refOf(il.live)
  assert.deepEqual([callee(live.rows[live.i + 1]), live.rows[live.i].op], ['cl::bli', 'ldc.i4.1'], `${il.live}: cl::bli(true)`)
  const store = refOf(il.store)
  assert.deepEqual([store.rows[store.i].op, fieldOf(store.rows[store.i])], ['stfld', 'cl::ultraCritDmg'], `${il.store}: stored for the hits`)
  const roll = refOf(il.roll)
  assert.deepEqual([roll.rows[roll.i].op, fieldOf(roll.rows[roll.i])], ['ldfld', 'cl::ultraCritDmg'], `${il.roll}: the live ultra roll reads it`)
  const refresh = refOf(il.refresh)
  assert.equal(callee(refresh.rows[refresh.i]), 'cl::bko', `${il.refresh}: a cast refreshes the live fields`)
})

/** The span a stat method's switch skips when it is false: from the brfalse after ldarg.1 to its target. */
function switchSpan(method) {
  const rows = ilOf(method)
  const i = rows.findIndex((row, k) => row.op === 'ldarg.1' && /^brfalse/.test(rows[k + 1]?.op ?? ''))
  assert.ok(i >= 0, `${method}: no switch`)
  return { from: parseInt(rows[i + 1].off, 16), to: parseInt(/IL_([0-9A-F]{4})/.exec(rows[i + 1].arg)[1], 16), rows }
}

test('every damage mastery term read by a stat method sits behind its switch; the others run in the live code', LOCAL, () => {
  const { il } = table.whens.liveHits
  const switchRef = refOf(il.switch)
  assert.equal(switchSpan('cl::bli').from, switchRef.at, `${il.switch}: the switch of cl::bli`)
  const entry = table.notModelled.find((item) => item.id === 'damageMastery')
  let behind = 0
  for (const hero of [...entry.heroes, ...Object.keys(APPLIED)]) {
    for (const term of termsOf(table.mastery[hero])) {
      const { method, at } = refOf(term.il)
      const where = `${hero} ${term.applies} ${term.il}`
      if (!STAT_METHODS.includes(method)) {
        assert.ok(LIVE_CODE.includes(method), `${where}: live code`)
        continue
      }
      const span = switchSpan(method)
      assert.ok(at > span.from && at < span.to, `${where}: behind the switch IL_${span.from.toString(16)}-IL_${span.to.toString(16)}`)
      behind += 1
    }
  }
  assert.ok(behind >= 5, `${behind} terms behind a switch`)
})

test('the praetorian live ultra crit damage is not gated by the active time', LOCAL, () => {
  const damage = termsOf(table.mastery.praetorian).find((term) => term.when === 'liveHits')
  const { rows, i } = refOf(damage.il)
  const span = switchSpan('cl::bli')
  const start = rows.findIndex((row) => parseInt(row.off, 16) === span.from)
  const between = rows.slice(start, i)
  assert.ok(!between.some((row) => /ldfld/.test(row.op) && fieldOf(row) === 'cl::skillActiveTime'), 'no active time test before the term')
  assert.ok(between.some((row) => /ldfld/.test(row.op) && fieldOf(row) === 'cp::skillMasteryLevel'), 'gated by the mastery level')
})
