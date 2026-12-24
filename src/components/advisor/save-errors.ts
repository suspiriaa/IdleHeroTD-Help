/** A dropped or picked file that is neither .txt nor .reg; it is not read at all. */
export class SaveFileTypeError extends Error {
  constructor() {
    super('only .txt and .reg files are read')
    this.name = 'SaveFileTypeError'
  }
}
