// pipeline/upgrade-model.json is the hand-written table of the modelled upgrades: save field,
// effect and per-level constant, unlock gates and ban caps, the ban rules of the account,
// cost rule constants and the formula constants. The first tests check the table on its own
// and pin the values the advisor depends on most. The last ones re-read the cited IL and the
// scene data kept in forensics/research/ and skip on machines without those local files.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { ROOT, skipUnless } from './helpers/env.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const MODEL_FILE = path.join(ROOT, 'pipeline', 'upgrade-model.json')
const RESEARCH_DIR = path.join(ROOT, 'forensics', 'research', '2026-10-27-save-economy')
const IL_DIR = path.join(RESEARCH_DIR, 'il')
const CELLS_FILE = path.join(RESEARCH_DIR, 'upgrade-cells.json')
const REGISTRY_FILE = path.join(RESEARCH_DIR, 'hs-registry.json')
const PREREQ_FILE = path.join(RESEARCH_DIR, 'tech-prerequisites.json')
const localEvidence = [IL_DIR, CELLS_FILE, REGISTRY_FILE, PREREQ_FILE].every((file) => fs.existsSync(file))
const LOCAL = { ...skipUnless(localEvidence, 'requires the local IL dumps and scene data in forensics/research') }

const TREES = ['research', 'prestige', 'tech', 'supremeTech', 'tournament', 'weekly', 'ultimus', 'gems', 'mastery']
const CELL_ROLES = {
  research: 'researchCell', prestige: 'prestigeCell', tech: 'techCell', supremeTech: 'techCell',
  tournament: 'tournamentCell', weekly: 'weeklyCell', ultimus: 'ultimusCell', gems: 'gemsCell', mastery: 'masteryCell',
}
const CURRENCIES = [
  'gold', 'energy', 'gems', 'prestigePoints', 'tech', 'techSupreme', 'tournamentPoints', 'tickets',
  'tokensBlue', 'tokensRed', 'tokensGreen', 'tokensSupreme', 'masteryPoints',
]
const EFFECTS = ['damage', 'damageTriangular', 'gold', 'goldTriangular', 'hpScale', 'hpSkip', 'levelCost', 'flatHp']
const GATE_KINDS = ['minWave', 'flag', 'prereq', 'waveByLevel', 'heroRank', 'banCap', 'all']
const RULE_OPS = ['gt', 'gte', 'lt', 'lte', 'eq', 'infinite']
const EVIDENCE = /\w+::\w+ IL_[0-9A-F]{4}/
const IL_REF = /^[\w.]+::[\w.]+ IL_[0-9A-F]{4}(, [\w.]+::[\w.]+ IL_[0-9A-F]{4})*$/
const EFFECT_PARAM = { hpScale: 'bhc', levelCost: 'bhd', hpSkip: 'skipChance', flatHp: 'flatHp' }

// Obfuscated names of the reviewed build that the IL checks look for (they change with every build).
const BUILD_NAMES = {
  registry: 'hw hv', // the upgrade-type registry: ldfld <type> <class>::<field>
  cellLevelFields: ['currLevel', 'hxm', 'hxo'].join('|'), // the field a cell read method stores the level in
  heroRankSum: 'ci::bdt()',
  killExpFlat: 'ci::bfc(',
  bigDoubleIsInfinite: 'BigDouble::cev(',
  maxHeroRank: 'ci::bds()',
  hpMethod: 'cf::bbd',
  accountCheck: 'hs::bzv',
  accountBan: 'hs::cad',
  helpers: { 'ci::bhx': 'bhc', 'ci::bhy': 'bhd', 'ci::bie': 'skipChance', 'ci::ber': 'flatHp' },
}

// Terms of the HP growth factor (bhc), the hero level cost factor (bhd), the skip chance and the spawn
// HP factor (BUILD_NAMES.helpers names their methods), field by field as the methods read them.
const HELPER_TERMS = {
  bhc: ['masteryEnemyHpScaleReduction', 'ultimusEnemyHpScaleReduction', 'runeMasterEnemyHpScaling'],
  bhd: ['ticketHeroLevelCost', 'runeHeroLevelCost', 'ultimusHeroLevelCostReduction', 'masteryHeroLevelCost'],
  skipChance: ['tournEnemyHpSkipChance', 'runeEnemyHpSkipChance', 'fontColorChallengeCompleted[18]'],
  flatHp: ['researchEnemyHp', 'techEnemyHp', 'runeEnemyHp', 'wavePerkEnemyHp', 'lbIconGems3'],
}
const RUN_SCOPED = ['wavePerkEnemyHp']

