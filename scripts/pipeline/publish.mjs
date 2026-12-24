// Writes the pipeline's outputs: data files, and a folder of pictures, replaced together.
// Everything new is prepared next to its target first; the old versions are kept until every new
// one is in place, and put back if any step fails.
import fs from 'node:fs'
import path from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'

const DEFAULT_ATTEMPTS = 5
const DEFAULT_DELAY_MS = 100
// A renamed folder can be held for a moment by a virus scanner, the indexer or an open Explorer
// window; Windows reports that as one of these (a missing path or a full disk never is transient).
const TRANSIENT_RENAME_CODES = new Set(['EPERM', 'EBUSY', 'EACCES'])
// Deleting a folder hits the same transient errors; fs.rmSync retries them itself.
const REMOVE_OPTIONS = { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }

/**
 * @typedef {object} RetryOptions
 * @property {(from: string, to: string) => Promise<void>} [rename] defaults to fs.promises.rename
 * @property {number} [attempts] tries in all, default 5
 * @property {number} [delayMs] wait after the first failure, default 100; it grows with every try
 */

/**
 * Renames, trying again after the errors Windows raises while a folder is briefly in use.
 * @param {string} from
 * @param {string} to
 * @param {RetryOptions} [options]
 */
export async function renameWithRetry(from, to, { rename = fs.promises.rename, attempts = DEFAULT_ATTEMPTS, delayMs = DEFAULT_DELAY_MS } = {}) {
  for (let attempt = 1; ; attempt += 1) {
    try {
      await rename(from, to)
      return
    } catch (error) {
      if (!TRANSIENT_RENAME_CODES.has(error.code) || attempt >= attempts) throw error
      await sleep(delayMs * attempt)
    }
  }
}

/**
 * Writes next to the target and renames, so readers see the old or the new file, never half of one.
 * @param {string} file
 * @param {string | Buffer} content
 */
export function writeFileAtomically(file, content) {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  const tempFile = `${file}.tmp-${process.pid}`
  try {
    fs.writeFileSync(tempFile, content)
    fs.renameSync(tempFile, file)
  } catch (error) {
    fs.rmSync(tempFile, { force: true })
    throw error
  }
}

/**
 * @param {string} dir
 * @param {string[]} relativePaths slash-separated paths below dir
 * @returns {string[]} those that are not files in dir
 */
export function findMissingFiles(dir, relativePaths) {
  return relativePaths.filter((relative) => !fs.statSync(path.join(dir, relative), { throwIfNoEntry: false })?.isFile())
}

const removeTree = (dir) => fs.rmSync(dir, REMOVE_OPTIONS)

// ---- folder swap ----

// Deletes the kept old version. The new one is already in place, so a failure to delete is a warning.
function removalWarnings(target, backup) {
  try {
    removeTree(backup)
    return []
  } catch (error) {
    return [`The previous ${target} could not be deleted and was left at ${backup}: ${error.message}`]
  }
}

// Copies source next to target, then moves the old target aside and the copy into place.
async function swapByRename({ target, source }, { staged, backup }, hadOld, retry) {
  removeTree(staged)
  removeTree(backup)
  try {
    fs.cpSync(source, staged, { recursive: true })
    if (hadOld) await renameWithRetry(target, backup, retry)
    await renameWithRetry(staged, target, retry)
  } catch (error) {
    await restoreAfterFailedSwap({ target, staged, backup, hadOld }, error, retry)
    throw error
  }

  return {
    commit: () => removalWarnings(target, backup),
    async rollback() {
      await renameWithRetry(target, staged, retry)
      if (hadOld) await renameWithRetry(backup, target, retry)
      removeTree(staged)
    },
  }
}

async function restoreAfterFailedSwap({ target, staged, backup, hadOld }, cause, retry) {
  try {
    if (hadOld && !fs.existsSync(target) && fs.existsSync(backup)) await renameWithRetry(backup, target, retry)
    removeTree(staged)
  } catch (restoreError) {
    throw new Error(`${cause.message} (and the previous ${target} could not be put back, it is at ${backup}: ${restoreError.message})`, { cause })
  }
}

