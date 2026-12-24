// Builders for the save containers of the other platforms: a Mac preferences file (a property list,
// binary or XML) and Wine's user.reg (Steam Deck and Linux through Proton). Each holds the save next
// to unrelated values with made-up identity data, the way the real files hold other preferences.
// The binary writer here is written from Apple's format description, independently of the reader in
// src/lib/save/plist.ts; tests/fixtures/save-plist-plistlib.json holds files Python's plistlib wrote.
import { FAKE_IDENTITY, IDENTITY_KEYS, hexBytes, regBinaryLines } from './save.mjs'

/** Unity writes PlayerPrefs.SetString("NewUserData", …) without the hash suffix the Windows registry adds. */
export const MAC_SAVE_KEY = 'NewUserData'

/**
 * The entries of a Mac preferences file of the game: identity values, ints and a float, a nested
 * dict and an array (macOS adds such entries of its own), then the save. `asData` stores the save as
 * the bytes of its text (with a trailing NUL, as the Windows registry does) instead of a string.
 */
export function macPrefsEntries(base64, { asData = false, saveKey = MAC_SAVE_KEY, withSave = true } = {}) {
  const save = asData ? { data: Buffer.concat([Buffer.from(base64, 'latin1'), Buffer.from([0])]) } : { string: base64 }
  return [
    [IDENTITY_KEYS.sessionToken, { string: FAKE_IDENTITY.sessionToken }],
    ['HighestWave', { integer: 200 }],
    ['NSWindow Frame Example', { dict: [['x', { integer: 1 }], ['y', { array: [{ string: 'a' }, { bool: true }] }]] }],
    ['UnityGraphicsQuality', { real: 3.5 }],
    [IDENTITY_KEYS.playerId, { data: Buffer.from(FAKE_IDENTITY.playerId, 'latin1') }],
    ...(withSave ? [[saveKey, save]] : []),
    [IDENTITY_KEYS.playerName, { string: FAKE_IDENTITY.playerName }],
    ['Prestiges', { bool: false }],
  ]
}

// ---- binary property list ("bplist00") ----

// One object of the list: its kind and, for containers, the indexes of its children.
function flatten(value, objects) {
  const at = objects.length
  objects.push(null)
  if (value.dict) {
    const keys = value.dict.map(([key]) => flatten({ string: key }, objects))
    const values = value.dict.map(([, item]) => flatten(item, objects))
    objects[at] = { kind: 'dict', keys, values }
  } else if (value.array) {
    objects[at] = { kind: 'array', items: value.array.map((item) => flatten(item, objects)) }
  } else {
    objects[at] = value
  }
  return at
}

const uintBytes = (value, size) => {
  const bytes = Buffer.alloc(size)
  let rest = BigInt(value)
  for (let at = size - 1; at >= 0; at -= 1) {
    bytes[at] = Number(rest & 0xffn)
    rest >>= 8n
  }
  return bytes
}

const minimalSize = (value) => (value < 0x100 ? 1 : value < 0x10000 ? 2 : value < 0x100000000 ? 4 : 8)

// A marker byte with the count in its low nibble, or 0xF and an int object that holds the count.
function counted(type, count) {
  if (count < 15) return Buffer.from([(type << 4) | count])
  const size = minimalSize(count)
  return Buffer.concat([Buffer.from([(type << 4) | 0xf, 0x10 | Math.log2(size)]), uintBytes(count, size)])
}

function encodeObject(object, refSize) {
  if (object.kind === 'dict') {
    return Buffer.concat([counted(0xd, object.keys.length), ...[...object.keys, ...object.values].map((ref) => uintBytes(ref, refSize))])
  }
  if (object.kind === 'array') return Buffer.concat([counted(0xa, object.items.length), ...object.items.map((ref) => uintBytes(ref, refSize))])
  if (object.string !== undefined) {
    // ASCII text is type 5, any other text UTF-16 big-endian (type 6).
    const isAscii = !object.utf16 && [...object.string].every((char) => char.charCodeAt(0) < 0x80)
    if (isAscii) return Buffer.concat([counted(0x5, object.string.length), Buffer.from(object.string, 'latin1')])
    const units = Buffer.from(object.string, 'utf16le').swap16()
    return Buffer.concat([counted(0x6, units.length / 2), units])
  }
  if (object.data !== undefined) return Buffer.concat([counted(0x4, object.data.length), object.data])
  if (object.integer !== undefined) return Buffer.concat([Buffer.from([0x13]), uintBytes(object.integer, 8)])
  if (object.real !== undefined) {
    const bytes = Buffer.alloc(8)
    bytes.writeDoubleBE(object.real)
    return Buffer.concat([Buffer.from([0x23]), bytes])
  }
  if (object.bool !== undefined) return Buffer.from([object.bool ? 0x09 : 0x08])
  throw new Error(`unknown plist value ${JSON.stringify(object)}`)
}

