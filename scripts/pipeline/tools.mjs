// Builds and runs the local tools of the data pipeline: the .NET GameIl inspector (and its test
// fixture assembly) and the Python asset extractor. Read-only with respect to the game.
import { execFile } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const ROOT = path.resolve(import.meta.dirname, '..', '..')
const GAME_IL_PROJECT = path.join(ROOT, 'tools', 'GameIl', 'GameIl.csproj')
const FIXTURES_PROJECT = path.join(ROOT, 'tools', 'GameIl.Fixtures', 'GameIl.Fixtures.csproj')
const VARIANTS_PROJECT = path.join(ROOT, 'tools', 'GameIl.Fixtures.Variants', 'GameIl.Fixtures.Variants.csproj')
const MAP_FIXTURE_PROJECT = path.join(ROOT, 'tools', 'GameIl.Fixtures.Map', 'GameIl.Fixtures.Map.csproj')
const PYTHON_PATH = path.join(ROOT, '.venv', 'Scripts', 'python.exe')

const BUILD_OUTPUT_DIR = path.join('bin', 'Release', 'net8.0')
// The tools can print a lot (IL dumps, indexes); the default 1 MiB buffer would kill them.
const MAX_BUFFER_BYTES = 256 * 1024 * 1024
// A build is a few seconds; a lock older than this is abandoned whatever its owner says.
const BUILD_LOCK_STALE_MS = 10 * 60 * 1000
const BUILD_LOCK_OWNER_GRACE_MS = 5 * 1000
const BUILD_LOCK_OWNER_FILE = 'owner.pid'
const BUILD_LOCK_POLL_MS = 200

export class ToolError extends Error {
  constructor(message, details = {}) {
    super(message)
    this.name = 'ToolError'
    this.command = details.command ?? null
    this.args = details.args ?? []
    this.exitCode = details.exitCode ?? null
    this.stdout = details.stdout ?? ''
    this.stderr = details.stderr ?? ''
  }
}

function runProcess(command, args, { label, includeStdoutInError = false, env } = {}) {
  return new Promise((resolve, reject) => {
    const options = { maxBuffer: MAX_BUFFER_BYTES, windowsHide: true, encoding: 'utf8', env: { ...process.env, ...env } }
    execFile(command, args, options, (error, stdout, stderr) => {
      if (!error) {
        resolve({ stdout, stderr })
        return
      }
      const exitCode = typeof error.code === 'number' ? error.code : null
      const reason = exitCode === null ? `could not run (${error.code ?? error.message})` : `failed with exit code ${exitCode}`
      const output = [stderr.trim(), includeStdoutInError ? stdout.trim() : ''].filter(Boolean).join('\n')
      reject(
        new ToolError(`${label} ${reason}${output ? `:\n${output}` : ''}`, { command, args, exitCode, stdout, stderr }),
      )
    })
  })
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function isProcessAlive(pid) {
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error.code === 'EPERM'
  }
}

// A lock is abandoned when its owner process is gone (e.g. a test run killed mid-build), or when
// it is implausibly old. A lock without an owner file is only abandoned once the owner has had
// time to write it.
function isAbandonedLock(lockDir) {
  const stats = fs.statSync(lockDir, { throwIfNoEntry: false })
  if (!stats) return false
  const ageMs = Date.now() - stats.mtimeMs
  if (ageMs > BUILD_LOCK_STALE_MS) return true

  let ownerPid
  try {
    ownerPid = Number(fs.readFileSync(path.join(lockDir, BUILD_LOCK_OWNER_FILE), 'utf8'))
  } catch {
    return ageMs > BUILD_LOCK_OWNER_GRACE_MS
  }
  return !isProcessAlive(ownerPid)
}

// node --test runs test files in parallel processes, and several of them build the same
// project. Concurrent `dotnet build`s of one project collide on obj/ and bin/ files, so builds
// of a project take a cross-process lock (an atomically created directory).
async function withBuildLock(projectPath, task) {
  const id = crypto.createHash('sha1').update(projectPath.toLowerCase()).digest('hex').slice(0, 12)
  const lockDir = path.join(os.tmpdir(), `idlehero-build-${id}.lock`)

  for (;;) {
    try {
      fs.mkdirSync(lockDir)
      fs.writeFileSync(path.join(lockDir, BUILD_LOCK_OWNER_FILE), String(process.pid))
      break
    } catch (error) {
      if (error.code !== 'EEXIST') throw error
      if (isAbandonedLock(lockDir)) fs.rmSync(lockDir, { recursive: true, force: true })
      else await sleep(BUILD_LOCK_POLL_MS)
    }
  }

  try {
    return await task()
  } finally {
    fs.rmSync(lockDir, { recursive: true, force: true })
  }
}

