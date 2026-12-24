// Display text of the upgrade guide: names of upgrades, trees, currencies, ban rule fields, items
// left out of the model and assumptions (TR and EN), and the number and sentence formats the
// screen shows. Real model; made-up numbers.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT } from './helpers/env.mjs'

const text = await loadTsModule('src/components/advisor/advisor-text.ts')
const {
  BUY_ROWS_SHOWN, SAVE_COMMAND, assumptionText, banCapText, banFieldName, banRuleName, bottleneckText, currencyName,
  damageText, formatAmountLog10, formatBanValue, formatCount, formatFactorLog10, goalCoverage, goalStatus, goalText,
  heroClassName, levelsText, loadErrorKey, missingFieldsOf, missingFieldsText, notModelledText, reachText, splitRows, treeName,
  treeOf, upgradeName, warningTitle, wavesText,
} = text
const warningText = await loadTsModule('src/components/advisor/warning-text.ts')

const model = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'upgrade-model.json'), 'utf8'))
const LANGS = ['tr', 'en']

// Every field or derived value a ban rule condition compares.
const leavesOf = (condition) => (condition.all || condition.any
  ? (condition.all ?? condition.any).flatMap(leavesOf)
  : [condition, ...(condition.and ? leavesOf(condition.and) : [])])
const banNames = [...new Set(model.banRules.flatMap((rule) => leavesOf(rule.condition)).map((leaf) => leaf.field ?? leaf.value))]

const named = (fn, id) => LANGS.map((lang) => fn(id, lang)).every((name) => typeof name === 'string' && name.trim() !== '' && name !== id)

test('every model upgrade id has a Turkish and an English name', () => {
  for (const { id } of model.upgrades) assert.ok(named(upgradeName, id), id)
  assert.equal(upgradeName('research.damage1', 'tr'), 'Hasar 1')
  assert.equal(upgradeName('research.damage1', 'en'), 'Damage 1')
  assert.equal(upgradeName('ultimus.enemyHpScaling', 'tr'), 'Düşman HP ölçeği')
  assert.equal(upgradeName('tournament.enemyHpSkip', 'tr'), 'HP atlama şansı')
  assert.equal(upgradeName('weekly.heroLevelCost', 'tr'), 'Hero seviye maliyeti')
  assert.equal(upgradeName('gems.goldProgressive', 'en'), 'Gold Drop (Progressive)')
})

test('every tree and currency of the model has a Turkish and an English name', () => {
  for (const id of Object.keys(model.trees)) assert.ok(named(treeName, id), id)
  for (const id of Object.keys(model.currencies)) assert.ok(named(currencyName, id), id)
  assert.equal(currencyName('gems', 'tr'), 'Gem')
  assert.equal(treeName('weekly', 'tr'), 'Haftalık')
  assert.equal(treeOf('supremeTech.damage3'), 'supremeTech')
})

test('every field and value the ban rules compare has a name; a modelled cell is named after its upgrade', () => {
  for (const name of banNames) {
    for (const lang of LANGS) assert.notEqual(banFieldName(name, lang, model.upgrades), name, `${lang}:${name}`)
  }
  const upgrade = model.upgrades.find((entry) => entry.id === 'research.damage1')
  assert.equal(banFieldName(upgrade.saveField, 'tr', model.upgrades), 'Hasar 1 (Araştırma)')
  assert.equal(banFieldName('statGemsSpent', 'en', model.upgrades), 'Gems spent')
})

test('every not-modelled entry of the model and every assumption id has a text in both languages', () => {
  for (const entry of model.notModelled) assert.ok(named(notModelledText, entry), entry)
  assert.ok(model.notModelled.includes('runtimeHeroStatBanChecks'))
  const assumptions = [
    'damageLimitedAtBest', 'expectedSkip', 'rateOnlyForEnergy', 'noRates', 'overMaxModelledCellsOnly',
    'rateOnlyFor:energy,gems', 'runtimeBanRulesSkipped:Time,GS_Adjusted', 'banRulesWithoutData:OverMax_Spells',
  ]
  for (const id of assumptions) assert.ok(named(assumptionText, id), id)
  assert.equal(assumptionText('damageLimitedAtBest', 'tr'), 'Hesap, en iyi dalganda hasar sınırında olduğunu varsayar')
  assert.match(assumptionText('rateOnlyFor:energy,gems', 'en'), /Energy, Gems/)
})

