// pipeline/team-model/{styles,aggregation,hero-attributes}.json are the hand-written tables of the
// combat styles, of how synergies and milestones turn into team and personal aggregates, and of the
// rank attributes and ascension upgrades of a hero type. The first tests check the tables on their own
// and against src/data/game-data.json. The last ones re-read the cited IL kept in forensics/research/
// and skip on machines without those local files.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const MODEL_DIR = path.join(ROOT, 'pipeline', 'team-model')
const STYLES_FILE = path.join(MODEL_DIR, 'styles.json')
const AGGREGATION_FILE = path.join(MODEL_DIR, 'aggregation.json')
const ATTRIBUTES_FILE = path.join(MODEL_DIR, 'hero-attributes.json')
const MODEL_FILES = [STYLES_FILE, AGGREGATION_FILE, ATTRIBUTES_FILE]
const GAME_DATA_FILE = path.join(ROOT, 'src', 'data', 'game-data.json')

const RESEARCH_DIR = path.join(ROOT, 'forensics', 'research', '2026-10-27-team-formulas', 'styles')
const IL_DIR = path.join(RESEARCH_DIR, 'il')
const CALLERS_FILE = path.join(RESEARCH_DIR, 'probes', 'callers.txt')
// The copy cap (aggregation.json activation.copyCap) keeps its IL dumps and call sites apart; team-copy-cap.test.mjs re-reads them.
const COPY_CAP_DIR = path.join(ROOT, 'forensics', 'research', '2026-10-27-team-formulas', 'copy-cap')
const COPY_CAP_IL_DIR = path.join(COPY_CAP_DIR, 'il')
const COPY_CAP_CALLERS_FILE = path.join(COPY_CAP_DIR, 'probes', 'callers.txt')
const ECONOMY_DIR = path.join(ROOT, 'forensics', 'research', '2026-10-27-save-economy')
const CELLS_FILE = path.join(ECONOMY_DIR, 'upgrade-cells.json')
const REGISTRY_FILE = path.join(ECONOMY_DIR, 'hs-registry.json')
const MODEL_BUILD = fs.existsSync(STYLES_FILE) ? readJson(STYLES_FILE).buildGuid : 'none'
const INDEX_FILE = path.join(ROOT, 'forensics', 'work', MODEL_BUILD, 'index.json')
const localEvidence = [IL_DIR, CALLERS_FILE, CELLS_FILE, REGISTRY_FILE, INDEX_FILE, COPY_CAP_IL_DIR, COPY_CAP_CALLERS_FILE].every((file) => fs.existsSync(file))
const LOCAL = { ...skipUnless(localEvidence, 'requires the local IL dumps, scene data and build index in forensics/') }

const EVIDENCE = /[\w.]+::[\w.]+ IL_[0-9A-F]{4}/
const IL_REF = /^[\w.]+::[\w.]+ IL_[0-9A-F]{4}(, [\w.]+::[\w.]+ IL_[0-9A-F]{4})*$/
const CONSTANT_KEYS = ['value', 'perLevel', 'rank', 'initial', 'op']
const STYLE_OPS = ['mul', 'add', 'div']
const APPLIES_TO = ['hit', 'kill', 'bossKill', 'skill', 'stat']
const EFFECT_OPS = ['mulPct', 'addPoints', 'addPct', 'cooldownSpecial']
const RANGE_LEVELS = ['team', 'instance', 'heroType', 'account', 'map', 'slot', 'run', 'temporary']
const ATTRIBUTE_OPS = ['mul', 'mulReduce', 'add', 'addTriangular', 'mulTriangular', 'pow', 'cap', 'floor', 'flag']
const TIERS = { 1: 0, 2: 0, 3: 15, 4: 15, 5: 50, 6: 50, 7: 100, 8: 100, 9: 150, 10: 150, 11: 250, 12: 250, 13: 500, 14: 500, 15: 1000, 16: 1500 }

// The kind of event each personal-effect method serves in the game code.
const APPLIES_TO_BY_METHOD = {
  'cl::bkr': 'hit', 'by::zt': 'hit', 'cl::bky': 'hit', 'cl::bla': 'hit', 'cl::blc': 'hit', 'cl::ble': 'hit', 'cl::blg': 'hit', 'cl::bli': 'hit',
  'cl::blo': 'hit', 'cl::bly': 'kill', 'cl::blz': 'kill', 'cl::bma': 'kill', 'cl::bmb': 'kill', 'ci::bfe': 'kill', 'ci::bff': 'kill',
  'ci::bfg': 'kill', 'ci::bfh': 'kill', 'ci::bga': 'bossKill', 'ci::bgb': 'bossKill', 'cl::blr': 'skill', 'cl::blt': 'skill',
  'cl::blw': 'skill', 'cl::blv': 'skill', 'cl::Update': 'skill', 'cl::bkt': 'stat', 'cl::bkw': 'stat', 'ci::bcz': 'stat', 'ci::bcx': 'stat',
}
// The level of a range, amount or astral term follows from what it reads.
const LEVEL_BY_READ = {
  range: [[/^cq::/, 'team'], [/^bt::wavePerk/, 'run'], [/ActiveTime$/, 'temporary'], [/^(ci::bjn|cf::mapPerkBonus)$/, 'map'], [/^ci::bjo$/, 'slot'],
    [/^cp::rank/, 'heroType'], [/^(cl::milestoneRangeSolo|cp::combatStyle)$/, 'instance'], [/^bt::/, 'account']],
  amount: [[/^(cq::|ci::(bda|bcy)$)/, 'team'], [/^hu::/, 'event'], [/^(ci::bjn|cf::mapPerkBonus)$/, 'map'], [/^ci::bjo$/, 'slot'], [/^cp::/, 'owner'], [/^bt::/, 'account']],
}
const levelOf = (kind, read) => LEVEL_BY_READ[kind].find(([pattern]) => pattern.test(read))?.[1]
const readOf = (item) => item.reads ?? item.loads ?? item.calls

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))
const styleTerms = (style) => [...style.team, ...style.personal]
const f32 = Math.fround
const roundHalfUp = (x) => (x % 1 >= 0.5 ? Math.ceil(x) : Math.floor(x))

// Every object of a table that matches `keep`, with its JSON path.
function* objectsOf(node, where, keep) {
  if (node === null || typeof node !== 'object') return
  if (!Array.isArray(node) && keep(node, where)) yield { node, where }
  for (const [key, value] of Object.entries(node)) yield* objectsOf(value, Array.isArray(node) ? `${where}[${key}]` : `${where}.${key}`, keep)
}
// The constants: objects that state a number of the game or an operation.
const constantsOf = (model, where) => objectsOf(model, where, (node, at) => CONSTANT_KEYS.some((key) => key in node) && !at.endsWith('.ops'))
const statusItemsOf = (model, where) => objectsOf(model, where, (node) => 'status' in node)

