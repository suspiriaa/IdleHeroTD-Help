// `npm run save:decode`: decodes the save into forensics/NewUserData.v17.json (local, git-ignored),
// with the personal fields and the names the player typed dropped, using the same code the page uses
// (src/lib/save/decode.ts).
//
//   node scripts/decode-reg-save.mjs                  reads the live registry value, read-only
//   node scripts/decode-reg-save.mjs <file>           reads a .reg export or a .txt with the Base64 text
//   node scripts/decode-reg-save.mjs [<file>] --out <json file under forensics/>
//
// The registry is only queried (`reg.exe query`, by its full path), never written. Nothing but the
// save value is requested, and nothing of the input is echoed. The output stays under forensics/
// (git-ignored): any other --out path is refused. Exit codes: 0 written, 1 failed, 2 bad arguments.
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs, promisify } from 'node:util'
import { loadTsModule } from './lib/load-engine.mjs'
import { REG_EXE } from './lib/reg-exe.mjs'

export { REG_EXE }

const ROOT = path.resolve(import.meta.dirname, '..')
const FORENSICS_DIR = path.join(ROOT, 'forensics')
const DEFAULT_OUTPUT = path.join(FORENSICS_DIR, 'NewUserData.v17.json')
const REGISTRY_KEY = 'HKCU\\Software\\Swell Games LLC\\IdleHeroTD'
const SAVE_VALUE_PREFIX = 'NewUserData_h'
const MAX_QUERY_BYTES = 64 * 1024 * 1024
const USAGE = 'Usage: node scripts/decode-reg-save.mjs [<.reg or .txt file>] [--out <json file under forensics/>]'

// One line of `reg query` output: name, registry type, data.
const SAVE_VALUE_LINE = /^[ \t]*NewUserData_h\d+[ \t]+(REG_\w+)[ \t]+(.*?)[ \t]*$/m

const execFileAsync = promisify(execFile)

/**
 * The Base64 text of the save from `reg query` output, or null when the output has no save value.
 * The value is REG_BINARY: the ASCII Base64 text, then a NUL byte.
 */
export function savedBase64FromRegQuery(output) {
  const match = SAVE_VALUE_LINE.exec(output)
  if (!match) return null
  const [, type, data] = match
  if (type !== 'REG_BINARY') throw new Error(`the ${SAVE_VALUE_PREFIX}* registry value is ${type}, expected REG_BINARY`)
  if (data.length % 2 !== 0 || !/^[0-9a-fA-F]*$/.test(data)) throw new Error('the registry value is not a hex byte list')
  return Buffer.from(data, 'hex').toString('latin1').replace(/\0+$/, '')
}

// Only the save value is asked for: other values under the key hold account identifiers.
async function queryRegistry() {
  if (process.platform !== 'win32') throw new Error('reg.exe is only available on Windows; pass a .reg or .txt file instead')
  try {
    const { stdout } = await execFileAsync(REG_EXE, ['query', REGISTRY_KEY, '/f', SAVE_VALUE_PREFIX, '/c'], {
      encoding: 'utf8',
      maxBuffer: MAX_QUERY_BYTES,
    })
    return stdout
  } catch (error) {
    if (error.code === 1) throw new Error('no save value in the registry; run the game once, or pass a .reg or .txt file')
    throw new Error(`reg.exe query failed (${error.code ?? 'unknown'})`)
  }
}

async function readSaveText(inputFile, saveTextFromBytes) {
  if (inputFile) {
    try {
      return saveTextFromBytes(fs.readFileSync(inputFile))
    } catch (error) {
      throw new Error(`cannot read the input file (${error.code ?? 'unknown'})`)
    }
  }
  const base64 = savedBase64FromRegQuery(await queryRegistry())
  if (base64 === null) throw new Error('no save value in the registry; run the game once, or pass a .reg or .txt file')
  return base64
}

/** True for a file path inside forensics/, the git-ignored folder the decoded save never leaves. */
export function isInsideForensics(file) {
  const relative = path.relative(FORENSICS_DIR, path.resolve(file))
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative)
}

const shownPath = (file) => (path.relative(ROOT, file).startsWith('..') ? path.basename(file) : path.relative(ROOT, file))

async function main(argv) {
  let parsed
  try {
    parsed = parseArgs({ args: argv, options: { out: { type: 'string' } }, allowPositionals: true })
  } catch (error) {
    return fail(2, `${error.message}\n${USAGE}`)
  }
  if (parsed.positionals.length > 1) return fail(2, USAGE)
  const output = path.resolve(parsed.values.out ?? DEFAULT_OUTPUT)
  if (!isInsideForensics(output)) return fail(2, `--out must name a file under forensics/ (git-ignored)\n${USAGE}`)

  const { decodeSaveText, saveTextFromBytes } = await loadTsModule('src/lib/save/decode.ts')
  const text = await readSaveText(parsed.positionals[0], saveTextFromBytes)
  const save = await decodeSaveText(text)

  fs.mkdirSync(path.dirname(output), { recursive: true })
  fs.writeFileSync(output, JSON.stringify(save))
  console.log(`Decoded ${Object.keys(save).length} fields; personal fields and typed names dropped.`)
  console.log(`Wrote ${shownPath(output)}`)
  return 0
}

function fail(code, message) {
  console.error(message)
  return code
}

function describeFailure(error) {
  return error.code ? `Cannot decode the save (${error.code}): ${error.message}` : `Cannot read the save: ${error.message}`
}

function isMainModule() {
  const entry = process.argv[1]
  if (!entry) return false
  return fs.realpathSync(entry) === fs.realpathSync(fileURLToPath(import.meta.url))
}

if (isMainModule()) {
  main(process.argv.slice(2)).then(
    (code) => {
      process.exitCode = code
    },
    (error) => {
      process.exitCode = fail(1, describeFailure(error))
    },
  )
}