test('every ban rule id has a short name; lists of rule ids in assumptions show the names, each once', () => {
  for (const { id } of model.banRules) assert.ok(named(banRuleName, id), id)
  assert.equal(banRuleName('GS_Normal', 'tr'), 'Oyun hızı kontrolü')
  assert.equal(banRuleName('OverMax_Spells', 'en'), 'Spell level check')
  assert.equal(banRuleName('NewRule', 'tr'), 'NewRule')
  assert.equal(assumptionText('runtimeBanRulesSkipped:1Rank_99,GS_Adjusted,Time', 'tr'),
    'Yalnızca oyun çalışırken görülen değerlere bakan ban kuralları kontrol edilmedi: Rank kontrolü, Oyun hızı kontrolü')
  assert.match(assumptionText('banRulesWithoutData:OverMax_Spells,NewRule', 'en'), /: Spell level check, NewRule$/)
  for (const lang of LANGS) {
    assert.doesNotMatch(assumptionText('runtimeBanRulesSkipped:1Rank_99,GS_Adjusted,Time', lang), /1Rank_99|GS_Adjusted|: Time/)
  }
})

test('unknown ids fall back to the raw id, including names of Object.prototype', () => {
  for (const lang of LANGS) {
    assert.equal(upgradeName('newTree.newThing', lang), 'newTree.newThing')
    assert.equal(upgradeName('research.newKind2', lang), 'research.newKind2')
    assert.equal(treeName('toString', lang), 'toString')
    assert.equal(currencyName('constructor', lang), 'constructor')
    assert.equal(banFieldName('someNewStat', lang, model.upgrades), 'someNewStat')
    assert.equal(notModelledText('a new system: details', lang), 'a new system: details')
    assert.equal(assumptionText('somethingNew', lang), 'somethingNew')
    assert.equal(assumptionText('somethingNew:a,b', lang), 'somethingNew:a,b')
  }
})

test('hero classes follow the game enum (0 melee, 1 mage, 2 range); an unknown class has no name', () => {
  assert.equal(heroClassName(0, 'en'), 'Melee')
  assert.equal(heroClassName(1, 'tr'), 'Büyücü')
  assert.equal(heroClassName(2, 'en'), 'Ranged')
  assert.equal(heroClassName(7, 'tr'), null)
  assert.equal(heroClassName(-1, 'en'), null)
})

test('amounts never show Infinity or NaN', () => {
  assert.equal(formatAmountLog10(Number.NaN, 'tr'), '—')
  assert.equal(formatAmountLog10(Infinity, 'en'), '—')
  assert.equal(formatAmountLog10(-Infinity, 'en'), '0')
  assert.equal(formatAmountLog10(4, 'tr'), '10.000')
  assert.equal(formatAmountLog10(152.93, 'tr'), '8,5e152')
  assert.equal(formatCount(28834.4, 'tr'), '28.834')
  assert.equal(formatCount(28834, 'en'), '28,834')
  assert.equal(formatCount(Number.NaN, 'en'), '—')
  assert.equal(formatCount(-Infinity, 'tr'), '—')
})

test('factors: two decimals below 10, one below 1000, game notation above; never Infinity or NaN', () => {
  assert.equal(formatFactorLog10(Math.log10(1.35), 'tr'), '1,35')
  assert.equal(formatFactorLog10(Math.log10(2.4), 'en'), '2.4')
  assert.equal(formatFactorLog10(Math.log10(45.67), 'en'), '45.7')
  assert.equal(formatFactorLog10(Math.log10(12345), 'tr'), '12.345')
  assert.equal(formatFactorLog10(12.3, 'en'), '2.0e12')
  assert.equal(formatFactorLog10(0, 'en'), '1')
  for (const bad of [Number.NaN, Infinity, -Infinity]) assert.equal(formatFactorLog10(bad, 'en'), '—')
})

