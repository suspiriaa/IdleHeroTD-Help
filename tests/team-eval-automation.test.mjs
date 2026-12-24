// The automation boosts (goals-account-other.json automation, cf::bba): with bt.isAutomationActive each
// boost whose function sits in one of functionActive1..8 sets cf.autoIdle<X>Amount, SuperAmount and
// SuperChance from its level (clamped to ci::bje(max)) and ci::bje = workshop level × ci::bjd constant;
// the goal methods multiply or add them where their account entries read isAutomationActive, and the gold
// of a kill takes the amount twice (cf::bbh and by::zt). The expected numbers are worked out by hand from
// the v17.1 IL (forensics/research/2026-12-24-v17-1/task6-automation.md).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'
import { calls, loads, numericOperand } from './helpers/goals-il.mjs'
import { localEvidence, refOf } from './helpers/goals-model.mjs'
import { buildSyntheticSave } from './fixtures/team-account-fixture.mjs'
import { context, evaluator, f, models, realGameData, realMapData, withFlags, withLevels } from './fixtures/team-eval-fixture.mjs'

const { automationState } = await loadTsModule('src/lib/team-eval/automation.ts')
const { neutralTeamAccount } = await loadTsModule('src/lib/team-account/neutral.ts')
const { deriveTeamFields } = await loadTsModule('src/lib/team-account/fields.ts')
const { readTeamAccount } = await loadTsModule('src/lib/team-account/read.ts')
const { factorText } = await loadTsModule('src/components/team/team-text.ts')
const { waveEnergy } = await loadTsModule('src/lib/team-eval/goal-energy.ts')
const { waveGoldLog10 } = await loadTsModule('src/lib/team-eval/goal-gold.ts')
const { evaluateCore, evaluateTeam, teamKills } = evaluator

const ctxOf = (account) => ({ models, account })
const NO_SLOTS = Object.fromEntries(Array.from({ length: 8 }, (_, at) => [`functionActive${at + 1}`, 0]))

/** The automation part of an account: the slots, the four boost levels and their workshop levels. */
function automationLevels({ slots, levels = {}, workshop = {} }) {
  const result = { ...NO_SLOTS }
  slots.forEach((fn, at) => { result[`functionActive${at + 1}`] = fn })
  for (const [kind, level] of Object.entries(levels)) result[`functionEffect${kind}Level`] = level
  for (const [kind, parts] of Object.entries(workshop)) {
    for (const [part, value] of Object.entries(parts)) result[`workshopLevelIdle${kind}${part}`] = value
  }
  return result
}

const neutral = neutralTeamAccount(3139, 6000, realGameData, models, 5000)
const withAutomation = (spec, on = true) => withFlags(withLevels(neutral, automationLevels(spec)), { isAutomationActive: on })

// The October v17.02 save: only the exp boost equipped (slot 7 holds function 4), level 17 at its cap.
const OCTOBER = {
  slots: [5, 6, 8, 12, 13, 7, 4, 14],
  levels: { Damage: 5, Gold: 5, Energy: 3, Exp: 17 },
  workshop: {
    Damage: { Amount: 5, Super: 1, Max: 12 }, Gold: { Amount: 4, Super: 1, Max: 10 },
    Energy: { Amount: 7, Super: 2, Max: 15 }, Exp: { Amount: 11, Super: 5, Max: 17 },
  },
}
// The v17.1 save: only the exp boost equipped, level 20 at its cap.
const V171 = {
  slots: [4, 14, 12, 6, 13, 7, 8, 5],
  levels: { Damage: 7, Gold: 6, Energy: 6, Exp: 20 },
  workshop: {
    Damage: { Amount: 15, Super: 3, Max: 15 }, Gold: { Amount: 15, Super: 4, Max: 14 },
    Energy: { Amount: 13, Super: 2, Max: 17 }, Exp: { Amount: 15, Super: 6, Max: 20 },
  },
}
const NEUTRAL_BOOST = { amount: 1, superAmount: 1, superChance: 0 }
const valuesOf = (boost) => ({ amount: boost.amount, superAmount: boost.superAmount, superChance: boost.superChance })

