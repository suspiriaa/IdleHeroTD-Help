// pipeline/team-model/skills.json liveBuffs: the team buffs of the druid, the wizard and the necromancer as live hits
// read them. At its cast a caster writes each value and its active time (the window) on the heroes of its
// heroesInRange and recomputes their live hit and attack speed (cl::bkm); at the end of the window the values are
// cleared and recomputed again. The first test checks the table, the others re-read every cited instruction from the
// local IL dumps (forensics/research/2026-10-27-team-formulas/{skills,goals}/il, skipped without them).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const MODEL_DIR = path.join(ROOT, 'pipeline', 'team-model')
const SHARED = readJson(path.join(MODEL_DIR, 'skills.json'))
const SKILLS = Object.assign({}, ...['skills-damage', 'skills-economy', 'skills-support'].map((name) => readJson(path.join(MODEL_DIR, `${name}.json`)).skills))
const IL_DIRS = ['skills', 'goals', 'styles'].map((part) => path.join(ROOT, 'forensics', 'research', '2026-10-27-team-formulas', part, 'il'))
const LOCAL = { ...skipUnless(IL_DIRS.every((dir) => fs.existsSync(path.join(dir, 'BUILD'))), 'requires the local IL dumps in forensics/') }
const IL_REF = /^[\w.]+::[\w.]+ IL_[0-9A-F]{4}$/
const { liveBuffs } = SHARED
const effectsOf = (heroId) => [SKILLS[heroId].effect, ...(SKILLS[heroId].effect.also ?? [])]

test('each live buff names a team skill effect of its caster, its window, and the instructions that write, read and clear it', () => {
  assert.equal(liveBuffs.status, 'verified')
  assert.equal(liveBuffs.closedForm?.status, 'modelChoice', 'the closed form leaves them to the simulation, a model choice')
  assert.ok(liveBuffs.closedForm.reason.length > 200, 'with the measurement')
  assert.deepEqual(liveBuffs.buffs.map((buff) => buff.caster), ['druid', 'wizard', 'necromancer'])
  for (const buff of liveBuffs.buffs) {
    for (const ref of [buff.window.write, buff.window.clear, buff.recompute.cast, buff.recompute.end]) assert.match(ref, IL_REF, buff.caster)
    for (const effect of buff.effects) {
      const skill = effectsOf(buff.caster).find((entry) => entry.applies === effect.applies)
      assert.ok(skill, `${buff.caster}: a ${effect.applies} effect in skills-*.json`)
      assert.deepEqual([skill.target, skill.duplicates], ['heroesInRange', 'latest'], `${buff.caster} ${effect.applies}`)
      for (const ref of [effect.write, effect.read, effect.clear]) assert.match(ref, IL_REF, `${buff.caster} ${effect.applies}`)
    }
  }
  for (const ref of [liveBuffs.recompute.damage, liveBuffs.recompute.attackSpeed, liveBuffs.recompute.interval, ...Object.values(liveBuffs.cap.il)]) assert.match(ref, IL_REF)
})

test('each self buff names a self effect of its hero, the gates and the recompute at its cast and at the end of its active time', () => {
  const { self } = liveBuffs
  assert.deepEqual(self.heroes.map((entry) => entry.hero), ['viking', 'warlord', 'warden', 'deadeye'])
  assert.equal(self.closedForm?.status, 'modelChoice', 'the closed form leaves them to the simulation')
  for (const ref of [...Object.values(self.gates), self.end]) assert.match(ref, IL_REF)
  for (const entry of self.heroes) {
    for (const applies of entry.effects) {
      const effect = effectsOf(entry.hero).find((term) => term.applies === applies)
      assert.ok(effect && effect.target === 'self', `${entry.hero}: a self ${applies} effect`)
      assert.ok(self.gates[applies], `${entry.hero}: a gate for ${applies}`)
    }
    for (const ref of Object.values(entry.recompute)) assert.match(ref, IL_REF, entry.hero)
  }
})

