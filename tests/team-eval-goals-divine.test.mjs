// The divine tier of the gold, exp and energy proc chains (goals.json procRoll): after an ultra proc a
// divine roll multiplies the payout by D with chance d (gold ci::bfa and ci::bfb, exp ci::bfj and ci::bfk,
// energy ci::bfp and ci::bfq): E[x] = (1 − s)·x + s(1 − u)·R(xS) + s·u(1 − d)·R(xSU) + s·u·d·R(xSUD).
// Toy maps as in team-eval-goals-economy.test.mjs; a neutral account has no divine chance.
import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluator, log10Of, syntheticGameData, team, withLevels } from './fixtures/team-eval-fixture.mjs'
import { STRONG, TWO_LANES, accountAt, near, perWave, roundEven, toyContext, valueOf } from './fixtures/team-eval-goals-fixture.mjs'

const { evaluateCore, evaluateTeam, teamResult } = evaluator
const yieldOf = (members, goal, ctx) => evaluateTeam(members, goal, ctx, { factors: false }).yield
const two = () => team(['militia', 0, 'balanced', STRONG], ['militia', 1, 'balanced', STRONG])

// The expected payout of a base x with all four rolls (s, u, d as shares).
const chain = (x, s, S, u, U, d, D) => (1 - s) * x + s * (1 - u) * roundEven(x * S) + s * u * (1 - d) * roundEven(x * S * U) + s * u * d * roundEven(x * S * U * D)

test('exp: a divine roll after super and ultra procs multiplies the paid exp by 3 × (1 + 0.1 L)', () => {
  const gameData = syntheticGameData(['militia'], [])
  // prestigeBonusExpChance 100 (super), ultimusUltraExpChance 100 (ultra), tournDivineExpChance 50 (divine):
  // S = U = 3, D = 3 × (1 + 0.1 × 10) = 6 with supTechDivineExpAmount 10. bel 1, a boss pays bfg 10.
  const base = { prestigeBonusExpChance: 100, ultimusUltraExpChance: 100 }
  const withDivine = withLevels(accountAt(gameData), { ...base, tournDivineExpChance: 50, supTechDivineExpAmount: 10 })
  const expected = perWave(chain(1, 1, 3, 1, 3, 0.5, 6), chain(10, 1, 3, 1, 3, 0.5, 6))
  assert.ok(near(valueOf(yieldOf(two(), 'exp', toyContext(gameData, TWO_LANES, withDivine)).valueLog10), expected, 1e-12), 'with divine')
  // no divine chance: the three-tier result, whatever the divine amount
  const none = withLevels(accountAt(gameData), { ...base, supTechDivineExpAmount: 10 })
  assert.ok(near(valueOf(yieldOf(two(), 'exp', toyContext(gameData, TWO_LANES, none)).valueLog10), perWave(9, 90), 1e-12), 'without')
})

test('exp: the divine roll needs the ultra proc, and the chance overflow raises its amount', () => {
  const gameData = syntheticGameData(['militia'], [])
  // super 100 but no ultra: a divine chance changes nothing
  const noUltra = withLevels(accountAt(gameData), { prestigeBonusExpChance: 100, tournDivineExpChance: 100 })
  assert.ok(near(valueOf(yieldOf(two(), 'exp', toyContext(gameData, TWO_LANES, noUltra)).valueLog10), perWave(3, 30), 1e-12))
  // divine chance 110: every kill rolls it, D = 3 × (1 + 0.05 × 10) = 4.5 (goals.json chanceOverflow)
  const over = withLevels(accountAt(gameData), { prestigeBonusExpChance: 100, ultimusUltraExpChance: 100, tournDivineExpChance: 110 })
  assert.ok(near(valueOf(yieldOf(two(), 'exp', toyContext(gameData, TWO_LANES, over)).valueLog10), perWave(roundEven(9 * 4.5), roundEven(90 * 4.5)), 1e-12))
})