test('automation exp boost at level 17 with the function equipped gives the IL values', () => {
  const state = automationState(withAutomation(OCTOBER), ctxOf())
  assert.equal(state.on, true)
  assert.equal(state.boosts.exp.equipped, true)
  assert.equal(state.boosts.exp.level, 17)
  // 1 + 0.01 × 17 × (11 × 1); q = 17 / 3 = 5: 1 + 0.01 × 5 × (5 × 1) × 5, 5 × 5
  assert.deepEqual(valuesOf(state.boosts.exp), { amount: f(2.87), superAmount: 2.25, superChance: 25 })
  for (const goal of ['damage', 'gold', 'energy']) assert.deepEqual(valuesOf(state.boosts[goal]), NEUTRAL_BOOST, goal)
})

test('automation exp boost of the v17.1 save: level 20, workshop 15 and 6', () => {
  const state = automationState(withAutomation(V171), ctxOf())
  assert.deepEqual(valuesOf(state.boosts.exp), { amount: 4, superAmount: f(2.8), superChance: 36 })
})

test('every boost equipped: damage, gold and energy take their own workshop constants', () => {
  const state = automationState(withAutomation({ ...V171, slots: [1, 2, 3, 4] }), ctxOf())
  // damage 1 + 0.01 × 7 × (15 × 10), q 2: 1 + 0.01 × 2 × 3 × 15; gold (15 × 5), q 2: × 4 × 10; energy (13 × 1), q 2: × 2 × 5
  assert.deepEqual(valuesOf(state.boosts.damage), { amount: 11.5, superAmount: f(1.9), superChance: 6 })
  assert.deepEqual(valuesOf(state.boosts.gold), { amount: 5.5, superAmount: f(1.8), superChance: 8 })
  assert.deepEqual(valuesOf(state.boosts.energy), { amount: f(1.78), superAmount: f(1.2), superChance: 4 })
})

test('automation off gives neutral values', () => {
  const state = automationState(withAutomation({ ...V171, slots: [1, 2, 3, 4] }, false), ctxOf())
  assert.equal(state.on, false)
  for (const goal of ['damage', 'gold', 'energy', 'exp']) assert.deepEqual(valuesOf(state.boosts[goal]), NEUTRAL_BOOST, goal)
})

test('an unequipped function gives neutral values for its goal', () => {
  const state = automationState(withAutomation({ ...V171, slots: [14, 12, 6, 13, 7, 8, 5] }), ctxOf())
  assert.equal(state.boosts.exp.equipped, false)
  assert.deepEqual(valuesOf(state.boosts.exp), NEUTRAL_BOOST)
  // a neutral account: no slot holds a function, automation off
  const plain = automationState(neutral, ctxOf())
  for (const goal of ['damage', 'gold', 'energy', 'exp']) assert.deepEqual(valuesOf(plain.boosts[goal]), NEUTRAL_BOOST, goal)
})

test('the level is clamped to ci::bje(max) as the save load does; below level 3 there is no super step', () => {
  const over = automationState(withAutomation({ ...V171, levels: { ...V171.levels, Exp: 25 } }), ctxOf())
  assert.equal(over.boosts.exp.level, 20)
  assert.deepEqual(valuesOf(over.boosts.exp), { amount: 4, superAmount: f(2.8), superChance: 36 })
  const low = automationState(withAutomation({ ...V171, levels: { ...V171.levels, Exp: 2 } }), ctxOf())
  assert.deepEqual(valuesOf(low.boosts.exp), { amount: f(1.3), superAmount: 1, superChance: 0 })
})

test('the automation save fields come from the tables as levels', () => {
  const fields = deriveTeamFields(models)
  const kinds = new Map(fields.account.map((entry) => [entry.field, entry.kind]))
  const expected = [
    ...Array.from({ length: 8 }, (_, at) => `functionActive${at + 1}`),
    ...['Damage', 'Gold', 'Energy', 'Exp'].flatMap((kind) => ['Amount', 'Super', 'Max'].map((part) => `workshopLevelIdle${kind}${part}`)),
  ]
  for (const field of expected) assert.equal(kinds.get(field), 'level', field)
})

