// The lines of the yield card around the number: why there is no team to recommend (no hero, overflow,
// no damage, or the farm wave not passed), the no-clear line, the pointer from a quick no-clear answer to the
// deep search, the timed boss line outside the yield, and the note that the shield of the farm wave is not
// known and the yields average over every shield.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { evaluator } from './fixtures/team-eval-fixture.mjs'
import { DESERT, neutral, realCtx, SCREENSHOT, search, stepClock } from './fixtures/team-search-fixture.mjs'

const { bossNoteText, deepHintText, noClearText, noRecommendationText, shieldNoteText, yieldUnit } = await loadTsModule('src/components/team/team-text.ts')
const { t } = await loadTsModule('src/i18n.ts')

const LANGS = ['tr', 'en']

test('the no-recommendation line names its cause, in both languages', () => {
  const lines = {
    noHeroes: ['You own no hero yet, so there is no team to recommend.', "Henüz hiç hero'n yok, bu yüzden önerilecek takım yok."],
    overflow: ["Every team found pushes the game's numbers past their limits at this wave.", 'Bulunan her takım bu dalgada oyunun sayı sınırlarını aşıyor.'],
    noYield: ['The heroes are at level 0 or deal no damage, so no team earns anything at this wave.', "Hero'lar 0. seviyede ya da hasar vermiyor, bu yüzden bu dalgada hiçbir takım bir şey kazanmıyor."],
    noClear: ['No team reaches this wave', 'Bu dalgaya ulaşan takım yok'],
  }
  for (const [reason, [en, tr]] of Object.entries(lines)) {
    assert.equal(noRecommendationText(reason, 'en'), en)
    assert.equal(noRecommendationText(reason, 'tr'), tr)
  }
  // A reason this site does not know, or none, gets the farm-wave line.
  assert.equal(noRecommendationText(null, 'en'), 'No team reaches this wave')
  assert.equal(noRecommendationText('somethingNew', 'tr'), 'Bu dalgaya ulaşan takım yok')
})

test('when no team clears the farm wave the card says so, and that the team shown is the one closest to clearing it', () => {
  assert.equal(noClearText(12800, 'en'), 'No team found clears wave 12,800; this is the one that comes closest')
  assert.equal(noClearText(12800, 'tr'), 'Bulunan takımların hiçbiri 12.800. dalgayı geçemiyor; bu, geçmeye en yakın olanı')
})

// The pointer to the deep search: what the card needs to know is the shown result (its search, its flags), the
// settings now on the screen and the search in progress.
const PASSES = { noClear: false, noRecommendation: false, noRecommendationReason: null }
const MISSES = { noClear: true, noRecommendation: false, noRecommendationReason: null }
const NOTHING_REACHES = { noClear: true, noRecommendation: true, noRecommendationReason: 'noClear' }
const hint = (mode, result, lang = 'en', { currentKey = 'a', running = null } = {}) =>
  deepHintText({ shown: { key: 'a', mode, result }, currentKey, running }, lang)

test('a quick answer that does not pass the farm wave points to the deep search by its button label', () => {
  assert.equal(hint('fast', MISSES, 'en'), 'If this wave is near the limit, "Search deeper" often finds a team that clears it.')
  assert.equal(hint('fast', MISSES, 'tr'), 'Bu dalga sınıra yakınsa "Derin ara" çoğu zaman onu geçen bir takım bulur.')
  for (const lang of LANGS) {
    const line = hint('fast', MISSES, lang)
    // The label is the button's own, without its seconds; the line is not a promise.
    const label = t(lang, 'search.deepLabel')
    assert.ok(line.includes(`"${label}"`), `${lang}: names "${label}"`)
    assert.ok(t(lang, 'search.deepButton', { label, seconds: 30 }).startsWith(label), `${lang}: the button carries the same label`)
    assert.ok(!line.includes('{'), `${lang}: no placeholder left`)
    assert.ok(!/\bwill\b|always|kesin|mutlaka/i.test(line), `${lang}: claims nothing`)
  }
})

