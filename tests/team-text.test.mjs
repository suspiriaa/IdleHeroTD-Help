// Text of the team builder's result: the farm wave default, yields as log10 written the way the game
// writes big numbers, the "±" of a simulated yield, the "why" lines of every factor id the evaluator
// gives, the comparison of the player's best preset with the search's pick and the fixed texts of a
// preset that cannot be read. Synthetic names and numbers, so each expectation can be worked out here;
// one test runs the real evaluator so no factor id it gives is left without a text.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'

const text = await loadTsModule('src/components/team/team-text.ts')
const {
  DEFAULT_FARM_WAVE, FARM_WAVE_MAX, PRESET_PROBLEMS, clampFarmWave, clearText, comparedSummary, defaultFarmWave, factorImpactText, savedPresetsState, leftOutLines, noComparedPresetKey, farBelowPick, FAR_BELOW_LOG10,
  doneText, factorText, formatYieldLog10, moreText, partialText, shownFactors, noRecommendationText, pickWinner, presetLabel, presetProblemText, spreadText, verdictText,
  NOISE_FLOOR_LOG10, compareClearFlags, noiseBandLog10, saveWaveFor,
  yieldUnit,
} = text
const { LOG10_ZERO } = await loadTsModule('src/lib/team-eval/log10.ts')
const { MESSAGE_KEYS, t } = await loadTsModule('src/i18n.ts')

const LANGS = ['tr', 'en']

/** Names of a made-up game: two heroes, one synergy and the effect it gives. */
const NAMES = {
  hero: (heroId) => ({ archer: 'Archer', druid: 'Druid' })[heroId] ?? null,
  synergyOwner: (synergyId) => (synergyId === 'archer:5:expSuperAmount_global' ? 'archer' : null),
  effect: (effectName) => (effectName === 'expSuperAmount_global' ? { label: 'Exp Super Amount (global)', token: 'expSuperAmount', tag: 'exp' } : null),
}

const score = (runs, low, high) => ({ yieldLog10: (low + high) / 2, rangeLog10: [low, high], runs, waves: 40 })

// ---- Farm wave ----

test('the farm wave defaults to the wave of the saved run, else 1000', () => {
  assert.equal(DEFAULT_FARM_WAVE, 1000)
  assert.equal(defaultFarmWave(null), 1000)
  assert.equal(defaultFarmWave(4321), 4321)
  // A save whose run has not started is on its first wave.
  assert.equal(defaultFarmWave(0), 1)
})

test('with a save loaded and "With my account" off, the farm wave starts at 1000; on, at the wave of the saved run', () => {
  assert.equal(saveWaveFor(12345, true), 12345)
  assert.equal(saveWaveFor(12345, false), null, 'a new account cannot reach the wave of the save')
  assert.equal(saveWaveFor(null, true), null)
  assert.equal(defaultFarmWave(saveWaveFor(12345, false)), 1000)
  assert.equal(defaultFarmWave(saveWaveFor(12345, true)), 12345)
})

test('a typed farm wave becomes a whole wave from 1 to the input limit', () => {
  assert.equal(clampFarmWave(0), 1)
  assert.equal(clampFarmWave(-40), 1)
  assert.equal(clampFarmWave(12.6), 13)
  assert.equal(clampFarmWave(2500), 2500)
  assert.equal(clampFarmWave(FARM_WAVE_MAX * 10), FARM_WAVE_MAX)
})

// ---- Numbers ----

test('a yield in log10 is written the way the game writes big numbers', () => {
  assert.equal(formatYieldLog10(Math.log10(1234567), 'tr'), '1,2e6')
  assert.equal(formatYieldLog10(Math.log10(1234567), 'en'), '1.2e6')
  assert.equal(formatYieldLog10(152.93, 'en'), '8.5e152')
  // The mantissa rounds up into the next power of ten.
  assert.equal(formatYieldLog10(Math.log10(9.96e6), 'en'), '1.0e7')
  assert.equal(formatYieldLog10(Math.log10(123456), 'tr'), '123.456')
  assert.equal(formatYieldLog10(Math.log10(123456), 'en'), '123,456')
})

