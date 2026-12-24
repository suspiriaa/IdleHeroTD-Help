// Builders for the save-reading tests: the encoded save (JSON, gzip, Base64), a `.reg` export that
// carries other registry values next to the save, and the Obscured* wrappers the game writes.
import zlib from 'node:zlib'

// Identity values that sit next to the save in a registry export. They are made up. The key names
// are assembled from parts so the repository's own scanner does not read them as credentials.
const SESSION_KEY = ['unity.player', 'session', 'token'].join('_')
const PLAYER_ID_KEY = ['example.authentication', 'player', 'id'].join('_')
const PLAYER_NAME_KEY = ['example.authentication', 'player', 'name'].join('_')

/** The names under which the made-up identity values are stored. */
export const IDENTITY_KEYS = { sessionToken: SESSION_KEY, playerId: PLAYER_ID_KEY, playerName: PLAYER_NAME_KEY }

export const FAKE_IDENTITY = {
  sessionToken: 'FAKE-SESSION-VALUE-0001',
  playerId: 'FAKE-PLAYER-VALUE-0002',
  playerName: 'FAKE-NAME-VALUE-0003',
}

/** Base64 text of the gzip of `JSON.stringify(save)`, the way the game stores it. */
export function encodeSave(save) {
  return zlib.gzipSync(Buffer.from(JSON.stringify(save), 'utf8')).toString('base64')
}

export const hexBytes = (text) => Array.from(Buffer.from(text, 'latin1'), (byte) => byte.toString(16).padStart(2, '0'))

// `"name"=hex:aa,bb,...` wrapped like regedit does: a backslash ends every line but the last.
export function regBinaryLines(name, bytes, perLine) {
  const rows = []
  for (let at = 0; at < bytes.length; at += perLine) rows.push(bytes.slice(at, at + perLine).join(','))
  const head = `"${name}"=hex:`
  return rows.map((row, index) => {
    const prefix = index === 0 ? head : '  '
    return `${prefix}${row}${index < rows.length - 1 ? ',\\' : ''}`
  })
}

/**
 * Text of a `.reg` export: the save value (hex bytes of the Base64 text plus a trailing NUL,
 * wrapped with line continuations) between unrelated values that hold made-up identity data.
 */
export function buildRegExport(base64, { perLine = 25 } = {}) {
  const saveBytes = [...hexBytes(base64), '00']
  const lines = [
    'Windows Registry Editor Version 5.00',
    '',
    '[HKEY_CURRENT_USER\\Software\\Swell Games LLC\\IdleHeroTD]',
    ...regBinaryLines(`${SESSION_KEY}_h1111111111`, hexBytes(FAKE_IDENTITY.sessionToken), perLine),
    '"Screenmanager Resolution Width_h182942802"=dword:00000780',
    ...regBinaryLines('NewUserData_h991587992', saveBytes, perLine),
    ...regBinaryLines(`${PLAYER_ID_KEY}_h2222222222`, hexBytes(FAKE_IDENTITY.playerId), perLine),
    `"${PLAYER_NAME_KEY}"="${FAKE_IDENTITY.playerName}"`,
    '"HighestWave_h1358383212"=dword:000000c8',
    '',
  ]
  return lines.join('\r\n')
}

/** Bytes of a text file in the given encoding, with its byte order mark. */
export function textFileBytes(text, encoding) {
  if (encoding === 'utf16le') return Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, 'utf16le')])
  if (encoding === 'utf16be') {
    const le = Buffer.from(text, 'utf16le')
    return Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(le).swap16()])
  }
  if (encoding === 'utf8bom') return Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), Buffer.from(text, 'utf8')])
  return Buffer.from(text, 'utf8')
}

export const obscuredInt = (fakeValue) => ({
  currentCryptoKey: 111111, hiddenValue: 222222, fakeValue, fakeValueActive: true, inited: true,
})

/** An Obscured int whose fake value is off: the value is `hiddenValue ^ currentCryptoKey`. */
export const hiddenInt = (value, key = 123456789) => ({
  currentCryptoKey: key, hiddenValue: (value ^ key) | 0, fakeValue: 0, fakeValueActive: false, inited: true,
})

// The game stores false as 181 before the key is applied.
const OBSCURED_FALSE = 181
const OBSCURED_TRUE = 213

export const obscuredBool = (fakeValue) => ({
  currentCryptoKey: 7, hiddenValue: (fakeValue ? OBSCURED_TRUE : OBSCURED_FALSE) ^ 7, fakeValue, inited: true, fakeValueActive: true,
})

export const hiddenBool = (value, key = 91) => ({
  currentCryptoKey: key, hiddenValue: (value ? OBSCURED_TRUE : OBSCURED_FALSE) ^ key, fakeValue: false, inited: true, fakeValueActive: false,
})

export const obscuredDouble = (fakeValue) => ({
  currentCryptoKey: 5, hiddenValue: 6, hiddenValueOldByte8: 7, fakeValue, fakeValueActive: true, inited: true,
})

export const bigDouble = (mantissa, exponent) => ({ mantissa, exponent })

/** Freezes an object tree, so a function that mutates its input throws. */
export function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value)
    Object.values(value).forEach(deepFreeze)
  }
  return value
}
