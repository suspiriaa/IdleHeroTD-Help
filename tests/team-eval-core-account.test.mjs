// The account side of the team evaluator: account levels and flags enter through the terms of the
// model tables, placement-slot bonuses and map perks act only where the tables say, a member's own
// level counts its milestones, and a style below its unlock rank falls back. Expected values are
// worked out by hand from the tables.
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  HIGH_RANK, bbp, context, evaluator, f, models, neutralAccount, synergy, syntheticGameData, syntheticMap, team, withHero, withLevels,
} from './fixtures/team-eval-fixture.mjs'

const { activeSynergies, aggregate, evaluateCore, heroStats, teamBase } = evaluator

const MAP = syntheticMap([[0, 0], [1, 0], [0, 1], [1, 1], [0, -1], [10, 0], [4, 0], [3.6, 0], [0, -2], [-1, 0]])
const HEROES = ['militia', 'viking', 'scout']
const gameData = syntheticGameData(HEROES, [synergy('militia', 1, ['viking'], 'damage_global', 10)])
const base = neutralAccount(gameData)
const militiaRange = f(4 * f(gameData.heroes[0].baseRangeRatio))

const statsOf = (account, members = team(['militia', 0]), mapIndex = 0) => {
  const ctx = context(gameData, MAP, account, mapIndex)
  const result = evaluateCore(members, ctx)
  return { ctx, result, militia: result.heroes[0] }
}
const rangeTerm = (id) => models.styles.rangeRule.terms.find((term) => term.id === id)
const accountEntry = (field) => Object.values(models.goalsAccount).flatMap((table) => table.entries).find((entry) => entry.field === field)

test('account levels enter through their table terms: attack speed, range and synergy research', () => {
  const k = accountEntry('researchAttSpeed').k
  const research = rangeTerm('prestigeRange').perLevel
  const synergyTerm = models.aggregation.amount.synergy.terms.find((term) => term.id === 'researchSynergyBonus')
  const account = withLevels(base, { researchAttSpeed: 10, prestigeRange: 10, researchSynergyBonus: 50 })
  const { militia, result } = statsOf(account, team(['militia', 0], ['viking', 2]))
  assert.equal(militia.attackSpeed, f(f(1 * f(1 + f(f(k) * 10))) * 1))
  assert.equal(militia.rangeWorld, f(f(militiaRange * f(1 + f(f(research) * 10))) * 1))
  // The synergy amount: 10 × (1 + 0.01 × 50) = 15.
  assert.equal(result.active[0].amount, bbp(f(f(10) * f(1 + f(f(synergyTerm.perLevel) * 50)))))
})

test('placement bonuses count from their best wave gate and for the hero on that slot only', () => {
  const bonus = models.goalsMaps.placementBonuses.bonuses.find((entry) => entry.bonus === 'damage')
  const gate = models.goalsMaps.placementBonuses.rules.find((rule) => rule.term === 'waveGate').value
  const slots = { 0: [{ bonus: 'damage', level: 4 }, { bonus: 'empty', level: 0 }] }
  const members = team(['militia', 0], ['militia', 1])
  const below = statsOf({ ...base, placementSlots: slots, bestWave: gate - 1 }, members).result.heroes
  const above = statsOf({ ...base, placementSlots: slots, bestWave: gate }, members).result.heroes
  const log = (hero) => hero.dps.exponent + Math.log10(hero.dps.mantissa)
  assert.ok(Math.abs(log(below[0]) - log(below[1])) < 1e-12)
  const factor = f(1 + f(f(0.01) * bonus.cell.statAmt * 4))
  assert.ok(Math.abs(log(above[0]) - log(above[1]) - Math.log10(factor)) < 1e-9)
})

test('a map perk acts on its own map while equipped', () => {
  const perk = models.goalsMaps.mapPerks.perks.find((entry) => entry.perk === 'map1_range')
  const term = rangeTerm('mapPerkRange')
  const level = 5
  const value = bbp(f(f(perk.cell.baseAmt + perk.cell.statAmt * level) * 1))
  const equipped = { ...base, mapPerkLevels: { [perk.perk]: level }, mapPerksEquipped: { [perk.onMapNum]: [perk.perk] } }
  assert.equal(statsOf(equipped).militia.rangeWorld, f(militiaRange * f(1 + f(f(term.perLevel) * value))))
  assert.equal(statsOf({ ...equipped, mapPerksEquipped: {} }).militia.rangeWorld, militiaRange)
  // Equipped on another map too, the perk does not act there.
  const other = perk.onMapNum + 1
  const otherMap = { ...MAP, maps: [{ ...MAP.maps[0], index: other }] }
  const elsewhere = context(gameData, otherMap, { ...equipped, mapPerksEquipped: { [perk.onMapNum]: [perk.perk], [other]: [perk.perk] } }, other)
  assert.equal(heroStats(team(['militia', 0])[0], aggregate(team(['militia', 0]), [], elsewhere), elsewhere).rangeWorld, militiaRange)
})

