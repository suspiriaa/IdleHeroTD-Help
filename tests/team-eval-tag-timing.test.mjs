// The wait W of an aura or mark hero measured on the waves (tag-timing.ts, skill-power.json symbols.W
// modelChoice) and the mark rate of a copy (tags.ts), on hand-built kills whose W follows by hand: one
// straight lane of 20, enemies walking 1 unit a second, one enemy per wave, the hero covering arcs [2, 6]
// (it stands at (4, 2) with range √8). A wave starts when the previous one ends (its enemy dies), its enemy
// spawns 0.5 s later, so the hero has a target over [2.5, 6.5] of every wave of 10.5 s (the enemy dies at
// arc 10) and the stream repeats every 10.5 s. W at a ready time t is the time until the hero has had a
// target for `need` = interval × (1 − cycling / 2) seconds; the uptime of a castRate skill with active time
// 1, cooldown 4, no instant chance and cooldown speed 1 is 1 / (1 + 4 + W̄), W̄ the mean over 64 ready
// times spread evenly over the stream (t_k = horizon × (k + 0.5) / 64).
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator, models } from './fixtures/team-eval-fixture.mjs'
import { near } from './fixtures/team-eval-goals-fixture.mjs'
import { laneMap, STRAIGHT } from './fixtures/team-sim-fixture.mjs'

const { lanesOf, tablesOf, tagModel, tagTiming, tagTimeline } = evaluator
const { laneDraw } = await loadTsModule('src/lib/team-eval/race-waves.ts')
const LANES = lanesOf(laneMap([], [STRAIGHT]), 0)
/** The ready times of skill-power.json symbols.W.modelChoice.samples. */
const SAMPLES = 64

/** Kills of one hero (team index 0) and its killer (1) on the lane, as tagTiming and tagModel read them. */
function handKills({ deaths = [[10, 1]], killedShare = 0, heroId = 'ballista', masteryLevel = 0, counts = [1, 1, 1, 1], spacing = 4, lanes = LANES, phases = [counts], seed = 1 }) {
  const skill = { uptimeForm: 'castRate', activeTime: 1, cooldown: 4, instantChance: 0, cooldownSpeed: 1, masteryPower: 1 }
  const hero = { heroId, rangeWorld: Math.sqrt(8), attackSpeed: 0.5, skillPower: 0, skill }
  const env = { inst: { heroId, state: { masteryLevel } }, ctx: { models, account: { referenceWave: 1 } }, tables: tablesOf(models) }
  const outcome = (index, arc, weight) => ({ lane: 0, weight, regime: 'oneShot', arc, point: null, seconds: arc, shares: [{ index, share: 1 }] })
  const kills = deaths.flatMap(([arc, weight]) => (killedShare > 0 ? [outcome(0, arc, weight * killedShare), outcome(1, arc, weight * (1 - killedShare))] : [outcome(1, arc, weight)]))
  return {
    instances: [{ heroId }], heroes: [hero], envs: [env], positions: [{ x: 4, z: 2 }], lanes,
    enemies: [{ enemy: { id: 'tier1', enemyClass: 'normal', perWave: 1, speed: 1 }, kills }],
    stream: { spacing, firstDelay: 0.5, phases, extraBoss: 0, extraBossFactor: 1 },
    delay: { race: { seed, burnIn: 0, rules: { frame: 0 } }, interval: (attackSpeed) => Math.fround(1 / attackSpeed) },
    wave: { firstDelay: 0.5, spacing },
  }
}

/**
 * The mean wait over the samples when the hero has a target over [start, start + span] of every `period`
 * seconds: inside a span with `left` of it to go the wait is `need` if left ≥ need, else left, the gap and
 * the rest of need; in a gap, the time to the next span and then need.
 */
function meanWait(horizon, period, start, span, need) {
  let sum = 0
  for (let k = 0; k < SAMPLES; k += 1) {
    const t = (horizon * (k + 0.5)) / SAMPLES
    const into = (((t - start) % period) + period) % period
    if (into < span) sum += span - into >= need ? need : need + (period - span)
    else sum += period - into + need
  }
  return sum / SAMPLES
}