test('all 28 CombatStyle enum values are present with unlockRank equal to game-data combatStyleUnlockRanks', () => {
  const model = readJson(STYLES_FILE)
  const ranks = readJson(GAME_DATA_FILE).combatStyleUnlockRanks
  assert.equal(Object.keys(model.styles).length, 28)
  assert.deepEqual(Object.keys(model.styles).sort(), Object.keys(ranks).sort())
  for (const [name, style] of Object.entries(model.styles)) assert.equal(style.unlockRank, ranks[name], name)
  const values = Object.values(model.styles).map((style) => style.enumValue)
  values.forEach((value) => assert.ok(Number.isInteger(value) && value >= 0 && value <= 28, `enumValue ${value}`))
  assert.equal(new Set(values).size, 28)
  // the one value of the enum without a style cell is listed, with its reason, as not modelled
  assert.deepEqual(Array.from({ length: 29 }, (_, v) => v).filter((v) => !values.includes(v)), [8])
  assert.ok(model.notModelled.some((entry) => entry.id === 'zzOld_economist'))
})

test('every effect name used by game-data synergies and milestones has an aggregation entry', () => {
  const { effects } = readJson(AGGREGATION_FILE)
  const gameData = readJson(GAME_DATA_FILE)
  for (const synergy of gameData.synergies) {
    assert.ok(effects[synergy.effectName]?.aggregateField.synergy, `synergy effect ${synergy.effectName} with a synergy path`)
    assert.equal(effects[synergy.effectName].scope, synergy.scope, `${synergy.effectName}: scope`)
  }
  for (const milestone of gameData.heroes.flatMap((hero) => hero.milestones)) {
    assert.ok(effects[milestone.effectName]?.aggregateField.milestone, `milestone effect ${milestone.effectName} with a milestone path`)
  }
})

test('tycoon team terms are killGold mul 1.35, rankExp mul 1.05, synergy mul 1.05, energyIncome add 5, range add 0.03', () => {
  const { tycoon } = readJson(STYLES_FILE).styles
  const terms = Object.fromEntries(tycoon.team.map((term) => [term.field, [term.op, term.value]]))
  assert.deepEqual(terms, {
    combatStyleKillGoldAll: ['mul', 1.35], combatStyleRankExpAll: ['mul', 1.05], combatStyleSynergyAll: ['mul', 1.05],
    combatStyleEnergyIncomeAll: ['add', 5], combatStyleRangeAll: ['add', 0.03],
  })
  assert.deepEqual(tycoon.personal.map((term) => [term.effect, term.op, term.value]), [['damage', 'mul', 0.05]])
})

test('every constant carries evidence naming a method', () => {
  let count = 0
  for (const file of MODEL_FILES) {
    const model = readJson(file)
    assert.equal(model.buildGuid, readJson(STYLES_FILE).buildGuid, `${path.basename(file)}: buildGuid`)
    assert.ok(Array.isArray(model.notes) && model.notes.length > 0, `${path.basename(file)}: notes`)
    for (const { node, where } of constantsOf(model, path.basename(file))) {
      count++
      assert.match(node.evidence ?? '', EVIDENCE, `${where}: evidence names Type::method IL_xxxx`)
      if (node.il !== undefined) {
        for (const ref of typeof node.il === 'string' ? [node.il] : Object.values(node.il)) assert.match(ref, IL_REF, `${where}: il`)
      }
    }
  }
  assert.ok(count >= 250, `${count} constants`)
})

test('every inferred item carries a reason and every notModelled entry names an id and a reason', () => {
  for (const file of MODEL_FILES) {
    const model = readJson(file)
    for (const { node, where } of statusItemsOf(model, path.basename(file))) {
      assert.ok(['verified', 'inferred'].includes(node.status), `${where}: status ${node.status}`)
      if (node.status === 'inferred') assert.ok(typeof node.reason === 'string' && node.reason.length > 20, `${where}: reason`)
    }
    const ids = model.notModelled.map((entry) => entry.id)
    assert.equal(new Set(ids).size, ids.length, `${path.basename(file)}: notModelled ids are unique`)
    for (const entry of model.notModelled) assert.ok(entry.id && entry.reason?.length > 20, `${path.basename(file)}: ${entry.id}`)
  }
})

test('style terms use known aggregate fields, personal effects, ops and targets', () => {
  const model = readJson(STYLES_FILE)
  for (const [name, style] of Object.entries(model.styles)) {
    for (const term of style.team) {
      assert.ok(model.aggregateFields[term.field], `${name}: team field ${term.field}`)
      const combine = model.aggregateFields[term.field].combine
      assert.equal(term.op, combine === 'product' ? 'mul' : 'add', `${name}: ${term.field} op`)
      assert.ok(isFiniteNumber(term.value), `${name}: ${term.field} value`)
    }
    for (const term of style.personal) {
      const effect = model.personalEffects[term.effect]
      assert.ok(effect, `${name}: personal effect ${term.effect}`)
      assert.ok(STYLE_OPS.includes(term.op), `${name}: ${term.effect} op`)
      assert.ok(APPLIES_TO.includes(term.appliesTo) && term.appliesTo === effect.appliesTo, `${name}: ${term.effect} appliesTo`)
      assert.equal(effect.appliesTo, APPLIES_TO_BY_METHOD[effect.readBy], `${term.effect}: ${effect.readBy} serves ${APPLIES_TO_BY_METHOD[effect.readBy]}`)
      assert.ok(term.il.startsWith(`${effect.readBy} `), `${name}: ${term.effect} is read by ${effect.readBy}`)
      assert.ok(isFiniteNumber(term.value), `${name}: ${term.effect} value`)
    }
  }
  for (const [field, entry] of Object.entries(model.aggregateFields)) {
    assert.equal(entry.initial, entry.combine === 'product' ? 1 : 0, `${field}: initial`)
    assert.ok(entry.readBy.length > 0, `${field}: readBy`)
  }
  assert.deepEqual(model.styles.balanced, { ...model.styles.balanced, team: [], personal: [] })
})

test('the range rule states every term of the live range method with its unit', () => {
  const model = readJson(STYLES_FILE)
  const rule = model.rangeRule
  assert.equal(rule.method, 'cl::bkw')
  assert.deepEqual(Object.fromEntries(Object.entries(rule.constants).map(([k, c]) => [k, c.value])), { baseRange: 4, rarityStep: 0.02, rangeSumStart: 1 })
  for (const key of ['range', 'baseRangeRatio', 'heroRarity', 'rangeSum', 'rangeSlider']) assert.ok(rule.units[key], `units.${key}`)
  const terms = Object.fromEntries(rule.terms.map((term) => [term.id, term]))
  const required = ['milestoneRangeAll', 'combatStyleRangeAll', 'milestoneRangeSolo', 'rankRange', 'combatStyleRange', 'placementRange']
  for (const id of required) assert.ok(terms[id], `term ${id}`)
  assert.deepEqual(rule.evaluate.excluded, ['run', 'temporary'])
  assert.deepEqual(rule.evaluate.levels, RANGE_LEVELS.filter((level) => !rule.evaluate.excluded.includes(level)))
  for (const term of rule.terms) {
    assert.ok(RANGE_LEVELS.includes(term.level), `${term.id}: level`)
    assert.ok(typeof term.unit === 'string' && term.unit.length > 0, `${term.id}: unit`)
    assert.match(term.il, IL_REF, `${term.id}: il`)
    const excluded = rule.evaluate.excluded.includes(term.level)
    assert.equal(model.notModelled.some((e) => e.id === term.id), excluded, `${term.id}: not modelled exactly when its level is left out`)
  }
  const tycoonRange = model.styles.tycoon.team.find((t) => t.field === 'combatStyleRangeAll')
  assert.equal(terms.combatStyleRangeAll.perInstance, tycoonRange.value)
  const styleRange = Object.values(model.styles).flatMap((s) => s.personal.filter((t) => t.effect === 'range').map((t) => t.il)).sort()
  assert.deepEqual(terms.combatStyleRange.il.split(', ').sort(), styleRange)
  for (const key of ['synergy', 'ascension']) assert.ok(rule.absent[key], `absent.${key}`)
  assert.equal(rule.synergyReach.includesTemporary, true)
})

