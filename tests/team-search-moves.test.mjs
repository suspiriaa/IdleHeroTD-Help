// The moves of the team search on the planted toy model (three slots, five heroes at rank 1): owner copies,
// completions and plants build on synergies; the Skill Support setting stays with the heroes that have
// it; the range settings are carried, never changed; a start keeps the first member of a slot.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator } from './fixtures/team-eval-fixture.mjs'
import { realGameData, withHero } from './fixtures/team-eval-fixture.mjs'
import { LAVA, PLANT_HEROES, PLANT_STYLES, plantedModel, realCtx, neutral, SNOW } from './fixtures/team-search-fixture.mjs'

const { completion, moveTables, ownerCopy, plant, propose, supportToggle } = await loadTsModule('src/lib/team-search/moves.ts')
const { buildSpace, membersOf, toGenome } = await loadTsModule('src/lib/team-search/space.ts')
const { createScorer } = await loadTsModule('src/lib/team-search/scorer.ts')
const { createRng } = await loadTsModule('src/lib/team-sim/rng.ts')
const { accepts, cyclePlan, kicked, plantShareOf, CYCLE_EVALUATIONS, KICK_MOVES, LONG_PERIOD, PLANT_CYCLES, SHORT_CYCLE_EVALUATIONS } = await loadTsModule('src/lib/team-search/anneal.ts')
const { PLANT_SHARE } = await loadTsModule('src/lib/team-search/moves.ts')

const gene = (heroId, extra = {}) => ({ heroId, style: 'balanced', skillSupport: false, rangeSlider: 1, ...extra })
const heroes = (genome) => genome.map((entry) => entry.heroId).join(' ')
const ANALYSIS = { styles: PLANT_STYLES, heroes: PLANT_HEROES, skillHeroes: [] }

/** The planted model with the tables lacking the apprentice's skill: the apprentice has no Skill Support setting. */
function withoutApprenticeSkill() {
  const base = plantedModel()
  const skills = Object.fromEntries(Object.entries(base.models.skillsSupport.skills).filter(([heroId]) => heroId !== 'apprentice'))
  return { ...base, models: { ...base.models, skillsSupport: { ...base.models.skillsSupport, skills } } }
}

test('owner copies, completions and plants build on synergies', () => {
  const ctx = plantedModel()
  const space = buildSpace(ctx, false)
  const scorer = createScorer('dps', ctx, space)
  const tables = moveTables(ctx, space, ANALYSIS)

  // Apprentice owns the active planted synergy and sorcerer fills its role, so the one free slot is
  // militia's: every owner copy puts another apprentice there.
  const active = [gene('apprentice'), gene('sorcerer'), gene('militia')]
  assert.deepEqual(scorer.use(active), { owned: [1, 0, 0], partners: new Set(['sorcerer']) })
  for (let seed = 1; seed <= 20; seed += 1) assert.equal(heroes(ownerCopy(active, tables, createRng(seed), scorer.use(active))), 'apprentice sorcerer apprentice')

  // Nothing is active: a completion adds the partner a hero's synergy lacks on the slot nearest to it
  // (sorcerer next to the apprentice, viking next to either militia; slots 0 and 2 are equally near slot 1).
  const idle = [gene('apprentice'), gene('militia'), gene('militia')]
  const outcomes = new Set(Array.from({ length: 40 }, (_, at) => heroes(completion(idle, tables, createRng(at + 1), scorer.use(idle)))))
  assert.deepEqual([...outcomes].sort(), ['apprentice sorcerer militia', 'apprentice viking militia', 'viking militia militia'])

  // A team of scouts holds no synergy: a plant brings in a whole one, its owner and its partner side by side.
  const scouts = [gene('scout'), gene('scout'), gene('scout')]
  const planted = Array.from({ length: 40 }, (_, at) => plant(scouts, tables, createRng(at + 1), scorer.use(scouts))).filter(Boolean)
  for (const team of planted) {
    const ids = team.map((entry) => entry.heroId)
    const pair = (ids.includes('apprentice') && ids.includes('sorcerer')) || (ids.includes('militia') && ids.includes('viking'))
    assert.ok(pair, heroes(team))
  }
  assert.ok(planted.some((team) => team.some((entry) => entry.heroId === 'apprentice')), 'the planted synergy is among the plants')
})

