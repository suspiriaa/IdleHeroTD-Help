// Goal yields of the team evaluator with literal anchors: kill shares on hand-made lanes, the offline
// clear test at its boundary, the exp, gold and energy of one or two heroes on toy maps (a neutral
// account, heroes without milestones and synergies, so every factor is known), the new-wave gate,
// the killer-only terms and the in-range fraction of an aura. Expected numbers come from hand
// arithmetic on the table constants named in the comments.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT } from './helpers/env.mjs'
import { context, evaluator, f, models, neutralAccount, realGameData, realMapData, syntheticGameData, team, withAttribute } from './fixtures/team-eval-fixture.mjs'
import { STRAIGHT, STRONG, TWO_LANES, assertShares, continuousModels, laneMap, near, procs, perWave, roundEven, shooter } from './fixtures/team-eval-goals-fixture.mjs'

const { clearTest, evaluateCore, evaluateTeam, killShares, LOG10_ZERO, tablesOf, tagTiming, teamResult } = evaluator
const { pathCoverage } = await loadTsModule('src/lib/placement.ts')
const { coverIntervals, lanesOf } = await loadTsModule('src/lib/team-eval/lanes.ts')
const tables = tablesOf(models)

// The toy contexts play the one-shot race in continuous time (the goals fixture's continuousModels).
const toyCtx = (map, gameData = syntheticGameData(['militia'], [])) => ({ ...context(gameData, map, neutralAccount(gameData), 0), models: continuousModels })
// HP 100, walk speed 3: a DPS of d takes d / 3 HP per unit of covered lane.
const ENEMY = { id: 'test', hpLog10: 2, speed: 3 }

test('kill share: single covering hero gets all kills; equal dps heroes covering the death point split evenly', () => {
  const ctx = toyCtx(STRAIGHT)
  // Many hits (a hit is DPS / attack speed: 30 and 3, below HP 100). Slot 0 covers [3, 7] with DPS 30
  // (10 HP per unit): 40 HP by arc 7. Slot 1 covers [10, 14] with DPS 300 (100 per unit): the other 60 HP by
  // arc 10.6, inside slot 1 only, so slot 1 lands every last hit.
  assertShares(killShares([shooter(0, 30, 2, 10), shooter(1, 300, 2, 10)], ctx, ENEMY), { 0: 0, 1: 1 })
  // Slots 2 and 3 stand 0.5 off the lane on either side with the same range and DPS: the same interval
  // [5 − √3.75, 5 + √3.75], the same rate; the death point is in both ranges, so the kills split evenly.
  assertShares(killShares([shooter(2, 300, 2, 10), shooter(3, 300, 2, 10)], ctx, ENEMY), { 2: 0.5, 3: 0.5 })
  // Unequal DPS covering the death point split by DPS: 100 and 300 → 1/4 and 3/4.
  assertShares(killShares([shooter(2, 100, 2, 10), shooter(3, 300, 2, 10)], ctx, ENEMY), { 2: 0.25, 3: 0.75 })
})

test('kill share: of one-shot heroes covering the lane entry the one whose timer fills first takes the kills', () => {
  const ctx = toyCtx(STRAIGHT)
  // A hit is DPS / (crit expectation × attack speed): 400 / 1 = 400 and 2000 / 2 = 1000, both >= HP 100;
  // both enter the lane at 5 − √3.75. Slot 3 attacks every 0.5 s, more often than the enemies spawn (0.8 s
  // from wave 21): after a kill its timer stands at its flight and it fires first on the next enemy. Slot 2
  // holds the spent target until it dies and its timer, filling on a spent target, starts again from 0
  // (goals-waves.json targeting attackTimer): it fires on almost none. Not a share by attack speed (1 : 2), which no
  // rule of the game gives. The 1-DPS hero at 12 never gets one.
  const shares = killShares([shooter(2, 400, 2, 1), shooter(3, 2000, 2, 2), shooter(1, 1, 2)], ctx, ENEMY)
  assert.deepEqual(Object.keys(shares).sort(), ['1', '2', '3'])
  assert.ok(shares[3] > 0.95 && shares[2] < 0.05 && shares[1] === 0, JSON.stringify(shares))
  assert.ok(near(shares[2] + shares[3], 1))
})

