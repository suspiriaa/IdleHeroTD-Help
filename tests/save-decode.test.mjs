// Decoding of a pasted or dropped save: text or bytes -> Base64 -> gzip -> JSON, the personal fields
// dropped, and the Obscured* / BigDouble value readers.
import assert from 'node:assert/strict'
import zlib from 'node:zlib'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import {
  FAKE_IDENTITY, bigDouble, buildRegExport, encodeSave, hiddenBool, hiddenInt, obscuredBool, obscuredDouble,
  obscuredInt, textFileBytes,
} from './helpers/save.mjs'

const { MAX_UNPACKED_BYTES, decodeSaveText, extractSaveFromReg, saveTextFromBytes, SaveDecodeError } = await loadTsModule('src/lib/save/decode.ts')
const { readVersion } = await loadTsModule('src/lib/save/account.ts')
const { readObscuredInt, readObscuredBool, readObscuredDouble, readBigLog10 } = await loadTsModule('src/lib/save/obscured.ts')

const MARKERS = { statHighestWave: obscuredInt(321), listHeroDataPrefabs: [], lastVersionPlayed: 17.02 }
const SAVE = { ...MARKERS, onMapNum: 2, note: 'Çok güzel ✓' }

const PERSONAL = {
  playerName: 'FAKE-NAME-VALUE-0003',
  lastDeviceIdentifier: 'FAKE-DEVICE-VALUE-0004',
  banTriggers: obscuredInt(5),
  banReason: { fakeValue: 'FAKE-REASON-VALUE-0005', fakeValueActive: false, inited: true },
  successfulServerBan: obscuredBool(false),
  accCreationDate: { fakeValue: '1/1/2020 1:00:00 AM', fakeValueActive: true, inited: true },
}

// The code of the SaveDecodeError a decode ends with. No error may carry a cause: the parser's own
// message quotes the save text around the bad token.
const codeOf = (promise) => promise.then(
  () => assert.fail('expected a SaveDecodeError'),
  (error) => {
    assert.ok(error instanceof SaveDecodeError, `not a SaveDecodeError: ${error}`)
    assert.equal(error.cause, undefined, 'a decode error must not carry a cause')
    return error.code
  },
)

test('decodes plain base64 gzip json', async () => {
  assert.deepEqual(await decodeSaveText(encodeSave(SAVE)), SAVE)
})

test('tolerates surrounding whitespace, CRLF, quotes and a trailing NUL', async () => {
  const b64 = encodeSave(SAVE)
  const wrapped = b64.match(/.{1,76}/g).join('\r\n')
  const variants = [
    `  \r\n${b64}\r\n\r\n`,
    `${wrapped}\r\n`,
    `"${b64}"`,
    `'${b64}'\r\n`,
    `${b64}\0`,
    `\t"${wrapped}"\0\r\n`,
  ]
  for (const text of variants) assert.deepEqual(await decodeSaveText(text), SAVE, JSON.stringify(text.slice(0, 12)))
})

test('reads only NewUserData_h from a UTF-16LE .reg with line continuations', async () => {
  const b64 = encodeSave(SAVE)
  const regText = buildRegExport(b64)
  assert.match(regText, /,\\\r\n {2}/, 'the fixture wraps the value with line continuations')

  const text = saveTextFromBytes(textFileBytes(regText, 'utf16le'))
  assert.equal(text, regText)
  assert.equal(extractSaveFromReg(text), b64)

  const decoded = await decodeSaveText(text)
  assert.deepEqual(decoded, SAVE)
  const everything = JSON.stringify(decoded) + extractSaveFromReg(text)
  for (const value of Object.values(FAKE_IDENTITY)) {
    assert.ok(!everything.includes(value), 'identity value leaked into the output')
    const hex = Array.from(Buffer.from(value, 'latin1'), (byte) => byte.toString(16).padStart(2, '0')).join(',')
    assert.ok(!everything.includes(hex), 'identity bytes leaked into the output')
  }
  for (const key of ['player_name', 'player_id', 'session_token']) assert.ok(!everything.includes(key))
})

test('a .reg export without the save value is not a save', async () => {
  const regText = buildRegExport(encodeSave(SAVE)).replace(/NewUserData_h/g, 'OtherData_h')
  assert.equal(extractSaveFromReg(regText), null)
  assert.equal(await codeOf(decodeSaveText(regText)), 'not-idleherotd')
})

