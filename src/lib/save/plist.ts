// The save in a Mac preferences file. Unity keeps PlayerPrefs on macOS in a property list in
// ~/Library/Preferences/ named after the app's bundle identifier (Unity's PlayerPrefs reference),
// one entry per key, binary ("bplist00") as macOS writes it, or XML when a tool converted it.
//
// Verified in the game's code (build c597…): the save is PlayerPrefs.SetString("NewUserData", <Base64
// of the gzip of the JSON>) (bt::saveData IL_036D-IL_0374, 103 call sites) and it is loaded back by
// PlayerPrefs.GetString("NewUserData", "") (hu/<beginServerLogin>d__91::MoveNext IL_020A-IL_0215);
// no ObscuredPrefs and no platform branch on that path. The Base64-looking key literals beside other
// PlayerPrefs calls are obfuscator clones without a call site (bt::nur, bt::npn IL_0374), not keys.
// Reasoned, not checked on a Mac save (only the Windows build was read): the Mac build runs the same
// code, and Unity stores the key as it is on macOS (the `_h<hash>` suffix is Windows-only), so the
// entry is `NewUserData`. Unity's choice of plist type for a string is not documented: a string
// value and a data value (the bytes of the text, as in the Windows registry) are both read.
//
// Only that one entry is read. The other entries (other preferences, sign-in tokens) are passed over
// without being decoded, and every error is a fixed sentence.
import { SaveDecodeError } from './save-error'
import { SAVE_KEY, storedValueText, utf16BigEndianText } from './stored-value'

const BINARY_MAGIC = 'bplist00'
const HEADER_SIZE = 8
const TRAILER_SIZE = 32
const MAX_INT_SIZE = 8

// Object types of the binary format: the high nibble of an object's first byte.
const TYPE_INT = 0x1
const TYPE_DATA = 0x4
const TYPE_ASCII = 0x5
const TYPE_UTF16 = 0x6
const TYPE_DICT = 0xd
/** A low nibble of 0xF: the count follows as an int object. */
const COUNT_FOLLOWS = 0xf

const damaged = () => new SaveDecodeError('not-idleherotd', 'the property list cannot be read')

/** Whether the bytes are a binary property list. */
export function isBinaryPlist(bytes: Uint8Array): boolean {
  if (bytes.length < BINARY_MAGIC.length) return false
  for (let at = 0; at < BINARY_MAGIC.length; at += 1) {
    if (bytes[at] !== BINARY_MAGIC.charCodeAt(at)) return false
  }
  return true
}

// ---- binary property list ----

interface BinaryPlist {
  bytes: Uint8Array
  offsetSize: number
  refSize: number
  count: number
  top: number
  /** Where the offset table starts; every object lies between the header and it. */
  tableAt: number
}

/** A big-endian unsigned int of `size` bytes inside the file, or the file is damaged. */
function readUInt(bytes: Uint8Array, at: number, size: number): number {
  if (at < 0 || size < 1 || size > MAX_INT_SIZE || at + size > bytes.length) throw damaged()
  let value = 0
  for (let index = 0; index < size; index += 1) value = value * 256 + bytes[at + index]
  if (!Number.isSafeInteger(value)) throw damaged()
  return value
}

function openBinary(bytes: Uint8Array): BinaryPlist {
  if (bytes.length < HEADER_SIZE + TRAILER_SIZE) throw damaged()
  const trailerAt = bytes.length - TRAILER_SIZE
  const offsetSize = bytes[trailerAt + 6]
  const refSize = bytes[trailerAt + 7]
  const count = readUInt(bytes, trailerAt + 8, 8)
  const top = readUInt(bytes, trailerAt + 16, 8)
  const tableAt = readUInt(bytes, trailerAt + 24, 8)
  const sizesFit = offsetSize >= 1 && offsetSize <= MAX_INT_SIZE && refSize >= 1 && refSize <= MAX_INT_SIZE
  const tableFits = tableAt >= HEADER_SIZE && count >= 1 && count <= (trailerAt - tableAt) / offsetSize
  if (!sizesFit || !tableFits || top >= count) throw damaged()
  return { bytes, offsetSize, refSize, count, top, tableAt }
}

