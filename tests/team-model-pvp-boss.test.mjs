// pipeline/team-model/goals-pvp-boss.json: what one attempt at the Immortal Boss (the game's PvP boss) scores.
// The first tests check the table on its own. The others re-read the cited IL and the probe files kept in
// forensics/research/2026-12-24-v17-1/pvp-boss/ (written by its probes/probes.sh) and skip without them: every
// cited offset is an instruction holding the constant or the field the table says, and every call of by::zt,
// the method a hit goes through, is one of the table's hit paths or a clone, each reached the way the table says.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (...parts) => JSON.parse(fs.readFileSync(path.join(ROOT, ...parts), 'utf8'))
const table = readJson('pipeline', 'team-model', 'goals-pvp-boss.json')
const styles = readJson('pipeline', 'team-model', 'styles.json')

const RESEARCH = path.join(ROOT, 'forensics', 'research', '2026-12-24-v17-1', 'pvp-boss')
const IL_DIR = path.join(RESEARCH, 'il')
const PROBES = path.join(RESEARCH, 'probes')
const LOCAL = skipUnless(fs.existsSync(IL_DIR) && fs.existsSync(PROBES), 'requires the local IL dumps and probes in forensics/research')

const STATUSES = ['verified', 'inferred', 'modelChoice']
const INT_MAX = 2147483647
/** A method and an offset: `by::zt IL_1511`, `cl/cj::MoveNext IL_00D1`, `ha/<updPanel>d__122::MoveNext IL_07C5`. */
const REF = /^([A-Za-z_][\w.]*(?:\/[\w<>.]+)?::[\w.<>]+) IL_([0-9A-F]{4})$/
/** A method named in a text, or a bare offset that belongs to the method named last before it. */
const TEXT_TOKEN = /([A-Za-z_][\w.]*(?:\/[\w<>.]+)?::[A-Za-z_<][\w<>.]*)|\bIL_([0-9A-F]{4})\b/g

/** Every object of the table with its path. */
function* nodes(value, where = '') {
  if (Array.isArray(value)) {
    for (const [at, inner] of value.entries()) yield* nodes(inner, `${where}[${at}]`)
  } else if (value && typeof value === 'object') {
    yield { node: value, where }
    for (const [key, inner] of Object.entries(value)) yield* nodes(inner, where ? `${where}.${key}` : key)
  }
}

/** The IL references of an `il` value: one ref, a list, or an object of refs (or lists of refs). */
const refsOf = (il) => (typeof il === 'string' ? [il] : Array.isArray(il) ? il.flatMap(refsOf) : il && typeof il === 'object' ? Object.values(il).flatMap(refsOf) : [])

/** Every `Type::method IL_xxxx` of a text, a bare `IL_xxxx` counting for the method named last before it. */
function textRefs(text) {
  const refs = []
  let method = null
  for (const match of text.matchAll(TEXT_TOKEN)) {
    if (match[1]) method = match[1]
    else if (method) refs.push(`${method} IL_${match[2]}`)
  }
  return refs
}

/** Every IL reference the table cites: `il`, `flag`, `ref`, the `says` lines and the evidence texts. */
function citedRefs() {
  const refs = []
  for (const { node, where } of nodes(table)) {
    if (node.il !== undefined && !where.startsWith('hitPaths.clones')) refs.push(...refsOf(node.il).map((ref) => ({ ref, where })))
    for (const key of ['flag', 'ref']) if (typeof node[key] === 'string') refs.push({ ref: node[key], where: `${where}.${key}` })
    for (const key of ['evidence', 'reason', 'rule']) {
      if (typeof node[key] === 'string') refs.push(...textRefs(node[key]).map((ref) => ({ ref, where: `${where}.${key}` })))
    }
  }
  return refs
}

// ---- the table on its own ----

