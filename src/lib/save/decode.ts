// Turns what the player hands over (pasted text, or the bytes of a dropped .txt / .reg file) into the
// decoded save object: Base64 -> gzip -> JSON, with the personal fields dropped right after parsing.
// Browser APIs only (atob, DecompressionStream, TextDecoder, Blob), so the page and the Node script
// share this code. No error carries text of the save: messages are fixed sentences, and no error
// has a `cause`, because the parser's own message quotes the text around the bad token.
import { dropPersonalData } from './personal'
import type { RawSave, SaveDecodeErrorCode } from './types'

/**
 * Keys that every build of the game has had; a JSON object without them is some other file.
 * Keys added in later builds (such as the hero lists) do not belong here: an older save still
 * has to reach the old-version warning.
 */
const SAVE_MARKER_FIELDS = ['statHighestWave', 'lastVersionPlayed']

/** The unpacked save is cut off past this size. A save is under 7 MB; a gzip bomb is far larger. */
export const MAX_UNPACKED_BYTES = 64 * 1024 * 1024

const GZIP_MAGIC = [0x1f, 0x8b]
const BASE64_TEXT = /^[A-Za-z0-9+/]+={0,2}$/
/** The registry line of the save value; continuation lines of its hex bytes follow it. */
const REG_SAVE_VALUE = /^[ \t]*"NewUserData_h\d+"=hex:(.*)$/
const REG_EXPORT_MARK = /^[ \t]*Windows Registry Editor|^[ \t]*\[HKEY_/im
const HEX_BYTE = /^[0-9a-fA-F]{1,2}$/

export class SaveDecodeError extends Error {
  readonly code: SaveDecodeErrorCode

  constructor(code: SaveDecodeErrorCode, message: string) {
    super(message)
    this.name = 'SaveDecodeError'
    this.code = code
  }
}

function swapBytePairs(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  const swapped = new Uint8Array(bytes.length - (bytes.length % 2))
  for (let at = 0; at < swapped.length; at += 2) {
    swapped[at] = bytes[at + 1]
    swapped[at + 1] = bytes[at]
  }
  return swapped
}

/**
 * Text of a file's bytes: UTF-16LE or UTF-16BE when a byte order mark says so, otherwise UTF-8
 * (a UTF-8 mark is dropped). Registry exports are UTF-16LE; a clipboard dump may be any of them.
 */
export function saveTextFromBytes(bytes: Uint8Array): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16le').decode(swapBytePairs(bytes.subarray(2)))
  return new TextDecoder('utf-8').decode(bytes)
}

function textFromHexBytes(hexList: string): string {
  const tokens = hexList.split(',').map((token) => token.trim()).filter(Boolean)
  const bytes = new Uint8Array(tokens.length)
  tokens.forEach((token, index) => {
    if (!HEX_BYTE.test(token)) throw new SaveDecodeError('not-base64', 'the registry value is not a list of hex bytes')
    bytes[index] = Number.parseInt(token, 16)
  })
  let end = bytes.length
  while (end > 0 && bytes[end - 1] === 0) end -= 1
  return new TextDecoder('utf-8').decode(bytes.subarray(0, end))
}

/**
 * The Base64 text stored in the `"NewUserData_h<digits>"=hex:` value of a `.reg` export, or null
 * when the export has no such value. Only that value's own lines are read.
 */
export function extractSaveFromReg(text: string): string | null {
  const lines = text.split(/\r?\n/)
  const start = lines.findIndex((line) => REG_SAVE_VALUE.test(line))
  if (start === -1) return null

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

// Surrounding quotes, whitespace, line breaks and NULs are not part of the Base64 text.
function cleanBase64Text(text: string): string {
  const compact = text.replace(/[\0\s]+/g, '')
  let start = 0
  let end = compact.length
  while (start < end && (compact[start] === '"' || compact[start] === "'")) start += 1
  while (end > start && (compact[end - 1] === '"' || compact[end - 1] === "'")) end -= 1
  return compact.slice(start, end)
}

function bytesFromBase64(text: string): Uint8Array<ArrayBuffer> {
  if (!BASE64_TEXT.test(text) || text.length % 4 === 1) {
    throw new SaveDecodeError('not-base64', text ? 'the text is not Base64' : 'the text is empty')
  }
  let binary: string
  try {
    binary = atob(text)
  } catch {
    throw new SaveDecodeError('not-base64', 'the text is not Base64')
  }
  const bytes = new Uint8Array(binary.length)
  for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at)
  return bytes
}

// Reads the unpacked stream piece by piece and stops once it passes MAX_UNPACKED_BYTES.
async function unpackGzip(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  const reader = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader()
  const decoder = new TextDecoder('utf-8')
  const pieces: string[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.length
    if (total > MAX_UNPACKED_BYTES) {
      // Not awaited: the size is already known to be too large, and a failing cancel changes nothing.
      reader.cancel().catch(() => undefined)
      throw new SaveDecodeError('too-large', 'the unpacked data is larger than any save')
    }
    pieces.push(decoder.decode(value, { stream: true }))
  }
  pieces.push(decoder.decode())
  return pieces.join('')
}

async function gunzipToText(bytes: Uint8Array<ArrayBuffer>): Promise<string> {
  if (bytes.length < 2 || bytes[0] !== GZIP_MAGIC[0] || bytes[1] !== GZIP_MAGIC[1]) {
    throw new SaveDecodeError('not-gzip', 'the data is not gzip')
  }
  try {
    return await unpackGzip(bytes)
  } catch (error) {
    if (error instanceof SaveDecodeError) throw error
    throw new SaveDecodeError('not-gzip', 'the gzip data is damaged or cut short')
  }
}

function parseSaveJson(json: string): RawSave {
  let parsed: unknown
  try {
    parsed = JSON.parse(json)
  } catch {
    throw new SaveDecodeError('not-json', 'the unpacked data is not JSON')
  }
  const save = dropPersonalData(parsed)
  const isObject = typeof save === 'object' && save !== null && !Array.isArray(save)
  const missing = isObject ? SAVE_MARKER_FIELDS.filter((field) => !Object.hasOwn(save, field)) : SAVE_MARKER_FIELDS
  if (!isObject || missing.length > 0) {
    throw new SaveDecodeError('not-idleherotd', `not an Idle Hero TD save; missing ${missing.join(', ')}`)
  }
  return save as RawSave
}

function base64Source(text: string): string {
  const fromReg = extractSaveFromReg(text)
  if (fromReg !== null) return fromReg
  if (REG_EXPORT_MARK.test(text)) {
    throw new SaveDecodeError('not-idleherotd', 'the registry export has no NewUserData value')
  }
  return text
}

/**
 * Decodes the text of a save: the Base64 line from PowerShell, the contents of a .txt file or a
 * whole .reg export (only its NewUserData value is read). The result has no personal field and no
 * name the player typed (see personal.ts).
 * @throws SaveDecodeError with code not-base64, not-gzip, not-json, not-idleherotd or too-large
 */
export async function decodeSaveText(text: string): Promise<RawSave> {
  const base64 = cleanBase64Text(base64Source(text))
  const json = await gunzipToText(bytesFromBase64(base64))
  return parseSaveJson(json)
}
