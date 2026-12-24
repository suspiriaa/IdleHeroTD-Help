// The yields of a simulation come from the evaluator's goal yields over the played enemies, each with the
// tags it carried at its death; each played wave draws its shield scenario by the wave model's weights
// unless one is asked for, its extra boss and Mimic Chest by the wave model's chances; an attack and a hit
// are rounded by BigDouble::cfc; simulateMean averages seeded runs.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator, withFlags, withLevels } from './fixtures/team-eval-fixture.mjs'
import { laneMap, STRAIGHT, toyContext, toyData } from './fixtures/team-sim-fixture.mjs'

const { buildWorld, simulateMean, simulateWaves } = await loadTsModule('src/lib/team-sim/index.ts')
const { land, roundHit } = await loadTsModule('src/lib/team-sim/hits.ts')
const { ALIVE } = await loadTsModule('src/lib/team-sim/state.ts')
const { evaluateCore, teamKills } = evaluator

const data = toyData(['viking', 'ballista'], ['viking'])
const viking = (slot) => ({ heroId: 'viking', slot, style: 'balanced', levelDpsLog10: 3 })
// One-shot Vikings at the entry of lane A (z = 0) and lane B (z = 30); a Skill Support Ballista at (3, −2)
// reaches the deaths of lane A.
const AURA_MAP = laneMap([[3, 0.5], [3, 30.5], [3, -2]], [STRAIGHT, [[0, 30], [20, 30]]])
const MEMBERS = [viking(0), viking(1), { heroId: 'ballista', slot: 2, style: 'balanced', skillSupport: true }]

test('played exp counts each kill with the tags it carried: 1 per kill, 2 with the ballista aura', () => {
  // Neutral Viking kill: bel = Math.Round(max(1, (1 + 0) × 1)) = 1, no super or ultra chance; the
  // ballista aura at skill power 0 is × 1.5, Math.Round(1.5) = 2. Waves 1 to 9 hold no boss.
  const ctx = toyContext(data, AURA_MAP)
  const [killer, , ballista] = evaluateCore(MEMBERS, ctx).heroes
  assert.deepEqual([killer.killExpFlat, killer.killExpMult, killer.superExp.chance, killer.ultraExp.chance, ballista.skill.value], [0, 1, 0, 0, 1.5])
  const waves = 9
  const result = simulateWaves(MEMBERS, ctx, { seed: 21, waves })
  const kills = result.records.filter((record) => record.killer >= 0)
  const tagged = kills.filter((record) => record.realized.auras.includes(2)).length
  assert.equal(kills.length, result.spawned)
  assert.ok(tagged > 0 && tagged < kills.length, `${tagged} of ${kills.length}`)
  const expected = (kills.length - tagged + 2 * tagged) / waves
  assert.ok(Math.abs(result.yieldLog10.exp - Math.log10(expected)) < 1e-12, `${result.yieldLog10.exp} vs ${Math.log10(expected)}`)
})

test('each wave draws its shield scenario by weight unless one is asked for', () => {
  // From wave 501 enemies carry a shield; the toy data has two hero classes, so two ordered pairs of
  // weight 1/2 each.
  const ctx = toyContext(data, AURA_MAP, 600)
  const { scenarios } = teamKills(evaluateCore(MEMBERS, ctx), ctx).wave
  assert.deepEqual(scenarios.map((scenario) => scenario.weight), [0.5, 0.5])
  const drawn = simulateWaves(MEMBERS, ctx, { seed: 2, waves: 20, trace: true }).trace.waves.map((wave) => wave.scenario)
  const ones = drawn.filter((scenario) => scenario === 1).length
  assert.ok(ones >= 5 && ones <= 15, `${ones} of 20 waves drew scenario 1`)
  const fixed = simulateWaves(MEMBERS, ctx, { seed: 2, waves: 5, scenario: 1, trace: true }).trace.waves.map((wave) => wave.scenario)
  assert.deepEqual(fixed, [1, 1, 1, 1, 1])
  assert.throws(() => simulateWaves(MEMBERS, ctx, { seed: 2, waves: 1, scenario: 2 }), RangeError)
})