const buildCache = new Map()

// Builds a project in Release once per process (per distinct set of MSBuild properties) and
// resolves to the path of its output DLL, which the caller says where to find.
function buildOnce(projectPath, outputDll, properties = []) {
  const cacheKey = [projectPath, ...properties].join('|')
  if (!buildCache.has(cacheKey)) {
    const args = ['build', projectPath, '-c', 'Release', '--nologo', '-clp:ErrorsOnly', ...properties.map((p) => `-p:${p}`)]
    const build = () =>
      runProcess('dotnet', args, {
        label: `dotnet build ${path.basename(projectPath)}${properties.length > 0 ? ` (${properties.join(', ')})` : ''}`,
        includeStdoutInError: true, // MSBuild reports compile errors on stdout
        env: { DOTNET_CLI_UI_LANGUAGE: 'en', DOTNET_CLI_TELEMETRY_OPTOUT: '1' },
      }).then(() => outputDll)
    // The lock is per project, so variants of one project are built one at a time (they share obj/project.assets.json).
    buildCache.set(cacheKey, withBuildLock(projectPath, build))
  }
  return buildCache.get(cacheKey)
}

const releaseDll = (projectPath, assemblyName) =>
  path.join(path.dirname(projectPath), BUILD_OUTPUT_DIR, `${assemblyName}.dll`)

/** Builds tools/GameIl once per process; resolves to the path of GameIl.dll. */
export function buildGameIl() {
  return buildOnce(GAME_IL_PROJECT, releaseDll(GAME_IL_PROJECT, 'GameIl'))
}

/** Builds the synthetic test assembly once per process; resolves to the path of GameIl.Fixtures.dll. */
export function buildFixtures() {
  return buildOnce(FIXTURES_PROJECT, releaseDll(FIXTURES_PROJECT, 'GameIl.Fixtures'))
}

/**
 * Builds one variant of the deliberately broken/tricky fixture assembly (see
 * tools/GameIl.Fixtures.Variants/Variants.cs) once per process; resolves to its DLL path.
 * @param {string} variant letters only, e.g. 'AmbiguousHero'
 */
export function buildFixtureVariant(variant) {
  if (!/^[A-Za-z]+$/.test(variant)) throw new TypeError(`Invalid fixture variant name: ${variant}`)
  const outputDll = path.join(path.dirname(VARIANTS_PROJECT), 'bin', variant, 'net8.0', 'GameIl.Fixtures.Variants.dll')
  return buildOnce(VARIANTS_PROJECT, outputDll, [`Variant=${variant}`])
}

/**
 * Builds one build of the il-map fixture (see tools/GameIl.Fixtures.Map/Map.cs) once per process;
 * resolves to its DLL path. 'Generic' is the Old build plus a generic class.
 * @param {'Old' | 'New' | 'Generic'} variant
 * @returns {Promise<string>}
 */
export function buildMapFixture(variant) {
  if (!['Old', 'New', 'Generic'].includes(variant)) throw new TypeError(`Invalid map fixture variant: ${variant}`)
  const outputDll = path.join(path.dirname(MAP_FIXTURE_PROJECT), 'bin', variant, 'net8.0', 'GameIl.Fixtures.Map.dll')
  return buildOnce(MAP_FIXTURE_PROJECT, outputDll, [`Variant=${variant}`])
}

/**
 * Runs `dotnet GameIl.dll ...args` (building GameIl first if needed).
 * @param {string[]} args
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
export async function runGameIl(args) {
  const gameIlDll = await buildGameIl()
  return runProcess('dotnet', [gameIlDll, ...args], { label: `GameIl ${args[0] ?? ''}`.trim() })
}

/**
 * Runs a script with the project's virtual-environment Python in isolated mode (`-I`), writing no
 * bytecode files (`-B`).
 * @param {string} scriptPath
 * @param {string[]} args
 * @returns {Promise<{ stdout: string, stderr: string }>}
 */
export function runPython(scriptPath, args) {
  return runProcess(PYTHON_PATH, ['-I', '-B', scriptPath, ...args], { label: `python ${path.basename(scriptPath)}` })
}
