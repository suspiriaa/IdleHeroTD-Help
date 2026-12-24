// The card cap: with the account's own heroes (ownedOnly), a team holds at most as many copies of a hero as
// the player holds its cards (aggregation.json activation.copyCap.cards), and never more than the copy cap.
// The table and its IL evidence; the account reader; the search's space, moves, scorer and result; presets
// past the cards, which are marked overCards; and the neutral account, on which nothing changes.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'
import { context, models, neutralAccount, realGameData, synergy, syntheticGameData, withHero } from './fixtures/team-eval-fixture.mjs'
import { cardsOf, buildSyntheticSave, loadGameData, PREFAB_LIST, UNOWNED_HERO } from './fixtures/team-account-fixture.mjs'
import { DESERT, PLANT_HEROES, PLANT_STYLES, realCtx, returned, search, withoutTimings } from './fixtures/team-search-fixture.mjs'
import { laneMap, STRAIGHT } from './fixtures/team-sim-fixture.mjs'

const { searchTeam } = search
const { deriveTeamFields } = await loadTsModule('src/lib/team-account/fields.ts')
const { readTeamAccount } = await loadTsModule('src/lib/team-account/read.ts')
const { buildSpace, capOf, toGenome } = await loadTsModule('src/lib/team-search/space.ts')
const { moveTables, propose } = await loadTsModule('src/lib/team-search/moves.ts')
const { createScorer } = await loadTsModule('src/lib/team-search/scorer.ts')
const { createRng } = await loadTsModule('src/lib/team-sim/rng.ts')
const { presetProblemText } = await loadTsModule('src/components/team/team-text.ts')

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const AGGREGATION = readJson(path.join(ROOT, 'pipeline', 'team-model', 'aggregation.json'))
const CAP = AGGREGATION.activation.copyCap.value

/** The copies of each hero in a team given as members or genes. */
function copiesOf(team) {
  const counts = new Map()
  for (const { heroId } of team) if (heroId) counts.set(heroId, (counts.get(heroId) ?? 0) + 1)
  return counts
}

/** True when no hero of the team stands on more slots than the account holds its cards. */
const withinCards = (team, account) => [...copiesOf(team)].every(([heroId, count]) => count <= account.heroes[heroId].cards)

// Six slots on one lane and five heroes at rank 1 (team-copy-cap.test.mjs): the apprentice owns a made-up
// synergy with the sorcerer that multiplies the team damage by 51 for each owner copy, so a dps team takes
// as many apprentices as it may.
function copiesModel(cards = {}) {
  const gameData = { ...syntheticGameData(PLANT_HEROES, [synergy('apprentice', 1, ['sorcerer'], 'damage_global', 5000)]), synergies: [] }
  const map = laneMap([[8, 1.5], [9, 1.5], [10, 1.5], [11, 1.5], [12, 1.5], [13, 1.5]], [STRAIGHT])
  const account = Object.entries(cards).reduce((held, [heroId, count]) => withHero(held, heroId, { cards: count }), neutralAccount(gameData, 1, 100))
  return context(gameData, map, account, 0)
}
const member = (heroId, slot, style = 'balanced') => ({ heroId, slot, style })
const request = (extra) => ({ goal: 'dps', mapIndex: 0, seed: 1, timeBudgetMs: 60000, maxEvaluations: 200, ownedOnly: true, ...extra })

// ---- the table ----

test('the cards of a hero are a verified read of the copy cap, with IL evidence, and no longer a gap', () => {
  const { cards } = AGGREGATION.activation.copyCap
  assert.equal(cards.list, PREFAB_LIST)
  assert.equal(cards.field, 'numCards')
  assert.equal(cards.loads, 'cp::numCards')
  assert.equal(cards.status, 'verified')
  for (const ref of Object.values(cards.il)) assert.match(ref, /^[\w.]+::[\w.]+ IL_[0-9A-F]{4}$/)
  assert.ok(!AGGREGATION.notModelled.some((entry) => entry.id === 'cardCount'), 'the card count is modelled')
})

