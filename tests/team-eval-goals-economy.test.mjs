// Exp, gold and energy yields on toy maps with literal anchors: the killer's own terms, the procs and
// their overflow, the Mimic Chest, the trainer, the veteran share, the sovereign aura, the gold boss,
// the arbalest mark and mastery, the power mage and the purchase flags. A neutral account, heroes without
// milestones and synergies; two lanes far apart, each killed at its entry by one hero (shares 1/2), so
// every factor is known. Expected numbers come from the table constants named in the comments.
import assert from 'node:assert/strict'
import test from 'node:test'
import { evaluator, models, syntheticGameData, team, withAttribute, withFlags, withHero, withLevels } from './fixtures/team-eval-fixture.mjs'
import { STRONG, TWO_LANES, WAVE_SECONDS, accountAt, bbp, laneMap, near, perWave, procs, toyContext, valueOf } from './fixtures/team-eval-goals-fixture.mjs'

const { evaluateCore, evaluateTeam, tagTiming, teamResult } = evaluator
const f = Math.fround
const yieldOf = (members, goal, ctx) => evaluateTeam(members, goal, ctx, { factors: false }).yield
const infoOf = (result, id) => result.info.find((line) => line.id === id).valueLog10
const two = (left = 'balanced', right = 'balanced') => team(['militia', 0, left, STRONG], ['militia', 1, right, STRONG])
// The uptime of an aura or mark hero (team index) measured on the waves the team plays (tag-timing.ts).
const uptimeOf = (members, goal, ctx, index) => tagTiming(teamResult(members, goal, ctx, { info: false }).kills, index).uptime
// The share of lane A's enemies (lane 0, weight 1/2) the one-shot race played with the mark of team index `index`.
function markedShare(members, goal, ctx, index) {
  const { kills } = teamResult(members, goal, ctx, { info: false })
  let marked = 0
  let all = 0
  for (const { enemy, kills: outcomes } of kills.enemies) {
    for (const kill of outcomes) {
      if (kill.lane !== 0) continue
      all += enemy.perWave * kill.weight
      if (kill.marks?.includes(index)) marked += enemy.perWave * kill.weight
    }
  }
  return marked / all
}

test('exp: an expFactory killer on one lane and a balanced one on the other pay 18.353 per new wave', () => {
  const gameData = syntheticGameData(['militia'], [])
  // expFactory (styles.json): super exp + 10, ultra exp + 3, boss exp × 2. bel 1; a normal kill
  // 0.9 + 0.097 × 3 + 0.003 × 9 = 1.218, a boss (bfg 20) 24.36: 20.706 per wave; balanced 16.
  const result = yieldOf(two('expFactory'), 'exp', toyContext(gameData, TWO_LANES))
  assert.ok(near(perWave(procs(1, 0.1, 3, 0.03, 3), procs(20, 0.1, 3, 0.03, 3)), 20.706))
  assert.ok(near(valueOf(result.valueLog10), 18.353))
})

test('exp: the trainer pays every active hero bel × bfq', () => {
  const gameData = syntheticGameData(['militia'], [])
  // rankKillExp 2: bel = Round(1 + 4) = 5; bfq 250 (goals.json trainerExp): 1250 per militia, two copies.
  const account = withAttribute(accountAt(gameData), 'militia', 'rankKillExp', 2)
  const result = yieldOf(two(), 'exp', toyContext(gameData, TWO_LANES, account))
  assert.ok(near(valueOf(infoOf(result, 'trainerExp:militia')), 2500))
  assert.ok(near(valueOf(infoOf(result, 'boss:expBoss')), 2500))
  assert.ok(near(valueOf(result.valueLog10), perWave(5, 50)))
})

test('exp: bel is rounded before the boss factor', () => {
  const gameData = syntheticGameData(['militia'], [])
  // Two tycoons: combatStyleRankExpAll 1.05f × 1.05f (styles.json), so ben = 1.1025; with rankKillExp 2,
  // (1 + 4) × 1.1025 = 5.5125 and bel = 6: a boss pays 6 × bfg 10 = 60, not Round(55.125) = 55.
  const account = withAttribute(accountAt(gameData), 'militia', 'rankKillExp', 2)
  assert.ok(near(valueOf(yieldOf(two('tycoon', 'tycoon'), 'exp', toyContext(gameData, TWO_LANES, account)).valueLog10), perWave(6, 60)))
})