test('a small yield keeps three significant digits, and a nil yield is 0', () => {
  assert.equal(formatYieldLog10(Math.log10(3.456), 'en'), '3.46')
  assert.equal(formatYieldLog10(Math.log10(3.456), 'tr'), '3,46')
  assert.equal(formatYieldLog10(Math.log10(45.67), 'en'), '45.7')
  assert.equal(formatYieldLog10(Math.log10(0.5), 'en'), '0.5')
  assert.equal(formatYieldLog10(Math.log10(1.5e-7), 'en'), '1.5e-7')
  assert.equal(formatYieldLog10(LOG10_ZERO, 'en'), '0')
  assert.equal(formatYieldLog10(-Infinity, 'tr'), '0')
  assert.equal(formatYieldLog10(Number.NaN, 'en'), '—')
  assert.equal(formatYieldLog10(Infinity, 'en'), '—')
})

test('the spread of the runs is a short ±, and there is none when no run was played', () => {
  assert.equal(spreadText(score(0, 6, 6), 'en'), '')
  assert.equal(spreadText(score(0, 6, 6), 'tr'), '')
  // Highest over lowest is 10^0.1, so half of it either side is 10^0.05 ≈ 1.122.
  assert.equal(spreadText(score(12, 6, 6.1), 'en'), '±12%')
  assert.equal(spreadText(score(12, 6, 6.1), 'tr'), '±%12')
  assert.equal(spreadText(score(12, 6, 6.005), 'en'), '±0.6%')
  assert.equal(spreadText(score(12, 6, 6.005), 'tr'), '±%0,6')
  assert.equal(spreadText(score(12, 6, 6), 'en'), '±0%')
  // Runs that all yield nothing have no spread to show.
  assert.equal(spreadText(score(12, LOG10_ZERO, LOG10_ZERO), 'en'), '')
})

test('a spread past double either side is the range of the runs, never a long decimal', () => {
  assert.equal(spreadText(score(12, 6, 7), 'en'), '1.0e6–1.0e7')
  assert.equal(spreadText(score(12, 3, 4), 'tr'), '1.000–10.000')
  assert.equal(spreadText(score(12, LOG10_ZERO, 4), 'en'), '0–10,000')
})

test('the factor of a yield over the yield without one input', () => {
  assert.equal(factorImpactText(Math.log10(2.345), 'en'), '×2.35')
  assert.equal(factorImpactText(Math.log10(2.345), 'tr'), '×2,35')
  assert.equal(factorImpactText(0, 'en'), '×1')
  assert.equal(factorImpactText(Math.log10(0.8), 'en'), '×0.8')
  assert.equal(factorImpactText(5, 'en'), '×100,000')
  assert.equal(factorImpactText(7, 'en'), '×1.0e7')
})

// ---- Yield card ----

test('the no-recommendation line of the farm wave is fixed in both languages', () => {
  assert.equal(noRecommendationText('noClear', 'tr'), 'Bu dalgaya ulaşan takım yok')
  assert.equal(noRecommendationText('noClear', 'en'), 'No team reaches this wave')
})

test('every goal has a unit in both languages, and the clear line names the wave', () => {
  for (const goal of ['dps', 'gold', 'energy', 'exp']) {
    for (const lang of LANGS) assert.ok(yieldUnit(goal, lang).trim().length > 0, `${lang}:${goal}`)
    assert.notEqual(yieldUnit(goal, 'tr'), yieldUnit(goal, 'en'))
  }
  assert.equal(clearText(true, 5000, 'en'), 'Clears wave 5,000')
  assert.equal(clearText(false, 5000, 'en'), 'Does not clear wave 5,000')
  assert.equal(clearText(true, 5000, 'tr'), '5.000. dalgayı geçer')
  assert.equal(clearText(false, 5000, 'tr'), '5.000. dalgayı geçemez')
})

// ---- Factors ----