test('gold: a divine roll multiplies the paid gold by ci::bfb', () => {
  const gameData = syntheticGameData(['militia'], [])
  const base = { prestigeBonusGoldChance: 100, prestigeUltraGoldChance: 100 }
  const ctxOf = (levels) => toyContext(gameData, TWO_LANES, withLevels(accountAt(gameData, 50), { ...base, ...levels }))
  const three = valueOf(yieldOf(two(), 'gold', ctxOf({})).valueLog10)
  // d = 1, D = 3 × (1 + 0.1 × 10) = 6: every payout × 6 (a payout is large enough for the rounding to vanish)
  const divine = valueOf(yieldOf(two(), 'gold', ctxOf({ techDivineGoldChance: 100, ticketDivineGoldAmount: 10 })).valueLog10)
  assert.ok(near(divine / three, 6, 1e-3), `${divine / three}`)
  const half = valueOf(yieldOf(two(), 'gold', ctxOf({ techDivineGoldChance: 50, ticketDivineGoldAmount: 10 })).valueLog10)
  assert.ok(near(half / three, 3.5, 1e-3), `${half / three}`)
  // chance 0: the same value as without the divine terms (its amount alone changes nothing)
  assert.equal(yieldOf(two(), 'gold', ctxOf({ ticketDivineGoldAmount: 10 })).valueLog10, yieldOf(two(), 'gold', ctxOf({})).valueLog10)
})

test('energy: the wave payout and esub (ci::bfx) take the divine roll', () => {
  const gameData = syntheticGameData(['militia', 'arbalest'], [])
  // prestigeBonusEnergyChance 100 and prestigeUltraEnergyChance 100 (S = U = 3), ultimusDivineEnergyChance 50
  // (D = 3): a new wave pays chain(1, ...) = 0.5 × 9 + 0.5 × 27 = 18; esub = max(1, 0.5 × 9 + 0.5 × 27) = 18.
  const account = withLevels(accountAt(gameData), { prestigeBonusEnergyChance: 100, prestigeUltraEnergyChance: 100, ultimusDivineEnergyChance: 50 })
  const ctx = toyContext(gameData, TWO_LANES, account)
  assert.ok(near(valueOf(yieldOf(two(), 'energy', ctx).valueLog10), chain(1, 1, 3, 1, 3, 0.5, 3), 1e-12))
  // the arbalest mark pays Round((1 + sp) × esub) per marked kill, esub = 18
  const members = [...two(), ...team(['arbalest', 3, 'balanced', { skillSupport: true }])]
  const arbalest = evaluateCore(members, ctx).heroes[2]
  const { kills } = teamResult(members, 'energy', ctx, { info: false })
  let marked = 0
  let all = 0
  for (const { enemy, kills: outcomes } of kills.enemies) {
    for (const kill of outcomes) {
      if (kill.lane !== 0) continue
      all += enemy.perWave * kill.weight
      if (kill.marks?.includes(2)) marked += enemy.perWave * kill.weight
    }
  }
  assert.ok(marked > 0 && marked < all)
  const mark = Math.round(18 * (1 + arbalest.skillPower))
  const expected = chain(1, 1, 3, 1, 3, 0.5, 3) + 15.1 * 0.5 * (marked / all) * mark
  assert.ok(near(valueOf(yieldOf(members, 'energy', ctx).valueLog10), expected, 1e-9), `${valueOf(yieldOf(members, 'energy', ctx).valueLog10)} vs ${expected}`)
})

test('v17.1 account terms: prestigeKillGold8, researchDmg7 and runeMasterRankExpPct 0.02 apply through the account tables', () => {
  const gameData = syntheticGameData(['militia'], [])
  const members = team(['militia', 0, 'balanced', { levelDpsLog10: 400 }], ['militia', 1, 'balanced', { levelDpsLog10: 400 }])
  const at = (levels, wave = 500) => toyContext(gameData, TWO_LANES, withLevels(accountAt(gameData, wave), levels))
  // cf::bbh: the wave gold × (1 + 1.5 × prestigeKillGold8)
  const goldBase = valueOf(yieldOf(members, 'gold', at({})).valueLog10)
  const gold = valueOf(yieldOf(members, 'gold', at({ prestigeKillGold8: 2 })).valueLog10)
  assert.ok(near(gold / goldBase, 4, 1e-3), `${gold / goldBase}`)
  // cl::bks: the global damage × (1 + 1.25 × researchDmg7)
  const dpsLog10 = (levels) => log10Of(evaluateCore(members, at(levels, 1)).heroes[0].dps)
  assert.ok(Math.abs(dpsLog10({ researchDmg7: 4 }) - dpsLog10({}) - Math.log10(6)) < 1e-9, `${dpsLog10({ researchDmg7: 4 }) - dpsLog10({})}`)
  // ci::bfe: the kill exp multiplier × (1 + 0.02 × runeMasterRankExpPct) (it was 0.01 in v17.02)
  const multOf = (levels) => evaluateCore(members, at(levels, 1)).heroes[0].killExpMult
  assert.ok(near(multOf({ runeMasterRankExpPct: 50 }) / multOf({}), 2, 1e-6), `${multOf({ runeMasterRankExpPct: 50 }) / multOf({})}`)
})
