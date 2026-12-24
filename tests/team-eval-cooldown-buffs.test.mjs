// The cooldown buffs of the warlock and the necromancer in the closed form (skill-timing.json cooldownSpeed):
// at its cast a caster writes its value and its active time on every hero of its heroesInRange; a target's
// cooldown runs at the product of the buffs it holds while its own active time is over; the latest writer of a
// buff overwrites the value and the window. The closed form plays the team's skill timers as an event replay
// (cooldownSpeed.modelChoice buffTiming) and gives each hero's mean cooldown with the buffs played.
// The reference values are the frame replays of the pre-analysis (1/60 s, 200 000 s, wait U(0, 2 × 0.5)):
// the casts are periodic, so a target's cycle locks to its caster's and the buff window can drift into the
// target's active time.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { laneMap, STRAIGHT } from './fixtures/team-sim-fixture.mjs'
import { context, evaluator, models, neutralAccount, syntheticGameData, team, withHero, bbp, f } from './fixtures/team-eval-fixture.mjs'

const { cooldownTiming, cooldownBuffSources } = await loadTsModule('src/lib/team-eval/cooldown-buffs.ts')
const { evaluateCore, teamKills } = evaluator

const choice = models.skillTiming.cooldownSpeed.modelChoice
const OPTIONS = { seed: choice.seed, cycles: choice.cycles, burnIn: choice.burnIn }
const WARLOCK = 'warlockBuff'
const NECROMANCER = 'necromancerBuff'
const hiOf = (sp) => f(1.5 + f(0.05 * sp))
const member = (activeTime, cooldown, extra = {}) => ({ activeTime, cooldown, instant: 0, wait: 0.5, ...extra })
const source = (field, lo, hi, targets, extra = {}) => ({ caster: 0, field, lo, hi, targets, instant: null, ...extra })
const within = (actual, expected, share, what) => assert.ok(Math.abs(actual / expected - 1) <= share, `${what}: ${actual} vs ${expected}`)
/**
 * A caster rolls once a cycle, and the replay plays `cycles` of the longest caster cycle: its own share of wins over so
 * few rolls is held within 4 binomial standard deviations of the chance.
 */
const casterShare = (actual, chance, what) => {
  const bound = 4 * Math.sqrt((chance * (1 - chance)) / choice.cycles)
  assert.ok(Math.abs(actual - chance) <= bound, `${what}: ${actual} vs ${chance} ± ${bound.toFixed(3)}`)
}

test('the replay is a model choice with its seed, cycles and burn-in in the table', () => {
  assert.equal(choice.id, 'buffTiming')
  for (const key of ['seed', 'cycles', 'burnIn']) assert.ok(Number.isInteger(choice[key]) && choice[key] > 0, key)
  assert.ok(choice.cycles >= 160, 'at least 160 cycles of the longest caster')
  assert.ok(choice.reason.length > 40 && choice.rule.length > 40)
})

const REFERENCES = [
  { what: 'necromancer 10/32 on a 10/30 target, sp 0', caster: member(10, 32), target: member(10, 30), field: NECROMANCER, sp: 0, meanCd: 28.04 },
  { what: 'necromancer 10/32 on a 10/30 target, sp 20', caster: member(10, 32), target: member(10, 30), field: NECROMANCER, sp: 20, meanCd: 26.52 },
  { what: 'necromancer 10/32 on a 10/30 target, sp 100', caster: member(10, 32), target: member(10, 30), field: NECROMANCER, sp: 100, meanCd: 23.86 },
  { what: 'warlock 10/28 on a 10/30 target, sp 20 (locked)', caster: member(10, 28), target: member(10, 30), field: WARLOCK, sp: 20, meanCd: 28.01 },
  { what: 'warlock 10/28 on a 10/30 target, sp 100 (locked)', caster: member(10, 28), target: member(10, 30), field: WARLOCK, sp: 100, meanCd: 28.01 },
  { what: 'warlock 10/50 on a 10/20 target, sp 20', caster: member(10, 50), target: member(10, 20), field: WARLOCK, sp: 20, meanCd: 19.69 },
  { what: 'warlock 10/50 on a 10/20 target, sp 100', caster: member(10, 50), target: member(10, 20), field: WARLOCK, sp: 100, meanCd: 19.49 },
]

for (const ref of REFERENCES) {
  test(`replay: ${ref.what} gives a mean cooldown of ${ref.meanCd} within 2 %`, () => {
    const hi = hiOf(ref.sp)
    const lo = ref.field === WARLOCK ? hi : 1.25
    const timing = cooldownTiming([ref.caster, ref.target], [source(ref.field, lo, hi, [1])], OPTIONS)
    within(timing.meanCooldown[1], ref.meanCd, 0.02, 'target')
    assert.equal(timing.speed[1], ref.target.cooldown / timing.meanCooldown[1])
    assert.deepEqual([timing.meanCooldown[0], timing.speed[0]], [ref.caster.cooldown, 1], 'no buff reaches the caster')
  })
}

