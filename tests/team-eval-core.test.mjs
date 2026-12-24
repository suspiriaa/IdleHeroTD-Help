// The core of the team evaluator on a small synthetic map: synergy activation (owner instances, the
// owner's reach, rank tiers, the ascension allowance), the aggregation ops, the Tycoon synergy
// multiplier, skill power and uptime, and Skill Support heroes. Expected values are worked out here by
// hand from the model tables, never by calling the code under test.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  HIGH_RANK, activeIds, bbp, context, evaluator, f, models, neutralAccount, synergy, syntheticGameData, syntheticMap, team,
  withAttribute, withHero, withLevels,
} from './fixtures/team-eval-fixture.mjs'

const { activeSynergies, aggregate, evaluateCore, heroStats, teamBase, BIG_ZERO } = evaluator

// Slot positions [x, z]. Militia (baseRangeRatio 0.9, rarity 1) reaches 4 × 0.9 = 3.6 with no range term.
const MAP = syntheticMap([
  [0, 0], [1, 0], [0, 1], [1, 1], [0, -1],
  [10, 0], // 5: far from everyone
  [4, 0], // 6: 4 from slot 0, beyond militia's 3.6
  [3.6, 0], // 7: exactly militia's range from slot 0 (the boundary counts)
  [0, -2], [-1, 0],
])
const HEROES = ['militia', 'viking', 'scout', 'druid', 'apprentice']

const DAMAGE_2 = synergy('militia', 1, ['viking'], 'damage_global', 10)
const CRIT_3 = synergy('militia', 2, ['viking', 'scout'], 'critChance_global', 5)
const SPEED_TIER = synergy('militia', 3, ['druid'], 'attSpeed_global', 6)
const PERSONAL_3 = synergy('militia', 4, ['viking', 'scout'], 'damage_personal', 20)
const POWER_4 = synergy('militia', 15, ['viking', 'scout', 'druid'], 'skillPower_global', 2)
const VIKING_OWN = synergy('viking', 1, ['militia'], 'critChance_global', 4)

function ctxWith(owned, account) {
  const gameData = syntheticGameData(HEROES, owned)
  return context(gameData, MAP, account ?? neutralAccount(gameData))
}

test('owner duplicates activate per instance; partner duplicates add nothing', () => {
  const ctx = ctxWith([DAMAGE_2, VIKING_OWN])
  // Two militia owners in reach of one viking: militia:1 twice; the viking owns its own synergy once.
  const one = activeSynergies(team(['militia', 0], ['militia', 1], ['viking', 2]), ctx)
  assert.deepEqual(activeIds(one), ['militia:1:damage_global@0', 'militia:1:damage_global@1', 'viking:1:critChance_global@2'])
  // A second viking adds no militia activation, but owns its synergy again.
  const two = activeSynergies(team(['militia', 0], ['militia', 1], ['viking', 2], ['viking', 3]), ctx)
  assert.deepEqual(activeIds(two), [
    'militia:1:damage_global@0', 'militia:1:damage_global@1', 'viking:1:critChance_global@2', 'viking:1:critChance_global@3',
  ])
  // One militia: one activation, whatever the number of vikings.
  const single = activeSynergies(team(['militia', 0], ['viking', 2], ['viking', 3]), ctx)
  assert.equal(single.filter((entry) => entry.ownerHeroId === 'militia').length, 1)
})

test('partner out of owner range -> inactive; ascension allowance lets one partner be missing', () => {
  const ctx = ctxWith([DAMAGE_2, CRIT_3, POWER_4])
  // The viking at distance 4 is longshot (range 3.6 × 1.3 = 4.68): its own range would reach the owner,
  // but only the owner's range (3.6) counts.
  const far = team(['militia', 0], ['viking', 6, 'longshot'])
  const base = teamBase(far, ctx)
  assert.ok(base.ranges.get(6) > 4 && base.ranges.get(0) < 4)
  assert.deepEqual(activeIds(activeSynergies(far, ctx)), [])
  // At exactly the owner's range the partner counts (dx² + dz² <= range²).
  assert.deepEqual(activeIds(activeSynergies(team(['militia', 0], ['viking', 7]), ctx)), ['militia:1:damage_global@0'])

  // The 3-hero slot misses the viking; the 4-hero slot misses the viking (scout and druid in reach).
  const missing = team(['militia', 0], ['scout', 1], ['druid', 2], ['viking', 5])
  assert.deepEqual(activeIds(activeSynergies(missing, ctx)), [])
  const allowed = ctxWith([DAMAGE_2, CRIT_3, POWER_4], withAttribute(ctx.account, 'militia', 'ascSynergyHeroReduction', 1))
  // With the owner's allowance: the 3-hero slot needs one of two partners, the 4-hero slot two of three;
  // the 2-hero slot is unchanged.
  assert.deepEqual(activeIds(activeSynergies(missing, allowed)), ['militia:15:skillPower_global@0', 'militia:2:critChance_global@0'])
  const twoMissing = team(['militia', 0], ['scout', 1], ['druid', 5], ['viking', 6])
  assert.deepEqual(activeIds(activeSynergies(twoMissing, allowed)), ['militia:2:critChance_global@0'])
})