test('exp: a Mimic Chest boss pays × bho', () => {
  const gameData = syntheticGameData(['militia'], [])
  // runeMasterMimicChance 10: 10 % of the 0.1 boss per wave is the Mimic Chest, exp × bho 2: 15 + 0.09 × 10 + 0.01 × 20.
  const account = withLevels(accountAt(gameData), { runeMasterMimicChance: 10 })
  assert.ok(near(valueOf(yieldOf(two(), 'exp', toyContext(gameData, TWO_LANES, account)).valueLog10), 16.1))
})

test('exp: a super exp chance above 100 raises the amount by the chance overflow', () => {
  const gameData = syntheticGameData(['militia'], [])
  // prestigeBonusExpChance 110 (ci::beo): every kill procs, S = 3 × (1 + 0.05 × 10) = 4.5 (goals.json
  // chanceOverflow): Round(4.5) = 4 a normal kill, Round(45) a boss.
  const account = withLevels(accountAt(gameData), { prestigeBonusExpChance: 110 })
  assert.ok(near(valueOf(yieldOf(two(), 'exp', toyContext(gameData, TWO_LANES, account)).valueLog10), perWave(4, 45)))
})

// The veteran aura (skills-economy.json): super exp chance 5 + round(0.2 sp) and, from the same veteran,
// the share chance 5 + round(0.5 sp): the paid exp goes to every other hero in that veteran's range too.
function veteranLane(veteran, others) {
  const s = (5 + bbp(f(0.2) * veteran.skillPower)) / 100
  const c = (5 + bbp(f(0.5) * veteran.skillPower)) / 100
  return (1 + others * c) * perWave(procs(1, s, 3), procs(10, s, 3))
}

test('exp: the veteran aura adds its super chance and shares the exp with the others in its own range', () => {
  const gameData = syntheticGameData(['militia', 'veteran'], [])
  const ctx = toyContext(gameData, TWO_LANES)
  // The veteran on slot 3 (2, 3), Skill Support, range 4 × 1.1 × 1.12 = 4.928: it reaches the deaths of
  // lane A (2.9, 0) and the killer on slot 0 (2, 1); it holds itself and the killer: one other hero.
  const members = [...two(), ...team(['veteran', 3, 'balanced', { skillSupport: true }])]
  const veteran = evaluateCore(members, ctx).heroes[2]
  const u = uptimeOf(members, 'exp', ctx, 2)
  assert.ok(u > 0 && u < veteran.skillUptime, `the cast waits for a live enemy in range: ${u} against ${veteran.skillUptime}`)
  const expected = 0.5 * 16 + 0.5 * ((1 - u) * 16 + u * veteranLane(veteran, 1))
  assert.ok(near(valueOf(yieldOf(members, 'exp', ctx).valueLog10), expected, 1e-12))
  // A Skill Support militia on slot 4 (6.5, 3) is 4.5 from the veteran (in its range) and 4.92 from the
  // killer (outside the killer's 3.6): the veteran's range counts, two other heroes share.
  const wider = [...members, ...team(['militia', 4, 'balanced', { skillSupport: true }])]
  const withSupport = 0.5 * 16 + 0.5 * ((1 - u) * 16 + u * veteranLane(veteran, 2))
  assert.ok(near(valueOf(yieldOf(wider, 'exp', ctx).valueLog10), withSupport, 1e-12))
})