test('ban values: log10 amounts, plain counts, flags and an open limit', () => {
  assert.equal(formatBanValue(Math.log10(5e20), true, 'en'), '5.0e20')
  assert.equal(formatBanValue(4888888, false, 'tr'), '4.888.888')
  assert.equal(formatBanValue(44888, false, 'tr'), '44.888')
  assert.equal(formatBanValue(2e18, false, 'en'), '2.0e18')
  assert.equal(formatBanValue(true, false, 'tr'), 'evet')
  assert.equal(formatBanValue(false, false, 'en'), 'no')
  assert.equal(formatBanValue(Infinity, false, 'en'), '∞')
  assert.equal(formatBanValue(Number.NaN, false, 'en'), '—')
})

test('buy row text: levels, waves, a gain below one wave and the ban cap note', () => {
  assert.equal(levelsText({ fromLevel: 1240, toLevel: 1310 }, 'tr'), 'Lv 1.240 → 1.310')
  assert.equal(wavesText({ waves: 450, lessThanOneWave: false }, 'tr'), '≈ +450 dalga')
  assert.equal(wavesText({ waves: 1, lessThanOneWave: false }, 'en'), '≈ +1 wave')
  assert.equal(wavesText({ waves: 2500, lessThanOneWave: false }, 'en'), '≈ +2,500 waves')
  assert.equal(wavesText({ waves: 0, lessThanOneWave: true }, 'tr'), '<1 dalga')
  assert.equal(wavesText({ waves: 0, lessThanOneWave: true }, 'en'), '<1 wave')
  // banAtLevel is the first banned level, so the note names that level as banned.
  assert.equal(banCapText(2500, 'tr'), 'Oyun Lv 2.500 ve üstünü banlıyor')
  assert.equal(banCapText(2500, 'en'), 'The game bans from level 2,500')
})

test('the damage a row is worth, as a factor; never Infinity or NaN', () => {
  assert.equal(damageText({ damageLog10Equivalent: Math.log10(1.35) }, 'tr'), '×1,35 hasar')
  assert.equal(damageText({ damageLog10Equivalent: 17.7 }, 'en'), '×5.0e17 damage')
  assert.equal(damageText({ damageLog10Equivalent: Number.NaN }, 'en'), '×— damage')
})

test('the list shows the first rows and counts the rest', () => {
  const rows = Array.from({ length: 11 }, (_, at) => at)
  assert.equal(BUY_ROWS_SHOWN, 8)
  assert.deepEqual(splitRows(rows, BUY_ROWS_SHOWN), { visible: rows.slice(0, 8), hidden: 3 })
  assert.deepEqual(splitRows(rows.slice(0, 5), BUY_ROWS_SHOWN), { visible: rows.slice(0, 5), hidden: 0 })
})

test('bottleneck text for each card kind', () => {
  const cheapBigBuy = {
    kind: 'cheapBigBuy', upgradeId: 'mastery.enemyHpScaling', fromLevel: 4, toLevel: 9, costLog10: 3, currency: 'masteryPoints', waves: 175, banAtLevel: 10,
  }
  const big = bottleneckText(cheapBigBuy, 'tr', 10)
  assert.deepEqual(big, { title: 'Ucuz ve güçlü alım bekliyor', detail: 'Düşman HP ölçeği', waves: '+175 dalga' })
  assert.equal(levelsText(cheapBigBuy, 'en'), 'Lv 4 → 9', 'the card shows the levels of its step')
  assert.equal(banCapText(cheapBigBuy.banAtLevel, 'tr'), 'Oyun Lv 10 ve üstünü banlıyor')
  const shield = bottleneckText({ kind: 'shield', heroClassIndex: 1, reductionPct: 50 }, 'tr', 10)
  assert.equal(shield.title, 'Kalkan')
  assert.equal(shield.detail, 'Kalkan Büyücü hasarını %50 azaltıyor')
  const unknownClass = bottleneckText({ kind: 'shield', heroClassIndex: 9, reductionPct: 75 }, 'en', 10)
  assert.equal(unknownClass.detail, 'The shield cuts damage by 75%')
  const damage = bottleneckText({ kind: 'damage', hpFactorNext10: 2.4 }, 'tr', 10)
  assert.deepEqual(damage, { title: 'Hasar yetmiyor', detail: 'Sonraki 10 dalgada düşman HP ×2,4', waves: null })
  assert.equal(bottleneckText({ kind: 'damage', hpFactorNext10: Infinity }, 'en', 10).detail, 'Enemy HP ×— over the next 10 waves')
  assert.equal(bottleneckText({ kind: 'damage', hpFactorNext10: 2 }, 'en', 20).detail, 'Enemy HP ×2 over the next 20 waves', 'the period comes from the caller')
})

