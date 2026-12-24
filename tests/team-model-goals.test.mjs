// pipeline/team-model/goals*.json are the hand-written tables of what a team produces per goal (damage,
// gold, energy, exp), of the waves and enemies, of the kill rules, of the map perks, Astral groups and
// placement-slot bonuses, of every account term, and of the fields each goal method reads. The first tests
// check the tables on their own and against the other team-model tables. The last ones re-read the cited
// IL kept in forensics/research/ and skip on machines without those local files.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { skipUnless } from './helpers/env.mjs'
import {
  ACCOUNT_FILES, EVIDENCE, GOALS_FILE, INPUTS_FILE, IL_REF, MAPS_FILE, MAP_DATA, MODEL_DIR, MODEL_FILES, SCOPES, STATUSES, TERM_FILES,
  UPGRADE_MODEL, WAVES_FILE, assertIlBuild, byTerm, checkOp, checkScope, checkSays, checkSource, checkTerm, citedOffsets, ilFileOf, ilOf, ilRefsOf,
  isFiniteNumber, kRefOf, localEvidence, near, objectsOf, otherTable, readJson, refOf, termsOf,
} from './helpers/goals-model.mjs'
import { COMPOSITION, checkClearTest, checkEnemy, checkKillRules, checkLiveMethods, checkNewWaveGates, checkTargetingGuard, checkWaveComposition } from './helpers/goals-checks.mjs'
import { checkAccountCoverage, checkAccountIl, checkAccountTables, checkMapIl, checkMapTables } from './helpers/goals-account-checks.mjs'
import { fieldOf } from './helpers/goals-il.mjs'

const LOCAL = { ...skipUnless(localEvidence, 'requires the local IL dumps, probes and scene data in forensics/') }
const allTerms = () => TERM_FILES.flatMap((file) => [...termsOf(readJson(file), path.basename(file))])

test('every term has scope and evidence', () => {
  const { ops } = readJson(GOALS_FILE)
  const styles = readJson(path.join(MODEL_DIR, 'styles.json'))
  for (const file of MODEL_FILES) {
    const model = readJson(file)
    const name = path.basename(file)
    assert.equal(model.buildGuid, styles.buildGuid, `${name}: buildGuid`)
    assert.ok(Array.isArray(model.notes) && model.notes.length > 0, `${name}: notes`)
    const ids = model.notModelled.map((entry) => entry.id)
    assert.equal(new Set(ids).size, ids.length, `${name}: notModelled ids are unique`)
    for (const entry of model.notModelled) assert.ok(entry.id && entry.reason?.length > 20, `${name}: notModelled ${entry.id}`)
  }
  // the account levels are itemized in goals-account-*.json, not left out
  assert.ok(!readJson(GOALS_FILE).notModelled.some((entry) => entry.id === 'accountLevelConstants'), 'accountLevelConstants')
  const terms = allTerms()
  for (const { node, where } of terms) {
    assert.ok(SCOPES.includes(node.scope), `${where}: scope ${node.scope}`)
    assert.ok(ops[node.op], `${where}: op ${node.op}`)
    assert.ok(isFiniteNumber(node.value) || (typeof node.formula === 'string' && node.formula.length > 3), `${where}: value or formula`)
    assert.match(node.evidence ?? '', EVIDENCE, `${where}: evidence names Type::method IL_xxxx`)
    assert.ok(STATUSES.includes(node.status), `${where}: status ${node.status}`)
    if (node.status !== 'verified') assert.ok(node.reason?.length > 30, `${where}: reason for ${node.status}`)
    for (const ref of ilRefsOf(node)) assert.match(ref, IL_REF, `${where}: il ${ref}`)
    if (node.status !== 'verified') continue
    // a constant names the instruction that holds it; the op and the scope name theirs
    if (isFiniteNumber(node.value)) assert.ok(kRefOf(node), `${where}: il.k holds ${node.value}`)
    if (node.op !== 'rule') assert.ok(node.il?.op, `${where}: il.op`)
    assert.ok(node.il?.scope || node.loads, `${where}: il.scope or loads gives the scope`)
    for (const say of node.says ?? []) assert.ok((node.formula ?? '').includes(say.text), `${where}: says "${say.text}" quotes the formula`)
  }
  assert.ok(terms.length >= 220, `${terms.length} terms`)
})