test('a .reg value that is not a list of hex bytes is not base64', async () => {
  const broken = 'Windows Registry Editor Version 5.00\r\n\r\n"NewUserData_h991587992"=hex:48,zz,49\r\n'
  assert.equal(await codeOf(decodeSaveText(broken)), 'not-base64')
})

test('saveTextFromBytes reads UTF-16LE, UTF-16BE and UTF-8 byte order marks and plain text', () => {
  const text = 'H4sIAAAA Çğ 123\r\n'
  for (const encoding of ['utf16le', 'utf16be', 'utf8bom', 'utf8']) {
    assert.equal(saveTextFromBytes(textFileBytes(text, encoding)), text, encoding)
  }
  assert.equal(saveTextFromBytes(new Uint8Array(0)), '')
  assert.equal(saveTextFromBytes(Uint8Array.from([0x41])), 'A')
})

test('error codes: not-base64 / not-gzip / not-json / not-idleherotd', async () => {
  const gz = (text) => zlib.gzipSync(Buffer.from(text, 'utf8')).toString('base64')
  const truncated = encodeSave(SAVE).slice(0, 60)

  assert.equal(await codeOf(decodeSaveText('')), 'not-base64')
  assert.equal(await codeOf(decodeSaveText('   \r\n ')), 'not-base64')
  assert.equal(await codeOf(decodeSaveText('this is *not* base64!')), 'not-base64')
  assert.equal(await codeOf(decodeSaveText('QUJDRA=x')), 'not-base64')

  assert.equal(await codeOf(decodeSaveText(Buffer.from('plain text, not gzip').toString('base64'))), 'not-gzip')
  assert.equal(await codeOf(decodeSaveText(truncated)), 'not-gzip')

  assert.equal(await codeOf(decodeSaveText(gz('{not json'))), 'not-json')
  assert.equal(await codeOf(decodeSaveText(gz(''))), 'not-json')

  assert.equal(await codeOf(decodeSaveText(gz('{"hello":1}'))), 'not-idleherotd')
  assert.equal(await codeOf(decodeSaveText(gz('[1,2,3]'))), 'not-idleherotd')
  assert.equal(await codeOf(decodeSaveText(gz('"text"'))), 'not-idleherotd')
  assert.equal(await codeOf(decodeSaveText(gz('null'))), 'not-idleherotd')
})

test('long hostile input is rejected quickly', async () => {
  const started = performance.now()
  assert.equal(await codeOf(decodeSaveText('"'.repeat(300000))), 'not-base64')
  assert.equal(await codeOf(decodeSaveText(`${'\n'.repeat(300000)}x`)), 'not-base64')
  assert.equal(await codeOf(decodeSaveText(`${' \t'.repeat(300000)}\n[HKEY_CURRENT_USER\\x]`)), 'not-idleherotd')
  assert.ok(performance.now() - started < 3000, 'decoding hostile input took too long')
})

test('an error never quotes the save text', async () => {
  const gz = (text) => zlib.gzipSync(Buffer.from(text, 'utf8')).toString('base64')
  const fakeName = 'FAKE-NAME-VALUE-0003'
  const json = `{"statHighestWave":1,"playerName":"${fakeName}",,"lastVersionPlayed":17}`
  const inputs = [gz(json), gz(`{"playerName":"${fakeName}"`), gz(`${fakeName} is not json`), gz(`{"playerName":"${fakeName}"}`)]
  for (const input of inputs) {
    const error = await decodeSaveText(input).catch((caught) => caught)
    assert.ok(error instanceof SaveDecodeError)
    assert.equal(error.cause, undefined)
    const shown = [String(error), error.message, String(error.cause), JSON.stringify(error, Object.getOwnPropertyNames(error))]
    for (const text of shown) {
      assert.ok(!text.includes(fakeName), 'the error shows save text')
      assert.ok(!text.includes('playerName'), 'the error shows a save key from the text')
    }
  }
  // no 8-character piece of the unpacked text appears in the message of the not-json error
  const notJson = await decodeSaveText(gz(json)).catch((caught) => caught)
  assert.equal(notJson.code, 'not-json')
  for (let at = 0; at + 8 <= json.length; at += 1) assert.ok(!notJson.message.includes(json.slice(at, at + 8)), json.slice(at, at + 8))
})

test('an old save without the hero lists still decodes and reports its version', async () => {
  const old = { lastVersionPlayed: '15.04', statHighestWave: obscuredInt(120), onMapNum: 0 }
  const decoded = await decodeSaveText(encodeSave(old))
  assert.deepEqual(decoded, old)
  assert.ok(!Object.hasOwn(decoded, 'listHeroDataPrefabs'))
  assert.deepEqual(readVersion(decoded), { version: '15.04', isOldVersion: true })
})

