// How the game's save string is stored as bytes. The game writes it with
// PlayerPrefs.SetString("NewUserData", <Base64 text>) (bt::saveData IL_036D-IL_0374, build c597…),
// and Unity keeps a PlayerPrefs string on Windows as UTF-8 bytes with a trailing NUL (the registry
// value of a .reg export or of Wine's user.reg). A Mac preferences file may hold the same bytes as a
// data value; see plist.ts.

/** The 11-character key the game saves under; Windows appends `_h` and a hash of it (see registry.ts). */
export const SAVE_KEY = 'NewUserData'

/** The text of a stored string value: its UTF-8 bytes, the trailing NULs dropped. */
export function storedValueText(bytes: Uint8Array): string {
  let end = bytes.length
  while (end > 0 && bytes[end - 1] === 0) end -= 1
  return new TextDecoder('utf-8').decode(bytes.subarray(0, end))
}

/**
 * Text of UTF-16 big-endian bytes. The bytes are swapped and read as UTF-16LE, which every
 * TextDecoder has (Node builds without full ICU lack 'utf-16be'). An odd last byte is dropped.
 */
export function utf16BigEndianText(bytes: Uint8Array): string {
  const swapped = new Uint8Array(bytes.length - (bytes.length % 2))
  for (let at = 0; at < swapped.length; at += 2) {
    swapped[at] = bytes[at + 1]
    swapped[at + 1] = bytes[at]
  }
  return new TextDecoder('utf-16le').decode(swapped)
}
