// The copy cap: a team holds at most aggregation.json activation.copyCap (3) copies of one hero type, the
// game's card limit. The table and its IL evidence; the evaluator's guard (a team over the cap has no valid
// yield, like a team whose aggregates overflow); the search's space, starts and moves, which never build,
// score or return a team over the cap; and presets over it, which are marked tooManyCopies.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'
import { context, evaluator, neutralAccount, synergy, syntheticGameData } from './fixtures/team-eval-fixture.mjs'
import { DESERT, LAVA, neutral, PLANT_HEROES, PLANT_STYLES, realCtx, returned, search, simulateMean } from './fixtures/team-search-fixture.mjs'
import { laneMap, STRAIGHT } from './fixtures/team-sim-fixture.mjs'

const { LOG10_ZERO, evaluateCore, evaluateTeam, goalYield, teamResult } = evaluator
const { searchTeam } = search
const { buildSpace, genomeKey, membersOf, slotGenes, toGenome } = await loadTsModule('src/lib/team-search/space.ts')
const { analyseGoal, analysisBase, baseStarts, copiesTeam, heroValue, walkStarts } = await loadTsModule('src/lib/team-search/seeds.ts')
const { backWithinCap, completion, moveTables, propose } = await loadTsModule('src/lib/team-search/moves.ts')
const { createScorer, INVALID_OBJECTIVE, NO_CLEAR_OFFSET, objectiveOf } = await loadTsModule('src/lib/team-search/scorer.ts')
const { createRng } = await loadTsModule('src/lib/team-sim/rng.ts')

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const AGGREGATION = readJson(path.join(ROOT, 'pipeline', 'team-model', 'aggregation.json'))
const CAP = AGGREGATION.activation.copyCap.value

/** The most copies of one hero in a team given as members or genes. */
function mostCopies(team) {
  const counts = new Map()
  for (const { heroId } of team) if (heroId) counts.set(heroId, (counts.get(heroId) ?? 0) + 1)
  return Math.max(0, ...counts.values())
}

// Six slots side by side on one lane and five heroes at rank 1. The apprentice owns a made-up synergy with
// the sorcerer that multiplies the team damage by 51 for each owner copy in reach, so a dps team gains by
// every apprentice it adds: without the cap the best team is five apprentices and a sorcerer.
function copiesModel() {
  const gameData = { ...syntheticGameData(PLANT_HEROES, [synergy('apprentice', 1, ['sorcerer'], 'damage_global', 5000)]), synergies: [] }
  const map = laneMap([[8, 1.5], [9, 1.5], [10, 1.5], [11, 1.5], [12, 1.5], [13, 1.5]], [STRAIGHT])
  return context(gameData, map, neutralAccount(gameData, 1, 100), 0)
}
const member = (heroId, slot, style = 'balanced') => ({ heroId, slot, style })

// ---- the table ----

test('the copy cap is a verified table value with IL evidence', () => {
  const cap = AGGREGATION.activation.copyCap
  assert.equal(cap.value, 3)
  assert.equal(cap.status, 'verified')
  // The cards (cp.numCards) bound the copies; the account's own cards are read too (team-card-cap.test.mjs).
  assert.match(cap.rule, /cp.numCards/)
  assert.match(cap.evidence, /cm::bmx IL_0017/)
  for (const ref of Object.values(cap.il)) assert.match(ref, /^[\w.]+::[\w.]+ IL_[0-9A-F]{4}(, [\w.]+::[\w.]+ IL_[0-9A-F]{4})*$/)
  assert.equal(cap.cards.field, 'numCards')
})

// ---- the IL the cap was read from (local dumps; skipped without them) ----

const IL_DIR = path.join(ROOT, 'forensics', 'research', '2026-10-27-team-formulas', 'copy-cap', 'il')
const WRITERS_FILE = path.join(ROOT, 'forensics', 'research', '2026-10-27-team-formulas', 'copy-cap', 'probes', 'numcards-writers.txt')
const LOCAL = skipUnless(fs.existsSync(IL_DIR) && fs.existsSync(WRITERS_FILE), 'requires the local IL dumps of the copy cap in forensics/')

