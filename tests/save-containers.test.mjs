// The save in the containers of the other platforms: the Mac preferences file (a binary or XML
// property list) and Wine's user.reg (Steam Deck and Linux through Proton). Synthetic files around a
// made-up save, never a real one. Only the save value may be read from a container: the identity
// values next to it must not reach the output, and a container without the save is not a save.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { STEAM_APP_ID } from '../scripts/pipeline/locate-game.mjs'
import { ROOT } from './helpers/env.mjs'
import { FAKE_IDENTITY, buildRegExport, encodeSave, hexBytes, obscuredInt, regBinaryLines, textFileBytes } from './helpers/save.mjs'
import { MAC_SAVE_KEY, buildBinaryPlist, buildWineUserReg, buildXmlPlist, macPrefsEntries } from './helpers/save-containers.mjs'

const { decodeSaveText, extractSaveFromReg, saveTextFromBytes, SaveDecodeError } = await loadTsModule('src/lib/save/decode.ts')

const SAVE = { statHighestWave: obscuredInt(321), listHeroDataPrefabs: [], lastVersionPlayed: 17.1, onMapNum: 2, note: 'Çok güzel ✓' }
const OTHER_GAME = { statHighestWave: obscuredInt(9), lastVersionPlayed: 1, otherGame: true }
const B64 = encodeSave(SAVE)

// The code of the SaveDecodeError a decode ends with; no error may carry a cause or a made-up identity value.
const codeOf = (promise) => promise.then(
  () => assert.fail('expected a SaveDecodeError'),
  (error) => {
    assert.ok(error instanceof SaveDecodeError, `not a SaveDecodeError: ${error}`)
    assert.equal(error.cause, undefined, 'a decode error must not carry a cause')
    for (const value of Object.values(FAKE_IDENTITY)) assert.ok(!error.message.includes(value), 'the error quotes a value of the file')
    return error.code
  },
)

// A file as the page reads it: its bytes to the save text, then the decode.
const decodeFile = async (bytes) => decodeSaveText(saveTextFromBytes(bytes))

function assertNoIdentity(...outputs) {
  const everything = outputs.map((output) => (typeof output === 'string' ? output : JSON.stringify(output))).join('\n')
  for (const value of Object.values(FAKE_IDENTITY)) assert.ok(!everything.includes(value), 'an identity value leaked into the output')
}

// ---- Mac: binary property list ----

test('a binary property list: the save is the text of its NewUserData string', async () => {
  const bytes = buildBinaryPlist(macPrefsEntries(B64))
  assert.equal(bytes.subarray(0, 8).toString('latin1'), 'bplist00')

  const text = saveTextFromBytes(bytes)
  assert.equal(text, B64)
  const decoded = await decodeSaveText(text)
  assert.deepEqual(decoded, SAVE)
  assertNoIdentity(text, decoded)
})

test('a binary property list: a NewUserData data value holds the bytes of the text', async () => {
  const bytes = buildBinaryPlist(macPrefsEntries(B64, { asData: true }))
  assert.equal(saveTextFromBytes(bytes), B64, 'the trailing NUL is not part of the text')
  assert.deepEqual(await decodeFile(bytes), SAVE)
})

test('a binary property list: wide references and offsets, UTF-16 strings, a key with non-ASCII text', async () => {
  const entries = [
    ['Ayar ğ', { string: 'değer ✓' }],
    ...macPrefsEntries(B64).map(([key, value]) => (key === MAC_SAVE_KEY ? [key, { string: B64, utf16: true }] : [key, value])),
  ]
  for (const options of [{ refSize: 2, offsetSize: 4 }, { refSize: 4, offsetSize: 8 }, { refSize: 1, offsetSize: 2 }]) {
    const bytes = buildBinaryPlist(entries, options)
    assert.equal(saveTextFromBytes(bytes), B64, JSON.stringify(options))
  }
})

