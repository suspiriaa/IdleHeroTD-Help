// The wave simulation on hand-made lanes and on a real team: determinism, a lone hero covering a
// lane, a team too weak for its wave, and hand-timed toy cases (time and tick of a kill, leading-enemy
// targeting, the overkill guard, the retarget timer, the tie of two leading enemies, an aura tag read at
// death).
//
// The toy cases use a synthetic Viking record that never crits (crit chance −1: the live roll is
// Random.Range(0, 100) <= critChance) and with a damage ratio equal to its attack speed (1.25), so its
// hit is its level damage, and a frame of 1/16 s, so every frame time is exact in
// binary. Constants of goals-waves.json used by the hand timings: the first enemy waits 0.1 s
// (enemy.spawn firstDelay), enemies walk 3 units per game second (enemy.walk normal), a projectile
// leaves after the wind-up 0.4 / (max(1, attSpeed) + 0.25) = 0.4 / 1.5 s and flies 15 units per second
// (enemy.projectile), heroes retarget every gameSpeedEffect = 1 s. The neutral account at wave 1 gives a
// tier-1 enemy 10 HP. Each frame moves the enemies, then the heroes act, then the hits due land.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { context, evaluator, models, realGameData, realMapData } from './fixtures/team-eval-fixture.mjs'
import { laneMap, STRAIGHT, toyContext, toyData, withoutSelfBuffs } from './fixtures/team-sim-fixture.mjs'

const { buildWorld, simulateWaves } = await loadTsModule('src/lib/team-sim/index.ts')
const { stepEnemies } = await loadTsModule('src/lib/team-sim/enemies.ts')
const { stepHero } = await loadTsModule('src/lib/team-sim/heroes.ts')
const { ALIVE } = await loadTsModule('src/lib/team-sim/state.ts')
const { neutralTeamAccount } = await loadTsModule('src/lib/team-account/neutral.ts')
const { evaluateCore, inReach } = evaluator

const DT = 1 / 16

// Viking without crits and with hit = level damage; the ballista as the game has it.
const data = toyData(['viking', 'ballista'], ['viking'])
// The vikings of these toys attack as plain heroes: their own attack speed buff is left out (withoutSelfBuffs).
const toyCtx = (map, wave = 1) => withoutSelfBuffs(toyContext(data, map, wave))
const viking = (slot, levelDpsLog10, extra = {}) => ({ heroId: 'viking', slot, style: 'balanced', levelDpsLog10, ...extra })
const HIT_5 = Math.log10(5)
const ONE_SHOT = 3
const near = (a, b, tolerance = 1e-9) => Math.abs(a - b) <= tolerance

test('toy: the viking hit is 5, its interval 0.8 s and its range 3.6 (the inputs of the hand timings)', () => {
  const ctx = toyCtx(laneMap([[10, 0]], [STRAIGHT]))
  const [hero] = evaluateCore([viking(0, HIT_5)], ctx).heroes
  assert.equal(hero.attackSpeed, 1.25)
  assert.ok(near(hero.dps.mantissa * 10 ** hero.dps.exponent, 5 * hero.crit.expectation * 1.25, 1e-12))
  assert.ok(hero.rangeWorld > 3.4375 && hero.rangeWorld < 3.625, `${hero.rangeWorld}`)
  const [simHero] = buildWorld([viking(0, HIT_5)], ctx, DT, 1).heroes
  assert.deepEqual(simHero.crit, [0, 0, 0, 0])
  assert.equal(simHero.interval, Math.fround(0.8))
})

