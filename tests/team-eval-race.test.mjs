// The one-shot race (one-shot-race.ts) on toy streams whose outcome follows by hand from its rules: one
// straight lane from (0, 0) to (20, 0), enemies walking 1 unit a second (so an arc is also an age in
// seconds), heroes given by the arcs they cover, the races in continuous time. Each test names the rule it
// pins and walks through the events that decide the outcome. Also: the waves of the race (race-waves.ts),
// the merged start phases (race-roster.ts), the distanceToTower refresh (race-state.ts) and the cooldown
// of a race member at its speed (race-members.ts).
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator, models, syntheticGameData, team } from './fixtures/team-eval-fixture.mjs'
import { TWO_LANES, accountAt, near, toyContext } from './fixtures/team-eval-goals-fixture.mjs'
import { laneMap, STRAIGHT } from './fixtures/team-sim-fixture.mjs'

const { oneShotRace } = await loadTsModule('src/lib/team-eval/one-shot-race.ts')
const { RaceState } = await loadTsModule('src/lib/team-eval/race-state.ts')
const { laneDraw, spawnOffsets, waveSpawns } = await loadTsModule('src/lib/team-eval/race-waves.ts')
const { createRng } = await loadTsModule('src/lib/rng.ts')
const { raceOf } = await loadTsModule('src/lib/team-eval/race-roster.ts')
const { raceMembers } = await loadTsModule('src/lib/team-eval/race-members.ts')
const { evaluateCore, lanesOf, shootersOf, teamKills, NO_DELAY } = evaluator

const LANES = lanesOf(laneMap([], [STRAIGHT]), 0)
const RULES = { retarget: 1000, distanceRefresh: 0, futureHpReset: 1000, frame: 0 }
const stream = (spacing, counts) => ({ speed: 1, spacing, firstDelay: 0, counts, burnIn: 0, seed: 1 })

/** A race hero covering arcs [from, to] of the lane, attacking every `interval` s, its hit landing `flight` s later. */
function hero(index, interval, from, to, extra = {}) {
  const { flight = 0, ...rest } = extra
  return {
    index, interval, position: { x: (from + to) / 2, z: 0 }, intervals: [[[from, to]]], flight: () => flight,
    kills: true, castKills: true, support: false, skill: null, ...rest,
  }
}

/** A skill ready again at once after each cast (no active time, no cooldown), so it is ready from the start. */
const skill = (extra = {}) => ({
  activeTime: 0, cooldown: 0, instant: 0, exempt: true, markGroup: -1, extraMarks: 0, extraRadius: 0, mode: 'plain', strikes: 0, spread: 0, radius: 0, ...extra,
})
/** A hero of mark type 0 that attacks once a second, casts whenever its skill is ready and never kills. */
function marker(index, from, to, extra = {}) {
  const { skill: own = {}, ...rest } = extra
  return hero(index, 1, from, to, { kills: false, castKills: false, ...rest, skill: skill({ markGroup: 0, ...own }) })
}

const outcomesOf = (race) => race[0].outcomes.map(({ killer, marks, kills, arc }) => ({ killer, marks, kills, arc: Math.round(arc * 1e9) / 1e9 }))

test('race: a hero picks the eligible enemy nearest the tower (cl::ble)', () => {
  // K covers [5, 8.5], attacks every 2 s and retargets every 0.5 s; E1 and E2 spawn 1 s apart. K takes E1 at
  // its entry (t = 5) and fills at 7. Every retarget until then keeps E1, the leading enemy (at t = 6 E1 is
  // 14 from the tower, E2 15): K shoots E1 at 7 (arc 7), takes E2 (age 6) and shoots it at 9 (arc 8).
  // Picking the trailing enemy instead, K would shoot E2 at 7 (arc 6) and lose E1, out of its range at 9.
  const race = oneShotRace([hero(0, 2, 5, 8.5)], LANES, stream(1, [2]), { ...RULES, retarget: 0.5 })
  assert.equal(race[0].leaks, 0)
  assert.deepEqual(outcomesOf(race), [{ killer: 0, marks: [], kills: 2, arc: 7.5 }])
})

