// pipeline/team-model/skills*.json, skill-mastery.json, skill-power.json and skill-timing.json: the 42 hero
// skills, their mastery, and the skill power, timing, uptime and float32 rules. The first tests check the tables
// on their own; the last ones re-read the cited IL kept in forensics/research/ and skip without those files.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const MODEL_DIR = path.join(ROOT, 'pipeline', 'team-model')
const modelFile = (name) => path.join(MODEL_DIR, name)
const SHARED_FILE = modelFile('skills.json')
const FAMILY_FILES = ['damage', 'economy', 'support'].map((f) => modelFile(`skills-${f}.json`))
const MASTERY_FILE = modelFile('skill-mastery.json')
const POWER_FILE = modelFile('skill-power.json')
const TIMING_FILE = modelFile('skill-timing.json')
const MODEL_FILES = [SHARED_FILE, ...FAMILY_FILES, MASTERY_FILE, POWER_FILE, TIMING_FILE]
const STYLES_FILE = modelFile('styles.json')
const AGGREGATION_FILE = modelFile('aggregation.json')
const GAME_DATA_FILE = path.join(ROOT, 'src', 'data', 'game-data.json')
const RESEARCH_DIR = path.join(ROOT, 'forensics', 'research', '2026-10-27-team-formulas', 'skills')
const IL_DIR = path.join(RESEARCH_DIR, 'il')
const CALLERS_FILE = path.join(RESEARCH_DIR, 'probes', 'callers.txt')
const MODEL_BUILD = fs.existsSync(SHARED_FILE) ? readJson(SHARED_FILE).buildGuid : 'none'
const INDEX_FILE = path.join(ROOT, 'forensics', 'work', MODEL_BUILD, 'index.json')
const localEvidence = [IL_DIR, CALLERS_FILE, INDEX_FILE].every((file) => fs.existsSync(file))
const LOCAL = { ...skipUnless(localEvidence, 'requires the local IL dumps and build index in forensics/') }
// Type::method, where the type may be nested (cl/cj::MoveNext is a coroutine of cl).
const METHOD = String.raw`[\w.]+(?:/[\w.]+)?::[\w.]+`
const EVIDENCE = new RegExp(`${METHOD} IL_[0-9A-F]{4}`)
const IL_REF = new RegExp(`^${METHOD} IL_[0-9A-F]{4}$`)
const GOALS = ['exp', 'gold', 'energy', 'damage', 'other']
const DUPLICATES = ['max', 'sum', 'each', 'latest']
const READ_AT = ['death', 'hit', 'cast', 'tick', 'move']
const SCOPES = ['global', 'personal', 'multiplier']
const CONSTANT_KEYS = ['a', 'value', 'perLevel']
const EFFECT_CONSTANTS = ['cap', 'lo', 'radius', 'radiusSquared', 'pct', 'factor', 'interval', 'targets', 'spread', 'stun', 'inGameText']
const MASTERY_CONSTANTS = ['cap', 'lo', 'radius', 'factor', 'ticks', 'maxHits']
const PER_NEEDS = { kills: ['killRateDependent', 'timedBosses'], hits: ['consecutiveHits'], enemies: ['enemyCountDependent'], strikes: ['enemyCountDependent'], teleports: ['enemyCountDependent'], distance: ['distanceDependent'], wave: ['wave'] }
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const near = (a, b) => Math.abs(a - b) <= 1e-6 * Math.max(1, Math.abs(a), Math.abs(b))
const f32 = Math.fround
const bbp = (x) => (x % 1 >= 0.5 ? Math.ceil(x) : Math.floor(x))

// The value of an effect term at a skill power, for the forms that depend on the skill power only.
const SP_FORMS = {
  'a + b*sp': (t, sp) => t.a + t.b * sp,
  'round(a + b*sp)': (t, sp) => bbp(t.a + t.b * sp),
  'a + round(b*sp)': (t, sp) => t.a + bbp(t.b * sp),
  'min(a + b*sp, cap)': (t, sp) => Math.min(t.a + t.b * sp, t.cap.value),
}
const valueOf = (term, sp) => SP_FORMS[term.formula](term, sp)
// The 42 skills from the family files, each hero exactly once.
function loadSkills() {
  const skills = {}
  for (const { family, skills: list } of FAMILY_FILES.map(readJson)) {
    for (const [id, skill] of Object.entries(list)) {
      assert.equal(skills[id], undefined, `${id} is in more than one family file`)
      skills[id] = { ...skill, family }
    }
  }
  return skills
}
const effectTerms = (skill) => [['effect', skill.effect], ...(skill.effect.also ?? []).map((t, i) => [`also[${i}]`, t])]
const masteryTerms = (mastery) => (mastery.none ? [] : [mastery, ...(mastery.also ?? [])])
const TIMING_SECTIONS = ['duration', 'activeTime', 'cooldown', 'cooldownSpeed', 'instantChance']
const powerSections = (power = readJson(POWER_FILE), timing = readJson(TIMING_FILE)) =>
  [['terms', power.terms], ['masteryPower', power.masteryPower.terms], ...TIMING_SECTIONS.map((k) => [k, timing[k].terms])]
// Every object of a table that `pick` selects, with its JSON path.
function* nodesOf(node, where, pick) {
  if (node === null || typeof node !== 'object') return
  if (!Array.isArray(node) && pick(node)) yield { node, where }
  for (const [key, value] of Object.entries(node)) yield* nodesOf(value, Array.isArray(node) ? `${where}[${key}]` : `${where}.${key}`, pick)
}
const constantsOf = (model, where) => nodesOf(model, where, (node) => CONSTANT_KEYS.some((key) => isFiniteNumber(node[key])))
const statusItemsOf = (model, where) => nodesOf(model, where, (node) => 'status' in node)
// The kind and the goals that follow from the main effect and the further effects.
const KIND_BY_APPLIES = { stunTargets: 'control', confuseTargets: 'control', teleportTargets: 'control', bleedPerSecond: 'dot', tickDamage: 'pulse', castDamage: 'burst', strikes: 'burst' }
function kindOf({ target, applies, readAt }) {
  if (target === 'enemiesInRange') return 'aura'
  if (target === 'heroesInRange') return 'team'
  return KIND_BY_APPLIES[applies] ?? (target === 'castTarget' && readAt === 'death' ? 'mark' : 'self')
}
function goalsOf(skill, dictionary) {
  const goals = new Set(effectTerms(skill).map(([, t]) => dictionary[t.applies].goal))
  if (effectTerms(skill).some(([, t]) => t.stun)) goals.add('other')
  return [...goals].sort()
}

test('all 42 heroes have a skill entry', () => {
  const { kinds } = readJson(SHARED_FILE)
  const heroes = readJson(GAME_DATA_FILE).heroes
  const skills = loadSkills()
  const mastery = readJson(MASTERY_FILE).mastery
  assert.equal(heroes.length, 42)
  assert.deepEqual(Object.keys(skills).sort(), heroes.map((hero) => hero.id).sort())
  assert.deepEqual(Object.keys(mastery).sort(), heroes.map((hero) => hero.id).sort())
  const values = Object.values(skills).map((skill) => skill.enumValue).sort((a, b) => a - b)
  assert.deepEqual(values, Array.from({ length: 42 }, (_, v) => v))
  for (const hero of heroes) {
    const skill = skills[hero.id]
    assert.equal(skill.skillTitle, hero.skillTitle, `${hero.id}: skillTitle`)
    assert.ok(skill.goal.length > 0 && skill.goal.every((goal) => GOALS.includes(goal)), `${hero.id}: goal`)
    const family = skill.goal.some((g) => ['exp', 'gold', 'energy'].includes(g)) ? 'economy' : skill.goal.every((g) => g === 'other') ? 'support' : 'damage'
    assert.equal(skill.family, family, `${hero.id}: family file`)
    assert.ok(kinds[skill.effect.kind], `${hero.id}: kind ${skill.effect.kind}`)
    assert.match(skill.evidence ?? '', EVIDENCE, `${hero.id}: evidence`)
  }
})