test('exp: the veteran uptime from the wait measured by hand on the waves of one lane (16.57329)', () => {
  // One lane from (0, 0) to (20, 0), enemies 1 s apart after 0.1 s, walking 3 units a second.
  // The killer: a balanced samurai on slot 0 (2, 1), attack speed 1, no skill the race plays, range 3.744:
  // it covers the lane from the spawn on and kills in one. Its timer runs only while it has a target. Say it
  // fires at an enemy of age c; the hit lands f(c) later (the wind-up 0.4 / 1.25 and the flight, distance /
  // 15). If the next enemy, 1 s behind, has not spawned by then, the samurai waits with f(c) on its timer
  // and fires at that enemy 1 − f(c) after its spawn: c' = 1 − f(c). The death age c + f(c) → 1 at the fixed
  // point, where each hit lands just as the next enemy spawns (a wave start is the same: the first enemy
  // spawns 0.1 s after the last death). A second of age moves the target at most 3 units, so f changes by
  // at most 3 / 15 per second of age: each enemy brings c five times closer, and after the two burn-in waves
  // every counted enemy dies at age 1, arc a = 3.
  // The veteran on slot 1 (2, 3), Skill Support, range 4.928, covers the lane from the spawn to past a, so
  // it has a target from each spawn to that enemy's death 1 s later: a wave of n enemies gives one span
  // [start + 0.1, start + 0.1 + n], and the next wave starts at its end, a gap of 0.1 s. The race counts 3
  // phases × 6 waves from the reference wave 1: waves 1 … 18, n from goals-waves.json perK (k = wave mod 10).
  // The veteran kills none (cycling 0), so it needs one attack interval of target time: need = 1 / 0.8 =
  // 1.25 s. W at a ready time t: need inside a span with at least need of it left, need + 0.1 with less
  // left, and in a gap the time to the next span plus need; W̄ is the mean over t_k = horizon × (k + 0.5) /
  // 64. Its window uptime is u = A / (A + C / r + W̄) = 10 / (42 + W̄), and the yield of the lane
  // (1 − u) × 16 + u × veteranLane(veteran, 1).
  const gameData = syntheticGameData(['samurai', 'veteran'], [])
  const ctx = toyContext(gameData, laneMap([[2, 1], [2, 3]], [[[0, 0], [20, 0]]]))
  const members = team(['samurai', 0, 'balanced', STRONG], ['veteran', 1, 'balanced', { skillSupport: true }])
  const { core, kills } = teamResult(members, 'exp', ctx, { info: false })
  const veteran = core.heroes[1]
  assert.deepEqual([core.heroes[0].attackSpeed, kills.members[0].skill], [1, null])
  for (const { kills: outcomes } of kills.enemies) for (const kill of outcomes) assert.ok(Math.abs(kill.arc - 3) < 1e-9, String(kill.arc))
  const a = 3
  const { perK } = models.goalsWaves.waveComposition
  const counts = Array.from({ length: 18 }, (_, i) => {
    const entry = perK[String((1 + i) % 10)]
    return entry.tier1 + entry.tier2 + entry.tier3 + entry.boss
  })
  const spans = []
  let start = 0
  for (const n of counts) {
    spans.push([start + 0.1, start + 0.1 + (n - 1) + a / 3])
    start = spans[spans.length - 1][1]
  }
  const need = 1.25
  let sum = 0
  for (let k = 0; k < 64; k += 1) {
    const t = (start * (k + 0.5)) / 64
    const [from, to] = spans.find(([, end]) => t < end)
    sum += t >= from ? (to - t >= need ? need : need + 0.1) : from - t + need
  }
  assert.equal(veteran.attackSpeed, f(0.8))
  assert.deepEqual([veteran.skill.activeTime, veteran.skill.cooldown, veteran.skill.instantChance, veteran.skill.cooldownSpeed], [10, 32, 0, 1])
  const u = 10 / (42 + sum / 64)
  const expected = (1 - u) * 16 + u * veteranLane(veteran, 1)
  assert.ok(near(valueOf(yieldOf(members, 'exp', ctx).valueLog10), expected, 1e-12))
  assert.ok(near(expected, 16.57329, 1e-6))
  // The skill-less killer matters: a militia's area cast at a seeded point of its cycle kills some enemies at
  // the spawn and moves others, so its arcs (3.2, 3.0, 2.797 and 0) follow from no lane geometry.
})

test('exp: of two veterans with the same value the first in team order is the one the enemy keeps', () => {
  const gameData = syntheticGameData(['militia', 'veteran'], [])
  const ctx = toyContext(gameData, TWO_LANES)
  // Veteran A on slot 3 holds A, the killer and the support on slot 4 (two others); veteran B on slot 5
  // (4, −4) holds only itself (one other for the killer). Both reach (2.9, 0). The same skill power, so the
  // same value: A, first in the team, is kept when active (u); B when only B is (1 − u) u.
  const members = [...two(), ...team(['veteran', 3, 'balanced', { skillSupport: true }], ['militia', 4, 'balanced', { skillSupport: true }], ['veteran', 5, 'balanced', { skillSupport: true }])]
  const heroes = evaluateCore(members, ctx).heroes
  const [a, b] = [heroes[2], heroes[4]]
  assert.equal(a.skillPower, b.skillPower)
  const [u, v] = [uptimeOf(members, 'exp', ctx, 2), uptimeOf(members, 'exp', ctx, 4)]
  const laneA = (1 - u) * (1 - v) * 16 + u * veteranLane(a, 2) + (1 - u) * v * veteranLane(b, 1)
  assert.ok(near(valueOf(yieldOf(members, 'exp', ctx).valueLog10), 0.5 * 16 + 0.5 * laneA, 1e-12))
})

