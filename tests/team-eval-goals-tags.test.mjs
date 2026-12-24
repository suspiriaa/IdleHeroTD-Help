// Auras, marks, factors, purchase flags and the skill energy formula with literal anchors: the `max` rule
// of aura copies with different values, the mark cap and the mark mastery terms, the archer mastery per
// wave, the impacts of the factors, ci::biw, and the float percent of the arbalest and captain energy.
// Toy maps as in team-eval-goals-economy.test.mjs; expected numbers come from the table constants.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { context, evaluator, models, syntheticGameData, synergy, team, withAttribute, withFlags, withHero } from './fixtures/team-eval-fixture.mjs'
import { STRONG, TWO_LANES, accountAt, bbp, near, perWave, roundEven, toyContext, valueOf } from './fixtures/team-eval-goals-fixture.mjs'

const { accountFactors, evaluateCore, evaluateTeam, tablesOf, tagModel, tagStates, tagTiming, teamKills, teamResult } = evaluator
const { energyFormula } = await loadTsModule('src/lib/team-eval/tags.ts')
const f = Math.fround
const yieldOf = (members, goal, ctx) => evaluateTeam(members, goal, ctx, { factors: false }).yield
const two = (left = 'balanced', right = 'balanced', extra = STRONG) => team(['militia', 0, left, extra], ['militia', 1, right, extra])
const support = (heroId, slot, style = 'balanced') => team([heroId, slot, style, { skillSupport: true }])
// The uptime of an aura hero (team index) measured on the waves the team plays (tag-timing.ts).
const uptimeOf = (members, goal, ctx, index) => tagTiming(teamResult(members, goal, ctx, { info: false }).kills, index).uptime
// The share of lane A's enemies (lane 0) the one-shot race played with a mark of one of `indices`, and the
// lane outcomes, to check that an enemy carries at most one mark of a hero type.
function markedOnLaneA(members, goal, ctx, indices) {
  const { kills } = teamResult(members, goal, ctx, { info: false })
  let marked = 0
  let all = 0
  for (const { enemy, kills: outcomes } of kills.enemies) {
    for (const kill of outcomes) {
      if (kill.lane !== 0) continue
      all += enemy.perWave * kill.weight
      const held = (kill.marks ?? []).filter((holder) => indices.includes(holder))
      assert.ok(held.length <= 1, 'an enemy carries at most one mark of a hero type')
      if (held.length === 1) marked += enemy.perWave * kill.weight
    }
  }
  return marked / all
}

test('aura max: of two ballistas the larger value counts while active, the smaller only while it alone is', () => {
  const gameData = syntheticGameData(['militia', 'ballista'], [])
  const account = withAttribute(accountAt(gameData), 'militia', 'rankKillExp', 2)
  const ctx = toyContext(gameData, TWO_LANES, account)
  // A balanced ballista on slot 2 (3, −4.5) first in the team, a terminator one (skill power + 10) on slot 6
  // (6, −3.5): 4.5 and 4.7 from the deaths of lane A (2.9, 0), inside 5.184. bel = 5 (rankKillExp 2).
  const members = [...two(), ...support('ballista', 2), ...support('ballista', 6, 'terminator')]
  const heroes = evaluateCore(members, ctx).heroes
  const [low, high] = [heroes[2], heroes[3]]
  assert.ok(high.skill.value > low.skill.value)
  const lane = (value) => perWave(roundEven(5 * value), roundEven(50 * value))
  const [u, v] = [uptimeOf(members, 'exp', ctx, 3), uptimeOf(members, 'exp', ctx, 2)]
  const laneA = u * lane(high.skill.value) + (1 - u) * v * lane(low.skill.value) + (1 - u) * (1 - v) * perWave(5, 50)
  assert.ok(near(valueOf(yieldOf(members, 'exp', ctx).valueLog10), 0.5 * perWave(5, 50) + 0.5 * laneA, 1e-12))
})

// skill-mastery.json hunter: the mark × (1 + 0.1 · mp · L), round(1 · mp · L) more enemies per cast.
const hunterMark = (hunter, level) => hunter.skill.value * (1 + f(f(f(0.1) * hunter.skill.masteryPower) * level))
const hunterMarks = (hunter, level) => 1 + bbp(f(f(1) * hunter.skill.masteryPower) * level)

