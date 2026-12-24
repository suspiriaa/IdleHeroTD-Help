// The damage skills the wave simulation plays (skills-damage.json), checked over runs with the trace. The
// neutral account has skill power 0, so every value is its a: Militia area × 3, Witch curse × 1.5, Scout
// cast shot × 7.5, Sniper cast shot × 5 with a 4-unit splash, Champion round(8) strikes × 1 over 3 s. A
// Scout with mastery level L casts × 7.5 × 2.5·mp·L with the same 4-unit splash (skill-mastery.json scout).
//
// Frames are 1/16 s and the lane is straight from (0, 0) to (20, 0): an enemy spawned on frame s is at
// arc 3/16 × (f − s) on frame f (3 units per game second), so its position on any frame is known. Wave 1
// gives a tier-1 enemy 10 HP. Heroes of `plain` never crit and hit their level damage × their rarity factor.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator, models, withHero } from './fixtures/team-eval-fixture.mjs'
import { laneMap, STRAIGHT, toyContext, toyData } from './fixtures/team-sim-fixture.mjs'

const { simulateWaves } = await loadTsModule('src/lib/team-sim/index.ts')
const { evaluateCore, inReach } = evaluator

const DT = 1 / 16
const FRAMES = 16
const PLAIN = ['militia', 'viking', 'scout', 'sniper', 'champion']
const data = toyData(['militia', 'witch', 'viking', 'scout', 'sniper', 'champion'], PLAIN)
const frameOf = (seconds) => Math.round(seconds * FRAMES)
const landingFrame = (seconds) => Math.ceil(seconds * FRAMES - 1e-9)
const arcAt = (record, frame) => (3 / FRAMES) * (frame - frameOf(record.spawnedAt))
const ON_LANE = (x) => ({ x, z: 0 })
const term = (list, id) => list.find((entry) => entry.term === id)
/** Real seconds between two aura evaluations at any game speed (goals-waves.json enemy.auras auraRefresh). */
const AURA_REFRESH = term(models.goalsWaves.enemy.auras, 'auraRefresh').value
/** Frames between two evaluations at the test's frame time (1/16 s). */
const EVAL_FRAMES = 2

/** The level damage (log10) that gives `heroId` the hit `hit` in a context (its rarity factor read back from a probe). */
function levelFor(ctx, heroId, hit) {
  const probe = evaluateCore([{ heroId, slot: 0, style: 'balanced', levelDpsLog10: 6 }], ctx).heroes[0]
  const factor = (probe.dps.mantissa * 10 ** probe.dps.exponent) / (probe.crit.expectation * probe.attackSpeed) / 1e6
  const level = Math.log10(hit / factor)
  const [hero] = evaluateCore([{ heroId, slot: 0, style: 'balanced', levelDpsLog10: level }], ctx).heroes
  assert.equal(Math.round(hero.dps.mantissa * 10 ** hero.dps.exponent / (hero.crit.expectation * hero.attackSpeed)), hit)
  return level
}

/** The windows a hero's skill is active: its starting state, then each cast for its active time. */
function activeWindows(result, index, activeTime) {
  return [
    ...result.trace.initial.filter((entry) => entry.index === index && entry.active > 0).map((entry) => [0, entry.active]),
    ...result.trace.casts.filter((cast) => cast.index === index).map((cast) => [cast.at, cast.at + activeTime]),
  ]
}

/** Records alive on `frame` within `range` of `x` on the straight lane. */
const reachedAt = (result, frame, x, range) => result.records.filter((record) => frameOf(record.spawnedAt) < frame && record.endedAt >= frame / FRAMES
  && inReach(ON_LANE(x), ON_LANE(arcAt(record, frame)), range))
/** True when an attack's projectile had landed on the enemy by `frame`. */
const hitBefore = (result, id, frame) => result.trace.shots.some((shot) => shot.enemy === id && shot.landsAt !== null && landingFrame(shot.landsAt) <= frame)