test('synergy activation states the owner, range, member rank, allowance and rounding rules', () => {
  const { activation } = readJson(AGGREGATION_FILE)
  for (const key of ['ownerInstance', 'range', 'memberRank', 'roles', 'missingPartnerAllowance', 'roundingOrder', 'timing']) {
    assert.match(activation[key]?.evidence ?? '', EVIDENCE, `activation.${key}`)
  }
  const bySlot = {}
  for (const tier of activation.memberRank.tiers) for (const slot of tier.slots) bySlot[slot] = tier.rank
  assert.deepEqual(bySlot, TIERS)
  assert.deepEqual(activation.roundingOrder.order, ['base', 'styleMultiplier', 'ownerTerms', 'roundHalfUp', 'aggregate'])
  assert.deepEqual(activation.missingPartnerAllowance.partnersNeeded, { 2: 1, 3: 1, 4: 2 })
  assert.deepEqual(activation.missingPartnerAllowance.partnersNeededWithout, { 2: 1, 3: 2, 4: 3 })
  assert.equal(activation.activeInstances.status, 'verified')
})

test('amount, range and astral terms carry the level of what they read', () => {
  const { amount, astralScaling } = readJson(AGGREGATION_FILE)
  const { rangeRule } = readJson(STYLES_FILE)
  for (const term of [...amount.synergy.terms, ...amount.milestone.terms].filter((t) => t.il)) {
    assert.equal(term.level, levelOf('amount', readOf(term)), `amount ${term.id} reads ${readOf(term)}`)
  }
  for (const term of rangeRule.terms) assert.equal(term.level, levelOf('range', readOf(term)), `range ${term.id} reads ${readOf(term)}`)
  for (const term of [...astralScaling.mapPerkBonus.terms, ...astralScaling.bfa.terms, astralScaling.group7]) {
    assert.equal(term.level, levelOf('amount', readOf(term)), `astral ${readOf(term)}`)
    assert.equal(term.op, 'mul', `astral ${readOf(term)}: a factor`)
  }
})

test('amounts follow float32 arithmetic: a terminator owner with base 50 gets 58, not 57', () => {
  const { arithmetic, synergy } = readJson(AGGREGATION_FILE).amount
  const { example } = arithmetic
  const terminator = synergy.terms.find((term) => term.id === 'terminator').value
  assert.equal(example.factor, terminator)
  const float32 = f32(f32(example.base) * f32(terminator))
  assert.equal(float32, example.float32Product)
  assert.equal(roundHalfUp(float32), example.amount)
  const double = example.base * terminator
  assert.equal(double, example.doubleProduct)
  assert.equal(roundHalfUp(double), example.doubleAmount)
  assert.notEqual(example.amount, example.doubleAmount, 'plain doubles miss the .5 the game lands on')
})

test('rule texts state the facts their tables rest on', () => {
  const styles = readJson(STYLES_FILE)
  const { activation, milestoneGate, amount } = readJson(AGGREGATION_FILE)
  const rules = [
    [activation.roundingOrder.rule, [/float32/, /half up/, /ci::bby, the last step/]],
    [amount.arithmetic.rule, [/Math\.fround/, /ci::bby last/]],
    [styles.rangeRule.inRange.rule, [/<= range²/, /only the owner's range counts/]],
    [styles.rangeRule.synergyReach.rule, [/cl::bkw\(true\)/, /range slider/]],
    [milestoneGate.rule, [/milestoneRequiredLevels/, /first level not reached/]],
    [activation.missingPartnerAllowance.rule, [/ascSynergyHeroReduction > 0/]],
    [activation.memberRank.rule, [/prefabHero\.heroData\.rank/, /Slots 1 and 2 have no check/]],
    [styles.unlockRule.rule, [/prefabHero\.heroData\.rank/, /back to balanced/]],
    [activation.activeInstances.rule, [/placementNum = −1/, /Skill Support/]],
  ]
  for (const [rule, patterns] of rules) for (const pattern of patterns) assert.match(rule, pattern)
})

test('aggregation effects name a scope, an op, their paths and halfUp rounding', () => {
  const { effects, ops } = readJson(AGGREGATION_FILE)
  assert.equal(Object.keys(effects).length, 74)
  for (const [name, entry] of Object.entries(effects)) {
    assert.equal(entry.scope, name.endsWith('_personal') ? 'personal' : 'global', `${name}: scope`)
    assert.ok(EFFECT_OPS.includes(entry.op) && ops[entry.op], `${name}: op`)
    assert.equal(entry.rounding, 'halfUp', `${name}: rounding`)
    for (const path of ['synergy', 'milestone']) {
      const field = entry.aggregateField[path]
      assert.equal(Boolean(field), Boolean(entry.il[path]), `${name}: ${path} field and il`)
      assert.equal(entry[path === 'synergy' ? 'styleSynergyMultiplier' : 'styleMilestoneMultiplier'], Boolean(field), `${name}: ${path} style multiplier`)
      if (field) assert.match(field, entry.scope === 'global' ? /^cq\.\w+All$/ : /^cl\.\w+Solo$/, `${name}: ${path} field`)
    }
  }
  assert.equal(effects.skillCd_global.op, 'cooldownSpecial')
  assert.equal(effects.range_personal.op, 'addPct')
})

test('hero attributes list the 32 rank fields and the 12 ascension fields', () => {
  const model = readJson(ATTRIBUTES_FILE)
  assert.equal(Object.keys(model.rankAttributes).length, 32)
  assert.equal(Object.keys(model.ascension).length, 12)
  for (const [table, entries] of [['rankAttributes', model.rankAttributes], ['ascension', model.ascension]]) {
    for (const [field, entry] of Object.entries(entries)) {
      assert.ok(field.startsWith(table === 'ascension' ? 'asc' : 'rank'), field)
      assert.ok(['personal', 'global'].includes(entry.scope), `${field}: scope`)
      assert.ok(ATTRIBUTE_OPS.includes(entry.op), `${field}: op ${entry.op}`)
      assert.ok(isFiniteNumber(entry.perLevel), `${field}: perLevel`)
      assert.equal(entry.scope === 'global', Boolean(entry.aggregateField), `${field}: aggregateField`)
      if (table === 'rankAttributes') assert.ok(Number.isInteger(entry.gateRank), `${field}: gateRank`)
    }
  }
  const gated = Object.entries(model.rankAttributes).filter(([, e]) => e.gateRank > 0).map(([f, e]) => [f, e.gateRank])
  assert.equal(gated.length, 23)
  assert.deepEqual(Object.fromEntries(gated.filter(([f]) => ['rankDamage2', 'rankEnergyIncome', 'rankSkillPower2', 'rankBossGold'].includes(f))),
    { rankDamage2: 50, rankEnergyIncome: 150, rankSkillPower2: 500, rankBossGold: 1000 })
})

// ---- checks against the local IL dumps, scene data and build index (forensics/, not in git) ----

const IL_BUILD_FILE = path.join(IL_DIR, 'BUILD')
function assertIlBuild() {
  assert.ok(fs.existsSync(IL_BUILD_FILE), 'il/BUILD names the build the IL dumps were made from')
  const build = fs.readFileSync(IL_BUILD_FILE, 'utf8').trim()
  for (const file of MODEL_FILES) assert.equal(build, readJson(file).buildGuid, `the IL dumps are of another build than ${path.basename(file)}`)
}

test('the IL dumps are of the build the model was read from', LOCAL, () => assertIlBuild())

function readIl(file) {
  const rows = []
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const match = /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)
    if (match) rows.push({ off: match[1], op: match[2], arg: match[3] ?? '' })
  }
  return rows
}