test('a binary property list without the save value is not a save', async () => {
  assert.equal(await codeOf(decodeFile(buildBinaryPlist(macPrefsEntries(B64, { withSave: false })))), 'not-idleherotd')
  // Only the key bt::saveData writes counts. The Base64-looking literals next to PlayerPrefs calls in
  // the game's code are obfuscator clones with no call site (bt::nur, bt::npn), not save keys.
  const cloneKey = buildBinaryPlist(macPrefsEntries(B64, { saveKey: 'H3CYs9Jz1aGSd4iUEBinYN1wHjnRd37hBfz7mAg8lic=' }))
  assert.equal(await codeOf(decodeFile(cloneKey)), 'not-idleherotd')
  // The Windows hash suffix is the registry's; a Mac file stores the plain key.
  assert.equal(await codeOf(decodeFile(buildBinaryPlist(macPrefsEntries(B64, { saveKey: 'NewUserData_h991587992' })))), 'not-idleherotd')
  // A save value that is not text.
  const number = buildBinaryPlist([[MAC_SAVE_KEY, { integer: 5 }]])
  assert.equal(await codeOf(decodeFile(number)), 'not-idleherotd')
  const nested = buildBinaryPlist([[MAC_SAVE_KEY, { dict: [['x', { string: B64 }]] }]])
  assert.equal(await codeOf(decodeFile(nested)), 'not-idleherotd')
  // A top object that is not a dict.
  const good = buildBinaryPlist(macPrefsEntries(B64))
  const topArray = Buffer.from(good)
  topArray.writeBigUInt64BE(1n, topArray.length - 16)
  assert.equal(await codeOf(decodeFile(topArray)), 'not-idleherotd')
})

test('a damaged binary property list is not a save, and is rejected quickly', async () => {
  const good = buildBinaryPlist(macPrefsEntries(B64))
  const trailerAt = good.length - 32
  const patched = (at, write) => {
    const copy = Buffer.from(good)
    write(copy, at)
    return copy
  }
  const damaged = {
    'header only': Buffer.from('bplist00', 'latin1'),
    'cut short': good.subarray(0, good.length - 10),
    'cut in the middle': Buffer.concat([good.subarray(0, 60), good.subarray(trailerAt)]),
    'offset size 0': patched(trailerAt + 6, (copy, at) => { copy[at] = 0 }),
    'offset size 9': patched(trailerAt + 6, (copy, at) => { copy[at] = 9 }),
    'reference size 0': patched(trailerAt + 7, (copy, at) => { copy[at] = 0 }),
    'no objects': patched(trailerAt + 8, (copy, at) => copy.writeBigUInt64BE(0n, at)),
    'object count past the file': patched(trailerAt + 8, (copy, at) => copy.writeBigUInt64BE(1n << 40n, at)),
    'top object out of range': patched(trailerAt + 16, (copy, at) => copy.writeBigUInt64BE(1n << 32n, at)),
    'offset table past the end': patched(trailerAt + 24, (copy, at) => copy.writeBigUInt64BE(BigInt(good.length), at)),
    'offset table in the header': patched(trailerAt + 24, (copy, at) => copy.writeBigUInt64BE(2n, at)),
    'huge dict count': Buffer.concat([
      Buffer.from('bplist00', 'latin1'), Buffer.from([0xdf, 0x13]), Buffer.from('7fffffffffffffff', 'hex'), Buffer.from([8]),
      Buffer.alloc(6), Buffer.from([1, 1]), Buffer.from('0000000000000001', 'hex'), Buffer.alloc(8), Buffer.from('0000000000000012', 'hex'),
    ]),
  }
  const started = performance.now()
  for (const [name, bytes] of Object.entries(damaged)) {
    const error = await (async () => decodeFile(bytes))().catch((caught) => caught)
    assert.ok(error instanceof SaveDecodeError, `${name}: ${error}`)
    assert.equal(error.code, 'not-idleherotd', name)
    assert.equal(error.cause, undefined, name)
  }
  // Every object offset pointing past the end, then at the trailer.
  for (const target of [good.length + 100, trailerAt]) {
    const offsetSize = good[trailerAt + 6]
    const tableAt = Number(good.readBigUInt64BE(trailerAt + 24))
    const count = Number(good.readBigUInt64BE(trailerAt + 8))
    const copy = Buffer.from(good)
    for (let index = 1; index < count; index += 1) copy.writeUIntBE(Math.min(target, 2 ** (8 * offsetSize) - 1), tableAt + index * offsetSize, offsetSize)
    assert.equal(await codeOf(decodeFile(copy)), 'not-idleherotd', `offsets at ${target}`)
  }
  assert.ok(performance.now() - started < 3000, 'damaged files took too long')
})

// ---- Mac: XML property list ----