test('exp is paid only on new waves; gold also on replayed waves', () => {
  const { gold, energy, exp, killRules } = readJson(GOALS_FILE)
  assert.equal(exp.gate.newWaveOnly, true)
  assert.equal(exp.gate.requiresKiller, true)
  assert.equal(energy.gate.newWaveOnly, true)
  assert.equal(gold.gate.newWaveOnly, false)
  assert.equal(exp.trainer.gate.newWaveOnly, false)
  assert.equal(exp.trainer.gate.requiresKiller, false)
  for (const gate of [gold.gate, energy.gate, exp.gate, exp.trainer.gate]) assert.equal(gate.status, 'verified')
  // a new-wave gate reads the run's highest wave; the kill energy terms are paid on every kill
  for (const gate of [energy.gate, exp.gate]) assert.equal(gate.loads, 'bt::statCurrRunHighestWave')
  const perKill = byTerm(energy.perKill)
  for (const id of ['arbalestTag', 'captainAura', 'mimicEnergy', 'powerMage']) {
    assert.equal(perKill[id].newWaveOnly, false, `${id}: on every kill`)
    assert.ok(perKill[id].il.site && !/new wave/.test(perKill[id].formula), `${id}: its site, no new-wave condition`)
  }
  assert.deepEqual(energy.perKill.filter((t) => 'newWaveOnly' in t).map((t) => t.term).sort(), ['arbalestTag', 'captainAura', 'mimicEnergy', 'powerMage'])
  // the run's highest wave goes back to 0 at prestige only; a defeat replays waves that pay no exp or energy
  assert.equal(exp.gate.runHighestWave.resetAt, 'prestige')
  assert.equal(exp.gate.runHighestWave.keptOnDefeat, true)
  assert.equal(killRules.noKiller.paysKillExp, false)
  assert.equal(killRules.noKiller.paysGold, true)
})

test('wave composition per k = 1..9 and boss wave matches bz::baj', () => {
  const { waveComposition } = readJson(WAVES_FILE)
  const hp = Object.fromEntries(waveComposition.hpMultipliers.map((t) => [t.term, t.value ?? t.factor]))
  assert.deepEqual([hp.tier1, hp.tier2, hp.tier3, hp.boss, hp.golden], [1, 1.5, 2, 7.5, 1.1])
  const terms = byTerm(waveComposition.terms)
  for (const [k, expected] of Object.entries(COMPOSITION)) {
    const row = waveComposition.perK[k]
    assert.deepEqual([row.tier1, row.tier2, row.tier3, row.boss, row.enemies, row.hpUnits], expected, `k = ${k}`)
    assert.equal(row.tier1 + row.tier2 + row.tier3 + row.boss, row.enemies, `k = ${k}: enemies`)
    assert.ok(near(row.tier1 * hp.tier1 + row.tier2 * hp.tier2 + row.tier3 * hp.tier3 + row.boss * hp.boss, row.hpUnits), `k = ${k}: HP units`)
    // the guards: one spawn per "k >= n" entry (every one on k = 0)
    const kv = Number(k)
    const count = (guards) => guards.filter((n) => kv === 0 || kv >= n).length
    assert.deepEqual([terms.tier1Count.value, count(terms.tier2Guards.kAtLeast), count(terms.tier3Guards.kAtLeast)], [row.tier1, row.tier2, row.tier3], `k = ${k}: from the guards`)
  }
  assert.deepEqual(waveComposition.perSet, { enemies: 151, hpUnits: 189.5 })
  assert.equal(waveComposition.baseEnemyHp.source, 'upgrade-model.json formulas.enemyHp')
  // the timed bosses are not part of any wave
  for (const key of ['goldBoss', 'energyBoss', 'expBoss']) assert.equal(waveComposition.notInWaves.includes(key), true, key)
})