test('replay: without a source every member keeps its own cooldown and instant chance', () => {
  const members = [member(10, 32, { instant: 0.1 }), member(8, 12)]
  assert.deepEqual(cooldownTiming(members, [], OPTIONS), { meanCooldown: [32, 12], speed: [1, 1], instant: [0.1, 0] })
})

// Casters whose window covers the target's whole cycle: active 1000 s, cooldown 0.5 s, no wait.
const COVER = member(1000, 0.5, { wait: 0 })

test('replay: a warlock and a necromancer buff multiply in the tick', () => {
  const sources = [source(WARLOCK, 2, 2, [2]), source(NECROMANCER, 3, 3, [2], { caster: 1 })]
  const timing = cooldownTiming([COVER, COVER, member(1, 30, { wait: 0 })], sources, OPTIONS)
  within(timing.meanCooldown[2], 30 / 6, 0.01, 'both buffs')
})

test('replay: two casters of one buff overwrite each other, they do not multiply', () => {
  const sources = [source(WARLOCK, 2, 2, [2]), source(WARLOCK, 3, 3, [2], { caster: 1 })]
  const { meanCooldown } = cooldownTiming([COVER, COVER, member(1, 30, { wait: 0 })], sources, OPTIONS)
  assert.ok(meanCooldown[2] >= 30 / 3 * 0.99 && meanCooldown[2] <= 30 / 2 * 1.01, `${meanCooldown[2]}: one value at a time`)
})

test('replay: the warlock mastery adds its instant chance to a target while the window is open', () => {
  const timing = cooldownTiming([COVER, member(1, 30, { wait: 0 })], [source(WARLOCK, 1, 1, [1], { instant: 0.5 })], OPTIONS)
  within(timing.instant[1], 0.5, 0.1, 'instant share')
  within(timing.meanCooldown[1], 30, 1e-9, 'a cooldown not skipped runs its whole length')
  casterShare(timing.instant[0], 0.5, 'the warlock holds its own chance too')
})

test('replay: the same members and sources give the same timing', () => {
  const run = () => cooldownTiming([member(10, 32), member(10, 30)], [source(NECROMANCER, 1.25, hiOf(20), [1])], OPTIONS)
  assert.deepEqual(run(), run())
})

// Necromancer, warlock and archer next to each other, a ballista far out of every reach.
const MAP = laneMap([[0, 0], [1, 0], [0, 1], [60, 0]], [STRAIGHT])
const gameData = syntheticGameData(['necromancer', 'warlock', 'archer', 'ballista'], [])
const TEAM = team(['necromancer', 0], ['warlock', 1], ['archer', 2], ['ballista', 3])

test('sources: each warlock and necromancer buffs the heroes in its reach, itself left out', () => {
  const ctx = context(gameData, MAP, neutralAccount(gameData))
  const core = evaluateCore(TEAM, ctx)
  const [necromancer, warlock] = core.heroes
  const sources = cooldownBuffSources(core.instances, core.heroes, teamKills(core, ctx).envs)
  assert.deepEqual(sources, [
    { caster: 0, field: NECROMANCER, lo: 1.25, hi: hiOf(necromancer.skillPower), targets: [1, 2], instant: null },
    { caster: 1, field: WARLOCK, lo: hiOf(warlock.skillPower), hi: hiOf(warlock.skillPower), targets: [0, 2], instant: null },
  ])
})

test('sources: a warlock with mastery writes round(3 · mp · L) percent of instant chance', () => {
  const account = withHero(neutralAccount(gameData), 'warlock', { masteryLevel: 7 })
  const ctx = context(gameData, MAP, account)
  const core = evaluateCore(TEAM, ctx)
  const warlock = core.heroes[1]
  const [, source] = cooldownBuffSources(core.instances, core.heroes, teamKills(core, ctx).envs)
  assert.equal(source.instant, bbp(f(f(3 * warlock.skill.masteryPower) * 7)) / models.skillPower.symbols.p.rollRange.value)
})

test('team: the race plays a buffed hero at its mean cooldown; a team without buffs keeps every cooldown', () => {
  const ctx = context(gameData, MAP, neutralAccount(gameData))
  const core = evaluateCore(TEAM, ctx)
  const kills = teamKills(core, ctx)
  assert.ok(kills.buffs, 'the team holds buff casters')
  kills.members.forEach((entry, index) => {
    if (!entry.skill) return
    const { skill } = core.heroes[index]
    assert.equal(entry.skill.cooldown, skill.cooldown / (skill.cooldownSpeed * kills.buffs.speed[index]), `member ${index}`)
  })
  assert.equal(kills.buffs.speed[3], 1, 'the ballista is out of reach')
  assert.ok(kills.buffs.speed[2] > 1, 'the archer is buffed')
  const plain = team(['archer', 2], ['ballista', 3])
  const plainCore = evaluateCore(plain, ctx)
  const plainKills = teamKills(plainCore, ctx)
  assert.equal(plainKills.buffs, null)
  plainKills.members.forEach((entry, index) => {
    if (entry.skill) assert.equal(entry.skill.cooldown, plainCore.heroes[index].skill.cooldown / plainCore.heroes[index].skill.cooldownSpeed)
  })
})