const ilCache = new Map()
function ilOf(method) {
  if (ilCache.size === 0) assertIlBuild()
  if (!ilCache.has(method)) ilCache.set(method, readIl(path.join(IL_DIR, `${method.replace('::', '__')}.il.txt`)))
  return ilCache.get(method)
}

// "<Type::method> IL_xxxx[, ...]" → the rows of each method and the index of the cited row.
function refsOf(ref) {
  return ref.split(', ').map((one) => {
    const [method, off] = one.split(' IL_')
    const rows = ilOf(method)
    const i = rows.findIndex((row) => row.off === off)
    assert.ok(i >= 0, `${one}: no such instruction`)
    return { rows, i, one, method }
  })
}
const refOf = (ref) => refsOf(ref)[0]

function intOperand(row) {
  const short = /^ldc\.i4\.(m?\d)$/.exec(row?.op ?? '')
  if (short) return short[1] === 'm1' ? -1 : Number(short[1])
  return row && /^ldc\.i4(\.s)?$/.test(row.op) ? Number(row.arg) : null
}
const numericOperand = (row) => (row.op === 'ldc.r4' || row.op === 'ldc.r8' ? Number(row.arg) : intOperand(row))
const skipConv = (rows, k) => { while (/^(conv|call .*BigDouble::cfp)/.test(`${rows[k].op} ${rows[k].arg}`)) k++; return k }
const fieldOf = (row) => row.arg.split(' ').at(-1)
const isStyleLoad = (row) => row.op === 'ldfld' && row.arg.endsWith('cp::combatStyle')

// The arithmetic applied to the constant at rows[i]: mul (also a BigDouble product), add, sub or div.
function arithmeticAfter(rows, i) {
  const row = rows[skipConv(rows, i + 1)]
  if (row.op === 'call' && row.arg.includes('BigDouble::cft(')) return 'mul'
  return row.op
}

// The style a constant belongs to: the nearest style comparison before it whose branch skips past it.
function styleGuarding(rows, i) {
  for (let k = i - 1; k >= 0; k--) {
    if (!isStyleLoad(rows[k])) continue
    const branch = rows[k + 2]
    assert.match(branch.op, /^bne\.un/, `IL_${rows[k].off}: style branch`)
    assert.ok(/IL_([0-9A-F]{4})/.exec(branch.arg)[1] > rows[i].off, `IL_${rows[i].off} is inside the branch of IL_${rows[k].off}`)
    return intOperand(rows[k + 1])
  }
  return null
}

const headerOf = (method) => fs.readFileSync(path.join(IL_DIR, `${method.replace('::', '__')}.il.txt`), 'utf8').split(/\r?\n/)[0]
const branchTarget = (row) => /IL_([0-9A-F]{4})/.exec(row.arg)?.[1]

// The field or call an item reads is loaded or called near its il (14 instructions before, 3 after).
function checkReads(item, where) {
  const read = readOf(item)
  for (const { rows, i, one } of refsOf(item.il)) {
    const window = rows.slice(Math.max(0, i - 14), i + 4)
    assert.ok(window.some((row) => (/^ld(s)?fld$/.test(row.op) && fieldOf(row) === read) || (/^call/.test(row.op) && row.arg.includes(`${read}(`))),
      `${where}: ${one} reads ${read}`)
  }
}

// The value at rows[i] is added to (or subtracted from) the running sum before it is stored.
function addsToSum(rows, i) {
  for (let k = i + 1; k < rows.length && !/^(st|ret)/.test(rows[k].op); k++) if (/^(add|sub)$/.test(rows[k].op)) return true
  return false
}

test('every cited method is a live clone', LOCAL, () => {
  const live = new Map()
  for (const [file, ilDir] of [[CALLERS_FILE, IL_DIR], [COPY_CAP_CALLERS_FILE, COPY_CAP_IL_DIR]]) {
    for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#'))) {
      const [method, callers, kind] = line.split('\t')
      if (!live.has(method)) live.set(method, { callers: Number(callers), kind, ilDir })
    }
  }
  const cited = new Set()
  for (const file of MODEL_FILES) {
    const text = fs.readFileSync(file, 'utf8')
    for (const match of text.matchAll(/([A-Za-z_]\w*::[A-Za-z_]\w*) IL_[0-9A-F]{4}/g)) cited.add(match[1])
  }
  assert.ok(cited.size >= 60, `${cited.size} cited methods`)
  for (const method of cited) {
    const entry = live.get(method)
    assert.ok(entry, `${method}: listed in probes/callers.txt`)
    assert.ok(entry.callers > 0 || ['unity-message', 'ui-handler'].includes(entry.kind), `${method}: ${entry.callers} callers`)
    assert.ok(fs.existsSync(path.join(entry.ilDir, `${method.replace('::', '__')}.il.txt`)), `${method}: IL dump`)
  }
})

test('each style constant is re-read from its cited IL offset', LOCAL, () => {
  const model = readJson(STYLES_FILE)
  let count = 0
  for (const [name, style] of Object.entries(model.styles)) {
    for (const term of styleTerms(style)) {
      const { rows, i, one } = refOf(term.il)
      const op = arithmeticAfter(rows, i)
      const sign = op === 'sub' ? -1 : 1
      assert.ok(near(sign * numericOperand(rows[i]), term.value), `${name}: ${one} holds ${rows[i].arg}, not ${term.value}`)
      assert.equal(term.op, { mul: 'mul', add: 'add', sub: 'add', div: 'div' }[op], `${name}: ${one} ${op}`)
      assert.equal(styleGuarding(rows, i), style.enumValue, `${name}: ${one} is in the branch of style ${style.enumValue}`)
      if ('field' in term) {
        assert.ok(rows[i - 1].op === 'ldfld' && fieldOf(rows[i - 1]) === `cq::${term.field}`, `${name}: ${one} reads ${term.field}`)
        assert.ok(rows[i + 2].op === 'stfld' && fieldOf(rows[i + 2]) === `cq::${term.field}`, `${name}: ${one} writes ${term.field}`)
      }
      for (const [, off] of term.evidence.matchAll(/IL_([0-9A-F]{4})/g)) assert.ok(rows.some((r) => r.off === off), `${name}: evidence IL_${off}`)
      count++
    }
  }
  assert.equal(count, 109)
})