test('a missing automation save field is an explicit error', () => {
  const fields = deriveTeamFields(models)
  const { raw } = buildSyntheticSave(fields)
  for (const field of ['functionActive3', 'workshopLevelIdleExpAmount', 'workshopLevelIdleGoldMax']) {
    const without = { ...raw }
    delete without[field]
    assert.throws(() => readTeamAccount(without, models, realGameData), (error) => {
      assert.equal(error.name, 'SaveFieldError')
      assert.equal(error.code, 'missing-fields')
      assert.ok(error.fields.includes(field), field)
      return true
    })
  }
})

// The Barren Desert team of the real-data tests, on a neutral account at rank 3139, level 6000, wave 5000.
const BARREN_DESERT = 2
const SCREENSHOT = ['necromancer', 'wizard', 'wizard', 'wizard', 'archer', 'viking', 'veteran', 'veteran', 'veteran', 'ballista']
const screenshotTeam = SCREENSHOT.map((heroId, slot) => ({ heroId, slot, style: heroId === 'viking' ? 'industrialist' : 'tycoon' }))
const yieldOf = (goal, account) => evaluateTeam(screenshotTeam, goal, context(realGameData, realMapData, account, BARREN_DESERT), { factors: false }).yield.valueLog10
const closeTo = (actual, expected, tolerance, what) => assert.ok(Math.abs(actual - expected) <= tolerance, `${what}: ${actual} vs ${expected}`)

test('the gold boost multiplies the gold of a kill twice (cf::bbh and by::zt)', () => {
  // level 2: 1 + 0.01 × 2 × (15 × 5) = 2.5; no super step below level 3. The wave gold and the gold of a
  // kill are rounded (BigDouble cfc) between and after the two multiplications: each rounding moves a
  // value by at most 0.5, so the log10 of the ratio is 2 log10(2.5) to within 2 / (wave gold × ln 10).
  const boosted = withAutomation({ ...V171, slots: [2], levels: { ...V171.levels, Gold: 2 } })
  const ctx = context(realGameData, realMapData, neutral, BARREN_DESERT)
  const waveGold = 10 ** waveGoldLog10(teamKills(evaluateCore(screenshotTeam, ctx), ctx))
  closeTo(yieldOf('gold', boosted) - yieldOf('gold', neutral), 2 * Math.log10(2.5), 2 / (waveGold * Math.LN10), 'gold')
})

test('the damage boost multiplies the team damage', () => {
  // level 2: 1 + 0.01 × 2 × (15 × 10) = 4
  const boosted = withAutomation({ ...V171, slots: [1], levels: { ...V171.levels, Damage: 2 } })
  closeTo(yieldOf('dps', boosted) - yieldOf('dps', neutral), Math.log10(4), 1e-6, 'dps')
})

test('the energy boost multiplies the energy of a new wave, not the energy of a kill', () => {
  // level 2: 1 + 0.01 × 2 × (13 × 1) = 1.26 on ci::bfw (the energy of a new wave, rounded half up)
  const boosted = withAutomation({ ...V171, slots: [3], levels: { ...V171.levels, Energy: 2 } })
  const bfbOf = (account) => {
    const ctx = context(realGameData, realMapData, account, BARREN_DESERT)
    return waveEnergy(teamKills(evaluateCore(screenshotTeam, ctx), ctx).envs[0]).bfb
  }
  const base = bfbOf(neutral)
  closeTo(bfbOf(boosted) / base, f(1.26), 1 / base, 'energy of a new wave')
  // the kill energy (Mimic Chest and the like) does not take the boost, so the yield rises by less
  const rise = yieldOf('energy', boosted) - yieldOf('energy', neutral)
  assert.ok(rise > 0 && rise <= Math.log10(1.26) + 1e-9, `energy yield rise ${rise}`)
})