test('team: a caster no live enemy comes near never casts, so it buffs nobody', () => {
  // The lane runs along z = 0; the archer stands 3 from it, the necromancer (range about 4.4) 3 behind the archer.
  // 6 from the lane the necromancer never has a target, 4 from it it has one whenever an enemy walks by.
  const gameData = syntheticGameData(['necromancer', 'archer'], [])
  const killsAt = (distance) => {
    const ctx = context(gameData, laneMap([[10, distance], [10, distance - 3]], [STRAIGHT]), neutralAccount(gameData))
    const core = evaluateCore(team(['necromancer', 0], ['archer', 1]), ctx)
    assert.ok(core.heroes[0].rangeWorld > 4 && core.heroes[0].rangeWorld < 5, `${core.heroes[0].rangeWorld}`)
    return teamKills(core, ctx)
  }
  assert.equal(killsAt(6).buffs, null)
  assert.ok(killsAt(4).buffs?.speed[1] > 1)
})

test('replay: a caster writes on itself too, so a warlock holds its own mastery chance at its own instant roll', () => {
  // Its window and its active time start together at A: the roll at the end of the active time comes before the
  // window clears (cl::Update IL_03F9 before IL_0A32), so the chance counts; the value itself never reaches its cooldown.
  const caster = member(10, 30, { wait: 0 })
  const timing = cooldownTiming([caster, member(10, 30)], [source(WARLOCK, 2, 2, [1], { instant: 0.5 })], OPTIONS)
  casterShare(timing.instant[0], 0.5, 'its own chance')
  within(timing.meanCooldown[0], 30, 1e-9, 'its own value never reaches its cooldown')
  const alone = cooldownTiming([caster], [source(WARLOCK, 2, 2, [], { instant: 0.5 })], OPTIONS)
  casterShare(alone.instant[0], 0.5, 'a warlock with no hero in reach')
})

test('replay: a caster\'s write on itself ends the buff another caster of the same buff wrote on it', () => {
  // The covering warlock keeps 2 on the other one, but each cast of the other one overwrites it with its own value and
  // its own window of 1 s, which ends with its active time: its cooldown then runs at 1 until the next covering cast.
  const timing = cooldownTiming([COVER, member(1, 30, { wait: 0 })], [source(WARLOCK, 2, 2, [1]), source(WARLOCK, 3, 3, [], { caster: 1 })], OPTIONS)
  assert.ok(timing.meanCooldown[1] > 25, `${timing.meanCooldown[1]}: the covering buff is gone after the first own cast`)
})

test('team: a warlock with mastery and no hero in reach still holds its own instant chance', () => {
  const gameData = syntheticGameData(['warlock'], [])
  const ctx = context(gameData, laneMap([[10, 2]], [STRAIGHT]), withHero(neutralAccount(gameData), 'warlock', { masteryLevel: 7 }))
  const core = evaluateCore(team(['warlock', 0]), ctx)
  const kills = teamKills(core, ctx)
  const [source] = cooldownBuffSources(core.instances, core.heroes, kills.envs)
  assert.deepEqual(source.targets, [])
  assert.ok(source.instant > 0)
  const expected = Math.min(1, core.heroes[0].skill.instantChance / models.skillPower.symbols.p.rollRange.value + source.instant)
  assert.ok(Math.abs(kills.buffs?.instant[0] - expected) < 0.08, `${kills.buffs?.instant[0]} vs ${expected}`)
  assert.equal(kills.buffs.speed[0], 1)
})

test('replay: the dedicated loop of a target alone gives bit for bit what the general replay gives', async () => {
  const { playAlone, playAloneGeneric } = await loadTsModule('src/lib/team-eval/cooldown-replay.ts')
  const { createRng } = await loadTsModule('src/lib/rng.ts')
  const draw = createRng(7)
  const pick = (lo, hi) => lo + (hi - lo) * draw()
  for (let trial = 0; trial < 60; trial += 1) {
    const fields = 1 + Math.floor(draw() * 2)
    const member = { activeTime: pick(0.5, 30), cooldown: trial % 7 === 0 ? 0 : pick(0.5, 40), instant: trial % 3 === 0 ? pick(0, 0.4) : 0, wait: trial % 5 === 0 ? 0 : pick(0, 2) }
    const casts = []
    for (let at = pick(0, 20); at < 3000; at += pick(0.1, 60)) {
      const lo = pick(1, 3)
      casts.push({ at, field: Math.floor(draw() * fields), lo, hi: draw() < 0.5 ? lo : lo + pick(0, 9), window: pick(1, 40), instant: draw() < 0.3 ? pick(0, 0.5) : null })
    }
    const args = [member, casts, fields, 1000 + trial, 200, 3000]
    assert.deepEqual(playAlone(...args), playAloneGeneric(...args), `trial ${trial}`)
  }
})
