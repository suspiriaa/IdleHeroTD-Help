// Display text of the upgrade guide: names of upgrades, trees, currencies, items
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
  BUY_ROWS_SHOWN, SAVE_COMMAND, assumptionText, bottleneckText, currencyName,
  damageText, formatAmountLog10, formatCount, formatFactorLog10, goalCoverage, goalStatus, goalText, outOfScopeLines,
  heroClassName, levelsText, loadErrorKey, missingFieldsOf, missingFieldsText, notModelledText, reachText, splitRows, treeName,
  treeOf, upgradeName, wavesText,
} = text
const versionText = await loadTsModule('src/components/advisor/version-text.ts')
const { t } = await loadTsModule('src/i18n.ts')

const model = JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'upgrade-model.json'), 'utf8'))
const LANGS = ['tr', 'en']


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

test('every not-modelled entry and assumption id the page shows has a text in both languages', () => {
  for (const entry of model.notModelled) assert.ok(named(notModelledText, entry), entry)
  const assumptions = ['damageLimitedAtBest', 'expectedSkip', 'rateOnlyForEnergy', 'noRates', 'rateOnlyFor:energy,gems']
  for (const id of assumptions) assert.ok(named(assumptionText, id), id)
  assert.equal(assumptionText('damageLimitedAtBest', 'tr'), 'Hesap, en iyi dalganda hasar sınırında olduğunu varsayar')
  assert.match(assumptionText('rateOnlyFor:energy,gems', 'en'), /Energy, Gems/)
})

test('unknown ids fall back to the raw id, including names of Object.prototype', () => {
  for (const lang of LANGS) {
    assert.equal(upgradeName('newTree.newThing', lang), 'newTree.newThing')
    assert.equal(upgradeName('research.newKind2', lang), 'research.newKind2')
    assert.equal(treeName('toString', lang), 'toString')
    assert.equal(currencyName('constructor', lang), 'constructor')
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

test('buy row text: levels, waves and a gain below one wave', () => {
  assert.equal(levelsText({ fromLevel: 1240, toLevel: 1310 }, 'tr'), 'Lv 1.240 → 1.310')
  assert.equal(wavesText({ waves: 450, lessThanOneWave: false }, 'tr'), '≈ +450 dalga')
  assert.equal(wavesText({ waves: 1, lessThanOneWave: false }, 'en'), '≈ +1 wave')
  assert.equal(wavesText({ waves: 2500, lessThanOneWave: false }, 'en'), '≈ +2,500 waves')
  assert.equal(wavesText({ waves: 0, lessThanOneWave: true }, 'tr'), '<1 dalga')
  assert.equal(wavesText({ waves: 0, lessThanOneWave: true }, 'en'), '<1 wave')
})

test('the damage a row is worth, as a factor; never Infinity or NaN', () => {
  assert.equal(damageText({ damageLog10Equivalent: Math.log10(1.35) }, 'tr'), '×1,35 hasar')
  assert.equal(damageText({ damageLog10Equivalent: 17.7 }, 'en'), '×5.0e17 damage')
  assert.equal(damageText({ damageLog10Equivalent: Number.NaN }, 'en'), '×— damage')
})

test('the upgrades outside the guide\'s scope are listed by tree, in model order, with their names', () => {
  const ids = model.upgrades.filter((upgrade) => JSON.stringify(upgrade.gate.extra ?? null).includes('"outOfScope"')).map((upgrade) => upgrade.id)
  const lines = outOfScopeLines(ids, 'en')
  assert.deepEqual(lines.map((line) => line.tree), ['Research', 'Prestige', 'Weekly', 'Gems'])
  assert.match(lines[0].names, /^Damage 1, /)
  for (const lang of LANGS) {
    for (const line of outOfScopeLines(ids, lang)) assert.ok(!/[a-z]+\.[a-z]/.test(line.names), `${lang}: every upgrade has a name: ${line.names}`)
  }
  assert.deepEqual(outOfScopeLines([], 'tr'), [])
  assert.equal(t('en', 'notModelled.outOfScope'), "Outside this guide's scope (never proposed)")
  assert.equal(t('tr', 'notModelled.outOfScope'), 'Bu rehberin kapsamı dışında (hiç önerilmez)')
})

test('the list shows the first rows and counts the rest', () => {
  const rows = Array.from({ length: 11 }, (_, at) => at)
  assert.equal(BUY_ROWS_SHOWN, 8)
  assert.deepEqual(splitRows(rows, BUY_ROWS_SHOWN), { visible: rows.slice(0, 8), hidden: 3 })
  assert.deepEqual(splitRows(rows.slice(0, 5), BUY_ROWS_SHOWN), { visible: rows.slice(0, 5), hidden: 0 })
})

test('bottleneck text for each card kind', () => {
  const cheapBigBuy = {
    kind: 'cheapBigBuy', upgradeId: 'mastery.enemyHpScaling', fromLevel: 4, toLevel: 9, costLog10: 3, currency: 'masteryPoints', waves: 175,
  }
  const big = bottleneckText(cheapBigBuy, 'tr', 10)
  assert.deepEqual(big, { title: 'Ucuz ve güçlü alım bekliyor', detail: 'Düşman HP ölçeği', waves: '+175 dalga' })
  assert.equal(levelsText(cheapBigBuy, 'en'), 'Lv 4 → 9', 'the card shows the levels of its step')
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

test('the game version line and the banner of a save of another version', () => {
  const { supportedVersionText, versionMismatchText } = versionText
  assert.equal(supportedVersionText('v17.02', 'tr'), 'Oyun sürümü v17.02 için')
  assert.equal(supportedVersionText('v17.02', 'en'), 'For game version v17.02')
  const version = { save: '17.03', supported: 'v17.02', matches: false }
  assert.equal(versionMismatchText(version, 'tr'), "Bu rehber oyunun v17.02 sürümüne göre hazırlandı; senin save'in v17.03. Oyunun o zamandan beri değiştiği yerlerde sayılar sapabilir.")
  assert.equal(versionMismatchText(version, 'en'), 'This guide was built for game version v17.02; your save is v17.03. Where the game changed since, the numbers may be off.')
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