test('W: the samples are those of the table', () => {
  assert.equal(tablesOf(models).skillPower.symbols.W.modelChoice.samples, SAMPLES)
})

test('timeline: start phase p puts its enemies on the lanes drawn from laneSeed + 3p, its waves after the last', () => {
  // Two lanes; two phases of three waves of one enemy on seed 4: the enemies stand on the lanes of
  // laneDraw(3, 2, 4) and then laneDraw(3, 2, 7) (race-waves.ts), one wave after the other.
  const lanes = lanesOf(laneMap([], [STRAIGHT, [[0, 100], [20, 100]]]), 0)
  const timeline = tagTimeline(handKills({ lanes, phases: [[1, 1, 1], [1, 1, 1]], seed: 4 }))
  const expected = [...laneDraw(3, 2, 4), ...laneDraw(3, 2, 7)]
  assert.notDeepEqual(expected, [...laneDraw(3, 2, 4), ...laneDraw(3, 2, 4)], 'the two seeds draw differently here')
  assert.deepEqual(timeline.enemies.map((enemy) => enemy.lane), expected)
  assert.equal(timeline.waves, 6)
})

test('W: a hero that kills none needs one attack interval of target time', () => {
  // Attack speed 0.5: interval 2 s. Four waves of 10.5 s: horizon 42.
  const W = meanWait(42, 10.5, 2.5, 4, 2)
  assert.ok(W > 2 && W < 8.5, String(W))
  assert.ok(near(tagTiming(handKills({}), 0).uptime, 1 / (5 + W)))
})

test('W: a hero that fires on the enemies it kills keeps part of its interval (cycling)', () => {
  // It kills half the enemies: 0.5 a wave, so its timer cycles for 0.5 × 4 waves × 2 s of the 42 s and
  // stands at a uniform point of its interval that share of the time: need = 2 × (1 − (4 / 42) / 2).
  const need = 2 * (1 - 4 / 42 / 2)
  const W = meanWait(42, 10.5, 2.5, 4, need)
  assert.ok(near(tagTiming(handKills({ killedShare: 0.5 }), 0).uptime, 1 / (5 + W)))
})

test('W: an enemy that dies inside the range is a target only until its death', () => {
  // The enemy dies at arc 4: the hero has a target over [2.5, 4.5] of waves of 4.5 s (horizon 18).
  const W = meanWait(18, 4.5, 2.5, 2, 2)
  assert.ok(near(tagTiming(handKills({ deaths: [[4, 1]] }), 0).uptime, 1 / (5 + W)))
})

test('extra marks: a cast marks at most the mastery\'s extra marks of the live enemies near its target', () => {
  // A hunter at mastery level 8 (mp 1): round(1 × 8) = 8 extra marks within 4 (skill-mastery.json). One wave
  // of 40 enemies 0.25 apart that walk the whole lane: while the hero has a target, up to 16 live enemies
  // stand within 4 of it on either side. A cast marks at most 8 of them; with fewer at hand, all of them.
  const timing = tagTiming(handKills({ deaths: [[20, 1]], heroId: 'hunter', masteryLevel: 8, counts: [40], spacing: 0.25 }), 0)
  assert.ok(timing.extraMarks > 4 && timing.extraMarks <= 8, String(timing.extraMarks))
})

test('mark rate: the marks of a copy are at most every enemy it reaches', () => {
  // Half the enemies die at arc 1, before the hunter's range (entry 2): it reaches half of a wave's enemy.
  // A wave lasts 0.5 + 0.5 × 1 + 0.5 × 20 = 11 s; its casts a second (uptime) over that wave give more marks
  // than the half enemy it reaches, so its rate is 1.
  const kills = handKills({ deaths: [[1, 0.5], [20, 0.5]], heroId: 'hunter' })
  const { uptime } = tagTiming(kills, 0)
  assert.ok((uptime * 11) / 0.5 > 1, String(uptime))
  const [group] = tagModel(kills, 'gold').marks
  assert.deepEqual(group.rates, [1])
})
