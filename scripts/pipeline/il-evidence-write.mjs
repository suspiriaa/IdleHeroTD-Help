// Writes the tables a remap changed, so that a failure at any step leaves every table as it was:
// 1. each new text goes to a temporary file next to its table;
// 2. each original is copied to forensics/backups/<stamp>-remap/<its path>;
// 3. the temporary files replace the tables one by one. When a replacement fails, every table already
//    replaced is copied back from the backup, the other temporary files are removed and the error is
//    thrown again; the backup stays for a person to compare.
import fs from 'node:fs'
import path from 'node:path'

const BACKUPS = path.join('forensics', 'backups')

/** A timestamp a folder name can carry: 2026-12-24T10-00-00. */
export const backupStamp = (date = new Date()) => date.toISOString().slice(0, 19).replaceAll(':', '-')

/**
 * Replaces each changed table with its new text, after backing up the originals.
 * @param {string} root  the repository
 * @param {ReadonlyArray<{ file: string, after: string }>} changed  table paths relative to root
 * @param {{ stamp?: string, renameSync?: typeof fs.renameSync, writeFileSync?: typeof fs.writeFileSync }} [options]
 *   stamp names the backup folder; renameSync and writeFileSync stand in for node:fs in tests
 * @returns {string} the backup folder
 */
export function writeTables(root, changed, options = {}) {
  const { stamp = backupStamp(), renameSync = fs.renameSync, writeFileSync = fs.writeFileSync } = options
  const backup = path.join(root, BACKUPS, `${stamp}-remap`)
  if (fs.existsSync(backup)) throw new Error(`${backup} already exists; not writing a second backup over it.`)

  const staged = changed.map(({ file, after }) => ({
    file,
    after,
    target: path.join(root, file),
    temporary: `${path.join(root, file)}.${process.pid}.tmp`,
  }))
  const removeTemporaries = () => {
    for (const { temporary } of staged) fs.rmSync(temporary, { force: true })
  }
  try {
    for (const { temporary, after } of staged) writeFileSync(temporary, after)
    for (const { file, target } of staged) {
      fs.mkdirSync(path.dirname(path.join(backup, file)), { recursive: true })
      fs.copyFileSync(target, path.join(backup, file))
    }
  } catch (error) {
    removeTemporaries()
    throw error
  }

  const replaced = []
  try {
    for (const entry of staged) {
      renameSync(entry.temporary, entry.target)
      replaced.push(entry)
    }
  } catch (error) {
    for (const { file, target } of replaced) fs.copyFileSync(path.join(backup, file), target)
    removeTemporaries()
    throw new Error(`${error.message}; every table was put back from ${backup}`, { cause: error })
  }
  return backup
}
