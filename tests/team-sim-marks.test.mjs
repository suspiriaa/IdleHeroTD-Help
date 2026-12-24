// Marks, Skill Support, the overkill guard's exemption and the skill timers of the wave simulation, checked
// over runs with the trace (goals-waves.json enemy.targeting, skill-timing.json castRule and timerOrder,
// skills-economy.json hunter, skill-mastery.json hunter):
// - a cast never falls on an enemy that carries the mark of the hero's type, and every copy marks others;
// - a hero type of skillReady with its skill ready skips only a marked enemy whose futureHp is spent; every
//   other attack obeys the overkill guard (futureHp above 0);
// - a Skill Support hero never attacks an enemy carrying its mark, and deals 0;
// - the hunter mastery marks round(L × mp) more unmarked enemies within 4 of the target;
// - an instant cooldown roll skips the cooldown on a share of casts; each hero starts at a uniform point of
//   its skill cycle.
// The lane is straight from (0, 0) to (20, 0); frames are 1/16 s; an enemy spawned on frame s is at arc
// 3/16 × (f − s) on frame f. Hunters (hit 1, 0.1 of 10 HP) stand at the lane start, a one-shot Viking
// a little further on spends the futureHp of the enemies they shoot.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator, withHero } from './fixtures/team-eval-fixture.mjs'
import { laneMap, STRAIGHT, toyContext, toyData } from './fixtures/team-sim-fixture.mjs'

const { buildWorld, simulateWaves } = await loadTsModule('src/lib/team-sim/index.ts')
const { eligible } = await loadTsModule('src/lib/team-sim/heroes.ts')
const { ALIVE } = await loadTsModule('src/lib/team-sim/state.ts')
const { inReach } = evaluator

const DT = 1 / 16
const FRAMES = 16
const SPENT = 1e-9
const data = toyData(['viking', 'hunter', 'militia'], ['viking', 'hunter', 'militia'])
const MAP = laneMap([[3, 1], [3, -1], [6, 0.5]], [STRAIGHT])
const hunter = (slot, extra = {}) => ({ heroId: 'hunter', slot, style: 'balanced', levelDpsLog10: 0, ...extra })
const KILLER = { heroId: 'viking', slot: 2, style: 'balanced', levelDpsLog10: 3 }
const frameOf = (seconds) => Math.round(seconds * FRAMES)
const arcAt = (record, frame) => (3 / FRAMES) * (frame - frameOf(record.spawnedAt))

// Two hunters with mastery level 2 (two more marks per cast): marked enemies are common.
const masteredCtx = () => {
  const base = toyContext(data, MAP)
  return { ...base, account: withHero(base.account, 'hunter', { masteryLevel: 2 }) }
}

test('a mark cast never falls on an enemy that carries the mark of its hero type; each copy marks others', () => {
  // Without a killer the marked enemies live on: a ready hunter whose leading target carries the mark attacks
  // it without a cast and keeps its skill ready for an unmarked one.
  const result = simulateWaves([hunter(0), hunter(1)], masteredCtx(), { seed: 4, waves: 40, dt: DT, trace: true })
  const shots = result.trace.shots
  for (const shot of shots.filter((entry) => entry.cast)) assert.equal(shot.marked, false, `cast of ${shot.index} on a marked enemy ${shot.enemy}`)
  const castTargets = result.trace.casts.map((cast) => cast.enemy)
  assert.equal(new Set(castTargets).size, castTargets.length, 'each hunter copy marks other enemies')
  assert.ok(shots.some((shot) => shot.ready && shot.marked && !shot.cast), 'a ready hunter met a marked enemy')
  assert.ok(castTargets.length >= 4, `${castTargets.length} casts`)
})

test('a ready mark hero skips only a marked enemy whose futureHp is spent; every other attack obeys the overkill guard', () => {
  const ctx = masteredCtx()
  const members = [hunter(0), hunter(1), KILLER]
  assert.deepEqual(buildWorld(members, ctx, DT, 1).heroes.map((hero) => hero.skillHero), [true, true, false])
  const result = simulateWaves(members, ctx, { seed: 4, waves: 40, dt: DT, trace: true })
  for (const shot of result.trace.shots) {
    const at = `${shot.index} on ${shot.enemy} at ${shot.firedAt}`
    if (shot.index < 2 && shot.ready) assert.ok(!(shot.marked && shot.futureHp <= SPENT), `${at}: a ready hunter on a marked, spent enemy`)
    else assert.ok(shot.futureHp > SPENT, `${at}: the overkill guard`)
  }
  // The exemption: a ready hunter fires at an enemy the Viking has already spent.
  assert.ok(result.trace.shots.some((shot) => shot.index < 2 && shot.ready && !shot.marked && shot.futureHp <= SPENT), 'a ready hunter fired at a spent enemy')
})