test('ballista exp aura is 1.5 + 0.05·sp; veteran super exp chance 5 + round(0.2·sp); archer mark 3 + 0.2·sp', () => {
  const { ballista, veteran, archer } = loadSkills()
  const shape = ({ kind, applies, op, a, b, formula, target, readAt }) => ({ kind, applies, op, a, b, formula, target, readAt })
  assert.deepEqual(shape(ballista.effect), { kind: 'aura', applies: 'killExp', op: 'mul', a: 1.5, b: 0.05, formula: 'a + b*sp', target: 'enemiesInRange', readAt: 'death' })
  assert.deepEqual(shape(veteran.effect), { kind: 'aura', applies: 'superExpChance', op: 'add', a: 5, b: 0.2, formula: 'a + round(b*sp)', target: 'enemiesInRange', readAt: 'death' })
  assert.deepEqual(shape(archer.effect), { kind: 'mark', applies: 'killExp', op: 'mul', a: 3, b: 0.2, formula: 'a + b*sp', target: 'castTarget', readAt: 'death' })
  for (const sp of [0, 3, 7, 25, 113]) {
    assert.ok(near(valueOf(ballista.effect, sp), 1.5 + 0.05 * sp), `ballista at sp ${sp}`)
    assert.equal(valueOf(veteran.effect, sp), 5 + bbp(0.2 * sp), `veteran at sp ${sp}`)
    assert.ok(near(valueOf(archer.effect, sp), 3 + 0.2 * sp), `archer at sp ${sp}`)
  }
  assert.deepEqual([ballista.duplicates, veteran.duplicates, archer.duplicates], ['max', 'max', 'each'])
  assert.deepEqual([ballista.goal, veteran.goal, archer.goal], [['exp'], ['exp'], ['exp']])
  assert.equal(veteran.effect.also.find((term) => term.applies === 'expShareChance')?.formula, 'a + round(b*sp)')
})

test('every skill has timing and mastery or an explicit none', () => {
  const { mastery, rules, forms, pers } = readJson(MASTERY_FILE)
  const timing = readJson(TIMING_FILE)
  const heroes = new Map(readJson(GAME_DATA_FILE).heroes.map((hero) => [hero.id, hero]))
  for (const [id, skill] of Object.entries(loadSkills())) {
    const hero = heroes.get(id)
    const entry = mastery[id]
    assert.ok(skill.timing && entry, `${id}: timing and mastery`)
    assert.equal(skill.timing.cooldownBase, hero.baseSkillCooldownTime, `${id}: cooldownBase`)
    assert.equal(skill.timing.activeBase, hero.baseSkillActiveTime, `${id}: activeBase`)
    assert.ok(near(skill.timing.durationScale, hero.skillDurationTimeEffect), `${id}: durationScale`)
    assert.ok(timing.uptime.forms[skill.timing.uptime], `${id}: uptime ${skill.timing.uptime}`)
    assert.match(skill.timing.il?.durationScale ?? '', IL_REF, `${id}: timing il`)
    if (entry.none) {
      assert.ok(entry.reason?.length > 20, `${id}: reason for no mastery`)
      continue
    }
    assert.equal(entry.unlockRank, rules.unlockRank.value, `${id}: unlockRank`)
    assert.equal(entry.resetOnAscension, true, `${id}: resetOnAscension`)
    assert.ok(typeof entry.formula === 'string' && entry.formula.length > 10, `${id}: mastery formula`)
    for (const term of masteryTerms(entry)) {
      assert.ok(isFiniteNumber(term.perLevel) && forms[term.form] && pers[term.per], `${id}: ${term.applies} perLevel, form, per`)
      assert.equal(term.mp, term.form.includes('mp'), `${id}: mastery power in ${term.form}`)
      assert.match(term.il ?? '', IL_REF, `${id}: mastery il`)
    }
  }
  assert.equal(rules.unlockRank.value, 2000)
  assert.equal(rules.maxLevel.value, 10)
  assert.equal(rules.resetOnAscension.value, 0)
  assert.deepEqual(rules.rankForLevel.values, [2000, 2100, 2250, 2400, 2550, 2700, 2900, 3100, 3300, 3500])
})

test('every effect term names what it changes, its op, its formula, its target and how copies combine', () => {
  const model = readJson(SHARED_FILE)
  for (const [id, skill] of Object.entries(loadSkills())) {
    assert.equal(skill.duplicates, skill.effect.duplicates, `${id}: duplicates of the main effect`)
    assert.equal(skill.effect.kind, kindOf(skill.effect), `${id}: kind`)
    assert.deepEqual([...skill.goal].sort(), goalsOf(skill, model.applies), `${id}: goal`)
    for (const [where, term] of effectTerms(skill)) {
      const at = `${id} ${where}`
      const entry = model.applies[term.applies]
      assert.ok(entry, `${at}: applies ${term.applies}`)
      assert.deepEqual([term.op, term.readAt], [entry.op, entry.readAt], `${at}: op and readAt of ${term.applies}`)
      assert.ok(entry.formulas.includes(term.formula) && model.formulas[term.formula], `${at}: formula ${term.formula}`)
      assert.ok(model.ops[term.op] && READ_AT.includes(term.readAt) && model.targets[term.target], `${at}: op, readAt, target`)
      assert.ok(isFiniteNumber(term.a) && isFiniteNumber(term.b), `${at}: a and b`)
      assert.match(term.sink ?? '', IL_REF, `${at}: sink`)
      assert.ok(DUPLICATES.includes(term.duplicates) && model.duplicateRules[term.duplicates], `${at}: duplicates`)
      if (term.duplicates !== 'sum') assert.match(term.duplicatesIl ?? '', IL_REF, `${at}: duplicatesIl`)
      if (term.formula.includes('cap')) assert.ok(isFiniteNumber(term.cap?.value), `${at}: cap`)
      if (term.formula.includes('lo')) assert.ok(isFiniteNumber(term.lo?.value), `${at}: lo`)
    }
    const { kind, target, duplicates } = skill.effect
    if (kind === 'aura') assert.deepEqual([target, duplicates], ['enemiesInRange', 'max'], `${id}: aura`)
    if (kind === 'mark') assert.deepEqual([target, duplicates], ['castTarget', 'each'], `${id}: mark`)
    if (kind === 'team') assert.deepEqual([target, duplicates], ['heroesInRange', 'latest'], `${id}: team buff`)
    assert.equal(skill.timing.uptime, ['burst', 'mark', 'control'].includes(kind) ? 'castRate' : 'window', `${id}: uptime form`)
  }
  for (const key of ['enemiesInRange', 'castTarget']) {
    assert.ok(model.targets[key].who && model.targets[key].when, `${key}: who and when`)
    assert.match(model.targets[key].evidence, EVIDENCE, `${key}: evidence`)
  }
  for (const [key, rule] of Object.entries(model.duplicateRules)) assert.match(rule.evidence, EVIDENCE, `duplicateRules.${key}`)
})