test('kill share: an enemy that outlives the lane leaks and no hero gets its kill', () => {
  const ctx = toyCtx(STRAIGHT)
  // 4 units at 10 HP per unit and 4 units at 10 HP per unit: 80 < 100, the enemy reaches the tower.
  assertShares(killShares([shooter(0, 30, 2, 10), shooter(1, 30, 2, 10)], ctx, ENEMY), { 0: 0, 1: 0 })
})

test('lane intervals cover the length placement measures', () => {
  const map = laneMap([[0, 0]], [[[-6, 0], [-6, 6], [6, 6], [6, 0]]])
  const [lane] = lanesOf(map, 0)
  for (const [center, range] of [[{ x: 0, z: 3 }, 4], [{ x: -6, z: 6 }, 2.5], [{ x: 0, z: 0 }, 6], [{ x: -5, z: 5 }, 2]]) {
    const intervals = coverIntervals(lane, center, range)
    const covered = intervals.reduce((sum, [from, to]) => sum + (to - from), 0)
    assert.ok(near(covered / lane.length, pathCoverage(center, range, lane.points), 1e-9))
  }
  // (−5, 5) with range 2 reaches the left leg (x = −6) for z ≥ 5 − √3 and the top leg (z = 6) for
  // x ≤ −5 + √3: the two parts touch at the corner (arc 6) and join into [5 − √3, 7 + √3].
  const joined = coverIntervals(lane, { x: -5, z: 5 }, 2)
  assert.equal(joined.length, 1)
  assert.ok(near(joined[0][0], 5 - Math.sqrt(3)) && near(joined[0][1], 7 + Math.sqrt(3)))
  // (0, 3) with range 4 reaches only the top leg, x in [−√7, √7]: arc [12 − √7, 12 + √7].
  const top = coverIntervals(lane, { x: 0, z: 3 }, 4)
  assert.ok(top.length === 1 && near(top[0][0], 12 - Math.sqrt(7)) && near(top[0][1], 12 + Math.sqrt(7)))
})

test('damage yield = sum of hero dps; clears follows 0.1·DPS ≥ baseHp (no boss-wave factor in v17.1)', () => {
  const gameData = syntheticGameData(['militia', 'viking'], [])
  const ctx = toyCtx(STRAIGHT, gameData)
  const result = evaluateTeam(team(['militia', 0], ['viking', 1]), 'dps', ctx, { factors: false })
  const heroes = evaluateCore(team(['militia', 0], ['viking', 1]), ctx).heroes
  const total = heroes.reduce((sum, hero) => sum + hero.dps.mantissa * 10 ** hero.dps.exponent, 0)
  assert.ok(near(result.yield.valueLog10, Math.log10(total)))
  // cf::bbd stops the offline waves when the wave HP is above 0.1f × teamDps (BigDouble::cgd, strictly greater)
  // and carries on otherwise: no (1 − 0.05 k′) term. At the base HP of wave 1 (10) the boundary DPS is
  // 10 / 0.1f = 99.99999850988391, and a DPS exactly on it clears.
  const factor = f(0.1)
  const boundary = 10 / factor
  assert.equal(boundary, 99.99999850988391)
  assert.equal(clearTest(Math.log10(100), 1, tables).clears, true)
  assert.equal(clearTest(Math.log10(99.9999), 1, tables).clears, false)
  assert.ok(Math.abs(clearTest(Math.log10(boundary), 1, tables).ratioLog10) < 1e-12)
  // the boss wave needs no more than any other wave: the margin is the same at every wave kind
  assert.ok(near(clearTest(Math.log10(100), 1, tables).ratioLog10, Math.log10(100 * factor / 10)))
  // When the two sides are equal the HP is not above the DPS, so the wave carries on: a base HP equal, in
  // log10, to the team DPS × 0.1f gives a margin of exactly 0 and clears.
  const tieHp = 7 + Math.log10(factor)
  assert.deepEqual(clearTest(7, tieHp, tables), { clears: true, ratioLog10: 0 })
  // The team's own test at its reference wave: the same comparison with its DPS and the base HP of wave 1.
  assert.equal(result.yield.clears, total * factor >= 10)
})