test('a skill factor names the hero and its aura or marks, with the copies in words', () => {
  const mark = { id: 'skill:archer', params: { heroId: 'archer', kind: 'mark', value: 3, uptime: 0.5, copies: 4 }, impactLog10: 0.3 }
  // The copies are words, not a second × right before the impact chip.
  assert.equal(factorText(mark, NAMES, 'en'), "Archer's marks (4 copies)")
  assert.equal(factorText(mark, NAMES, 'tr'), 'Archer işaretleri (4 kopya)')
  const aura = { id: 'skill:druid', params: { heroId: 'druid', kind: 'aura', value: 2, uptime: 1, copies: 1 }, impactLog10: 0.1 }
  assert.equal(factorText(aura, NAMES, 'en'), "Druid's aura")
  assert.equal(factorText(aura, NAMES, 'tr'), 'Druid aurası')
})

test('a proc factor names the goal, the chance and the amount', () => {
  const superExp = { id: 'superProc', params: { goal: 'exp', chance: 25, amount: 3, meanMultiplier: 1.5 }, impactLog10: 0.17 }
  assert.equal(factorText(superExp, NAMES, 'en'), 'Super EXP: 25% chance, ×3')
  assert.equal(factorText(superExp, NAMES, 'tr'), 'Süper EXP: %25 şans, ×3')
  const ultraGold = { id: 'ultraProc', params: { goal: 'gold', chance: 2.5, amount: 12.5, meanMultiplier: 1.2 }, impactLog10: 0.08 }
  assert.equal(factorText(ultraGold, NAMES, 'en'), 'Ultra Gold: 2.5% chance, ×12.5')
  assert.equal(factorText(ultraGold, NAMES, 'tr'), 'Ultra Altın: %2,5 şans, ×12,5')
  // A large multiplier is written whole, a small one with two decimals.
  const large = { id: 'ultraProc', params: { goal: 'exp', chance: 63.04, amount: 10238.66, meanMultiplier: 6451 }, impactLog10: 3.8 }
  assert.equal(factorText(large, NAMES, 'en'), 'Ultra EXP: 63% chance, ×10,239')
  const small = { id: 'superProc', params: { goal: 'energy', chance: 0.25, amount: 1.255, meanMultiplier: 1 }, impactLog10: 0.01 }
  assert.equal(factorText(small, NAMES, 'en'), 'Super Energy: 0.3% chance, ×1.26')
})

test('a style factor names the style and the heroes it is on', () => {
  const many = { id: 'style:tycoon', params: { style: 'tycoon', count: 3 }, impactLog10: 0.2 }
  assert.equal(factorText(many, NAMES, 'en'), 'Tycoon style on 3 heroes')
  assert.equal(factorText(many, NAMES, 'tr'), "3 hero'da Tycoon stili")
  const one = { id: 'style:grandArcanist', params: { style: 'grandArcanist', count: 1 }, impactLog10: 0.2 }
  assert.equal(factorText(one, NAMES, 'en'), 'Grand Arcanist style on 1 hero')
  const copies = { id: 'style:tycoon', params: { style: 'tycoon', count: 4, heroId: 'archer' }, impactLog10: 0.2 }
  assert.equal(factorText(copies, NAMES, 'en'), 'Tycoon style on Archer (4 copies)')
  assert.equal(factorText(copies, NAMES, 'tr'), 'Archer (4 kopya): Tycoon stili')
})

test('a synergy factor names the owner, the amount and the effect, with the owner copies', () => {
  const synergy = {
    id: 'synergy:archer:5:expSuperAmount_global',
    params: { synergyId: 'archer:5:expSuperAmount_global', effectName: 'expSuperAmount_global', amount: 25, count: 2 },
    impactLog10: 0.4,
  }
  assert.equal(factorText(synergy, NAMES, 'en'), "Archer's synergy: +25% Exp Super Amount (2 copies)")
  assert.equal(factorText(synergy, NAMES, 'tr'), 'Archer sinerjisi: +25% EXP Süper (2 kopya)')
  const single = { ...synergy, params: { ...synergy.params, count: 1 } }
  assert.equal(factorText(single, NAMES, 'en'), "Archer's synergy: +25% Exp Super Amount")
})