const IL_DIR = path.join(ROOT, 'forensics', 'research', '2026-10-27-team-formulas', 'copy-cap', 'il')
const LOCAL = skipUnless(fs.existsSync(IL_DIR), 'requires the local IL dumps of the copy cap in forensics/')

function rowsOf(method) {
  const rows = []
  for (const line of fs.readFileSync(path.join(IL_DIR, `${method.replace('::', '__')}.il.txt`), 'utf8').split(/\r?\n/)) {
    const match = /^([0-9A-F]{4}): (\S+)(?: (.*))?$/.exec(line)
    if (match) rows.push({ off: match[1], op: match[2], arg: match[3] ?? '' })
  }
  return rows
}
function at(ref) {
  const [method, off] = ref.split(' IL_')
  const rows = rowsOf(method)
  const i = rows.findIndex((row) => row.off === off)
  assert.ok(i >= 0, `${ref}: no such instruction`)
  return { rows, i }
}

test('the IL: the build menu reads the hero data card count, which the save load fills from the saved entry', LOCAL, () => {
  assert.equal(fs.readFileSync(path.join(IL_DIR, 'BUILD'), 'utf8').trim(), AGGREGATION.buildGuid)
  const { il } = AGGREGATION.activation.copyCap.cards
  // the build menu cell reads the hero data's cards, the count it compares with the copies placed (copyCap.il.copiesPlaced)
  const read = at(il.read)
  assert.equal(read.rows[read.i].op, 'ldfld')
  assert.equal(read.rows[read.i].arg, 'System.Int32 cp::numCards')
  assert.ok(read.rows[read.i - 1].arg.endsWith('cl::heroData'), 'the cards of the hero data')
  const placed = at(AGGREGATION.activation.copyCap.il.copiesPlaced)
  assert.ok(il.read.startsWith('cm::bmx ') && placed.i > read.i, 'the copies placed are subtracted from these cards')
  // the save load overwrites the hero data from the saved entry: its numCards fills the field of the same name
  const load = at(il.saveLoad)
  assert.equal(load.rows[load.i].op, 'call')
  assert.match(load.rows[load.i].arg, /JsonUtility::FromJsonOverwrite\(System\.String,System\.Object\)$/)
  assert.deepEqual(load.rows.slice(load.i - 2, load.i).map((row) => row.op), ['ldarg.1', 'ldarg.0'])
})

// ---- the account ----

test('the account reads each hero card count from the field the table names', () => {
  const fields = deriveTeamFields(models)
  assert.equal(fields.hero.cards, AGGREGATION.activation.copyCap.cards.field)
  const gameData = loadGameData()
  const { raw } = buildSyntheticSave(fields)
  const account = readTeamAccount(raw, models, gameData)
  gameData.heroes.forEach((hero, heroId) => assert.equal(account.heroes[hero.id].cards, cardsOf(heroId), hero.id))
  assert.equal(account.heroes[gameData.heroes[UNOWNED_HERO].id].cards, 0)
})

test('a save whose hero entry lacks the card count, or holds a negative one, is an explicit error', () => {
  const fields = deriveTeamFields(models)
  const gameData = loadGameData()
  const { raw } = buildSyntheticSave(fields)
  const edited = (edit) => {
    const entry = JSON.parse(raw[PREFAB_LIST][2])
    edit(entry)
    return { ...raw, [PREFAB_LIST]: raw[PREFAB_LIST].map((text, index) => (index === 2 ? JSON.stringify(entry) : text)) }
  }
  assert.throws(() => readTeamAccount(edited((entry) => { delete entry.numCards }), models, gameData),
    (error) => error.code === 'missing-fields' && error.fields.includes(`${PREFAB_LIST}[].numCards`))
  assert.throws(() => readTeamAccount(edited((entry) => { entry.numCards = -1 }), models, gameData),
    (error) => error.code === 'bad-shape' && error.fields.includes(`${PREFAB_LIST}[2].numCards`))
})