test('a militia cast lands on every enemy in its range after the wind-up and replaces the attack', () => {
  // Hit 4 (0.4 of 10 HP): an attack needs three hits, the cast (× 3 = 1.2) kills every enemy it reaches.
  // The waves hold tier-1 enemies only (see the next test for the others).
  const ctx = toyContext(data, laneMap([[10, 0]], [STRAIGHT]))
  const members = [{ heroId: 'militia', slot: 0, style: 'balanced', levelDpsLog10: levelFor(ctx, 'militia', 4) }]
  const [militia] = evaluateCore(members, ctx).heroes
  assert.equal(militia.skill.value, 3)
  const spawns = Array.from({ length: 8 }, () => Array.from({ length: 10 }, () => ({ kind: 'tier1' })))
  const result = simulateWaves(members, ctx, { seed: 4, waves: 8, dt: DT, trace: true, spawns })
  const casts = result.trace.casts.filter((cast) => cast.index === 0)
  assert.ok(casts.length >= 2, `${casts.length} casts`)
  // Wind-up 0.4 / (1 + 0.25) = 0.32 s: the cast lands on the first frame at or after it.
  let largest = 0
  for (const cast of casts) {
    const attacks = result.trace.shots.filter((shot) => shot.index === 0 && shot.firedAt === cast.at)
    assert.ok(attacks.length === 1 && attacks[0].cast && attacks[0].landsAt === null, 'the cast sends no projectile')
    const landing = landingFrame(cast.at + 0.4 / 1.25)
    const reached = reachedAt(result, landing, 10, militia.rangeWorld)
    for (const record of reached) {
      assert.equal(record.endedAt, landing / FRAMES, `enemy ${record.id}`)
      assert.equal(record.killer, 0)
    }
    largest = Math.max(largest, reached.length)
  }
  assert.ok(largest >= 2, `the largest cast reached ${largest} enemies`)
})

test('a militia cast lands the same hit on every enemy it reaches: one with more HP keeps the rest', () => {
  // cl/cj: the cast hit is the attack's damage on the cast target (4, no boss or shield factor here) × 3
  // = 12, landed on every enemy in range; a reached enemy loses 12 / (10 × its HP factor) of its HP
  // (goals-waves.json hpMultipliers: tier1 1, tier2 1.5, tier3 2): 1.2, 0.8, 0.6. Only enemies no attack
  // had hit before are counted.
  const ctx = toyContext(data, laneMap([[10, 0]], [STRAIGHT]))
  const members = [{ heroId: 'militia', slot: 0, style: 'balanced', levelDpsLog10: levelFor(ctx, 'militia', 4) }]
  const militia = evaluateCore(members, ctx).heroes[0]
  const factor = Object.fromEntries(models.goalsWaves.waveComposition.hpMultipliers.map((entry) => [entry.term, entry.value ?? entry.factor]))
  const result = simulateWaves(members, ctx, { seed: 4, waves: 15, dt: DT, trace: true })
  const byId = new Map(result.records.map((record) => [record.id, record]))
  let survived = 0
  let killed = 0
  for (const cast of result.trace.casts.filter((entry) => entry.index === 0)) {
    if (byId.get(cast.enemy).kind === 'boss') continue
    const landing = landingFrame(cast.at + 0.4 / 1.25)
    for (const record of reachedAt(result, landing, 10, militia.rangeWorld)) {
      if (record.kind === 'boss' || hitBefore(result, record.id, landing)) continue
      if (1.2 / factor[record.kind] >= 1) {
        assert.equal(record.endedAt, landing / FRAMES, `enemy ${record.id} (${record.kind})`)
        killed += 1
      } else {
        assert.ok(record.endedAt > landing / FRAMES, `enemy ${record.id} (${record.kind})`)
        survived += 1
      }
    }
  }
  assert.ok(killed > 0 && survived > 0, `${killed} killed, ${survived} survived a cast`)
})

const WITCHES = (hit) => (ctx) => [
  { heroId: 'viking', slot: 0, style: 'balanced', levelDpsLog10: levelFor(ctx, 'viking', hit) },
  { heroId: 'witch', slot: 1, style: 'balanced', skillSupport: true },
  { heroId: 'witch', slot: 2, style: 'balanced', skillSupport: true },
]