test('every mastery term names what it changes, what it is counted per and how copies combine', () => {
  const { applies, pers, mastery } = readJson(MASTERY_FILE)
  const shared = readJson(SHARED_FILE)
  for (const [id, entry] of Object.entries(mastery)) {
    for (const term of masteryTerms(entry)) {
      const at = `${id} mastery ${term.applies}`
      assert.ok(applies[term.applies]?.sinks.length > 0, `${at}: applies`)
      assert.ok(pers[term.per], `${at}: per ${term.per}`)
      assert.equal(term.per === 'none', term.perIl === undefined, `${at}: perIl only with a per`)
      assert.match(term.sink ?? '', IL_REF, `${at}: sink`)
      assert.ok(shared.duplicateRules[term.duplicates], `${at}: duplicates ${term.duplicates}`)
      if (term.duplicates !== 'sum') assert.match(term.duplicatesIl ?? '', IL_REF, `${at}: duplicatesIl`)
      // a kill-counted term is either modelled as an accumulator (skill-mastery.json accumulator) or names what it waits on
      const modelled = term.per === 'kills' && Boolean(term.accumulator)
      if (PER_NEEDS[term.per] && !modelled) assert.ok(PER_NEEDS[term.per].some((need) => term.dependsOn?.includes(need)), `${at}: per ${term.per} needs ${PER_NEEDS[term.per]}`)
    }
  }
})

test('the uptime is A / (A + (1 − p)·C/r + W) with A, C, p and r tied to the game and W inferred', () => {
  const { uptime } = readJson(TIMING_FILE)
  const { symbols } = readJson(POWER_FILE)
  assert.equal(uptime.forms.window.formula, 'A / (A + (1 - p)*C/r + W)')
  assert.equal(uptime.forms.castRate.formula, '1 / (A + (1 - p)*C/r + W)')
  for (const form of Object.values(uptime.forms)) {
    for (const symbol of form.formula.match(/[A-Za-z]+/g)) assert.ok(symbols[symbol], `symbol ${symbol}`)
  }
  for (const key of ['A', 'C', 'p', 'r', 'sp', 'L', 'mp', 'attSpeed']) {
    assert.equal(symbols[key].status, 'verified', `${key}: status`)
    assert.match(symbols[key].evidence, EVIDENCE, `${key}: evidence`)
  }
  assert.match(symbols.p.meaning, /share \(p% \/ 100\)/)
  assert.equal(symbols.W.status, 'inferred')
  assert.equal(symbols.W.formula, '0.5 / attSpeed')
  assert.ok(symbols.W.reason.length > 40, 'W: reason')
  // the wait of the aura and mark heroes measured on the waves: a modelling choice with its formula and samples
  assert.ok(symbols.W.modelChoice.formula.includes('cycling = min(1, kills per wave × waves × interval / horizon)'), 'W: cycling')
  assert.ok(symbols.W.modelChoice.formula.includes('need = interval × (1 − cycling / 2)'), 'W: need')
  assert.equal(symbols.W.modelChoice.samples, 64)
  assert.ok(symbols.W.modelChoice.reason.includes('cl.cs:2886'), 'W: the instant roll')
  for (const key of ['castRule', 'timerOrder']) assert.match(uptime[key].evidence, EVIDENCE, `uptime.${key}`)
})

test('skill power is round((G + P) × M) with every term scoped and evidenced', () => {
  const power = readJson(POWER_FILE)
  assert.equal(power.formula, 'sp = round((G + P) * M)')
  assert.equal(power.rounding.method, 'ci::bby')
  assert.match(power.rounding.rule, /half up/)
  assert.match(power.rounding.rule, /negative non-integer always rounds down \(floors\): bbp\(−5\.25\) = −6/)
  for (const [section, terms] of powerSections()) {
    const ids = terms.map((term) => term.id)
    assert.equal(new Set(ids).size, ids.length, `${section}: ids are unique`)
    for (const term of terms) {
      const at = `${section}.${term.id}`
      assert.ok(SCOPES.includes(term.scope), `${at}: scope`)
      assert.equal(['mul', 'div'].includes(term.op), term.scope === 'multiplier', `${at}: a multiplier has op mul or div`)
      assert.ok(power.forms[term.form]?.ops[term.op], `${at}: form ${term.form} with op ${term.op}`)
      assert.ok(isFiniteNumber(term.value ?? term.perLevel), `${at}: value or perLevel`)
      assert.ok(typeof term.source === 'string' && term.source.length > 0, `${at}: source`)
      assert.match(term.evidence ?? '', EVIDENCE, `${at}: evidence`)
      for (const key of ['read', 'apply']) assert.match(term.il?.[key] ?? '', IL_REF, `${at}: il.${key}`)
    }
  }
  const scopes = Object.fromEntries(power.terms.map((term) => [term.id, term.scope]))
  assert.deepEqual(
    ['combatStyleTeam', 'milestoneGlobal', 'synergyGlobal', 'milestonePersonal', 'rankSkillPower', 'rankSkillPower2', 'synergyPersonal', 'combatStyleMultiplier'].map((id) => scopes[id]),
    ['global', 'global', 'global', 'personal', 'personal', 'personal', 'personal', 'multiplier'],
  )
  // style terms are the ones of styles.json; astral terms take Model A's astral scaling
  const styles = readJson(STYLES_FILE)
  const { astralScaling } = readJson(AGGREGATION_FILE)
  const notModelled = [...power.notModelled, ...readJson(TIMING_FILE).notModelled].map((entry) => entry.id)
  for (const [section, terms] of powerSections()) {
    for (const term of terms) {
      const at = `${section}.${term.id}`
      if (term.styleField) assert.ok(styles.aggregateFields[term.styleField]?.readBy.includes(term.il.read), `${at}: ${term.styleField}`)
      if (term.style) assert.ok(near(styles.styles[term.style]?.personal.find((t) => t.il === term.il.k)?.value ?? NaN, term.value), `${at}: styles.json ${term.style}`)
      if (term.notModelled) assert.ok(notModelled.includes(term.notModelled), `${at}: notModelled ${term.notModelled}`)
      if (term.form.includes('astral')) {
        assert.deepEqual(term.scaling?.map((ref) => ref.replace('aggregation.json astralScaling.', '')), ['mapPerkBonus', 'bfa'], `${at}: scaling`)
        assert.deepEqual([astralScaling.mapPerkBonus.method, astralScaling.bfa.method], ['ci::bfu', 'ci::bfv'], 'aggregation.json astralScaling')
      }
    }
  }
})

test('skill power and mastery power are float32, with the named double exceptions and the negative rounding', () => {
  const power = readJson(POWER_FILE)
  const { examples, doubles } = power.arithmetic
  const term = (section, id) => (section === 'terms' ? power.terms : power[section].terms).find((t) => t.id === id)
  const grandMaster = readJson(STYLES_FILE).styles.grandMaster.team.find((t) => t.field === 'combatStyleSkillPowerPctAll').value
  // sp: (G + P) as a float32, × the style aggregate, × (1 + 0.01 × rune master), then ci::bby
  const [spCase, mpCase, negative] = examples
  const rune = term('terms', 'runeMaster').perLevel
  const sp32 = f32(f32(f32(spCase.gp) * f32(1)) * f32(f32(1) + f32(f32(spCase.rune) * f32(rune))))
  assert.deepEqual([sp32, bbp(sp32)], [spCase.float32Product, spCase.sp])
  const spDouble = spCase.gp * (1 + spCase.rune * rune)
  assert.deepEqual([spDouble, Math.floor(spDouble + 0.5)], [spCase.doubleProduct, spCase.doubleSp])
  // mp: the float32 product of ci::bcd, then ci.bbp(L × mp)
  const prestige = term('masteryPower', 'prestigeMasteryPower').perLevel
  const ultimus = term('masteryPower', 'ultimusMasterySkillPower').perLevel
  const mp32 = f32(f32(f32(f32(1) * f32(1)) * f32(f32(1) + f32(f32(mpCase.prestige) * f32(prestige)))) * f32(f32(1) + f32(f32(mpCase.ultimus) * f32(ultimus))))
  const round32 = f32(f32(mpCase.L) * mp32)
  assert.deepEqual([round32, bbp(round32)], [mpCase.float32Product, mpCase.rounded])
  const mpDouble = mpCase.L * (1 + mpCase.prestige * prestige) * (1 + mpCase.ultimus * ultimus)
  assert.deepEqual([mpDouble, bbp(mpDouble)], [mpCase.doubleProduct, mpCase.doubleRounded])
  // a negative skill power floors
  assert.equal(negative.styleMultiplier, grandMaster)
  const neg32 = f32(f32(negative.gp) * f32(negative.styleMultiplier))
  assert.deepEqual([neg32, bbp(neg32)], [negative.float32Product, negative.sp])
  assert.deepEqual(doubles.map((d) => d.hero).sort(), ['arbalest', 'captain', 'ninja', 'samurai'])
})