test('mark: the hunter mastery multiplies the mark; two hunters mark more enemies, each once', () => {
  const gameData = syntheticGameData(['militia', 'hunter'], [])
  const account = withHero(accountAt(gameData, 3), 'hunter', { masteryLevel: 8 })
  const ctx = toyContext(gameData, TWO_LANES, account)
  const goldLane = (marked, mark) => perWave((1 - marked) * 3 + marked * roundEven(3 * mark), (1 - marked) * 30 + marked * roundEven(30 * mark))
  // One hunter on slot 3: the one-shot race plays its casts, each marking the target and up to
  // round(mp · 8) unmarked live enemies within 4 of it; the mark value is the mastery's. A lane-A enemy
  // dies about 3.1 units in and the next one on that lane spawns 3 units behind it a second later, so an
  // extra mark finds it only when the cast target is past arc 3: the race marks at least as many enemies
  // as at mastery level 0, a few more at most.
  const one = [...two(), ...support('hunter', 3)]
  const hunter = evaluateCore(one, ctx).heroes[2]
  const mark = hunterMark(hunter, 8)
  assert.ok(hunterMarks(hunter, 8) > 1)
  const marked = markedOnLaneA(one, 'gold', ctx, [2])
  assert.ok(marked > 0 && marked < 1, String(marked))
  assert.ok(near(valueOf(yieldOf(one, 'gold', ctx).valueLog10), 0.5 * perWave(3, 30) + 0.5 * goldLane(marked, mark), 1e-12))
  const plain = withHero(accountAt(gameData, 3), 'hunter', { masteryLevel: 0 })
  const unmastered = markedOnLaneA(one, 'gold', toyContext(gameData, TWO_LANES, plain), [2])
  assert.ok(marked >= unmastered && marked - unmastered < 0.05, `${unmastered} ${marked}`)
  // Two hunters (slot 5 reaches lane A from arc 1.35, before the deaths) mark more, each enemy once.
  const both = [...one, ...support('hunter', 5)]
  const more = markedOnLaneA(both, 'gold', ctx, [2, 3])
  assert.ok(more > marked && more <= 1, String(more))
  assert.ok(near(valueOf(yieldOf(both, 'gold', ctx).valueLog10), 0.5 * perWave(3, 30) + 0.5 * goldLane(more, mark), 1e-12))
})

test('mark: the archer mastery grows the mark with the reference wave', () => {
  const gameData = syntheticGameData(['militia', 'archer'], [])
  const account = withHero(accountAt(gameData, 100), 'archer', { masteryLevel: 10 })
  const ctx = toyContext(gameData, TWO_LANES, account)
  // skill-mastery.json archer: the mark × (1 + 0.0002 · mp · L · wave). From wave 21 a wave lasts 0.1 + 0.8 × 14.1 s.
  const members = [...two('balanced', 'balanced', { levelDpsLog10: 9 }), ...support('archer', 3)]
  const archer = evaluateCore(members, ctx).heroes[2]
  const mark = archer.skill.value * (1 + f(f(f(0.0002) * archer.skill.masteryPower) * 10) * 100)
  const marked = markedOnLaneA(members, 'exp', ctx, [2])
  assert.ok(marked > 0 && marked < 1, String(marked))
  const laneA = perWave((1 - marked) + marked * roundEven(mark), (1 - marked) * 10 + marked * roundEven(10 * mark))
  assert.ok(near(valueOf(yieldOf(members, 'exp', ctx).valueLog10), 0.5 * 16 + 0.5 * laneA, 1e-12))
})

test("mark: an enemy that dies exactly where the marking hero's range begins can carry its mark, one that dies before it cannot", () => {
  // cl::bli includes the boundary: an enemy at the first arc of the archer's range is a valid cast target;
  // an enemy dead before that arc never walks into the range, so no cast of this archer reaches it.
  const gameData = syntheticGameData(['militia', 'archer'], [])
  const ctx = toyContext(gameData, TWO_LANES)
  const core = evaluateCore([...two(), ...support('archer', 3)], ctx)
  const kills = teamKills(core, ctx)
  const model = tagModel(kills, 'exp')
  const [archer] = model.marks[0].sources
  // A lane-A death of the closed form (no played marks), moved to the first arc of the archer's range.
  const { marks: played, ...death } = kills.enemies[0].kills.find((entry) => entry.lane === 0)
  assert.ok(played !== undefined, 'a lane-A death of the race')
  const kill = { ...death, arc: archer.entry[0] }
  assert.equal(kill.lane, 0)
  assert.ok(tagStates(model, kill).some((state) => state.killMul > 1))
  assert.ok(tagStates(model, { ...death, arc: archer.entry[0] - 0.01 }).every((state) => state.killMul === 1))
})