function ilOf(method) {
  const rows = []
  for (const line of fs.readFileSync(path.join(IL_DIR, `${method.replace('::', '__')}.il.txt`), 'utf8').split(/\r?\n/)) {
    const match = /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)
    if (match) rows.push({ off: match[1], op: match[2], arg: match[3] ?? '' })
  }
  return rows
}
function at(ref) {
  const [method, off] = ref.split(' IL_')
  const rows = ilOf(method)
  const i = rows.findIndex((row) => row.off === off)
  assert.ok(i >= 0, `${ref}: no such instruction`)
  return { rows, i }
}

test('the IL: copies placed against cards, the build button, the maxed cover, the card buy and the reward gates', LOCAL, () => {
  assert.equal(fs.readFileSync(path.join(IL_DIR, 'BUILD'), 'utf8').trim(), AGGREGATION.buildGuid)
  const { il } = AGGREGATION.activation.copyCap
  // cards − cq::bnq(heroId) into local 0
  const placed = at(il.copiesPlaced)
  assert.match(placed.rows[placed.i].arg, /cq::bnq\(HeroId\)$/)
  assert.ok(placed.rows.slice(0, placed.i).some((row) => row.op === 'ldfld' && row.arg.endsWith('cp::numCards')), 'the cards are read first')
  assert.deepEqual(placed.rows.slice(placed.i + 1, placed.i + 3).map((row) => row.op), ['sub', 'stloc.0'])
  // local 0 > 0 (and a slot selected) → the build button
  const gate = at(il.buildGate)
  assert.deepEqual(gate.rows.slice(gate.i - 7, gate.i).map((row) => row.op), ['ldloc.0', 'ldc.i4.0', 'cgt', 'ldc.i4.0', 'ceq', 'ldloc.1', 'or'])
  const target = gate.rows.findIndex((row) => row.off === gate.rows[gate.i].arg.replace('IL_', ''))
  assert.ok(gate.rows[target + 1].arg.endsWith('cm::buildButton'), 'the branch shows the build button')
  // 3 cards: coverMax
  const maxed = at(il.maxedCover)
  assert.equal(maxed.rows[maxed.i].op, 'ldc.i4.3')
  assert.ok(maxed.rows[maxed.i - 1].arg.endsWith('cm::hhp') && maxed.rows[maxed.i + 3].arg.endsWith('cm::coverMax'))
  // the hero panel offers a card only below 3
  const buy = at(il.cardBuyGate)
  assert.deepEqual([buy.rows[buy.i - 1].op, buy.rows[buy.i].op, buy.rows[buy.i + 1].op], ['ldloc.1', 'ldc.i4.3', 'bge'])
  assert.ok(buy.rows[buy.i + 3].arg.endsWith('cx::unlockButton'))
  const bought = at(il.cardBuy)
  assert.deepEqual(bought.rows.slice(bought.i - 3, bought.i + 1).map((row) => row.op), ['ldfld', 'ldc.i4.1', 'add', 'stfld'])
  assert.ok(bought.rows[bought.i].arg.endsWith('cp::numCards'))
  // every reward card only below 3
  for (const ref of il.rewardGates.split(', ')) {
    const reward = at(ref)
    assert.ok(reward.rows[reward.i - 1].arg.endsWith('cp::numCards') && reward.rows[reward.i].op === 'ldc.i4.3' && /^bge/.test(reward.rows[reward.i + 1].op), ref)
  }
  // cq::bnq counts the active heroes of the type
  const count = ilOf('cq::bnq')
  assert.ok(count.some((row) => row.arg.endsWith('cq::listActiveHeroes')) && count.some((row) => row.arg.endsWith('cl::heroId')))
  // the writers of cp::numCards: the gated ones, the save load and clones nothing calls
  const writers = fs.readFileSync(WRITERS_FILE, 'utf8').split(/\r?\n/).filter((line) => line && !line.startsWith('#')).map((line) => line.split('\t'))
  const live = writers.filter(([method, , callers]) => Number(callers) > 0 || method.endsWith('::buttonUnlock')).map(([method]) => method).sort()
  assert.deepEqual(live, ['cm::buttonUnlock', 'cp::bni', 'cx::buttonUnlock', 'dz::brd'])
})