// M2 (team index 0) covers [0, 3] and M1 (1) [4, 8], two copies of one mark type that cast on every
// attack (skill ready at once); K (2) covers [9, 10] and kills on entry, 0.01 s later. E1 and E2 spawn
// 0.5 s apart. M2 takes E1 at its spawn and marks it at t = 1; at 2 and 3 it attacks the marked E1 again
// (ready, but the target carries its type's mark: no cast), and at 4 E1 and E2 (age 3.5) are both out of
// its range: E2 passes M2 unmarked.
test('race: a Skill Support hero skips an enemy carrying its mark and marks the next one', () => {
  // M1 is Skill Support: at E1's entry (t = 4) it skips it (marked), takes E2 at its entry (4.5) and marks it
  // at 5.5. K kills both at arc 9.01, E1 with M2's mark and E2 with M1's: a mark share of 1/2 each.
  const race = oneShotRace([marker(0, 0, 3), marker(1, 4, 8, { support: true }), hero(2, 0.01, 9, 10)], LANES, stream(0.5, [2]), RULES)
  assert.deepEqual(outcomesOf(race), [{ killer: 2, marks: [0], kills: 1, arc: 9.01 }, { killer: 2, marks: [1], kills: 1, arc: 9.01 }])
})

test('race: a ready hero does not cast on a target that carries its type\'s mark', () => {
  // M1 is not Skill Support: at t = 4 it takes the leading E1, marked by M2 and not spent, so still eligible
  // while M1 is ready (cl::bll); its attacks at 5 … 8 do not cast (cl::blm casts only on an unmarked target),
  // so E1 keeps M2's mark, and M1 holds E1 until it leaves at 8: E2 passes it unmarked.
  const race = oneShotRace([marker(0, 0, 3), marker(1, 4, 8), hero(2, 0.01, 9, 10)], LANES, stream(0.5, [2]), RULES)
  assert.deepEqual(outcomesOf(race), [{ killer: 2, marks: [0], kills: 1, arc: 9.01 }, { killer: 2, marks: [], kills: 1, arc: 9.01 }])
})

test('race: the extra marks of a cast fall only on enemies without that type\'s mark', () => {
  // M1, Skill Support with one extra mark within 1, covers [3.2, 8]: it skips the marked E1 at its entry
  // (3.2), takes E2 at 3.7 and casts at 4.7 with E2 at arc 4.2. E1 (arc 4.7) is 0.5 from it but already
  // carries M2's mark, so the extra mark finds no enemy and E1 keeps M2's mark.
  const m1 = marker(1, 3.2, 8, { support: true, skill: { extraMarks: 1, extraRadius: 1 } })
  const race = oneShotRace([marker(0, 0, 3), m1, hero(2, 0.01, 9, 10)], LANES, stream(0.5, [2]), RULES)
  assert.deepEqual(outcomesOf(race), [{ killer: 2, marks: [0], kills: 1, arc: 9.01 }, { killer: 2, marks: [1], kills: 1, arc: 9.01 }])
})

test('race: a spent futureHp comes back futureHpReset after it was spent; spending it again does not restart that', () => {
  // KX (0) covers [0, 3], attacks every 0.4 s with a skill ready at once (cl::bll: no overkill guard while
  // ready) and a flight of 1.5 s; K2 (1) covers only [1.3, 1.5]; futureHpReset 1. KX spends E1 at 0.4 (its
  // hit lands at 1.9, half a second after the reset) and fires at the spent E1 again at 0.8 and 1.2: the
  // count started at 0.4 runs on (by.cs:3767-3779), so futureHp comes back at 1.4. K2 takes E1 then (age
  // 1.4, inside [1.3, 1.5]) and its hit lands at 1.45: K2's kill at arc 1.45. Were futureHp never to come
  // back before a hit that lands after the reset, or the count to restart at each shot, E1 would stay spent
  // past 1.5 and die to KX's first hit at arc 1.9.
  const kx = hero(0, 0.4, 0, 3, { flight: 1.5, skill: skill() })
  const race = oneShotRace([kx, hero(1, 0.05, 1.3, 1.5)], LANES, stream(1, [1]), { ...RULES, futureHpReset: 1 })
  assert.deepEqual(outcomesOf(race), [{ killer: 1, marks: [], kills: 1, arc: 1.45 }])
})