const emptyDirectory = (dir) => {
  for (const name of fs.readdirSync(dir)) removeTree(path.join(dir, name))
}

// Windows refuses to rename a folder that a watcher holds open (a running dev server, an editor, an
// indexer), however often it is retried. The folder itself can stay, though: its content is replaced
// in place, with a copy of the old content kept for restoring.
function replaceInPlace({ target, source }, { backup }, hadOld) {
  removeTree(backup)
  fs.mkdirSync(target, { recursive: true })
  fs.cpSync(target, backup, { recursive: true })
  const restore = () => {
    if (hadOld) {
      emptyDirectory(target)
      fs.cpSync(backup, target, { recursive: true })
    } else {
      removeTree(target)
    }
    removeTree(backup)
  }

  try {
    emptyDirectory(target)
    fs.cpSync(source, target, { recursive: true })
  } catch (error) {
    try {
      restore()
    } catch (restoreError) {
      throw new Error(`${error.message} (and the previous content of ${target} could not be put back, a copy is at ${backup}: ${restoreError.message})`, { cause: error })
    }
    throw error
  }

  return { commit: () => removalWarnings(target, backup), rollback: async () => restore() }
}

/**
 * Replaces target with a copy of source: by renaming when the folder can be renamed, otherwise in
 * place. Resolves to commit() and rollback() for the caller to finish or undo the swap.
 */
async function swapDirectory(directory, retry) {
  const { target } = directory
  const paths = { staged: `${target}.tmp-${process.pid}`, backup: `${target}.old-${process.pid}` }
  const hadOld = fs.existsSync(target)
  fs.mkdirSync(path.dirname(target), { recursive: true })
  try {
    return await swapByRename(directory, paths, hadOld, retry)
  } catch (error) {
    if (!TRANSIENT_RENAME_CODES.has(error.code)) throw error
    return replaceInPlace(directory, paths, hadOld)
  }
}

// ---- file writes ----

function readIfExists(file) {
  return fs.existsSync(file) ? fs.readFileSync(file) : null
}

// Puts a file back as it was: its old bytes, or gone if it did not exist.
function restoreFile(file, previous) {
  if (previous === null) fs.rmSync(file, { force: true })
  else writeFileAtomically(file, previous)
}

function undoAll(undoSteps) {
  const failures = []
  for (const undo of [...undoSteps].reverse()) {
    try {
      undo.run()
    } catch (error) {
      failures.push(`${undo.name}: ${error.message}`)
    }
  }
  return failures
}

/**
 * Replaces a folder and any number of files together. The folder is swapped first (the step most
 * likely to fail), then the files are written in the given order. If any step fails, everything
 * already replaced is put back and the error is thrown, so the old outputs are all still there.
 * @param {{ files: { file: string, text: string }[], directory?: { target: string, source: string } }} outputs
 *   directory.source is copied to directory.target, which replaces what was there
 * @param {RetryOptions} [retry]
 * @returns {Promise<{ warnings: string[] }>} warnings are leftovers that did not affect the outputs
 */
export async function publishOutputs({ files, directory }, retry = {}) {
  const undoSteps = []
  let swap = null
  try {
    if (directory) swap = await swapDirectory(directory, retry)
    for (const { file, text } of files) {
      const previous = readIfExists(file)
      writeFileAtomically(file, text)
      undoSteps.push({ name: file, run: () => restoreFile(file, previous) })
    }
  } catch (error) {
    const failures = undoAll(undoSteps)
    if (swap) {
      try {
        await swap.rollback()
      } catch (rollbackError) {
        failures.push(`${directory.target}: ${rollbackError.message}`)
      }
    }
    if (failures.length === 0) throw error
    throw new Error(`${error.message} (and could not be restored: ${failures.join('; ')})`, { cause: error })
  }
  return { warnings: swap ? swap.commit() : [] }
}