// ---- the evaluator ----

test('the evaluator flags a team over the cap: no valid yield, and a factor that says why', () => {
  const ctx = copiesModel()
  const atCap = [member('apprentice', 0), member('apprentice', 1), member('apprentice', 2), member('sorcerer', 3)]
  const over = [...atCap, member('apprentice', 4)]
  const fine = teamResult(atCap, 'dps', ctx, { info: false })
  assert.equal(fine.yield.overCap, undefined)
  assert.ok(fine.yield.valueLog10 > LOG10_ZERO)
  for (const goal of ['dps', 'gold', 'exp', 'energy']) {
    const result = teamResult(over, goal, ctx, { info: false })
    assert.equal(result.yield.valueLog10, LOG10_ZERO, goal)
    assert.equal(result.yield.clears, false, goal)
    assert.deepEqual(result.yield.overCap, ['apprentice'], goal)
    assert.equal(result.kills, null, goal)
  }
  const evaluation = evaluateTeam(over, 'gold', ctx)
  assert.deepEqual(evaluation.factors, [{ id: 'overCap', params: { heroes: 'apprentice', cap: CAP }, impactLog10: 0 }])
  assert.equal(evaluation.yield.valueLog10, LOG10_ZERO)
})

test('the simulation pays a team over the cap nothing for any goal', () => {
  const ctx = copiesModel()
  const over = [member('apprentice', 0), member('apprentice', 1), member('apprentice', 2), member('sorcerer', 3), member('apprentice', 4)]
  const mean = simulateMean(over, ctx, { seeds: [1, 2], waves: 2, dt: 1 / 60 })
  for (const goal of ['dps', 'gold', 'exp', 'energy']) assert.equal(mean.yieldLog10[goal], LOG10_ZERO, goal)
  // The simulation pays its played kills through goalYield, which flags the team before it reads a kill.
  const core = evaluateCore(over, ctx)
  const played = { heroes: core.heroes, aggregates: core.aggregates }
  assert.deepEqual(goalYield('gold', core.heroes, core.aggregates, played, ctx).overCap, ['apprentice'])
  const legal = simulateMean(over.slice(0, 4), ctx, { seeds: [1, 2], waves: 2, dt: 1 / 60 })
  assert.ok(legal.yieldLog10.dps > LOG10_ZERO, 'a team at the cap is paid')
})

// ---- the starts and the goal analysis ----

test('slotGenes keeps the first member of a slot and the first copies up to the cap, and leaves the rest open', () => {
  const space = buildSpace(copiesModel(), false)
  const genes = slotGenes([
    member('apprentice', 0), member('apprentice', 1), member('sorcerer', 1), member('apprentice', 2),
    member('apprentice', 3), member('ranger', 4), member('militia', 9),
  ], space)
  // slot 1 keeps its first member; the fourth apprentice (slot 3), a hero outside the space (slot 4), a slot
  // off the map (9) and slot 5, which no member names, give no gene.
  assert.deepEqual(genes.map((gene) => gene?.heroId ?? null), ['apprentice', 'apprentice', 'apprentice', null, null, null])
  assert.deepEqual(toGenome([member('apprentice', 0)], space).map((gene) => gene.heroId), ['apprentice', 'apprentice', 'apprentice', 'militia', 'militia', 'militia'])
})