test('gold: a commerceBaron killer and a balanced one at wave 3 pay 448.575, with a capitalist support 598.1', () => {
  const gameData = syntheticGameData(['militia'], [])
  const ctx = toyContext(gameData, TWO_LANES, accountAt(gameData, 3))
  // bay(3) = 3. commerceBaron (styles.json): kill gold × 6, super gold + 25 and × 2 (S = 6), ultra + 10
  // (U = 3), boss gold × 3.5 (bff 35). A normal kill: cfc(18) → 0.75 × 18 + 0.225 × 108 + 0.025 × 324 = 45.9;
  // a boss: 630 → 1606.5. Balanced: 3 and 30.
  const baron = perWave(procs(18, 0.25, 6, 0.1, 3), procs(630, 0.25, 6, 0.1, 3))
  assert.ok(near(baron, 849.15))
  assert.ok(near(valueOf(yieldOf(two('commerceBaron'), 'gold', ctx).valueLog10), 0.5 * baron + 0.5 * perWave(3, 30)))
  assert.ok(near(0.5 * baron + 0.5 * perWave(3, 30), 448.575))
  // capitalist (team kill gold × 1.25): bay = cfc(3.75) = 4.
  const members = [...two('commerceBaron'), ...team(['militia', 2, 'capitalist', { skillSupport: true }])]
  const capitalist = 0.5 * perWave(procs(24, 0.25, 6, 0.1, 3), procs(840, 0.25, 6, 0.1, 3)) + 0.5 * perWave(4, 40)
  assert.ok(near(capitalist, 598.1))
  assert.ok(near(valueOf(yieldOf(members, 'gold', ctx).valueLog10), capitalist))
})

test('gold: the sovereign aura adds its rounded super chance and multiplies the super amount', () => {
  const gameData = syntheticGameData(['militia', 'sovereign'], [])
  const ctx = toyContext(gameData, TWO_LANES, accountAt(gameData, 3))
  // The sovereign on slot 3 (range 4 × 1 × 1.12 = 4.48) reaches (2.9, 0) of lane A: chance round(5 + 0.2 sp),
  // amount × (1.25 + 0.01 sp) (skills-economy.json), on balanced killers (no chance, S = 3).
  const members = [...two(), ...team(['sovereign', 3, 'balanced', { skillSupport: true }])]
  const sovereign = evaluateCore(members, ctx).heroes[2]
  const s = bbp(f(5) + f(f(0.2) * sovereign.skillPower)) / 100
  const S = 3 * f(f(1.25) + f(f(0.01) * sovereign.skillPower))
  const u = uptimeOf(members, 'gold', ctx, 2)
  const laneA = (1 - u) * perWave(3, 30) + u * perWave(procs(3, s, S), procs(30, s, S))
  assert.ok(near(valueOf(yieldOf(members, 'gold', ctx).valueLog10), 0.5 * perWave(3, 30) + 0.5 * laneA, 1e-12))
})

test('gold: the gold boss pays × bfi, the Mimic Chest × bhn', () => {
  const gameData = syntheticGameData(['militia'], [])
  // The gold boss line: cfc(bay 3 × bfi 50) = 150 per kill (goals.json hoarderGold).
  const plain = yieldOf(two(), 'gold', toyContext(gameData, TWO_LANES, accountAt(gameData, 3)))
  assert.ok(near(valueOf(infoOf(plain, 'boss:goldBoss')), 150))
  // A 10 % Mimic Chest pays × bhn 3: 45 + 0.09 × 30 + 0.01 × 90 = 48.6.
  const mimic = withLevels(accountAt(gameData, 3), { runeMasterMimicChance: 10 })
  assert.ok(near(valueOf(yieldOf(two(), 'gold', toyContext(gameData, TWO_LANES, mimic)).valueLog10), 48.6))
})

test('gold: a purchase flag is scaled by the best wave (ci::biw)', () => {
  const gameData = syntheticGameData(['militia'], [])
  // iapKillGold (k 2) at best wave 20520: Round(2 × (1 + 2.052), 1) = 6.1; bay = cfc(3 × 6.1f) = 18.
  const account = withFlags({ ...accountAt(gameData, 3), bestWave: 20520 }, { iapKillGold: true })
  assert.ok(near(valueOf(yieldOf(two(), 'gold', toyContext(gameData, TWO_LANES, account)).valueLog10), perWave(18, 180)))
  // Below wave 2000 the flag keeps k: bay = 6.
  const low = withFlags({ ...accountAt(gameData, 3), bestWave: 1999 }, { iapKillGold: true })
  assert.ok(near(valueOf(yieldOf(two(), 'gold', toyContext(gameData, TWO_LANES, low)).valueLog10), perWave(6, 60)))
})

