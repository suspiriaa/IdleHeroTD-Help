// The goals tables (pipeline/team-model/goals*.json) and the checks every term goes through: its constant,
// the field it loads or the method it calls, the instruction that applies its op, the field that gives its
// scope, the says claims of its formula, and the entry of another table it takes its values from.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { ROOT } from './env.mjs'
import { METHOD, OP_FAMILY, calls, fieldOf, fieldScope, ilFileName, loads, numericOperand, parseIl } from './goals-il.mjs'

export const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
export const MODEL_DIR = path.join(ROOT, 'pipeline', 'team-model')
export const GOALS_FILE = path.join(MODEL_DIR, 'goals.json')
export const WAVES_FILE = path.join(MODEL_DIR, 'goals-waves.json')
export const MAPS_FILE = path.join(MODEL_DIR, 'goals-maps.json')
export const INPUTS_FILE = path.join(MODEL_DIR, 'goals-inputs.json')
export const ACCOUNT_GOALS = ['gold', 'exp', 'energy', 'damage', 'other']
export const ACCOUNT_FILES = ACCOUNT_GOALS.map((goal) => path.join(MODEL_DIR, `goals-account-${goal}.json`))
export const TERM_FILES = [GOALS_FILE, WAVES_FILE, MAPS_FILE]
export const MODEL_FILES = [...TERM_FILES, INPUTS_FILE, ...ACCOUNT_FILES]
export const ACCOUNT_FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'goals-account-reads.json')
export const UPGRADE_MODEL = path.join(ROOT, 'pipeline', 'upgrade-model.json')
export const MAP_DATA = path.join(ROOT, 'src', 'data', 'map-data.json')

// The tables a term may take its values from (source "<table> <key.path>").
const OTHER_TABLES = [
  'styles.json', 'aggregation.json', 'hero-attributes.json', 'upgrade-model.json', 'skills.json', 'skills-damage.json', 'skills-economy.json',
  'skills-support.json', 'skill-mastery.json', 'skill-timing.json',
]
export const otherTable = (name) => readJson(name === 'upgrade-model.json' ? UPGRADE_MODEL : path.join(MODEL_DIR, name))

const RESEARCH = path.join(ROOT, 'forensics', 'research', '2026-10-27-team-formulas')
export const IL_DIR = path.join(RESEARCH, 'goals', 'il')
export const CALLERS_FILE = path.join(RESEARCH, 'goals', 'probes', 'callers.txt')
export const READERS_FILE = path.join(RESEARCH, 'goals', 'probes', 'perk-slot-readers.txt')
export const ASTRAL_FILE = path.join(RESEARCH, 'goals', 'probes', 'astral-readers.txt')
export const ZN_FILE = path.join(RESEARCH, 'goals', 'probes', 'zn-sites.txt')
export const BIGDOUBLE_FILE = path.join(RESEARCH, 'decomp', 'BreakInfinity', 'BigDouble.cs')
export const ENEMY_CLASS_FILE = path.join(RESEARCH, 'decomp', 'EnemyClass.cs')
export const CELLS_FILE = path.join(ROOT, 'forensics', 'research', '2026-10-27-save-economy', 'upgrade-cells.json')
export const localEvidence = [IL_DIR, CALLERS_FILE, READERS_FILE, ASTRAL_FILE, ZN_FILE, BIGDOUBLE_FILE, ENEMY_CLASS_FILE, CELLS_FILE].every((file) => fs.existsSync(file))

export const EVIDENCE = new RegExp(`${METHOD} IL_[0-9A-F]{4}`)
export const IL_REF = new RegExp(`^${METHOD} IL_[0-9A-F]{4}$`)
export const SCOPES = ['account', 'team', 'personal', 'enemy']
export const STATUSES = ['verified', 'inferred', 'modelChoice']
export const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)
export const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))