const range = (prefix, from, to) => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`)
const REQUIRED_IDS = [
  'mastery.enemyHpScaling', 'ultimus.enemyHpScaling', 'tournament.enemyHpSkip',
  'weekly.heroLevelCost', 'ultimus.heroLevelCost', 'mastery.heroLevelCost',
  ...range('research.damage', 1, 7), ...range('prestige.damage', 1, 7),
  'tech.damage1', 'tech.damage2', 'supremeTech.damage3', 'tournament.damage1', 'tournament.damage2',
  ...range('weekly.damage', 1, 3), 'ultimus.damage1', 'ultimus.damage2',
  'gems.damage', 'gems.damageProgressive', 'mastery.damage', 'research.enemyHp', 'tech.enemyHp',
]
// Gold upgrades of the modelled trees that cf::bay multiplies.
const BAY_GOLD_IDS = [
  ...range('research.gold', 1, 6), ...range('prestige.gold', 1, 8), 'tech.gold1', 'tech.gold2',
  'supremeTech.gold3', 'tournament.gold1', 'tournament.gold2', ...range('weekly.gold', 1, 3),
  'ultimus.gold1', 'ultimus.gold2', 'gems.gold', 'gems.goldProgressive', 'mastery.gold',
]

const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const near = (a, b) => Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b))
const at = (obj, dotted) => dotted.split('.').reduce((o, key) => o[key], obj)

// Every leaf condition of a gate, with an `all` node flattened.
function gateLeaves(condition) {
  if (condition === null || condition === 'unknown') return []
  return condition.kind === 'all' ? condition.conditions.flatMap(gateLeaves) : [condition]
}

// Every leaf of a ban rule condition, including the `and` attached to a leaf.
function ruleLeaves(condition) {
  if (condition.all) return condition.all.flatMap(ruleLeaves)
  if (condition.any) return condition.any.flatMap(ruleLeaves)
  return [condition, ...(condition.and ? ruleLeaves(condition.and) : [])]
}

function checkGateCondition(condition, where) {
  assert.ok(condition && typeof condition === 'object', `${where}: gate condition must be an object`)
  assert.ok(GATE_KINDS.includes(condition.kind), `${where}: unknown gate kind ${condition.kind}`)
  if (condition.kind === 'all') {
    assert.ok(Array.isArray(condition.conditions) && condition.conditions.length > 1, `${where}: all needs 2+ conditions`)
    condition.conditions.forEach((inner) => checkGateCondition(inner, where))
    return
  }
  assert.match(condition.evidence ?? '', EVIDENCE, `${where}: ${condition.kind} gate needs class::method IL_xxxx`)
  assert.match(condition.il ?? '', IL_REF, `${where}: ${condition.kind} gate needs il`)
  const numbers = {
    minWave: ['wave'], prereq: ['minLevel', 'slot'], waveByLevel: ['base', 'perLevel'], heroRank: ['minRank'], banCap: ['banAtLevel'],
  }[condition.kind] ?? []
  for (const key of numbers) assert.ok(isFiniteNumber(condition[key]), `${where}: ${condition.kind}.${key} must be a number`)
  if (['flag', 'prereq'].includes(condition.kind)) assert.ok(condition.saveField, `${where}: ${condition.kind} needs saveField`)
  for (const term of condition.when ?? []) {
    assert.ok(term.saveField && isFiniteNumber(term.below), `${where}: banCap.when terms are { saveField, below }`)
    assert.match(term.il ?? '', IL_REF, `${where}: banCap.when terms need il`)
  }
}

test('every upgrade names a known tree, effect and a non-empty evidence', () => {
  const model = readJson(MODEL_FILE)
  assert.ok(model.upgrades.length >= 50)
  for (const upgrade of model.upgrades) {
    assert.ok(TREES.includes(upgrade.tree), `${upgrade.id}: tree ${upgrade.tree}`)
    assert.ok(upgrade.id.startsWith(`${upgrade.tree}.`), `${upgrade.id}: id must start with its tree`)
    assert.ok(EFFECTS.includes(upgrade.effect), `${upgrade.id}: effect ${upgrade.effect}`)
    assert.ok(typeof upgrade.cell === 'string' && upgrade.cell.length > 0, `${upgrade.id}: cell`)
    assert.ok(typeof upgrade.saveField === 'string' && upgrade.saveField.length > 0, `${upgrade.id}: saveField`)
    assert.ok(isFiniteNumber(upgrade.perLevel) && upgrade.perLevel > 0, `${upgrade.id}: perLevel`)
    assert.match(upgrade.evidence, /read \w+::\w+ IL_[0-9A-F]{4}/, `${upgrade.id}: read evidence`)
    assert.match(upgrade.evidence, /buy \w+::\w+ IL_[0-9A-F]{4}/, `${upgrade.id}: buy evidence`)
    assert.match(upgrade.evidence, /effect \w+::\w+ IL_[0-9A-F]{4} k IL_[0-9A-F]{4}/, `${upgrade.id}: effect evidence`)
    assert.ok('gate' in upgrade && 'extra' in upgrade.gate, `${upgrade.id}: gate.extra`)
    if (upgrade.statAmtException !== undefined) assert.match(upgrade.statAmtException, EVIDENCE, upgrade.id)
  }
})

test('every tree names a known currency (or tokenColor) and cost rule', () => {
  const model = readJson(MODEL_FILE)
  assert.deepEqual(Object.keys(model.trees).sort(), [...TREES].sort())
  for (const [treeId, tree] of Object.entries(model.trees)) {
    assert.equal(tree.cellRole, CELL_ROLES[treeId], `${treeId}: cellRole`)
    assert.ok(CURRENCIES.includes(tree.currency) || tree.currency === 'tokenColor', `${treeId}: currency ${tree.currency}`)
    assert.equal(tree.costRule, treeId, `${treeId}: cost rule id is the tree id`)
    assert.match(tree.evidence, EVIDENCE, `${treeId}: evidence`)
    assert.match(tree.costParams?.evidence ?? '', EVIDENCE, `${treeId}: costParams.evidence`)
  }
  const byColor = model.trees.ultimus.tokenColorCurrencies
  assert.deepEqual(byColor, { 0: 'tokensBlue', 1: 'tokensRed', 2: 'tokensGreen', 3: 'tokensSupreme' })
  for (const upgrade of model.upgrades) assert.ok(model.trees[upgrade.tree], `${upgrade.id}: tree is listed`)
})

test('prestige threshold factors stack by multiplication', () => {
  const prestige = readJson(MODEL_FILE).trees.prestige.costParams
  assert.match(prestige.stacking, /^multiply/)
  let factor = 1
  const cumulative = prestige.thresholds.map(({ fractionOfMax, factor: f }) => ({ fromFractionOfMax: fractionOfMax, factor: (factor *= f) }))
  assert.deepEqual(prestige.cumulativeFactors, cumulative)
  assert.deepEqual(cumulative.map((c) => c.factor), [3, 24])
})

test('currencies and stored rates follow the save field kinds', () => {
  const model = readJson(MODEL_FILE)
  assert.deepEqual(Object.keys(model.currencies).sort(), [...CURRENCIES].sort())
  for (const [id, currency] of Object.entries(model.currencies)) {
    assert.ok(['big', 'double', 'int'].includes(currency.kind), `${id}: kind`)
    assert.equal(currency.kind === 'big', currency.saveField.endsWith('_big'), `${id}: big fields end with _big`)
    assert.ok(typeof currency.icon === 'string' && currency.icon.length > 0, `${id}: icon`)
    const hasRate = ['gold', 'energy'].includes(id)
    assert.equal(currency.rateField !== null, hasRate, `${id}: rateField`)
    assert.equal(currency.bestRateField !== null, hasRate, `${id}: bestRateField`)
  }
  assert.equal(model.currencies.energy.saveField, 'resEnergy_double')
  assert.equal(model.currencies.energy.kind, 'double')
  assert.deepEqual(Object.keys(model.rates).sort(), ['energy', 'exp', 'gold', 'waves'])
  assert.equal(model.rates.gold.current, model.currencies.gold.rateField)
  assert.equal(model.rates.energy.best, model.currencies.energy.bestRateField)
  assert.equal(model.rates.waves.best, null)
})

test('upgrade ids and save fields are unique', () => {
  const model = readJson(MODEL_FILE)
  const ids = model.upgrades.map((upgrade) => upgrade.id)
  const fields = model.upgrades.map((upgrade) => upgrade.saveField)
  assert.equal(new Set(ids).size, ids.length)
  assert.equal(new Set(fields).size, fields.length)
})

test('enemyHp bands ascend and end with an open band', () => {
  const { enemyHp } = readJson(MODEL_FILE).formulas
  const bands = enemyHp.bands
  assert.equal(bands.at(-1)[0], null)
  const limits = bands.slice(0, -1).map(([limit]) => limit)
  limits.forEach((limit, i) => assert.ok(isFiniteNumber(limit) && (i === 0 || limit > limits[i - 1])))
  bands.forEach(([, factor]) => assert.ok(isFiniteNumber(factor) && factor > 0))
})

test('pins the values the advisor depends on most', () => {
  const model = readJson(MODEL_FILE)
  const byId = new Map(model.upgrades.map((upgrade) => [upgrade.id, upgrade]))
  const pins = {
    'mastery.enemyHpScaling': ['masteryEnemyHpScaleReduction', 'hpScale', 0.005],
    'ultimus.enemyHpScaling': ['ultimusEnemyHpScaleReduction', 'hpScale', 0.005],
    'tournament.enemyHpSkip': ['tournEnemyHpSkipChance', 'hpSkip', 0.5],
    'weekly.heroLevelCost': ['ticketHeroLevelCost', 'levelCost', 0.005],
    'mastery.heroLevelCost': ['masteryHeroLevelCost', 'levelCost', 0.005],
    'ultimus.heroLevelCost': ['ultimusHeroLevelCostReduction', 'levelCost', 0.005],
  }
  for (const [id, pin] of Object.entries(pins)) {
    const upgrade = byId.get(id)
    assert.deepEqual([upgrade.saveField, upgrade.effect, upgrade.perLevel], pin, id)
  }
  const { enemyHp, heroLevel } = model.formulas
  assert.equal(enemyHp.startHp, 10)
  assert.equal(enemyHp.flatAdd, 4)
  assert.deepEqual(enemyHp.growth, { default: 0.04, every5: 0.1, every10: 0.25 })
  assert.deepEqual(enemyHp.bands, [
    [100, 0.7], [200, 0.8], [300, 0.9], [500, 1], [750, 0.9], [1000, 0.8], [1500, 0.6], [2000, 0.5], [3000, 0.4], [null, 0.3],
  ])
  const { dpsStart, dpsAdd, dpsGrowth, costAdd, costGrowthPerBhd } = heroLevel
  assert.deepEqual({ dpsStart, dpsAdd, dpsGrowth, costAdd, costGrowthPerBhd }, { dpsStart: 10, dpsAdd: 10, dpsGrowth: 1.05, costAdd: 10, costGrowthPerBhd: 0.065 })
  assert.equal(heroLevel.scene.dpsStart, 'heroData.levelDps_big')
})

test('enemyHp rules and percent units are written down', () => {
  const model = readJson(MODEL_FILE)
  const { enemyHp, hpSkipPerLevel, shield } = model.formulas
  assert.match(enemyHp.bandLimit, /^exclusive/)
  assert.match(enemyHp.waveNumber, /new wave number/)
  assert.deepEqual(enemyHp.growthPrecedence, ['every10', 'every5', 'default'])
  assert.match(enemyHp.skipRoll, /statCurrRunHighestWave/)
  assert.match(enemyHp.ruleEvidence, new RegExp(`^${BUILD_NAMES.hpMethod} .*IL_[0-9A-F]{4} \\(skip roll`))
  for (const unit of [enemyHp.skipChanceUnit, hpSkipPerLevel.unit, shield.unit]) assert.equal(unit, 'percent')
  for (const upgrade of model.upgrades.filter((u) => u.effect === 'hpSkip')) assert.equal(upgrade.unit, 'percent', upgrade.id)
  for (const input of model.paramInputs.filter((i) => i.param === 'skipChance')) assert.equal(input.unit, 'percent', input.saveField)
})

test('covers the HP-curve, skip and level cost upgrades and the damage and gold upgrades cl::bju and cf::bay multiply', () => {
  const byId = new Map(readJson(MODEL_FILE).upgrades.map((upgrade) => [upgrade.id, upgrade]))
  for (const id of [...REQUIRED_IDS, ...BAY_GOLD_IDS]) assert.ok(byId.has(id), `missing ${id}`)
  assert.equal(byId.get('gems.damageProgressive').effect, 'damageTriangular')
  assert.equal(byId.get('gems.goldProgressive').effect, 'goldTriangular')
  for (const id of BAY_GOLD_IDS) assert.ok(['gold', 'goldTriangular'].includes(byId.get(id).effect), id)
})

test('every gate is null, unknown or a known condition with evidence', () => {
  const model = readJson(MODEL_FILE)
  for (const upgrade of model.upgrades) {
    const { extra } = upgrade.gate
    if (extra === null || extra === 'unknown') continue
    checkGateCondition(extra, upgrade.id)
  }
  assert.ok(model.gateKinds && GATE_KINDS.every((kind) => typeof model.gateKinds[kind] === 'string'))
})

test('tree-wide gates: tech prerequisites, the supreme tech flag and the mastery tab rank', () => {
  const model = readJson(MODEL_FILE)
  const leavesOf = (id) => gateLeaves(model.upgrades.find((upgrade) => upgrade.id === id).gate.extra)
  for (const upgrade of model.upgrades.filter((u) => u.tree === 'supremeTech')) {
    assert.ok(leavesOf(upgrade.id).some((g) => g.kind === 'flag' && g.saveField === 'supTechUnlocked'), upgrade.id)
  }
  for (const upgrade of model.upgrades.filter((u) => u.tree === 'mastery')) {
    assert.ok(leavesOf(upgrade.id).some((g) => g.kind === 'heroRank' && g.minRank === 2000), upgrade.id)
  }
  const prereqs = leavesOf('tech.damage2').filter((g) => g.kind === 'prereq')
  assert.deepEqual(prereqs.map((g) => [g.cell, g.saveField, g.minLevel]), [['rune rarity', 'techRunesRarity', 3], ['boss dmg', 'techBossDmg', 3]])
  prereqs.forEach((g) => assert.match(g.evidence, /scene data.*tech-prerequisites\.json/))
  assert.ok(leavesOf('gems.damageProgressive').some((g) => g.kind === 'waveByLevel' && g.base === 20000 && g.perLevel === 1000))
  assert.ok(leavesOf('weekly.damage3').some((g) => g.kind === 'banCap' && g.banAtLevel === 888 && !g.when))
  const gemsCap = leavesOf('gems.damage').find((g) => g.kind === 'banCap')
  assert.equal(gemsCap.banAtLevel, 889)
  assert.match(gemsCap.evidence, new RegExp(`${BUILD_NAMES.accountCheck} IL_[0-9A-F]{4}.*${BUILD_NAMES.accountBan}`))
})

test('ban rules are structured, unique and cover the account checks', () => {
  const model = readJson(MODEL_FILE)
  const ids = model.banRules.map((rule) => rule.id)
  assert.equal(new Set(ids).size, ids.length)
  for (const rule of model.banRules) {
    assert.match(rule.evidence, /\w+::\w+ IL_[0-9A-F]{4} "[^"]+" → \S+ IL_[0-9A-F]{4}/, `${rule.id}: evidence`)
    for (const leaf of ruleLeaves(rule.condition)) {
      assert.ok(('field' in leaf) !== ('value' in leaf), `${rule.id}: a leaf has field or value`)
      if ('value' in leaf) assert.ok(model.banValues[leaf.value], `${rule.id}: banValues.${leaf.value}`)
      assert.equal(RULE_OPS.filter((op) => op in leaf).length, 1, `${rule.id}: one operator`)
      assert.match(leaf.il ?? '', IL_REF, `${rule.id}: il`)
    }
  }
  const byId = new Map(model.banRules.map((rule) => [rule.id, rule.condition]))
  assert.deepEqual(byId.get('HLevel_88'), { ...byId.get('HLevel_88'), field: 'statHighestHeroLevel', gt: 6988 })
  assert.deepEqual(byId.get('HLevel_88').and, { ...byId.get('HLevel_88').and, field: 'statHighestWave', lt: 21000 })
  assert.deepEqual(byId.get('HLevel_99'), { ...byId.get('HLevel_99'), field: 'statHighestHeroLevel', gt: 33888 })
  assert.deepEqual(byId.get('OverMax_Weekly'), { ...byId.get('OverMax_Weekly'), value: 'cellLevel', tree: 'weekly', gt: 'maxLevel' })
  for (const id of ['Spend99', 'Wave_', 'Gold_', 'Gems_99', 'TechPts99', 'Tickets99', 'Ranks99', 'GemUpg_99', 'GS_Normal', 'OverMax_Spells']) {
    assert.ok(byId.has(id), `missing ban rule ${id}`)
  }
})

test('every banValues entry says where its value comes from: the save, derived from it, or run time only', () => {
  const model = readJson(MODEL_FILE)
  for (const [name, entry] of Object.entries(model.banValues)) {
    assert.ok(['save', 'derived', 'runtime'].includes(entry.source), `${name}: source`)
    assert.ok(typeof entry.note === 'string' && entry.note.length > 0, `${name}: note`)
  }
  const sources = Object.fromEntries(Object.entries(model.banValues).map(([name, entry]) => [name, entry.source]))
  assert.deepEqual(sources, {
    heroRankSum: 'derived', maxRankBeforeAscension: 'derived', killExpFlat: 'runtime',
    gameSpeedWithTempEffects: 'runtime', timeScale: 'runtime', cellLevel: 'derived',
  })
})

test('every ban rule says whether to warn before its threshold: only for values that grow with normal play', () => {
  const model = readJson(MODEL_FILE)
  for (const rule of model.banRules) assert.equal(typeof rule.warnNear, 'boolean', `${rule.id}: warnNear`)
  const numbered = (prefix, ids) => ids.map((id) => `${prefix}${id}`)
  const expected = [
    ...numbered('Wave', [1, 2, 3, 4, 5, 6, '_']), ...numbered('Hero', [1, 2, 3, 4, 5, 6]), 'HLevel_99', 'HLevel_88',
    ...numbered('Energy', [1, 2, 3, 4, 5, 6, '_99']), ...numbered('Gems', [1, 2, 3, 4, 5, 6, '_99']),
    ...numbered('GemsUpg', [1, 2, 3, 4, 5, 6]), 'GemsSpent', ...numbered('PlayerLvl', [1, 2, 3, 5, 6, 99]),
    ...numbered('Ranks', [1, 2, 3, 5, 6, 99]), '1Rank_99', 'Gold_', 'Gold_99', 'TechPts99', 'TournPts99', 'Tickets99',
  ]
  assert.deepEqual(model.banRules.filter((rule) => rule.warnNear).map((rule) => rule.id).sort(), expected.sort())
  assert.match(model.banRuleGrammar, /warnNear/)
})

test('notModelled names the run-time hero stat ban checks, which read values the save does not hold', () => {
  const model = readJson(MODEL_FILE)
  assert.ok(model.notModelled.includes('runtimeHeroStatBanChecks'))
  assert.equal(new Set(model.notModelled).size, model.notModelled.length)
})

test('paramInputs cover every term of ci.bhc, ci.bhd, ci.bhj and ci.bec that is not a model upgrade', () => {
  const model = readJson(MODEL_FILE)
  for (const [param, terms] of Object.entries(HELPER_TERMS)) {
    for (const term of terms) {
      const [, saveField, index] = /^(\w+)(?:\[(\d+)\])?$/.exec(term)
      const upgrade = model.upgrades.find((u) => u.saveField === saveField)
      if (upgrade) {
        assert.equal(EFFECT_PARAM[upgrade.effect], param, `${term}: upgrade ${upgrade.id} effect`)
        continue
      }
      if (RUN_SCOPED.includes(saveField)) {
        assert.ok(model.notModelled.some((line) => line.includes(saveField)), `${term}: listed as not modelled`)
        assert.ok(!model.paramInputs.some((input) => input.saveField === saveField), `${term}: run-scoped`)
        continue
      }
      const input = model.paramInputs.find((i) => i.saveField === saveField && (index === undefined || i.index === Number(index)))
      assert.ok(input, `${term}: missing from paramInputs`)
      assert.equal(input.param, param, `${term}: param`)
      assert.ok(['level', 'flag'].includes(input.kind), `${term}: kind`)
      assert.match(input.evidence, EVIDENCE, `${term}: evidence`)
    }
  }
})

test('formula constants agree with the upgrades they describe', () => {
  const model = readJson(MODEL_FILE)
  const { formulas } = model
  const perLevels = (effect) => model.upgrades.filter((u) => u.effect === effect).map((u) => u.perLevel)
  for (const [effect, key] of [['hpScale', 'hpScalePerLevel'], ['levelCost', 'levelCostPerLevel'], ['flatHp', 'flatHpPerLevel']]) {
    assert.ok(perLevels(effect).length > 0)
    perLevels(effect).forEach((perLevel) => assert.equal(perLevel, formulas[key].value, effect))
  }
  const skip = model.upgrades.find((u) => u.id === 'tournament.enemyHpSkip')
  assert.equal(skip.perLevel, formulas.hpSkipPerLevel.tournament)
  const shield = formulas.shield
  assert.equal(shield.startWave, 500)
  assert.equal(shield.blockSize, 50)
  assert.deepEqual(shield.shieldPct, [[1500, 25], [2500, 50], [3500, 75], [5000, 95], [null, 99]])
  for (const [key, entry] of Object.entries(formulas)) assert.match(entry.evidence, EVIDENCE, `formulas.${key}`)
})

// ---- checks against the local IL dumps and scene data (forensics/research, not in git) ----

// il/BUILD names the game build the dumps were made from; they must be of the model's build.
const IL_BUILD_FILE = path.join(IL_DIR, 'BUILD')
function assertIlBuild() {
  assert.ok(fs.existsSync(IL_BUILD_FILE), 'il/BUILD names the build the IL dumps were made from')
  assert.equal(fs.readFileSync(IL_BUILD_FILE, 'utf8').trim(), readJson(MODEL_FILE).buildGuid, 'the IL dumps are of another build than the model')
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
    return { rows, i, one }
  })
}

function intOperand(row) {
  const short = /^ldc\.i4\.(\d)$/.exec(row?.op ?? '')
  if (short) return Number(short[1])
  return row && /^ldc\.i4(\.s)?$/.test(row.op) ? Number(row.arg) : null
}

const numericOperand = (row) => (row.op === 'ldc.r4' || row.op === 'ldc.r8' ? Number(row.arg) : intOperand(row))
const skipCalls = (rows, k) => { while (/^(call|callvirt|conv)/.test(rows[k].op)) k++; return k }

// A comparison in the code: the cited load (or constant), the constant, then a branch whose
// opcode family fits the operator (the compiler branches on the condition or on its negation).
const FAMILY = { gt: /^(bgt|ble)/, gte: /^(bge|blt)/, lt: /^(blt|bge)/, lte: /^(ble|bgt)/ }
function checkCompareAt(ref, token, op, value, where) {
  for (const { rows, i, one } of refsOf(ref)) {
    let j = i
    if (!/^ldc\./.test(rows[i].op)) {
      assert.ok(token === null || rows[i].arg.includes(token), `${where}: ${one} loads ${token}`)
      j = skipCalls(rows, i + 1)
    }
    if (typeof value !== 'number') continue
    assert.ok(near(numericOperand(rows[j]), value), `${where}: ${one} constant ${rows[j].arg} vs ${value}`)
    const k = skipCalls(rows, j + 1)
    if (/^b(gt|ge|lt|le)/.test(rows[k].op)) assert.match(rows[k].op, FAMILY[op], `${where}: ${one} branch for ${op}`)
    else assert.match(rows[k].op, /^br(true|false)/, `${where}: ${one} branch`)
  }
}

// The upgrade-object field and upgradeNum compared last before `offset` in a read or buy method:
// both methods are one if / else-if chain over hs.Instance.<field> and upgradeNum.
function branchAt(method, offset) {
  const rows = ilOf(method)
  let hs = null
  let num = null
  for (let i = 0; i < rows.length; i++) {
    if (rows[i].off === offset) return { hs, num, row: rows[i], next: rows[i + 1] }
    const hsField = new RegExp(`^${BUILD_NAMES.registry}::(\\w+)$`).exec(rows[i].arg)
    if (rows[i].op === 'ldfld' && hsField) [hs, num] = [hsField[1], null]
    if (rows[i].op === 'ldfld' && /::upgradeNum$/.test(rows[i].arg)) num = intOperand(rows[i + 1])
  }
  assert.fail(`${method}: no instruction at IL_${offset}`)
}

// The save field a read method stores as the level of the branch for (hs field, upgradeNum).
function readFieldOf(method, hs, upgradeNum) {
  const found = ilOf(method).filter((row, i, rows) => row.op === 'ldfld' && /^System\.Int32 bt::/.test(row.arg) &&
    new RegExp(`::(${BUILD_NAMES.cellLevelFields})$`).test(rows[i + 1]?.arg ?? '')).filter((row) => {
    const at = branchAt(method, row.off)
    return at.hs === hs && (at.num === null || at.num === upgradeNum)
  })
  assert.equal(found.length, 1, `${method}: one level read for ${hs}#${upgradeNum}`)
  return found[0].arg.split('bt::')[1]
}