test('cl::blj decides every case: the overkill guard, the exemption of a ready skill hero, the mark skips', () => {
  // A hero at the origin with range 5 and an enemy 1 away. skillHero: its type is in skillReady (cl::bll);
  // ready: its cooldown is spent; marked: the enemy carries the mark of its type; spent: futureHp at most 0.
  const hero = ({ skillHero = false, support = false, mark = false } = {}) => ({ position: { x: 0, z: 0 }, range: 5, skillHero, support, skill: { markGroup: mark ? 0 : -1 } })
  const enemy = ({ marked = false, spent = false, state = ALIVE, x = 1 } = {}) => ({ state, position: { x, z: 0 }, marks: [marked ? 0 : -1], futureHp: spent ? 0 : 0.5 })
  // The live range of the timers is the hero's (no range buff here).
  const ready = { cooldown: 0, range: 5 }
  const cooling = { cooldown: 3, range: 5 }
  const cases = [
    ['a plain hero, a live enemy', hero(), ready, enemy(), true],
    ['a plain hero, a spent enemy (by::zj)', hero(), ready, enemy({ spent: true }), false],
    ['a skill hero cooling, a spent enemy', hero({ skillHero: true }), cooling, enemy({ spent: true }), false],
    ['a skill hero ready, a spent enemy (cl::bll)', hero({ skillHero: true }), ready, enemy({ spent: true }), true],
    ['a mark hero ready, a marked live enemy', hero({ skillHero: true, mark: true }), ready, enemy({ marked: true }), true],
    ['a mark hero ready, a marked spent enemy (cl::blk)', hero({ skillHero: true, mark: true }), ready, enemy({ marked: true, spent: true }), false],
    ['a mark hero cooling, a marked live enemy', hero({ skillHero: true, mark: true }), cooling, enemy({ marked: true }), true],
    ['a support mark hero ready, a marked live enemy', hero({ skillHero: true, mark: true, support: true }), ready, enemy({ marked: true }), false],
    ['a support mark hero ready, an unmarked spent enemy', hero({ skillHero: true, mark: true, support: true }), ready, enemy({ spent: true }), true],
    ['a dead enemy', hero({ skillHero: true }), ready, enemy({ state: ALIVE + 1 }), false],
    ['an enemy out of range', hero(), ready, enemy({ x: 6 }), false],
  ]
  for (const [name, who, timers, target, expected] of cases) assert.equal(eligible(who, timers, target), expected, name)
})

test('a Skill Support mark hero never attacks an enemy carrying its mark, and deals 0', () => {
  const ctx = toyContext(data, MAP)
  const members = [hunter(0, { skillSupport: true }), hunter(1, { skillSupport: true }), KILLER]
  const result = simulateWaves(members, ctx, { seed: 4, waves: 40, dt: DT, trace: true })
  const support = result.trace.shots.filter((shot) => shot.index < 2)
  assert.ok(support.length >= 4, `${support.length} support attacks`)
  for (const shot of support) {
    assert.equal(shot.marked, false, `support ${shot.index} on a marked enemy ${shot.enemy}`)
    assert.ok(shot.damage === 0 && shot.landsAt === null && shot.ready, 'a support attack deals 0 and comes only with the skill ready')
  }
  assert.ok(result.records.every((record) => record.killer !== 0 && record.killer !== 1))
})

test('a Skill Support hero alone kills nothing; the same hero attacking kills', () => {
  const ctx = toyContext(data, laneMap([[10, 0]], [STRAIGHT]))
  const viking = { heroId: 'viking', slot: 0, style: 'balanced', levelDpsLog10: 3 }
  const support = simulateWaves([{ ...viking, skillSupport: true }], ctx, { seed: 1, waves: 2 })
  assert.equal(support.leaked, support.spawned)
  const attacking = simulateWaves([viking], ctx, { seed: 1, waves: 2 })
  assert.equal(attacking.leaked, 0)
})