test('the Skill Support toggle never touches a hero without the setting', () => {
  const ctx = withoutApprenticeSkill()
  const space = buildSpace(ctx, false)
  assert.ok(!space.support.has('apprentice') && space.support.has('sorcerer') && space.support.has('militia'))
  const tables = moveTables(ctx, space, ANALYSIS)
  const genome = toGenome([
    { heroId: 'apprentice', slot: 0, style: 'balanced', skillSupport: true, rangeSlider: 0.5 },
    { heroId: 'sorcerer', slot: 1, style: 'balanced', rangeSlider: 0.75 },
    { heroId: 'militia', slot: 2, style: 'attacker', skillSupport: true },
  ], space)
  // A start cannot give the setting to a hero without it; the other settings are kept.
  assert.deepEqual(genome.map((entry) => [entry.skillSupport, entry.rangeSlider]), [[false, 0.5], [false, 0.75], [true, 1]])
  for (let seed = 1; seed <= 40; seed += 1) {
    const next = supportToggle(genome, tables, createRng(seed))
    const changed = next.flatMap((entry, at) => (JSON.stringify(entry) === JSON.stringify(genome[at]) ? [] : [at]))
    assert.equal(changed.length, 1)
    const at = changed[0]
    assert.notEqual(next[at].heroId, 'apprentice')
    assert.deepEqual(next[at], { ...genome[at], skillSupport: !genome[at].skillSupport })
  }
  // With no hero that has the setting there is no toggle.
  assert.equal(supportToggle([genome[0], genome[0], genome[0]], tables, createRng(1)), null)
})

test('no move gives Skill Support to a hero without the setting', () => {
  const ctx = withoutApprenticeSkill()
  const space = buildSpace(ctx, false)
  const scorer = createScorer('dps', ctx, space)
  const tables = moveTables(ctx, space, ANALYSIS)
  // Every slot is set to Skill Support; a hero change, completion or plant that brings the apprentice
  // onto such a slot must leave the setting off.
  const genome = [gene('sorcerer', { skillSupport: true }), gene('militia', { skillSupport: true }), gene('scout', { skillSupport: true })]
  const rng = createRng(3)
  let apprentices = 0
  for (let move = 0; move < 600; move += 1) {
    const next = propose(genome, tables, rng, scorer.use(genome))
    for (const entry of next ?? []) {
      if (entry.heroId === 'apprentice') apprentices += 1
      assert.ok(!entry.skillSupport || space.support.has(entry.heroId), `${entry.heroId} with Skill Support`)
    }
  }
  assert.ok(apprentices > 0, 'some moves bring the apprentice')
})

test('moves carry the range settings and never change one', () => {
  const ctx = plantedModel()
  const space = buildSpace(ctx, false)
  const scorer = createScorer('dps', ctx, space)
  const tables = moveTables(ctx, space, ANALYSIS)
  const ranges = [0.5, 0.75, 0.625]
  const genome = toGenome(['apprentice', 'sorcerer', 'militia'].map((heroId, slot) => ({ heroId, slot, style: 'balanced', rangeSlider: ranges[slot] })), space)
  const rng = createRng(7)
  let heroChanges = 0
  for (let move = 0; move < 400; move += 1) {
    const next = propose(genome, tables, rng, scorer.use(genome))
    if (!next) continue
    for (const entry of next) assert.ok(ranges.includes(entry.rangeSlider), `range ${entry.rangeSlider}`)
    // A slot whose hero changed to one no other slot held keeps the slot's own range.
    next.forEach((entry, at) => {
      if (genome.some((other) => other.heroId === entry.heroId)) return
      heroChanges += 1
      assert.equal(entry.rangeSlider, ranges[at])
    })
  }
  assert.ok(heroChanges > 0, 'some moves bring a new hero')
})

test('a start keeps the first member of a slot taken twice', () => {
  const space = buildSpace(plantedModel(), false)
  const genome = toGenome([
    { heroId: 'scout', slot: 0, style: 'attacker' }, { heroId: 'viking', slot: 0, style: 'longshot' }, { heroId: 'militia', slot: 1, style: 'balanced' }, { heroId: 'militia', slot: 2, style: 'balanced' },
  ], space)
  assert.equal(heroes(genome), 'scout militia militia')
  assert.equal(genome[0].style, 'attacker')
})