const cited = (evidence, label) => {
  const match = new RegExp(`${label} (\\w+::\\w+) IL_([0-9A-F]{4})`).exec(evidence)
  return match ? { method: match[1], offset: match[2] } : null
}

// The class and read method of the tech cells (tech and supreme tech share one cell class).
function techRead() {
  const tech = readJson(MODEL_FILE).upgrades.find((upgrade) => upgrade.tree === 'tech')
  const { method } = cited(tech.evidence, 'read')
  return { method, cellClass: method.split('::')[0] }
}

function cellOf(upgrade, cellClass) {
  const isTech = cellClass === techRead().cellClass
  const cells = readJson(CELLS_FILE).trees[cellClass].cells.filter((cell) =>
    cell.cell === upgrade.cell && (!isTech || cell.isSupremeCell === (upgrade.tree === 'supremeTech' ? 1 : 0)))
  assert.equal(cells.length, 1, `${upgrade.id}: one cell named "${upgrade.cell}"`)
  return cells[0]
}

test('each save field is the one the live read and buy methods use for that cell', LOCAL, () => {
  const registry = readJson(REGISTRY_FILE)
  for (const upgrade of readJson(MODEL_FILE).upgrades) {
    const read = cited(upgrade.evidence, 'read')
    const cell = cellOf(upgrade, read.method.split('::')[0])
    const expectedHs = registry[cell.upgrade]
    assert.ok(expectedHs, `${upgrade.id}: upgrade object "${cell.upgrade}" is in the registry dump`)
    for (const [label, op] of [['read', 'ldfld'], ['buy', 'stfld']]) {
      const { method, offset } = cited(upgrade.evidence, label)
      const branch = branchAt(method, offset)
      assert.equal(branch.row.op, op, `${upgrade.id}: ${label} op`)
      assert.equal(branch.row.arg, `System.Int32 bt::${upgrade.saveField}`, `${upgrade.id}: ${label} field`)
      assert.equal(branch.hs, expectedHs, `${upgrade.id}: ${label} branch upgrade object`)
      if (branch.num !== null) assert.equal(branch.num, cell.upgradeNum, `${upgrade.id}: ${label} branch upgradeNum`)
      if (label === 'read') assert.match(branch.next.arg, new RegExp(`::(${BUILD_NAMES.cellLevelFields})$`), `${upgrade.id}: read stores the level`)
    }
  }
})

