// Golden values of the team evaluator, worked out here by hand from the model tables and the game
// data: one hero's expected DPS on a neutral account, its skill power and window uptime, the float32
// rule of the amounts and its named double exceptions, the range rule against the map data, and the
// range terms left out. Nothing here calls the code under test to get an expected value.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  HIGH_RANK, bbp, context, evaluator, f, models, neutralAccount, realGameData, realMapData, synergy, syntheticGameData, syntheticMap, team,
  withAttribute, withLevels,
} from './fixtures/team-eval-fixture.mjs'
import { LOCAL_TIMING } from './helpers/env.mjs'

const { RANGE_TERMS_NOT_MODELLED, aggregate, baseRange, bigLog10, doubleExceptions, evaluateCore, heroStats, skillCore } = evaluator

const MAP = syntheticMap([[0, 0], [1, 0], [0, 1], [1, 1], [0, -1], [10, 0], [4, 0], [3.6, 0], [0, -2], [-1, 0]])
const LEVEL = 6000
const goals = (id) => {
  for (const section of [models.goals.damage.perHero, models.goals.gold.procs, models.goals.exp.procs]) {
    const term = section.find((entry) => entry.term === id)
    if (term) return term.value
  }
  throw new Error(`no goals.json term ${id}`)
}
const percent = (amount) => f(f(0.01) * amount)
const mulPct = (amounts) => amounts.reduce((acc, amount) => f(acc * f(1 + percent(amount))), f(1))
const addPoints = (amounts) => amounts.reduce((acc, amount) => acc + amount, 0)

// A viking alone on a neutral account at level 6000: every milestone up to 6000 counts, each at its base
// amount (no style, ascension or slot multiplies the amounts of a lone balanced or attacker hero).
function lonely(style) {
  const gameData = syntheticGameData(['viking'], [], { keepMilestones: true })
  const ctx = context(gameData, MAP, neutralAccount(gameData, HIGH_RANK, LEVEL))
  const members = team(['viking', 0, style])
  const stats = heroStats(members[0], aggregate(members, [], ctx), ctx)
  const hero = gameData.heroes[0]
  const reached = (effect) => hero.milestones.filter((m) => m.level <= LEVEL && m.effectName === effect).map((m) => m.baseAmount)
  return { stats, hero, reached }
}

test('golden: viking expected DPS on a neutral account (attacker, level 6000, its level damage)', () => {
  const { stats, hero, reached } = lonely('attacker')
  // Attack speed: base × (team 1) × milestoneAttSpeedSolo, float32.
  const attSpeed = f(f(f(hero.baseAttSpeed) * 1) * mulPct(reached('attSpeed_personal')))
  assert.equal(stats.attackSpeed, attSpeed)
  // Crit: chance = baseCritChance + the personal milestones; C = 2 × the global crit damage milestones.
  const chance = hero.baseCritChance + addPoints(reached('critChance_global')) + addPoints(reached('critChance_personal'))
  const superChance = addPoints(reached('superCritChance_global')) + addPoints(reached('superCritChance_personal'))
  const ultraChance = addPoints(reached('ultraCritChance_global')) + addPoints(reached('ultraCritChance_personal'))
  const C = goals('critDamageBase') * mulPct(reached('critDmg_global')) * mulPct(reached('critDmg_personal'))
  const S = goals('superCritDamageBase') * mulPct(reached('superCritDmg_global')) * mulPct(reached('superCritDmg_personal'))
  const U = goals('ultraCritDamageBase') * mulPct(reached('ultraCritDmg_global')) * mulPct(reached('ultraCritDmg_personal'))
  assert.deepEqual([stats.crit.chance, stats.crit.superChance, stats.crit.ultraChance], [chance, superChance, ultraChance])
  assert.equal(stats.crit.damage, C)
  const share = (value) => Math.min(1, f(f(goals('critExpectation')) * value))
  const [c, s, u] = [share(chance), share(superChance), share(ultraChance)]
  // cl::bjs: float32 weights 1 − c, c(1 − s), cs(1 − u), csu.
  const cs = f(c * s)
  const expectation = f(1 - c) + C * f(c * f(1 - s)) + C * S * f(cs * f(1 - u)) + C * S * U * f(cs * u)
  // Hit: level damage × baseDpsRatio / baseAttSpeed × global damage × rarity × own damage × attacker. The
  // level damage of level 6000 is 10^129.4563249626208 (upgrade-model.json heroLevel), past the rounding.
  const attacker = models.styles.styles.attacker.personal.find((term) => term.effect === 'damage').value
  const rarity = f(1 + f(f(goals('rarity')) * (hero.rarity - 1)))
  const hit = (f(hero.baseDpsRatio) / f(hero.baseAttSpeed)) * mulPct(reached('damage_global')) * rarity * mulPct(reached('damage_personal')) * f(attacker)
  const dpsLog10 = 129.4563249626208 + Math.log10(hit * expectation * attSpeed)
  assert.ok(Math.abs(bigLog10(stats.dps) - dpsLog10) < 1e-9, `${bigLog10(stats.dps)} vs ${dpsLog10}`)
})