interface BinaryObject {
  type: number
  /** The count of the object (bytes, characters or entries); 0 for an object without one. */
  length: number
  /** Where the object's contents start. */
  start: number
}

function objectAt(plist: BinaryPlist, index: number): BinaryObject {
  if (!Number.isInteger(index) || index < 0 || index >= plist.count) throw damaged()
  const { bytes, tableAt } = plist
  const at = readUInt(bytes, tableAt + index * plist.offsetSize, plist.offsetSize)
  if (at < HEADER_SIZE || at >= tableAt) throw damaged()
  const marker = bytes[at]
  const type = marker >> 4
  const info = marker & 0xf
  if (info !== COUNT_FOLLOWS) return { type, length: info, start: at + 1 }
  if (at + 1 >= tableAt || bytes[at + 1] >> 4 !== TYPE_INT) throw damaged()
  const size = 2 ** (bytes[at + 1] & 0xf)
  return { type, length: readUInt(bytes, at + 2, size), start: at + 2 + size }
}

// The bytes of an object's contents, which must end before the offset table.
function contents(plist: BinaryPlist, object: BinaryObject, unit: number): Uint8Array {
  const end = object.start + object.length * unit
  if (end > plist.tableAt) throw damaged()
  return plist.bytes.subarray(object.start, end)
}

/** The text of a string object (ASCII or UTF-16), or null for any other object. */
function binaryString(plist: BinaryPlist, object: BinaryObject): string | null {
  if (object.type === TYPE_ASCII) return new TextDecoder('utf-8').decode(contents(plist, object, 1))
  if (object.type === TYPE_UTF16) return utf16BigEndianText(contents(plist, object, 2))
  return null
}

function isSaveKey(plist: BinaryPlist, object: BinaryObject): boolean {
  // A key of another length is passed over without decoding it.
  return object.length === SAVE_KEY.length && binaryString(plist, object) === SAVE_KEY
}

/**
 * The save's Base64 text in a binary property list: the `NewUserData` entry of its top dict, a
 * string or the bytes of the text. Null when the file has no such entry or it holds something else.
 * @throws SaveDecodeError not-idleherotd when the file is not a readable binary property list
 */
export function saveFromBinaryPlist(bytes: Uint8Array): string | null {
  const plist = openBinary(bytes)
  const dict = objectAt(plist, plist.top)
  if (dict.type !== TYPE_DICT) return null
  const refs = contents(plist, dict, 2 * plist.refSize)
  const refAt = (index: number) => readUInt(refs, index * plist.refSize, plist.refSize)
  for (let entry = 0; entry < dict.length; entry += 1) {
    if (!isSaveKey(plist, objectAt(plist, refAt(entry)))) continue
    const value = objectAt(plist, refAt(dict.length + entry))
    if (value.type === TYPE_DATA) return storedValueText(contents(plist, value, 1))
    return binaryString(plist, value)
  }
  return null
}

// ---- XML property list ----

interface Tag {
  name: string
  closing: boolean
  /** A tag that closes itself, such as `<true/>` or `<dict/>`. */
  empty: boolean
  /** Where the tag starts and where the text after it starts. */
  start: number
  end: number
}

const CONTAINERS = new Set(['dict', 'array'])
const ENTITY = /&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g
const NAMED_ENTITIES: Readonly<Record<string, string>> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** Whether a text is XML, so it can only be a property list here (a Base64 save never starts with `<`). */
export function looksLikeXml(text: string): boolean {
  return text.trimStart().startsWith('<')
}

function decodeEntities(text: string): string {
  return text.replace(ENTITY, (_match, entity: string) => {
    if (!entity.startsWith('#')) return NAMED_ENTITIES[entity]
    const code = entity[1] === 'x' ? Number.parseInt(entity.slice(2), 16) : Number.parseInt(entity.slice(1), 10)
    if (!(code >= 0 && code <= 0x10ffff)) throw damaged()
    return String.fromCodePoint(code)
  })
}