test('the overflow factor and an unknown id get fixed texts, never the raw id', () => {
  const overflow = { id: 'overflow', params: { fields: 'synergyDamageAll' }, impactLog10: 0 }
  assert.equal(factorText(overflow, NAMES, 'en'), "Values past the game's limits")
  assert.equal(factorText(overflow, NAMES, 'tr'), 'Değerler oyunun sınırını aşıyor')
  // A team over the copy cap names the heroes and the cap.
  const overCap = { id: 'overCap', params: { heroes: 'archer druid', cap: 3 }, impactLog10: 0 }
  assert.equal(factorText(overCap, NAMES, 'en'), 'More than 3 copies of Archer, Druid: the game does not allow this team')
  assert.equal(factorText(overCap, NAMES, 'tr'), 'Archer, Druid için 3 kopyadan fazlası: oyun bu takıma izin vermez')
  for (const odd of [
    { id: 'mystery:1', params: {}, impactLog10: 0.1 },
    { id: 'superProc', params: { goal: 'mystery', chance: 1, amount: 2 }, impactLog10: 0.1 },
    { id: 'synergy:nosuch:1:x', params: { synergyId: 'nosuch:1:x', effectName: 'mysteryEffect', amount: 1, count: 1 }, impactLog10: 0.1 },
  ]) {
    for (const lang of LANGS) {
      const line = factorText(odd, NAMES, lang)
      assert.ok(line.length > 0)
      assert.ok(!/mystery|nosuch/.test(line), `${lang}: ${line}`)
    }
  }
  assert.equal(factorText({ id: 'mystery:1', params: {}, impactLog10: 0.1 }, NAMES, 'en'), 'Another factor')
  assert.equal(factorText({ id: 'mystery:1', params: {}, impactLog10: 0.1 }, NAMES, 'tr'), 'Başka bir etken')
})

test('a factor of a hero the names do not know falls back to the hero id', () => {
  const mark = { id: 'skill:samurai', params: { heroId: 'samurai', kind: 'mark', value: 1, uptime: 1, copies: 1 }, impactLog10: 0.3 }
  assert.equal(factorText(mark, NAMES, 'en'), "samurai's marks")
})

test('a factor whose factor rounds to ×1 is no reason and is not shown', () => {
  const factor = (id, impactLog10) => ({ id, params: {}, impactLog10 })
  const factors = [factor('a', 0.3), factor('b', -0.05), factor('c', 0), factor('d', Math.log10(1.004)), factor('e', Math.log10(1.006))]
  assert.deepEqual(shownFactors(factors).map((entry) => entry.id), ['a', 'b', 'e'])
  assert.equal(factorImpactText(Math.log10(1.004), 'en'), '×1', 'what is left out would read ×1')
  // The overflow line has no impact by construction, and it is a warning: it stays.
  assert.deepEqual(shownFactors([factor('overflow', 0)]).map((entry) => entry.id), ['overflow'])
  assert.deepEqual(shownFactors([factor('overCap', 0)]).map((entry) => entry.id), ['overCap'])
})

test('up to 5 factors that move the yield are shown; when only 2 do, only those 2', () => {
  const factor = (id, impactLog10) => ({ id, params: {}, impactLog10 })
  assert.deepEqual(shownFactors([factor('a', 0.4), factor('b', 0.2), factor('c', 0)]).map((entry) => entry.id), ['a', 'b'])
  const six = ['a', 'b', 'c', 'd', 'e', 'f'].map((id, at) => factor(id, 1 - at / 10))
  assert.deepEqual(shownFactors(six).map((entry) => entry.id), ['a', 'b', 'c', 'd', 'e'])
})

// ---- Search status ----

test('the partial note gives how many searches could not finish', () => {
  assert.equal(partialText(3, 4, 'en'), '3 of 4 searches could not finish; the result comes from the others.')
  assert.equal(partialText(3, 4, 'tr'), '4 aramanın 3 tanesi tamamlanamadı; sonuç diğerlerinden.')
  assert.equal(partialText(1, 2, 'en'), '1 of 2 searches could not finish; the result comes from the others.')
})

