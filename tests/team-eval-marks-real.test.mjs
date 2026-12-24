// The archer marks when several copies mark and another hero kills, on the real data: the closed form
// against the wave simulation mean (12 seeds × 40 waves at 1/60 s, the one-shot tolerance of
// team-sim-real.test.mjs). A copy marks only the enemies that walk into its range alive (skills.json
// duplicateRules each): the archers standing where the ballista has already killed mark none. The team is
// a Barren Desert EXP team of the search (a ballista kills every enemy at the lane entry, archers mark),
// at a neutral account of rank 3139, level 6000, wave 5000; the variants keep its first three, two and one
// archers in slot order and put heroes that do not mark on the others: a ranger, then a warlord, then a
// necromancer, each while the team holds fewer than three of it (the game's copy cap, aggregation.json
// activation.copyCap).
// Also: the one-shot race of an archer with the mastery's extra marks, in a dense stream.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { context, evaluator, models, realGameData, realMapData } from './fixtures/team-eval-fixture.mjs'
import { laneMap, STRAIGHT } from './fixtures/team-sim-fixture.mjs'

const { simulateMean } = await loadTsModule('src/lib/team-sim/index.ts')
const { neutralTeamAccount } = await loadTsModule('src/lib/team-account/neutral.ts')
const { oneShotRace } = await loadTsModule('src/lib/team-eval/one-shot-race.ts')
const { teamResult, lanesOf } = evaluator

const DESERT = 2
const SEEDS = Array.from({ length: 12 }, (_, i) => 20261028 + i)
const WAVES = 40
const DT = 1 / 60
/** The one-shot tolerance of team-sim-real.test.mjs (log10). */
const YIELD_TOLERANCE = 0.04

const MARK_TEAM = [
  ['ballista', 'industrialist'], ['archer', 'grandArcanist'], ['archer', 'grandArcanist'], ['ranger', 'grandArcanist'], ['warlord', 'grandArcanist'],
  ['necromancer', 'grandArcanist'], ['archer', 'grandArcanist'], ['archer', 'grandArcanist'], ['druid', 'grandArcanist'], ['archer', 'grandArcanist'],
].map(([heroId, style], slot) => ({ heroId, slot, style }))

/** Heroes that do not mark, in the order they take the place of an archer. */
const NON_MARKING = ['ranger', 'warlord', 'necromancer']
const CAP = models.aggregation.activation.copyCap.value

/** The team with only its first `count` archers (slot order); each other one gives way to the first non-marking hero with a copy left. */
function withArchers(count) {
  const kept = MARK_TEAM.filter((member) => member.heroId === 'archer').slice(0, count).map((member) => member.slot)
  const dropped = (member) => member.heroId === 'archer' && !kept.includes(member.slot)
  const counts = new Map()
  for (const member of MARK_TEAM) if (!dropped(member)) counts.set(member.heroId, (counts.get(member.heroId) ?? 0) + 1)
  return MARK_TEAM.map((member) => {
    if (!dropped(member)) return member
    const heroId = NON_MARKING.find((candidate) => (counts.get(candidate) ?? 0) < CAP)
    counts.set(heroId, (counts.get(heroId) ?? 0) + 1)
    return { ...member, heroId }
  })
}

const ctx = context(realGameData, realMapData, neutralTeamAccount(3139, 6000, realGameData, models, 5000), DESERT)

function compare(members) {
  const closed = teamResult(members, 'exp', ctx, { info: false })
  const without = teamResult(members, 'exp', ctx, { info: false, withoutTags: ['archer'] }).yield.valueLog10
  const sim = simulateMean(members, ctx, { seeds: SEEDS, waves: WAVES, dt: DT })
  return { closed: closed.yield.valueLog10, without, sim: sim.yieldLog10.exp, gap: sim.yieldLog10.exp - closed.yield.valueLog10, shares: closed.yield.perHero, simShares: sim.shareBySlot }
}

const show = (row) => `closed ${row.closed.toFixed(3)} (without the archer marks ${row.without.toFixed(3)}), sim ${row.sim.toFixed(3)}, gap ${row.gap.toFixed(3)}`

for (const archers of [3, 2, 1]) {
  test(`marks: ${archers} marking archer${archers > 1 ? 's' : ''} while the ballista kills, closed form within ${YIELD_TOLERANCE} of the simulation`, (t) => {
    const row = compare(withArchers(archers))
    t.diagnostic(show(row))
    assert.ok(row.closed > row.without, 'the marks pay')
    assert.ok(Math.abs(row.gap) <= YIELD_TOLERANCE, show(row))
  })
}

test('race: an archer with extra marks marks more enemies than it casts, each enemy once', () => {
  // A one-shot militia stand-in at the far end kills every enemy; an archer at the lane start marks. The
  // enemies come 0.4 s (1.2 units) apart, so live unmarked enemies stand within the radius of each target.
  const lanes = lanesOf(laneMap([[2, 1], [18, 0]], [STRAIGHT]), 0)
  const killer = {
    index: 1, interval: 0.2, position: { x: 18, z: 0 }, intervals: [[[16, 20]]], flight: () => 0.1, kills: true, castKills: true, support: false, skill: null,
  }
  const archer = (extraMarks) => ({
    index: 0, interval: 0.5, position: { x: 2, z: 1 }, intervals: [[[0, 4]]], flight: () => 0.1, kills: false, castKills: false, support: true,
    skill: { activeTime: 1, cooldown: 2, instant: 0, exempt: true, markGroup: 0, extraMarks, extraRadius: 4, mode: 'plain', strikes: 0, spread: 0, radius: 0 },
  })
  const stream = { speed: 3, spacing: 0.4, firstDelay: 0.1, counts: [10, 10, 10, 10, 10, 10], burnIn: 1, seed: 7 }
  const rules = { retarget: 1, distanceRefresh: 1, futureHpReset: 1, frame: 0 }
  const markedShare = (race) => race[0].outcomes.filter((outcome) => outcome.marks.includes(0)).reduce((sum, outcome) => sum + outcome.kills, 0) / race[0].enemies
  const plain = oneShotRace([archer(0), killer], lanes, stream, rules)
  const extra = oneShotRace([archer(2), killer], lanes, stream, rules)
  for (const race of [plain, extra]) {
    assert.equal(race[0].leaks, 0)
    for (const outcome of race[0].outcomes) assert.ok(outcome.killer === 1 && outcome.marks.length <= 1)
  }
  assert.ok(markedShare(extra) > markedShare(plain) && markedShare(plain) > 0, `${markedShare(plain)} ${markedShare(extra)}`)
})