test('a hero listed twice in a 4-hero slot needs two instances in reach', () => {
  // In slots 15 and 16 each member takes one role only (aggregation.json activation.roles).
  const ctx = ctxWith([synergy('militia', 16, ['militia', 'viking', 'scout'], 'skillPower_global', 2)])
  assert.deepEqual(activeIds(activeSynergies(team(['militia', 0], ['scout', 1], ['viking', 2]), ctx)), [])
  assert.deepEqual(activeIds(activeSynergies(team(['militia', 0], ['scout', 1], ['viking', 2], ['militia', 3]), ctx)), [
    'militia:16:skillPower_global@0', 'militia:16:skillPower_global@3',
  ])
})

test('member below slot rank tier -> inactive', () => {
  const owned = [SPEED_TIER, synergy('militia', 1, ['druid'], 'damage_global', 10)]
  const gameData = syntheticGameData(HEROES, owned)
  const tier = models.aggregation.activation.memberRank.tiers.find((entry) => entry.slots.includes(3)).rank
  const members = team(['militia', 0], ['druid', 1])
  const at = (druidRank, militiaRank = HIGH_RANK) => {
    const account = withHero(withHero(neutralAccount(gameData), 'druid', { rank: druidRank }), 'militia', { rank: militiaRank })
    return activeIds(activeSynergies(members, context(gameData, MAP, account)))
  }
  // Slot 1 has no rank check; slot 3 needs the tier on every member, the owner included.
  assert.deepEqual(at(tier - 1), ['militia:1:damage_global@0'])
  assert.deepEqual(at(tier), ['militia:1:damage_global@0', 'militia:3:attSpeed_global@0'])
  assert.deepEqual(at(HIGH_RANK, tier - 1), ['militia:1:damage_global@0'])
})

test('tycoon x9 multiplies every synergy amount by 1.05^9 before rounding', () => {
  // A base where float32 and double part: 1958 × 1.05^9 is 3037.4998 in float32 and 3037.5006 in double.
  // 3088 × 1.05^9 is 4790.5 in float32 (4791) and 4790.49995 when the float32 factors are multiplied in double.
  const owned = [
    synergy('militia', 1, ['viking'], 'damage_global', 1958),
    synergy('militia', 2, ['viking', 'scout'], 'critChance_global', 300),
    synergy('militia', 3, ['viking'], 'attSpeed_global', 3088),
  ]
  const ctx = ctxWith(owned)
  const tycoons = [['militia', 0], ['scout', 1], ['scout', 3], ['scout', 4], ['scout', 6], ['scout', 7], ['scout', 8], ['scout', 9], ['druid', 5]]
  const members = team(...tycoons.map(([heroId, slot]) => [heroId, slot, 'tycoon']), ['viking', 2])
  // The druid on slot 5 is out of reach but still counts: the style terms are team terms.
  const tycoon = models.styles.styles.tycoon.team.find((term) => term.field === 'combatStyleSynergyAll')
  let multiplier = f(1)
  for (let i = 0; i < 9; i += 1) multiplier = f(multiplier * f(tycoon.value))
  const expected = (base) => bbp(f(f(base) * multiplier))
  const amounts = Object.fromEntries(activeSynergies(members, ctx).map((entry) => [entry.synergyId, entry.amount]))
  assert.deepEqual(amounts, {
    'militia:1:damage_global': expected(1958), 'militia:2:critChance_global': expected(300), 'militia:3:attSpeed_global': expected(3088),
  })
  assert.equal(amounts['militia:1:damage_global'], 3037)
  assert.equal(Math.round(1958 * tycoon.value ** 9), 3038, 'the double product would round up')
  assert.equal(amounts['militia:3:attSpeed_global'], 4791)
  assert.equal(Math.floor(3088 * multiplier + 0.5), 4790, 'the product kept in double would round down')
  assert.equal(aggregate(members, activeSynergies(members, ctx), ctx).global.combatStyleSynergyAll, multiplier)
})

