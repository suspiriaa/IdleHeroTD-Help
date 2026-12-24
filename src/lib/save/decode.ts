// Turns what the player hands over (pasted text, or the bytes of a dropped .txt file, a Windows .reg
// export, Wine's user.reg or a Mac .plist) into the decoded save object: Base64 -> gzip -> JSON,
// with the personal fields dropped right after parsing. From a container only the save value is
// read (registry.ts, plist.ts). Browser APIs only (atob, DecompressionStream, TextDecoder, Blob), so
// the page and the Node script share this code. No error carries text of the save: messages are
// fixed sentences, and no error has a `cause`, because the parser's own message quotes the text
// around the bad token.
import { dropPersonalData } from './personal'
import { isBinaryPlist, looksLikeXml, saveFromBinaryPlist, saveFromXmlPlist } from './plist'
import { REG_FILE_MARK, extractSaveFromReg } from './registry'
import { SaveDecodeError } from './save-error'
import { utf16BigEndianText } from './stored-value'
import type { RawSave } from './types'

export { extractSaveFromReg } from './registry'
export { SaveDecodeError } from './save-error'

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

const noSaveValue = (container: string) => new SaveDecodeError('not-idleherotd', `the ${container} has no NewUserData value`)

/**
 * The save text a file's bytes hold. A binary property list (a Mac preferences file) is not text:
 * its save value is returned (see plist.ts). Any other file is text: UTF-16LE or UTF-16BE when a
 * byte order mark says so, otherwise UTF-8 (a UTF-8 mark is dropped). Registry exports are
 * UTF-16LE, Wine's user.reg is UTF-8; a clipboard dump may be any of them.
 * @throws SaveDecodeError not-idleherotd for a binary property list without a readable save value
 */
export function saveTextFromBytes(bytes: Uint8Array): string {
  if (isBinaryPlist(bytes)) {
    const save = saveFromBinaryPlist(bytes)
    if (save === null) throw noSaveValue('property list')
    return save
  }
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes.subarray(2))
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return utf16BigEndianText(bytes.subarray(2))
  return new TextDecoder('utf-8').decode(bytes)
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
  if (REG_FILE_MARK.test(text)) throw noSaveValue('registry file')
  if (looksLikeXml(text)) {
    const fromPlist = saveFromXmlPlist(text)
    if (fromPlist === null) throw noSaveValue('property list')
    return fromPlist
  }
  return text
}

/**
 * Decodes the text of a save: the Base64 line from PowerShell, the contents of a .txt file, a whole
 * .reg export or Wine user.reg, or an XML .plist (only the save value of a container is read). The
 * result has no personal field and no name the player typed (see personal.ts).
 * @throws SaveDecodeError with code not-base64, not-gzip, not-json, not-idleherotd or too-large
 */
export async function decodeSaveText(text: string): Promise<RawSave> {
  const base64 = cleanBase64Text(base64Source(text))
  const json = await gunzipToText(bytesFromBase64(base64))
  return parseSaveJson(json)
}