test('toy: one hero, one straight lane, one enemy: the kill lands on the hand-timed tick', () => {
  // Viking at (10, 0) covers arcs [6.4, 13.6]. The enemy spawns on frame 2 (0.1 − 2/16 ≤ 0) at arc 0 and
  // walks 3/16 per frame: arc 3/16 × (n − 2) on frame n. It is first in range on frame 37 (arc 6.5625;
  // frame 36 has 6.375). The attack timer counts from that frame: 13 frames reach 13/16 ≥ 0.8, so the
  // shots leave on frames 49 and 62 (3.0625 s and 3.875 s), when the enemy is at arcs 8.8125 and 11.25,
  // 1.1875 and 1.25 from the hero. Each lands after 0.4 / 1.5 + distance / 15: at 3.40833 s (frame 55)
  // and 4.225 s (frame 68, 4.25 s). Two hits of 5 take the 10 HP: the second kills at arc 3/16 × 66.
  const ctx = toyCtx(laneMap([[10, 0]], [STRAIGHT]))
  const result = simulateWaves([viking(0, HIT_5)], ctx, { seed: 1, waves: 1, dt: DT, spawns: [[{ kind: 'tier1' }]], trace: true })
  assert.equal(result.spawned, 1)
  assert.equal(result.leaked, 0)
  assert.deepEqual(result.killsBySlot, { 0: { tier1: 1 } })
  const [record] = result.records
  assert.equal(record.killer, 0)
  assert.equal(record.spawnedAt, 2 / 16)
  assert.equal(record.endedAt, 68 / 16)
  assert.equal(record.arc, (3 / 16) * 66)
  assert.equal(record.oneShot, false)
  assert.deepEqual(result.trace.shots.map((shot) => shot.firedAt), [49 / 16, 62 / 16])
  assert.ok(near(result.trace.shots[0].landsAt, 49 / 16 + 0.4 / 1.5 + 1.1875 / 15))
  assert.ok(near(result.trace.shots[1].landsAt, 62 / 16 + 0.4 / 1.5 + 1.25 / 15))
  assert.equal(result.seconds, 68 / 16)
})

test('toy: with two enemies in range the hero shoots the leading one, not the nearest', () => {
  // Viking at (1.5, 0) covers arcs [0, 5.1]. A spawns on frame 2, B (delay 0.5) on frame 8. The hero
  // takes A on frame 2 (the only enemy) and fires on frame 14. On frame 18 its retarget timer reaches 1 s:
  // A (arc 3, distanceToTower refreshed to 17) leads B (arc 1.875, still 20), though B stands nearer
  // (0.375 against 1.5). The second shot on frame 27 goes to A again: A at arc 4.6875 (3.1875 away), B at
  // 3.5625 (2.0625 away). It lands at 27/16 + 0.4/1.5 + 3.1875/15 = 2.16667 s, frame 35: A dies. B is at
  // arc 5.25 on frame 36, out of range, and walks to the tower.
  const ctx = toyCtx(laneMap([[1.5, 0]], [STRAIGHT]))
  const result = simulateWaves([viking(0, HIT_5)], ctx, {
    seed: 1, waves: 1, dt: DT, trace: true, spawns: [[{ kind: 'tier1' }, { kind: 'tier1', delay: 0.5 }]],
  })
  const [a, b] = [0, 1]
  assert.deepEqual(result.trace.shots.map((shot) => [shot.firedAt, shot.enemy]), [[14 / 16, a], [27 / 16, a]])
  const killed = result.records.find((record) => record.id === a)
  assert.equal(killed.killer, 0)
  assert.equal(killed.endedAt, 35 / 16)
  assert.equal(result.records.find((record) => record.id === b).killer, -1)
  assert.equal(result.leaked, 1)
})