// ---- the IL dumps (forensics/, not in git) ----
const cache = new Map()
function rowsOf(method) {
  if (!cache.has(method)) {
    const name = `${method.replace('::', '__')}.il.txt`
    const dir = IL_DIRS.find((candidate) => fs.existsSync(path.join(candidate, name)))
    assert.ok(dir, `${method}: no IL dump`)
    assert.equal(fs.readFileSync(path.join(dir, 'BUILD'), 'utf8').trim(), SHARED.buildGuid, `${dir}: another build than skills.json`)
    cache.set(method, fs.readFileSync(path.join(dir, name), 'utf8').split(/\r?\n/).map((line) => /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)).filter(Boolean).map((m) => ({ off: m[1], op: m[2], arg: m[3] ?? '' })))
  }
  return cache.get(method)
}
function at(ref) {
  const [method, off] = ref.split(' IL_')
  const rows = rowsOf(method)
  const i = rows.findIndex((row) => row.off === off)
  assert.ok(i >= 0, `${ref}: no such instruction`)
  return { rows, i, row: rows[i] }
}
const field = (row) => row.arg.split(' ').at(-1)
const calls = (row, name) => /^call/.test(row?.op ?? '') && row.arg.includes(`${name}(`)
const isZero = (row) => row?.op === 'ldc.r4' && Number(row.arg) === 0

/** The HeroId of the branch an instruction of cl::bmo stands in: the last `heroId == n` test before it. */
function branchHero(rows, i) {
  for (let k = i; k > 1; k -= 1) {
    if (field(rows[k - 1]) === 'cl::heroId' && /^ldc\.i4/.test(rows[k].op) && /^bne/.test(rows[k + 1]?.op ?? '')) return Number(rows[k].arg || rows[k].op.split('.').at(-1))
  }
  return null
}

test('a cast writes each value and the window in the caster\'s branch, over heroesInRange, and recomputes the live hit', LOCAL, () => {
  for (const buff of liveBuffs.buffs) {
    const enumValue = SKILLS[buff.caster].enumValue
    const window = at(buff.window.write)
    assert.equal(field(window.row), buff.window.field, `${buff.window.write}: the window`)
    assert.ok(window.rows.slice(window.i - 3, window.i).some((row) => field(row) === 'cl::skillActiveTime'), `${buff.caster}: the window is the caster's active time`)
    assert.equal(branchHero(window.rows, window.i), enumValue, `${buff.caster}: in its branch`)
    assert.ok(window.rows.slice(0, window.i).reverse().slice(0, 40).some((row) => field(row) === 'cl::heroesInRange'), `${buff.caster}: over heroesInRange`)
    for (const effect of buff.effects) {
      const write = at(effect.write)
      assert.deepEqual([write.row.op, field(write.row)], ['stfld', effect.field], effect.write)
      assert.equal(branchHero(write.rows, write.i), enumValue, `${effect.write}: in the branch of ${buff.caster}`)
    }
    assert.ok(calls(at(buff.recompute.cast).row, 'cl::bkm'), `${buff.recompute.cast}: cl::bkm`)
  }
})

test('live hits read each value while it is above 0; the end of the window clears it and recomputes', LOCAL, () => {
  for (const buff of liveBuffs.buffs) {
    const end = at(buff.window.clear)
    assert.match(end.row.op, /^bgt/, `${buff.window.clear}: the window test`)
    assert.ok(field(end.rows[end.i - 2]) === buff.window.field && isZero(end.rows[end.i - 1]), `${buff.window.clear}: window > 0`)
    for (const effect of buff.effects) {
      const read = at(effect.read)
      assert.deepEqual([read.row.op, field(read.row)], ['ldfld', effect.field], effect.read)
      assert.ok(isZero(read.rows[read.i + 1]) && /^ble/.test(read.rows[read.i + 2].op), `${effect.read}: only while above 0`)
      const clear = at(effect.clear)
      assert.ok(clear.row.op === 'stfld' && field(clear.row) === effect.field && isZero(clear.rows[clear.i - 1]), `${effect.clear}: cleared to 0`)
      assert.ok(clear.i > end.i, `${effect.clear}: after the window test`)
    }
    assert.ok(calls(at(buff.recompute.end).row, 'cl::bkm'), `${buff.recompute.end}: cl::bkm`)
  }
})