test('options are checked: whole waves above 0, a whole seed, a frame time above 0', () => {
  const ctx = toyContext(data, AURA_MAP)
  assert.throws(() => simulateWaves(MEMBERS, ctx, { seed: 1, waves: 0 }), RangeError)
  assert.throws(() => simulateWaves(MEMBERS, ctx, { seed: 1.5, waves: 1 }), RangeError)
  assert.throws(() => simulateWaves(MEMBERS, ctx, { seed: 1, waves: 1, dt: 0 }), RangeError)
  assert.throws(() => simulateWaves(MEMBERS, ctx, { seed: 1, waves: 1, spawns: [[{ kind: 'dragon' }]] }), RangeError)
  assert.throws(() => simulateWaves(MEMBERS, ctx, { seed: 1, waves: 1, spawns: [[{ kind: 'tier1', lane: 5 }]] }), RangeError)
})

test('extra boss and Mimic Chest draws follow the wave model; a wave with the extra boss spawns 0.92 × the spacing', () => {
  // Wave 30: a spawn every 0.8 s. masteryBossChestSpawnChance 10: a boss is the Mimic Chest at 2 × 10 = 20 %
  // (ci::bhm); with settingsExtraBossChance, masteryBossExtraChance 10 adds a boss to 5 × 10 = 50 % of the
  // waves (ci::bhl), whose spawns come 0.8 × 0.92 = 0.736 s apart (goals-waves.json extraBossFactor). The
  // hero stands away from the lane: every enemy walks to the tower.
  const base = toyContext(data, laneMap([[50, 50]], [STRAIGHT]), 30)
  const account = withFlags(withLevels(base.account, { masteryBossChestSpawnChance: 10, masteryBossExtraChance: 10 }), { settingsExtraBossChance: true })
  const ctx = { ...base, account }
  const members = [viking(0)]
  const wave = teamKills(evaluateCore(members, ctx), ctx).wave
  assert.deepEqual([wave.spawnSpacing, wave.extraBoss, wave.mimic, wave.extraBossFactor], [0.8, 0.5, 0.2, 0.92])
  const result = simulateWaves(members, ctx, { seed: 5, waves: 80, dt: 1 / 100 })
  const byWave = Map.groupBy(result.records, (record) => record.wave)
  let extra = 0
  let bosses = 0
  let golden = 0
  for (const [index, records] of byWave) {
    const spawns = records.map((record) => record.spawnedAt).sort((a, b) => a - b)
    const spacing = (spawns.at(-1) - spawns[0]) / (spawns.length - 1)
    const waveBosses = records.filter((record) => record.kind.startsWith('boss'))
    const hasExtra = waveBosses.length > ((30 + index) % 10 === 0 ? 1 : 0)
    assert.ok(Math.abs(spacing - (hasExtra ? 0.736 : 0.8)) < 0.002, `wave ${index}: spacing ${spacing}`)
    if (hasExtra) extra += 1
    bosses += waveBosses.length
    golden += waveBosses.filter((record) => record.kind === 'boss+golden').length
  }
  assert.ok(extra >= 28 && extra <= 52, `${extra} of 80 waves with the extra boss`)
  assert.ok(golden >= 0.08 * bosses && golden <= 0.35 * bosses, `${golden} of ${bosses} bosses are the Mimic Chest`)
})