test('per-level constants equal the IL constants at the cited offsets', LOCAL, () => {
  const model = readJson(MODEL_FILE)
  const constantOf = (where, evidence, saveField) => {
    const match = /effect (\w+::\w+) IL_([0-9A-F]{4}) k ((?:IL_[0-9A-F]{4},?)+)/.exec(evidence)
    assert.ok(match, `${where}: effect evidence`)
    const rows = ilOf(match[1])
    const i = rows.findIndex((row) => row.off === match[2])
    assert.ok(rows[i]?.op === 'ldfld' && rows[i].arg.endsWith(`bt::${saveField}`), `${where}: IL_${match[2]} loads ${saveField}`)
    const k = match[3].split(',').filter(Boolean)
      .map((ref) => numericOperand(rows.find((row) => row.off === ref.slice(3))))
      .reduce((a, b) => a * b, 1)
    return { k, next: rows[i + 1] }
  }
  for (const upgrade of model.upgrades) {
    assert.ok(near(constantOf(upgrade.id, upgrade.evidence, upgrade.saveField).k, upgrade.perLevel), upgrade.id)
    const bonus = upgrade.perLevelBonus
    if (bonus) assert.ok(near(constantOf(`${upgrade.id} bonus`, bonus.evidence, bonus.saveField).k, bonus.perLevel), upgrade.id)
  }
  for (const input of model.paramInputs) {
    const { k, next } = constantOf(input.saveField, input.evidence, input.saveField)
    // A flag that multiplies the HP factor (× k) has perLevel 1 − k; the other inputs add k.
    const expected = input.kind === 'flag' && input.param === 'flatHp' ? 1 - k : k
    assert.ok(near(expected, input.perLevel), `${input.saveField}: ${expected} vs ${input.perLevel}`)
    if (input.index !== undefined) assert.equal(intOperand(next), input.index, `${input.saveField}: entry index`)
  }
  const flags = model.paramInputs.filter((i) => i.kind === 'flag').map((i) => [i.saveField, i.perLevel])
  assert.deepEqual(flags, [['fontColorChallengeCompleted', 1], ['lbIconGems3', 0.1]])
})