// Every object of a table that matches `keep`, with its JSON path.
export function* objectsOf(node, where, keep) {
  if (node === null || typeof node !== 'object') return
  if (!Array.isArray(node) && keep(node)) yield { node, where }
  for (const [key, value] of Object.entries(node)) yield* objectsOf(value, Array.isArray(node) ? `${where}[${key}]` : `${where}.${key}`, keep)
}
export const termsOf = (model, where) => objectsOf(model, where, (node) => typeof node.term === 'string')
export const byTerm = (list) => Object.fromEntries(list.map((t) => [t.term, t]))
export const ilRefsOf = (term) => (term.il === undefined ? [] : typeof term.il === 'string' ? [term.il] : Object.values(term.il).flat())
// The instruction that holds the constant, and the one that loads or calls what the term names.
export const kRefOf = (term) => (typeof term.il === 'string' ? (term.loads || term.calls ? undefined : term.il) : term.il?.k)
export const readRefOf = (term) => (typeof term.il === 'string' ? term.il : term.il?.read ?? term.il?.call)

// ---- the local IL dumps ----

const IL_BUILD_FILE = path.join(IL_DIR, 'BUILD')
export function assertIlBuild() {
  assert.ok(fs.existsSync(IL_BUILD_FILE), 'il/BUILD names the build the IL dumps were made from')
  const build = fs.readFileSync(IL_BUILD_FILE, 'utf8').trim()
  for (const file of MODEL_FILES) assert.equal(build, readJson(file).buildGuid, `the IL dumps are of another build than ${path.basename(file)}`)
}
export const ilFileOf = (method) => path.join(IL_DIR, ilFileName(method))
const ilCache = new Map()
export function ilOf(method) {
  if (ilCache.size === 0) assertIlBuild()
  if (!ilCache.has(method)) ilCache.set(method, parseIl(fs.readFileSync(ilFileOf(method), 'utf8')))
  return ilCache.get(method)
}
export const ilHeader = (method) => fs.readFileSync(ilFileOf(method), 'utf8').split(/\r?\n/)[0]
export function refOf(ref) {
  const [method, off] = ref.split(' IL_')
  const rows = ilOf(method)
  const i = rows.findIndex((row) => row.off === off)
  assert.ok(i >= 0, `${ref}: no such instruction`)
  return { rows, i, method, row: rows[i] }
}
export const callersMap = () => new Map(fs.readFileSync(CALLERS_FILE, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#')).map((l) => l.split('\t')).map(([m, c, kind, via]) => [m, { callers: Number(c), kind, via }]))

// "Type::method IL_xxxx IL_yyyy …": every offset, with the method named last before it.
export function* citedOffsets(text) {
  let method = null
  for (const match of text.matchAll(new RegExp(`(?:(${METHOD}) )?IL_([0-9A-F]{4})`, 'g'))) {
    if (match[1]) method = match[1]
    if (method) yield { method, off: match[2] }
  }
}
export const citedSet = (text) => new Set([...citedOffsets(text)].map(({ method, off }) => `${method} IL_${off}`))

// ---- the checks of one term ----

// The constant at il.k (a constant subtracted right after counts negative), the load or call at il.read.
export function checkTerm(term, where) {
  const kRef = kRefOf(term)
  if (isFiniteNumber(term.value) && kRef) {
    const { rows, i } = refOf(kRef)
    const sign = rows[i + 1]?.op === 'sub' && term.value < 0 ? -1 : 1
    assert.ok(near(sign * numericOperand(rows[i]), term.value), `${where}: ${kRef} holds ${rows[i].arg}, not ${term.value}`)
  }
  const readRef = readRefOf(term)
  if (term.loads) assert.ok(loads(refOf(readRef).row, term.loads), `${where}: ${readRef} loads ${term.loads}`)
  if (term.calls) assert.ok(calls(refOf(readRef).row, term.calls), `${where}: ${readRef} calls ${term.calls}`)
}

// il.op applies the op: a multiplication for mul, a branch for gate, a Random.Range call for chance, …
export function checkOp(term, where) {
  if (term.op === 'rule') return
  assert.ok(typeof term.il?.op === 'string', `${where}: il.op names the instruction of ${term.op}`)
  const { rows, i, row } = refOf(term.il.op)
  assert.ok(OP_FAMILY[term.op](row), `${where}: ${term.il.op} (${row.op} ${row.arg}) does not apply ${term.op}`)
  // the k × L product inside (1 ± k × L) is part of the factor, not the multiplication by it
  const next = rows.slice(i + 1).find((r) => !/^conv\./.test(r.op))
  if (['mul', 'expect'].includes(term.op) && row.op === 'mul') assert.ok(!['add', 'sub'].includes(next?.op), `${where}: ${term.il.op} is the k × L of a factor`)
  // a factor that is the starting value of a method (its first instruction) multiplies where that method is called
  const kRef = kRefOf(term)
  if (term.op === 'mul' && kRef?.endsWith(' IL_0000')) {
    const method = kRef.split(' IL_')[0]
    assert.ok(term.il.op.split(' IL_')[0] !== method && rows.slice(Math.max(0, i - 6), i).some((r) => calls(r, method)), `${where}: ${term.il.op} multiplies the result of ${method}`)
  }
}

// The scope is the scope of the field the term loads, or of the field loaded at il.scope.
export function checkScope(term, where) {
  if (term.il?.scope) {
    const { row } = refOf(term.il.scope)
    assert.ok(/^ld(s)?fld$/.test(row.op), `${where}: ${term.il.scope} loads a field`)
    assert.equal(fieldScope(fieldOf(row)), term.scope, `${where}: ${term.il.scope} loads ${fieldOf(row)}, not a ${term.scope} field`)
    return
  }
  assert.ok(term.loads, `${where}: a term without il.scope takes its scope from loads`)
  assert.equal(fieldScope(term.loads), term.scope, `${where}: ${term.loads} is not a ${term.scope} field`)
}

// says: each claim quotes the formula and names an instruction that holds it.
const SAY_FACTS = ['value', 'op', 'loads', 'calls', 'returns', 'neverStores']
export function checkSays(node, where, text = node.formula ?? node.rule) {
  for (const say of node.says ?? []) {
    const at = `${where}: says "${say.text}"`
    assert.ok(typeof text === 'string' && text.includes(say.text), `${at} is not in the formula`)
    assert.equal(SAY_FACTS.filter((key) => key in say).length, 1, `${at}: one fact`)
    checkSay(say, at)
  }
}
export function checkSay(say, at) {
  if (say.method) {
    if (say.returns) assert.ok(ilHeader(say.method).startsWith(`METHOD ${say.returns} `), `${at}: ${say.method} returns ${say.returns}`)
    if (say.neverStores) assert.ok(!ilOf(say.method).some((row) => /^st(s)?fld$/.test(row.op) && fieldOf(row) === say.neverStores), `${at}: ${say.method} stores ${say.neverStores}`)
    return
  }
  const { rows, i, row } = refOf(say.il)
  if ('value' in say) assert.ok(near(numericOperand(row), say.value), `${at}: ${say.il} holds ${row.arg}`)
  if (say.op) assert.ok(row.op === say.op || row.op.startsWith(`${say.op}.`), `${at}: ${say.il} is ${row.op}`)
  if (say.loads) assert.ok(loads(row, say.loads), `${at}: ${say.il} loads ${say.loads}`)
  if (say.calls) assert.ok(calls(row, say.calls), `${at}: ${say.il} calls ${say.calls}`)
  if (say.guard) assert.ok(rows.slice(Math.max(0, i - 12), i).some((r) => loads(r, say.guard)), `${at}: guarded by ${say.guard}`)
}

// source "<table> <key.path>": the entry exists and cites every constant and read of the term that this
// table does not add itself (ownIl), at the same method and offset.
export function checkSource(node, where) {
  const [name, keyPath = ''] = node.source.split(' ')
  assert.ok(OTHER_TABLES.includes(name), `${where}: source table ${name}`)
  assert.ok(keyPath.length > 0, `${where}: source names an entry of ${name}`)
  let entry = otherTable(name)
  for (const key of keyPath.split('.')) entry = entry?.[key]
  assert.ok(entry !== undefined && entry !== null, `${where}: ${node.source} exists`)
  const theirs = citedSet(JSON.stringify(entry))
  // an entry that names the method reading it (styles.json readBy): the term cites that method
  if (typeof entry.readBy === 'string') assert.ok(JSON.stringify(node).includes(entry.readBy), `${where}: ${node.source} is read by ${entry.readBy}`)
  for (const ref of [kRefOf(node), readRefOf(node)].filter((r) => r && !node.ownIl?.includes(r))) {
    assert.ok(theirs.has(ref), `${where}: ${ref} is not cited by ${node.source}`)
  }
  for (const ref of node.ownIl ?? []) assert.ok(ilRefsOf(node).includes(ref), `${where}: ownIl ${ref} is one of the term's instructions`)
  return entry
}