test('the exp boost scales the kill exp, the super exp amount and the super exp chance of every hero', () => {
  const ctx = (account) => context(realGameData, realMapData, account, BARREN_DESERT)
  const base = evaluateCore(screenshotTeam, ctx(neutral)).heroes
  const boosted = evaluateCore(screenshotTeam, ctx(withAutomation(V171))).heroes
  base.forEach((hero, index) => {
    closeTo(boosted[index].killExpMult / hero.killExpMult, 4, 1e-6, `killExpMult ${index}`)
    closeTo(boosted[index].superExp.amount / hero.superExp.amount, f(2.8), 1e-6, `super amount ${index}`)
    assert.equal(boosted[index].superExp.chance - hero.superExp.chance, 36, `super chance ${index}`)
  })
})

test('the damage, gold and energy boosts reach their super entries (cl::bld, cl::blf, ci::bew, ci::bex, ci::bfl, ci::bfm)', () => {
  // the v17.1 save levels with every boost equipped: damage ×1.9 / +6, gold ×1.8 / +8, energy ×1.2 / +4
  const ctx = (account) => context(realGameData, realMapData, account, BARREN_DESERT)
  const all = withAutomation({ ...V171, slots: [1, 2, 3, 4] })
  const base = evaluateCore(screenshotTeam, ctx(neutral)).heroes
  const boosted = evaluateCore(screenshotTeam, ctx(all)).heroes
  base.forEach((hero, index) => {
    assert.equal(boosted[index].crit.superChance - hero.crit.superChance, 6, `super crit chance ${index}`)
    closeTo(boosted[index].crit.superDamage / hero.crit.superDamage, f(1.9), 1e-6, `super crit damage ${index}`)
    assert.equal(boosted[index].superGold.chance - hero.superGold.chance, 8, `super gold chance ${index}`)
    closeTo(boosted[index].superGold.amount / hero.superGold.amount, f(1.8), 1e-6, `super gold amount ${index}`)
  })
  const waveOf = (account) => waveEnergy(teamKills(evaluateCore(screenshotTeam, ctx(account)), ctx(account)).envs[0])
  const [plain, energy] = [waveOf(neutral), waveOf(all)]
  assert.equal(energy.superChance - plain.superChance, 4, 'super energy chance')
  closeTo(energy.superAmount / plain.superAmount, f(1.2), 1e-6, 'super energy amount')
})

test('a boost equipped at level 0 changes nothing and gives no factor line', () => {
  const idle = withAutomation({ ...V171, levels: { ...V171.levels, Exp: 0 } })
  assert.deepEqual(valuesOf(automationState(idle, ctxOf()).boosts.exp), NEUTRAL_BOOST)
  // one hero in the fallback style: no synergy, style or tag candidate, so the evaluator keeps every
  // candidate up to its minimum of three, a ×1 line included, unless none is made
  const lone = [{ heroId: 'archer', slot: 0, style: 'balanced' }]
  const factors = evaluateTeam(lone, 'exp', context(realGameData, realMapData, idle, BARREN_DESERT)).factors
  assert.ok(!factors.some((factor) => factor.id === 'automation'), 'no automation factor for a neutral boost')
})

test('the exp factors name the automation with its level and values', () => {
  const evaluation = evaluateTeam(screenshotTeam, 'exp', context(realGameData, realMapData, withAutomation(V171), BARREN_DESERT))
  const automation = evaluation.factors.find((factor) => factor.id === 'automation')
  assert.ok(automation, 'automation factor')
  assert.deepEqual(automation.params, { goal: 'exp', level: 20, amount: 4, superAmount: f(2.8), superChance: 36 })
  assert.ok(automation.impactLog10 > 0)
  const names = { synergyOwner: () => null, effect: () => null, hero: () => null }
  assert.equal(factorText(automation, names, 'en'), 'Automation: EXP boost, level 20 (×4, super ×2.8, +36 super chance)')
  assert.equal(factorText(automation, names, 'tr'), 'Otomasyon: EXP artışı, seviye 20 (×4, süper ×2,8, +36 süper şans)')
  const low = { ...automation, params: { goal: 'gold', level: 2, amount: 2.5, superAmount: 1, superChance: 0 } }
  assert.equal(factorText(low, names, 'en'), 'Automation: Gold boost, level 2 (×2.5)')
  assert.equal(factorText(low, names, 'tr'), 'Otomasyon: Altın artışı, seviye 2 (×2,5)')
  const neutralFactors = evaluateTeam(screenshotTeam, 'exp', context(realGameData, realMapData, neutral, BARREN_DESERT)).factors
  assert.ok(!neutralFactors.some((factor) => factor.id === 'automation'), 'no automation factor on a neutral account')
})