test('the neutral account holds the copy cap of cards of every hero', () => {
  const account = neutralAccount(realGameData, 100, 10)
  for (const hero of Object.values(account.heroes)) assert.equal(hero.cards, CAP, hero.heroId)
})

// ---- the space, the moves and the scorer ----

test('with ownedOnly each hero may stand as often as its cards allow, up to the copy cap; a hero without a card is left out', () => {
  const ctx = copiesModel({ apprentice: 1, viking: 2, sorcerer: 0 })
  const owned = buildSpace(ctx, true)
  assert.deepEqual(owned.heroes, ['militia', 'viking', 'scout', 'apprentice'])
  assert.deepEqual(owned.heroes.map((heroId) => capOf(owned, heroId)), [CAP, 2, CAP, 1])
  assert.equal(capOf(owned, 'sorcerer'), 0)
  // Without ownedOnly the cards bound nothing: every hero keeps the copy cap.
  const all = buildSpace(ctx, false)
  assert.deepEqual(all.heroes, PLANT_HEROES)
  assert.ok(all.heroes.every((heroId) => capOf(all, heroId) === CAP))
})

test('a start is brought within the cards the same way it is brought within the cap', () => {
  const space = buildSpace(copiesModel({ apprentice: 1 }), true)
  const genome = toGenome([member('apprentice', 0), member('apprentice', 1), member('sorcerer', 2), member('apprentice', 3)], space)
  assert.deepEqual(genome.map((gene) => gene.heroId), ['apprentice', 'sorcerer', 'sorcerer', 'sorcerer', 'militia', 'militia'])
})

test('no move puts a hero past its cards', () => {
  const ctx = copiesModel({ apprentice: 1, sorcerer: 2 })
  const space = buildSpace(ctx, true)
  const scorer = createScorer('dps', ctx, space)
  const tables = moveTables(ctx, space, { styles: PLANT_STYLES, heroes: PLANT_HEROES, skillHeroes: [] })
  const start = toGenome([member('apprentice', 0), member('sorcerer', 1), member('sorcerer', 2), member('militia', 3), member('scout', 4), member('viking', 5)], space)
  let moved = 0
  for (let seed = 1; seed <= 400; seed += 1) {
    const next = propose(start, tables, createRng(seed), scorer.use(start))
    if (!next) continue
    moved += 1
    assert.ok(withinCards(next, ctx.account), `seed ${seed}: ${next.map((gene) => gene.heroId).join(' ')}`)
  }
  assert.ok(moved > 100, 'the moves are drawn')
})

test('the scorer refuses a team past a hero cards', () => {
  const ctx = copiesModel({ apprentice: 1 })
  const space = buildSpace(ctx, true)
  const scorer = createScorer('dps', ctx, space)
  // Two apprentices, within the copy cap but past the one card; every other hero at most twice.
  const twice = ['apprentice', 'apprentice', 'militia', 'militia', 'scout', 'scout'].map((heroId) => ({ heroId, style: 'balanced', skillSupport: false, rangeSlider: 1 }))
  assert.throws(() => scorer.scored(twice), RangeError)
})

// ---- the search ----

test('a hero with one card stands once in every team a search with ownedOnly starts from or returns', () => {
  const ctx = copiesModel({ apprentice: 1 })
  for (const seed of [1, 2, 3]) {
    const result = searchTeam(request({ seed }), ctx)
    for (const team of [...returned(result), ...result.starts]) assert.ok(withinCards(team.members, ctx.account), `seed ${seed}: ${team.members.map((m) => m.heroId).join(' ')}`)
    const heroes = result.best.members.map((m) => m.heroId)
    assert.equal(heroes.filter((heroId) => heroId === 'apprentice').length, 1, 'the one card binds')
    assert.ok(heroes.includes('sorcerer'))
  }
  // Without ownedOnly the same account fields the copy cap of apprentices.
  const free = searchTeam(request({ ownedOnly: false }), ctx)
  assert.equal(free.best.members.filter((m) => m.heroId === 'apprentice').length, CAP)
})