test('markers: both version-independent keys are needed, the hero list alone is not enough', async () => {
  assert.equal(await codeOf(decodeSaveText(encodeSave({ lastVersionPlayed: 17.02 }))), 'not-idleherotd')
  assert.equal(await codeOf(decodeSaveText(encodeSave({ statHighestWave: obscuredInt(1) }))), 'not-idleherotd')
  assert.equal(await codeOf(decodeSaveText(encodeSave({ listHeroDataPrefabs: [], onMapNum: 1 }))), 'not-idleherotd')
})

test('an unpacked size over the limit is too-large, a large real-sized save is not', async () => {
  const bomb = zlib.gzipSync(Buffer.alloc(MAX_UNPACKED_BYTES + 4 * 1024 * 1024, 0x20)).toString('base64')
  assert.ok(bomb.length < 400 * 1024, 'the test bomb is small')
  const started = performance.now()
  assert.equal(await codeOf(decodeSaveText(bomb)), 'too-large')
  assert.ok(performance.now() - started < 10000)

  const big = { ...SAVE, filler: 'x'.repeat(10 * 1024 * 1024) }
  const decoded = await decodeSaveText(encodeSave(big))
  assert.equal(decoded.filler.length, 10 * 1024 * 1024)
  assert.equal(MAX_UNPACKED_BYTES, 64 * 1024 * 1024)
})

test('a decode error carries its code and a readable message', async () => {
  const error = await decodeSaveText('???').catch((caught) => caught)
  assert.equal(error.name, 'SaveDecodeError')
  assert.equal(error.code, 'not-base64')
  assert.ok(error.message.length > 10)
})

test('drops personal fields', async () => {
  const decoded = await decodeSaveText(encodeSave({ ...SAVE, ...PERSONAL }))
  for (const field of Object.keys(PERSONAL)) assert.ok(!Object.hasOwn(decoded, field), `${field} survived`)
  assert.deepEqual(decoded, SAVE)
  assert.ok(!JSON.stringify(decoded).includes('FAKE-'))
})

test('drops names the player typed: preset names and the preset names inside hero entries', async () => {
  const name = 'FAKE-TYPED-NAME-0006'
  const hero = (extra) => JSON.stringify({ heroId: 3, level: obscuredInt(9), presetName_p1: name, presetName_p2: name, presetName_p3: name, ...extra })
  const typed = {
    map0PresetNames: [name, name], map6PresetNames: [name], spellPresetNames: [name, 'b'],
    perkPriorityPresetName_1: name, perkPriorityPresetName_2: name, perkPriorityPresetName_3: name,
  }
  const kept = {
    map0PresetNamesExtra: 'kept', functionEffectPerkPriority: ['kept'], presetNameElsewhere: 'kept',
  }
  const heroLists = {
    listHeroDataPrefabs: [hero({ rank: obscuredInt(5) })],
    listHeroDataActive: [hero({}), hero({})],
    listHeroDataRemoved: [],
    map0Preset1HeroData: [hero({})],
    map6Preset9HeroData: [hero({})],
    map3Preset2HeroData: [],
    unrelatedList: [hero({})],
  }
  const decoded = await decodeSaveText(encodeSave({ ...SAVE, ...typed, ...kept, ...heroLists }))

  for (const field of Object.keys(typed)) assert.ok(!Object.hasOwn(decoded, field), `${field} survived`)
  for (const field of Object.keys(kept)) assert.equal(decoded[field] !== undefined, true, `${field} was dropped`)
  for (const list of ['listHeroDataPrefabs', 'listHeroDataActive', 'map0Preset1HeroData', 'map6Preset9HeroData']) {
    for (const entry of decoded[list]) {
      const parsed = JSON.parse(entry)
      assert.deepEqual(Object.keys(parsed).filter((key) => key.startsWith('presetName')), [], list)
      assert.equal(parsed.heroId, 3, `${list}: other hero fields stay`)
      assert.deepEqual(parsed.level, obscuredInt(9))
    }
  }
  assert.deepEqual(JSON.parse(decoded.listHeroDataPrefabs[0]).rank, obscuredInt(5))
  assert.equal(JSON.parse(decoded.unrelatedList[0]).presetName_p1, name, 'only the known hero lists are rewritten')
  const without = JSON.stringify({ ...decoded, unrelatedList: [] })
  assert.ok(!without.includes(name), 'a typed name survived')
})