test('perLevel differs from the cell statAmt / 100 only with a recorded exception', LOCAL, () => {
  for (const upgrade of readJson(MODEL_FILE).upgrades) {
    const cell = cellOf(upgrade, cited(upgrade.evidence, 'read').method.split('::')[0])
    const matches = near(cell.statAmt / 100, upgrade.perLevel)
    assert.equal(upgrade.statAmtException === undefined, matches, `${upgrade.id}: statAmt ${cell.statAmt} vs perLevel ${upgrade.perLevel}`)
  }
})

test('every banCap matches the ban check it cites', LOCAL, () => {
  let caps = 0
  for (const upgrade of readJson(MODEL_FILE).upgrades) {
    for (const cap of gateLeaves(upgrade.gate.extra).filter((g) => g.kind === 'banCap')) {
      caps++
      for (const { rows, i, one } of refsOf(cap.il)) {
        const [load, constant, branch] = rows.slice(i, i + 3)
        assert.ok(load.op === 'ldfld' && load.arg.endsWith(`bt::${upgrade.saveField}`), `${upgrade.id}: ${one} loads the level`)
        const limit = intOperand(constant)
        assert.notEqual(limit, null, `${upgrade.id}: ${one} constant`)
        const banAt = /^(bgt|ble)/.test(branch.op) ? limit + 1 : /^(bge|blt)/.test(branch.op) ? limit : null
        assert.equal(banAt, cap.banAtLevel, `${upgrade.id}: ${one} ${branch.op} ${limit}`)
      }
      for (const term of cap.when ?? []) checkCompareAt(term.il, `bt::${term.saveField}`, 'lt', term.below, `${upgrade.id} when`)
    }
  }
  assert.equal(caps, 33)
})