test('team that cannot clear the reference wave is marked clears=false', () => {
  const gameData = syntheticGameData(['militia'], [])
  const base = neutralAccount(gameData)
  const ctx = context(gameData, STRAIGHT, { ...base, referenceWave: 100, bestWave: 100 }, 0)
  // A level-1 militia (level damage 10) against wave 100: the clear test fails, every enemy leaks.
  const result = evaluateTeam(team(['militia', 0]), 'exp', ctx, { factors: false }).yield
  assert.equal(result.clears, false)
  assert.ok(result.clearRatioLog10 < 0)
  assert.equal(result.valueLog10, LOG10_ZERO)
  // 151 enemies in a 10-wave set, 15.1 per wave, all leak.
  assert.ok(near(result.info.find((line) => line.id === 'leaks').valueLog10, Math.log10(15.1)))
})

test('exp yield counts only new-wave kills; trainer goes to info', () => {
  const gameData = syntheticGameData(['militia'], [])
  const ctx = context(gameData, TWO_LANES, neutralAccount(gameData), 0)
  const members = team(['militia', 0, 'balanced', STRONG], ['militia', 1, 'balanced', STRONG])
  // Neutral account, no milestones: bem 0, ben 1, so bel = Round(max(1, 1 × 1)) = 1; a boss × bfg 10
  // (goals.json bossExp). Per wave (goals-waves.json perK over ten waves): 10 + 3.6 + 1.4 normal enemies
  // and 0.1 boss: 15 × 1 + 0.1 × 10 = 16 per new wave; no super exp chance on a neutral account.
  const fresh = evaluateTeam(members, 'exp', ctx, { factors: false }).yield
  assert.ok(near(fresh.valueLog10, Math.log10(16)))
  assert.deepEqual(fresh.perHero.map((hero) => hero.shareOfKills), [0.5, 0.5])
  // A wave the run has passed pays no kill exp (exp.gate newWaveOnly).
  const replay = teamResult(members, 'exp', ctx, { newWave: false }).yield
  assert.equal(replay.valueLog10, LOG10_ZERO)
  // The trainer pays every active hero bel × bfq = 1 × 250 (goals.json trainerExp), outside the yield:
  // two militia copies share one hero type, 500 per trainer kill.
  assert.ok(near(fresh.info.find((line) => line.id === 'trainerExp:militia').valueLog10, Math.log10(500)))
  assert.ok(near(fresh.info.find((line) => line.id === 'boss:expBoss').valueLog10, Math.log10(500)))
})