test('every style branch of the cited methods is a term of the model', LOCAL, () => {
  const model = readJson(STYLES_FILE)
  const cited = new Set(Object.values(model.styles).flatMap((style) => styleTerms(style).map((term) => term.il)))
  const methods = new Set([...Object.values(model.personalEffects).map((effect) => effect.readBy), 'cq::bnn'])
  for (const method of methods) {
    const rows = ilOf(method)
    rows.forEach((row, i) => {
      if (!isStyleLoad(row) || intOperand(rows[i + 1]) === null) return
      const end = /IL_([0-9A-F]{4})/.exec(rows[i + 2].arg)[1]
      for (let k = i + 3; k < rows.length && rows[k].off < end && !isStyleLoad(rows[k]); k++) {
        if (!/^ldc\.(r4|r8|i4)/.test(rows[k].op)) continue
        assert.ok(cited.has(`${method} IL_${rows[k].off}`), `${method} IL_${rows[k].off}: style constant missing from the model`)
      }
    })
  }
})

test('aggregate fields of the styles start at their initial value and are read where cited', LOCAL, () => {
  const model = readJson(STYLES_FILE)
  for (const [field, entry] of Object.entries(model.aggregateFields)) {
    const { rows, i, one } = refOf(entry.il)
    assert.equal(numericOperand(rows[i]), entry.initial, `${field}: ${one}`)
    assert.ok(rows[i + 1].op === 'stfld' && fieldOf(rows[i + 1]) === `cq::${field}`, `${field}: ${one} resets it`)
    for (const { rows: read, i: r } of entry.readBy.map(refOf)) assert.ok(read[r].op === 'ldfld' && fieldOf(read[r]) === `cq::${field}`, `${field}: read at IL_${read[r].off}`)
  }
  const members = readJson(INDEX_FILE).enums.combatStyle.members
  for (const [name, style] of Object.entries(model.styles)) assert.equal(members.find((m) => m.name === name)?.value, style.enumValue, name)
  assert.deepEqual(members.filter((m) => !model.styles[m.name]).map((m) => m.name), ['zzOld_economist'])
})

// A checkable item: the instruction at `il` holds `value` (or perLevel), loads the field `loads` or calls `calls`.
function checkItem(item, where) {
  for (const { rows, i, one } of refsOf(item.il)) {
    const row = rows[i]
    const expected = item.value ?? item.perLevel
    if (isFiniteNumber(expected) && !item.loads && !item.calls) {
      const sign = arithmeticAfter(rows, i) === 'sub' ? -1 : 1
      assert.ok(near(sign * numericOperand(row), expected), `${where}: ${one} holds ${row.arg}, not ${expected}`)
    }
    if (item.loads) assert.ok(/^ld(s)?fld$/.test(row.op) && fieldOf(row) === item.loads, `${where}: ${one} loads ${item.loads}`)
    if (item.calls) assert.ok(/^call/.test(row.op) && row.arg.includes(`${item.calls}(`), `${where}: ${one} calls ${item.calls}`)
  }
  // a constant that belongs to the item (a second literal of its formula) is checked the same way
  for (const [key, inner] of Object.entries(item)) {
    if (inner && typeof inner === 'object' && typeof inner.il === 'string' && 'value' in inner) checkItem(inner, `${where}.${key}`)
  }
}

test('the range rule constants and terms are re-read from cl::bkw, cl::bkx, cl::bkk and cl::bmk', LOCAL, () => {
  const rule = readJson(STYLES_FILE).rangeRule
  for (const [key, constant] of Object.entries(rule.constants)) checkItem(constant, `constants.${key}`)
  for (const term of rule.terms) {
    checkItem(term, term.id)
    checkReads(term, term.id)
    // every term is added to the range sum: op add (a negative value where the code subtracts)
    for (const { rows, i, one } of refsOf(term.il)) assert.ok(term.op === 'add' && addsToSum(rows, i), `${term.id}: ${one} adds to the sum`)
  }
  const reach = refOf(rule.synergyReach.il)
  assert.ok(reach.rows[reach.i].arg.includes('cl::bkw(') && intOperand(reach.rows[reach.i - 1]) === 1, 'cl::bkk calls cl::bkw(true)')
  assert.ok(reach.rows.slice(reach.i, reach.i + 6).some((r) => fieldOf(r) === 'cp::rangeSlider'), 'times the range slider')
  assert.ok(reach.rows.slice(reach.i, reach.i + 6).some((r) => r.op === 'stfld' && fieldOf(r) === 'cl::range'), 'stored as the range')
  const inRange = refOf(rule.inRange.il)
  assert.equal(inRange.rows[inRange.i].op, 'cgt.un', 'squared distance greater than range² fails')
  for (const k of [2, 4]) assert.equal(fieldOf(inRange.rows[inRange.i - k]), 'cl::range', 'compared with range² of the method owner')
})

const WRITER_PATHS = { synergyGlobal: ['synergy', 'global'], synergyPersonal: ['synergy', 'personal'], milestoneGlobal: ['milestone', 'global'], milestonePersonal: ['milestone', 'personal'] }
const OP_PATTERNS = {
  mulPct: /ldc\.r4 1 \| ldloc\S* \| conv\.r4 \| ldc\.r4 0\.01 \| mul \| add \| mul$/,
  cooldownSpecial: /ldc\.r4 1 \| ldloc\S* \| conv\.r4 \| ldc\.r4 0\.01 \| mul \| add \| mul$/,
  addPct: /ldloc\S* \| conv\.r4 \| ldc\.r4 0\.01 \| mul \| add$/,
  addPoints: /ldloc\S* \| add$/,
}
const inRegion = (row, region) => row.off >= region.from && row.off <= region.to

// The HeroUpgrade value an aggregate write is guarded by: the nearest compare of the effect before it.
function effectGuarding(rows, i, selector) {
  for (let k = i - 1; k > 0; k--) {
    if (/^bne\.un/.test(rows[k].op) && intOperand(rows[k - 1]) !== null && selector(rows[k - 2])) return intOperand(rows[k - 1])
    if (/^brtrue/.test(rows[k].op) && selector(rows[k - 1])) return 0
  }
  return null
}