test('an XML property list: the save string, read from pasted text and from the file bytes', async () => {
  const xml = buildXmlPlist(macPrefsEntries(B64))
  assert.deepEqual(await decodeSaveText(xml), SAVE)
  assert.deepEqual(await decodeFile(Buffer.from(xml, 'utf8')), SAVE)
  assert.deepEqual(await decodeFile(textFileBytes(buildXmlPlist(macPrefsEntries(B64), { newline: '\r\n' }), 'utf8bom')), SAVE)
  assertNoIdentity(await decodeSaveText(xml))
})

test('an XML property list: a data value, escaped text and empty values around the save', async () => {
  const entries = [
    ['A &amp; B <x>', { string: '&lt;&#65;&#x42;&gt; "q"' }],
    ['empty dict', { dict: [] }],
    ['empty string', { string: '' }],
    ...macPrefsEntries(B64, { asData: true }),
  ]
  const xml = buildXmlPlist(entries)
  assert.match(xml, /<data>\n\t*[A-Za-z0-9+/]{68}\n/, 'the fixture wraps the data value over several lines')
  assert.deepEqual(await decodeSaveText(xml), SAVE)
  // An escaped save key still names the save.
  const escaped = buildXmlPlist(macPrefsEntries(B64)).replace('<key>NewUserData</key>', '<key>New&#85;serData</key>')
  assert.deepEqual(await decodeSaveText(escaped), SAVE)
})

test('an XML property list without the save value, or damaged, is not a save', async () => {
  const without = buildXmlPlist(macPrefsEntries(B64, { withSave: false }))
  assert.equal(await codeOf(decodeSaveText(without)), 'not-idleherotd')
  // The key only inside a comment, inside a nested dict or as a value is not the save.
  const nestedOnly = buildXmlPlist([['outer', { dict: [[MAC_SAVE_KEY, { string: B64 }]] }]])
  assert.equal(await codeOf(decodeSaveText(nestedOnly)), 'not-idleherotd')
  const asValue = buildXmlPlist([['other', { string: MAC_SAVE_KEY }], ['next', { string: B64 }]])
  assert.equal(await codeOf(decodeSaveText(asValue)), 'not-idleherotd')
  const number = buildXmlPlist([[MAC_SAVE_KEY, { integer: 5 }]])
  assert.equal(await codeOf(decodeSaveText(number)), 'not-idleherotd')

  const xml = buildXmlPlist(macPrefsEntries(B64))
  // Cut inside the save entry, and cut inside the comment before the root element.
  const cut = xml.slice(0, xml.lastIndexOf('<key>NewUserData</key>') + 40)
  const cutEarly = xml.slice(0, xml.indexOf('<key>NewUserData</key>') + 10)
  assert.ok(!cutEarly.includes('<plist'))
  const unterminated = `<?xml version="1.0"?><plist version="1.0"><dict><key>NewUserData</key><string>${B64}`
  const started = performance.now()
  const deep = `<plist><dict><key>other</key>${'<array>'.repeat(200000)}${'</array>'.repeat(199999)}</dict></plist>`
  const unclosed = `<plist><dict><key>other</key>${'<dict><key>k</key>'.repeat(100000)}`
  const badData = `<plist><dict><key>NewUserData</key><data>*not base64*</data></dict></plist>`
  for (const bad of [cut, cutEarly, '<html><body>x</body></html>', unterminated, '<plist version="1.0"><dict><key>NewUserData</key></dict></plist>', '<plist>', `<plist><array>${'<array>'.repeat(200000)}`, deep, unclosed, badData]) {
    assert.equal(await codeOf(decodeSaveText(bad)), 'not-idleherotd', bad.slice(0, 60))
  }
  assert.ok(performance.now() - started < 3000, 'damaged XML took too long')
})

test('property lists written by Python plistlib (an independent writer) read the same', async () => {
  const fixture = JSON.parse(fs.readFileSync(path.join(ROOT, 'tests', 'fixtures', 'save-plist-plistlib.json'), 'utf8'))
  assert.deepEqual(await decodeFile(Buffer.from(fixture.binaryString, 'base64')), fixture.save)
  assert.deepEqual(await decodeFile(Buffer.from(fixture.binaryData, 'base64')), fixture.save)
  assert.deepEqual(await decodeSaveText(fixture.xml), fixture.save)
  assert.deepEqual(await decodeFile(Buffer.from(fixture.xml, 'utf8')), fixture.save)
})

// ---- Steam Deck / Linux: Wine user.reg ----