test('the dps score is the full dps yield of the evaluator, factors and kills included', () => {
  const planted = plantedModel()
  const snow = realCtx(neutral(), SNOW)
  const teams = [
    [planted, ['apprentice', 'sorcerer', 'militia'].map((heroId, slot) => ({ heroId, slot, style: 'attacker' }))],
    [planted, ['militia', 'viking', 'scout'].map((heroId, slot) => ({ heroId, slot, style: 'balanced', skillSupport: slot === 2 }))],
    [snow, ['druid', 'spelldancer', 'warlock', 'druid', 'witch', 'druid', 'spelldancer', 'druid', 'champion', 'druid'].map((heroId, slot) => ({ heroId, slot, style: slot % 2 ? 'tycoon' : 'commander' }))],
  ]
  for (const [ctx, members] of teams) {
    const space = buildSpace(ctx, false)
    const genome = toGenome(members, space)
    const value = createScorer('dps', ctx, space).score(genome)
    const team = membersOf(genome, space)
    assert.equal(value, evaluator.evaluateTeam(team, 'dps', ctx).yield.valueLog10)
    const core = evaluator.evaluateCore(team, ctx)
    assert.equal(value, evaluator.goalYield('dps', core.heroes, core.aggregates, evaluator.teamKills(core, ctx), ctx, { info: true }).valueLog10)
  }
})

test('a worse team is taken with probability exp(Δ / temperature), cooling from 0.03 to 0.0005', () => {
  const draws = (...values) => { const list = [...values]; return () => list.shift() }
  // A better or equal team is always taken, without a draw.
  assert.equal(accepts(0.2, 0, () => { throw new Error('no draw') }), true)
  assert.equal(accepts(0, 1, () => { throw new Error('no draw') }), true)
  // At the start of a cycle a loss of 0.01 is taken with probability exp(-1/3) = 0.717; at its end, exp(-20) = 2.1e-9.
  assert.equal(accepts(-0.01, 0, draws(0.7)), true)
  assert.equal(accepts(-0.01, 0, draws(0.72)), false)
  assert.equal(accepts(-0.01, 1, draws(1e-9)), true)
  assert.equal(accepts(-0.01, 1, draws(1e-8)), false)
  // A large loss is not taken.
  assert.equal(accepts(-1, 0, draws(1e-9)), false)
})

test('cycles try each start once, then two from the best (kicked after one that stalled) and one from the next start', () => {
  const starts = ['a', 'b', 'c'].map((heroId) => [{ heroId }])
  const best = [{ heroId: 'best' }]
  const scorer = { top: () => [{ genome: best }] }
  const kick = (team) => [{ heroId: `kicked ${team[0].heroId}` }]
  const plan = (cycle, bestStalled = false) => cyclePlan({ cycle, bestStalled }, starts, scorer, kick)
  const long = (from, fromBest) => ({ from, evaluations: CYCLE_EVALUATIONS, fromBest })
  assert.equal(LONG_PERIOD, 3)
  assert.deepEqual([0, 1, 2].map((cycle) => plan(cycle)), starts.map((from) => ({ from, evaluations: SHORT_CYCLE_EVALUATIONS, fromBest: false })))
  // Long cycles 0, 1: the best; 2: the first start; 3, 4: the best; 5: the second start; 8: the third; 11: the first again.
  assert.deepEqual([3, 4].map((cycle) => plan(cycle)), [long(best, true), long(best, true)])
  assert.deepEqual([5, 8, 11, 14].map((cycle) => plan(cycle)), [long(starts[0], false), long(starts[1], false), long(starts[2], false), long(starts[0], false)])
  // After a cycle from the best that found nothing better, a cycle in a best slot starts from the kicked best.
  assert.deepEqual(plan(4, true), long([{ heroId: 'kicked best' }], false))
  // A start slot stays a start.
  assert.deepEqual(plan(5, true), long(starts[0], false))
})

test('the plant share falls to nothing over the first long cycles', () => {
  // Three starts: cycles 0-2 are the short ones.
  assert.deepEqual([0, 1, 2].map((cycle) => plantShareOf(cycle, 3)), [PLANT_SHARE, PLANT_SHARE, PLANT_SHARE])
  assert.equal(plantShareOf(3, 3), PLANT_SHARE)
  assert.equal(plantShareOf(3 + PLANT_CYCLES / 2, 3), PLANT_SHARE / 2)
  assert.equal(plantShareOf(3 + PLANT_CYCLES, 3), 0)
  assert.equal(plantShareOf(3 + 5 * PLANT_CYCLES, 3), 0)
  assert.equal(PLANT_CYCLES, 8)
})