test('every ban rule matches the IL it cites', LOCAL, () => {
  const model = readJson(MODEL_FILE)
  const tokens = {
    heroRankSum: BUILD_NAMES.heroRankSum, maxRankBeforeAscension: null, killExpFlat: BUILD_NAMES.killExpFlat,
    gameSpeedWithTempEffects: 'cf::gameSpeedWithTempEffects', timeScale: 'get_timeScale', cellLevel: '::currLevel',
  }
  for (const rule of model.banRules) {
    for (const leaf of ruleLeaves(rule.condition)) {
      const op = RULE_OPS.find((key) => key in leaf)
      const token = 'field' in leaf ? `bt::${leaf.field.split('.')[0]}` : tokens[leaf.value]
      if (op === 'infinite') {
        for (const { rows, i, one } of refsOf(leaf.il)) {
          assert.ok(rows[i].arg.includes(token), `${rule.id}: ${one} loads ${token}`)
          assert.ok(rows.slice(i + 1, i + 3).some((row) => row.arg.includes(BUILD_NAMES.bigDoubleIsInfinite) || row.arg.includes('IsInfinity')), `${rule.id}: ${one} infinity test`)
        }
      } else {
        checkCompareAt(leaf.il, token, op, op === 'eq' ? undefined : leaf[op], rule.id)
      }
    }
    for (const [, method, off, reason, call, callOff] of rule.evidence.matchAll(/(\w+::\w+) IL_([0-9A-F]{4}) ("[^"]+") → (\S+) IL_([0-9A-F]{4})/g)) {
      const rows = ilOf(method)
      assert.equal(rows.find((row) => row.off === off)?.arg, reason, `${rule.id}: ${method} IL_${off} reason`)
      assert.ok(rows.find((row) => row.off === callOff)?.arg.includes(call), `${rule.id}: ${method} IL_${callOff} ban call`)
    }
  }
})

test('gate conditions match the IL constants and scene data they cite', LOCAL, () => {
  const model = readJson(MODEL_FILE)
  const registry = readJson(REGISTRY_FILE)
  const scene = readJson(PREREQ_FILE).cells
  const tech = techRead()
  const techCells = readJson(CELLS_FILE).trees[tech.cellClass].cells
  for (const upgrade of model.upgrades) {
    const leaves = gateLeaves(upgrade.gate.extra)
    for (const gate of leaves) {
      const [{ rows, i, one }, second] = refsOf(gate.il)
      const before = rows.slice(Math.max(0, i - 4), i)
      if (gate.kind === 'minWave') {
        assert.equal(numericOperand(rows[i]), gate.wave, `${upgrade.id}: ${one}`)
        assert.ok(before.some((row) => row.arg.endsWith('bt::statHighestWave')), `${upgrade.id}: ${one} compares the best wave`)
      }
      if (gate.kind === 'heroRank') {
        assert.equal(numericOperand(rows[i]), gate.minRank, `${upgrade.id}: ${one}`)
        assert.ok(before.some((row) => row.arg.includes(BUILD_NAMES.maxHeroRank)), `${upgrade.id}: ${one} compares ${BUILD_NAMES.maxHeroRank}`)
      }
      if (gate.kind === 'waveByLevel') {
        assert.equal(numericOperand(rows[i]), gate.base, `${upgrade.id}: ${one}`)
        assert.equal(numericOperand(second.rows[second.i]), gate.perLevel, `${upgrade.id}: ${second.one}`)
      }
      if (gate.kind === 'flag') assert.ok(rows[i].arg.endsWith(`bt::${gate.saveField}`), `${upgrade.id}: ${one}`)
      if (gate.kind === 'prereq') assert.ok(rows[i].arg.endsWith(`${tech.cellClass}::prevReqLevel${gate.slot}`), `${upgrade.id}: ${one}`)
    }
    if (upgrade.tree !== 'tech' && upgrade.tree !== 'supremeTech') continue
    const cell = cellOf(upgrade, tech.cellClass)
    const expected = scene[`${upgrade.cell}|${cell.isSupremeCell}`].map((req, k) => req && [k + 1, req.cell, req.level]).filter(Boolean)
    const prereqs = leaves.filter((g) => g.kind === 'prereq')
    assert.deepEqual(prereqs.map((g) => [g.slot, g.cell, g.minLevel]), expected, `${upgrade.id}: prerequisites from the scene`)
    for (const gate of prereqs) {
      const target = techCells.filter((c) => c.cell === gate.cell)
      assert.equal(target.length, 1, `${upgrade.id}: one tech cell named ${gate.cell}`)
      assert.equal(readFieldOf(tech.method, registry[target[0].upgrade], target[0].upgradeNum), gate.saveField, `${upgrade.id}: ${gate.cell}`)
    }
  }
})

test('cost and formula constants equal the IL constants they cite', LOCAL, () => {
  const model = readJson(MODEL_FILE)
  const tables = [
    ...Object.entries(model.trees).map(([id, tree]) => [`trees.${id}.costParams`, tree.costParams]),
    ...Object.entries(model.formulas).map(([id, formula]) => [`formulas.${id}`, formula]),
  ]
  let checked = 0
  for (const [where, table] of tables) {
    for (const [dotted, ref] of Object.entries(table.il ?? {})) {
      for (const { rows, i, one } of refsOf(ref)) {
        checked++
        assert.ok(near(numericOperand(rows[i]), at(table, dotted)), `${where}.${dotted}: ${one} holds ${rows[i].arg}`)
      }
    }
  }
  assert.ok(checked >= 80, `${checked} constants checked`)
})

// The level damage a hero starts from is scene data: every hero data object serializes level 1 and
// levelDps_big 10 (hero-level-start.json, dumped from data.unity3d of the model's build).
const LEVEL_START_FILE = path.join(RESEARCH_DIR, 'hero-level-start.json')
test('the start of the level damage is the scene value of every hero data object', skipUnless(fs.existsSync(LEVEL_START_FILE), 'requires forensics/research hero-level-start.json'), () => {
  const model = readJson(MODEL_FILE)
  const scene = readJson(LEVEL_START_FILE)
  assert.equal(scene.buildGuid, model.buildGuid)
  assert.equal(model.formulas.heroLevel.scene.file, path.basename(LEVEL_START_FILE))
  assert.equal(scene.heroData.length, 42)
  for (const data of scene.heroData) {
    assert.equal(data.level, 1, `${data.pathId}: level`)
    assert.equal(data.levelDps_big.mantissa * 10 ** data.levelDps_big.exponent, model.formulas.heroLevel.dpsStart, `${data.pathId}: levelDps_big`)
  }
})

test('the helper IL has no term the model misses', LOCAL, () => {
  for (const [method, param] of Object.entries(BUILD_NAMES.helpers)) {
    const rows = ilOf(method)
    rows.forEach((row, i) => {
      const field = /^\S+ bt::(\w+)$/.exec(row.arg)?.[1]
      if (row.op !== 'ldfld' || !field) return
      const term = field === 'fontColorChallengeCompleted' ? `${field}[${intOperand(rows[i + 1])}]` : field
      assert.ok(HELPER_TERMS[param].includes(term), `${method}: ${term} is missing from HELPER_TERMS`)
    })
  }
})