test('the table is of the build of the other team tables, with notes, statuses and reasons', () => {
  assert.equal(table.buildGuid, styles.buildGuid)
  assert.ok(Array.isArray(table.notes) && table.notes.length > 0)
  const ids = table.notModelled.map((entry) => entry.id)
  assert.equal(new Set(ids).size, ids.length, 'notModelled ids are unique')
  for (const entry of table.notModelled) assert.ok(entry.id && entry.reason?.length > 20, `notModelled ${entry.id}`)
  for (const { node, where } of nodes(table)) {
    if (node.status === undefined) continue
    assert.ok(STATUSES.includes(node.status), `${where}: status ${node.status}`)
    if (node.status === 'modelChoice') assert.ok(node.reason?.length > 20, `${where}: a model choice gives its reason`)
    else assert.ok(node.evidence?.length > 10, `${where}: evidence`)
  }
  for (const { ref, where } of citedRefs()) assert.match(ref, REF, `${where}: ${ref}`)
})

test('the name is the one the game shows, in every language of the page', () => {
  assert.equal(table.name.en, 'Immortal Boss')
  assert.match(table.name.evidence, /none in Turkish/)
})

test('a hit scores the log10 of its damage times one crit tier, the boss holds int.MaxValue score points, and the score stops there', () => {
  const tiers = table.score.tiers.values
  assert.deepEqual(tiers.map((entry) => entry.tier), ['divine', 'ultra', 'super', 'normal'])
  assert.deepEqual(tiers.map((entry) => entry.value), [1.6, 1.5, 1.25, 1.1])
  assert.equal(table.hp.value, INT_MAX)
  assert.equal(table.score.cap.value, INT_MAX)
  assert.equal(table.score.kill.value, INT_MAX)
  assert.equal(table.score.half.value, 2)
  assert.equal(table.enums.enemyClass.value, 11)
  assert.deepEqual(table.enums.heroClass, { ...table.enums.heroClass, melee: 0, mage: 1, range: 2 })
  assert.deepEqual([0, 1, 2, 3, 4], ['empty', 'noImmunity', 'immuneMelee', 'immuneMage', 'immuneRange'].map((name) => table.enums.modifier[name]))
  assert.deepEqual(table.save.modifier.map, { 0: 1, 1: 2, 2: 3, 3: 4 })
})

test('the save fields are named once each, as save fields the team account scan leaves alone', () => {
  assert.doesNotMatch(JSON.stringify(table), /\bbt(::|\.)/, 'the team account reads every `bt::` name of a table; these fields have their own reader')
  const fields = [
    table.save.league.field, table.save.modifier.field, table.save.attempts.field,
    ...Object.values(table.save.last.fields), ...Object.values(table.save.best.fields),
  ]
  assert.equal(new Set(fields).size, fields.length)
  assert.equal(table.save.saveClass, 'bt')
  for (const field of fields) assert.match(field, /^pvpBoss\w+$/)
  assert.deepEqual(Object.keys(table.save.last.fields), Object.keys(table.save.best.fields))
})

test('every call of the hit method is a hit path or a clone, once', () => {
  const { paths, clones } = table.hitPaths
  const refs = [...paths.map((entry) => entry.ref), ...clones]
  assert.equal(new Set(refs).size, refs.length)
  assert.equal(new Set(paths.map((entry) => entry.id)).size, paths.length)
  for (const entry of paths) {
    assert.ok(['calls', 'unityMessage', 'coroutine', 'unused'].includes(entry.reach), `${entry.id}: reach ${entry.reach}`)
    assert.equal(typeof entry.boss, 'boolean', `${entry.id}: boss`)
    if (entry.reach === 'coroutine') assert.match(entry.via, /^\w+::\w+$/, `${entry.id}: the method that starts it`)
  }
  assert.equal(refs.length, 32, 'the call sites of by::zt in build c597294a')
})

test('nothing in the table speaks of bans, limits or detectors', () => {
  const text = JSON.stringify(table)
  assert.doesNotMatch(text, /\bban|detector|\blimit/i)
})

// ---- against the IL and the probes ----

/** A method's dump file: `/` written `_`, `::` written `__`, `<` and `>` left out (Windows names). */
const dumpFile = (method) => path.join(IL_DIR, `${method.replaceAll('/', '_').replace('::', '__').replace(/[<>]/g, '')}.il.txt`)