test('a finished search is announced once with its yield, or with the no-team line', () => {
  assert.equal(doneText({ noRecommendation: false, yieldLog10: Math.log10(2.3e20), goal: 'exp' }, 'en'), 'Search done: 2.3e20 EXP per new wave')
  assert.equal(doneText({ noRecommendation: false, yieldLog10: Math.log10(2.3e20), goal: 'exp' }, 'tr'), 'Arama bitti: 2,3e20 yeni dalga başına EXP')
  assert.equal(doneText({ noRecommendation: true, yieldLog10: 0, goal: 'gold' }, 'tr'), 'Arama bitti: Bu dalgaya ulaşan takım yok')
  assert.equal(doneText({ noRecommendation: true, reason: 'noHeroes', yieldLog10: 0, goal: 'gold' }, 'en'), 'Search done: You own no hero yet, so there is no team to recommend.')
})

// ---- Comparison ----

const compared = (label, sim, stage2 = false) => ({
  label, evaluation: { yield: { valueLog10: sim } }, stage1: score(4, sim, sim), simYieldLog10: sim, simSpreadLog10: 0,
  ...(stage2 ? { stage2: score(8, sim, sim) } : {}),
})
const invalid = (label, reason, member = 0) => ({ label, invalid: { reason, member } })

test('the compared preset is the one the search played in stage 2; unreadable presets are listed apart', () => {
  const summary = comparedSummary([compared('Preset 1', 5), invalid('Preset 2', 'duplicateSlot', 3), compared('Preset 4', 6.2, true), compared('Preset 7', 6.5)])
  assert.equal(summary.best.label, 'Preset 4')
  assert.equal(summary.readable, 3)
  assert.deepEqual(summary.invalid.map((entry) => entry.label), ['Preset 2'])
  assert.equal(summary.allInvalid, false)
})

test('every preset unreadable, and no preset at all, are told apart', () => {
  const bad = comparedSummary([invalid('Preset 1', 'notATeam', null), invalid('Preset 2', 'unknownHero')])
  assert.equal(bad.best, null)
  assert.equal(bad.readable, 0)
  assert.equal(bad.allInvalid, true)
  const none = comparedSummary([])
  assert.equal(none.best, null)
  assert.equal(none.allInvalid, false)
})

test('the winner of the comparison is plain: the preset when it scores higher', () => {
  assert.equal(pickWinner(6.0, 6.1), 'preset')
  assert.equal(pickWinner(6.1, 6.0), 'ours')
  assert.equal(pickWinner(6.1, 6.1), 'equal')
})

test('a gap below the noise band is about the same: at least 0.05 log10, or half the wider spread of the two rows', () => {
  assert.equal(NOISE_FLOOR_LOG10, 0.05)
  const row = (spread) => ({ simSpreadLog10: spread })
  assert.equal(noiseBandLog10(row(0), row(0.04)), 0.05)
  assert.equal(noiseBandLog10(row(0.3), row(0.5)), 0.25)
  assert.equal(pickWinner(6.0, 6.0 + 0.0004, 0.05), 'equal', 'a gap of 0.1 % is no winner')
  assert.equal(pickWinner(6.0, 6.049, 0.05), 'equal')
  assert.equal(pickWinner(6.0, 6.051, 0.05), 'preset', 'past the band, the higher one wins')
  assert.equal(pickWinner(6.2, 6.0, 0.25), 'equal', 'a +58 % gap inside runs that spread ±0.25 log10')
  assert.equal(pickWinner(6.3, 6.0, 0.25), 'ours')
})

test('the clear flags show on both rows only when the two teams differ on the farm wave', () => {
  assert.equal(compareClearFlags(true, true), null)
  assert.equal(compareClearFlags(false, false), null)
  assert.deepEqual(compareClearFlags(true, false), { ours: true, preset: false })
  assert.deepEqual(compareClearFlags(false, true), { ours: false, preset: true })
})