test('clear test: 0.1 × teamDps against the wave HP, no boss-wave factor', () => {
  const { clearTest } = readJson(GOALS_FILE).damage
  const terms = byTerm(clearTest.terms)
  assert.deepEqual(Object.keys(terms).sort(), ['clearFactor', 'compare', 'firstWave', 'teamDps', 'zeroDps'])
  assert.equal(terms.clearFactor.value, 0.1)
  assert.equal(terms.compare.compare, '>')
  assert.equal(terms.teamDps.calls, 'cl::bkq')
  // the DPS a team needs per base HP: 1 / 0.1, on the boss wave as on any other wave
  assert.ok(near(1 / terms.clearFactor.value, clearTest.bossWaveDpsPerHp))
  assert.equal(clearTest.bossWaveDpsPerHp, 10)
  assert.match(clearTest.formula, /^0\.1 × teamDps ≥ baseEnemyHp/)
  assert.equal(clearTest.baseEnemyHp.source, 'upgrade-model.json formulas.enemyHp')
  assert.equal(terms.firstWave.status, 'modelChoice')
  // the game goes on at 0 DPS (cf::bbd IL_1005-IL_1011); the model counts such a team as not passing
  assert.equal(terms.zeroDps.status, 'modelChoice')
  assert.ok(readJson(UPGRADE_MODEL).formulas.enemyHp.startHp > 0, 'upgrade-model.json formulas.enemyHp')
})

test('crit damage starts at 2, 3 and 3 and grows 5 % per chance point above 100', () => {
  const terms = byTerm(readJson(GOALS_FILE).damage.perHero)
  assert.deepEqual(['critDamageBase', 'superCritDamageBase', 'ultraCritDamageBase'].map((t) => [terms[t].value, terms[t].il.k]), [[2, 'cl::bla IL_0000'], [3, 'cl::ble IL_0000'], [3, 'cl::bli IL_0000']])
  assert.deepEqual(['critOverflow', 'superCritOverflow', 'ultraCritOverflow'].map((t) => [terms[t].value, terms[t].il.k]), [[0.05, 'cl::bla IL_00FE'], [0.05, 'cl::ble IL_0263'], [0.05, 'cl::bli IL_0173']])
  for (const method of ['cl::bla', 'cl::ble', 'cl::bli']) assert.ok(terms.critDamage.formula.includes(method), `critDamage names ${method}`)
  assert.match(terms.critExpectation.formula, /C, S, U, D = bla, ble, bli, blm/)
})

test('kill rules: last hit, source hero, no exp for spells and mines, support heroes deal no damage', () => {
  const goals = readJson(GOALS_FILE)
  const { killRules } = goals
  assert.equal(killRules.lastHit.killer, 'lastHit')
  assert.deepEqual(killRules.sourceHero.sources.sort(), ['bleed', 'skill', 'splash'])
  assert.deepEqual(killRules.noKiller.sources.sort(), ['landMine', 'spell'])
  assert.equal(killRules.supportHeroes.damage, 0)
  assert.equal(killRules.expCredit.pool, 'heroType')
  assert.equal(killRules.trainer.paysEveryActiveHero, true)
  assert.equal(killRules.sourceHero.il.skill.length, 6, 'every live skill hit')
  assert.match(killRules.noKiller.rule, /by::bah/)
  // personalVsTeam: every verified term of a goal, split by its scope (personal, or team / account / enemy)
  for (const goal of ['gold', 'exp', 'energy', 'damage']) {
    const split = killRules.personalVsTeam[goal]
    const terms = [...termsOf({ ...goals[goal], modelChoices: [] }, goal)].map((t) => t.node).filter((t) => t.status === 'verified')
    assert.deepEqual([...split.personal].sort(), terms.filter((t) => t.scope === 'personal').map((t) => t.term).sort(), `${goal}: personal`)
    assert.deepEqual([...split.team].sort(), terms.filter((t) => t.scope !== 'personal').map((t) => t.term).sort(), `${goal}: team`)
  }
  for (const key of ['lastHit', 'sourceHero', 'noKiller', 'supportHeroes', 'expCredit', 'trainer']) {
    assert.equal(killRules[key].status, 'verified', key)
    assert.match(killRules[key].evidence, EVIDENCE, key)
  }
})