test('factors: an input that lowers the yield ranks by the size of its effect', () => {
  // An industrialist killer (kill gold × 0.01, styles.json) on lane A at wave 3: cfc(3 × 0.01) = 0 gold, so
  // the yield is 0.5 × 48 = 24 against 48 with a balanced killer: style:industrialist is log10(1/2) and
  // leads the factors without effect.
  const gameData = syntheticGameData(['militia'], [])
  const result = evaluateTeam(two('industrialist'), 'gold', toyContext(gameData, TWO_LANES, accountAt(gameData, 3)))
  assert.ok(near(valueOf(result.yield.valueLog10), 24))
  assert.equal(result.factors[0].id, 'style:industrialist')
  assert.ok(near(result.factors[0].impactLog10, Math.log10(0.5)))
})

test('factors: an active synergy and an aura are worth the yield without them', () => {
  // A militia owning "energy income + 4" with a scout partner in reach (slot 3, a Skill Support hero):
  // bfb 1 + 4 = 5 per new wave; without the synergy 1.
  const owned = [synergy('militia', 1, ['scout'], 'energyIncome_global', 4)]
  const gameData = syntheticGameData(['militia', 'scout'], owned)
  const members = [...two(), ...support('scout', 3)]
  const energy = evaluateTeam(members, 'energy', toyContext(gameData, TWO_LANES))
  assert.ok(near(valueOf(energy.yield.valueLog10), 5))
  const factor = energy.factors.find((entry) => entry.id === 'synergy:militia:1:energyIncome_global')
  assert.ok(near(factor.impactLog10, Math.log10(5)))
  assert.deepEqual(factor.params, { synergyId: 'militia:1:energyIncome_global', effectName: 'energyIncome_global', amount: 4, count: 1 })
  // The ballista aura on half of the kills: the exp with it over 16 without it.
  const ballistaData = syntheticGameData(['militia', 'ballista'], [])
  const withBallista = evaluateTeam([...two(), ...support('ballista', 2)], 'exp', toyContext(ballistaData, TWO_LANES))
  const skill = withBallista.factors.find((entry) => entry.id === 'skill:ballista')
  assert.ok(near(skill.impactLog10, withBallista.yield.valueLog10 - Math.log10(16)))
})

test('factors: the super and ultra procs do not overlap, at least three factors, synergies are tried before more styles', () => {
  const gameData = syntheticGameData(['militia'], [])
  // expFactory and balanced (18.353): without ultra procs 0.5 × (15 × 1.2 + 0.1 × 24) + 8 = 18.2, without
  // any 16.5. ultra = log10(18.353 / 18.2), super = log10(18.2 / 16.5): together the whole proc weight.
  const { factors } = evaluateTeam(two('expFactory'), 'exp', toyContext(gameData, TWO_LANES))
  const impact = (id) => factors.find((entry) => entry.id === id).impactLog10
  assert.ok(near(impact('ultraProc'), Math.log10(18.353 / 18.2)))
  assert.ok(near(impact('superProc'), Math.log10(18.2 / 16.5)))
  // One tycoon on an energy goal: three candidates (the tycoon style, two procs without weight) give three factors.
  const energy = evaluateTeam(two('tycoon'), 'energy', toyContext(gameData, TWO_LANES)).factors
  assert.deepEqual(energy.map((entry) => entry.id), ['style:tycoon', 'superProc', 'ultraProc'])
  // Five styles that do nothing for energy and one synergy that does: the synergy is tried and leads. A
  // team holds at most three copies of a hero (aggregation.json activation.copyCap), so three of the
  // styles stand on vikings in support.
  const owned = [synergy('militia', 1, ['scout'], 'energyIncome_global', 4)]
  const withScout = syntheticGameData(['militia', 'scout', 'viking'], owned)
  const styles = ['goldFarmer', 'kingSlayer', 'magus', 'archmage', 'terminator']
  const members = [
    ...two('balanced', styles[4]), ...support('scout', 3), ...support('militia', 2, styles[0]),
    ...styles.slice(1, 4).map((style, i) => support('viking', [4, 5, 6][i], style)).flat(),
  ]
  const mixed = evaluateTeam(members, 'energy', toyContext(withScout, TWO_LANES)).factors
  assert.equal(mixed[0].id, 'synergy:militia:1:energyIncome_global')
  // Six synergies and five candidates tried: the energy synergy, the smallest (4 against 100 × 1), is tried
  // because it serves the goal, ahead of the five damage ones.
  const many = [...[1, 2, 3, 4, 5].map((slot) => synergy('militia', slot, ['scout'], 'damage_global', 100)), synergy('militia', 6, ['scout'], 'energyIncome_global', 4)]
  const crowded = evaluateTeam([...two(), ...support('scout', 3)], 'energy', toyContext(syntheticGameData(['militia', 'scout'], many), TWO_LANES)).factors
  assert.ok(crowded.some((entry) => entry.id === 'synergy:militia:6:energyIncome_global'), crowded.map((entry) => entry.id).join(' '))
})