test('how much more one team gives: a percentage below double, a factor from double on', () => {
  assert.equal(moreText(Math.log10(1.35), 'exp', 'en'), '35% more EXP')
  assert.equal(moreText(Math.log10(1.35), 'exp', 'tr'), '%35 daha fazla EXP')
  assert.equal(moreText(Math.log10(1.004), 'gold', 'en'), '0.4% more gold')
  assert.equal(moreText(1e-7, 'energy', 'en'), '<0.1% more energy')
  assert.equal(moreText(1e-7, 'energy', 'tr'), "%0,1'den az fazla enerji")
  assert.equal(moreText(Math.log10(3.2), 'dps', 'en'), '3.2× the damage')
  assert.equal(moreText(Math.log10(3.2), 'dps', 'tr'), '3,2 kat hasar')
})

test('a factor has at most two significant figures: the runs move it by about 0.2 log10', () => {
  assert.equal(moreText(Math.log10(4.11), 'exp', 'tr'), '4,1 kat EXP')
  assert.equal(moreText(Math.log10(4.11), 'exp', 'en'), '4.1× the EXP')
  assert.equal(moreText(Math.log10(7.68), 'exp', 'en'), '7.7× the EXP')
  assert.equal(moreText(Math.log10(2), 'gold', 'en'), '2× the gold')
  assert.equal(moreText(Math.log10(12.34), 'gold', 'en'), '12× the gold')
  assert.equal(moreText(Math.log10(45.67), 'energy', 'tr'), '46 kat enerji')
  assert.equal(moreText(Math.log10(1234), 'exp', 'en'), '1,200× the EXP')
  assert.equal(moreText(Math.log10(1234), 'exp', 'tr'), '1.200 kat EXP')
  assert.equal(moreText(12.3, 'dps', 'en'), '2.0e12× the damage')
  assert.equal(verdictText('ours', Math.log10(7.68), 'exp', 'tr'), 'Önerimiz 7,7 kat EXP veriyor.')
})

test('the verdict says plainly when the player preset is better', () => {
  assert.equal(verdictText('preset', Math.log10(1.35), 'exp', 'en'), 'Your preset is better: 35% more EXP. Keep it.')
  assert.equal(verdictText('preset', Math.log10(1.35), 'exp', 'tr'), 'Senin presetin daha iyi: %35 daha fazla EXP. Onu kullan.')
  assert.equal(verdictText('ours', Math.log10(1.35), 'exp', 'en'), 'Our pick gives 35% more EXP.')
  assert.equal(verdictText('ours', Math.log10(1.35), 'exp', 'tr'), 'Önerimiz %35 daha fazla EXP veriyor.')
  assert.equal(verdictText('equal', 0.03, 'exp', 'en'), 'About the same: the gap is within the spread of the runs.')
  assert.equal(verdictText('equal', 0.03, 'exp', 'tr'), 'Aşağı yukarı aynı: fark, koşuların oynaması içinde.')
})

test('no preset saved on the map and presets that could not be read have two texts', () => {
  assert.equal(t('tr', 'compare.presetsUnread'), 'Bu haritanın presetleri okunamadı')
  assert.equal(t('en', 'compare.presetsUnread'), "This map's presets could not be read")
  assert.equal(t('tr', 'compare.noPresets'), 'Bu haritada kayıtlı preset yok')
  assert.equal(t('en', 'compare.noPresets'), 'No preset is saved on this map')
  const seeds = (count, unreadable = []) => ({ seeds: Array(count).fill([]), labels: [], unreadable, otherTargeting: [] })
  assert.equal(savedPresetsState(null), 'unread')
  assert.equal(savedPresetsState(seeds(0)), 'none')
  assert.equal(savedPresetsState(seeds(0, [invalid('Preset 2', 'unknownHero')])), 'some', 'presets that could not be read one by one are listed, not called absent')
  assert.equal(savedPresetsState(seeds(2)), 'some')
})

test("presets the save could not read are listed with the search's, in preset order", () => {
  const summary = comparedSummary([compared('Preset 1', 5), invalid('Preset 9', 'duplicateSlot', 3)], [invalid('Preset 10', 'memberShape', 0), invalid('Preset 2', 'unknownHero', 1)])
  assert.deepEqual(summary.invalid.map((entry) => entry.label), ['Preset 2', 'Preset 9', 'Preset 10'])
  assert.equal(summary.readable, 1)
  assert.equal(summary.allInvalid, false)
  const allBad = comparedSummary([], [invalid('Preset 1', 'unknownStyle')])
  assert.equal(allBad.allInvalid, true)
  assert.equal(allBad.best, null)
})