test('toy: the overkill guard keeps a second hero from firing at an enemy the first hit on its way will kill', () => {
  // Two one-shot Vikings at (1, 0) and (1, 3) both take the first enemy at its spawn (frame 2), and both
  // timers fill on frame 14. The near one fires first (team order): the hit of 100 × the HP takes the
  // enemy's futureHp below 0 at once. The far one's timer then fires into cl::blj: by::zj refuses an
  // enemy whose futureHp is spent, no other enemy is in range, and its timer starts again from 0. The
  // near shot lands at 0.875 + 0.4/1.5 + 1.25/15 = 1.225 s (frame 20). The near timer holds 3/16: on
  // frame 18 its retarget timer runs out and cl::ble finds no enemy, the first one's futureHp being spent.
  // The second enemy (delay 3) spawns on frame 48 in both ranges: the near hero fires on frame 57 (3/16 +
  // 10/16) and kills it on frame 62 (57/16 + 0.4/1.5 + 0.6875/15 = 3.875 s); the far one fills its timer
  // on frame 60 (10/16 + 3/16) but finds the futureHp spent again, and starts over. Nothing is wasted.
  const ctx = toyCtx(laneMap([[1, 0], [1, 3]], [STRAIGHT]))
  const result = simulateWaves([viking(0, ONE_SHOT), viking(1, ONE_SHOT)], ctx, {
    seed: 1, waves: 1, dt: DT, trace: true, spawns: [[{ kind: 'tier1' }, { kind: 'tier1', delay: 3 }]],
  })
  assert.deepEqual(result.trace.shots.map((shot) => [shot.firedAt, shot.index, shot.enemy]), [[14 / 16, 0, 0], [57 / 16, 0, 1]])
  assert.deepEqual(result.killsBySlot, { 0: { tier1: 2 }, 1: {} })
  assert.deepEqual(result.records.map((record) => [record.endedAt, record.oneShot]), [[20 / 16, true], [62 / 16, true]])
  assert.equal(result.wastedShots, 0)
})

test('toy: the retarget timer moves the hero to an enemy that has come to lead on another lane', () => {
  // Viking at (10, 0) with hit 1 (no kill). Lane 0 runs (6.5, 0) → (13.5, 0) → (13.5, 30), 37 long; lane
  // 1 runs (12, −14) → (12, 26), 40 long. B spawns on lane 1 on frame 2, A on lane 0 on frame 34 (delay
  // 2.1), in range at once (3.5 away): the hero takes A, the only enemy in range, and fires on frames 46
  // and 59. On frame 50 B (arc 9, z = −5) is out of range. On frame 66 the retarget finds both in range:
  // B at arc 12 (distanceToTower refreshed to 40 − 12 = 28) leads A at arc 6 (37 − 6 = 31), though A is
  // nearer (2.5 against 2.83). The shot of frame 72 goes to B.
  const map = laneMap([[10, 0]], [[[6.5, 0], [13.5, 0], [13.5, 30]], [[12, -14], [12, 26]]])
  const ctx = toyCtx(map)
  const result = simulateWaves([viking(0, 0)], ctx, {
    seed: 1, waves: 1, dt: DT, trace: true, spawns: [[{ kind: 'tier1', lane: 1, delay: 0.1 }, { kind: 'tier1', lane: 0, delay: 2.1 }]],
  })
  const [b, a] = [0, 1]
  assert.deepEqual(result.trace.shots.slice(0, 3).map((shot) => [shot.firedAt, shot.enemy]), [[46 / 16, a], [59 / 16, a], [72 / 16, b]])
})

test('toy: of two enemies with the same distanceToTower the first spawned is taken', () => {
  // Both spawn on frame 2 at the lane start (delay 0.1 each): both distances are 20. The hero fires on
  // frame 14 at the first of the spawn list.
  const ctx = toyCtx(laneMap([[1, 0]], [STRAIGHT]))
  const result = simulateWaves([viking(0, HIT_5)], ctx, { seed: 1, waves: 1, dt: DT, trace: true, spawns: [[{ kind: 'tier1' }, { kind: 'tier1', delay: 0.1 }]] })
  assert.deepEqual([result.trace.shots[0].firedAt, result.trace.shots[0].enemy], [14 / 16, 0])
})