test('race: the instant roll skips the cooldown', () => {
  // M (0), Skill Support, covers [0, 10] and attacks every 1 s while ready; its cooldown is 2 s, but every
  // cast rolls instant (chance 1). Its first ready time r is drawn in (0, 2]; it marks E1 (spawned at 0) at
  // r + 1 < 4. From then on it is ready after every cast, so each second it marks the leading unmarked
  // enemy, at age r + 1: the enemies spawn 1 s apart and K (1) kills them at arc 4.01, so all six die
  // marked. With the cooldown, M would mark at most one enemy every 3 s.
  const m = hero(0, 1, 0, 10, { kills: false, castKills: false, support: true, skill: skill({ markGroup: 0, cooldown: 2, instant: 1 }) })
  const race = oneShotRace([m, hero(1, 0.01, 4, 5)], LANES, stream(1, [6]), RULES)
  assert.deepEqual(outcomesOf(race).map(({ killer, marks, kills }) => ({ killer, marks, kills })), [{ killer: 1, marks: [0], kills: 6 }])
})

test('race: an idle hero is told of an enemy whose futureHp comes back, and takes it at its entry', () => {
  // K1 (0) covers [0, 1.5], attacks every 0.4 s, its hits fly 10 s; H2 (1) covers [3, 4] and kills 0.05 s
  // after an entry; futureHpReset 2.5. E1 spawns at 0, E2 at 0.5. K1 spends E1 at 0.4 (back at 2.9) and E2
  // at 0.8 (back at 3.3). H2 takes E1 at its entry (3, unspent again) and kills it at 3.05; it then looks
  // for the next entry of an enemy it may take: E2 is spent, so none. At 3.3 E2's futureHp comes back and
  // H2 is told: it takes E2 at its entry (3.5) and kills it at arc 3.05 too. Left untold, H2 would never see
  // E2 and K1's hit would kill it at 10.8 (arc 10.3).
  const race = oneShotRace([hero(0, 0.4, 0, 1.5, { flight: 10 }), hero(1, 0.05, 3, 4)], LANES, stream(0.5, [2]), { ...RULES, futureHpReset: 2.5 })
  assert.deepEqual(outcomesOf(race), [{ killer: 1, marks: [], kills: 2, arc: 3.05 }])
})

test('race: an idle hero whose skill gets ready again is told of the spent enemies it may now take', () => {
  // K1 (0) covers [0, 1.5], attacks every 0.4 s, its hits fly 10 s and futureHp never comes back in time.
  // X (1) covers [3, 4], kills 0.05 s after a fill and has a skill of the cl::bll types with a cooldown of
  // 0.5 s (ready by 0.5 at the latest, the start of its cycle being drawn in (0, 0.5]). E1 spawns at 0, E2 at
  // 1; K1 spends E1 at 0.4 and E2 at 1.4. Ready, X takes the spent E1 at its entry (3), casts and kills it at
  // 3.05: not ready now, X may take no spent enemy and waits for none. At 3.55 its skill is ready again and
  // it is told of E2's entry (4): it takes E2 then and kills it at arc 3.05 too. Left untold, X would wait
  // forever and K1's hit would kill E2 at 11.4 (arc 10.4).
  const x = hero(1, 0.05, 3, 4, { skill: skill({ cooldown: 0.5 }) })
  const race = oneShotRace([hero(0, 0.4, 0, 1.5, { flight: 10 }), x], LANES, stream(1, [2]), RULES)
  assert.deepEqual(outcomesOf(race), [{ killer: 1, marks: [], kills: 2, arc: 3.05 }])
})