test('killer personal exp multiplier (industrialist) applies only to its share', () => {
  const gameData = syntheticGameData(['militia'], [])
  // rankKillExp 2 (hero-attributes.json, the militia type, both copies): bem = 2 × 2 = 4, so bel = Round(5 × ben).
  const account = withAttribute(neutralAccount(gameData), 'militia', 'rankKillExp', 2)
  const ctx = context(gameData, TWO_LANES, account, 0)
  // balanced: ben 1, bel 5; a boss × bfg 10 = 50; no procs: per wave 15 × 5 + 0.1 × 50 = 80.
  const balanced = perWave(5, 50)
  // industrialist (styles.json): ben × 1.4f, so bel = Round(5 × 1.4f) = 7; super exp + 15 and × 1.75f
  // (S = 5.25), ultra exp + 5 (U = 3), boss exp × 2 (bfg 20). A normal kill: 0.85 × 7 + 0.1425 × Round(36.75)
  // + 0.0075 × Round(110.25) = 12.0475; a boss: X0 = 7 × 20 = 140 → 240.275. Per wave 204.74.
  const industrialist = perWave(procs(7, 0.15, 5.25, 0.05, 3), procs(140, 0.15, 5.25, 0.05, 3))
  assert.ok(near(industrialist, 204.74))
  const both = evaluateTeam(team(['militia', 0, 'balanced', STRONG], ['militia', 1, 'industrialist', STRONG]), 'exp', ctx, { factors: false }).yield
  assert.ok(near(10 ** both.valueLog10, 0.5 * balanced + 0.5 * industrialist, 1e-12))
  assert.ok(near(10 ** both.perHero[0].contributionLog10, 0.5 * balanced, 1e-12))
  assert.ok(near(10 ** both.perHero[1].contributionLog10, 0.5 * industrialist, 1e-12))
})

test('ballista aura raises exp by its value times in-range kill fraction', () => {
  const gameData = syntheticGameData(['militia', 'ballista'], [])
  const ctx = toyCtx(TWO_LANES, gameData)
  // The ballista on slot 2 (3, −4.5) is a Skill Support hero: it never kills. Its range (4 × 1.296 ×
  // (1 + 0.02 × (rarity − 1)) = 5.184) reaches the deaths of lane A at (2.9, 0) (distance 4.5) and not those
  // of lane B: half of the kills die in range, each while its skill is active (share u).
  const members = team(['militia', 0, 'balanced', STRONG], ['militia', 1, 'balanced', STRONG], ['ballista', 2, 'balanced', { skillSupport: true }])
  const ballista = evaluateCore(members, ctx).heroes[2]
  const value = ballista.skill.value
  const u = tagTiming(teamResult(members, 'exp', ctx, { info: false }).kills, 2).uptime
  assert.ok(u > 0 && u < ballista.skillUptime, 'its cast waits for a live enemy in its range')
  const p = 0.5 * u
  assert.equal(ballista.skill.applies, 'killExp')
  assert.ok(ballista.rangeWorld >= 5 && ballista.rangeWorld < Math.hypot(5, 100))
  // A normal kill pays Round(1 × value) in the aura, 1 outside; a boss Round(10 × value), 10 outside.
  const expected = 15 * ((1 - p) * 1 + p * roundEven(value)) + 0.1 * ((1 - p) * 10 + p * roundEven(10 * value))
  const result = evaluateTeam(members, 'exp', ctx, { factors: false }).yield
  assert.ok(near(10 ** result.valueLog10, expected, 1e-12))
  assert.equal(result.perHero[2].shareOfKills, 0)
})

test('gold yield on a toy map: wave gold × kill gold, every kill pays', () => {
  const gameData = syntheticGameData(['militia'], [])
  const base = neutralAccount(gameData)
  const ctx = context(gameData, TWO_LANES, { ...base, referenceWave: 3, bestWave: 3 }, 0)
  const members = team(['militia', 0, 'balanced', STRONG], ['militia', 1, 'balanced', STRONG])
  // bay(3) = 3 on a neutral account; kill gold 1; a boss × bff 10 (goals.json bossGold): 15 × 3 + 0.1 × 30 = 48.
  assert.ok(near(10 ** evaluateTeam(members, 'gold', ctx, { factors: false }).yield.valueLog10, 48, 1e-12))
  // Gold has no new-wave gate.
  assert.ok(near(10 ** teamResult(members, 'gold', ctx, { newWave: false }).yield.valueLog10, 48, 1e-12))
})