test('reach headline, goal line, and what is still missing after the buy lists', () => {
  assert.equal(reachText(33120, 'tr'), 'Bu listenin hepsiyle ≈ dalga 33.120')
  assert.equal(reachText(33120, 'en'), 'With this whole list ≈ wave 33,120')
  const goal = { wave: 30000, damageLog10Needed: Math.log10(2.4), coveredLog10: Math.log10(1.5) }
  assert.equal(goalText(goal, 'tr'), 'Dalga 30.000 · hasar ×2,4 gerekir')
  assert.equal(goalText(goal, 'en'), 'Wave 30,000 · damage ×2.4 needed')
  assert.deepEqual(goalStatus(goal, 'tr'), { covered: false, text: '×1,6 daha gerekir' })
  assert.deepEqual(goalStatus(goal, 'en'), { covered: false, text: '×1.6 more needed' })
  assert.deepEqual(goalStatus({ ...goal, coveredLog10: 17.7 }, 'tr'), { covered: true, text: '✓ karşılanıyor' })
  assert.deepEqual(goalStatus({ ...goal, coveredLog10: goal.damageLog10Needed }, 'en'), { covered: true, text: '✓ covered' })
  assert.deepEqual(goalStatus({ ...goal, coveredLog10: Number.NaN }, 'en'), { covered: false, text: '×— more needed' })
  assert.ok(Math.abs(goalCoverage(goal) - Math.log10(1.5) / Math.log10(2.4)) < 1e-12)
  assert.equal(goalCoverage({ ...goal, coveredLog10: 9 }), 1)
  assert.equal(goalCoverage({ ...goal, coveredLog10: -1 }), 0)
  assert.equal(goalCoverage({ ...goal, damageLog10Needed: 0 }), 1)
  assert.equal(goalCoverage({ ...goal, coveredLog10: Number.NaN }), 0)
})

test('warning titles for each kind the advisor reports; past the limit reads differently from at the limit', () => {
  assert.equal(warningTitle('over', 'tr'), 'Ban sınırı geçilmiş')
  assert.equal(warningTitle('over', 'en'), "Past the game's ban limit")
  assert.equal(warningTitle('near', 'en'), "Close to the game's ban limit")
  assert.equal(warningTitle('atLimit', 'tr'), 'Sınırda')
  assert.equal(warningTitle('planCrosses', 'en'), 'The whole list crosses a ban limit')
  for (const lang of LANGS) assert.notEqual(warningTitle('over', lang), warningTitle('atLimit', lang))
})

const GIFTS_AND_MONEY = [
  { field: 'statDailyGiftsClaimed', op: 'lt', limit: 10, isLog10: false },
  { field: 'statMoneySpent', op: 'lt', limit: 25, isLog10: false },
]
const warning = (fields) => ({
  ruleId: 'X', field: 'statHighestWave', current: 10000, limit: 11999, after: null, kind: 'near', isLog10: false, brackets: [], ...fields,
})

test('a bracket rule shows its brackets in one short line with friendly names', () => {
  const { bracketCondition, bracketText } = warningText
  assert.equal(bracketText(GIFTS_AND_MONEY, 'tr'), 'günlük hediye < 10 ve harcama < 25 iken')
  assert.equal(bracketText(GIFTS_AND_MONEY, 'en'), 'while daily gifts < 10 and money spent < 25')
  assert.equal(bracketText([{ field: 'statHighestWave', op: 'lte', limit: 21000, isLog10: false }], 'en'), 'while best wave ≤ 21,000')
  assert.equal(bracketText([], 'tr'), null)
  assert.equal(bracketCondition([], 'en'), null)
  assert.equal(bracketText([{ field: 'resGold_big', op: 'lt', limit: 150, isLog10: true }], 'en', model.upgrades), 'while gold balance < 1.0e150')
  // Every guard term of the real rules has a short name.
  const guards = model.banRules.flatMap((rule) => leavesOf(rule.condition)).filter((leaf) => typeof leaf.lt === 'number' || typeof leaf.lte === 'number')
  for (const leaf of guards) {
    for (const lang of LANGS) {
      const line = bracketCondition([{ field: leaf.field ?? leaf.value, op: 'lt', limit: 1, isLog10: false }], lang, model.upgrades)
      assert.ok(!line.includes(leaf.field ?? leaf.value), `${lang}: ${leaf.field ?? leaf.value}`)
    }
  }
})