test('enemy constants: spawn interval, walk speeds, game speed, projectile, targeting and lanes', () => {
  const { enemy } = readJson(WAVES_FILE)
  const spawn = byTerm(enemy.spawn)
  assert.deepEqual([spawn.intervalUpToWave10.value, spawn.intervalUpToWave20.value, spawn.intervalFromWave21.value], [1, 0.9, 0.8])
  assert.deepEqual([spawn.firstDelay.value, spawn.extraBossFactor.value], [0.1, 0.92])
  const walk = byTerm(enemy.walk)
  assert.deepEqual([walk.normal.value, walk.goldEnergyBoss.value, walk.trainer.value], [3, 2.5, 2])
  assert.deepEqual(walk.normal.enemyClasses, ['normal', 'boss', 'supremeShadow'])
  assert.deepEqual(walk.goldEnergyBoss.enemyClasses, ['goldBoss', 'energyBoss'])
  assert.ok(walk.trainer.enemyClasses.includes('expBoss'))
  assert.deepEqual(enemy.gameSpeedEffect.steps.map((s) => [s.value, s.atMost]), [[1, 5], [0.8, 7], [0.6, 10], [0.4, 15], [0.25, null]])
  const projectile = byTerm(enemy.projectile)
  assert.equal(projectile.speed.value, 15)
  assert.match(projectile.speed.formula, /timeToTarget = distance \/ 15 × e, with e = gameSpeedEffect when it is below 1/)
  assert.match(byTerm(enemy.targeting).priority.priorities[0].text, /smallest distanceToTower/)
  assert.deepEqual(Object.keys(byTerm(enemy.targeting).priority.priorities), ['0', '1', '2', '3'])
  const mapData = readJson(MAP_DATA).maps
  assert.deepEqual(enemy.lanes.paths.map((p) => [p.key, p.paths]), mapData.map((m) => [m.key, m.paths.length]))
  assert.deepEqual(readJson(MAPS_FILE).mapPerks.maps.map((m) => m.key), mapData.map((m) => m.key))
  assert.equal(enemy.lanes.rule.term, 'randomPath')
  // the overkill guard: the heroes cl::bmn exempts while their skill is ready, the futureHp lifecycle,
  // the wind-up floor and the aura timer
  const targeting = byTerm(enemy.targeting)
  assert.deepEqual(targeting.skillReady.heroes.map((h) => h.hero).sort(), [
    'apprentice', 'arbalest', 'archer', 'ballista', 'battlemage', 'captain', 'druid', 'elementalist', 'hunter', 'necromancer', 'rogue',
    'skymage', 'sorcerer', 'sovereign', 'spelldancer', 'templar', 'titan', 'veteran', 'warlock', 'witch', 'wizard',
  ])
  assert.match(targeting.overkillGuard.formula, /currHp > 0, futureHp > 0 and it is spawned/)
  assert.deepEqual(enemy.futureHp.map((t) => t.term), ['futureHpSpawn', 'futureHpFire', 'futureHpHit', 'futureHpFrame', 'futureHpReset'])
  assert.equal(byTerm(enemy.futureHp).futureHpReset.value, 1)
  assert.deepEqual([projectile.windUp.floor.value, byTerm(enemy.auras).auraRefresh.value], [1, 0.1])
  const leaks = Object.fromEntries(enemy.leaks.livesLost.map((t) => [t.term, t.value]))
  assert.deepEqual(leaks, { normal: 1, boss: 5, goldBoss: 2, energyBoss: 3, supremeShadow: 2, pvpBoss: 0, other: 25 })
})

