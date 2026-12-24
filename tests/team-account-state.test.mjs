// The team screen's account step for every state of the shared save: the load hint only without a save, the
// guide's "update the game" message for a save older than the first current version, a short line for a save that
// could not be read, the unreadable-team line for a save whose team part could not be read, else the switch.
import assert from 'node:assert/strict'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'

const { teamSaveStatus, accountNote } = await loadTsModule('src/components/team/account-state.ts')
const { FIRST_CURRENT_VERSION } = await loadTsModule('src/lib/save/account.ts')
const { t } = await loadTsModule('src/i18n.ts')

const LANGS = ['en', 'tr']

test('the save state the team screen needs: none while empty or reading, then old with its version, error or ready', () => {
  assert.deepEqual(teamSaveStatus({ kind: 'empty' }), { kind: 'none' })
  assert.deepEqual(teamSaveStatus({ kind: 'reading' }), { kind: 'none' })
  assert.deepEqual(teamSaveStatus({ kind: 'error', message: 'import.error.decode', missingFields: ['x'] }), { kind: 'error' })
  assert.deepEqual(teamSaveStatus({ kind: 'old', version: '17.04' }), { kind: 'old', version: '17.04' })
  assert.deepEqual(teamSaveStatus({ kind: 'ready', version: '17.1', account: {}, team: null }), { kind: 'ready' })
})

test('the load hint only without a save', () => {
  for (const lang of LANGS) {
    assert.deepEqual(accountNote({ kind: 'none' }, false, lang), { kind: 'loadHint' })
    for (const status of [{ kind: 'old', version: '17.04' }, { kind: 'error' }, { kind: 'ready' }]) {
      assert.notEqual(accountNote(status, false, lang).kind, 'loadHint', `${status.kind} ${lang}`)
    }
  }
})

test('a save older than the first current version gets the guide\'s update message with both versions', () => {
  assert.deepEqual(accountNote({ kind: 'old', version: '17.04' }, false, 'en'), {
    kind: 'old',
    title: 'Update the game and save again',
    detail: `This save is from version 17.04; the guide reads saves of version ${FIRST_CURRENT_VERSION} and later.`,
  })
  for (const lang of LANGS) {
    assert.deepEqual(accountNote({ kind: 'old', version: '17.02' }, false, lang), {
      kind: 'old', title: t(lang, 'import.old'), detail: t(lang, 'import.oldDetail', { version: '17.02', min: FIRST_CURRENT_VERSION }),
    })
  }
})

test('a save that could not be read gets a short line pointing to the guide\'s message, in both languages', () => {
  const en = accountNote({ kind: 'error' }, false, 'en')
  const tr = accountNote({ kind: 'error' }, false, 'tr')
  assert.deepEqual(en, { kind: 'error', text: t('en', 'account.saveError') })
  assert.deepEqual(tr, { kind: 'error', text: t('tr', 'account.saveError') })
  assert.match(en.text, /guide/)
  assert.match(tr.text, /rehber/)
  assert.notEqual(en.text, tr.text)
})

test('a loaded save: the unreadable-team line when its team part could not be read, else the switch', () => {
  for (const lang of LANGS) {
    assert.deepEqual(accountNote({ kind: 'ready' }, false, lang), { kind: 'unreadable', text: t(lang, 'account.unreadable') })
    assert.deepEqual(accountNote({ kind: 'ready' }, true, lang), { kind: 'switch' })
  }
})