test('a warning shows the value after a day of buy lists when they move it', () => {
  const { warningValuesText } = warningText
  assert.equal(warningValuesText(warning({ current: 8000, limit: 8888 }), 'en'), '8,000 / limit 8,888')
  assert.equal(warningValuesText(warning({ current: 8000, limit: 8888, after: 8886 }), 'en'), "8,000, after a day's lists 8,886 / limit 8,888")
  assert.equal(warningValuesText(warning({ current: 8000, limit: 8888, after: 8886 }), 'tr'), '8.000, bir günlük listelerden sonra 8.886 / sınır 8.888')
  assert.equal(warningValuesText(warning({ current: 8000, limit: 8888, after: 8000 }), 'en'), '8,000 / limit 8,888', 'no move, no after')
})

test('the red line of a list that crosses a rule names the wave and the bracket', () => {
  const { planCrossesText } = warningText
  const crossing = warning({ kind: 'planCrosses', after: 12100, brackets: GIFTS_AND_MONEY })
  assert.equal(planCrossesText(crossing, 'tr'), 'Bir günlük listelerin hepsini alırsan dalga 11.999 sınırını geçersin; oyun günlük hediye < 10 ve harcama < 25 iken bunu banlıyor')
  assert.equal(planCrossesText(crossing, 'en'), 'A day of these lists takes you past wave 11,999; the game bans that while daily gifts < 10 and money spent < 25')
  assert.equal(planCrossesText({ ...crossing, brackets: [] }, 'en'), 'A day of these lists takes you past wave 11,999; the game bans that')
  const energy = warning({ kind: 'planCrosses', field: 'statMostEnergyHeld', limit: 8188188188, after: 1.3e10, brackets: GIFTS_AND_MONEY })
  assert.equal(planCrossesText(energy, 'en', model.upgrades), 'Most energy held can pass 8,188,188,188 within a day; the game bans that while daily gifts < 10 and money spent < 25')
  assert.equal(planCrossesText({ ...energy, brackets: [] }, 'tr', model.upgrades), 'En çok tutulan enerji bir gün içinde 8.188.188.188 sınırını geçebilir; oyun bunu banlıyor')
})

test('spend notes: the room a list leaves, and that other spending counts too', () => {
  const { roomLeftText, spendNoteText } = warningText
  assert.equal(roomLeftText(1, 'gems', 'en'), 'Room left under the limit after this list: 1 (gems)')
  assert.equal(roomLeftText(14887, 'gems', 'tr'), 'Bu listeden sonra sınıra kalan pay: 14.887 (gem)')
  assert.equal(spendNoteText('statGemsSpent', 'tr'), 'Oyundaki diğer gem harcamaları da bu sayıya eklenir')
  assert.equal(spendNoteText('statGemsSpent', 'en'), 'Any other gem spending in the game counts too')
  for (const currency of Object.values(model.currencies).filter((entry) => entry.spentField)) {
    for (const lang of LANGS) assert.ok(spendNoteText(currency.spentField, lang), `${lang}: ${currency.spentField}`)
  }
  assert.equal(spendNoteText('statHighestWave', 'en'), null)
  assert.equal(spendNoteText('toString', 'en'), null)
})

test('the game version line and the banner of a save of another version', () => {
  const { supportedVersionText, versionMismatchText } = warningText
  assert.equal(supportedVersionText('v17.02', 'tr'), 'Oyun sürümü v17.02 için')
  assert.equal(supportedVersionText('v17.02', 'en'), 'For game version v17.02')
  const version = { save: '17.03', supported: 'v17.02', matches: false }
  assert.equal(versionMismatchText(version, 'tr'), "Bu rehber oyunun v17.02 sürümüne göre hazırlandı; senin save'in v17.03. Ban sınırları değişmiş olabilir.")
  assert.equal(versionMismatchText(version, 'en'), 'This guide was built for game version v17.02; your save is v17.03. Ban limits may have changed.')
})