test('a member\'s own level counts its milestones, else the account level of the hero', () => {
  const withMilestones = syntheticGameData(['viking'], [], { keepMilestones: true })
  const viking = withMilestones.heroes[0]
  const ctx = context(withMilestones, MAP, neutralAccount(withMilestones, HIGH_RANK, 6000))
  const own = teamBase(team(['viking', 0, 'balanced', { level: viking.milestones[0].level }]), ctx)
  const account = teamBase(team(['viking', 0]), ctx)
  assert.equal(own.instances[0].level, viking.milestones[0].level)
  assert.equal(account.instances[0].level, 6000)
  // Only the first milestone (attack speed, personal) is reached at its own level.
  assert.equal(own.aggregates.personal[0].milestoneAttSpeedSolo, f(1 + f(f(0.01) * viking.milestones[0].baseAmount)))
  assert.equal(own.aggregates.personal[0].milestoneDamageSolo, 1)
  assert.ok(account.aggregates.personal[0].milestoneDamageSolo > 1)
})

test('a style below its unlock rank falls back to the style of enum value 0', () => {
  const unlock = gameData.combatStyleUnlockRanks.tycoon
  const members = team(['militia', 0, 'tycoon'], ['viking', 2])
  const low = context(gameData, MAP, withHero(base, 'militia', { rank: unlock - 1 }))
  const high = context(gameData, MAP, withHero(base, 'militia', { rank: unlock }))
  assert.equal(teamBase(members, low).instances[0].style, 'balanced')
  assert.equal(teamBase(members, low).aggregates.global.combatStyleSynergyAll, 1)
  assert.equal(teamBase(members, high).instances[0].style, 'tycoon')
  assert.equal(teamBase(members, high).aggregates.global.combatStyleSynergyAll, f(models.styles.styles.tycoon.team[0].value))
})

test('a list flag named only in the term text is read entry by entry', () => {
  // styleChallenge2: synergy slots 1 to 4 × 1.25 while fontStyleChallengeCompleted[2] is set.
  const term = models.aggregation.amount.synergy.terms.find((entry) => entry.id === 'styleChallenge2')
  const members = team(['militia', 0], ['viking', 2])
  const slots = syntheticGameData(HEROES, [synergy('militia', 1, ['viking'], 'damage_global', 10), synergy('militia', 5, ['viking'], 'attSpeed_global', 10)])
  const amounts = (flags) => activeSynergies(members, context(slots, MAP, { ...base, flags: { ...base.flags, ...flags } })).map((entry) => entry.amount)
  assert.deepEqual(term.slots, [1, 4])
  // Slot 1 takes the factor, slot 5 is outside the term's slots.
  assert.deepEqual(amounts({ 'fontStyleChallengeCompleted[2]': true }), [bbp(f(f(10) * f(term.value))), 10])
  assert.deepEqual(amounts({ 'fontStyleChallengeCompleted[3]': true }), [10, 10])
})

test('a save carries the level damage of each active hero, from its highest-level copy', async () => {
  const { loadTsModule } = await import('../scripts/lib/load-engine.mjs')
  const { deriveTeamFields } = await loadTsModule('src/lib/team-account/fields.ts')
  const { readTeamAccount } = await loadTsModule('src/lib/team-account/read.ts')
  const { ACTIVE_LIST, buildSyntheticSave, loadGameData } = await import('./fixtures/team-account-fixture.mjs')
  const realData = loadGameData()
  const { raw } = buildSyntheticSave(deriveTeamFields(models))
  // Hero 3 is active twice (levels 9000 and 7013): the 9000 copy's 2.5e40 counts; hero 14 has 4e5.
  const dps = [{ mantissa: 2.5, exponent: 40 }, { mantissa: 4, exponent: 5 }, { mantissa: 7, exponent: 30 }]
  const active = raw[ACTIVE_LIST].map((text, at) => (at < dps.length ? JSON.stringify({ ...JSON.parse(text), levelDps_big: dps[at] }) : text))
  const account = readTeamAccount({ ...raw, [ACTIVE_LIST]: active }, models, realData)
  const heroes = account.heroes
  assert.ok(Math.abs(heroes[realData.heroes[3].id].levelDpsLog10 - (40 + Math.log10(2.5))) < 1e-12)
  assert.ok(Math.abs(heroes[realData.heroes[14].id].levelDpsLog10 - (5 + Math.log10(4))) < 1e-12)
  // A hero that is not active, or an entry without the field, has none.
  assert.equal(heroes[realData.heroes[0].id].levelDpsLog10, undefined)
  assert.equal(heroes[realData.heroes[29].id].levelDpsLog10, undefined)
})