test('energy yield on a toy map: a new wave pays bfb, a replayed wave pays the kill energy only', () => {
  const gameData = syntheticGameData(['militia'], [])
  const ctx = context(gameData, TWO_LANES, neutralAccount(gameData), 0)
  // bfb = 1 + combatStyleEnergyIncomeAll: tycoon adds 5 (styles.json), so 6 per new wave; no kill energy.
  const members = team(['militia', 0, 'tycoon', STRONG], ['militia', 1, 'balanced', STRONG])
  assert.ok(near(evaluateTeam(members, 'energy', ctx, { factors: false }).yield.valueLog10, Math.log10(6)))
  assert.equal(teamResult(members, 'energy', ctx, { newWave: false }).yield.valueLog10, LOG10_ZERO)
})

test('shield: none up to wave 500; above it the six ordered pairs, or the save pair in its own block', () => {
  const { shieldScenarios } = evaluator
  const gameData = syntheticGameData(['militia'], [])
  const ctx = context(gameData, STRAIGHT, neutralAccount(gameData), 0)
  const real = { ...ctx, gameData: { ...ctx.gameData, heroes: [{ heroClassIndex: 0 }, { heroClassIndex: 1 }, { heroClassIndex: 2 }] } }
  assert.deepEqual(shieldScenarios(real, tables, 500).map((entry) => entry.classFactorLog10), [[0, 0, 0]])
  // Wave 1600 is in the block from 1600: 50 % (upgrade-model.json formulas.shield); strong × 1.5, weak × 0.5.
  const six = shieldScenarios(real, tables, 1600)
  assert.equal(six.length, 6)
  assert.ok(six.every((entry) => entry.weight === 1 / 6))
  const strong = Math.log10(1.5)
  const weak = Math.log10(0.5)
  assert.deepEqual(six[0].classFactorLog10, [strong, weak, 0])
  // Each class is strong in two pairs and weak in two.
  for (const heroClass of [0, 1, 2]) assert.equal(six.filter((entry) => entry.classFactorLog10[heroClass] === strong).length, 2)
  const save = shieldScenarios(real, tables, 1649, { wave: 1600, strongClass: 2, weakClass: 0 })
  assert.deepEqual(save, [{ weight: 1, classFactorLog10: [weak, 0, strong] }])
  assert.equal(shieldScenarios(real, tables, 1650, { wave: 1600, strongClass: 2, weakClass: 0 }).length, 6)
})

test('mark: the marks of a wave fall on the enemies that reach the marking hero, at most one each', () => {
  const gameData = syntheticGameData(['militia', 'archer'], [])
  const ctx = toyCtx(TWO_LANES, gameData)
  // A Skill Support archer on slot 3 (2, 3) reaches lane A at its entry, not lane B. The one-shot race plays
  // its casts: each marks the enemy it attacks, never one already marked, and none of lane B.
  const members = team(['militia', 0, 'balanced', STRONG], ['militia', 1, 'balanced', STRONG], ['archer', 3, 'balanced', { skillSupport: true }])
  const archer = evaluateCore(members, ctx).heroes[2]
  assert.equal(archer.skill.uptimeForm, 'castRate')
  const { kills } = teamResult(members, 'exp', ctx, { info: false })
  let marked = 0
  for (const { enemy, kills: outcomes } of kills.enemies) {
    for (const kill of outcomes) {
      assert.ok((kill.marks ?? []).length <= 1)
      if (kill.marks?.includes(2)) {
        assert.equal(kill.lane, 0, 'the archer marks only the enemies it reaches')
        marked += (enemy.perWave * kill.weight) / 7.55
      }
    }
  }
  const mark = archer.skill.value
  const laneA = 15 * ((1 - marked) * 1 + marked * roundEven(mark)) + 0.1 * ((1 - marked) * 10 + marked * roundEven(10 * mark))
  const result = evaluateTeam(members, 'exp', ctx, { factors: false }).yield
  assert.ok(marked > 0 && marked < 1)
  assert.ok(near(10 ** result.valueLog10, 0.5 * 16 + 0.5 * laneA, 1e-12))
})

