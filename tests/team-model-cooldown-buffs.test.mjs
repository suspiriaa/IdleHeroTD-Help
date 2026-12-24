// pipeline/team-model/skill-timing.json cooldownSpeed: the warlock and necromancer cooldown buffs (buff, buffRule)
// and the closed form's replay of them (modelChoice buffTiming). The first tests check the table on its own; the
// last one re-reads the cited IL kept in forensics/research/ and skips without those files.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const MODEL_DIR = path.join(ROOT, 'pipeline', 'team-model')
const timing = readJson(path.join(MODEL_DIR, 'skill-timing.json'))
const mastery = readJson(path.join(MODEL_DIR, 'skill-mastery.json')).mastery
const skills = Object.assign({}, ...['damage', 'economy', 'support'].map((family) => readJson(path.join(MODEL_DIR, `skills-${family}.json`)).skills))
const IL_DIR = path.join(ROOT, 'forensics', 'research', '2026-10-27-team-formulas', 'skills', 'il')
const LOCAL = { ...skipUnless(fs.existsSync(path.join(IL_DIR, 'BUILD')), 'requires the local IL dumps in forensics/') }
const IL_REF = /^[\w.]+::[\w.]+ IL_[0-9A-F]{4}$/

const { cooldownSpeed, instantChance } = timing
const buffTerms = cooldownSpeed.terms.filter((term) => term.buff)
const effectOf = ({ hero, applies }) => [skills[hero].effect, ...(skills[hero].effect.also ?? [])].find((entry) => entry.applies === applies)

test('the warlock and the necromancer each write one cooldown buff on the heroes in their range', () => {
  assert.deepEqual(buffTerms.map((term) => [term.id, term.buff.caster]), [['warlockBuff', 'warlock'], ['necromancerBuff', 'necromancer']])
  for (const term of buffTerms) {
    const { buff } = term
    assert.equal(buff.status, 'verified')
    assert.equal(buff.effect.hero, buff.caster)
    const effect = effectOf(buff.effect)
    assert.ok(effect, `${term.id}: the caster's ${buff.effect.applies} effect`)
    assert.deepEqual([effect.target, effect.readAt, effect.duplicates, effect.sink], ['heroesInRange', 'tick', 'latest', buff.write.value], `${term.id}: the effect`)
    for (const ref of [buff.casterIl, ...Object.values(buff.write), ...Object.values(buff.reset)]) assert.match(ref, IL_REF, `${term.id}: ${ref}`)
  }
  assert.equal(effectOf(buffTerms[0].buff.effect).formula, 'a + b*sp')
  assert.equal(effectOf(buffTerms[1].buff.effect).formula, 'uniform(lo, a + b*sp)')
})

test('the warlock buff also carries its mastery instant chance, read where the instant roll reads it', () => {
  const { instant } = buffTerms[0].buff
  assert.equal(instant.read, instantChance.terms.find((term) => term.id === 'warlockMastery').il.read)
  assert.equal(instant.loads, instantChance.terms.find((term) => term.id === 'warlockMastery').loads)
  assert.deepEqual([mastery.warlock.applies, mastery.warlock.form, mastery.warlock.sink], ['instantCooldownChance', 'round(perLevel*mp*L)', instant.write])
  assert.equal(buffTerms[1].buff.instant, undefined)
})

test('the rule of the buffs and the closed form replay are stated, and the lock is listed as not modelled', () => {
  const { buffRule, modelChoice } = cooldownSpeed
  assert.equal(buffRule.status, 'verified')
  for (const ref of [buffRule.window.il, buffRule.tick.il, buffRule.self.il, ...['range', 'reach', 'build', 'test'].map((key) => buffRule.targets[key])]) assert.match(ref, IL_REF)
  assert.equal(modelChoice.id, 'buffTiming')
  assert.ok(modelChoice.rule.includes('U(0, 2W)') && modelChoice.rule.includes('and on itself'))
  assert.ok(modelChoice.reason.includes('lock'))
  assert.ok(timing.notModelled.some((entry) => entry.id === 'buffLockInGame'))
})