test('heroValue adds the gain of the last copy for every empty slot', () => {
  // Every team here clears and earns: the cap team plus three times the last copy's gain (six slots, three copies).
  const ctx = copiesModel()
  const space = buildSpace(ctx, false)
  const scorer = createScorer('dps', ctx, space)
  const full = copiesTeam(space, 'militia', 'balanced')
  const fewer = copiesTeam(space, 'militia', 'balanced', 2)
  assert.equal(heroValue(space, scorer, 'militia', 'balanced'), scorer.objective(full) + 3 * (scorer.score(full) - scorer.score(fewer)))
  // Barren Desert exp at rank 1500, wave 12800: neither two nor three druids clear, and neither earns, so the
  // last copy's gain is the gain of the clear-test margin, the measure the objective ranks them by there.
  const real = realCtx(neutral(1500, 6000, 12800))
  const desert = buildSpace(real, false)
  const exp = createScorer('exp', real, desert)
  const [druids, twoDruids] = [3, 2].map((count) => copiesTeam(desert, 'druid', 'balanced', count))
  for (const genome of [druids, twoDruids]) {
    assert.equal(exp.score(genome), LOG10_ZERO)
    assert.equal(teamResult(membersOf(genome, desert), 'exp', real, { info: false }).yield.clears, false)
  }
  const gain = exp.objective(druids) - exp.objective(twoDruids)
  assert.notEqual(gain, 0)
  assert.equal(heroValue(desert, exp, 'druid', 'balanced'), exp.objective(druids) + 7 * gain)
})

test('heroValue carries no gain across the clear test, from a nil yield, or to or from a team with no valid yield', () => {
  // A scorer stand-in that knows the two teams heroValue reads: three militia (full) and two (fewer), on six slots.
  const space = buildSpace(copiesModel(), false)
  const full = genomeKey(copiesTeam(space, 'militia', 'balanced'))
  const fewer = genomeKey(copiesTeam(space, 'militia', 'balanced', 2))
  const entry = (value, clears, margin = clears ? 1 : -1, valid = true) => {
    const teamYield = { valueLog10: value, clears, clearRatioLog10: margin, ...(valid ? {} : { overflow: ['synergyUltraGoldAmountAll'] }) }
    return { value, clears, valid, objective: objectiveOf(teamYield) }
  }
  const valueOf = (three, two) => {
    const entries = new Map([[full, three], [fewer, two]])
    const scoredOf = (genome) => entries.get(genomeKey(genome))
    return heroValue(space, { scored: scoredOf, objective: (genome) => scoredOf(genome).objective, score: (genome) => scoredOf(genome).value }, 'militia', 'balanced')
  }
  assert.equal(valueOf(entry(5, true), entry(4, true)), 5 + 3 * 1, 'both clear and earn: the yield gain')
  assert.equal(valueOf(entry(1, false, -2), entry(4, false, -3.5)), -2 - NO_CLEAR_OFFSET + 3 * 1.5, 'neither clears: the margin gain')
  assert.equal(valueOf(entry(LOG10_ZERO, true), entry(4, true)), LOG10_ZERO, 'the cap team earns nothing')
  assert.equal(valueOf(entry(4, true), entry(LOG10_ZERO, true)), 4, 'the team of one copy fewer earns nothing')
  assert.equal(valueOf(entry(4, true), entry(3, false, -1)), 4, 'the last copy passes the clear test')
  assert.equal(valueOf(entry(3, false, -1), entry(4, true)), -1 - NO_CLEAR_OFFSET, 'the last copy fails the clear test')
  assert.equal(valueOf(entry(LOG10_ZERO, false, LOG10_ZERO, false), entry(3, false, -1)), INVALID_OBJECTIVE, 'the last copy overflows')
  assert.equal(valueOf(entry(3, false, -1), entry(LOG10_ZERO, false, LOG10_ZERO, false)), -1 - NO_CLEAR_OFFSET, 'the team of one copy fewer overflows')
})

test('the goal analysis ranks heroes whose copies stack, as teams of copies on every slot would', () => {
  // Lava Dungeon gold: crusader, gladiator and sorcerer fall out of the first ten by their cap team alone.
  const ctx = realCtx(neutral(), LAVA)
  const space = buildSpace(ctx, false)
  const scorer = createScorer('gold', ctx, space)
  const base = baseStarts({ goal: 'gold', mapIndex: LAVA, seed: 1, timeBudgetMs: 1e9, ownedOnly: false }, ctx, space, [])
  const { heroes } = analyseGoal('gold', ctx, space, scorer, analysisBase(base, scorer, space))
  for (const heroId of ['rogue', 'sovereign', 'crusader', 'gladiator', 'sorcerer']) assert.ok(heroes.slice(0, 10).includes(heroId), heroId)
})