test('a spent futureHp comes back to the HP left after 1 game second; futureHp follows the HP down', () => {
  // goals-waves.json enemy.futureHp: futureHpReset 1 s (by.hbn), futureHpFrame.
  const ctx = toyCtx(laneMap([[10, 0]], [STRAIGHT]))
  const world = buildWorld([viking(0, HIT_5)], ctx, DT, 1)
  const enemy = {
    id: 0, wave: 0, kind: 0, lane: 0, delay: 0, state: ALIVE, spawnedAt: 0, arc: 0, segment: 1, position: { x: 0, z: 0 },
    hp: 0.5, futureHp: 0, futureWait: 1, auraClock: 0, curse: 1, distance: 20, refresh: 0, marks: [],
  }
  const state = { world, rng: () => 0.5, now: 0, enemies: [enemy], pending: 1, heroes: [], events: [], seq: 0, damage: world.damage[0], records: [], nextId: 1, spawned: 1, wasted: 0, trace: null }
  const frames = (n) => { for (let i = 0; i < n; i += 1) { state.now += DT; stepEnemies(state) } }
  frames(15)
  assert.equal(enemy.futureHp, 0)
  frames(1)
  assert.equal(enemy.futureHp, 0.5)
  enemy.hp = 0.3
  frames(1)
  assert.equal(enemy.futureHp, 0.3)
  assert.equal(enemy.futureWait, 1)
})

test('distanceToTower is refreshed once its timer reaches 1 game second, and the timer starts again from 0', () => {
  // by::Update: hct = 0 on each refresh (goals-waves.json distanceRefresh). Frames of 0.3 s: the timer reaches
  // 1.2 on frame 4 (arc 3.6, distance 16.4) and next on frame 8 (arc 7.2, distance 12.8); a timer that kept
  // the 0.2 left over would refresh on frame 7.
  const world = buildWorld([viking(0, HIT_5)], toyCtx(laneMap([[10, 50]], [STRAIGHT])), 0.3, 1)
  const enemy = {
    id: 0, wave: 0, kind: 0, lane: 0, delay: 0, state: ALIVE, spawnedAt: 0, arc: 0, segment: 1, position: { x: 0, z: 0 },
    hp: 1, futureHp: 1, futureWait: 1, auraClock: 0, curse: 1, distance: 20, refresh: 0, marks: [],
  }
  const state = { world, rng: () => 0.5, now: 0, enemies: [enemy], pending: 1, heroes: [], events: [], seq: 0, damage: world.damage[0], records: [], nextId: 1, spawned: 1, wasted: 0, trace: null }
  const frames = (n) => { for (let i = 0; i < n; i += 1) { state.now += 0.3; stepEnemies(state) } }
  frames(4)
  assert.ok(near(enemy.distance, 16.4))
  frames(3)
  assert.ok(near(enemy.distance, 16.4))
  frames(1)
  assert.ok(near(enemy.distance, 12.8))
})

