// Nothing the project publishes speaks of the game's ban checks: no rule, limit, value or code
// reference in the data, the code or the public documents, and no text the page can show. The
// guide simply never proposes the upgrades those checks concern (an outOfScope gate in the model;
// tests/advisor*.test.mjs pin that). The only exception is personal.ts, which names three save
// fields of the account's status so that decoding can drop them for privacy.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT } from './helpers/env.mjs'

/**
 * "ban", "bans", "banned", "banlıyor", "banCap", "BanWarning", "readBanInput", "BAN_RULES", "detector",
 * "dedektör"; not "band", "banner", "bank" or a word that only contains the letters (such as "tabanlı").
 */
const BAN_WORDING = /(?<![A-Za-z])(?:ban|Ban|BAN)(?!d|ner|k)|[a-z0-9]Ban(?!d|ner)|_BAN|[Dd]etector|DETECTOR|[Dd]edektör/
const LANGS = ['tr', 'en']
/** The save fields personal.ts drops (they hold the account's status); named only there. */
const PRIVACY_FIELDS = ['banTriggers', 'banReason', 'successfulServerBan']
const PERSONAL_FILE = 'src/lib/save/personal.ts'
const TEXT_FILE = /\.(?:ts|tsx|mjs|js|json|css|html|md)$/
const DOCUMENTS = ['README.md', 'README.tr.md', 'NOTICE', 'index.html', 'context.md', 'roadmap.md']

const { MESSAGE_KEYS, t } = await loadTsModule('src/i18n.ts')
const names = await loadTsModule('src/components/advisor/advisor-names.ts')

// Every string inside a value: a table of names, a list, a pattern with its names.
function stringsOf(value) {
  if (typeof value === 'string') return [value]
  if (value instanceof RegExp || value === null || typeof value !== 'object') return []
  return Object.values(value).flatMap(stringsOf)
}

function filesUnder(dir) {
  return fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap((entry) => {
    const relative = `${dir}/${entry.name}`
    if (entry.isDirectory()) return filesUnder(relative)
    return TEXT_FILE.test(entry.name) ? [relative] : []
  })
}

// The lines of a file that speak of bans, as "file:line: text".
function offendingLines(file) {
  let text = fs.readFileSync(path.join(ROOT, file), 'utf8')
  if (file === PERSONAL_FILE) for (const field of PRIVACY_FIELDS) text = text.replaceAll(`'${field}'`, "''")
  return text.split(/\r?\n/).flatMap((line, at) => (BAN_WORDING.test(line) ? [`${file}:${at + 1}: ${line.trim().slice(0, 120)}`] : []))
}

const offending = (texts) => texts.filter((text) => BAN_WORDING.test(text))

test('the pattern finds the words it is for and passes over the ones it is not', () => {
  for (const word of ['ban', 'Ban limit', 'banlıyor', 'banCap', 'BanWarning', 'readBanInput', 'BAN_RULES', 'triggeredBanDetector', 'dedektörü']) {
    assert.match(word, BAN_WORDING, word)
  }
  for (const word of ['band', 'bands', 'banner', 'version-banner', 'tabanlı', 'urban', 'abandon', 'Bandit', 'bank']) {
    assert.doesNotMatch(word, BAN_WORDING, word)
  }
})

test('no message of the page, in either language, speaks of bans', () => {
  const texts = LANGS.flatMap((lang) => MESSAGE_KEYS.map((key) => `${lang}:${key}: ${t(lang, key)}`))
  assert.ok(texts.length > 400)
  assert.deepEqual(offending(texts), [])
})

test('no display name of the guide speaks of bans', () => {
  const texts = Object.entries(names).flatMap(([table, value]) => stringsOf(value).map((text) => `${table}: ${text}`))
  assert.ok(texts.length > 100)
  assert.deepEqual(offending(texts), [])
})

test('the data, the code and the public documents do not speak of bans', () => {
  const files = [...filesUnder('pipeline'), ...filesUnder('src'), ...DOCUMENTS]
  assert.ok(files.includes('pipeline/upgrade-model.json') && files.includes(PERSONAL_FILE) && files.length > 150)
  assert.deepEqual(files.flatMap(offendingLines), [])
})

test('personal.ts still drops the account status fields', () => {
  const text = fs.readFileSync(path.join(ROOT, PERSONAL_FILE), 'utf8')
  for (const field of PRIVACY_FIELDS) assert.ok(text.includes(`'${field}'`), field)
})