test('factors: turning an input off measures its impact; ids and params are stable', () => {
  const gameData = syntheticGameData(['militia'], [])
  const ctx = context(gameData, TWO_LANES, neutralAccount(gameData), 0)
  // Energy 6 per new wave with one tycoon (bfb 1 + 5); without it 1: the tycoon style is worth log10 6.
  const members = team(['militia', 0, 'tycoon', STRONG], ['militia', 1, 'balanced', STRONG])
  const { factors } = evaluateTeam(members, 'energy', ctx)
  assert.equal(factors[0].id, 'style:tycoon')
  assert.deepEqual(factors[0].params, { style: 'tycoon', count: 1, heroId: 'militia' })
  assert.ok(near(factors[0].impactLog10, Math.log10(6)))
  assert.ok(factors.length <= 5)
  for (let i = 1; i < factors.length; i += 1) assert.ok(Math.abs(factors[i - 1].impactLog10) >= Math.abs(factors[i].impactLog10))
})

// The local decoded save (npm run save:decode); only finiteness is checked, nothing of it is printed.
const SAVE_FILE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')

test('neutral and save accounts both give finite yields', async (t) => {
  const heroes = ['necromancer', 'wizard', 'wizard', 'wizard', 'archer', 'viking', 'veteran', 'veteran', 'veteran', 'ballista']
  const members = heroes.map((heroId, slot) => ({ heroId, slot, style: heroId === 'viking' ? 'industrialist' : 'tycoon' }))
  const accounts = [{ label: 'neutral', account: { ...neutralAccount(realGameData, 3139, 6000), referenceWave: 5000, bestWave: 5000 } }]
  if (fs.existsSync(SAVE_FILE)) {
    const { readTeamAccount } = await loadTsModule('src/lib/team-account/read.ts')
    accounts.push({ label: 'save', account: readTeamAccount(JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8')), models, realGameData) })
  } else {
    t.diagnostic('no local save (forensics/NewUserData.v17.json): only the neutral account is checked')
  }
  for (const { label, account } of accounts) {
    const ctx = context(realGameData, realMapData, account, 2)
    for (const goal of ['dps', 'gold', 'energy', 'exp']) {
      const result = evaluateTeam(members, goal, ctx)
      const numbers = [
        result.yield.valueLog10, result.yield.clearRatioLog10,
        ...result.yield.perHero.flatMap((hero) => [hero.shareOfKills, hero.contributionLog10]),
        ...result.yield.info.map((line) => line.valueLog10),
        ...result.factors.map((factor) => factor.impactLog10),
      ]
      assert.ok(numbers.every(Number.isFinite), `${label} ${goal}`)
      assert.equal(typeof result.yield.clears, 'boolean')
    }
  }
})

test('dps without info lines: the same value and clear test as the full yield, without the kills', () => {
  // teamResult builds only the core for dps with info off; its yield keeps the team DPS and the offline clear
  // test (bt::yp, cf::bbd, against the base HP of the reference wave): a militia with a level damage of 1e5 clears wave
  // 1 and not wave 5000.
  const gameData = syntheticGameData(['militia'], [])
  for (const [wave, clears] of [[1, true], [5000, false]]) {
    const account = { ...neutralAccount(gameData), referenceWave: wave, bestWave: wave, currentWave: wave }
    const ctx = { ...context(gameData, STRAIGHT, account, 0), models: continuousModels }
    const fast = teamResult(team(['militia', 0, 'balanced', STRONG]), 'dps', ctx, { info: false })
    const full = teamResult(team(['militia', 0, 'balanced', STRONG]), 'dps', ctx)
    assert.equal(fast.kills, null)
    assert.deepEqual([fast.yield.valueLog10, fast.yield.clears, fast.yield.clearRatioLog10], [full.yield.valueLog10, full.yield.clears, full.yield.clearRatioLog10])
    assert.equal(fast.yield.clears, clears, `wave ${wave}`)
  }
})