// ---- checks against the local IL dumps (forensics/, not in git) ----
const ilCache = new Map()
function rowsOf(method) {
  if (!ilCache.has(method)) {
    const lines = fs.readFileSync(path.join(IL_DIR, `${method.replace('::', '__')}.il.txt`), 'utf8').split(/\r?\n/)
    ilCache.set(method, lines.map((line) => /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)).filter(Boolean).map((m) => ({ off: m[1], op: m[2], arg: m[3] ?? '' })))
  }
  return ilCache.get(method)
}
function refOf(ref) {
  const [method, off] = ref.split(' IL_')
  const rows = rowsOf(method)
  const i = rows.findIndex((row) => row.off === off)
  assert.ok(i >= 0, `${ref}: no such instruction`)
  return { rows, i, row: rows[i] }
}
const fieldOf = (row) => row.arg.split(' ').at(-1)
const loads = (row, field) => /^ld(s)?fld$/.test(row?.op ?? '') && fieldOf(row) === field
const stores = (row, field) => row?.op === 'stfld' && fieldOf(row) === field
const calls = (row, method) => /^call/.test(row?.op ?? '') && row.arg.includes(`${method}(`)
const windowField = (term) => term.loads.replace('SkillCooldown', 'SkillActiveTime')

test('the buffs are re-read from cl::bmo, cl::bkk, cl::bmk and cl::Update', LOCAL, () => {
  assert.equal(fs.readFileSync(path.join(IL_DIR, 'BUILD'), 'utf8').trim(), timing.buildGuid, 'the IL dumps are of the model build')
  for (const term of buffTerms) {
    const { buff } = term
    const caster = refOf(buff.casterIl)
    assert.ok(loads(caster.rows[caster.i - 1], 'cl::heroId') && Number(caster.row.arg) === skills[buff.caster].enumValue, `${term.id}: the caster's hero id`)
    assert.ok(loads(refOf(buff.write.targets).row, 'cl::heroesInRange'), `${term.id}: the targets`)
    assert.ok(stores(refOf(buff.write.value).row, term.loads), `${term.id}: the value`)
    const window = refOf(buff.write.window)
    assert.ok(stores(window.row, windowField(term)) && loads(window.rows[window.i - 1], 'cl::skillActiveTime'), `${term.id}: the window is the caster's active time`)
    const countdown = refOf(buff.reset.countdown)
    assert.ok(countdown.row.op === 'sub' && countdown.rows[countdown.i - 1].op === 'ldloc.0' && loads(countdown.rows[countdown.i - 2], windowField(term)), `${term.id}: the window counts down by dt`)
    const reset = refOf(buff.reset.value)
    assert.ok(stores(reset.row, term.loads) && reset.rows[reset.i - 1].op === 'ldc.r4' && Number(reset.rows[reset.i - 1].arg) === 0, `${term.id}: cleared at 0`)
    assert.ok(reset.i > refOf(term.il.apply).i, `${term.id}: the windows count down after the tick`)
  }
  const roll = refOf(buffTerms[1].buff.write.roll)
  assert.ok(calls(roll.row, 'UnityEngine.Random::Range') && roll.rows[roll.i + 1].off === buffTerms[1].buff.write.value.split('IL_')[1], 'necromancer: a roll per target')
  const { instant } = buffTerms[0].buff
  assert.ok(stores(refOf(instant.write).row, instant.loads) && loads(refOf(instant.read).row, instant.loads), 'warlock: the mastery chance')
  const gate = refOf(instant.gate)
  assert.ok(gate.row.op === 'ldc.i4.0' && /^ble/.test(gate.rows[gate.i + 1].op) && gate.rows.slice(gate.i - 3, gate.i).some((row) => loads(row, 'cp::skillMasteryLevel')), 'warlock: only with mastery')
  assert.ok(stores(refOf(buffTerms[0].buff.reset.instant).row, instant.loads), 'warlock: the chance cleared with the window')
  const { targets, window, tick } = cooldownSpeed.buffRule
  assert.ok(stores(refOf(targets.range).row, 'cl::range') && calls(refOf(targets.reach).row, 'cl::bmk') && loads(refOf(targets.build).row, 'cl::heroesInRange'), 'cl.heroesInRange')
  assert.ok(loads(refOf(targets.test).row, 'cl::range'), 'cl::bmk compares with the range')
  assert.ok(stores(refOf(window.il).row, 'cl::skillActiveTime'), 'the cast sets the active time')
  const branch = refOf(tick.il)
  assert.ok(loads(branch.rows[branch.i - 1], 'cl::skillActiveTime') && /^ble\.un/.test(branch.rows[branch.i + 1].op), 'the cooldown ticks once the active time is over')
})