test('a hero entry with a preset name that cannot be read is emptied, not kept', async () => {
  const broken = '{"presetName_p1":"FAKE-TYPED-NAME-0006",'
  const decoded = await decodeSaveText(encodeSave({ ...SAVE, listHeroDataActive: [broken, '"presetName_p2"'] }))
  assert.deepEqual(decoded.listHeroDataActive, ['', ''])
})

test('the personal fields are dropped before the save is checked', async () => {
  // A save made only of personal fields and no marker is rejected, and nothing of it is returned.
  assert.equal(await codeOf(decodeSaveText(encodeSave(PERSONAL))), 'not-idleherotd')
})

test('obscured int: fakeValue when active+inited, xor otherwise, 0 when not inited', () => {
  assert.equal(readObscuredInt(obscuredInt(4321)), 4321)
  assert.equal(readObscuredInt(obscuredInt(-7)), -7)
  assert.equal(readObscuredInt(hiddenInt(987654)), 987654)
  assert.equal(readObscuredInt(hiddenInt(-12345)), -12345)
  assert.equal(readObscuredInt(hiddenInt(2147483647, 5)), 2147483647)
  assert.equal(readObscuredInt({ ...obscuredInt(99), inited: false }), 0)
  assert.equal(readObscuredInt({ ...hiddenInt(99), inited: false }), 0)
  // fakeValue is ignored while it is switched off, even when it holds a stale number
  assert.equal(readObscuredInt({ ...hiddenInt(55), fakeValue: 12 }), 55)
})

test('obscured int: wrong shapes are explicit errors that name the field', () => {
  for (const bad of [null, undefined, 5, 'x', {}, { inited: true, fakeValueActive: true, fakeValue: 'a' }]) {
    assert.throws(() => readObscuredInt(bad, 'someField'), (error) => {
      assert.equal(error.name, 'SaveFieldError')
      assert.equal(error.code, 'bad-shape')
      assert.deepEqual(error.fields, ['someField'])
      return true
    })
  }
})

test('obscured bool: fakeValue when active+inited, xor otherwise, false when not inited', () => {
  assert.equal(readObscuredBool(obscuredBool(true)), true)
  assert.equal(readObscuredBool(obscuredBool(false)), false)
  assert.equal(readObscuredBool(hiddenBool(true)), true)
  assert.equal(readObscuredBool(hiddenBool(false)), false)
  assert.equal(readObscuredBool({ ...obscuredBool(true), inited: false }), false)
  assert.throws(() => readObscuredBool({ inited: true, fakeValueActive: true, fakeValue: 3 }, 'flag'))
})

test('obscured double: fakeValue when active+inited, 0 when not inited, error when hidden only', () => {
  assert.equal(readObscuredDouble(obscuredDouble(1.5e30)), 1.5e30)
  assert.equal(readObscuredDouble({ ...obscuredDouble(8), inited: false }), 0)
  assert.throws(() => readObscuredDouble({ ...obscuredDouble(8), fakeValueActive: false }, 'energy'), (error) => {
    assert.equal(error.code, 'bad-shape')
    assert.deepEqual(error.fields, ['energy'])
    return true
  })
})

test('BigDouble to log10', () => {
  assert.equal(readBigLog10(bigDouble(1, 0)), 0)
  assert.equal(readBigLog10(bigDouble(1, 63)), 63)
  assert.ok(Math.abs(readBigLog10(bigDouble(2.5, 155)) - (155 + Math.log10(2.5))) < 1e-12)
  assert.ok(Math.abs(readBigLog10(bigDouble(9.99, 308)) - (308 + Math.log10(9.99))) < 1e-9)
  assert.equal(readBigLog10(bigDouble(5, 1e300)), 1e300)
  assert.equal(readBigLog10(bigDouble(0, 0)), -Infinity)
  assert.equal(readBigLog10(bigDouble(0, 77)), -Infinity)
  for (const bad of [null, 5, {}, { mantissa: 1 }, { mantissa: '1', exponent: 2 }, bigDouble(-3, 2), bigDouble(Infinity, 1), bigDouble(2, Infinity), bigDouble(Number.NaN, 1)]) {
    assert.throws(() => readBigLog10(bad, 'gold'), (error) => error.code === 'bad-shape' && error.fields[0] === 'gold')
  }
})