test('a preset with a targeting setting the calculation leaves out is never the one compared, however high it scores', () => {
  const flagged = (label, sim) => ({ ...compared(label, sim), otherTargeting: true })
  const summary = comparedSummary([flagged('Preset 1', 9), compared('Preset 2', 5, true), invalid('Preset 3', 'unknownHero'), flagged('Preset 4', 8), compared('Preset 6', 4)])
  assert.equal(summary.best.label, 'Preset 2')
  assert.equal(summary.readable, 2, 'only the presets the calculation covers are counted as compared')
  assert.deepEqual(summary.otherTargeting, ['Preset 1', 'Preset 4'])
  assert.equal(summary.allInvalid, false)
})

test('when every readable preset uses such a setting, no preset is compared and the card says why', () => {
  const summary = comparedSummary([{ ...compared('Preset 5', 44), otherTargeting: true }], [invalid('Preset 2', 'memberShape', 0)])
  assert.equal(summary.best, null)
  assert.equal(summary.readable, 0)
  assert.equal(summary.allInvalid, false, 'a preset was read: it is not called unreadable')
  assert.equal(noComparedPresetKey(summary), 'compare.noneModelled')
  assert.equal(t('en', 'compare.noneModelled'), 'None of your presets can be compared: each uses a targeting setting the calculation leaves out, so it cannot give their value.')
  assert.equal(t('tr', 'compare.noneModelled'), 'Presetlerinin hiçbiri karşılaştırılamıyor: hepsi hesabın dışında kalan bir hedefleme ayarı kullanıyor, bu yüzden değerleri hesaplanamıyor.')
  assert.equal(noComparedPresetKey(comparedSummary([invalid('Preset 1', 'notATeam', null)])), 'compare.allInvalid')
  assert.equal(noComparedPresetKey(comparedSummary([])), 'compare.presetsUnread')
})

test('with presets left out for their targeting, a compared preset far below the pick headlines no ratio', () => {
  const flagged = (label, sim) => ({ ...compared(label, sim), otherTargeting: true })
  const withLeftOut = comparedSummary([compared('Preset 9', 27.3, true), flagged('Preset 2', 40), flagged('Preset 3', 41)])
  const side = (simYieldLog10, clears = true) => ({ simYieldLog10, clears })
  assert.equal(FAR_BELOW_LOG10, 2)
  // The report: Snow Fort EXP, 2.0e27 against 6.9e42.
  assert.equal(farBelowPick(withLeftOut, side(42.84), side(27.3)), true)
  assert.equal(farBelowPick(withLeftOut, side(42.84), side(40.85)), false, 'under two orders of magnitude the ratio stands')
  assert.equal(farBelowPick(withLeftOut, side(42.84), side(40.83)), true)
  assert.equal(farBelowPick(withLeftOut, side(42.84), side(42.5, false)), true, 'it does not pass the farm wave while the pick does')
  assert.equal(farBelowPick(withLeftOut, side(42.84, false), side(42.5, false)), false, 'neither passes: the ratio stands')
  assert.equal(farBelowPick(withLeftOut, side(27.3), side(42.84)), false, 'the preset above the pick')
  // No preset left out for its targeting: the weak preset is the player's own best, and the ratio stands.
  assert.equal(farBelowPick(comparedSummary([compared('Preset 9', 27.3, true)]), side(42.84), side(27.3)), false)
  assert.equal(t('en', 'compare.farBelow'), 'Not compared: the presets the calculation can compute are far below our pick, probably set up for another goal, and the others use a targeting setting it leaves out (listed below).')
  assert.equal(t('tr', 'compare.farBelow'), 'Karşılaştırılmadı: hesabın değerlendirebildiği presetlerin önerimizin çok altında, büyük olasılıkla başka bir hedef için kurulmuşlar; diğerleri hesabın dışında kalan bir hedefleme ayarı kullanıyor (aşağıda).')
})