test('the witch curse turns a two-hit kill into one hit only while it was active at the last aura evaluation of the enemy', () => {
  // Viking hit 7 (0.7 of 10 HP): two hits, or one cursed hit (7 × 1.5 = 10.5). The Witch (Skill Support,
  // it deals 0) at (10, 1) reaches ±√(range² − 1) along the lane, more than the Viking at (10, 0). An enemy
  // evaluates its auras when its timer of real seconds reaches 0.1 (goals-waves.json
  // auraRefresh): with frames of 1/16 s every 2 frames after its spawn frame, before the heroes act. A hit
  // reads the curse of that evaluation. A cast on frame c makes the Witch active at the evaluations of
  // frames c + 1 to c + 160 (an active time of 10 s); a start with active time a, up to frame 16a.
  const ctx = toyContext(data, laneMap([[10, 0], [10, 1]], [STRAIGHT]))
  const members = WITCHES(7)(ctx).slice(0, 2)
  const [viking, witch] = evaluateCore(members, ctx).heroes
  assert.deepEqual([witch.skill.value, witch.skill.activeTime], [1.5, 10])
  assert.ok(Math.sqrt(witch.rangeWorld ** 2 - 1) > viking.rangeWorld)
  assert.ok(Math.ceil(AURA_REFRESH * FRAMES) === EVAL_FRAMES)
  const result = simulateWaves(members, ctx, { seed: 9, waves: 30, dt: DT, trace: true })
  const casts = result.trace.casts.filter((cast) => cast.index === 1).map((cast) => frameOf(cast.at))
  const initial = result.trace.initial.find((entry) => entry.index === 1).active
  const activeAt = (frame) => frame - 1 < initial * FRAMES || casts.some((cast) => frame >= cast + 1 && frame <= cast + witch.skill.activeTime * FRAMES)
  const kills = result.records.filter((record) => record.killer === 0)
  let cursed = 0
  for (const record of kills) {
    const spawn = frameOf(record.spawnedAt)
    const since = frameOf(record.endedAt) - spawn
    const evaluation = since >= EVAL_FRAMES ? spawn + EVAL_FRAMES * Math.floor(since / EVAL_FRAMES) : null
    const active = evaluation !== null && activeAt(evaluation)
    if (record.oneShot) assert.ok(active, `one-hit kill at ${record.endedAt}, the curse not active at its last evaluation`)
    if (active) cursed += 1
  }
  assert.ok(kills.some((record) => record.oneShot) && kills.some((record) => !record.oneShot) && cursed > 0)
})

test('two witch curses do not stack: the enemy keeps the larger (skills.json duplicateRules max)', () => {
  // Viking hit 6 (0.6): one hit under one curse is 0.9, under two stacked curses it would be 1.35. With both
  // witches (at (10, 1) and (10, −1)) active over an enemy no kill comes from a single hit.
  const ctx = toyContext(data, laneMap([[10, 0], [10, 1], [10, -1]], [STRAIGHT]))
  const members = WITCHES(6)(ctx)
  const witch = evaluateCore(members, ctx).heroes[1]
  const result = simulateWaves(members, ctx, { seed: 2, waves: 15, dt: DT, trace: true })
  const both = (seconds) => [1, 2].every((index) => activeWindows(result, index, witch.skill.activeTime)
    .some(([from, to]) => seconds >= from + AURA_REFRESH + DT && seconds < to))
  const kills = result.records.filter((record) => record.killer === 0)
  assert.ok(kills.some((record) => both(record.endedAt)), 'some kill falls under both curses')
  assert.equal(kills.filter((record) => record.oneShot).length, 0)
})

test('a scout cast shot multiplies the hit of its attack by 7.5', () => {
  // Scout hit 2 (0.2 of 10 HP): five attacks, or one cast shot (2 × 7.5 = 15). Every cast shot kills its
  // tier-1 target where it lands.
  const ctx = toyContext(data, laneMap([[10, 0]], [STRAIGHT]))
  const members = [{ heroId: 'scout', slot: 0, style: 'balanced', levelDpsLog10: levelFor(ctx, 'scout', 2) }]
  assert.equal(evaluateCore(members, ctx).heroes[0].skill.value, 7.5)
  const spawns = Array.from({ length: 10 }, () => Array.from({ length: 10 }, () => ({ kind: 'tier1' })))
  const result = simulateWaves(members, ctx, { seed: 6, waves: 10, dt: DT, trace: true, spawns })
  const byId = new Map(result.records.map((record) => [record.id, record]))
  const castShots = result.trace.shots.filter((shot) => shot.cast)
  assert.ok(castShots.length >= 2, `${castShots.length} cast shots`)
  for (const shot of castShots) {
    const target = byId.get(shot.enemy)
    assert.equal(target.endedAt, landingFrame(shot.landsAt) / FRAMES, `enemy ${shot.enemy}`)
    assert.equal(target.killer, 0)
  }
})