test("Wine user.reg: only the save value under the game's own key is read", async () => {
  const text = buildWineUserReg(B64, { decoy: encodeSave(OTHER_GAME) })
  assert.ok(text.indexOf('Other Studio') < text.indexOf('Swell Games LLC'), 'the other game comes first')
  assert.ok(!text.includes('\r'), 'Wine writes LF line ends')

  assert.equal(extractSaveFromReg(text), B64)
  const decoded = await decodeFile(Buffer.from(text, 'utf8'))
  assert.deepEqual(decoded, SAVE)
  assertNoIdentity(decoded, extractSaveFromReg(text))
})

test('Wine user.reg without the game key or without its save value is not a save', async () => {
  const decoy = encodeSave(OTHER_GAME)
  const noKey = buildWineUserReg(B64, { decoy, withGameKey: false })
  assert.equal(extractSaveFromReg(noKey), null, "another key's save value is not the game's")
  assert.equal(await codeOf(decodeFile(Buffer.from(noKey, 'utf8'))), 'not-idleherotd')

  const noValue = buildWineUserReg(B64, { decoy, withSave: false })
  assert.equal(extractSaveFromReg(noValue), null)
  assert.equal(await codeOf(decodeFile(Buffer.from(noValue, 'utf8'))), 'not-idleherotd')

  assert.equal(await codeOf(decodeFile(Buffer.from(buildWineUserReg(B64, { withGameKey: false }), 'utf8'))), 'not-idleherotd')
})

test("a Windows export of a wider key reads the game's save, not another game's", async () => {
  const other = [
    '[HKEY_CURRENT_USER\\Software\\Other Studio\\Other Game]',
    ...regBinaryLines('NewUserData_h991587992', [...hexBytes(encodeSave(OTHER_GAME)), '00'], 25),
    '',
  ].join('\r\n')
  const text = buildRegExport(B64).replace('[HKEY_CURRENT_USER\\Software\\Swell', `${other}\r\n[HKEY_CURRENT_USER\\Software\\Swell`)
  assert.ok(text.indexOf('Other Studio') < text.indexOf('Swell Games LLC'))
  assert.equal(extractSaveFromReg(text), B64)
  assert.deepEqual(await decodeFile(textFileBytes(text, 'utf16le')), SAVE)

  const withoutGame = text.replace(/\[HKEY_CURRENT_USER\\Software\\Swell Games LLC\\IdleHeroTD\][\s\S]*$/, '')
  assert.equal(extractSaveFromReg(withoutGame), null)
  assert.equal(await codeOf(decodeSaveText(withoutGame)), 'not-idleherotd')
})

// ---- the import screen ----

const { SAVE_FILE_ACCEPT, isSaveFileName } = await loadTsModule('src/components/advisor/save-errors.ts')
const { t } = await loadTsModule('src/i18n.ts')

test('the file chooser takes .txt, .reg (user.reg too) and .plist files and nothing else', () => {
  assert.equal(SAVE_FILE_ACCEPT, '.txt,.reg,.plist')
  for (const name of ['save.txt', 'IdleHeroTD.reg', 'user.reg', 'USER.REG', 'com.Swell-Games-LLC.IdleHeroTD.plist', 'x.PLIST']) {
    assert.ok(isSaveFileName(name), name)
  }
  for (const name of ['prefs', 'save.json', 'plist', 'user.reg.bak', 'system.reg.txt.zip', '']) assert.ok(!isSaveFileName(name), name)
})

test('the import steps tell Mac and Steam Deck players where the file is', () => {
  for (const lang of ['tr', 'en']) {
    const mac = t(lang, 'import.mac')
    assert.ok(mac.includes('~/Library/Preferences'), `${lang}: Mac folder`)
    assert.ok(mac.includes('IdleHeroTD') && mac.includes('.plist'), `${lang}: Mac file`)
    const deck = t(lang, 'import.deck')
    assert.ok(deck.includes(`steamapps/compatdata/${STEAM_APP_ID}/pfx`), `${lang}: Proton prefix of the game's Steam app`)
    assert.ok(deck.includes('user.reg'), `${lang}: user.reg`)
    assert.ok(t(lang, 'import.drop').includes('.plist'), `${lang}: drop line`)
    assert.ok(t(lang, 'import.error.fileType').includes('.plist'), `${lang}: file type error`)
    assert.ok(t(lang, 'import.otherTitle').trim() !== '', `${lang}: title`)
  }
})