test('mulPct effects multiply (1+x/100) per activation; addPoints sum', () => {
  const SPEED_18 = synergy('militia', 5, ['viking'], 'attSpeed_global', 18)
  const ctx = ctxWith([DAMAGE_2, CRIT_3, PERSONAL_3, SPEED_18])
  assert.equal(models.aggregation.effects.damage_global.op, 'mulPct')
  assert.equal(models.aggregation.effects.critChance_global.op, 'addPoints')
  const members = team(['militia', 0], ['militia', 1], ['viking', 2], ['scout', 3])
  const result = aggregate(members, activeSynergies(members, ctx), ctx)
  // (float)amount × 0.01f, as the game stores it.
  const step = f(1 + f(f(0.01) * DAMAGE_2.amount))
  assert.equal(result.global.synergyDamageAll, f(f(1 * step) * step))
  assert.equal(result.global.synergyCritChanceAll, 2 * CRIT_3.amount)
  // 18 % as 18 × 0.01f is 1.17999995 in float32; 18 / 100 would give 1.18000007.
  const step18 = f(1 + f(f(0.01) * SPEED_18.amount))
  assert.equal(result.global.synergyAttSpeedAll, f(step18 * step18))
  assert.notEqual(step18, f(1 + f(SPEED_18.amount / 100)))
  // A personal effect goes to each owner instance only.
  const personal = f(1 + f(f(0.01) * PERSONAL_3.amount))
  assert.equal(result.personal[0].synergyDamageSolo, personal)
  assert.equal(result.personal[1].synergyDamageSolo, personal)
  assert.equal(result.personal[2].synergyDamageSolo, 1)
})

test('skill power = round((G+P)·M); uptime formula from model', () => {
  const gameData = syntheticGameData(HEROES, [])
  const termOf = (id) => models.skillPower.terms.find((term) => term.id === id)
  let account = withLevels(neutralAccount(gameData), { prestigeSkillPower: 3, runeMasterSkillPowerPct: 6 })
  account = withAttribute(account, 'militia', 'rankSkillPower', 22)
  const ctx = context(gameData, MAP, account)
  const stats = heroStats(team(['militia', 0])[0], aggregate(team(['militia', 0]), [], ctx), ctx)
  // G = 3 (prestige, perLevel 1), P = 22 (rank attribute), M = 1 + 0.01 × 6 (rune master), in float32.
  const gp = termOf('prestigeSkillPower').perLevel * 3 + termOf('rankSkillPower').perLevel * 22
  const m = f(1 + f(f(termOf('runeMaster').perLevel) * 6))
  assert.equal(stats.skillPower, bbp(f(f(gp) * m)))
  const example = models.skillPower.arithmetic.examples[0]
  assert.deepEqual([gp, stats.skillPower], [example.gp, example.sp], 'the table example: 26 in float32, 27 in double')

  // Militia casts once per cooldown (castRate): 1 / (A + (1 − p)·C/r + W), W = 0.5 / attSpeed.
  const timing = models.skillsDamage.skills.militia.timing
  assert.equal(models.skillTiming.uptime.forms.castRate.formula, '1 / (A + (1 - p)*C/r + W)')
  assert.equal(models.skillPower.symbols.W.formula, '0.5 / attSpeed')
  const attSpeed = gameData.heroes.find((hero) => hero.id === 'militia').baseAttSpeed
  assert.equal(stats.skillUptime, 1 / (timing.activeBase + timing.cooldownBase + 0.5 / attSpeed))
  assert.equal(stats.skill.uptimeForm, 'castRate')
})

test('support hero dps is 0', () => {
  const ctx = ctxWith([DAMAGE_2])
  const members = team(['militia', 0, 'balanced', { skillSupport: true }], ['viking', 2])
  const result = evaluateCore(members, ctx)
  const [militia, viking] = result.heroes
  assert.deepEqual(militia.dps, BIG_ZERO)
  assert.ok(viking.dps.mantissa > 0)
  // A Skill Support hero keeps its synergies and its other stats.
  assert.deepEqual(activeIds(result.active), ['militia:1:damage_global@0'])
  assert.ok(militia.attackSpeed > 0 && militia.skillUptime > 0)
})