test('a missing-fields load error lists the field names, ten at most, then +N', () => {
  const { SaveFieldError } = text
  const fields = Array.from({ length: 13 }, (_, at) => `field${at + 1}`)
  assert.deepEqual(missingFieldsOf(new SaveFieldError('missing-fields', fields, 'x')), fields)
  assert.deepEqual(missingFieldsOf(new SaveFieldError('bad-shape', ['a'], 'x')), [], 'only missing fields are listed')
  assert.deepEqual(missingFieldsOf(new Error('x')), [])
  assert.equal(missingFieldsText(fields, 'en'), 'Missing: field1, field2, field3, field4, field5, field6, field7, field8, field9, field10 +3')
  assert.equal(missingFieldsText(fields.slice(0, 2), 'tr'), 'Eksik: field1, field2')
  assert.equal(missingFieldsText([], 'en'), null)
})

test('load errors map to a fixed message per decode code; nothing of the input reaches the message', () => {
  const { SaveDecodeError, SaveFieldError, SaveFileTypeError } = text
  for (const code of ['not-base64', 'not-gzip', 'not-json', 'not-idleherotd', 'too-large']) {
    assert.equal(loadErrorKey(new SaveDecodeError(code, `text ${code}`)), `import.error.${code}`)
  }
  assert.equal(loadErrorKey(new SaveFieldError('missing-fields', ['x'], 'x')), 'import.error.fields')
  assert.equal(loadErrorKey(new SaveFileTypeError()), 'import.error.fileType')
  assert.equal(loadErrorKey(new SaveDecodeError('something-new', 'x')), 'import.error.unknown')
  assert.equal(loadErrorKey(Object.assign(new Error('x'), { name: 'SaveFileTypeError' })), 'import.error.unknown', 'a name alone is not trusted')
  assert.equal(loadErrorKey(new TypeError('x')), 'import.error.unknown')
  assert.equal(loadErrorKey('not an error'), 'import.error.unknown')
})

test('the screen switch reads and writes the URL hash; any other hash opens the team builder', async () => {
  const { SCREENS, hashOf, screenFromHash } = await loadTsModule('src/components/screen-hash.ts')
  assert.equal(screenFromHash('#upgrades'), 'upgrades')
  assert.equal(screenFromHash('#upgrades-detail'), 'upgrades', 'the detailed guide is still the guide screen')
  for (const hash of ['#team', '', '#', '#Upgrades', '#upgrades/x', '#upgrades-detail/x', '#upgrades-simple']) assert.equal(screenFromHash(hash), 'team', hash)
  for (const screen of SCREENS) assert.equal(screenFromHash(hashOf(screen)), screen)
})

test('the guide view is kept in the hash: #upgrades is the simple view, #upgrades-detail the detailed one', async () => {
  const { guideHashOf, guideViewFromHash, screenFromHash } = await loadTsModule('src/components/screen-hash.ts')
  assert.equal(guideViewFromHash('#upgrades'), 'simple')
  assert.equal(guideViewFromHash('#upgrades-detail'), 'detail')
  for (const hash of ['', '#', '#team', '#foo', '#Upgrades-detail', '#upgrades-detail/x']) assert.equal(guideViewFromHash(hash), 'simple', hash)
  for (const view of ['simple', 'detail']) {
    assert.equal(guideViewFromHash(guideHashOf(view)), view)
    assert.equal(screenFromHash(guideHashOf(view)), 'upgrades')
  }
  assert.equal(guideHashOf('simple'), '#upgrades')
  assert.equal(guideHashOf('detail'), '#upgrades-detail')
})

test('the command reads only the save value from the registry and copies it; it writes nothing else', () => {
  assert.match(SAVE_COMMAND, /^\$k='HKCU:\\Software\\Swell Games LLC\\IdleHeroTD';/)
  assert.match(SAVE_COMMAND, /-like 'NewUserData_h\*'/)
  assert.match(SAVE_COMMAND, /\|Set-Clipboard$/)
  assert.doesNotMatch(SAVE_COMMAND, /Set-Item|New-Item|Remove-Item|Out-File|Invoke-|\n/)
})