const dumps = new Map()
function rowsOf(method) {
  if (!dumps.has(method)) {
    const file = dumpFile(method)
    assert.ok(fs.existsSync(file), `an IL dump of ${method}`)
    const rows = fs.readFileSync(file, 'utf8').split(/\r?\n/).flatMap((line) => {
      const match = /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)
      return match ? [{ off: match[1], op: match[2], arg: match[3] ?? '' }] : []
    })
    dumps.set(method, rows)
  }
  return dumps.get(method)
}
function rowAt(ref) {
  const [, method, off] = REF.exec(ref)
  const rows = rowsOf(method)
  const at = rows.findIndex((row) => row.off === off)
  assert.ok(at >= 0, `${ref} is an instruction`)
  return { rows, at, row: rows[at] }
}
/** The number a ldc row loads. */
function numberOf(row) {
  const short = /^ldc\.i4\.(m1|\d)$/.exec(row.op)
  if (short) return short[1] === 'm1' ? -1 : Number(short[1])
  return /^ldc\.(i4(\.s)?|r4|r8)$/.test(row.op) ? Number(row.arg) : undefined
}
const probe = (name) => fs.readFileSync(path.join(PROBES, name), 'utf8').split(/\r?\n/).filter(Boolean)

test('the dumps and probes are of the table\'s build', LOCAL, () => {
  for (const dir of [IL_DIR, PROBES]) assert.equal(fs.readFileSync(path.join(dir, 'BUILD'), 'utf8').trim(), table.buildGuid, dir)
})

test('every cited offset is an instruction of its method', LOCAL, () => {
  for (const { ref } of citedRefs()) rowAt(ref)
})