// One cited store of an effect: in the writer's switch, into the named field, with the op's
// arithmetic, under the effect's HeroUpgrade value, and reset to the op's start value before.
function checkWrite(name, entry, pathName, id, writer) {
  const selector = (row) => (writer.selector === 'arg' ? row.op === 'ldarg.2' : /List`1<HeroUpgrade>::get_Item/.test(row.arg))
  const { rows, i, one, method } = refOf(entry.il[pathName])
  assert.equal(method, writer.method, `${name}: ${pathName} is written by ${writer.method}`)
  assert.ok(inRegion(rows[i], writer) && rows[i].op === 'stfld', `${name}: ${one} is a store of the ${id} switch`)
  assert.equal(fieldOf(rows[i]), entry.aggregateField[pathName].replace('.', '::'), `${name}: ${one} field`)
  const tail = rows.slice(i - 7, i).map((row) => `${row.op}${row.op.startsWith('ldc.r4') ? ` ${row.arg}` : ''}`).join(' | ')
  assert.match(tail, OP_PATTERNS[entry.op], `${name}: ${one} op ${entry.op}`)
  assert.equal(effectGuarding(rows, i, selector), entry.enumValue, `${name}: ${one} is guarded by its HeroUpgrade value`)
  const reset = ilOf(writer.reset.method)
  const r = reset.findIndex((row) => row.op === 'stfld' && inRegion(row, writer.reset) && fieldOf(row) === fieldOf(rows[i]))
  assert.ok(r > 0, `${name}: ${fieldOf(rows[i])} is reset in ${writer.reset.method}`)
  assert.equal(numericOperand(reset[r - 1]), /^mul|^cooldown/.test(entry.op) ? 1 : 0, `${name}: reset value`)
}

test('every aggregation write is re-read from its cited IL offset', LOCAL, () => {
  const { effects, writers } = readJson(AGGREGATION_FILE)
  const members = readJson(INDEX_FILE).enums.heroUpgrade.members
  assert.deepEqual(Object.keys(effects).sort(), members.map((m) => m.name).sort())
  for (const [name, entry] of Object.entries(effects)) assert.equal(members.find((m) => m.name === name).value, entry.enumValue, `${name}: enumValue`)
  let writes = 0
  for (const [id, writer] of Object.entries(writers)) {
    const [pathName, scope] = WRITER_PATHS[id]
    for (const [name, entry] of Object.entries(effects).filter(([, e]) => e.scope === scope && e.il[pathName])) {
      checkWrite(name, entry, pathName, id, writer)
      writes++
    }
    // the other way round: every store of the switch is the write of some effect
    const cited = new Set(Object.values(effects).map((e) => e.il[pathName]).filter(Boolean))
    for (const store of ilOf(writer.method).filter((row) => row.op === 'stfld' && inRegion(row, writer))) {
      assert.ok(cited.has(`${writer.method} IL_${store.off}`), `${writer.method} IL_${store.off}: write missing from the model`)
    }
  }
  assert.equal(writes, 118)
  for (const [name, entry] of Object.entries(effects)) {
    const fields = Object.values(entry.aggregateField).filter(Boolean).map((f) => f.replace('.', '::'))
    for (const { rows, i, one } of entry.readBy.map(refOf)) assert.ok(rows[i].op === 'ldfld' && fields.includes(fieldOf(rows[i])), `${name}: ${one} reads its aggregate`)
  }
})

test('activation tiers, roles, range and the allowance are re-read from cl::bkk', LOCAL, () => {
  const { activation, milestoneGate } = readJson(AGGREGATION_FILE)
  const rows = ilOf('cl::bkk')
  const tiers = activation.memberRank.tiers
  const starts = tiers.map((tier) => refOf(tier.il).i)
  tiers.forEach((tier, t) => {
    const i = starts[t]
    if (tier.rank > 0) {
      assert.equal(intOperand(rows[i]), tier.rank, `tier ${tier.rank}: constant`)
      assert.ok(fieldOf(rows[i - 2]) === 'cp::rank' && rows[i - 4].arg.endsWith('cl::prefabHero'), `tier ${tier.rank}: the member's hero type rank`)
      assert.match(rows[i + 1].op, /^blt/, `tier ${tier.rank}: skipped below the rank`)
    }
    const end = t + 1 < tiers.length ? starts[t + 1] : rows.findIndex((row) => row.off === activation.memberRank.loopEnd)
    const slots = new Set(rows.slice(i, end).map((row) => /cl::hasSynergy(\d+)_hero\d$/.exec(row.arg)).filter(Boolean).map((m) => Number(m[1])))
    assert.deepEqual([...slots].sort((a, b) => a - b), tier.slots, `tier ${tier.rank}: slots`)
  })
  checkItem(activation.missingPartnerAllowance, 'missingPartnerAllowance')
  const allowance = refOf(activation.missingPartnerAllowance.il)
  assert.ok(intOperand(allowance.rows[allowance.i + 1]) === 0 && /^bgt/.test(allowance.rows[allowance.i + 2].op), 'allowance when the level is above 0')
  for (const [key, ref] of Object.entries(activation.roles.il)) {
    const [from, to] = refsOf(ref).map((r) => r.i)
    const block = rows.slice(from, to + 1)
    const set = [...new Set(block.filter((r) => r.op === 'stfld').map((r) => /cl::hasSynergy(\d+)$/.exec(r.arg)?.[1]).filter(Boolean).map(Number))]
    assert.deepEqual(set.sort((a, b) => a - b), activation.roles.slotsSet[key], `${key}: slots it sets`)
    assert.equal(block.some((r) => /^brtrue/.test(r.op)), key === 'withAllowance', `${key}: alternatives only with the allowance`)
  }
  checkItem(activation.range, 'activation.range')
  checkItem(milestoneGate, 'milestoneGate')
})

// Runs a role block of cl::bkk for one slot with the given role flags (index 0 = owner); true when
// the block sets hasSynergy<slot>. The blocks only load flags, branch on them and store the result.
function activates(rows, from, to, slot, flags) {
  const stack = []
  let active = false
  let pc = from
  while (pc >= from && pc <= to) {
    const { op, arg } = rows[pc]
    const jump = () => rows.findIndex((row) => row.off === branchTarget(rows[pc]))
    if (op === 'ldarg.0' || op === 'ldc.i4.1') stack.push(op === 'ldc.i4.1')
    else if (op === 'ldfld') {
      stack.pop()
      const [, n, k] = /hasSynergy(\d+)_hero(\d)$/.exec(arg)
      stack.push(Number(n) === slot && flags[Number(k)])
    } else if (op === 'stfld') {
      const value = stack.pop()
      stack.pop()
      if (Number(/hasSynergy(\d+)$/.exec(arg)[1]) === slot && value) active = true
    } else if (/^br(true|false)?(\.s)?$/.test(op)) {
      const taken = op.startsWith('brtrue') ? stack.pop() : op.startsWith('brfalse') ? !stack.pop() : true
      if (taken) { pc = jump(); continue }
    } else assert.fail(`${op} in a role block`)
    pc++
  }
  return active
}

// The fewest partners in reach (owner present) that activate a slot, from the IL of its role block.
function partnersNeeded(rows, block, slot, partners) {
  const [from, to] = refsOf(block).map((r) => r.i)
  let fewest = Infinity
  for (let mask = 0; mask < 2 ** partners; mask++) {
    const flags = [true, ...Array.from({ length: partners }, (_, k) => Boolean(mask & (1 << k)))]
    assert.equal(activates(rows, from, to, slot, [false, ...flags.slice(1)]), false, `slot ${slot}: never without the owner`)
    if (activates(rows, from, to, slot, flags)) fewest = Math.min(fewest, flags.filter(Boolean).length - 1)
  }
  return fewest
}