test('the left-out list names unreadable presets and those with an unmodelled targeting setting, in preset order', () => {
  const summary = comparedSummary([compared('Preset 1', 5, true), { ...compared('Preset 10', 9), otherTargeting: true }, invalid('Preset 3', 'duplicateSlot', 2)], [invalid('Preset 2', 'unknownHero', 1)])
  assert.deepEqual(leftOutLines(summary, 'en'), [
    { label: 'Preset 2', text: 'has a hero this site does not know' },
    { label: 'Preset 3', text: 'two heroes stand on one spot' },
    { label: 'Preset 10', text: 'uses a targeting setting the calculation leaves out (no skills, skills on bosses only or focus on bosses), so its value cannot be computed' },
  ])
  assert.deepEqual(leftOutLines(summary, 'tr').at(-1), {
    label: 'Preset 10', text: 'hesabın dışında kalan bir hedefleme ayarı kullanıyor (skill yok, skill yalnız bosslara ya da bosslara odaklan), bu yüzden değeri hesaplanamıyor',
  })
  assert.deepEqual(leftOutLines(comparedSummary([compared('Preset 1', 5, true)]), 'en'), [])
})

test('a preset is labelled by its number in the game, not by its place in the list', () => {
  assert.equal(presetLabel(3), 'Preset 3')
})

test('every preset problem code has its own fixed text in both languages', () => {
  assert.deepEqual([...PRESET_PROBLEMS].sort(), ['duplicateSlot', 'memberShape', 'notATeam', 'overCards', 'slotOffMap', 'tooManyCopies', 'unknownHero', 'unknownStyle'])
  for (const lang of LANGS) {
    const lines = PRESET_PROBLEMS.map((code) => presetProblemText(code, lang))
    assert.equal(new Set(lines).size, lines.length, `${lang}: two codes share a text`)
    for (const line of lines) assert.ok(line.trim().length > 0 && !line.includes('{'))
  }
  for (const code of PRESET_PROBLEMS) assert.notEqual(presetProblemText(code, 'tr'), presetProblemText(code, 'en'))
  assert.equal(presetProblemText('duplicateSlot', 'en'), 'two heroes stand on one spot')
  assert.equal(presetProblemText('duplicateSlot', 'tr'), 'iki hero aynı yerde duruyor')
  assert.equal(presetProblemText('tooManyCopies', 'en'), 'holds more copies of one hero than the game allows')
  assert.equal(presetProblemText('tooManyCopies', 'tr'), 'bir hero için oyunun izin verdiğinden fazla kopya var')
  // A code this site does not know still gets a fixed text, never the code.
  assert.equal(presetProblemText('somethingNew', 'en'), 'could not be read')
  assert.equal(presetProblemText('somethingNew', 'tr'), 'okunamadı')
})

// ---- Real factors ----

test('every factor the evaluator gives for a real team has a text of its own kind', async () => {
  const { evaluator } = await import('./fixtures/team-eval-fixture.mjs')
  const { neutral, realCtx, SCREENSHOT } = await import('./fixtures/team-search-fixture.mjs')
  const { teamNamesOf } = await loadTsModule('src/components/team/result-view.ts')
  const ctx = realCtx(neutral())
  const names = teamNamesOf(ctx.gameData)
  const seen = new Set()
  for (const goal of ['exp', 'gold', 'energy', 'dps']) {
    const { factors } = evaluator.evaluateTeam(SCREENSHOT, goal, ctx)
    assert.ok(factors.length >= 3, `${goal}: ${factors.length} factors`)
    for (const factor of factors) {
      seen.add(factor.id.split(':')[0])
      for (const lang of LANGS) {
        const line = factorText(factor, names, lang)
        assert.notEqual(line, factorText({ id: 'mystery', params: {}, impactLog10: 0 }, names, lang), `${goal} ${factor.id} has no text`)
        assert.ok(!line.includes('{') && !/undefined|NaN/.test(line), `${lang}: ${line}`)
      }
    }
  }
  assert.ok(seen.size >= 3, [...seen].join(' '))
})
