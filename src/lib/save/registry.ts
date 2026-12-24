// The save in a registry file: a `.reg` export of Windows' Registry Editor, or Wine's user.reg
// (Steam Deck and Linux, where the game runs through Proton: Wine keeps HKEY_CURRENT_USER in the
// prefix's user.reg, steamapps/compatdata/<app id>/pfx/user.reg). Both write a binary value as
// `"name"=hex:aa,bb,...` with a backslash at the end of every line but the last.
//
// Verified: the game's registry key is HKCU\Software\Swell Games LLC\IdleHeroTD and its save value
// is NewUserData_h991587992 (Unity's Windows hash of "NewUserData", the key bt::saveData writes; the
// same as scripts/decode-reg-save.mjs reads). Reasoned, not checked on a Steam Deck: Proton runs the
// Windows build, so the value has the same name and bytes, under `[Software\\Swell Games LLC\\IdleHeroTD]`.
import { SaveDecodeError } from './save-error'
import { storedValueText } from './stored-value'

/** The registry line of the save value; continuation lines of its hex bytes follow it. */
const REG_SAVE_VALUE = /^[ \t]*"NewUserData_h\d+"=hex:(.*)$/
/** A registry file: a regedit export (either version) or Wine's own registry file. */
export const REG_FILE_MARK = /^[ \t]*Windows Registry Editor|^[ \t]*REGEDIT4|^[ \t]*WINE REGISTRY Version|^[ \t]*\[HKEY_/im
const HEX_BYTE = /^[0-9a-fA-F]{1,2}$/
const KEY_TIME = /^\d*$/
/** The game's key, at the end of the full path (regedit) or of the path below the hive (Wine). */
const GAME_KEY = 'software\\swell games llc\\idleherotd'

/**
 * The path of a key header line, or null for any other line: `[HKEY_CURRENT_USER\Software\…]` in a
 * regedit export, `[Software\\…] 1735000000` (backslashes doubled, then the time) in Wine's file.
 * No regular expression: a hostile line must not make the scan slow.
 */
function keyPathOf(line: string): string | null {
  const trimmed = line.trim()
  if (!trimmed.startsWith('[')) return null
  const close = trimmed.lastIndexOf(']')
  if (close < 1 || !KEY_TIME.test(trimmed.slice(close + 1).trim())) return null
  return trimmed.slice(1, close)
}

function isGameKey(path: string): boolean {
  const plain = path.replace(/\\\\/g, '\\').toLowerCase()
  return plain === GAME_KEY || plain.endsWith(`\\${GAME_KEY}`)
}

function textFromHexBytes(hexList: string): string {
  const tokens = hexList.split(',').map((token) => token.trim()).filter(Boolean)
  const bytes = new Uint8Array(tokens.length)
  tokens.forEach((token, index) => {
    if (!HEX_BYTE.test(token)) throw new SaveDecodeError('not-base64', 'the registry value is not a list of hex bytes')
    bytes[index] = Number.parseInt(token, 16)
  })
  return storedValueText(bytes)
}

// The hex bytes of the value that starts on line `start`, over its continuation lines.
function valueText(lines: string[], start: number): string {
  const parts: string[] = []
  for (let at = start; at < lines.length; at += 1) {
    const chunk = (at === start ? REG_SAVE_VALUE.exec(lines[at])?.[1] : lines[at]) ?? ''
    const trimmed = chunk.trim()
    const continues = trimmed.endsWith('\\')
    parts.push(continues ? trimmed.slice(0, -1) : trimmed)
    if (!continues) break
  }
  return textFromHexBytes(parts.join(''))
}

/**
 * The Base64 text stored in the `"NewUserData_h<digits>"=hex:` value under the game's key of a
 * `.reg` export or of Wine's user.reg, or null when there is none. A file with key headers is read
 * only under the game's key (a wider export, or a Wine prefix shared with other games, can hold
 * another game's value of the same name); a fragment without any header is read as it is. Only the
 * save value's own lines are read.
 */
export function extractSaveFromReg(text: string): string | null {
  const lines = text.split(/\r?\n/)
  let inGameKey = !lines.some((line) => keyPathOf(line) !== null)
  for (let at = 0; at < lines.length; at += 1) {
    const path = keyPathOf(lines[at])
    if (path !== null) inGameKey = isGameKey(path)
    else if (inGameKey && REG_SAVE_VALUE.test(lines[at])) return valueText(lines, at)
  }
  return null
}