test('energy: the Mimic Chest pays bfb × bhp per kill', () => {
  const gameData = syntheticGameData(['militia'], [])
  // One tycoon: bfb 6. A Mimic Chest kill pays Round(6 × 15 × esub 1) = 90 (goals.json mimicEnergy), on
  // 0.1 × 10 % of the waves: 6 + 0.01 × 90 = 6.9.
  const account = withLevels(accountAt(gameData), { runeMasterMimicChance: 10 })
  assert.ok(near(valueOf(yieldOf(two('tycoon'), 'energy', toyContext(gameData, TWO_LANES, account)).valueLog10), 6.9))
})

test('energy: wave procs, esub in the arbalest mark, and a replayed wave still paying the kill energy', () => {
  const gameData = syntheticGameData(['militia', 'arbalest'], [])
  // prestigeBonusEnergyChance 50 (ci::bes): a new wave pays 0.5 × 1 + 0.5 × Round(1 × 3) = 2, and
  // esub = max(1, 0.5 × 3) = 1.5 (ci::bfc). The arbalest on slot 3 (Skill Support) marks enemies of
  // lane A at its entry: Round((1 + sp) × 1.5) energy each (skills.json formula energy, bfb 1).
  const account = withLevels(accountAt(gameData), { prestigeBonusEnergyChance: 50 })
  const ctx = toyContext(gameData, TWO_LANES, account)
  const members = [...two(), ...team(['arbalest', 3, 'balanced', { skillSupport: true }])]
  const arbalest = evaluateCore(members, ctx).heroes[2]
  const mark = Math.round(1.5 * (1 + arbalest.skillPower))
  // Marks: the share of lane A's enemies the one-shot race played with the arbalest's mark.
  const marked = markedShare(members, 'energy', ctx, 2)
  assert.ok(marked > 0 && marked < 1, `${marked}`)
  const kills = 15.1 * 0.5 * marked * mark
  assert.ok(near(valueOf(yieldOf(members, 'energy', ctx).valueLog10), 2 + kills, 1e-12))
  // A wave the run has passed pays no wave energy, but the kill energy (energy.perKill newWaveOnly false).
  assert.ok(near(valueOf(teamResult(members, 'energy', ctx, { newWave: false }).yield.valueLog10), kills, 1e-12))
})

test('energy: the arbalest mastery adds round(5 · mp · L) per cast to the next wave', () => {
  const gameData = syntheticGameData(['militia', 'arbalest'], [])
  const account = withHero(accountAt(gameData), 'arbalest', { masteryLevel: 2 })
  const ctx = toyContext(gameData, TWO_LANES, account)
  const members = [...two(), ...team(['arbalest', 3, 'balanced', { skillSupport: true }])]
  const arbalest = evaluateCore(members, ctx).heroes[2]
  const perCast = bbp(f(f(5) * arbalest.skill.masteryPower) * 2)
  assert.ok(perCast > 0)
  const marked = markedShare(members, 'energy', ctx, 2)
  const u = uptimeOf(members, 'energy', ctx, 2)
  const expected = Math.round(1 + u * WAVE_SECONDS * perCast) + 15.1 * 0.5 * marked * (1 + arbalest.skillPower)
  const result = evaluateTeam(members, 'energy', ctx)
  assert.ok(near(valueOf(result.yield.valueLog10), expected, 1e-12))
  // Without the arbalest's skill its mastery energy goes too: a new wave pays bfb 1.
  const factor = result.factors.find((entry) => entry.id === 'skill:arbalest')
  assert.ok(near(factor.impactLog10, Math.log10(expected)))
})

test('energy: the energy boss pays bfb × bfm of its killer', () => {
  const gameData = syntheticGameData(['militia', 'scout'], [])
  // A militia with rankProducerEnergy 10 kills on lane A: bfm = 50 × (1 + 0.1 × 10) = 100; a scout on lane
  // B: 50. The energy boss line averages the two lanes: 75.
  const account = withAttribute(accountAt(gameData), 'militia', 'rankProducerEnergy', 10)
  const members = team(['militia', 0, 'balanced', STRONG], ['scout', 1, 'balanced', STRONG])
  const result = yieldOf(members, 'energy', toyContext(gameData, TWO_LANES, account))
  assert.ok(near(valueOf(infoOf(result, 'boss:energyBoss')), 75))
})