test('a quick answer that no team reaches the farm wave points to the deep search as well', () => {
  assert.equal(hint('fast', NOTHING_REACHES, 'en'), hint('fast', MISSES, 'en'))
  assert.equal(hint('fast', NOTHING_REACHES, 'tr'), hint('fast', MISSES, 'tr'))
  assert.notEqual(hint('fast', NOTHING_REACHES, 'en'), null)
})

test('a deep answer never shows the line, whether or not it passes', () => {
  for (const lang of LANGS) {
    assert.equal(hint('deep', MISSES, lang), null)
    assert.equal(hint('deep', NOTHING_REACHES, lang), null)
    assert.equal(hint('deep', PASSES, lang), null)
  }
})

test('a quick answer that passes the farm wave still points to the deep search: a short walk can stop far below the best team', () => {
  // On the first screen (Energy, Island Hideout, rank 250) a quick search on a busy machine showed 65 energy
  // per wave where the deep search finds 240-380; the team passed the wave, so no line told the player.
  assert.equal(hint('fast', PASSES, 'en'), 'This is the quick answer. "Search deeper" searches longer and often finds a stronger team.')
  assert.equal(hint('fast', PASSES, 'tr'), 'Bu hızlı cevap. "Derin ara" daha uzun arar ve çoğu zaman daha güçlü bir takım bulur.')
  for (const lang of LANGS) {
    const line = hint('fast', PASSES, lang)
    const label = t(lang, 'search.deepLabel')
    assert.ok(line.includes(`"${label}"`), `${lang}: names "${label}"`)
    assert.ok(!line.includes('{'), `${lang}: no placeholder left`)
    assert.ok(!/\bwill\b|always|kesin|mutlaka/i.test(line), `${lang}: claims nothing`)
    assert.notEqual(line, hint('fast', MISSES, lang), `${lang}: the line for a team that passes is not the one for a team that does not`)
    // The same rules as the no-clear line: hidden while a deep search for these settings runs, and for other settings.
    assert.equal(hint('fast', PASSES, lang, { running: { key: 'a', mode: 'deep' } }), null)
    assert.equal(hint('fast', PASSES, lang, { currentKey: 'b' }), null)
  }
})

test('while a deep search for the same settings runs, the line is hidden; any other search leaves it', () => {
  for (const lang of LANGS) {
    assert.equal(hint('fast', MISSES, lang, { running: { key: 'a', mode: 'deep' } }), null)
    assert.equal(hint('fast', NOTHING_REACHES, lang, { running: { key: 'a', mode: 'deep' } }), null)
  }
  // A deep run for other settings is not the one the button would start for these; a quick run does not either.
  assert.notEqual(hint('fast', MISSES, 'en', { running: { key: 'b', mode: 'deep' } }), null)
  assert.notEqual(hint('fast', MISSES, 'en', { running: { key: 'b', mode: 'fast' } }), null)
})

test('the line belongs to the settings on the screen: a result for other settings shows none', () => {
  assert.equal(hint('fast', MISSES, 'en', { currentKey: 'b' }), null)
  assert.equal(hint('fast', NOTHING_REACHES, 'tr', { currentKey: 'b' }), null)
})

test('a cause the deep search cannot change gets no line, even when the best team does not pass', () => {
  for (const reason of ['noHeroes', 'overflow', 'noYield']) {
    const result = { noClear: true, noRecommendation: true, noRecommendationReason: reason }
    for (const lang of LANGS) assert.equal(hint('fast', result, lang), null, reason)
  }
})

test('EXP is per new wave, as energy is', () => {
  assert.equal(yieldUnit('exp', 'en'), 'EXP per new wave')
  assert.equal(yieldUnit('exp', 'tr'), 'yeni dalga başına EXP')
  assert.equal(yieldUnit('energy', 'en'), 'energy per new wave')
})

