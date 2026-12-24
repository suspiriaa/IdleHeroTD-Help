// The mastery terms of live hits the race and the wave simulation play (skill-mastery.json):
// - scout castHitMultiplier: with mastery level L the cast shot is the cast hit × 2.5·mp·L, and every live
//   enemy within the radius 4 of its target takes that same hit (by::zt IL_0958-IL_0A24), the shape of the
//   sniper's cast shot;
// - praetorian ultraCritDamage (whens liveHits): every live hit of a praetorian with mastery rolls its ultra
//   crit with the damage × (1 + 1.5·mp·L) (cl::bko → cl::bli(true)); the wave simulation rolls it. The expected
//   DPS cl::bkq, the damage goal and the clear test call cl::bli(false) and stay as they are, and the closed
//   form's many-hit DPS keeps that crit too (the term's closedForm model choice).
// Everything else of the damage mastery stays out (notModelled damageMastery).
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { context, evaluator, models, realGameData, realMapData, withHero } from './fixtures/team-eval-fixture.mjs'
import { laneMap, STRAIGHT, toyContext, toyData } from './fixtures/team-sim-fixture.mjs'

const { buildWorld } = await loadTsModule('src/lib/team-sim/index.ts')
const { neutralTeamAccount } = await loadTsModule('src/lib/team-account/neutral.ts')
const { critExpectation, critShares } = await loadTsModule('src/lib/team-eval/stats.ts')
const { tablesOf } = await loadTsModule('src/lib/team-eval/tables.ts')
const { evaluateCore, evaluateTeam, lanesOf, shootersOf, teamKills } = evaluator

const f32 = Math.fround
const DT = 1 / 60
const data = toyData(['scout', 'sniper', 'praetorian', 'titan'], ['scout', 'sniper'])
const MAP = laneMap([[10, 0], [12, 0]], [STRAIGHT])
const scoutTeam = [{ heroId: 'scout', slot: 0, style: 'balanced' }]
const withMastery = (ctx, heroId, level) => ({ ...ctx, account: withHero(ctx.account, heroId, { masteryLevel: level }) })
const SCOUT = models.skillMastery.mastery.scout
const PRAETORIAN_LIVE = models.skillMastery.mastery.praetorian.also.find((term) => term.when === 'liveHits')

/** perLevel × mp × L in float32, in the order of the IL (form perLevel*mp*L). */
const masteryValue = (perLevel, mp, level) => f32(f32(f32(perLevel) * mp) * level)

test('a scout with mastery multiplies its cast shot by 2.5·mp·L and reaches every enemy within 4 of the target, in the race', () => {
  const plainCtx = toyContext(data, MAP)
  const plain = teamKills(evaluateCore(scoutTeam, plainCtx), plainCtx)
  assert.deepEqual([plain.members[0].castMultiplier, plain.members[0].skill.mode, plain.members[0].skill.radius], [plain.heroes[0].skill.value, 'castShot', 0])
  for (const level of [1, 2, 10]) {
    const ctx = withMastery(plainCtx, 'scout', level)
    const kills = teamKills(evaluateCore(scoutTeam, ctx), ctx)
    const [hero] = kills.heroes
    const factor = masteryValue(SCOUT.perLevel, hero.skill.masteryPower, level)
    assert.equal(kills.members[0].castMultiplier, hero.skill.value * factor, `L ${level}`)
    assert.equal(kills.members[0].skill.radius, SCOUT.radius.value, `L ${level}`)
  }
  assert.equal(SCOUT.radius.value, 4)
})

test('a scout with mastery multiplies its cast shot and reaches every enemy within 4, in the wave simulation', () => {
  const plainCtx = toyContext(data, MAP)
  const plain = buildWorld(scoutTeam, plainCtx, DT, 1).heroes[0].skill
  const ctx = withMastery(plainCtx, 'scout', 3)
  const [hero] = evaluateCore(scoutTeam, ctx).heroes
  const mastered = buildWorld(scoutTeam, ctx, DT, 1).heroes[0].skill
  assert.deepEqual([plain.mode, plain.value, plain.radius], ['castShot', hero.skill.value, 0])
  assert.deepEqual([mastered.mode, mastered.value, mastered.radius], ['castShot', hero.skill.value * masteryValue(SCOUT.perLevel, hero.skill.masteryPower, 3), 4])
})

test('the sniper keeps its own cast shot: its mastery is the instant cooldown chance', () => {
  const team = [{ heroId: 'sniper', slot: 0, style: 'balanced' }]
  const plainCtx = toyContext(data, MAP)
  const ctx = withMastery(plainCtx, 'sniper', 10)
  const plain = teamKills(evaluateCore(team, plainCtx), plainCtx).members[0]
  const mastered = teamKills(evaluateCore(team, ctx), ctx).members[0]
  assert.deepEqual([mastered.castMultiplier, mastered.skill.radius], [plain.castMultiplier, plain.skill.radius])
})

// Praetorians at a neutral account of high rank and level, in the legionnaire style (a super crit chance, styles.json), so the ultra tier is reached.
const realCtx = (level) => {
  const account = neutralTeamAccount(3139, 6000, realGameData, models, 5000)
  return context(realGameData, realMapData, withHero(account, 'praetorian', { masteryLevel: level }), 0)
}
const PRAETORIANS = [0, 1, 2].map((slot) => ({ heroId: 'praetorian', slot, style: 'legionnaire' }))