test('an attack is rounded by BigDouble::cfc after its shield factor, and a hit again after crit and curse', () => {
  // Wave 600 has a 25 % shield (upgrade-model.json formulas.shield): with the two hero classes of the toy data
  // a Viking hit of 7 deals 7 × 1.25 = 8.75 → 9 as the strong class and 7 × 0.75 = 5.25 → 5 as the weak one.
  const ctx = toyContext(data, AURA_MAP, 600)
  const world = buildWorld([{ heroId: 'viking', slot: 0, style: 'balanced', levelDpsLog10: Math.log10(7) }], ctx, 0.05, 1)
  const tier1 = world.kinds.findIndex((kind) => kind.id === 'tier1')
  const dealt = world.damage.map((table) => table[0][tier1] * 10 ** world.kinds[tier1].hpLog10).sort((a, b) => a - b)
  assert.equal(dealt.length, 2)
  assert.ok(Math.abs(dealt[0] - 5) < 1e-9 && Math.abs(dealt[1] - 9) < 1e-9, `${dealt}`)
  // At wave 1 (10 HP) a hit of 4.5 is rounded half to even to 4, 5.5 to 6, 2.5 to 2 (by::zn rounds after crit and curse).
  const low = buildWorld([viking(0)], toyContext(data, AURA_MAP), 0.05, 1)
  const at1 = low.kinds.findIndex((kind) => kind.id === 'tier1')
  assert.deepEqual([0.45, 0.55, 0.25].map((share) => Math.round(roundHit({ world: low }, at1, share) * 1e9) / 1e9), [0.4, 0.6, 0.2])
  // A landing hit: 1 (0.1 of the HP), no crit, under a × 1.5 curse is 1.5, rounded to 2: 0.8 of the HP is left.
  const enemy = {
    id: 0, wave: 0, kind: at1, lane: 0, delay: 0, state: ALIVE, spawnedAt: 0, arc: 0, segment: 1, position: { x: 0, z: 0 },
    hp: 1, futureHp: 1, futureWait: 1, auraClock: 0, curse: 1.5, distance: 20, refresh: 0, marks: [],
  }
  const state = { world: low, rng: () => 0.5, now: 0, enemies: [enemy], pending: 1, heroes: [], events: [], seq: 0, damage: low.damage[0], records: [], nextId: 1, spawned: 1, wasted: 0, trace: null }
  land(state, 0, enemy, 0.1, 1)
  assert.ok(Math.abs(enemy.hp - 0.8) < 1e-12, `${enemy.hp}`)
  assert.equal(enemy.futureHp, enemy.hp)
})

test('simulateMean: one seed gives that run; the yield mean is taken over values, with the range of the runs', () => {
  const ctx = toyContext(data, AURA_MAP)
  const options = { waves: 4, dt: 0.05 }
  const [a, b] = [21, 22].map((seed) => simulateWaves(MEMBERS, ctx, { seed, ...options }))
  const one = simulateMean(MEMBERS, ctx, { seeds: [21], ...options })
  assert.deepEqual(one.shareBySlot, a.shareBySlot)
  assert.ok(Math.abs(one.yieldLog10.exp - a.yieldLog10.exp) < 1e-12)
  assert.deepEqual([one.leakedPerWave, one.secondsPerWave], [a.leaked / 4, a.seconds / 4])
  const two = simulateMean(MEMBERS, ctx, { seeds: [21, 22], ...options })
  assert.ok(Math.abs(two.yieldLog10.exp - Math.log10((10 ** a.yieldLog10.exp + 10 ** b.yieldLog10.exp) / 2)) < 1e-12)
  assert.deepEqual(two.yieldRange.exp, [Math.min(a.yieldLog10.exp, b.yieldLog10.exp), Math.max(a.yieldLog10.exp, b.yieldLog10.exp)])
  assert.equal(two.shareRange[0], Math.abs(a.shareBySlot[0] - b.shareBySlot[0]))
  assert.equal(two.runs, 2)
  assert.throws(() => simulateMean(MEMBERS, ctx, { seeds: [], waves: 1 }), RangeError)
  assert.throws(() => simulateMean(MEMBERS, ctx, { seeds: [1.5], waves: 1 }), RangeError)
})