test('walkStarts fills the open positions of the base starts within the cap, at most 10 evaluations each', () => {
  const ctx = realCtx(neutral())
  const space = buildSpace(ctx, false)
  const scorer = createScorer('exp', ctx, space)
  const base = baseStarts({ goal: 'exp', mapIndex: DESERT, seed: 1, timeBudgetMs: 1e9, ownedOnly: false }, ctx, space, [])
  const open = base.reduce((sum, start) => sum + (start.open?.length ?? 0), 0)
  assert.ok(open > 0, 'the two game teams of nine heroes leave a slot open')
  const analysis = analyseGoal('exp', ctx, space, scorer, analysisBase(base, scorer, space))
  const before = scorer.evaluations()
  const starts = walkStarts(base, space, analysis, scorer)
  assert.ok(scorer.evaluations() - before <= 10 * open, `${scorer.evaluations() - before} evaluations for ${open} open positions`)
  for (const start of starts) assert.ok(mostCopies(start.genome) <= CAP, start.label)
  base.forEach((start, at) => {
    const filled = starts[at]
    assert.equal(filled.label, start.label)
    assert.ok(scorer.objective(filled.genome) >= scorer.objective(start.genome), start.label)
    start.genome.forEach((gene, index) => { if (!(start.open ?? []).includes(index)) assert.deepEqual(filled.genome[index], gene, `${start.label} ${index}`) })
  })
  assert.ok(base.some((start, at) => (start.open ?? []).length > 0 && scorer.objective(starts[at].genome) > scorer.objective(start.genome)), 'a refill finds a better hero')
})

test('when no start passes the farm wave, the goal cores are built from the heroes the analysis ranks best, not from the goal skill heroes', () => {
  // Lava Dungeon gold: at wave 13600 nothing the starts hold passes, so the objective is the clear-test margin
  // and the cores follow the analysis (ranked by it); at wave 5000 they stay the gold skill heroes.
  const coreAt = (wave) => {
    const ctx = realCtx(neutral(3139, 6000, wave), LAVA)
    const space = buildSpace(ctx, false)
    const scorer = createScorer('gold', ctx, space)
    const base = baseStarts({ goal: 'gold', mapIndex: LAVA, seed: 1, timeBudgetMs: 1e9, ownedOnly: false }, ctx, space, [])
    const analysis = analyseGoal('gold', ctx, space, scorer, analysisBase(base, scorer, space))
    const starts = walkStarts(base, space, analysis, scorer)
    const clears = starts.map((start) => teamResult(membersOf(start.genome, space), 'gold', ctx, { info: false }).yield.clears)
    return { analysis, clears, core: starts.find((start) => start.label === 'goal-core').genome[0].heroId }
  }
  const wall = coreAt(13600)
  assert.ok(wall.clears.every((clears) => !clears), 'no start passes wave 13600')
  assert.notEqual(wall.analysis.skillHeroes[0], wall.analysis.heroes[0])
  assert.equal(wall.core, wall.analysis.heroes[0])
  const easy = coreAt(5000)
  assert.ok(easy.clears.some(Boolean), 'starts pass wave 5000')
  assert.equal(easy.core, easy.analysis.skillHeroes[0])
})

// ---- the search ----

/** A Barren Desert team over the cap: six veterans, a ballista, a forester, an archer and a viking. */
const SIX_VETERANS = [
  ...[0, 1, 2, 3, 4, 5].map((slot) => ({ heroId: 'veteran', slot, style: 'tycoon', skillSupport: true })),
  { heroId: 'ballista', slot: 6, style: 'tycoon', skillSupport: true }, { heroId: 'forester', slot: 7, style: 'tycoon', skillSupport: true },
  { heroId: 'archer', slot: 8, style: 'tycoon', skillSupport: true }, { heroId: 'viking', slot: 9, style: 'industrialist' },
]