test('the recompute reads the stat methods with the buffs; the attack speed buffs come before the cap and the overflow', LOCAL, () => {
  const damage = at(liveBuffs.recompute.damage)
  assert.ok(calls(damage.row, 'cl::bkr') && damage.rows[damage.i - 1].op === 'ldc.i4.1' && field(damage.rows[damage.i + 1]) === 'cl::damage')
  const speed = at(liveBuffs.recompute.attackSpeed)
  assert.ok(calls(speed.row, 'cl::bkt') && speed.rows[speed.i - 1].op === 'ldc.i4.1' && speed.rows[speed.i - 2].op === 'ldc.i4.1' && field(speed.rows[speed.i + 1]) === 'cl::attSpeed')
  assert.equal(field(at(liveBuffs.recompute.interval).row), 'cl::hhd')
  const buffs = at(liveBuffs.cap.il.buffs)
  assert.ok(/^brfalse/.test(buffs.row.op) && buffs.rows[buffs.i - 1].op === 'ldarg.1')
  const cap = at(liveBuffs.cap.il.cap)
  // if (speed > cap && second switch) speed = cap: cgt, ldarg.2, and, brfalse.
  assert.ok(/^brfalse/.test(cap.row.op) && cap.rows[cap.i - 1].op === 'and' && cap.rows[cap.i - 2].op === 'ldarg.2' && cap.rows[cap.i - 3].op === 'cgt')
  for (const buff of liveBuffs.buffs) {
    for (const effect of buff.effects.filter((entry) => entry.applies === 'attackSpeed')) {
      const read = at(effect.read)
      assert.ok(read.i > buffs.i && read.i < cap.i, `${effect.read}: behind the buff switch, before the cap`)
    }
  }
  const overflow = at(liveBuffs.cap.il.overflow)
  assert.ok(calls(overflow.row, 'cl::bkt') && overflow.rows[overflow.i - 1].op === 'ldc.i4.0' && overflow.rows[overflow.i - 2].op === 'ldarg.2', 'cl::bkt(buffs, false)')
})

/** The HeroId test of the branch an instruction stands in (cl::bmo, cl::Update): the last heroId == n before it. */
const branchOf = (rows, i) => branchHero(rows, i)

test('a self effect sits behind its stat method\'s active-time gate; the cast and the end of the active time recompute it', LOCAL, () => {
  const { self } = liveBuffs
  const gateSpans = {}
  for (const [applies, ref] of Object.entries(self.gates)) {
    const gate = at(ref)
    assert.match(gate.row.op, /^ble/, `${ref}: the gate`)
    assert.ok(field(gate.rows[gate.i - 2]) === 'cl::skillActiveTime' && isZero(gate.rows[gate.i - 1]), `${ref}: skillActiveTime > 0`)
    const to = parseInt(/IL_([0-9A-F]{4})/.exec(gate.row.arg)[1], 16)
    gateSpans[applies] = { method: ref.split(' IL_')[0], from: parseInt(gate.row.off, 16), to }
  }
  const end = at(self.end)
  assert.ok(end.row.op === 'stfld' && field(end.row) === 'cl::skillActiveTime' && isZero(end.rows[end.i - 1]), `${self.end}: the active time set to 0`)
  for (const entry of self.heroes) {
    const enumValue = SKILLS[entry.hero].enumValue
    for (const applies of entry.effects) {
      const effect = effectsOf(entry.hero).find((term) => term.applies === applies)
      const span = gateSpans[applies]
      const [method, off] = effect.il.split(' IL_')
      const offset = parseInt(off, 16)
      assert.ok(method === span.method && offset > span.from && offset < span.to, `${entry.hero} ${applies} ${effect.il}: behind the gate`)
    }
    const expected = entry.effects.includes('range') ? 'cl::bkj' : 'cl::bkm'
    for (const [when, ref] of Object.entries(entry.recompute)) {
      const { rows, i, row } = at(ref)
      assert.ok(calls(row, expected), `${entry.hero} ${when}: ${expected}`)
      assert.equal(branchOf(rows, i), enumValue, `${entry.hero} ${when}: in its branch`)
      if (when === 'end') assert.ok(i > end.i, `${entry.hero}: after the active time ran out`)
    }
  }
  // cl::bkj rebuilds the range (cl::bkk: cl.range = cl::bkw(true) × rangeSlider) and then calls cl::bkm.
  const bkj = rowsOf('cl::bkj')
  const bkk = bkj.findIndex((row) => calls(row, 'cl::bkk'))
  const bkm = bkj.findIndex((row) => calls(row, 'cl::bkm'))
  assert.ok(bkk >= 0 && bkm > bkk, 'cl::bkj: cl::bkk, then cl::bkm')
  const range = rowsOf('cl::bkk')
  const store = range.findIndex((row) => row.op === 'stfld' && field(row) === 'cl::range')
  assert.ok(store > 0 && range.slice(store - 8, store).some((row, k, list) => calls(row, 'cl::bkw') && list[k - 1]?.op === 'ldc.i4.1'), 'cl::bkk: cl.range from cl::bkw(true)')
})