// ---- The IL the automation block cites (local dumps) ----

const LOCAL = skipUnless(localEvidence, 'requires the local IL dumps in forensics/research/')
const block = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'team-model', 'goals-account-other.json'), 'utf8')).automation
const constantAt = (ref) => numericOperand(refOf(ref).row)
const loadsAt = (ref, field) => assert.ok(loads(refOf(ref).row, field), `${ref} loads ${field}`)

test('the automation block is re-read from cf::bba, ci::biv, ci::bjc, ci::bjd and the load clamp', LOCAL, () => {
  for (const [key, ref] of Object.entries(block.reset.il)) assert.equal(constantAt(ref), block.reset[key], `reset ${key}`)
  for (const ref of block.superPercent.il) assert.equal(constantAt(ref), block.superPercent.value, ref)
  block.slots.reads.forEach((read, at) => loadsAt(block.slots.il[at], read))
  for (const boost of block.boosts) {
    assert.equal(constantAt(boost.il.function), boost.function, `${boost.goal} function`)
    assert.equal(refOf(boost.il.gate).row.op.startsWith('brfalse'), true, `${boost.goal} gate`)
    assert.ok(calls(refOf(boost.il.function).rows[refOf(boost.il.function).i + 1], 'ci::biv'), `${boost.goal} asks ci::biv`)
  }
  for (const upgrade of block.upgrades) {
    loadsAt(upgrade.il.read, upgrade.reads)
    // ci::bjc: ldarg.0, ldc <enum>, bne.un, ldsfld bt::Instance, ldfld <field>; ci::bjd: ldarg.0, ldc <enum>, bne.un, ldc <k>
    const { rows, i } = refOf(upgrade.il.read)
    assert.equal(numericOperand(rows[i - 3]), upgrade.enum, `${upgrade.reads}: enum`)
    assert.equal(constantAt(upgrade.il.k), upgrade.perLevel, `${upgrade.reads}: perLevel`)
    const k = refOf(upgrade.il.k)
    assert.equal(numericOperand(k.rows[k.i - 2]), upgrade.enum, `${upgrade.reads}: ci::bjd enum`)
  }
  for (const ref of block.clamp.il) {
    const { rows, i } = refOf(ref)
    const boost = block.boosts.find((entry) => loads(rows[i + 1], `bt::${entry.levelField}`))
    assert.ok(boost, `${ref} reads a boost level`)
    assert.equal(numericOperand(rows[i + 2]), boost.maxEnum, `${ref}: max enum`)
    assert.ok(calls(rows[i + 3], 'ci::bje'), `${ref}: ci::bje`)
  }
})

// ---- The real v17.1 save (local) ----

const SAVE_FILE = path.join(ROOT, 'forensics', 'NewUserData.v17.json')
const REAL = skipUnless(fs.existsSync(SAVE_FILE), 'requires forensics/NewUserData.v17.json (npm run save:decode)')

test('the v17.1 save: only the exp boost is equipped and it gives 4, 2.8 and 36', REAL, (t) => {
  const raw = JSON.parse(fs.readFileSync(SAVE_FILE, 'utf8'))
  if (Math.abs(raw.lastVersionPlayed - 17.1) > 1e-3) {
    t.skip('the decoded save is not of game version 17.1')
    return
  }
  const state = automationState(readTeamAccount(raw, models, realGameData), ctxOf())
  assert.deepEqual(valuesOf(state.boosts.exp), { amount: 4, superAmount: f(2.8), superChance: 36 })
  for (const goal of ['damage', 'gold', 'energy']) assert.deepEqual(valuesOf(state.boosts[goal]), NEUTRAL_BOOST, goal)
})