test('the attack timer drops its leftover after a frame that fired; the cooldown counts from the frame the active time ends', () => {
  // cl.Update: het += step; while het >= interval fire; if fired het = 0 (cl.cs:3199). Frames of 0.3 s and an
  // interval of 0.8: the timer reaches 0.9 on frame 3 and fires; the 0.1 left over is dropped, so the shots
  // fall on frames 3, 6, 9 and 12. A kept leftover would fire on frame 8. The enemy stands in range and its
  // futureHp never runs out; the cooldown is far off, so no cast.
  const world = buildWorld([viking(0, HIT_5)], toyCtx(laneMap([[10, 0]], [STRAIGHT])), 0.3, 1)
  assert.ok(near(world.heroes[0].interval, 0.8, 1e-6))
  const enemy = {
    id: 0, wave: 0, kind: 0, lane: 0, delay: 0, state: ALIVE, spawnedAt: 0, arc: 10, segment: 1, position: { x: 10, z: 0 },
    hp: 1e9, futureHp: 1e9, futureWait: 1, auraClock: 0, curse: 1, distance: 10, refresh: 0, marks: [],
  }
  const timers = { attack: 0, retarget: 0, target: null, active: 0, cooldown: 1e9, buffValue: [], buffLeft: [], buffInstant: [], buffDamage: [], buffSpeed: [], buffSplash: [], damageFactor: 1, interval: world.heroes[0].interval, range: world.heroes[0].range }
  const trace = { waves: [], shots: [], casts: [], initial: [] }
  const state = { world, rng: () => 1, now: 0, enemies: [enemy], pending: 1, heroes: [timers], events: [], seq: 0, damage: world.damage[0], records: [], nextId: 1, spawned: 1, wasted: 0, trace }
  for (let frame = 1; frame <= 12; frame += 1) {
    state.now = frame * 0.3
    stepHero(state, world.heroes[0])
  }
  assert.deepEqual(trace.shots.map((shot) => Math.round(shot.firedAt / 0.3)), [3, 6, 9, 12])

  // Skill timers (skill-timing.json timerOrder, cl.cs:2948-2999): with 0.1 s of active time left, frames of
  // 1/16 s end it on frame 2, and the cooldown counts down in that same frame (1 − 1/16), not from frame 3.
  const skill = { attack: 0, retarget: 0, target: null, active: 0.1, cooldown: 1, buffValue: [], buffLeft: [], buffInstant: [], buffDamage: [], buffSpeed: [], buffSplash: [], damageFactor: 1, interval: 1, range: 1 }
  const idle = { ...state, world: buildWorld([viking(0, HIT_5)], toyCtx(laneMap([[10, 0]], [STRAIGHT])), DT, 1), enemies: [], heroes: [skill], trace: null }
  stepHero(idle, idle.world.heroes[0])
  assert.deepEqual([skill.active > 0, skill.cooldown], [true, 1])
  stepHero(idle, idle.world.heroes[0])
  assert.deepEqual([skill.active, skill.cooldown], [0, 1 - DT])
  stepHero(idle, idle.world.heroes[0])
  assert.equal(skill.cooldown, 1 - 2 * DT)
})

test('toy: an aura tags a kill only inside its range and while its skill is active', () => {
  // Lane A along z = 0 and lane B along z = 30. One-shot Vikings kill at the entry of each lane; a
  // Skill Support Ballista at (3, −2) reaches the kills of lane A only. A death on lane A carries the
  // ballista tag exactly when the ballista skill is active at that moment; lane B never does.
  const map = laneMap([[3, 0.5], [3, 30.5], [3, -2]], [STRAIGHT, [[0, 30], [20, 30]]])
  const ctx = toyCtx(map)
  const members = [viking(0, ONE_SHOT), viking(1, ONE_SHOT), { heroId: 'ballista', slot: 2, style: 'balanced', skillSupport: true }]
  const ballista = evaluateCore(members, ctx).heroes[2]
  const result = simulateWaves(members, ctx, { seed: 7, waves: 10, dt: DT, trace: true })
  const casts = result.trace.casts.filter((cast) => cast.index === 2)
  // In Skill Support mode the attack timer only runs once the cooldown is spent, so a cast follows the
  // one before by at least the active time, the cooldown and one attack interval (instant chance 0).
  assert.equal(ballista.skill.instantChance, 0)
  assert.ok(casts.length >= 2, `${casts.length} casts`)
  for (let i = 1; i < casts.length; i += 1) {
    assert.ok(casts[i].at - casts[i - 1].at >= ballista.skill.activeTime + ballista.skill.cooldown + 1 / ballista.attackSpeed - DT, `cast ${i}`)
  }
  const windows = [
    ...result.trace.initial.filter((entry) => entry.index === 2 && entry.active > 0).map((entry) => [0, entry.active]),
    ...casts.map((cast) => [cast.at, cast.at + ballista.skill.activeTime]),
  ]
  const ballistaAt = { x: 3, z: -2 }
  let tagged = 0
  let untaggedInRange = 0
  for (const record of result.records.filter((entry) => entry.killer >= 0)) {
    const has = record.realized.auras.includes(2)
    const inRange = inReach(ballistaAt, record.point, ballista.rangeWorld)
    const active = windows.some(([from, to]) => record.endedAt >= from && record.endedAt < to - DT / 2)
    const inactive = windows.every(([from, to]) => record.endedAt < from || record.endedAt >= to + DT / 2)
    assert.equal(inRange, record.lane === 0, `lane ${record.lane}`)
    if (!inRange) assert.equal(has, false)
    else if (active) assert.equal(has, true, `death at ${record.endedAt}`)
    else if (inactive) assert.equal(has, false, `death at ${record.endedAt}`)
    if (has) tagged += 1
    else if (inRange) untaggedInRange += 1
  }
  assert.ok(tagged > 0 && untaggedInRange > 0, `${tagged} tagged, ${untaggedInRange} untagged in range`)
})