// ---- splash (skills.json liveBuffs splash) ----
const { splash } = liveBuffs
const STYLES = readJson(path.join(MODEL_DIR, 'styles.json'))
const MAPS = readJson(path.join(MODEL_DIR, 'goals-maps.json'))
const GOALS = readJson(path.join(MODEL_DIR, 'goals.json'))
const goalsSplash = () => {
  const found = []
  const walk = (node) => {
    if (Array.isArray(node)) node.forEach(walk)
    else if (node && typeof node === 'object') {
      if (node.term === 'splash') found.push(node)
      Object.values(node).forEach(walk)
    }
  }
  walk(GOALS)
  assert.equal(found.length, 1, 'goals.json: one splash term')
  return found[0]
}

test('the splash block names its setting with a new account\'s value, the share\'s sources and the hit rule', () => {
  assert.equal(splash.status, 'verified')
  assert.equal(splash.closedForm?.status, 'modelChoice', 'the closed form leaves it to the simulation, a model choice')
  assert.ok(splash.closedForm.reason.length > 200, 'with the measurement')
  assert.match(splash.setting.loads, /^bt::\w+$/)
  assert.equal(typeof splash.setting.newAccount, 'boolean')
  assert.match(splash.setting.newAccountEvidence, /data\.unity3d/, 'a new account\'s value comes from the scene')
  const refs = [
    splash.setting.il, ...Object.values(splash.hit).filter((value) => value !== splash.hit.evidence), splash.attacks.projectile, splash.attacks.extraShots,
    splash.self.gate, splash.self.flag, ...splash.self.heroes.map((entry) => entry.sink), splash.templar.window.write, splash.templar.window.clear,
    splash.templar.effect.write, splash.templar.effect.read, splash.templar.effect.clear, splash.style.il, splash.mapPerk.reader, splash.mapPerk.il,
  ]
  for (const ref of refs) assert.match(ref, IL_REF)
  assert.equal(splash.hit.radius, goalsSplash().il.read, 'the radius read of goals.json splash')
  assert.deepEqual(splash.self.heroes.map((entry) => entry.hero), ['paladin', 'warlord'])
  for (const entry of splash.self.heroes) {
    const effect = effectsOf(entry.hero).find((term) => term.applies === splash.self.applies)
    assert.ok(effect && effect.target === 'self', `${entry.hero}: a self splash effect`)
    assert.equal(effect.sink, entry.sink, `${entry.hero}: its sink`)
  }
  const templar = effectsOf(splash.templar.caster).find((term) => term.applies === splash.templar.effect.applies)
  assert.deepEqual([templar?.target, templar?.duplicates, templar?.sink], ['heroesInRange', 'latest', splash.templar.effect.write], 'templar: a team splash effect, latest writer')
  const styled = Object.values(STYLES.styles).flatMap((style) => style.personal.filter((effect) => effect.effect === splash.style.effect))
  assert.deepEqual(styled.map((effect) => effect.il), [splash.style.il], 'one style adds to the share, at the cited offset')
  assert.equal(MAPS.mapPerks.perks.filter((perk) => perk.readers.includes(splash.mapPerk.reader)).length, 1, 'one map perk read there')
  assert.ok(splash.notModelled.every((entry) => entry.reason.length > 40))
})