// Skips what is not an element: the XML declaration, comments and the DOCTYPE line.
function skipMarkup(text: string, at: number): number | null {
  const ends: ReadonlyArray<[string, string]> = [['<?', '?>'], ['<!--', '-->'], ['<!', '>']]
  for (const [open, close] of ends) {
    if (!text.startsWith(open, at)) continue
    const end = text.indexOf(close, at + open.length)
    if (end === -1) throw damaged()
    return end + close.length
  }
  return null
}

/** The next element tag at or after `from`, or the file is damaged. */
function nextTag(text: string, from: number): Tag {
  let at = text.indexOf('<', from)
  for (;;) {
    if (at === -1) throw damaged()
    const skipped = skipMarkup(text, at)
    if (skipped === null) break
    at = text.indexOf('<', skipped)
  }
  const end = text.indexOf('>', at)
  if (end === -1) throw damaged()
  const inner = text.slice(at + 1, end).trim()
  const closing = inner.startsWith('/')
  const empty = !closing && inner.endsWith('/')
  const name = inner.slice(closing ? 1 : 0, empty ? -1 : undefined).trim().split(/\s/, 1)[0]
  return { name, closing, empty, start: at, end: end + 1 }
}

interface Span {
  /** Where the element's text starts and ends (escaped as in the file), and where the element ends. */
  from: number
  to: number
  end: number
}

// The span of a simple element (key, string, data, number, date) that `open` starts; its text has no
// tag. The text is not decoded here, so a value that is passed over is never read.
function elementSpan(text: string, open: Tag): Span {
  if (open.empty) return { from: open.end, to: open.end, end: open.end }
  const close = nextTag(text, open.end)
  if (!close.closing || close.name !== open.name || text.indexOf('<', open.end) !== close.start) throw damaged()
  return { from: open.end, to: close.start, end: close.end }
}

const spanText = (text: string, span: Span) => decodeEntities(text.slice(span.from, span.to))

// Past the dict or array that `open` starts, counting the containers inside it (no recursion).
function skipContainer(text: string, open: Tag): number {
  let depth = 1
  let at = open.end
  while (depth > 0) {
    const tag = nextTag(text, at)
    if (CONTAINERS.has(tag.name) && !tag.empty) depth += tag.closing ? -1 : 1
    at = tag.end
  }
  return at
}

function bytesOfBase64(text: string): Uint8Array {
  let binary: string
  try {
    binary = atob(text.replace(/\s+/g, ''))
  } catch {
    throw damaged()
  }
  const bytes = new Uint8Array(binary.length)
  for (let at = 0; at < binary.length; at += 1) bytes[at] = binary.charCodeAt(at)
  return bytes
}

/**
 * The save's Base64 text in an XML property list: the `NewUserData` entry of its top dict, a
 * string or a data value. Null when the file has no such entry or it holds something else.
 * @throws SaveDecodeError not-idleherotd when the text is not a readable XML property list
 */
export function saveFromXmlPlist(text: string): string | null {
  const root = nextTag(text, 0)
  if (root.name !== 'plist' || root.closing || root.empty) throw damaged()
  const dict = nextTag(text, root.end)
  if (dict.name !== 'dict' || dict.closing) throw damaged()
  if (dict.empty) return null

  let at = dict.end
  for (;;) {
    const key = nextTag(text, at)
    if (key.closing && key.name === 'dict') return null
    if (key.name !== 'key' || key.closing) throw damaged()
    const name = elementSpan(text, key)
    const value = nextTag(text, name.end)
    if (value.closing) throw damaged()
    if (spanText(text, name) === SAVE_KEY) {
      if (value.name === 'string') return spanText(text, elementSpan(text, value))
      if (value.name === 'data') return storedValueText(bytesOfBase64(spanText(text, elementSpan(text, value))))
      return null
    }
    at = CONTAINERS.has(value.name) && !value.empty ? skipContainer(text, value) : elementSpan(text, value).end
  }
}
