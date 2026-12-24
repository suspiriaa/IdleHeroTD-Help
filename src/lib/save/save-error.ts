import type { SaveDecodeErrorCode } from './types'

/**
 * A save that cannot be read. The message is a fixed sentence and there is never a `cause`: no error
 * may carry text of the save or of the file around it (a parser's own message quotes that text).
 */
export class SaveDecodeError extends Error {
  readonly code: SaveDecodeErrorCode

  constructor(code: SaveDecodeErrorCode, message: string) {
    super(message)
    this.name = 'SaveDecodeError'
    this.code = code
  }
}