test('splash is read at the hit: canSplash, num > 0, the setting, num x the hit within cl::bms(3) of the target', LOCAL, () => {
  const setting = at(splash.setting.il)
  assert.deepEqual([setting.row.op, field(setting.row)], ['ldfld', splash.setting.loads], splash.setting.il)
  assert.match(setting.rows[setting.i + 1].op, /^brfalse/)
  const can = at(splash.hit.canSplash)
  assert.ok(can.row.op === 'ldarg.s' && can.row.arg === 'd' && /^brfalse/.test(can.rows[can.i + 1].op), 'canSplash')
  const share = at(splash.hit.share)
  assert.ok(/^ble/.test(share.row.op) && isZero(share.rows[share.i - 1]) && share.rows[share.i - 2].arg === 'V_8', 'num > 0')
  assert.ok(share.i < setting.i, 'the share, then the setting')
  const value = at(splash.hit.value)
  assert.ok(calls(value.row, 'BreakInfinity.BigDouble::cft') && calls(value.rows[value.i - 1], 'BreakInfinity.BigDouble::cfp'), 'num x the hit')
  assert.deepEqual([value.rows[value.i - 2].arg, value.rows[value.i - 3].op], ['V_8', 'ldloc.2'])
  const radius = at(splash.hit.radius)
  assert.ok(calls(radius.row, 'cl::bms') && radius.rows[radius.i - 1].op === 'ldc.r4' && Number(radius.rows[radius.i - 1].arg) === goalsSplash().value, 'cl::bms(3)')
  assert.deepEqual(rowsOf('cl::bms').map((row) => row.op), ['ldarg.1', 'dup', 'mul', 'ret'], 'cl::bms(r) = r x r')
  const target = at(splash.hit.target)
  assert.ok(target.row.op === 'stloc.2' && target.rows[target.i - 1].arg === 'V_48' && calls(target.rows[target.i - 3], 'BreakInfinity.BigDouble::cgd'), 'the target: the splash hit when it is more')
  const neighbour = at(splash.hit.neighbour)
  assert.ok(calls(neighbour.row, 'by::zt') && neighbour.rows.slice(neighbour.i - 5, neighbour.i).every((row) => row.op === 'ldc.i4.0'), 'no crit roll, no splash, no flag')
  assert.equal(neighbour.rows[neighbour.i - 6].arg, 'V_48', 'num x the hit')
  for (const ref of [splash.attacks.projectile, splash.attacks.extraShots]) {
    const call = at(ref)
    assert.ok(calls(call.row, 'cl::bmp'), ref)
    const hit = call.rows.slice(call.i - 9, call.i).findIndex((row) => row.op === 'ldloc.1') + call.i - 9
    assert.ok(call.rows[hit + 1].op === 'ldc.i4.1' && call.rows[hit + 2].op === 'ldc.i4.1', `${ref}: canCrit and canSplash true`)
  }
})