test('bosses outside the waves are info lines with real-time cooldowns', () => {
  const { bosses } = readJson(GOALS_FILE).info
  assert.deepEqual(Object.keys(bosses).sort(), ['energyBoss', 'expBoss', 'goldBoss'])
  const base = (boss, term) => byTerm(bosses[boss].terms)[term].value
  assert.deepEqual(['goldBoss', 'energyBoss', 'expBoss'].map((b) => base(b, 'count')), [5, 3, 1])
  assert.deepEqual(['goldBoss', 'energyBoss', 'expBoss'].map((b) => base(b, 'cooldown')), [1200, 3600, 9000])
  assert.deepEqual(['goldBoss', 'energyBoss', 'expBoss'].map((b) => base(b, 'reward')), [50, 50, 250])
  for (const boss of Object.values(bosses)) {
    assert.equal(boss.inWaveYield, false)
    assert.equal(boss.clock, 'realTime')
  }
})

test('modelling choices are marked and explained', () => {
  const choices = TERM_FILES.flatMap((file) => [...objectsOf(readJson(file), path.basename(file), (node) => node.status === 'modelChoice')]).map(({ node }) => node.term ?? node.id)
  assert.deepEqual(choices.sort(), ['auraCoverage', 'firstWave', 'killShare', 'killShareRace', 'laneCoverage', 'memberOrder', 'pushMetric', 'shieldAtUnknownWave', 'zeroDps'])
  // the shield pair: the distribution is verified, the average at an unknown block is the choice
  const goals = readJson(GOALS_FILE)
  const rotation = byTerm(goals.damage.perTarget).shieldRotation
  assert.equal(rotation.status, 'verified')
  assert.match(rotation.formula, /each of the 6 ordered \(strong, weak\) pairs has probability 1\/6/)
  const { shieldAtUnknownWave } = byTerm(goals.damage.modelChoices)
  assert.match(shieldAtUnknownWave.formula, /the save's pair \(strongDmgType, weakDmgType\)/)
  assert.match(shieldAtUnknownWave.formula, /average/)
})

test('terms owned by another table cite the same IL as that table', () => {
  let count = 0
  for (const file of TERM_FILES) {
    for (const { node, where } of objectsOf(readJson(file), path.basename(file), (n) => typeof n.source === 'string')) {
      if (typeof node.term === 'string') checkSource(node, where)
      else {
        let entry = otherTable(node.source.split(' ')[0])
        for (const key of node.source.split(' ')[1].split('.')) entry = entry?.[key]
        assert.ok(entry, `${where}: ${node.source}`)
      }
      count++
    }
  }
  assert.ok(count >= 45, `${count} terms with a source`)
  // every table a goals table names exists
  for (const file of [...TERM_FILES, ...ACCOUNT_FILES]) {
    for (const name of new Set(fs.readFileSync(file, 'utf8').match(/\b[\w-]+\.json\b/g))) {
      assert.ok([MODEL_DIR, path.dirname(UPGRADE_MODEL), path.dirname(MAP_DATA)].some((dir) => fs.existsSync(path.join(dir, name))), `${path.basename(file)} names ${name}`)
    }
  }
})

test('map perks: 56 perks on 7 maps, value round((base + stat·L)·bonus), Astral groups and placement bonuses', () => {
  const { mapPerks, placementBonuses } = readJson(MAPS_FILE)
  assert.equal(mapPerks.maps.length, 7)
  assert.equal(mapPerks.perks.length, 56)
  assert.deepEqual(mapPerks.perks.map((p) => p.enumIndex).sort((a, b) => a - b), Array.from({ length: 56 }, (_, i) => i))
  const rules = byTerm(mapPerks.rules)
  assert.equal(rules.value.formula, 'round((baseAmt + statAmt × L) × mapPerkBonus)')
  assert.equal(rules.locked.value, 0)
  assert.equal(rules.mapPerkBonus.source, 'aggregation.json astralScaling.mapPerkBonus')
  const fixed = Object.fromEntries(mapPerks.maps.flatMap((m) => m.fixed.map((t) => [`${m.key}.${t.term}`, t.value])))
  assert.deepEqual(fixed, { 'snowFort.attackSpeed': 0.8, 'barrenDesert.killGold': 0.65, 'hauntedCemetery.killExp': 0.65, 'lavaDungeon.killExp': 0.5, 'sunnyFarm.damage': 0.5 })
  assert.equal(mapPerks.astral.activeGroup.status, 'verified')
  assert.deepEqual(mapPerks.astral.groups.map((g) => [g.group, g.penalty.op, g.penalty.value]), [
    ['damage', 'mul', 0.25], ['gold', 'mul', 0.25], ['exp', 'mul', 0.0001], ['energy', 'mul', 0.0001], ['boss', 'mul', 9.999999747378752e-5], ['skills', 'div', 4], ['misc', 'mul', 0.25],
  ])
  const placement = byTerm(placementBonuses.rules)
  assert.equal(placement.waveGate.value, 25000)
  assert.equal(placement.maxSlotsPerBonus.value, 3)
  assert.equal(placement.value.formula, 'statAmt × level of the bonus on this map')
  assert.deepEqual(placementBonuses.bonuses.map((b) => b.enumIndex), Array.from({ length: 10 }, (_, i) => i + 1))
  const amounts = Object.fromEntries(placementBonuses.bonuses.map((b) => [b.bonus, [b.cell.statAmt, b.cell.maxLevel]]))
  assert.deepEqual([amounts.damage, amounts.killGold, amounts.killExpPct], [[25, 99], [25, 99], [2, 10]])
  checkMapTables()
})

test('account terms: one entry per save read, linked to upgrade-model.json, covering the scan', () => {
  checkAccountTables()
  checkAccountCoverage()
})

// ---- checks against the local IL dumps, probes and scene data (forensics/, not in git) ----

test('the IL dumps are of the build the model was read from', LOCAL, () => assertIlBuild())

test('every cited method is a live clone and every cited offset exists', LOCAL, () => {
  let offsets = 0
  const cited = new Set()
  for (const file of MODEL_FILES) {
    for (const { method, off } of citedOffsets(fs.readFileSync(file, 'utf8'))) {
      cited.add(method)
      assert.ok(fs.existsSync(ilFileOf(method)), `${method}: IL dump`)
      assert.ok(ilOf(method).some((row) => row.off === off), `${path.basename(file)}: ${method} has no IL_${off}`)
      offsets++
    }
  }
  checkLiveMethods(cited)
  assert.ok(cited.size >= 100, `${cited.size} cited methods`)
  assert.ok(offsets >= 2000, `${offsets} cited offsets`)
})

test('each term is re-read: constant, load or call, op instruction, scope field and says', LOCAL, () => {
  let count = 0
  for (const { node, where } of allTerms()) {
    if (node.il === undefined) continue
    for (const ref of ilRefsOf(node)) refOf(ref)
    if (node.status !== 'verified') continue
    checkTerm(node, where)
    checkOp(node, where)
    checkScope(node, where)
    checkSays(node, where)
    count++
  }
  // the says of the arithmetic and roll rules
  const goals = readJson(GOALS_FILE)
  for (const [key, node] of [...Object.entries(goals.arithmetic), ['procRoll', goals.procRoll]]) checkSays(node, key)
  assert.ok(count >= 215, `${count} terms re-read`)
})

test('the new-wave gates are re-read from by::zt and cf::bbd', LOCAL, () => checkNewWaveGates())

test('wave composition, spawn timing and HP factors are re-read from bz::baj and by::zm', LOCAL, () => checkWaveComposition())

test('the clear test is re-read from bt::yp', LOCAL, () => checkClearTest())

test('crit damage bases and overflow are the first constant and the "> 100" branch of bkc, bkg and bkk', LOCAL, () => {
  const terms = byTerm(readJson(GOALS_FILE).damage.perHero)
  for (const id of ['critDamageBase', 'superCritDamageBase', 'ultraCritDamageBase']) {
    const k = refOf(terms[id].il.k)
    assert.ok(k.i === 0 && k.row.op === 'ldc.r8' && ilOf(k.method)[0] === k.row, `${id}: the first instruction of ${k.method}`)
  }
  for (const id of ['critOverflow', 'superCritOverflow', 'ultraCritOverflow']) {
    const k = refOf(terms[id].il.k)
    const above = terms[id].says.find((s) => s.value === 100)
    assert.ok(refOf(above.il).i < k.i && k.i - refOf(above.il).i <= 12, `${id}: inside the "> 100" block`)
  }
})

test('kill rules are re-read from by::zt, go::Update, hg::useSpell, by::Update and cl::bmd', LOCAL, () => checkKillRules())

test('enemy speeds, leak costs, game speed, targeting and lanes are re-read', LOCAL, () => checkEnemy())

test('the overkill guard, its hero set, the futureHp lifecycle, the wind-up floor and the aura timer are re-read', LOCAL, () => checkTargetingGuard())

test('every map perk, Astral group and placement bonus reader is re-read, and every live reader is cited', LOCAL, () => checkMapIl())

test('account terms are re-read from the IL of each goal method', LOCAL, () => checkAccountIl())

// The fields a method loads, by the class that declares them.
// hu is the obfuscated event / Remote Config class of the reviewed build (v17.1); the generator in forensics uses the same table
const BUCKETS = { bt: 'save', cq: 'team', cl: 'hero', cp: 'hero', by: 'enemy', cf: 'runtime', hu: 'event' }
function fieldsRead(method) {
  const out = {}
  for (const row of ilOf(method)) {
    if (!/^ld(s)?fld$/.test(row.op)) continue
    const field = fieldOf(row)
    const [type, name] = field.split('::')
    if (name === 'Instance' || /[<>`]/.test(field)) continue
    ;(out[BUCKETS[type] ?? 'other'] ??= new Set()).add(field)
  }
  return Object.fromEntries(Object.entries(out).map(([k, v]) => [k, [...v].sort()]))
}

test('goals-inputs lists every field each goal method reads', LOCAL, () => {
  const { methods } = readJson(INPUTS_FILE)
  assert.ok(Object.keys(methods).length >= 40, 'methods')
  const aggregates = new Set()
  for (const name of Object.keys(otherTable('styles.json').aggregateFields)) aggregates.add(`cq::${name}`)
  for (const entry of Object.values(otherTable('aggregation.json').effects)) for (const f of Object.values(entry.aggregateField)) if (f) aggregates.add(f.replace('.', '::'))
  for (const table of ['rankAttributes', 'ascension']) for (const entry of Object.values(otherTable('hero-attributes.json')[table])) if (entry.aggregateField) aggregates.add(entry.aggregateField.replace('.', '::'))
  // kill exp and wave energy do not read the wave number; kill gold takes it as the argument of cf::bbh
  for (const method of ['ci::bfc', 'ci::bfd', 'ci::bfe', 'by::bac', 'ci::bfw', 'ci::bgb', 'ci::bgl']) assert.ok(!methods[method].reads.save?.includes('bt::onWaveNum'), `${method}: no wave term`)
  assert.equal(ilOf('cf::bbh')[0].op, 'ldarg.1', 'cf::bbh starts from its wave argument')
  for (const [method, entry] of Object.entries(methods)) {
    assert.deepEqual(entry.reads, fieldsRead(method), `${method}: fields read`)
    for (const field of entry.reads.team ?? []) {
      if (/^cq::(prefab|listActiveHeroes)/.test(field)) continue
      assert.ok(aggregates.has(field), `${method}: ${field} is an aggregate of the other tables`)
    }
  }
})
