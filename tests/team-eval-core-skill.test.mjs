// Skill timing and skill effects of the evaluator with literal anchors: the global cooldown factor with
// its 1.9 cap and 1 − (x − 1) form, the cooldown floor, the rank cooldown reduction, the instant chance
// p, the cooldown speed r, the expFactory divisor, the mastery terms that belong to one hero, and the
// effect forms a + round(b·sp), min(…, cap) and uniformInt. Numbers come from hand arithmetic.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  context, evaluator, models, neutralAccount, synergy, syntheticGameData, syntheticMap, team, withAttribute, withHero, withLevels,
} from './fixtures/team-eval-fixture.mjs'

const { aggregate, activeSynergies, effectValue, evaluateCore, heroStats } = evaluator

const MAP = syntheticMap([[0, 0], [1, 0], [0, 1], [1, 1], [0, -1], [10, 0], [4, 0], [3.6, 0], [0, -2], [-1, 0]])
const HEROES = ['militia', 'viking', 'sniper', 'sorcerer']

function statsWith(owned, account, members) {
  const gameData = syntheticGameData(HEROES, owned)
  const ctx = context(gameData, MAP, account ?? neutralAccount(gameData))
  return evaluateCore(members, ctx).heroes
}
const neutral = neutralAccount(syntheticGameData(HEROES, []))

test('the global cooldown factor: 1 − (min(product, 1.9) − 1)', () => {
  const owned = [synergy('militia', 2, ['viking', 'viking'], 'skillCd_global', 50)]
  // One militia owner: 1.5 → 1 − 0.5 → 24 × 0.5 = 12.
  const [one] = statsWith(owned, undefined, team(['militia', 0], ['viking', 1]))
  assert.equal(one.skill.cooldown, 12)
  // Two owners: 1.5 × 1.5 = 2.25, capped at 1.9 → 1 − 0.9 = 0.10000002384 → 24 × that = 2.40000057220459.
  const [two] = statsWith(owned, undefined, team(['militia', 0], ['militia', 2], ['viking', 1]))
  assert.equal(two.skill.cooldown, 2.40000057220459)
})

test('the cooldown floor 1 − 0.25 × ascSkillCdMax holds a cooldown taken to 0', () => {
  // A personal skillCd 100 synergy: 2 → 1 − (2 − 1) = 0 → the floor 1.
  const owned = [synergy('militia', 1, ['viking'], 'skillCd_personal', 100)]
  const members = team(['militia', 0], ['viking', 1])
  assert.equal(statsWith(owned, undefined, members)[0].skill.cooldown, 1)
  // ascSkillCdMax 2: the floor is 1 − 0.25 × 2 = 0.5.
  assert.equal(statsWith(owned, withAttribute(neutral, 'militia', 'ascSkillCdMax', 2), members)[0].skill.cooldown, 0.5)
})

test('rankSkillCooldown reduces the cooldown by 0.03f per level', () => {
  // 24 × (1 − 0.03f × 10) = 16.80000114440918.
  const [militia] = statsWith([], withAttribute(neutral, 'militia', 'rankSkillCooldown', 10), team(['militia', 0]))
  assert.equal(militia.skill.cooldown, 16.80000114440918)
})

test('instant chance p and cooldown speed r enter the uptime form', () => {
  // militia castRate = 1 / (A + (1 − p)·C/r + W): A 1, C 24, W = 0.5 / 1.
  const [plain] = statsWith([], undefined, team(['militia', 0]))
  assert.equal(plain.skillUptime, 0.0392156862745098)
  // ticketInstantSkillCdChance 50: p = 0.5 → 1 / (1 + 12 + 0.5).
  const [instant] = statsWith([], withLevels(neutral, { ticketInstantSkillCdChance: 50 }), team(['militia', 0]))
  assert.equal(instant.skill.instantChance, 50)
  assert.equal(instant.skillUptime, 0.07407407407407407)
  // A cooldown speed buff of 1.5 written on the hero (by another hero's skill): 1 / (1 + 24 / 1.5 + 0.5).
  const gameData = syntheticGameData(HEROES, [])
  const ctx = context(gameData, MAP, neutralAccount(gameData))
  const members = team(['militia', 0])
  const aggregates = aggregate(members, [], ctx)
  const buffed = { ...aggregates, personal: { ...aggregates.personal, 0: { ...aggregates.personal[0], warlockSkillCooldown: 1.5 } } }
  assert.equal(heroStats(members[0], buffed, ctx).skillUptime, 0.05714285714285714)
})

