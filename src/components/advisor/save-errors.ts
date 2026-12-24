/**
 * The files the import reads: a text file with the save, a Windows .reg export or Wine's user.reg
 * (Steam Deck, Linux), and a Mac preferences file (.plist). The file chooser offers these types.
 */
export const SAVE_FILE_ACCEPT = '.txt,.reg,.plist'
const SAVE_FILE_NAME = /\.(?:txt|reg|plist)$/i

/** Whether a dropped or picked file is of a type the import reads (by its name). */
export const isSaveFileName = (name: string): boolean => SAVE_FILE_NAME.test(name)

/** A dropped or picked file of any other type; it is not read at all. */
export class SaveFileTypeError extends Error {
  constructor() {
    super('only .txt, .reg and .plist files are read')
    this.name = 'SaveFileTypeError'
  }
}