test('the share: the paladin and warlord while active, the templar buff, the style and the map perk', LOCAL, () => {
  const gate = at(splash.self.gate)
  assert.ok(gate.row.op === 'cgt' && isZero(gate.rows[gate.i - 1]) && field(gate.rows[gate.i - 2]) === 'cl::skillActiveTime', 'skillActiveTime > 0')
  const flag = at(splash.self.flag)
  assert.ok(flag.row.op === 'and' && flag.rows[flag.i - 1].arg === 'd' && /^brfalse/.test(flag.rows[flag.i + 1].op), 'and canSplash')
  assert.equal(flag.rows[flag.i + 1].arg, splash.hit.canSplash.split(' ')[1], 'skips to the splash block')
  const blockEnd = at(splash.hit.canSplash).i
  for (const entry of splash.self.heroes) {
    const sink = at(entry.sink)
    assert.ok(sink.row.op === 'stloc.s' && sink.row.arg === 'V_8' && sink.rows[sink.i - 1].op === 'add', `${entry.sink}: num + the value`)
    assert.ok(sink.i > flag.i && sink.i < blockEnd, `${entry.hero}: behind the gate`)
    assert.equal(branchHero(sink.rows, sink.i), SKILLS[entry.hero].enumValue, `${entry.hero}: in its branch`)
  }
  const { templar } = splash
  const window = at(templar.window.write)
  assert.equal(field(window.row), templar.window.field)
  assert.equal(field(window.rows[window.i - 1]), 'cl::skillActiveTime', 'the window is the caster\'s active time')
  assert.equal(branchHero(window.rows, window.i), SKILLS.templar.enumValue, 'in the templar branch')
  assert.ok(window.rows.slice(window.i - 30, window.i).some((row) => field(row) === 'cl::heroesInRange'), 'over heroesInRange')
  const write = at(templar.effect.write)
  assert.deepEqual([write.row.op, field(write.row)], ['stfld', templar.effect.field])
  const read = at(templar.effect.read)
  assert.ok(field(read.row) === templar.effect.field && read.rows[read.i + 1].op === 'add' && read.rows[read.i + 2].arg === 'V_8', 'added to num as it is')
  const end = at(templar.window.clear)
  assert.ok(/^bgt/.test(end.row.op) && field(end.rows[end.i - 2]) === templar.window.field && isZero(end.rows[end.i - 1]), 'window > 0')
  const clear = at(templar.effect.clear)
  assert.ok(field(clear.row) === templar.effect.field && isZero(clear.rows[clear.i - 1]) && clear.i > end.i, 'cleared at 0')
  const style = Object.values(STYLES.styles).find((entry) => entry.personal.some((effect) => effect.effect === splash.style.effect))
  const styleRow = at(splash.style.il)
  const effect = style.personal.find((entry) => entry.effect === splash.style.effect)
  assert.equal(Number(styleRow.row.arg), effect.value, `${splash.style.il}: the style's value`)
  const test = styleRow.rows.slice(styleRow.i - 6, styleRow.i)
  assert.ok(test.some((row) => field(row) === 'cp::combatStyle') && test.some((row) => row.op === `ldc.i4.${style.enumValue}`), 'its combatStyle')
  const perk = MAPS.mapPerks.perks.find((entry) => entry.readers.includes(splash.mapPerk.reader))
  const reader = at(splash.mapPerk.reader)
  assert.ok(calls(reader.row, 'ci::bjn') && Number(reader.rows[reader.i - 1].arg) === perk.enumIndex, 'ci::bjn of the perk')
  const scale = at(splash.mapPerk.il)
  assert.ok(scale.row.op === 'ldc.r4' && Number(scale.row.arg) === splash.mapPerk.scale && scale.i > reader.i, 'x the scale')
  const onMap = reader.rows.slice(reader.i - 12, reader.i).find((row) => /^ldc\.i4/.test(row.op) && reader.rows[reader.rows.indexOf(row) - 1]?.arg?.endsWith('bt::onMapNum'))
  assert.equal(Number(onMap?.op.split('.').at(-1)), perk.onMapNum, 'on the perk\'s map')
  // The order of the adds: own skill, templar, templar mastery, style, map perk.
  const order = [splash.self.heroes[1].sink, templar.effect.read, splash.style.il, splash.mapPerk.reader].map((ref) => at(ref).i)
  assert.deepEqual([...order].sort((a, b) => a - b), order)
})