/**
 * Bytes of a binary property list whose top object is a dict of `entries` ([key, value] pairs;
 * a value is {string}, {data}, {integer}, {real}, {bool}, {dict: entries} or {array: values}).
 * `refSize` and `offsetSize` force wider object references and offsets than the minimal ones.
 */
export function buildBinaryPlist(entries, { refSize, offsetSize } = {}) {
  const objects = []
  flatten({ dict: entries }, objects)
  const refs = refSize ?? minimalSize(objects.length)
  const bodies = objects.map((object) => encodeObject(object, refs))
  const offsets = []
  let at = 8
  for (const body of bodies) {
    offsets.push(at)
    at += body.length
  }
  const offsetBytes = offsetSize ?? minimalSize(at)
  const table = Buffer.concat(offsets.map((offset) => uintBytes(offset, offsetBytes)))
  const trailer = Buffer.concat([
    Buffer.alloc(6), Buffer.from([offsetBytes, refs]), uintBytes(objects.length, 8), uintBytes(0, 8), uintBytes(at, 8),
  ])
  return Buffer.concat([Buffer.from('bplist00', 'latin1'), ...bodies, table, trailer])
}

// ---- XML property list ----

const escapeXml = (text) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')

function xmlValue(value, indent) {
  const pad = '\t'.repeat(indent)
  if (value.dict) {
    if (value.dict.length === 0) return [`${pad}<dict/>`]
    const body = value.dict.flatMap(([key, item]) => [`${pad}\t<key>${escapeXml(key)}</key>`, ...xmlValue(item, indent + 1)])
    return [`${pad}<dict>`, ...body, `${pad}</dict>`]
  }
  if (value.array) return [`${pad}<array>`, ...value.array.flatMap((item) => xmlValue(item, indent + 1)), `${pad}</array>`]
  if (value.string !== undefined) return [`${pad}<string>${escapeXml(value.string)}</string>`]
  if (value.data !== undefined) {
    // Wrapped like Apple's writer: the Base64 of the bytes on lines of their own.
    const lines = value.data.toString('base64').match(/.{1,68}/g) ?? []
    return [`${pad}<data>`, ...lines.map((line) => `${pad}${line}`), `${pad}</data>`]
  }
  if (value.integer !== undefined) return [`${pad}<integer>${value.integer}</integer>`]
  if (value.real !== undefined) return [`${pad}<real>${value.real}</real>`]
  if (value.bool !== undefined) return [`${pad}<${value.bool}/>`]
  throw new Error(`unknown plist value ${JSON.stringify(value)}`)
}

/** Text of an XML property list whose top object is a dict of `entries` (see buildBinaryPlist). */
export function buildXmlPlist(entries, { newline = '\n' } = {}) {
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">',
    '<!-- written for a test; <key>NewUserData</key> in a comment is not a value -->',
    '<plist version="1.0">',
    ...xmlValue({ dict: entries }, 0),
    '</plist>',
    '',
  ].join(newline)
}

// ---- Wine user.reg ----

export const GAME_KEY = 'Software\\Swell Games LLC\\IdleHeroTD'

// A key header of user.reg: backslashes doubled, then the time it was last written.
const wineKey = (path, time) => `[${path.replace(/\\/g, '\\\\')}] ${time}`

/**
 * Text of a Wine user.reg (LF line ends, as Wine writes it): a Wine key, a key of another game that
 * holds a save value of its own (`decoy`, Base64 text) when given, then the game's key with identity
 * values, the save (hex bytes of its text plus a NUL, wrapped with continuations) and a dword.
 */
export function buildWineUserReg(base64, { decoy = null, withGameKey = true, withSave = true, perLine = 25 } = {}) {
  const lines = [
    'WINE REGISTRY Version 2',
    ';; All keys relative to \\\\User\\\\S-1-5-21-0-0-0-1000',
    '',
    '#arch=win64',
    '',
    wineKey('Software\\Wine\\Fonts', 1735000000),
    '#time=1db55e0d2c6a8b0',
    '"LogPixels"=dword:00000060',
    '',
  ]
  if (decoy !== null) {
    lines.push(wineKey('Software\\Other Studio\\Other Game', 1735000001), '#time=1db55e0d2c6a8b1')
    lines.push(...regBinaryLines('NewUserData_h991587992', [...hexBytes(decoy), '00'], perLine), '')
  }
  if (withGameKey) {
    lines.push(wineKey(GAME_KEY, 1735000002), '#time=1db55e0d2c6a8b2')
    lines.push(...regBinaryLines(`${IDENTITY_KEYS.sessionToken}_h1111111111`, hexBytes(FAKE_IDENTITY.sessionToken), perLine))
    if (withSave) lines.push(...regBinaryLines('NewUserData_h991587992', [...hexBytes(base64), '00'], perLine))
    lines.push(`"${IDENTITY_KEYS.playerName}"="${FAKE_IDENTITY.playerName}"`, '"HighestWave_h1358383212"=dword:000000c8', '')
  }
  lines.push(wineKey('Software\\Valve\\Steam', 1735000003), '#time=1db55e0d2c6a8b3', '"Language"="english"', '')
  return lines.join('\n')
}