test('expFactory halves the active time, not below its base', () => {
  // viking: activeBase 10, durationScale 1; researchSkillDuration 20 → A = 30 → 15 with expFactory.
  const account = withLevels(neutral, { researchSkillDuration: 20 })
  assert.equal(statsWith([], account, team(['viking', 0]))[0].skill.activeTime, 30)
  assert.equal(statsWith([], account, team(['viking', 0, 'expFactory']))[0].skill.activeTime, 15)
  // Without the duration: 10 / 2 = 5, below the base 10 → 10.
  assert.equal(statsWith([], undefined, team(['viking', 0, 'expFactory']))[0].skill.activeTime, 10)
})

test('a mastery term belongs to its hero only, and takes the mastery power', () => {
  const mastered = HEROES.reduce((account, heroId) => withHero(account, heroId, { masteryLevel: 5 }), neutral)
  const [militia, sniper, sorcerer] = statsWith([], mastered, team(['militia', 0], ['sniper', 1], ['sorcerer', 2]))
  // sniper: + round(5 × mp × L) = 25 %; the militia has no such term.
  assert.deepEqual([militia.skill.instantChance, sniper.skill.instantChance], [0, 25])
  // sorcerer: activeBase 3 + 0.5 × L = 5.5 s.
  assert.equal(sorcerer.skill.activeTime, 5.5)
  // prestigeMasteryPower 20: mp = 1 + 0.01f × 20 = 1.2000000477 → round(5 × mp × 5) = 30.
  const [, sniperPower] = statsWith([], withLevels(mastered, { prestigeMasteryPower: 20 }), team(['militia', 0], ['sniper', 1]))
  assert.equal(sniperPower.skill.masteryPower, 1.2000000476837158)
  assert.equal(sniperPower.skill.instantChance, 30)
})

test('effect forms: a + round(b·sp), min(a + b·sp, cap), uniformInt(lo, a + b·sp)', () => {
  const ctx = { ctx: { models } }
  const effects = (family, hero) => models[family].skills[hero].effect
  // a + round(b·sp) differs from round(a + b·sp) when a has a fraction: 0.5 + round(0.5) = 1.5, not 1.
  assert.equal(effectValue({ ...effects('skillsEconomy', 'veteran'), a: 0.5, b: 0.25 }, 2, 'veteran', ctx), 1.5)
  // veteran: 5 + round(0.2f × 8) = 7.
  assert.equal(effectValue(effects('skillsEconomy', 'veteran'), 8, 'veteran', ctx), 7)
  // apprentice: min(0.35f + 0.03f × 20, 0.9f) = 0.8999999761581421.
  assert.equal(effectValue(effects('skillsSupport', 'apprentice'), 20, 'apprentice', ctx), 0.8999999761581421)
  // dicemaster: integers 5 … 16 + 2 × 3 − 1 = 21, mean (5 + 21) / 2 = 13.
  assert.equal(effectValue(effects('skillsDamage', 'dicemaster'), 3, 'dicemaster', ctx), 13)
})

test('the global cooldown factor applies even when it is 0 or less; the floor then holds the cooldown', () => {
  // prestigeSkillCd 60: the global factor is 1 − 0.02f × 60 = −0.2 → C = 24 × −0.2 → the floor 1.
  const [militia] = statsWith([], withLevels(neutral, { prestigeSkillCd: 60 }), team(['militia', 0]))
  assert.equal(militia.skill.cooldown, 1)
  // prestigeSkillCd 25: 1 − 0.5 → 12.
  assert.equal(statsWith([], withLevels(neutral, { prestigeSkillCd: 25 }), team(['militia', 0]))[0].skill.cooldown, 12)
  assert.equal(activeSynergies(team(['militia', 0]), context(syntheticGameData(HEROES, []), MAP, neutral)).length, 0)
})