test('every constant carries evidence naming a method and every table fits in 800 lines', () => {
  let count = 0
  for (const file of MODEL_FILES) {
    const model = readJson(file)
    assert.equal(model.buildGuid, readJson(STYLES_FILE).buildGuid, `${path.basename(file)}: buildGuid`)
    assert.ok(Array.isArray(model.notes) && model.notes.length > 0, `${path.basename(file)}: notes`)
    assert.ok(fs.readFileSync(file, 'utf8').split('\n').length <= 801, `${path.basename(file)}: at most 800 lines`)
    for (const { node, where } of constantsOf(model, path.basename(file))) {
      count++
      const ref = typeof node.il === 'string' ? node.il : node.il?.read ?? node.il?.k
      assert.ok(IL_REF.test(ref ?? '') || EVIDENCE.test(node.evidence ?? ''), `${where}: names Type::method IL_xxxx`)
    }
  }
  assert.ok(count >= 250, `${count} constants`)
})

test('every inferred item carries a reason and every notModelled entry names an id and a reason', () => {
  for (const file of MODEL_FILES) {
    const model = readJson(file)
    for (const { node, where } of statusItemsOf(model, path.basename(file))) {
      assert.ok(['verified', 'inferred', 'modelChoice'].includes(node.status), `${where}: status ${node.status}`)
      if (node.status !== 'verified') assert.ok(typeof node.reason === 'string' && node.reason.length > 20, `${where}: reason`)
    }
    const ids = model.notModelled.map((entry) => entry.id)
    assert.equal(new Set(ids).size, ids.length, `${path.basename(file)}: notModelled ids are unique`)
    for (const entry of model.notModelled) assert.ok(entry.id && entry.reason?.length > 20, `${path.basename(file)}: ${entry.id}`)
  }
  const shared = readJson(SHARED_FILE)
  const notModelled = new Map(shared.notModelled.map((entry) => [entry.id, entry]))
  for (const id of ['enemyHpDependent', 'killRateDependent', 'crowdControlEffect', 'auraCoverage', 'targetAvailability']) assert.ok(notModelled.has(id), id)
  // a term whose size depends on what is not modelled names that entry (or an input), and the entry lists the hero
  const mastery = readJson(MASTERY_FILE).mastery
  for (const [hero, skill] of Object.entries(loadSkills())) {
    for (const [where, term] of [...effectTerms(skill), ...masteryTerms(mastery[hero]).map((t) => ['mastery', t])]) {
      for (const id of term.dependsOn ?? []) {
        assert.ok(shared.inputs[id] || notModelled.get(id)?.heroes?.includes(hero), `${hero} ${where}: ${id}`)
      }
    }
  }
  for (const entry of notModelled.values()) for (const hero of entry.heroes) assert.ok(mastery[hero], `${entry.id}: ${hero}`)
})

test('battlemage follows the code: crit chance 1 + sp, with the in-game text 15 + sp noted', () => {
  const { battlemage } = loadSkills()
  assert.deepEqual([battlemage.effect.applies, battlemage.effect.op, battlemage.effect.a, battlemage.effect.b], ['critChance', 'add', 1, 1])
  assert.match(battlemage.effect.note, /15 \+ sp/)
  assert.match(battlemage.effect.note, EVIDENCE)
  assert.match(readJson(MASTERY_FILE).mastery.battlemage.roundIl ?? '', IL_REF, 'the mastery sum is rounded where it is read')
})

// ---- checks against the local IL dumps and build index (forensics/, not in git) ----
const IL_BUILD_FILE = path.join(IL_DIR, 'BUILD')
function assertIlBuild() {
  assert.ok(fs.existsSync(IL_BUILD_FILE), 'il/BUILD names the build the IL dumps were made from')
  const build = fs.readFileSync(IL_BUILD_FILE, 'utf8').trim()
  for (const file of MODEL_FILES) assert.equal(build, readJson(file).buildGuid, `the IL dumps are of another build than ${path.basename(file)}`)
}