test('race: a race that does not advance stops with an error, not a value', () => {
  // A hero that attacks with an interval of 0 and never kills fills again at the same instant without end.
  // The event budget (one-shot-race.ts budget): 1000 per spawn and hero, 1 spawn and 1 hero (2000), and 2
  // per hero and step of 0.01 s over the 20 s the wave can last (4000): 6000 events.
  const stuck = hero(0, 0, 0, 20, { kills: false, castKills: false })
  assert.throws(() => oneShotRace([stuck], LANES, stream(1, [1]), RULES), /^Error: one-shot race: more than 6000 events for 1 spawns and 1 heroes/)
})

test('race: with a frame time the frame a hero takes its target in counts on its timer', () => {
  // Frames of 0.1 s. E1 waits one frame and spawns at 0.1; K (attack every 1 s, its hit lands at once)
  // takes it in the update of that frame, and that frame counts: the timer is full ten frames later, at
  // 1.0, where E1 has walked 0.9 (not 1.0, as it would were the timer to start a frame later).
  const race = oneShotRace([hero(0, 1, 0, 20)], LANES, stream(1, [1]), { ...RULES, frame: 0.1 })
  assert.deepEqual(outcomesOf(race), [{ killer: 0, marks: [], kills: 1, arc: 0.9 }])
})

test('race: a cast shot also hits the enemies within its radius of the target, where it lands', () => {
  // M (0) covers [0, 10]; its plain hit does not kill, its cast shot does and reaches 1.5 around the target,
  // and its skill is ready at once. It takes E1 at the spawn and casts at 1, when E2 (spawned at 0.9) is at
  // arc 0.1, 0.9 from E1: the shot lands at once and kills both, at arcs 1 and 0.1 (mean 0.55).
  const m = hero(0, 1, 0, 10, { kills: false, castKills: true, skill: skill({ exempt: false, mode: 'castShot', radius: 1.5 }) })
  const race = oneShotRace([m], LANES, stream(0.9, [2]), RULES)
  assert.deepEqual(outcomesOf(race), [{ killer: 0, marks: [], kills: 2, arc: 0.55 }])
})

test('race: a slow one-shot hero ahead of a fast one takes every third enemy (shares 1/3 : 2/3)', () => {
  // K1 (0) covers [5, 6] and attacks every 3 s; K2 (1) covers [7, 8] and kills 0.01 s after an entry. The
  // enemies E0 … E8 spawn 1 s apart. K1's timer runs from E0's entry (t = 5) and never stops: it always holds
  // a target (when K2 kills it, K1 takes the leading enemy in its range, the one that entered it last). Its
  // fills at 8, 11 and 14 find E2, E5 and E8 at age 6, inside its range: three kills at arc 6. K2 kills the
  // other six at arc 7.01.
  const race = oneShotRace([hero(0, 3, 5, 6), hero(1, 0.01, 7, 8)], LANES, stream(1, [9]), RULES)
  assert.equal(race[0].enemies, 9)
  assert.deepEqual(outcomesOf(race), [{ killer: 1, marks: [], kills: 6, arc: 7.01 }, { killer: 0, marks: [], kills: 3, arc: 6 }])
})

test('race state: distanceToTower is the one seen at the last refresh', () => {
  // goals-waves.json targeting distanceRefresh: refreshed once a second. An enemy walking 2 units a second
  // on the 20-unit lane, 2.7 s after its spawn, was last seen at 2 s: 20 − 2 × 2 = 16 (not 14.6).
  const state = new RaceState(LANES, { speed: 2, spacing: 1, firstDelay: 0, counts: [1], burnIn: 0, seed: 1 }, { ...RULES, distanceRefresh: 1 })
  assert.equal(state.distanceToTower({ lane: 0, spawn: 0 }, 2.7), 16)
})