test('the timed boss of the goal is one short line outside the yield', () => {
  const exp = { goal: 'exp', info: [{ id: 'leaks', valueLog10: 0 }, { id: 'trainerExp:archer', valueLog10: 3 }, { id: 'boss:expBoss', valueLog10: Math.log10(2.5e9) }] }
  assert.equal(bossNoteText(exp, 'en'), 'Not in the yield: 2.5e9 EXP per trainer kill.')
  assert.equal(bossNoteText(exp, 'tr'), 'Verime dahil değil: trainer öldürmesi başına 2,5e9 EXP.')
  const gold = { goal: 'gold', info: [{ id: 'boss:goldBoss', valueLog10: Math.log10(1234) }] }
  assert.equal(bossNoteText(gold, 'en'), 'Not in the yield: 1,234 gold per gold boss kill.')
  const energy = { goal: 'energy', info: [{ id: 'boss:energyBoss', valueLog10: Math.log10(50) }] }
  assert.equal(bossNoteText(energy, 'tr'), 'Verime dahil değil: enerji boss öldürmesi başına 50 enerji.')
  assert.equal(bossNoteText({ goal: 'dps', info: [{ id: 'leaks', valueLog10: 0 }] }, 'en'), null, 'no boss line, no note')
  assert.equal(bossNoteText({ goal: 'exp', info: [{ id: 'boss:expBoss', valueLog10: -400 }] }, 'en'), null, 'a boss that pays nothing gets no note')
})

test('the shield note is one fixed line in both languages', () => {
  assert.equal(shieldNoteText('en'), 'The enemy shield at this wave is not known: the yield averages over every shield.')
  assert.equal(shieldNoteText('tr'), 'Bu dalgadaki düşman kalkanı bilinmiyor: verim, bütün kalkanların ortalaması.')
  for (const lang of LANGS) assert.ok(!shieldNoteText(lang).includes('{'))
})

test("the evaluator marks a yield whose shield is averaged: above the first shield wave, without the save's pair in that block", () => {
  const averaged = evaluator.evaluateTeam(SCREENSHOT, 'exp', realCtx(neutral()), { factors: false }).yield
  assert.equal(averaged.shieldAveraged, true)
  const early = evaluator.evaluateTeam(SCREENSHOT, 'exp', realCtx(neutral(3139, 6000, 100)), { factors: false }).yield
  assert.equal(early.shieldAveraged, undefined, 'no shield yet at wave 100')
  const known = { ...neutral(), currentWave: 5010, currentShield: { strong: 0, weak: 1 } }
  assert.equal(evaluator.evaluateTeam(SCREENSHOT, 'exp', realCtx(known), { factors: false }).yield.shieldAveraged, undefined, "the save's pair in the same 50-wave block")
  assert.equal(evaluator.evaluateTeam(SCREENSHOT, 'dps', realCtx(neutral()), { factors: false }).yield.shieldAveraged, undefined, 'the dps yield reads no shield')
})

test('the search answers an account that owns no hero with that reason, and names the other causes', () => {
  const base = neutral(250, 2500, 1000)
  const noneOwned = { ...base, source: 'save', heroes: Object.fromEntries(Object.entries(base.heroes).map(([id, hero]) => [id, { ...hero, rank: 0, owned: false }])) }
  const req = { goal: 'exp', mapIndex: DESERT, seed: 7, timeBudgetMs: 5000, ownedOnly: true, maxEvaluations: 20 }
  const empty = search.searchTeam(req, realCtx(noneOwned), { now: stepClock(0.001).now })
  assert.equal(empty.noRecommendation, true)
  assert.equal(empty.noRecommendationReason, 'noHeroes')
  assert.deepEqual(empty.best.members, [])
  assert.deepEqual(empty.compared, [])
  // Every hero at level 0 (the game counts it as level 1), at a wave such heroes cannot reach.
  const levelZero = search.searchTeam({ ...req, ownedOnly: false }, realCtx(neutral(250, 0, 1000)), { now: stepClock(0.001).now })
  assert.deepEqual([levelZero.noRecommendation, levelZero.noRecommendationReason], [true, 'noYield'])
  // A wave far past the wall: the teams deal damage, but nothing earns.
  const wall = search.searchTeam({ ...req, ownedOnly: false }, realCtx(neutral(250, 2500, 1000000)), { now: stepClock(0.001).now })
  assert.deepEqual([wall.noRecommendation, wall.noRecommendationReason, wall.noClear], [true, 'noClear', true])
})