test('the hunter mastery marks up to round(L × mp) more unmarked enemies within 4 of the cast target', () => {
  // Mastery level 2, mastery power 1: two more marks per cast (skill-mastery.json hunter extraMarks, radius 4).
  const base = toyContext(data, MAP)
  const ctx = { ...base, account: withHero(base.account, 'hunter', { masteryLevel: 2 }) }
  const members = [hunter(0), KILLER]
  const [mastered] = buildWorld(members, ctx, DT, 1).heroes
  assert.deepEqual([mastered.skill.extraMarks, mastered.skill.extraRadius], [2, 4])
  const result = simulateWaves(members, ctx, { seed: 3, waves: 30, dt: DT, trace: true })
  const byId = new Map(result.records.map((record) => [record.id, record]))
  const casts = result.trace.casts.filter((cast) => cast.index === 0)
  const nearTarget = (record, cast) => {
    const frame = frameOf(cast.at)
    const target = byId.get(cast.enemy)
    return record.spawnedAt <= cast.at && inReach({ x: arcAt(target, frame), z: 0 }, { x: arcAt(record, frame), z: 0 }, 4)
  }
  const extra = result.records.filter((record) => record.realized.marks.includes(0) && !casts.some((cast) => cast.enemy === record.id))
  for (const record of extra) assert.ok(casts.some((cast) => nearTarget(record, cast)), `enemy ${record.id} marked away from every cast`)
  assert.ok(extra.length >= 2, `${extra.length} extra marks`)
  const perCast = casts.map((cast) => extra.filter((record) => nearTarget(record, cast)).length)
  assert.ok(perCast.some((count) => count >= 1))
})

test('an instant cooldown roll skips the cooldown on about its share of casts', () => {
  // A Skill Support militia in the grandArcanist style: instant chance 10 % (skill-timing.json
  // instantChance), active time 1 s. A cast follows the one before by at least the active time, by about
  // one attack after it when the roll skips the cooldown, else after the whole cooldown too.
  const ctx = toyContext(data, laneMap([[10, 0]], [STRAIGHT]))
  const members = [{ heroId: 'militia', slot: 0, style: 'grandArcanist', skillSupport: true }]
  const [militia] = buildWorld(members, ctx, DT, 1).heroes
  assert.equal(militia.skill.instant, 0.1)
  const result = simulateWaves(members, ctx, { seed: 11, waves: 80, dt: DT, trace: true })
  const at = result.trace.casts.map((cast) => cast.at)
  const gaps = at.slice(1).map((time, i) => time - at[i])
  assert.ok(gaps.every((gap) => gap >= militia.skill.activeTime), 'no cast while active')
  const instant = gaps.filter((gap) => gap < militia.skill.activeTime + militia.skill.cooldown).length
  assert.ok(instant >= 1 && instant <= gaps.length / 3, `${instant} instant of ${gaps.length}`)
})

test('each hero starts at a uniform point of its skill cycle (active time + cooldown)', () => {
  // A militia: active 1 s, cooldown 24 s: about 1 / 25 of the starts are inside the active time, and the
  // cooldown left spreads over the whole cooldown.
  const ctx = toyContext(data, laneMap([[10, 0]], [STRAIGHT]))
  const members = [{ heroId: 'militia', slot: 0, style: 'balanced', levelDpsLog10: 3 }]
  const [militia] = buildWorld(members, ctx, DT, 1).heroes
  const { activeTime, cooldown } = militia.skill
  assert.deepEqual([activeTime, cooldown], [1, 24])
  const starts = Array.from({ length: 400 }, (_, seed) => simulateWaves(members, ctx, { seed, waves: 1, dt: DT, trace: true, spawns: [[]] }).trace.initial[0])
  const active = starts.filter((entry) => entry.active > 0)
  assert.ok(active.length >= 4 && active.length <= 32, `${active.length} of 400 start active`)
  assert.ok(active.every((entry) => entry.active <= activeTime && entry.cooldown === cooldown))
  const waiting = starts.filter((entry) => entry.active === 0).map((entry) => entry.cooldown)
  assert.ok(Math.min(...waiting) < cooldown / 4 && Math.max(...waiting) > (3 * cooldown) / 4, 'the cooldown left spreads')
})