test('a start with six copies is repaired within the cap, the same way every time', () => {
  const space = buildSpace(realCtx(neutral()), false)
  assert.equal(space.cap, CAP)
  const genome = toGenome(SIX_VETERANS, space)
  assert.equal(mostCopies(genome), CAP)
  // The first three veterans in slot order stay; each excess slot takes the gene the team holds most often
  // among those with room (ties by slot order): the ballista twice, then the forester.
  assert.deepEqual(genome.map((gene) => gene.heroId), ['veteran', 'veteran', 'veteran', 'ballista', 'ballista', 'forester', 'ballista', 'forester', 'archer', 'viking'])
  assert.deepEqual(genome[3], { heroId: 'ballista', style: 'tycoon', skillSupport: true, rangeSlider: 1 })
  assert.deepEqual(toGenome(SIX_VETERANS, space), genome)
  // An empty slot is filled within the cap too: a team that holds three wizards and one more slot.
  const wizards = toGenome([0, 1, 2].map((slot) => member('wizard', slot, 'tycoon')), space)
  assert.equal(mostCopies(wizards), CAP)
  assert.ok(wizards.every((gene) => gene.heroId !== ''), 'with heroes to spare, every slot holds one')
})

test('no move puts a hero over the cap', () => {
  const ctx = copiesModel()
  const space = buildSpace(ctx, false)
  const scorer = createScorer('dps', ctx, space)
  const tables = moveTables(ctx, space, { styles: PLANT_STYLES, heroes: PLANT_HEROES, skillHeroes: [] })
  const atCap = toGenome([member('apprentice', 0), member('apprentice', 1), member('apprentice', 2), member('sorcerer', 3), member('militia', 4), member('scout', 5)], space)
  for (let seed = 1; seed <= 400; seed += 1) {
    const next = propose(atCap, tables, createRng(seed), scorer.use(atCap))
    if (next) assert.ok(mostCopies(next) <= CAP, `seed ${seed}: ${next.map((gene) => gene.heroId).join(' ')}`)
  }
})

test('a completion that would put a fourth copy down hands an earlier copy back in the same move', () => {
  // A made-up synergy of the sorcerer whose 4-hero slot names the sorcerer three more times: with three
  // sorcerers on the team, completing it puts a fourth one down.
  const gameData = { ...syntheticGameData(PLANT_HEROES, [synergy('sorcerer', 15, ['sorcerer', 'sorcerer', 'sorcerer'], 'damage_global', 5000)]), synergies: [] }
  const map = laneMap([[8, 1.5], [9, 1.5], [10, 1.5], [11, 1.5], [12, 1.5], [13, 1.5]], [STRAIGHT])
  const ctx = context(gameData, map, neutralAccount(gameData, 1, 100), 0)
  const space = buildSpace(ctx, false)
  const scorer = createScorer('dps', ctx, space)
  const tables = moveTables(ctx, space, { styles: PLANT_STYLES, heroes: PLANT_HEROES, skillHeroes: [] })
  // Sorcerers on every other slot, so the slot nearest to one holds another hero.
  const genome = toGenome(['sorcerer', 'militia', 'sorcerer', 'scout', 'sorcerer', 'viking'].map((heroId, slot) => member(heroId, slot)), space)
  const use = scorer.use(genome)
  let fourth = 0
  for (let seed = 1; seed <= 60; seed += 1) {
    const raw = completion(genome, tables, createRng(seed), use)
    if (!raw || mostCopies(raw) <= CAP) continue
    fourth += 1
    const added = raw.findIndex((gene, at) => gene.heroId === 'sorcerer' && genome[at].heroId !== 'sorcerer')
    const back = backWithinCap(raw, genome, tables, createRng(seed))
    assert.equal(mostCopies(back), CAP, `seed ${seed}`)
    assert.equal(back[added].heroId, 'sorcerer', 'the copy the completion put down stays')
    assert.equal(back.filter((gene, at) => genome[at].heroId === 'sorcerer' && gene.heroId !== 'sorcerer').length, 1, 'one earlier sorcerer gives way')
  }
  assert.ok(fourth > 0, 'a completion puts a fourth sorcerer down')
  // A move that puts a fourth sorcerer down is kept, with an earlier one handed back: a sorcerer stands where
  // none stood, three in all, and the team is not just the old one rearranged (as a swap would leave it).
  const genesOf = (team) => team.map((gene) => JSON.stringify(gene)).sort().join('|')
  let handedBack = 0
  for (let seed = 1; seed <= 400; seed += 1) {
    const next = propose(genome, tables, createRng(seed), use)
    if (!next) continue
    assert.ok(mostCopies(next) <= CAP, `seed ${seed}: ${next.map((gene) => gene.heroId).join(' ')}`)
    const moved = next.some((gene, at) => gene.heroId === 'sorcerer' && genome[at].heroId !== 'sorcerer')
    if (moved && next.filter((gene) => gene.heroId === 'sorcerer').length === CAP && genesOf(next) !== genesOf(genome)) handedBack += 1
  }
  assert.ok(handedBack > 0, 'a move past the cap is repaired, not dropped')
})