test('golden: viking skill power, active time, cooldown and window uptime', () => {
  const { stats, hero, reached } = lonely('balanced')
  const timing = models.skillsDamage.skills.viking.timing
  // sp = round((G + P) × M): G = the global skill power milestones, P = the personal ones, M = 1.
  const sp = bbp(f(addPoints(reached('skillPower_global')) + addPoints(reached('skillPower_personal'))))
  assert.equal(stats.skillPower, sp)
  // D = the duration milestones; A = activeBase + durationScale × D.
  const duration = addPoints(reached('skillDuration_global')) + addPoints(reached('skillDuration_personal'))
  const activeTime = f(f(timing.activeBase) + f(f(duration) * f(timing.durationScale)))
  assert.deepEqual([stats.skill.duration, stats.skill.activeTime], [duration, activeTime])
  // C = cooldownBase × (team factor 1) × (1 − (personal milestone product − 1)), not below 1.
  const cooldown = f(f(timing.cooldownBase * 1) * f(1 - f(mulPct(reached('skillCd_personal')) - 1)))
  assert.equal(stats.skill.cooldown, cooldown)
  // window = A / (A + (1 − p)·C/r + W), p = 0, r = 1, W = 0.5 / attSpeed (skill-power.json symbols.W).
  assert.equal(models.skillTiming.uptime.forms.window.formula, 'A / (A + (1 - p)*C/r + W)')
  assert.equal(stats.skillUptime, activeTime / (activeTime + cooldown + 0.5 / stats.attackSpeed))
  // The main effect: a + b·sp in float32 (skills-damage.json viking).
  const { a, b } = models.skillsDamage.skills.viking.effect
  assert.equal(stats.skill.value, f(f(a) + f(f(b) * sp)))
  assert.equal(stats.skill.uptimeForm, timing.uptime)
  assert.equal(hero.baseSkillActiveTime, timing.activeBase)
})

test('golden: a synergy amount keeps every factor in float32 (Tycoon ×9 and an ascension bonus)', () => {
  // 3852 × 1.05^9 × 1.05: 6274.5 when each product is float32 (6275), 6274.49975 when kept in double (6274).
  const gameData = syntheticGameData(['militia', 'viking', 'scout'], [synergy('militia', 1, ['viking'], 'damage_global', 3852)])
  const account = withAttribute(neutralAccount(gameData), 'militia', 'ascSynergyBonus', 1)
  const ctx = context(gameData, MAP, account)
  const tycoons = [[0, 'militia'], [1, 'scout'], [3, 'scout'], [4, 'scout'], [5, 'scout'], [6, 'scout'], [7, 'scout'], [8, 'scout'], [9, 'scout']]
  const members = team(...tycoons.map(([slot, heroId]) => [heroId, slot, 'tycoon']), ['viking', 2])
  const tycoon = models.styles.styles.tycoon.team.find((term) => term.field === 'combatStyleSynergyAll').value
  const asc = models.aggregation.amount.synergy.terms.find((term) => term.id === 'ascSynergyBonus').perLevel
  let multiplier = f(1)
  for (let i = 0; i < 9; i += 1) multiplier = f(multiplier * f(tycoon))
  const owner = f(1 + f(f(asc) * 1))
  const [active] = evaluator.activeSynergies(members, ctx)
  assert.equal(active.amount, bbp(f(f(f(3852) * multiplier) * owner)))
  assert.equal(active.amount, 6275)
  assert.equal(bbp(3852 * multiplier * owner), 6274)
})