test('the constants are the ones the IL loads', LOCAL, () => {
  const at = (ref) => rowAt(ref).row
  assert.equal(numberOf(at(table.enums.enemyClass.il.compare)), table.enums.enemyClass.value)
  assert.equal(numberOf(at(table.hp.il.set)), table.hp.value)
  assert.match(at(table.hp.il.lose).arg, /by::currHp$/)
  assert.equal(numberOf(at(table.score.cap.il)), table.score.cap.value)
  assert.equal(numberOf(at(table.score.kill.il)), table.score.kill.value)
  for (const tier of table.score.tiers.values) {
    assert.equal(numberOf(at(tier.il)), tier.value, tier.tier)
    assert.equal(at(tier.flag).op.startsWith('stloc'), true, `${tier.tier}: the crit flag is stored there`)
  }
  assert.equal(numberOf(at(table.score.half.il.divide)), table.score.half.value)
  assert.deepEqual([numberOf(at(table.score.half.il.leagueSilver)), numberOf(at(table.score.half.il.leagueGold))], table.score.half.leagues)
  assert.equal(numberOf(at(table.score.half.il.melee)), table.enums.modifier.immuneMelee)
  assert.match(at(table.score.perHit.il.round).arg, /BigDouble::cfc\(/)
  assert.match(at(table.score.perHit.il.log10).arg, /BigDouble::cgh\(/)
  assert.match(at(table.score.perHit.il.sum).arg, /System\.Math::Round\(/)
  for (const say of table.score.perHit.says) assert.ok(at(say.il).arg.includes(`${say.calls}(`), say.text)
  assert.equal(numberOf(at(table.movement.speed.il.boss)), table.movement.speed.value)
  assert.equal(numberOf(at(table.movement.speed.il.class)), table.enums.enemyClass.value)
  assert.equal(numberOf(at(table.movement.slows.il.chill)), table.movement.slows.values.chill)
  assert.equal(numberOf(at(table.movement.slows.il.floor)), table.movement.slows.values.floor)
  assert.equal(numberOf(at(table.movement.stops.il.zero)), 0)
  assert.match(at(table.movement.setting.il.factor).arg, /ci::bes\(/)
  assert.match(at(table.movement.controlImmune.il.check).arg, /by::zs\(/)
  assert.equal(numberOf(at(table.movement.controlImmune.il.class)), table.enums.enemyClass.value)
  assert.equal(numberOf(at(table.movement.controlImmune.il.league)), table.duration.masterTimer.league)
  assert.equal(numberOf(at(table.duration.masterTimer.il.set)), table.duration.masterTimer.value)
  assert.equal(numberOf(at(table.save.attempts.il.cost)), table.save.attempts.value)
})

test('the confused walk factor is one value in the IL, in this table and in skill-mastery.json; the teleport delay is the IL\'s', LOCAL, () => {
  const at = (ref) => rowAt(ref).row
  const { confuse, teleport } = table.movement
  assert.equal(numberOf(at(confuse.il.perLevel)), confuse.value)
  const mastery = readJson('pipeline', 'team-model', 'skill-mastery.json').mastery.elementalist.formula
  const coefficient = Number(/walk back × \(1 \+ ([\d.]+)·L\)/.exec(mastery)?.[1])
  assert.equal(coefficient, confuse.value, `skill-mastery.json elementalist: ${mastery}`)
  assert.equal(numberOf(at(teleport.il.delay)), teleport.value)
  assert.match(at(teleport.il.start).arg, /by::onPathNum$/)
  assert.match(at(teleport.il.store).arg, /by::delaySpawnTimer$/)
})

test('a bleed tick is a hit of its own: its call of by::zt is a hit path, at the interval and crit flag the IL gives', LOCAL, () => {
  const at = (ref) => rowAt(ref).row
  const paths = new Map(table.hitPaths.paths.map((entry) => [entry.id, entry.ref]))
  const { forester, militia } = table.bleeds
  assert.equal(forester.il.tick, paths.get('foresterBleed'))
  assert.equal(militia.il.tick, paths.get('militiaBleed'))
  for (const bleed of [forester, militia]) assert.match(at(bleed.il.tick).arg, /by::zt\(/)
  assert.equal(numberOf(at(forester.il.reset)), forester.interval)
  assert.equal(numberOf(at(forester.il.set)), forester.interval)
  assert.equal(numberOf(at(militia.il.clock)), militia.interval)
  // The crit flag is the third argument of the tick's by::zt call: on for the forester, off for the militia.
  assert.equal(numberOf(at(forester.il.crit)), 1)
  assert.equal(numberOf(at(militia.il.crit)), 0)
  assert.match(at(forester.il.clear).arg, /by::foresterSkillBleedTime$/)
  assert.match(at(militia.il.count).arg, /by::militiaMasteryBleedTimes$/)
  // The forester's bleed takes the hit argument (before its crit), the militia's the copy the crit multiplied; the
  // cast hit of both turns flag f on, so it counts where only skill hits do.
  assert.equal(at(forester.il.hit).op, 'ldarg.2')
  assert.equal(at(militia.il.hit).op, 'ldloc.2')
  const copy = rowAt('by::zt IL_00B3').row
  assert.equal(copy.op, 'stloc.2')
  for (const bleed of [forester, militia]) {
    const { rows, at: from } = rowAt(bleed.il.skillHit)
    assert.deepEqual([rows[from - 1].op, rows[from].op, rows[from].arg], ['ldc.i4.1', 'starg.s', 'f'])
  }
})

test('the league and modifier rules compare the values the table names', LOCAL, () => {
  const at = (ref) => rowAt(ref).row
  const { diamond, master, skillsOnly } = table.immunity
  assert.equal(numberOf(at(diamond.il.league)), diamond.league)
  assert.equal(numberOf(at(master.il.league)), master.league)
  for (const rule of [diamond, master]) {
    assert.equal(numberOf(at(rule.il.melee)), table.enums.modifier.immuneMelee)
    assert.equal(numberOf(at(rule.il.mage)), table.enums.modifier.immuneMage)
    assert.equal(numberOf(at(rule.il.range)), table.enums.modifier.immuneRange)
  }
  assert.equal(numberOf(at(master.il.noImmunity)), table.enums.modifier.noImmunity)
  assert.equal(at(skillsOnly.il.f).arg, 'f')
  assert.equal(at(skillsOnly.il.g).arg, 'g')
  assert.match(at(skillsOnly.il.noSkills).arg, /::targetNoSkills$/)
  assert.match(at(table.immunity.check.il.class).arg, /cl::bmi\(/)
  assert.match(at(table.immunity.check.il.target).arg, /cl::bmj\(/)
  // The server's value 0 to 3 is stored as the modifier 1 to 4, in that order.
  const { rows, at: from } = rowAt(table.save.modifier.il.server)
  const stored = rows.slice(from).filter((row, i, all) => all[i + 1]?.op === 'stfld' && /ha::pvpBossModifier$/.test(all[i + 1].arg)).slice(0, 4).map(numberOf)
  assert.deepEqual(stored, Object.values(table.save.modifier.map))
})

test('the save fields are the ones the cited instructions read and write', LOCAL, () => {
  const field = (ref) => rowAt(ref).row.arg.split(' ').at(-1).replace(`${table.save.saveClass}::`, '')
  const { league, modifier, attempts, last, best } = table.save
  assert.equal(field(league.il.immunity), league.field)
  assert.equal(field(league.il.half), league.field)
  assert.equal(field(modifier.il.join), modifier.field)
  assert.equal(field(modifier.il.fill), modifier.field)
  assert.equal(field(attempts.il.count), attempts.field)
  for (const key of Object.keys(last.fields)) assert.equal(field(last.il[key]), last.fields[key], `last ${key}`)
  assert.equal(field(best.il.last), last.fields.score)
  assert.equal(field(best.il.best), best.fields.score)
  assert.equal(rowAt(best.il.compare).row.op, 'bgt.s', 'a higher score replaces the best')
  assert.equal(field(best.il.store), best.fields.score)
})

test('every call of by::zt is a hit path or a clone, reached the way the table says', LOCAL, () => {
  const sites = probe('zt-callsites.txt').map((line) => line.replace(/\s+/, ' IL_').replace('IL_IL_', 'IL_'))
  const { paths, clones } = table.hitPaths
  assert.deepEqual([...new Set(sites)].sort(), [...paths.map((entry) => entry.ref), ...clones].sort())
  const counts = new Map(probe('zt-caller-counts.txt').map((line) => line.split('\t')))
  const creators = new Map(probe('coroutines.txt').map((line) => line.split('\t')).map(([inner, creator, count]) => [inner, { creator, count: Number(count) }]))
  const methodOf = (ref) => REF.exec(ref)[1]
  for (const entry of paths) {
    const method = methodOf(entry.ref)
    if (entry.reach !== 'unused') assert.match(rowAt(entry.ref).row.arg, /by::zt\(/, `${entry.id}: a call of by::zt`)
    if (entry.reach === 'calls') assert.ok(Number(counts.get(method)) > 0, `${entry.id}: ${method} has call sites`)
    if (entry.reach === 'unityMessage') assert.match(method, /::Update$/, entry.id)
    if (entry.reach === 'coroutine') {
      const made = creators.get(method)
      assert.equal(made?.creator, entry.via, `${entry.id}: started by ${entry.via}`)
      assert.ok(made.count > 0, `${entry.id}: ${entry.via} has call sites`)
    }
    if (entry.reach === 'unused') {
      const type = method.split('::')[0]
      const outside = probe('gn-fieldrefs.txt').filter((line) => !line.startsWith('##') && !line.trim().startsWith(`${type}::`))
      assert.deepEqual(outside, [], `${entry.id}: nothing outside ${type} sets its hit up`)
    }
  }
  for (const ref of clones) {
    const method = methodOf(ref)
    assert.equal(counts.get(method), '0', `${ref}: a clone has no call site`)
    assert.doesNotMatch(method, /::(Update|MoveNext)$/, `${ref}: a clone is not an engine entry`)
  }
})

test('the methods that check for the boss class are the ones the model choice of no waves names', LOCAL, () => {
  const live = probe('class11-checks.txt').map((line) => line.split('\t')).filter(([method, callers]) => callers !== 'callers=0' || /::(Update|MoveNext)$/.test(method))
  const noWaves = table.modelChoice.find((entry) => entry.id === 'noWaves')
  assert.deepEqual(live.map(([method]) => method).sort(), [...noWaves.checks].sort())
})