const SNIPER_LANE = laneMap([[10, 0]], [[[0, 0], [30, 0]]])

test('a sniper cast shot lands the same hit on every enemy within 4 of its target', () => {
  // Sniper hit 2: an attack takes 0.2, a cast shot 2 × 5 = 10, the whole HP of its target and of every
  // tier-1 enemy within the radius 4 (skills-damage.json sniper radius) of it that no attack had hit.
  const ctx = toyContext(data, SNIPER_LANE)
  const members = [{ heroId: 'sniper', slot: 0, style: 'balanced', levelDpsLog10: levelFor(ctx, 'sniper', 2) }]
  const spawns = Array.from({ length: 30 }, () => Array.from({ length: 10 }, () => ({ kind: 'tier1' })))
  const result = simulateWaves(members, ctx, { seed: 8, waves: 30, dt: DT, trace: true, spawns })
  const byId = new Map(result.records.map((record) => [record.id, record]))
  let splashed = 0
  for (const shot of result.trace.shots.filter((entry) => entry.cast)) {
    const frame = landingFrame(shot.landsAt)
    const target = byId.get(shot.enemy)
    if (target.endedAt < frame / FRAMES) continue
    const near = reachedAt(result, frame, arcAt(target, frame), 4).filter((record) => record !== target && !hitBefore(result, record.id, frame - 1))
    for (const record of near) assert.equal(record.endedAt, frame / FRAMES, `enemy ${record.id} near ${shot.enemy}`)
    splashed += near.length
  }
  assert.ok(splashed > 0, 'some cast shot reached a second enemy')
})

test('a scout with mastery lands its multiplied cast shot on every enemy within 4 of its target', () => {
  // Scout hit 1 at mastery level 1: an attack takes 0.1, a cast shot 1 × 7.5 × 2.5·mp = 18.75 (mp 1 at the
  // neutral account), the whole HP of its target and of every tier-1 enemy within the radius 4 of it that no
  // attack had hit (by::zt IL_0958-IL_0A24). Without the mastery the cast shot (7.5) kills no one.
  const base = toyContext(data, SNIPER_LANE)
  const ctx = { ...base, account: withHero(base.account, 'scout', { masteryLevel: 1 }) }
  const members = [{ heroId: 'scout', slot: 0, style: 'balanced', levelDpsLog10: levelFor(ctx, 'scout', 1) }]
  const [scout] = evaluateCore(members, ctx).heroes
  assert.equal(scout.skill.masteryPower, 1)
  const spawns = Array.from({ length: 30 }, () => Array.from({ length: 10 }, () => ({ kind: 'tier1' })))
  const result = simulateWaves(members, ctx, { seed: 8, waves: 30, dt: DT, trace: true, spawns })
  const byId = new Map(result.records.map((record) => [record.id, record]))
  let splashed = 0
  let casts = 0
  for (const shot of result.trace.shots.filter((entry) => entry.cast)) {
    const frame = landingFrame(shot.landsAt)
    const target = byId.get(shot.enemy)
    if (target.endedAt < frame / FRAMES) continue
    casts += 1
    assert.equal(target.endedAt, frame / FRAMES, `cast shot target ${shot.enemy}`)
    const near = reachedAt(result, frame, arcAt(target, frame), 4).filter((record) => record !== target && !hitBefore(result, record.id, frame - 1))
    for (const record of near) assert.equal(record.endedAt, frame / FRAMES, `enemy ${record.id} near ${shot.enemy}`)
    splashed += near.length
  }
  assert.ok(casts >= 2 && splashed > 0, `${casts} cast shots, ${splashed} enemies reached beside their targets`)
  const plainCtx = toyContext(data, SNIPER_LANE)
  const plain = simulateWaves([{ ...members[0], levelDpsLog10: levelFor(plainCtx, 'scout', 1) }], plainCtx, { seed: 8, waves: 30, dt: DT, trace: true, spawns })
  const castKills = plain.trace.shots.filter((shot) => shot.cast).filter((shot) => {
    const target = plain.records.find((record) => record.id === shot.enemy)
    return target.endedAt === landingFrame(shot.landsAt) / FRAMES && !hitBefore(plain, target.id, landingFrame(shot.landsAt) - 1)
  })
  assert.equal(castKills.length, 0, 'without the mastery a cast shot on a fresh enemy does not kill it')
})