test('race waves: the spawn wait is counted down a frame at a time, as the simulation counts it', () => {
  // team-sim/enemies.ts stepEnemies: delay −= frame each frame, the enemy spawns when it is at most 0. A wait
  // of 0.1 s is 6 frames of 1/60 s, but 0.1 − 6 × (1/60) by that subtraction stays above 0 (by 1e-17), so
  // the spawn comes on frame 7; 0.9 s ends on frame 54, 1.7 s on frame 103 (not 102).
  const frame = 1 / 60
  assert.deepEqual(spawnOffsets(0.1, 0.8, frame, 3).slice(0, 3).map((offset) => Math.round(offset / frame)), [7, 54, 103])
  // Without a frame time the wait is exact.
  assert.deepEqual(spawnOffsets(0.1, 0.8, 0, 3).slice(0, 3), [0.1, 0.1 + 0.8, 0.1 + 1.6])
})

test('race waves: an extra boss wave has one spawn more and its spacing times extraBossFactor', () => {
  // bz::bad IL_063D-IL_065A: the extra boss adds a spawn and multiplies the spacing by 0.92 (here 0.5).
  const base = { spacing: 1, firstDelay: 0, counts: [2, 2], extraBossFactor: 0.5, seed: 1 }
  assert.deepEqual(waveSpawns({ ...base, extraBoss: 1 }, 1, 0).offsets, [[0, 0.5, 1], [0, 0.5, 1]])
  assert.deepEqual(waveSpawns({ ...base, extraBoss: 0 }, 1, 0).offsets, [[0, 1], [0, 1]])
  assert.equal(waveSpawns({ ...base, extraBoss: 1 }, 1, 0).lanes.length, 6)
  // Each wave draws its extra boss from the seed + 2 (the lanes draw from the seed, the skills from + 1): at
  // chance 0.5 the waves with an extra spawn are those whose draw of that stream is below 0.5.
  const draws = createRng(1 + 2)
  const expected = Array.from({ length: 8 }, () => (draws() < 0.5 ? 3 : 2))
  const fromLanes = createRng(1)
  assert.notDeepEqual(expected, Array.from({ length: 8 }, () => (fromLanes() < 0.5 ? 3 : 2)), 'the seed and seed + 2 draw differently here')
  const half = waveSpawns({ ...base, counts: new Array(8).fill(2), extraBoss: 0.5 }, 1, 0)
  assert.deepEqual(half.offsets.map((offsets) => offsets.length), expected)
})

// Heroes that kill on entry (no delay: they fire at once and their hit lands at once).
function entryKillers(lanes, positions) {
  const heroes = positions.map((_, slot) => ({ slot, heroId: `h${slot}`, rangeWorld: 1, attackSpeed: 1, dps: { mantissa: 1, exponent: 3 }, crit: { expectation: 1 } }))
  return shootersOf(heroes, positions, lanes)
}

test('race roster: start phase p draws its lanes from laneSeed + 3p', () => {
  // Two lanes 100 apart, a hero on each killing every enemy at its entry; two phases of one wave of five on
  // seed 1. The enemies of each lane are those the draws of seed 1 (phase 0) and seed 4 (phase 1) put there,
  // blocks holding each lane once (race-waves.ts laneDraw).
  const lanes = lanesOf(laneMap([], [STRAIGHT, [[0, 100], [20, 100]]]), 0)
  const shooters = entryKillers(lanes, [{ x: 10, z: 0 }, { x: 10, z: 100 }])
  const delay = { ...NO_DELAY, race: { ...NO_DELAY.race, seed: 1 } }
  const enemy = { id: 'test', hpLog10: 2, speed: 1, stream: { spacing: 1, firstDelay: 0, phases: [[5], [5]], extraBoss: 0, extraBossFactor: 1 } }
  const onLane = (draw, lane) => draw.filter((each) => each === lane).length
  const [phase0, phase1] = [laneDraw(5, 2, 1), laneDraw(5, 2, 4)]
  assert.notEqual(onLane(phase0, 0), onLane(phase1, 0), 'the two seeds put the odd enemy on different lanes')
  const race = raceOf(shooters, lanes, enemy, delay, [])
  assert.deepEqual(race.map((lane) => lane.enemies), [onLane(phase0, 0) + onLane(phase1, 0), onLane(phase0, 1) + onLane(phase1, 1)])
})