test('single hero covering the lane gets every kill', () => {
  // A one-shot Viking at the middle of a 6-unit lane reaches all of it (range 3.6 > 3).
  const ctx = toyCtx(laneMap([[3, 0]], [[[0, 0], [6, 0]]]))
  const result = simulateWaves([viking(0, ONE_SHOT)], ctx, { seed: 3, waves: 3 })
  // Waves 1, 2 and 3 (k = 1, 2, 3): 10 + 11 + 12 enemies.
  assert.equal(result.spawned, 33)
  assert.equal(result.leaked, 0)
  assert.deepEqual(result.killsBySlot, { 0: { tier1: 30, tier2: 3 } })
  assert.equal(result.shareBySlot[0], 1)
})

test('too weak team leaks enemies', () => {
  // A level-1 Viking (hit 10) against wave 100 covers 7.2 of a 20-unit lane: every enemy reaches the tower.
  const ctx = toyCtx(laneMap([[10, 0]], [STRAIGHT]), 100)
  const result = simulateWaves([viking(0, 1)], ctx, { seed: 3, waves: 2 })
  assert.ok(result.spawned > 0)
  assert.equal(result.leaked, result.spawned)
  assert.deepEqual(result.killsBySlot, { 0: {} })
  assert.ok(result.yieldLog10.exp < -300)
})

// The screenshot EXP team on Barren Desert, on the slots of its saved preset, neutral account.
const SCREENSHOT = [
  ['ballista', 0], ['archer', 1], ['veteran', 2], ['viking', 3], ['veteran', 4], ['veteran', 5], ['wizard', 6], ['necromancer', 7], ['wizard', 8], ['wizard', 9],
].map(([heroId, slot]) => ({ heroId, slot, style: heroId === 'viking' ? 'industrialist' : 'tycoon' }))
const desertCtx = () => context(realGameData, realMapData, neutralTeamAccount(3139, 6000, realGameData, models, 5000), 2)

test('same seed same result; different seed different but close', () => {
  const ctx = desertCtx()
  const first = simulateWaves(SCREENSHOT, ctx, { seed: 11, waves: 10 })
  const again = simulateWaves(SCREENSHOT, ctx, { seed: 11, waves: 10 })
  const other = simulateWaves(SCREENSHOT, ctx, { seed: 12, waves: 10 })
  assert.deepEqual(again, first)
  assert.notDeepEqual(other.records, first.records)
  for (const slot of Object.keys(first.shareBySlot)) {
    assert.ok(Math.abs(first.shareBySlot[slot] - other.shareBySlot[slot]) <= 0.1, `slot ${slot}: ${first.shareBySlot[slot]} vs ${other.shareBySlot[slot]}`)
  }
  for (const goal of ['gold', 'exp', 'energy']) {
    assert.ok(Math.abs(first.yieldLog10[goal] - other.yieldLog10[goal]) <= 0.1, `${goal}: ${first.yieldLog10[goal]} vs ${other.yieldLog10[goal]}`)
  }
  assert.ok(Math.abs(first.seconds - other.seconds) <= 0.1 * first.seconds)
})