test('golden: skill power keeps every multiplier step in float32', () => {
  // G + P = 20, × 1.05 (one grandMaster) × 1.5 (rune master 50): 31.5 in float32 steps (32), 31.4999986 in double (31).
  const gameData = syntheticGameData(['militia'], [])
  const account = withLevels(neutralAccount(gameData), { prestigeSkillPower: 20, runeMasterSkillPowerPct: 50 })
  const ctx = context(gameData, MAP, account)
  const members = team(['militia', 0, 'grandMaster'])
  const stats = heroStats(members[0], aggregate(members, [], ctx), ctx)
  const grandMaster = models.styles.styles.grandMaster.team.find((term) => term.field === 'combatStyleSkillPowerPctAll').value
  const rune = f(1 + f(f(models.skillPower.terms.find((term) => term.id === 'runeMaster').perLevel) * 50))
  assert.equal(stats.skillPower, bbp(f(f(f(20) * f(grandMaster)) * rune)))
  assert.equal(stats.skillPower, 32)
  assert.equal(bbp(20 * f(grandMaster) * rune), 31)
})

test('golden: the double exceptions of the skill arithmetic are named and kept in double', () => {
  const exceptions = doubleExceptions(models)
  const table = models.skillPower.arithmetic.doubles
  assert.deepEqual([...exceptions.keys()].sort(), table.map((entry) => entry.hero).sort())
  assert.deepEqual(table.filter((entry) => entry.kind === 'core').map((entry) => entry.hero).sort(), ['ninja', 'samurai'])
  assert.deepEqual(table.filter((entry) => entry.kind === 'after').map((entry) => entry.hero).sort(), ['arbalest', 'captain'])
  // samurai: "0.3499999940395355 + 0.03 × (double)sp"; the float32 core lands elsewhere.
  const { a, b } = models.skillsDamage.skills.samurai.effect
  const sp = 7
  assert.equal(skillCore(a, b, sp, exceptions.get('samurai')), 0.3499999940395355 + 0.03 * sp)
  assert.equal(skillCore(a, b, sp), f(f(a) + f(f(b) * sp)))
  assert.notEqual(skillCore(a, b, sp, exceptions.get('samurai')), skillCore(a, b, sp))
})

test('golden: the range rule gives the map data range of every hero at a range sum of 1', () => {
  const ctx = { models }
  for (const hero of realGameData.heroes) {
    const range = baseRange({ hero }, ctx)
    assert.ok(Math.abs(range - realMapData.heroes[hero.id].rangeWorld) < 1e-6, `${hero.id}: ${range}`)
  }
})

test('range terms left out are the excluded levels and the astral term of the table', () => {
  const rule = models.styles.rangeRule
  // The astral terms read the field the scaled astral terms of skill-power.json load.
  const astralField = models.skillPower.terms.find((term) => term.scaling !== undefined).loads
  const astral = rule.terms.filter((term) => term.reads === astralField).map((term) => term.id)
  const excluded = rule.terms.filter((term) => rule.evaluate.excluded.includes(term.level)).map((term) => term.id)
  assert.deepEqual([...RANGE_TERMS_NOT_MODELLED].sort(), [...astral, ...excluded].sort())
  // The account terms of cl::bjz are itemized in the table and evaluated.
  for (const id of ['prestigeRange', 'techRange', 'runeRange', 'challengeNoPerksWave50k', 'challengeHighestWaveMap3b']) {
    assert.ok(!RANGE_TERMS_NOT_MODELLED.includes(id), id)
  }
})

test('a 10-hero evaluation (aggregation and hero stats) stays within its time budget', LOCAL_TIMING, () => {
  const ctx = context(realGameData, realMapData, neutralAccount(realGameData, 3139, LEVEL), 2)
  const heroes = ['necromancer', 'wizard', 'wizard', 'wizard', 'archer', 'viking', 'veteran', 'veteran', 'veteran', 'ballista']
  const members = heroes.map((heroId, slot) => ({ heroId, slot, style: heroId === 'viking' ? 'industrialist' : 'tycoon' }))
  for (let i = 0; i < 20; i += 1) evaluateCore(members, ctx)
  const times = []
  for (let i = 0; i < 40; i += 1) {
    const start = performance.now()
    evaluateCore(members, ctx)
    times.push(performance.now() - start)
  }
  // The budget is 2 ms; the bound is twice that. The whole suite runs in parallel and other programs share
  // the machine, so a median also measures the load: the fastest run is the one the load disturbed least.
  const fastest = Math.min(...times)
  assert.ok(fastest < 4, `fastest ${fastest.toFixed(3)} ms`)
})