test('the IL dumps are of the build the model was read from', LOCAL, () => assertIlBuild())
const ilFileOf = (method) => path.join(IL_DIR, `${method.replace('/', '_').replace('::', '__')}.il.txt`)
const ilCache = new Map()
function ilOf(method) {
  if (ilCache.size === 0) assertIlBuild()
  if (ilCache.has(method)) return ilCache.get(method)
  const lines = fs.readFileSync(ilFileOf(method), 'utf8').split(/\r?\n/)
  const rows = lines.map((line) => /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)).filter(Boolean).map((m) => ({ off: m[1], op: m[2], arg: m[3] ?? '' }))
  rows.header = lines[0]
  ilCache.set(method, rows)
  return rows
}
// "<Type::method> IL_xxxx" → the rows of the method and the index of the cited row.
function refOf(ref) {
  const [method, off] = ref.split(' IL_')
  const rows = ilOf(method)
  const i = rows.findIndex((row) => row.off === off)
  assert.ok(i >= 0, `${ref}: no such instruction`)
  return { rows, i, method }
}
const SHORT_INT = /^ldc\.i4\.(m1|\d)$/
const intOperand = (row) => (SHORT_INT.test(row?.op ?? '') ? Number(SHORT_INT.exec(row.op)[1].replace('m', '-')) : row && /^ldc\.i4(\.s)?$/.test(row.op) ? Number(row.arg) : null)
const numericOperand = (row) => (row?.op === 'ldc.r4' || row?.op === 'ldc.r8' ? Number(row.arg) : intOperand(row))
const fieldOf = (row) => row.arg.split(' ').at(-1)
const loads = (row, field) => /^ld(s)?fld$/.test(row?.op ?? '') && fieldOf(row) === field
const calls = (row, method) => /^call/.test(row?.op ?? '') && row.arg.includes(`${method}(`)
const branchTarget = (row) => /IL_([0-9A-F]{4})/.exec(row?.arg ?? '')?.[1]
const PREFAB_OF = (field) => /^cq::prefab(\w+)$/.exec(field)?.[1].toLowerCase()
const ARITH = /^(add|sub|mul|div)$/
const isMul = (row) => row.op === 'mul' || calls(row, 'BigDouble::cft')
const isAdd = (row) => ['add', 'sub'].includes(row.op) || calls(row, 'BigDouble::cfr')
const isStore = (row) => /^(stloc|stfld)/.test(row?.op ?? '')
// The hero branch that holds rows[i]: the nearest compare of cl.heroId before it whose branch skips past it.
function guardIndex(rows, i) {
  for (let k = i - 1; k > 0; k--) {
    if (!loads(rows[k], 'cl::heroId')) continue
    const branch = /^brtrue/.test(rows[k + 1].op) ? rows[k + 1] : rows[k + 2]
    if (/^(brtrue|bne\.un)/.test(branch?.op ?? '') && branchTarget(branch) > rows[i].off) return k
  }
  return null
}
function heroGuard(rows, i) {
  const k = guardIndex(rows, i)
  return k === null ? null : /^brtrue/.test(rows[k + 1].op) ? 0 : intOperand(rows[k + 1])
}
// The owner of a constant: the hero branch around it, or, for a method of one hero, the branch around its call.
function ownerOf(term, rows, i, method) {
  if (!term.callSite) return heroGuard(rows, i)
  const site = refOf(term.callSite)
  const row = site.rows[site.i]
  const called = /^call/.test(row.op) ? /(\S+::\S+)\(/.exec(row.arg)?.[1] : undefined
  assert.ok(called !== undefined && (called === method || called === callers().get(method)?.via), `${term.callSite} calls ${method}`)
  return heroGuard(site.rows, site.i)
}
// The name a sink row stores to: a field, a stat method (stloc.0), a local of a method, or a called method.
// The local that holds the value a method computes is named by the method (skills.json valueLocals; local 0 by default).
const valueLocal = (method) => readJson(SHARED_FILE).valueLocals?.[method]?.local ?? 0
function sinkName(row, method) {
  if (/^(st|ld)fld$/.test(row.op)) return fieldOf(row)
  const local = /^stloc(?:\.s)? V_(\d+)$/.exec(`${row.op} ${row.arg}`)?.[1] ?? /^stloc\.(\d)$/.exec(row.op)?.[1]
  if (local !== undefined && Number(local) === valueLocal(method)) return method
  if (local) return `${method} V_${local}`
  return /(\S+::\S+)\(/.exec(row.arg)?.[1]
}
const SP_CORE = (formula) => (formula.includes('round(a + b*sp)') ? 'roundAll' : formula.includes('a + round(b*sp)') ? 'roundSp' : 'linear')
// a, b and the skill power read at the cited offset, in the arithmetic of the formula; returns the last core row.
function checkSpCore(term, at) {
  const { rows, i } = refOf(term.il)
  let k = i
  assert.ok(near(numericOperand(rows[k]), term.a), `${at}: ${term.il} holds ${rows[k].arg}, not a = ${term.a}`)
  const b = numericOperand(rows[++k])
  if (b !== null) assert.ok(near(b, term.b), `${at}: b is ${rows[k++].arg}, not ${term.b}`)
  else assert.equal(term.b, 1, `${at}: no b constant, so b is 1`)
  assert.ok(/^ld(arg|loc)/.test(rows[k].op) && loads(rows[k + 1], 'cl::skillPower'), `${at}: reads cl.skillPower`)
  k += 2
  if (/^conv/.test(rows[k].op)) k++
  if (b !== null) assert.equal(rows[k++].op, 'mul', `${at}: b × sp`)
  const core = SP_CORE(term.formula)
  if (core === 'roundSp') {
    assert.ok(calls(rows[k], 'ci::bby') && rows[k + 1].op === 'add', `${at}: a + round(b·sp)`)
    return k + 1
  }
  assert.equal(rows[k].op, 'add', `${at}: a + b·sp`)
  const rounded = calls(rows[k + 1], 'ci::bby')
  assert.equal(rounded, core === 'roundAll' && !term.roundIl, `${at}: ${core} rounding in place`)
  if (term.roundIl) {
    const read = refOf(term.roundIl)
    assert.ok(loads(read.rows[read.i - 1], fieldOf(rows[k + 1])) && calls(read.rows[read.i], 'ci::bby'), `${at}: ${term.roundIl} rounds the stored value`)
  }
  return rounded ? k + 1 : k
}
// The last row of the value: the core, or the Random.Range draw of a uniform form.
function valueEnd(term, rows, coreEnd, at) {
  if (term.lo) {
    const lo = refOf(term.lo.il)
    assert.ok(lo.rows === rows && calls(rows[lo.i + 2], 'UnityEngine.Random::Range'), `${at}: lo is the lower bound of Random.Range`)
    return lo.i + 2
  }
  if (term.formula.startsWith('1 + uniform(0')) return rows.findIndex((r, n) => n > coreEnd && calls(r, 'UnityEngine.Random::Range'))
  return coreEnd
}
// The op the IL applies the value with: arithmetic between the value and its sink, or at the reader of the stored field.
function derivedOp(rows, end, sink, entry) {
  if (entry.op === 'count') return isStore(rows[end + 1]) && rows[end + 1].op.startsWith('stloc') ? 'count' : 'not stored as a count'
  const name = sinkName(sink.rows[sink.i], sink.method)
  const firstStore = rows.findIndex((r, n) => n > end && isStore(r))
  const reader = entry.sinks[name]
  let between = []
  if (sink.rows === rows && firstStore === sink.i) between = rows.slice(end + 1, sink.i)
  else if (sink.rows === rows && !reader) between = rows.slice(end + 1, sink.i)
  if (between.some(isMul)) return 'mul'
  if (between.some(isAdd)) return 'add'
  if (!reader) return 'value'
  const r = refOf(reader)
  assert.ok(loads(r.rows[r.i], name), `${reader} reads ${name}`)
  for (const row of r.rows.slice(r.i + 1, r.i + 5)) {
    if (/^conv/.test(row.op) || calls(row, 'ci::bby') || calls(row, 'BigDouble::cfp') || calls(row, 'BigDouble::cfm')) continue
    return isMul(row) ? 'mul' : isAdd(row) && row.op !== 'sub' ? 'add' : 'value'
  }
  return 'value'
}
// The IL features each formula needs, and must not have when the formula does not name them.
const FEATURES = {
  'uniform(': (w) => w.some((r) => calls(r, 'UnityEngine.Random::Range') && r.arg.includes('Single,')),
  'uniformInt(': (w) => w.some((r) => calls(r, 'UnityEngine.Random::Range') && r.arg.includes('Int32,')),
  energy: (w) => w.some((r) => calls(r, 'ci::bfw')) && w.some((r) => calls(r, 'System.Math::Round')),
}
function checkFeatures(term, rows, i, last, at) {
  const window = term.callSite ? rows.slice(i) : rows.slice(i, last + 21)
  for (const [key, has] of Object.entries(FEATURES)) assert.equal(has(window), term.formula.includes(key), `${at}: ${key} in the IL`)
  assert.equal(rows.slice(i - 3, i).some((r) => /SkillKills$/.test(fieldOf(r))), term.formula.includes('n*'), `${at}: kill count n`)
  assert.equal(rows.slice(i - 14, i).some((r) => loads(r, 'by::currHp')), term.formula.includes('missing'), `${at}: missing HP`)
  if (term.cap) assert.ok(refOf(term.cap.il).i - i <= 12 && /^(ble|bge)/.test(rows[refOf(term.cap.il).i + 1].op), `${at}: cap clamps the value`)
}
// Who the effect reaches, from where the IL computes and stores it.
function checkTarget(term, skill, method, sink, at) {
  const where = term.callSite ? refOf(term.callSite).method : method
  const inHeroLoop = sink.rows.slice(guardIndex(sink.rows, sink.i) ?? sink.i, sink.i).some((r) => loads(r, 'cl::heroesInRange'))
  const near = (n) => refOf(term.il).rows.slice(refOf(term.il).i, refOf(term.il).i + n)
  const rules = {
    enemiesInRange: () => where === 'by::bag',
    heroesInRange: () => where === 'cl::bmo' && inHeroLoop,
    castTarget: () => ['cl::bmo', 'by::zt'].includes(where) && !inHeroLoop,
    castTargetAndNear: () => near(16).some((r) => calls(r, 'cl::bms')),
    enemiesInRangeAtCast: () => skill.effect.il.startsWith('cl/cj::MoveNext') && ['cl/cj::MoveNext', 'by::zt'].includes(where),
    enemiesInRangeAtTick: () => where === 'cl::Update' && near(40).some((r) => loads(r, 'cl::listEnemiesInRange')),
    self: () => ['cl::bkr', 'cl::bkt', 'cl::bkw', 'cl::blc', 'cl::ble', 'cl::blg', 'by::zt', 'cl::bmo'].includes(where) && !inHeroLoop,
  }
  assert.ok(rules[term.target](), `${at}: target ${term.target} from ${where}`)
}
// How copies combine, re-read at duplicatesIl.
function checkDuplicates(term, at, enumValue, id) {
  if (term.duplicates === 'sum') return
  const { rows, i } = refOf(term.duplicatesIl)
  const row = rows[i]
  if (term.duplicates === 'max') {
    assert.match(row.op, /^(ble|bge|blt|bgt|brfalse)/, `${at}: ${term.duplicatesIl} compares`)
    const compared = rows.slice(i - 6, i).filter((r) => r.op === 'ldfld').map(fieldOf)
    assert.ok(rows.slice(i + 1, i + 14).some((r) => r.op === 'stfld' && compared.includes(fieldOf(r))), `${at}: stores the compared field only when larger`)
  }
  if (term.duplicates === 'each') {
    assert.ok(row.op === 'ldfld' && /^by::\w+Skill(Gold|Exp|Energy)Amt$/.test(fieldOf(row)), `${at}: the mark field`)
    assert.equal(heroGuard(rows, i), enumValue, `${at}: the mark of hero ${enumValue}`)
  }
  if (term.duplicates === 'latest') {
    assert.equal(row.op, 'stfld', `${at}: ${term.duplicatesIl} stores`)
    assert.ok(!rows.slice(i - 6, i).some((r) => loads(r, fieldOf(row))), `${at}: overwrites without a compare`)
  }
  if (term.duplicates === 'type') assert.ok(loads(row, 'cp::skillMasteryLevel') && PREFAB_OF(fieldOf(rows[i - 2])) === id, `${at}: the level of the hero type`)
}
// cl::blv adds k × skillDuration in the branch of each hero: k = 1, k = constant, or no branch body (k = 0).
function checkDurationScale(timing, at, enumValue) {
  const { rows, i } = refOf(timing.il.durationScale)
  assert.ok(loads(rows[i], 'cl::heroId'), `${at}: compares the hero`)
  if (/^brfalse/.test(rows[i + 1].op)) return assert.deepEqual([enumValue, timing.durationScale], [0, 0], `${at}: brfalse is hero 0, no duration share`)
  assert.equal(intOperand(rows[i + 1]), enumValue, `${at}: the branch of hero ${enumValue}`)
  if (/^beq/.test(rows[i + 2].op)) return assert.equal(timing.durationScale, 0, `${at}: skips the duration`)
  const body = rows.slice(i + 3, i + 10)
  assert.ok(body.some((r) => loads(r, 'cl::skillDuration')), `${at}: reads cl.skillDuration`)
  const scale = body.map(numericOperand).find((v) => v !== null && body.some((r) => r.op === 'mul'))
  assert.ok(near(scale ?? 1, timing.durationScale), `${at}: k = ${scale ?? 1}`)
}
function checkValue(item, at) {
  const { rows, i } = refOf(item.il)
  const sign = rows[i + 1]?.op === 'sub' && item.value < 0 ? -1 : 1
  assert.ok(near(sign * numericOperand(rows[i]), item.value), `${at}: ${item.il} holds ${rows[i].arg}, not ${item.value}`)
}
let callerMap = null
const callers = () => (callerMap ??= new Map(fs.readFileSync(CALLERS_FILE, 'utf8').split(/\r?\n/).filter((l) => l && !l.startsWith('#'))
  .map((line) => line.split('\t')).map(([method, count, kind, via]) => [method, { callers: Number(count), kind, via }])))
// "Type::method IL_xxxx IL_yyyy …" in a text: every offset, with the method named last before it.
function* citedOffsets(text) {
  let method = null
  for (const match of text.matchAll(new RegExp(`(?:(${METHOD}) )?IL_([0-9A-F]{4})`, 'g'))) {
    if (match[1]) method = match[1]
    if (method) yield { method, off: match[2] }
  }
}

test('every cited method is a live clone', LOCAL, () => {
  const cited = new Set()
  let offsets = 0
  for (const file of MODEL_FILES) {
    for (const { method, off } of citedOffsets(fs.readFileSync(file, 'utf8'))) {
      cited.add(method)
      assert.ok(fs.existsSync(ilFileOf(method)) && ilOf(method).some((row) => row.off === off), `${path.basename(file)}: ${method} has no IL_${off}`)
      offsets++
    }
  }
  assert.ok(cited.size >= 40 && offsets >= 1400, `${cited.size} methods, ${offsets} offsets`)
  for (const method of cited) {
    const entry = callers().get(method)
    assert.ok(entry, `${method}: listed in probes/callers.txt`)
    if (entry.kind === 'coroutine') assert.ok(callers().get(entry.via)?.callers > 0, `${method}: started by ${entry.via}, which has callers`)
    else assert.ok(entry.callers > 0 || ['unity-message', 'ui-handler'].includes(entry.kind), `${method}: ${entry.callers} callers`)
  }
})
function checkEffectTerm(skill, term, at, dictionary) {
  const { rows, i, method } = refOf(term.il)
  const coreEnd = checkSpCore(term, at)
  const end = valueEnd(term, rows, coreEnd, at)
  assert.equal(ownerOf(term, rows, i, method), skill.enumValue, `${at}: ${term.il} is in the branch of hero ${skill.enumValue}`)
  const sink = refOf(term.sink)
  assert.ok(sink.rows === rows ? sink.i > i && sink.i - i < 200 : sink.method === refOf(term.callSite ?? term.il).method, `${at}: sink follows the value`)
  if (!(term.callSite && sink.rows === rows)) assert.equal(heroGuard(sink.rows, sink.i), skill.enumValue, `${at}: sink in the hero branch`)
  const entry = dictionary[term.applies]
  assert.ok(sinkName(sink.rows[sink.i], sink.method) in entry.sinks, `${at}: ${term.sink} is a sink of ${term.applies}`)
  assert.equal(derivedOp(rows, end, sink, entry), term.op, `${at}: op from the IL`)
  checkFeatures(term, rows, i, Math.max(coreEnd, end), at)
  checkTarget(term, skill, method, sink, at)
  checkDuplicates(term, at, skill.enumValue)
}
// The expression of a mastery term: from the cited row (or the level read just before it, L × k) to the next store.
function checkMasteryTerm(term, at, id, enumValue, applies) {
  const { rows, i, method } = refOf(term.il)
  if (loads(rows[i], 'cp::skillMasteryLevel')) assert.equal(term.perLevel, 1, `${at}: the level itself`)
  else assert.ok(near(numericOperand(rows[i]), term.perLevel), `${at}: ${term.il} holds ${rows[i].arg}, not ${term.perLevel}`)
  let start = i
  while (start > i - 5 && !/^(stloc|stfld|ret|ble|bgt|brfalse|brtrue)/.test(rows[start - 1].op)) start--
  let end = i + 1
  while (end < rows.length && end < i + 18 && !/^(stloc|stfld|ret)/.test(rows[end].op)) end++
  const window = rows.slice(start, end + 1)
  const levelAt = window.findIndex((row, k) => readsMasteryLevel(rows, start + k))
  assert.ok(levelAt >= 0, `${at}: reads the mastery level`)
  assert.equal(window.some((row) => loads(row, 'cf::masteryPower')), term.mp, `${at}: mastery power ${term.mp ? '' : 'not '}read`)
  assert.equal(window.some((row) => calls(row, 'ci::bby')), term.form.startsWith('round('), `${at}: rounded only in a round form`)
  assert.equal(window.some((row) => calls(row, 'System.Math::Round')), term.form.startsWith('roundEven('), `${at}: rounded half to even only in a roundEven form`)
  assert.equal(rows.slice(i, end + 1).some((row) => calls(row, 'UnityEngine.Random::Range')), term.form.startsWith('uniform('), `${at}: a uniform draw only in a uniform form`)
  const minusOne = intOperand(window[levelAt + 2]) === 1 && window[levelAt + 3]?.op === 'sub'
  assert.equal(minusOne, term.form.includes('(L - 1)'), `${at}: L − 1`)
  // a step read from the hero type (cq.prefab<Hero>) is shared by the copies: they keep the largest or do not add
  const typeLevel = Boolean(PREFAB_OF(fieldOf(window[levelAt - 2] ?? { arg: '' })))
  if (typeLevel) assert.ok(['type', 'max'].includes(term.duplicates), `${at}: a type-level step is type or max, not ${term.duplicates}`)
  else assert.notEqual(term.duplicates, 'type', `${at}: an instance-level step is not type`)
  const owner = term.callSite ? ownerOf(term, rows, i, method) : masteryOwner(rows, i, window)
  assert.ok(owner === id || owner === enumValue, `${at}: ${term.il} is the mastery of ${id}, not ${owner}`)
  const sink = refOf(term.sink)
  const used = term.factorIl ? refOf(term.factorIl).i : i
  assert.ok(sink.rows === rows && Math.abs(sink.i - used) < 80, `${at}: sink next to the term`)
  assert.ok(applies[term.applies].sinks.includes(sinkName(sink.rows[sink.i], method)), `${at}: ${term.sink} is a sink of ${term.applies}`)
  checkPer(term, rows, i, window, at)
  checkDuplicates(term, at, enumValue, id)
  if (term.roundIl) {
    const read = refOf(term.roundIl)
    assert.ok(loads(read.rows[read.i - 1], sinkName(sink.rows[sink.i], method)) && calls(read.rows[read.i], 'ci::bby'), `${at}: rounded where it is read`)
  }
}
function readsMasteryLevel(rows, k) {
  if (loads(rows[k], 'cp::skillMasteryLevel')) return true
  const local = /^ldloc(\.s)? (V_\d+)$/.exec(`${rows[k].op} ${rows[k].arg}`)?.[2]
  return Boolean(local) && rows.some((row, s) => row.op.startsWith('stloc') && row.arg === local && rows.slice(s - 3, s).some((r) => loads(r, 'cp::skillMasteryLevel')))
}
function masteryOwner(rows, i, window) {
  const at = window.findIndex((row) => loads(row, 'cp::skillMasteryLevel'))
  if (at >= 2 && PREFAB_OF(fieldOf(window[at - 2]))) return PREFAB_OF(fieldOf(window[at - 2]))
  return heroGuard(rows, i)
}
// What `per` counts, re-read at perIl; a term without one reads none of those.
const storedAfter = (rows, local, pattern) => rows.some((row, s) => row.op.startsWith('stloc') && row.arg === local && rows.slice(s - 2, s).some((r) => pattern.test(r.arg)))
const accumulates = (rows, k) => rows[k].op === 'stfld' && rows[k - 1].op === 'add' && rows.slice(k - 16, k).some((r) => loads(r, fieldOf(rows[k])))
const PER_LOADS = /bt::onWaveNum$|ConsecHits$|NumExecutes$|NumKills$|SkillKills$|cl\/ck::hgc$|by::hdn$/
function checkPer(term, rows, i, window, at) {
  if (term.per === 'none') {
    assert.ok(!window.some((row) => row.op === 'ldfld' && PER_LOADS.test(fieldOf(row))), `${at}: nothing counted`)
    assert.ok(!accumulates(rows, refOf(term.sink).i), `${at}: not an accumulator`)
    return
  }
  const p = refOf(term.perIl)
  // A term whose value is computed once and kept in a field (factorIl: where it is read back) counts next to that read.
  const near = term.factorIl ? refOf(term.factorIl).i : i
  assert.ok(p.rows === rows && Math.abs(p.i - near) < 40, `${at}: perIl next to the term`)
  const row = rows[p.i]
  const local = /^ldloc(?:\.s)? (V_\d+)$/.exec(`${row.op} ${row.arg}`)?.[1]
  const checks = {
    wave: () => loads(row, 'bt::onWaveNum'),
    hits: () => row.op === 'ldfld' && /ConsecHits$/.test(fieldOf(row)),
    kills: () => (row.op === 'ldfld' && /NumExecutes$|NumKills$|SkillKills$/.test(fieldOf(row))) || (p.method === 'by::zt' && accumulates(rows, p.i)),
    seconds: () => ['by::Update', 'cl::Update'].includes(p.method) && accumulates(rows, p.i),
    casts: () => p.method === 'cl::bmo' && accumulates(rows, p.i),
    enemies: () => Boolean(local) && storedAfter(rows, local, /List`1<by>::get_Count/),
    strikes: () => loads(row, 'cl/ck::hgc'),
    teleports: () => loads(row, 'by::hdn'),
    distance: () => Boolean(local) && storedAfter(rows, local, /Vector3::get_magnitude/),
  }
  assert.ok(checks[term.per](), `${at}: ${term.perIl} counts ${term.per}`)
}

test('each skill constant is re-read from its cited IL offset', LOCAL, () => {
  const { applies } = readJson(SHARED_FILE)
  const mastery = readJson(MASTERY_FILE)
  const members = readJson(INDEX_FILE).enums.heroId.members
  let count = 0
  for (const [id, skill] of Object.entries(loadSkills())) {
    assert.equal(members.find((m) => m.name === id)?.value, skill.enumValue, `${id}: enumValue`)
    for (const [where, term] of effectTerms(skill)) {
      checkEffectTerm(skill, term, `${id} ${where}`, applies)
      count++
      for (const key of EFFECT_CONSTANTS.filter((k) => term[k])) {
        checkValue(term[key], `${id} ${where}.${key}`)
        count++
      }
    }
    checkDurationScale(skill.timing, `${id} timing`, skill.enumValue)
    count++
    for (const [k, term] of masteryTerms(mastery.mastery[id]).entries()) {
      const at = `${id} mastery${k ? `.also[${k - 1}]` : ''}`
      checkMasteryTerm(term, at, id, skill.enumValue, mastery.applies)
      count++
      for (const key of MASTERY_CONSTANTS.filter((c) => term[c])) {
        checkValue(term[key], `${at}.${key}`)
        count++
      }
    }
  }
  assert.equal(count, 204, `${count} constants re-read`)
})
// The scope of a non-multiplier term: personal when its read starts from this hero (ldarg.0), global from an instance field.
function originOf(rows, i) {
  if (/^call/.test(rows[i].op)) return rows.slice(i - 4, i).some((r) => r.op === 'ldarg.0') ? 'personal' : 'global'
  let k = i
  while (k > 0 && rows[k].op === 'ldfld') k--
  return { 'ldarg.0': 'personal', ldsfld: 'global' }[rows[k].op]
}
// A term of skill-power.json or skill-timing.json, re-read: the read, the constant, the arithmetic up to il.apply, the scope.
function checkPowerTerm(term, at, forms) {
  const read = refOf(term.il.read)
  const { rows } = read
  if (term.loads) assert.ok(loads(rows[read.i], term.loads), `${at}: ${term.il.read} loads ${term.loads}`)
  if (term.calls) assert.ok(calls(rows[read.i], term.calls), `${at}: ${term.il.read} calls ${term.calls}`)
  const k = term.il.k && refOf(term.il.k)
  if (k) checkValue({ il: term.il.k, value: term.value ?? term.perLevel }, at)
  else assert.equal(term.value ?? term.perLevel, 1, `${at}: no constant, so the field itself`)
  for (const [key, inner] of Object.entries(term)) if (inner && typeof inner.il === 'string' && 'value' in inner) checkValue(inner, `${at}.${key}`)
  const apply = refOf(term.il.apply)
  assert.ok(apply.rows === rows && apply.i >= read.i, `${at}: il.apply follows the read`)
  const start = k && k.rows === rows && k.i < read.i && read.i - k.i <= 8 ? k.i : read.i
  const window = rows.slice(start, apply.i + 1)
  let expected = forms[term.form].ops[term.op]
  if ((term.value ?? 0) < 0) expected = expected.map((op) => (op === 'add' ? 'sub' : op))
  assert.deepEqual(window.filter((r) => ARITH.test(r.op)).map((r) => r.op), expected, `${at}: ${term.form} in the IL`)
  assert.equal(window.some((r) => calls(r, 'ci::bby')), term.form.startsWith('round('), `${at}: rounding`)
  if (term.op === 'base') assert.ok(isStore(rows[apply.i]), `${at}: the starting value`)
  if (term.op === 'floor') assert.ok(rows.slice(apply.i + 1, apply.i + 5).some((r) => /^(bge|blt|bgt|ble)/.test(r.op)), `${at}: compared with the floor`)
  if (term.form.includes('min(')) assert.ok(rows.some((r, n) => loads(r, term.loads) && calls(rows[n + 2], 'System.Math::Min')), `${at}: capped with Math.Min`)
  if (term.scaling) assert.ok(window.some((r) => calls(r, 'ci::bfv')) && window.some((r) => loads(r, 'cf::mapPerkBonus')), `${at}: astral scaling`)
  if (term.scope !== 'multiplier') assert.equal(originOf(rows, read.i), term.scope, `${at}: scope from the read`)
}

test('skill power, timing and mastery rules are re-read from their cited IL offsets', LOCAL, () => {
  const power = readJson(POWER_FILE)
  let count = 0
  for (const [section, terms] of powerSections()) {
    for (const term of terms) {
      checkPowerTerm(term, `${section}.${term.id}`, power.forms)
      count++
    }
  }
  assert.equal(count, 84, `${count} terms`)
  const rounding = refOf(power.rounding.il)
  assert.ok(calls(rounding.rows[rounding.i], 'ci::bby') && rounding.rows[rounding.i + 1].op === 'ret', 'cl::blr returns ci::bby of the product')
  const bbpRows = ilOf('ci::bby')
  assert.deepEqual(bbpRows.slice(1, 4).map((r) => r.op), ['ldc.r4', 'rem', 'ldc.r4'], 'ci::bby: x rem 1 compared with 0.5')
  assert.ok(bbpRows.some((r) => calls(r, 'UnityEngine.Mathf::Ceil')) && bbpRows.some((r) => calls(r, 'UnityEngine.Mathf::Floor')), 'ci::bby: ceil or floor')
  // float32: sp and mp are Single; the named doubles are the only double cores
  const { il, doubles } = power.arithmetic
  assert.equal(refOf(il.spSingle).rows[refOf(il.spSingle).i].op, 'conv.r4', 'G + P converted to Single')
  assert.match(ilOf('ci::bcd').header, /^METHOD System\.Single ci::bcd\(\)/, 'ci::bcd returns Single')
  assert.ok(refOf(il.masteryRound).rows[refOf(il.masteryRound).i].arg.includes('ci::bby(System.Single)'), 'mastery round of a Single')
  for (const d of doubles) {
    assert.match(refOf(d.il).rows[refOf(d.il).i].op, /^(ldc\.r8|conv\.r8)$/, `${d.hero}: a double`)
    if (d.round) assert.ok(calls(refOf(d.round).rows[refOf(d.round).i], 'System.Math::Round'), `${d.hero}: Math.Round`)
  }
  // kind core: a double inside the a + b·sp core; kind after: the core widened right after it (the energy forms)
  const R8 = /^(ldc\.r8|conv\.r8)$/
  for (const kind of ['core', 'after']) {
    const heroes = Object.entries(loadSkills()).filter(([id, skill]) => effectTerms(skill).some(([where, t]) => {
      const { rows, i } = refOf(t.il)
      const end = checkSpCore(t, `${id} ${where}`)
      return kind === 'core' ? rows.slice(i, end + 1).some((r) => R8.test(r.op)) : t.formula === 'energy' && R8.test(rows[end + 1].op)
    })).map(([id]) => id)
    assert.deepEqual(heroes.sort(), doubles.filter((d) => d.kind === kind).map((d) => d.hero).sort(), `doubles of kind ${kind}`)
  }
  // mastery rules
  const { rules } = readJson(MASTERY_FILE)
  checkValue(rules.unlockRank, 'unlockRank')
  for (const ref of rules.unlockRank.gates) {
    const gate = refOf(ref)
    assert.ok(near(numericOperand(gate.rows[gate.i]), 2000) && /^blt/.test(gate.rows[gate.i + 1].op), `${ref}: rank below 2000 skips the progress`)
    assert.ok(gate.rows.slice(gate.i, gate.i + 8).some((row) => calls(row, 'cl::bme')), `${ref}: before cl::bme`)
  }
  assert.deepEqual(ilOf('ci::bcc').map(numericOperand).filter((v) => v >= 1000), rules.rankForLevel.values, 'ci::bcc thresholds')
  checkValue(rules.maxLevel, 'maxLevel')
  const reset = refOf(rules.resetOnAscension.il)
  assert.ok(intOperand(reset.rows[reset.i]) === 0 && reset.rows.slice(reset.i, reset.i + 3).some((r) => r.op === 'stfld' && fieldOf(r) === 'cp::skillMasteryLevel'), 'ascension sets the mastery level to 0')
  // uptime symbols
  const { symbols } = power
  for (const key of ['A', 'C']) {
    const sym = refOf(symbols[key].il)
    assert.ok(sym.rows[sym.i].op === 'stfld' && fieldOf(sym.rows[sym.i]) === symbols[key].field, `${key}: cast stores ${symbols[key].field}`)
  }
  const roll = refOf(symbols.p.il)
  assert.ok(calls(roll.rows[roll.i], 'UnityEngine.Random::Range') && intOperand(roll.rows[roll.i - 1]) === 100, 'p: a roll of 0..99 against p%')
  const order = refOf(readJson(TIMING_FILE).uptime.timerOrder.il)
  assert.ok(loads(order.rows[order.i - 1], 'cl::skillActiveTime') && /^ble\.un/.test(order.rows[order.i + 1].op), 'cooldown ticks only once the active time is over')
})

test('the crowd control limit and the immune enemy classes are re-read from ci::bid, by::zs and their readers', LOCAL, () => {
  const { immuneLimit, counters, immuneClasses } = readJson(SHARED_FILE).crowdControl
  for (const key of ['base', 'fontStyle7']) checkValue(immuneLimit[key], key)
  checkValue(immuneLimit.fontStyle7.index, 'fontStyle7.index')
  assert.ok(loads(refOf(immuneLimit.ticket.il).rows[refOf(immuneLimit.ticket.il).i], immuneLimit.ticket.loads), 'ticket level')
  const stored = refOf(immuneLimit.storedBy)
  assert.ok(stored.rows[stored.i].op === 'stfld' && fieldOf(stored.rows[stored.i]) === 'by::immuneLimit' && calls(stored.rows[stored.i - 1], 'ci::bid'), 'by.immuneLimit = ci::bid()')
  for (const [key, entry] of Object.entries(counters).filter(([, e]) => e.counter)) {
    const { rows, i } = refOf(entry.il)
    assert.ok(loads(rows[i], 'by::immuneLimit') && loads(rows[i - 2], entry.counter), `${key}: ${entry.counter} compared with the limit`)
  }
  for (const cls of immuneClasses.classes) {
    checkValue(cls, cls.name)
    assert.ok(loads(refOf(cls.il).rows[refOf(cls.il).i - 1], 'by::enemyClass'), `${cls.name}: compares the enemy class`)
  }
  for (const ref of immuneClasses.skippedBy) assert.ok(calls(refOf(ref).rows[refOf(ref).i], 'by::zs'), `${ref}: calls by::zs`)
})