test('the allowance counts and the rounding order follow the IL', LOCAL, () => {
  const { activation, amount } = readJson(AGGREGATION_FILE)
  const rows = ilOf('cl::bkk')
  const { roles, missingPartnerAllowance: allowance, roundingOrder } = activation
  const sizes = { 2: [1, 3, 5, 7, 9, 11, 13], 3: [2, 4, 6, 8, 10, 12, 14], 4: [15, 16] }
  for (const [size, slots] of Object.entries(sizes)) {
    for (const slot of slots) {
      const [withBlock, withoutBlock] = size === '2' ? [roles.il.twoHero, roles.il.twoHero] : [roles.il.withAllowance, roles.il.withoutAllowance]
      assert.equal(partnersNeeded(rows, withBlock, slot, size - 1), allowance.partnersNeeded[size], `slot ${slot} with the allowance`)
      assert.equal(partnersNeeded(rows, withoutBlock, slot, size - 1), allowance.partnersNeededWithout[size], `slot ${slot} without it`)
    }
  }
  // base, style multiplier, owner terms, then ci::bby as the last instruction before the return
  for (const kind of ['synergy', 'milestone']) {
    const steps = ['StyleMultiplier', 'OwnerTerms', 'RoundHalfUp'].map((step) => refOf(roundingOrder.il[`${kind}${step}`]))
    assert.ok(steps.every((s) => s.method === amount[kind].method) && steps[0].i < steps[1].i && steps[1].i < steps[2].i, `${kind}: order`)
    const round = steps[2]
    assert.ok(round.rows[round.i].arg.includes('ci::bby(') && round.rows[round.i + 1].op === 'ret', `${kind}: ci::bby is the last step`)
    assert.ok(round.rows.slice(0, steps[0].i).some((row) => /^stloc/.test(row.op)), `${kind}: the base is set before the style multiplier`)
    const aggregate = refOf(roundingOrder.il[`${kind}Aggregate`])
    assert.ok(aggregate.rows[aggregate.i].arg.includes(`${amount[kind].method}(`), `${kind}: the aggregate takes the amount method's int`)
  }
})

// The slot range of a ci::bcz term: the innermost "slot <= N" compare whose block holds it; the lower
// bound is one above the compare that jumps to this one (the else-if chain), else 1.
function slotsOf(rows, i) {
  const compares = rows.flatMap((row, k) => (row.op === 'ldarg.2' && intOperand(rows[k + 1]) !== null && /^bgt/.test(rows[k + 2]?.op ?? '')
    ? [{ k, off: row.off, upper: intOperand(rows[k + 1]), end: branchTarget(rows[k + 2]) }] : []))
  const holding = compares.filter((c) => c.k < i && rows[i].off < c.end).at(-1)
  if (!holding) return undefined
  const previous = compares.find((c) => c.end === holding.off)
  return [previous ? previous.upper + 1 : 1, holding.upper]
}

test('amount terms and the rounding are re-read from ci::bcz, ci::bda, ci::bcx, ci::bcy and ci::bby', LOCAL, () => {
  const { amount } = readJson(AGGREGATION_FILE)
  let count = 0
  for (const kind of ['synergy', 'milestone']) {
    for (const term of amount[kind].terms.filter((t) => t.il)) {
      checkItem(term, `${kind}.${term.id}`)
      checkReads(term, `${kind}.${term.id}`)
      const { rows, i, method } = refOf(term.il)
      if (method === 'ci::bcz') assert.deepEqual(term.slots, slotsOf(rows, i), `${kind}.${term.id}: slots`)
      if (isFiniteNumber(term.value ?? term.perLevel)) assert.equal(rows[i].op, 'ldc.r4', `${kind}.${term.id}: a float32 literal`)
      count++
    }
  }
  checkItem(amount.rounding, 'rounding')
  const { rows, i } = refOf(amount.rounding.il)
  assert.match(rows[i + 1].op, /^blt\.un/, 'below one half rounds down')
  assert.ok(rows.some((row) => row.arg.includes('Mathf::Ceil')) && rows.some((row) => row.arg.includes('Mathf::Floor')), 'ceil and floor')
  assert.ok(count >= 25, `${count} amount terms`)
  // float32 throughout: Single literal and local, Single helpers, a Single into ci::bby
  const { il, example } = amount.arithmetic
  checkItem({ il: il.literal, value: example.factor }, 'arithmetic literal')
  assert.equal(refOf(il.literal).rows[refOf(il.literal).i].op, 'ldc.r4')
  assert.match(refOf(il.store).rows[refOf(il.store).i].op, /^stloc/)
  checkItem({ il: il.round, calls: 'ci::bby' }, 'arithmetic round')
  assert.equal(refOf(il.bbpRem).rows[refOf(il.bbpRem).i].op, 'rem')
  assert.equal(headerOf('ci::bby'), 'METHOD System.Int32 ci::bby(System.Single)')
  for (const method of ['ci::bda', 'ci::bcy']) assert.match(headerOf(method), new RegExp(`^METHOD System\\.Single ${method}\\(\\)$`))
})

test('the astral scaling is re-read from ci::bfu, ci::bfv, cf::bba and the three astral terms', LOCAL, () => {
  const { astralScaling } = readJson(AGGREGATION_FILE)
  const { mapPerkBonus, bfa, group7 } = astralScaling
  for (const term of [...mapPerkBonus.terms, ...bfa.terms, group7]) {
    checkItem(term, readOf(term))
    checkReads(term, readOf(term))
    for (const { rows, i, one } of refsOf(term.il)) {
      const [first, second, third] = rows.slice(i + 1, i + 4).map((row) => row.op)
      const factor = 'perLevel' in term ? first === 'mul' && second === 'add' && /^(mul|stloc)/.test(third) : first === 'mul'
      assert.ok(factor, `${one}: a factor ${'perLevel' in term ? '(1 + k × L)' : '× k'}`)
    }
  }
  const stored = refOf(mapPerkBonus.storedBy.il)
  checkItem(mapPerkBonus.storedBy, 'storedBy')
  assert.equal(fieldOf(stored.rows[stored.i + 1]), 'cf::mapPerkBonus')
  for (const method of [mapPerkBonus.method, bfa.method]) assert.match(headerOf(method), /^METHOD System\.Single /)
  assert.ok([...mapPerkBonus.terms, ...bfa.terms].every((term) => term.il.startsWith(mapPerkBonus.terms.includes(term) ? 'ci::bfu' : 'ci::bfv')))
})