test('the splash of a sniper cast shot shares the crit roll of its target', () => {
  // Crit chance 49 (the live roll Random.Range(0, 100) <= 49 crits half the time), crit damage 2: hit 1, a
  // cast shot is 5 (no kill) or, with the crit, 10 (the whole HP). Its target and the enemies it splashes
  // live or die together.
  const critData = toyData(['sniper'], ['sniper'], { sniper: { baseCritChance: 49 } })
  const ctx = toyContext(critData, SNIPER_LANE)
  const [probe] = evaluateCore([{ heroId: 'sniper', slot: 0, style: 'balanced' }], ctx).heroes
  assert.deepEqual([probe.crit.chance, probe.crit.damage], [49, 2])
  const members = [{ heroId: 'sniper', slot: 0, style: 'balanced', levelDpsLog10: levelFor(ctx, 'sniper', 1) }]
  const spawns = Array.from({ length: 40 }, () => Array.from({ length: 10 }, () => ({ kind: 'tier1' })))
  const result = simulateWaves(members, ctx, { seed: 3, waves: 40, dt: DT, trace: true, spawns })
  const byId = new Map(result.records.map((record) => [record.id, record]))
  let groups = 0
  for (const shot of result.trace.shots.filter((entry) => entry.cast)) {
    const frame = landingFrame(shot.landsAt)
    const target = byId.get(shot.enemy)
    if (target.endedAt < frame / FRAMES || hitBefore(result, target.id, frame - 1)) continue
    const near = reachedAt(result, frame, arcAt(target, frame), 4).filter((record) => record !== target && !hitBefore(result, record.id, frame - 1))
    if (near.length === 0) continue
    const died = [target, ...near].map((record) => record.endedAt === frame / FRAMES)
    assert.ok(died.every((value) => value === died[0]), `cast shot on ${shot.enemy}: ${died}`)
    groups += 1
  }
  assert.ok(groups >= 3, `${groups} cast shots with a splash`)
})

test('champion strikes land 3 / 8 s apart on enemies in range at the first strike', () => {
  // Champion hit 6: two hits kill. A cast lands its first strike after the wind-up 0.4 / 1.25, then one every
  // 3 / round(8) = 0.375 s (skills-damage.json champion spread 3), each on a random enemy of those in range
  // at the first strike. A champion kill on no projectile's landing frame falls on a strike frame of a cast,
  // its enemy in range at that cast's first strike.
  const ctx = toyContext(data, laneMap([[10, 0]], [STRAIGHT]))
  const members = [{ heroId: 'champion', slot: 0, style: 'balanced', levelDpsLog10: levelFor(ctx, 'champion', 6) }]
  const [champion] = evaluateCore(members, ctx).heroes
  assert.equal(champion.skill.value, 8)
  const result = simulateWaves(members, ctx, { seed: 2, waves: 15, dt: DT, trace: true })
  const shotFrames = new Set(result.trace.shots.filter((shot) => shot.landsAt !== null).map((shot) => landingFrame(shot.landsAt)))
  const strikes = result.trace.casts.filter((cast) => cast.index === 0).flatMap((cast) => {
    const first = cast.at + 0.4 / 1.25
    return Array.from({ length: 8 }, (_, j) => ({ j, frame: landingFrame(first + (j * 3) / 8), firstFrame: landingFrame(first) }))
  })
  let later = 0
  for (const record of result.records.filter((entry) => entry.killer === 0 && !shotFrames.has(frameOf(entry.endedAt)))) {
    const strike = strikes.find((entry) => entry.frame === frameOf(record.endedAt))
    assert.ok(strike, `kill at ${record.endedAt} on no strike`)
    assert.ok(reachedAt(result, strike.firstFrame, 10, champion.rangeWorld).includes(record), `enemy ${record.id} was not in range at the first strike`)
    if (strike.j > 0) later += 1
  }
  assert.ok(later > 0, 'some strike after the first kills')
})