test('race roster: the leaks of the start phases are added up too', () => {
  // One lane; K covers [5, 6] and attacks every 3 s (an interval of 1 / attack speed), the enemies come 1 s
  // apart. As in the 1/3 : 2/3 race K takes E2, E5 and E8 at arc 6, and with no one behind it the other six
  // leak: per phase 9 enemies, 3 kills, 6 leaks; two phases add to 18, 6 and 12.
  const heroes = [{ slot: 0, heroId: 'h0', rangeWorld: 0.5, attackSpeed: 1 / 3, dps: { mantissa: 1, exponent: 3 }, crit: { expectation: 1 } }]
  const shooters = shootersOf(heroes, [{ x: 5.5, z: 0 }], LANES)
  const delay = { ...NO_DELAY, interval: (attackSpeed) => 1 / attackSpeed, race: { ...NO_DELAY.race, seed: 7 } }
  const enemy = { id: 'test', hpLog10: 2, speed: 1, stream: { spacing: 1, firstDelay: 0, phases: [[9], [9]], extraBoss: 0, extraBossFactor: 1 } }
  const [lane] = raceOf(shooters, LANES, enemy, delay, [])
  assert.deepEqual([lane.enemies, lane.outcomes.reduce((sum, outcome) => sum + outcome.kills, 0), lane.leaks], [18, 6, 12])
})

test('race roster: the start phases are played one after the other and added up', () => {
  // Two phases of one wave of three: the race counts six enemies on the lane, all killed by the one hero.
  const heroes = [{ slot: 0, heroId: 'h0', rangeWorld: 20, attackSpeed: 1, dps: { mantissa: 1, exponent: 3 }, crit: { expectation: 1 } }]
  const shooters = shootersOf(heroes, [{ x: 10, z: 0 }], LANES)
  const enemy = { id: 'test', hpLog10: 2, speed: 1, stream: { spacing: 1, firstDelay: 0, phases: [[3], [3]], extraBoss: 0, extraBossFactor: 1 } }
  const race = raceOf(shooters, LANES, enemy, NO_DELAY, [])
  assert.equal(race[0].enemies, 6)
  assert.equal(race[0].outcomes.reduce((sum, outcome) => sum + outcome.kills, 0), 6)
})

test('race members: the cooldown runs at the cooldown speed (skill-timing.json cooldownSpeed)', () => {
  // A cooldown of C at speed r lasts C / r: an archer whose cooldown speed were 2 is ready again in half.
  const gameData = syntheticGameData(['militia', 'archer'], [])
  const ctx = toyContext(gameData, TWO_LANES, accountAt(gameData, 3))
  const core = evaluateCore(team(['militia', 0], ['archer', 3]), ctx)
  const { envs, lanes } = teamKills(core, ctx)
  const heroes = core.heroes.map((stats) => ({ ...stats, skill: { ...stats.skill, cooldownSpeed: 2 } }))
  const [, archer] = raceMembers(core.instances, heroes, envs, lanes)
  assert.ok(core.heroes[1].skill.cooldown > 0)
  assert.ok(near(archer.skill.cooldown, core.heroes[1].skill.cooldown / 2))
  assert.equal(models.goals.killRules.killShare.race.status, 'modelChoice')
})