test('a hero without a card is never proposed with ownedOnly, though its rank is above 0', () => {
  const ctx = copiesModel({ sorcerer: 0 })
  assert.ok(ctx.account.heroes.sorcerer.rank > 0)
  const result = searchTeam(request(), ctx)
  for (const team of [...returned(result), ...result.starts]) assert.ok(!team.members.some((m) => m.heroId === 'sorcerer'), team.members.map((m) => m.heroId).join(' '))
})

test('a preset with more copies of a hero than its cards is marked overCards at the first copy past them and not compared', () => {
  const ctx = copiesModel({ apprentice: 1 })
  const two = [member('apprentice', 0), member('sorcerer', 1), member('apprentice', 2)]
  const one = two.slice(0, 2)
  const result = searchTeam(request({ maxEvaluations: 30, extraSeeds: [two, one] }), ctx)
  assert.deepEqual(result.compared[0].invalid, { reason: 'overCards', member: 2 })
  assert.ok(result.compared[1].evaluation, 'a preset within the cards is compared')
  assert.deepEqual(result.starts.filter((start) => start.source === 'extra').map((start) => start.label), ['extra-2'])
  // On the copy that passes both, the copy cap is named: a fourth sorcerer of three cards is tooManyCopies.
  const four = [member('sorcerer', 0), member('sorcerer', 1), member('sorcerer', 2), member('sorcerer', 3)]
  assert.deepEqual(searchTeam(request({ maxEvaluations: 30, extraSeeds: [four] }), ctx).compared[0].invalid, { reason: 'tooManyCopies', member: 3 })
  // Without ownedOnly the cards bound nothing: the preset is compared.
  assert.ok(searchTeam(request({ maxEvaluations: 30, ownedOnly: false, extraSeeds: [two] }), ctx).compared[0].evaluation)
})

test('the page names the overCards problem in both languages', () => {
  assert.equal(presetProblemText('overCards', 'en'), 'holds more copies of one hero than you have cards for')
  assert.equal(presetProblemText('overCards', 'tr'), 'bir hero için elindeki karttan fazla kopya var')
})

test('on the neutral account ownedOnly changes nothing: every hero holds the copy cap of cards', () => {
  const ctx = copiesModel()
  for (const seed of [1, 2]) {
    const owned = withoutTimings(searchTeam(request({ seed }), ctx))
    const free = withoutTimings(searchTeam(request({ seed, ownedOnly: false }), ctx))
    assert.deepEqual(owned, free, `seed ${seed}`)
  }
})

// ---- the player's save (local; skipped without it) ----

const SAVE_FILE = path.join(ROOT, 'forensics', 'NewUserData.v17-1.json')
const REAL = skipUnless(fs.existsSync(SAVE_FILE), 'requires forensics/NewUserData.v17-1.json (npm run save:decode)')

test('the player save: every card count is read, and a search keeps every hero within its cards', REAL, () => {
  const raw = readJson(SAVE_FILE)
  const account = readTeamAccount(raw, models, realGameData)
  for (const hero of Object.values(account.heroes)) assert.ok(Number.isInteger(hero.cards) && hero.cards >= 0 && hero.cards <= CAP, hero.heroId)
  // The same save with 1 to 3 cards a hero (by HeroId), so the cards bind where the save's own may not.
  const fewer = { ...raw, [PREFAB_LIST]: raw[PREFAB_LIST].map((text, heroId) => JSON.stringify({ ...JSON.parse(text), numCards: (heroId % 3) + 1 })) }
  const held = readTeamAccount(fewer, models, realGameData)
  const result = searchTeam({ goal: 'exp', mapIndex: DESERT, seed: 5, timeBudgetMs: 1e9, maxEvaluations: 80, ownedOnly: true }, realCtx(held, DESERT))
  for (const team of [...returned(result), ...result.starts]) assert.ok(withinCards(team.members, held), team.members.map((m) => m.heroId).join(' '))
})
