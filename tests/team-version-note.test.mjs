// The team screen's line on a save of another game version than the data: shown only while the search
// runs with the save's account, and decided by the upgrade guide's own version check.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'

const { saveVersionNote } = await loadTsModule('src/components/team/version-note.ts')
const { versionCheck } = await loadTsModule('src/lib/advisor/version.ts')

const DATA = 'v17.02'

test('no line when the save is of the data version, however the versions are written', () => {
  for (const save of ['17.02', 'v17.02', '17.020']) {
    assert.equal(versionCheck(save, DATA).matches, true, save)
    for (const lang of ['en', 'tr']) assert.equal(saveVersionNote(save, true, DATA, lang), null, `${save} ${lang}`)
  }
})

test('a line naming both versions when the save is of another version', () => {
  assert.equal(saveVersionNote('17.04', true, DATA, 'en'), 'The team data is from game version v17.02; your save is v17.04. Where the game changed since, the results may be off.')
  assert.equal(saveVersionNote('17.04', true, DATA, 'tr'), "Takım verisi oyunun v17.02 sürümünden; senin save'in v17.04. Oyunun o zamandan beri değiştiği yerlerde sonuçlar sapabilir.")
  // A save version that is not a version never matches, as in the guide.
  assert.notEqual(saveVersionNote('beta', true, DATA, 'en'), null)
})

test('no line without a save, or with the save account switched off', () => {
  for (const lang of ['en', 'tr']) {
    assert.equal(saveVersionNote(null, true, DATA, lang), null)
    assert.equal(saveVersionNote(null, false, DATA, lang), null)
    assert.equal(saveVersionNote('17.04', false, DATA, lang), null)
  }
})

test('no line when the game data names no version: the note never stops the team screen', () => {
  for (const missing of [undefined, null]) assert.equal(saveVersionNote('17.04', true, missing, 'en'), null)
})