test('purchase flags: ci::biw scales k by the best wave from 2000, rounded to one decimal', () => {
  const gameData = syntheticGameData(['militia'], [])
  const tables = tablesOf(models)
  const entries = Object.values(models.goalsAccount).flatMap((table) => table.entries)
  for (const [field, k] of [['iapDamage', 3], ['iapKillGold', 2]]) {
    const { method } = entries.find((entry) => entry.field === field)
    const at = (bestWave) => accountFactors(method, withFlags({ ...accountAt(gameData), bestWave }, { [field]: true }), 'log', tables)
      .filter((factor) => !(factor.op === 'mul' && factor.value === 1))
    // Below 2000: k. From 2000: Round(k × (1 + wave / 10000), 1) in float32 (goals-account-other.json purchaseScale).
    assert.deepEqual(at(1999), [{ op: 'mul', value: f(k) }], `${field} 1999`)
    assert.deepEqual(at(2000), [{ op: 'mul', value: f(Math.round(k * 1.2 * 10) / 10) }], `${field} 2000`)
    assert.deepEqual(at(20520), [{ op: 'mul', value: f(k === 3 ? 9.2 : 6.1) }], `${field} 20520`)
  }
})

test('skill energy: the percent is the float 0.01f widened to double (bfb 250, sp 2 pays 7)', () => {
  const { arbalest, captain } = models.skillsEconomy.skills
  // cq::bmu: max(1 + sp, bfb × (1 + sp) × 0.009999999776482582) = max(3, 7.4999998) → Math.Round → 7 (8 with 0.01).
  assert.equal(energyFormula(arbalest.effect, 2, { bfb: 250, esub: 1 }), 7)
  // The game's arithmetic over a grid of new-wave energies, skill powers and esub values.
  const game = (effect, sp, bfb, esub) => {
    const core = f(f(effect.a) + f(f(effect.b) * sp))
    return roundEven(Math.max(Math.max(core, bfb * (core * 0.009999999776482582)) * esub, 1))
  }
  for (const effect of [arbalest.effect, captain.effect]) {
    for (let bfb = 1; bfb <= 2000; bfb += 13) {
      for (let sp = 0; sp <= 60; sp += 4) {
        for (const esub of [1, 1.5, 2.25]) assert.equal(energyFormula(effect, sp, { bfb, esub }), game(effect, sp, bfb, esub), `${bfb} ${sp} ${esub}`)
      }
    }
  }
})

test('tags: a skill whose copy rule is not the one of its kind is refused', () => {
  const changed = structuredClone(models)
  changed.skillsEconomy.skills.ballista.effect.duplicates = 'sum'
  const gameData = syntheticGameData(['militia', 'ballista'], [])
  const ctx = context(gameData, TWO_LANES, accountAt(gameData), 0)
  assert.throws(() => evaluateTeam([...two(), ...support('ballista', 2)], 'exp', { ...ctx, models: changed }), /combines its copies by sum/)
})