test('a search over a model that rewards copies returns no team over the cap', () => {
  const ctx = copiesModel()
  for (const seed of [1, 2, 3]) {
    const result = searchTeam({ goal: 'dps', mapIndex: 0, seed, timeBudgetMs: 60000, maxEvaluations: 300, ownedOnly: false }, ctx)
    for (const team of [...returned(result), ...result.starts]) assert.ok(mostCopies(team.members) <= CAP, `seed ${seed}: ${team.members.map((m) => m.heroId).join(' ')}`)
    // The cap binds: the best holds as many apprentices as it may, and the sorcerer they need.
    const heroes = result.best.members.map((m) => m.heroId)
    assert.equal(heroes.filter((heroId) => heroId === 'apprentice').length, CAP)
    assert.ok(heroes.includes('sorcerer'))
  }
})

test('the real-data searches score and return teams within the cap only', () => {
  for (const [goal, mapIndex] of [['exp', DESERT], ['gold', LAVA]]) {
    const result = searchTeam({ goal, mapIndex, seed: 7, timeBudgetMs: 120000, maxEvaluations: 120, ownedOnly: false }, realCtx(neutral(), mapIndex))
    for (const team of [...returned(result), ...result.starts]) assert.ok(mostCopies(team.members) <= CAP, `${goal} ${team.members.map((m) => m.heroId).join(' ')}`)
    assert.ok(result.starts.some((start) => start.label === 'goal-core'), 'the goal core is a start')
  }
})

test('a preset with four copies of a hero is marked tooManyCopies at its fourth copy', () => {
  const ctx = copiesModel()
  const four = [member('apprentice', 0), member('sorcerer', 1), member('apprentice', 2), member('apprentice', 3), member('apprentice', 4)]
  const three = four.slice(0, 4)
  const result = searchTeam({ goal: 'dps', mapIndex: 0, seed: 1, timeBudgetMs: 60000, maxEvaluations: 30, ownedOnly: false, extraSeeds: [four, three] }, ctx)
  assert.deepEqual(result.compared[0].invalid, { reason: 'tooManyCopies', member: 4 })
  assert.ok(result.compared[1].evaluation, 'a preset at the cap is compared')
  assert.deepEqual(result.starts.filter((start) => start.source === 'extra').map((start) => start.label), ['extra-2'])
})

test('a start built from an account with too few heroes leaves the rest of the slots empty', () => {
  // Two heroes owned: at most six of the ten slots can be filled within the cap.
  const base = neutral()
  const heroes = Object.fromEntries(Object.entries(base.heroes).map(([heroId, state]) => [heroId, ['veteran', 'viking'].includes(heroId) ? state : { ...state, rank: 0, owned: false }]))
  const ctx = realCtx({ ...base, heroes })
  const space = buildSpace(ctx, true)
  assert.deepEqual([...space.heroes].sort(), ['veteran', 'viking'])
  const genome = toGenome(SIX_VETERANS, space)
  assert.equal(genome.length, 10)
  assert.equal(membersOf(genome, space).length, 2 * CAP)
  assert.equal(mostCopies(genome), CAP)
  const result = searchTeam({ goal: 'exp', mapIndex: DESERT, seed: 3, timeBudgetMs: 60000, maxEvaluations: 60, ownedOnly: true }, ctx)
  for (const team of [...returned(result), ...result.starts]) {
    assert.ok(mostCopies(team.members) <= CAP)
    assert.ok(team.members.length <= 2 * CAP && team.members.length > 0)
  }
})