test('moves draw swaps and Skill Support toggles', () => {
  const ctx = plantedModel()
  const space = buildSpace(ctx, false)
  const scorer = createScorer('dps', ctx, space)
  const tables = moveTables(ctx, space, ANALYSIS)
  const genome = [gene('apprentice'), gene('sorcerer', { style: 'attacker' }), gene('militia', { style: 'longshot' })]
  const rng = createRng(11)
  const kinds = new Set()
  for (let move = 0; move < 400; move += 1) {
    const next = propose(genome, tables, rng, scorer.use(genome))
    if (!next) continue
    const changed = next.flatMap((entry, at) => (JSON.stringify(entry) === JSON.stringify(genome[at]) ? [] : [at]))
    if (changed.length === 2 && JSON.stringify(next[changed[0]]) === JSON.stringify(genome[changed[1]]) && JSON.stringify(next[changed[1]]) === JSON.stringify(genome[changed[0]])) kinds.add('swap')
    if (changed.length === 1 && JSON.stringify(next[changed[0]]) === JSON.stringify({ ...genome[changed[0]], skillSupport: !genome[changed[0]].skillSupport })) kinds.add('toggle')
  }
  assert.deepEqual([...kinds].sort(), ['swap', 'toggle'])
})

test('no move puts a style on a hero whose rank does not unlock it', () => {
  // Heroes of ranks 1 to 5000 on Lava: a team of tycoon and grandArcanist heroes (high unlocks), whose slots
  // other heroes of low rank take over.
  const ranks = [1, 4, 12, 30, 120, 300, 800, 1300, 2600, 5000]
  const account = realGameData.heroes.reduce((acc, hero, at) => withHero(acc, hero.id, { rank: ranks[at % ranks.length] }), neutral())
  const ctx = realCtx(account, LAVA)
  const space = buildSpace(ctx, false)
  const high = space.heroes.filter((heroId) => account.heroes[heroId].rank >= 2600)
  const genome = space.slots.map((_, at) => gene(high[at % high.length], { style: at % 2 ? 'tycoon' : 'grandArcanist' }))
  const styles = Object.keys(ctx.models.styles.styles)
  const tables = moveTables(ctx, space, { styles, heroes: space.heroes, skillHeroes: [] })
  const scorer = createScorer('gold', ctx, space)
  const rng = createRng(5)
  let lowRank = 0
  for (let move = 0; move < 500; move += 1) {
    for (const entry of propose(genome, tables, rng, scorer.use(genome)) ?? []) {
      if (account.heroes[entry.heroId].rank < 1250) lowRank += 1
      assert.ok(space.styles.get(entry.heroId).includes(entry.style), `${entry.heroId} (rank ${account.heroes[entry.heroId].rank}) with ${entry.style}`)
    }
  }
  assert.ok(lowRank > 0, 'some moves bring heroes of low rank')
})

test('a kick moves the team by its moves, whatever they cost', () => {
  const ctx = plantedModel()
  const space = buildSpace(ctx, false)
  const scorer = createScorer('dps', ctx, space)
  const tables = moveTables(ctx, space, ANALYSIS)
  // The best of the planted model: a kick leaves it, though every team near it is worse.
  const best = [gene('apprentice', { style: 'attacker' }), gene('sorcerer', { style: 'attacker' }), gene('apprentice', { style: 'attacker' })]
  assert.equal(KICK_MOVES, 2)
  const changed = Array.from({ length: 10 }, (_, at) => kicked(best, scorer, tables, createRng(at + 1)))
    .filter((team) => JSON.stringify(team) !== JSON.stringify(best))
  assert.ok(changed.length >= 8, `${changed.length} of 10 kicks moved the team`)
  assert.ok(changed.some((team) => scorer.score(team) < scorer.score(best)), 'a kick takes a worse team')
})

test('the short cycles make 25 evaluations', () => {
  assert.equal(SHORT_CYCLE_EVALUATIONS, 25)
  assert.equal(CYCLE_EVALUATIONS, 250)
})