test('a praetorian with mastery rolls its live ultra crits × (1 + 1.5·mp·L); its expected DPS stays cl::bkq', () => {
  const plain = evaluateCore(PRAETORIANS, realCtx(0)).heroes[0]
  assert.equal(plain.liveCrit, undefined, 'no live term at mastery 0')
  const tables = tablesOf(models)
  for (const level of [1, 4, 10]) {
    const hero = evaluateCore(PRAETORIANS, realCtx(level)).heroes[0]
    const factor = f32(1 + masteryValue(PRAETORIAN_LIVE.perLevel, hero.skill.masteryPower, level))
    assert.deepEqual(hero.crit, plain.crit, `L ${level}: the crit of cl::bkq`)
    assert.deepEqual(hero.dps, plain.dps, `L ${level}: the expected DPS`)
    assert.equal(hero.liveCrit.ultraDamage, plain.crit.ultraDamage * factor, `L ${level}`)
    const { ultraDamage, expectation, ...rest } = hero.liveCrit
    const { ultraDamage: u0, expectation: e0, ...rest0 } = plain.crit
    assert.deepEqual(rest, rest0, `L ${level}: the other crit stats`)
    const [c, s, u, d] = critShares(tables, hero.liveCrit)
    const weights = [f32(1 - c), f32(c * f32(1 - s)), f32(f32(c * s) * f32(1 - u)), f32(f32(f32(c * s) * u) * f32(1 - d)), f32(f32(f32(c * s) * u) * d)]
    const live = critExpectation(weights, [hero.liveCrit.damage, hero.liveCrit.superDamage, ultraDamage, hero.liveCrit.divineDamage])
    assert.equal(expectation, live, `L ${level}: the expectation of the live roll`)
    assert.ok(s > 0 && u > 0 && expectation > e0, `L ${level}: super and ultra crits occur (s ${s}, u ${u}) and the live expectation rises`)
  }
})

test('the damage goal and the clear test of a praetorian team do not move with its mastery', () => {
  const plain = evaluateTeam(PRAETORIANS, 'dps', realCtx(0), { factors: false }).yield
  const mastered = evaluateTeam(PRAETORIANS, 'dps', realCtx(10), { factors: false }).yield
  assert.deepEqual([mastered.valueLog10, mastered.clears, mastered.clearRatioLog10], [plain.valueLog10, plain.clears, plain.clearRatioLog10])
})

test('the closed form weighs a shooter by the expected DPS of cl::bkq, whatever its live crit', () => {
  const base = { slot: 0, heroId: 'h0', rangeWorld: 5, attackSpeed: 2, dps: { mantissa: 3, exponent: 4 }, crit: { expectation: 1.5 } }
  const [plain] = shootersOf([base], [{ x: 10, z: 0 }], lanesOf(MAP, 0))
  const [live] = shootersOf([{ ...base, liveCrit: { expectation: 6 } }], [{ x: 10, z: 0 }], lanesOf(MAP, 0))
  assert.deepEqual([live.dpsLog10, live.hitLog10], [plain.dpsLog10, plain.hitLog10])
  assert.equal(plain.dpsLog10, Math.log10(3e4))
  assert.equal(plain.hitLog10, Math.log10(3e4) - Math.log10(1.5) - Math.log10(2))
})

test('the wave simulation rolls a praetorian ultra crit with the live damage', () => {
  for (const level of [0, 3]) {
    const ctx = realCtx(level)
    const [hero] = evaluateCore(PRAETORIANS, ctx).heroes
    const world = buildWorld(PRAETORIANS, ctx, DT, 1)
    assert.equal(hero.liveCrit === undefined, level === 0, `L ${level}: a live crit with mastery`)
    const live = hero.liveCrit ?? hero.crit
    assert.deepEqual(world.heroes[0].critDamage, [live.damage, live.superDamage, live.ultraDamage, live.divineDamage], `L ${level}`)
  }
  const titanCtx = { ...toyContext(data, MAP), account: withHero(toyContext(data, MAP).account, 'titan', { masteryLevel: 10 }) }
  const [titan] = evaluateCore([{ heroId: 'titan', slot: 0, style: 'balanced' }], titanCtx).heroes
  assert.equal(titan.liveCrit, undefined, 'the titan ultra crit terms are buffs of its window, left out')
})

test('a hero whose damage mastery stays out (notModelled damageMastery) plays the same at mastery 10 as at 0', () => {
  const heroes = ['warlord', 'necromancer', 'titan']
  const toy = toyData(heroes, [])
  const team = heroes.map((heroId, slot) => ({ heroId, slot, style: 'balanced' }))
  const plainCtx = toyContext(toy, laneMap([[10, 0], [12, 0], [14, 0]], [STRAIGHT]))
  const ctx = heroes.reduce((acc, heroId) => withMastery(acc, heroId, 10), plainCtx)
  const strip = (kills) => kills.members.map(({ castMultiplier, skill }) => ({ castMultiplier, skill }))
  assert.deepEqual(strip(teamKills(evaluateCore(team, ctx), ctx)), strip(teamKills(evaluateCore(team, plainCtx), plainCtx)))
  const sim = (c) => buildWorld(team, c, DT, 1).heroes.map(({ crit, critDamage, skill }) => ({ crit, critDamage, skill }))
  assert.deepEqual(sim(ctx), sim(plainCtx))
  assert.ok(evaluateCore(team, ctx).heroes.every((hero) => hero.liveCrit === undefined))
})
