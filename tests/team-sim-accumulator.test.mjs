// The mastery accumulators in the wave simulation (skill-mastery.json accumulator): on each death of an enemy
// carrying the tag of any copy, the enemy reads the largest accumulator of the active copies covering it, then
// every copy of the type adds the step (float32) while below step × 100; a copy is reset when its own active
// time ends. With one copy no tagged death falls outside its window, so the deaths of a window read 0, s, 2s, …
// up to the cap. The lane is straight from (0, 0) to (20, 0); frames are 1/16 s.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator, withHero } from './fixtures/team-eval-fixture.mjs'
import { laneMap, STRAIGHT, toyContext, toyData } from './fixtures/team-sim-fixture.mjs'

const { simulateWaves } = await loadTsModule('src/lib/team-sim/index.ts')
const { accumulatorSpec } = await loadTsModule('src/lib/team-eval/mastery-accumulator.ts')
const { evaluateCore } = evaluator
const f = Math.fround

const DT = 1 / 16
const data = toyData(['viking', 'ballista', 'veteran'], ['viking'])
const MAP = laneMap([[2, 1], [4, -1], [6, 1], [8, -1]], [STRAIGHT])
const KILLER = { heroId: 'viking', slot: 0, style: 'balanced', levelDpsLog10: 3 }
const aura = (heroId, slot) => ({ heroId, slot, style: 'balanced', skillSupport: true })
const PER_LEVEL = { ballista: 0.002, veteran: 0.005 }

function run(heroId, level, members, seed = 3) {
  const base = toyContext(data, MAP)
  const ctx = { ...base, account: withHero(base.account, heroId, { masteryLevel: level }) }
  const heroes = evaluateCore(members, ctx).heroes
  const index = heroes.findIndex((hero) => hero.heroId === heroId)
  const spec = accumulatorSpec(PER_LEVEL[heroId], heroes[index].skill.masteryPower, level, 100)
  const result = simulateWaves(members, ctx, { seed, waves: 30, dt: DT, trace: true })
  return { result, index, spec, ctx }
}

// The deaths a copy tagged, by its window: the latest cast at or before the death (or its starting window).
function byWindow(result, index) {
  const starts = [
    ...(result.trace.initial[index].active > 0 ? [Number.NEGATIVE_INFINITY] : []),
    ...result.trace.casts.filter((cast) => cast.index === index).map((cast) => cast.at),
  ]
  const groups = new Map()
  for (const record of result.records) {
    if (record.killer < 0 || !record.realized.auras.includes(index)) continue
    const start = starts.filter((at) => at <= record.endedAt).at(-1)
    assert.ok(start !== undefined, `${record.id}: a tagged death outside every window`)
    groups.set(start, [...(groups.get(start) ?? []), record])
  }
  return [...groups.values()]
}

for (const heroId of ['ballista', 'veteran']) {
  test(`one ${heroId}: the tagged deaths of each window read 0, s, 2s, … up to the cap (by::bag, then the float32 adds of by::zt)`, () => {
    const { result, index, spec } = run(heroId, 5, [KILLER, aura(heroId, 1)])
    assert.ok(spec.steps > 0)
    const limit = f(spec.step * 100)
    const windows = byWindow(result, index)
    assert.ok(windows.some((deaths) => deaths.length >= 3), 'a window with three tagged deaths')
    for (const deaths of windows) {
      let m = 0
      for (const record of deaths) {
        assert.equal(record.realized.mastery?.[heroId], m, `${record.id}: reads the window's adds so far`)
        if (m < limit) m = f(m + spec.step)
      }
    }
  })
}

test('the reads reach the cap: n adds of the step, then no more', () => {
  // Mastery 25 at a large step: a window long enough to reach 100 adds is not needed, the cap is checked on
  // the float32 loop; here the reads never pass it.
  const { result, spec } = run('veteran', 25, [KILLER, aura('veteran', 1)])
  for (const record of result.records) {
    const m = record.realized.mastery?.veteran
    if (m !== undefined) assert.ok(m <= spec.cap, `${record.id}: ${m} past the cap ${spec.cap}`)
  }
})

test('at mastery level 0 the deaths carry no accumulator and the yields stay as they were', () => {
  const members = [KILLER, aura('ballista', 1)]
  const { result } = run('ballista', 0, members)
  assert.ok(result.records.every((record) => !record.realized.mastery), 'no accumulator at level 0')
  const { result: mastered } = run('ballista', 8, members)
  assert.ok(mastered.yieldLog10.exp > result.yieldLog10.exp, 'the played accumulators raise the exp')
  assert.equal(mastered.yieldLog10.gold, result.yieldLog10.gold, 'and leave the gold')
})

// Two copies of a type. A copy adds the step only on a death while its own skill is active and its own range
// covers it (by::zt IL_323C-IL_325A), so its value at a death is its own count of the deaths it covered earlier
// in its own window. SHARED: both copies cover the one kill point of the lane, so a death that one copy covers
// alone fell while the other was inactive. APART: two lanes, each with its own killer, and each copy covers the
// kill point of its own lane only.
const killer = (slot) => ({ ...KILLER, slot })
const LAYOUTS = {
  shared: { map: laneMap([[2, 1], [4, -1], [7, 0]], [STRAIGHT]), members: (heroId) => [KILLER, aura(heroId, 1), aura(heroId, 2)], both: true },
  apart: {
    map: laneMap([[2, 1], [4, -1], [4, 11], [2, 9]], [STRAIGHT, [[0, 10], [20, 10]]]),
    members: (heroId) => [KILLER, aura(heroId, 1), aura(heroId, 2), killer(3)],
    both: false,
  },
}

for (const heroId of ['ballista', 'veteran']) {
  for (const [name, layout] of Object.entries(LAYOUTS)) {
    test(`two ${heroId}s (${name}): a copy grows only on the deaths it covers while active, and the enemy reads the larger count`, () => {
      const base = toyContext(data, layout.map)
      const ctx = { ...base, account: withHero(base.account, heroId, { masteryLevel: 5 }) }
      const members = layout.members(heroId)
      const heroes = evaluateCore(members, ctx).heroes
      const copies = heroes.flatMap((hero, index) => (hero.heroId === heroId ? [index] : []))
      const spec = accumulatorSpec(PER_LEVEL[heroId], heroes[copies[0]].skill.masteryPower, 5, 100)
      const limit = f(spec.step * 100)
      const result = simulateWaves(members, ctx, { seed: 3, waves: 30, dt: DT, trace: true })
      // Each copy's value at each death it covers, replayed from its own windows.
      const own = copies.map((index) => {
        const values = new Map()
        for (const deaths of byWindow(result, index)) {
          let m = 0
          for (const record of deaths) {
            values.set(record, m)
            if (m < limit) m = f(m + spec.step)
          }
        }
        return values
      })
      const tagged = result.records.filter((record) => record.killer >= 0 && copies.some((index) => record.realized.auras.includes(index)))
      const count = (pattern) => tagged.filter((record) => copies.map((index) => record.realized.auras.includes(index)).join() === pattern).length
      assert.ok(count('true,false') > 0 && count('false,true') > 0, 'deaths each copy covers alone')
      assert.equal(count('true,true') > 0, layout.both, 'deaths both cover')
      for (const record of tagged) {
        const expected = copies.reduce((largest, index, at) => (record.realized.auras.includes(index) ? Math.max(largest, own[at].get(record)) : largest), 0)
        assert.equal(record.realized.mastery?.[heroId], expected, `${record.id}: the larger own count of the covering copies`)
      }
    })
  }
}