test('the team is the placed heroes and the Skill Support setting never reaches the team code', LOCAL, () => {
  const { activeInstances } = readJson(AGGREGATION_FILE).activation
  const writers = fs.readFileSync(path.join(RESEARCH_DIR, 'probes', 'active-list-writers.txt'), 'utf8').split(/\r?\n/)
    .filter((line) => line && !line.startsWith('#')).map((line) => line.split('\t'))
  const listCall = (ref, call) => {
    const { rows, i, one } = refOf(ref)
    assert.ok(rows[i].arg.includes(`List\`1<cl>::${call}(`) && rows.slice(i - 3, i).some((r) => fieldOf(r) === 'cq::listActiveHeroes'), `${one}: ${call}`)
    return i
  }
  for (const join of activeInstances.joins) {
    const placed = refOf(join.placement)
    assert.ok(placed.rows[placed.i].op === 'stfld' && fieldOf(placed.rows[placed.i]) === 'cp::placementNum', `${join.method}: placement`)
    assert.ok(placed.i < listCall(join.add, 'Add') && placed.method === join.method, `${join.method}: placed before it joins`)
  }
  const { leaves } = activeInstances
  const unplaced = refOf(leaves.placement)
  assert.ok(intOperand(unplaced.rows[unplaced.i - 1]) === -1 && fieldOf(unplaced.rows[unplaced.i]) === 'cp::placementNum', 'placementNum = -1')
  assert.ok(unplaced.i < listCall(leaves.remove, 'Remove'), 'unplaced before it leaves')
  assert.deepEqual(writers.filter(([, , ops]) => ops.includes('Add')).map(([m]) => m).sort(), activeInstances.joins.map((j) => j.method).sort())
  assert.deepEqual(writers.filter(([, , ops]) => ops.includes('Remove')).map(([m]) => m), [leaves.method])
  for (const method of activeInstances.skillSupport.notReadBy) {
    assert.ok(!ilOf(method).some((row) => row.arg.endsWith('cp::targetSkillSupport')), `${method} does not read the Skill Support setting`)
  }
  for (const method of activeInstances.joins.map((j) => j.method)) {
    const rows = ilOf(method)
    rows.forEach((row, i) => {
      if (row.op === 'ldfld' && row.arg.endsWith('cp::targetSkillSupport')) assert.equal(fieldOf(rows[i + 1]), 'cp::targetSkillSupport', `${method} only copies it`)
    })
  }
})

// The op of an attribute from the instructions after its read: Math.Pow, L(L + 1) / 2, a flag test,
// or (1 ± k × L) folded into a product, or + k × L kept as a sum, a cap or a floor.
function attributeShape(rows, i) {
  let k = skipConv(rows, i + 1)
  if (rows[k].arg.includes('Math::Pow(')) return 'pow'
  if (intOperand(rows[k]) === 0 && /^bgt/.test(rows[k + 1].op)) return 'flag'
  if (rows[k].op === 'ldc.i4.1' && rows[k + 3].op === 'ldc.i4.2' && rows[k + 4].op === 'div') {
    const sum = skipConv(rows, k + 5)
    return rows[skipConv(rows, sum + 1)].op === 'mul' ? 'mulTriangular' : 'addTriangular'
  }
  if (numericOperand(rows[k]) !== null) k = skipConv(rows, k + 1) + 1 // the constant and its × L
  k = skipConv(rows, k)
  const next = rows[skipConv(rows, k + 1)]
  if (next.op === 'mul' || next.arg.includes('BigDouble::cft(')) return rows[k].op === 'sub' ? 'mulReduce' : 'mul'
  const limited = /^stloc/.test(next.op) && /^(cgt|clt|bge|bgt|ble|blt)/.test(rows[skipConv(rows, k + 1) + 3]?.op ?? '')
  if (rows[k].op === 'sub') return limited ? 'floor' : 'sub'
  return limited ? 'cap' : rows[k].op
}

// The read of a rank attribute or ascension field, its per-level constant (or the shape of its
// formula), the constants it carries and the aggregate it is stored in.
function checkAttributeRead(field, entry) {
  const { rows, i, one, method } = refOf(entry.il.read)
  assert.ok(rows[i].op === 'ldfld' && fieldOf(rows[i]) === `cp::${field}`, `${field}: ${one} loads it`)
  assert.ok(rows[i - 1].arg.endsWith('cl::heroData') && rows[i - 2].arg.endsWith('cl::prefabHero'), `${field}: of the hero type`)
  assert.equal(entry.op, attributeShape(rows, i), `${field}: op from the IL after ${one}`)
  // read while the team is summed (cq::bnn) means a team aggregate; read by a per-hero method means personal
  assert.equal(entry.scope, method === 'cq::bnn' ? 'global' : 'personal', `${field}: scope from ${method}`)
  assert.equal(Boolean(entry.aggregateField), method === 'cq::bnn', `${field}: aggregateField`)
  // the per-level constant, or 1 where the level enters without one (+ L, L(L + 1) / 2, a flag)
  if (entry.il.k) checkItem({ il: entry.il.k, value: entry.perLevel }, field)
  else assert.equal(entry.perLevel, 1, `${field}: the level enters without a constant`)
  if (entry.il.base) checkItem({ il: entry.il.base, value: entry.base }, `${field} base`)
  for (const [key, inner] of Object.entries(entry)) if (typeof inner?.il === 'string') checkItem(inner, `${field}.${key}`)
  if (!entry.aggregateField) return
  const aggregate = entry.aggregateField.replace('.', '::')
  assert.equal(fieldOf(rows.slice(i, i + 12).find((r) => r.op === 'stfld')), aggregate, `${field}: writes its aggregate`)
  for (const ref of entry.readBy) assert.equal(fieldOf(refOf(ref).rows[refOf(ref).i]), aggregate, `${field}: ${ref}`)
}

// gateRank is the rankReq of the attribute cell; a gated read sits behind the ci::bdv call of that cell.
function checkAttributeGate(field, entry, cell, registry) {
  assert.equal(cell.rankReq, entry.gateRank, `${field}: gateRank is the cell rankReq`)
  if (entry.gateRank === 0) {
    assert.equal(entry.il.gate, undefined, `${field}: no gate`)
    return
  }
  const read = refOf(entry.il.read)
  const { rows, i } = refOf(entry.il.gate)
  assert.ok(rows[i].arg.includes('ci::bdv('), `${field}: ${entry.il.gate} calls ci::bdv`)
  assert.equal(registry[cell.upgrade], fieldOf(rows[i - 2]).split('::')[1], `${field}: gate upgrade`)
  assert.equal(intOperand(rows[i - 1]), cell.tierNum, `${field}: gate tier`)
  const skip = /IL_([0-9A-F]{4})/.exec(rows[i + 1].arg)?.[1]
  assert.ok(/^brfalse/.test(rows[i + 1].op) && skip > read.rows[read.i].off && rows === read.rows, `${field}: the gate skips the read`)
}

test('rank attribute and ascension constants are re-read from their cited IL offsets and cells', LOCAL, () => {
  const model = readJson(ATTRIBUTES_FILE)
  const cells = readJson(CELLS_FILE).trees
  const registry = readJson(REGISTRY_FILE)
  checkItem(model.presetRule, 'presetRule')
  checkItem(model.gateRule, 'gateRule')
  // v17.1: an ascended hero type passes every rank gate before the cell is looked up.
  checkItem(model.gateRule.ascended, 'gateRule.ascended')
  const ascended = refOf(model.gateRule.ascended.il)
  assert.ok(ascended.i < refOf(model.gateRule.il).i, 'the ascension check comes before the rank check')
  for (const [table, tree] of [['rankAttributes', 'cv'], ['ascension', 'cs']]) {
    for (const [field, entry] of Object.entries(model[table])) {
      checkAttributeRead(field, entry)
      const cell = cells[tree].cells.find((c) => (tree === 'cv' ? c.cell : c.upgrade) === entry.cell)
      assert.ok(cell, `${field}: cell ${entry.cell}`)
      if (table === 'rankAttributes') checkAttributeGate(field, entry, cell, registry)
    }
  }
})
