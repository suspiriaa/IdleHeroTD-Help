// Locates the installed Steam copy of Idle Hero TD and reads its build identity.
// Read-only: nothing here writes to the game, Steam or the registry.
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { REG_EXE } from '../lib/reg-exe.mjs'

export const STEAM_APP_ID = '2897580'
export const DATA_DIR_NAME = 'IdleHeroTD_Data'
export const GAME_DIR_ENV = 'IDLEHERO_GAME_DIR'

const DEFAULT_STEAM_ROOT = 'C:\\Program Files (x86)\\Steam'
const STEAM_REGISTRY_KEY = 'HKCU\\Software\\Valve\\Steam'
// Where IdleHeroTD_Data can sit relative to a folder the user points at, in lookup order.
const DATA_DIR_CANDIDATES = ['.', DATA_DIR_NAME, `SteamBuild/Windows/${DATA_DIR_NAME}`]
const VDF_TOKEN = /"((?:[^"\\]|\\.)*)"|([{}])/g
const VDF_ESCAPES = { n: '\n', t: '\t' }

export class GameNotFoundError extends Error {
  constructor(message) {
    super(message)
    this.name = 'GameNotFoundError'
  }
}

// ---- Valve KeyValues (VDF) ----

function unescapeVdf(text) {
  return text.replace(/\\(.)/g, (_, char) => VDF_ESCAPES[char] ?? char)
}

/**
 * Minimal VDF reader: nested blocks become null-prototype objects, "key" "value" pairs become strings.
 * @param {string} text
 * @returns {Record<string, any>}
 */
export function parseVdf(text) {
  const root = Object.create(null)
  const stack = [root]
  let pendingKey = null

  for (const [, quoted, brace] of text.matchAll(VDF_TOKEN)) {
    const current = stack[stack.length - 1]
    if (quoted !== undefined) {
      const token = unescapeVdf(quoted)
      if (pendingKey === null) {
        pendingKey = token
      } else {
        current[pendingKey] = token
        pendingKey = null
      }
    } else if (brace === '{') {
      if (pendingKey === null) throw new Error('Malformed VDF: block without a key')
      const child = Object.create(null)
      current[pendingKey] = child
      stack.push(child)
      pendingKey = null
    } else {
      if (pendingKey !== null || stack.length === 1) throw new Error('Malformed VDF: unexpected closing brace')
      stack.pop()
    }
  }
  if (stack.length !== 1 || pendingKey !== null) throw new Error('Malformed VDF: unbalanced blocks')
  return root
}

function readTextIfExists(filePath) {
  try {
    return fs.readFileSync(filePath, 'utf8')
  } catch (error) {
    if (error.code === 'ENOENT') return null
    throw error
  }
}

function parseVdfFile(filePath, text) {
  try {
    return parseVdf(text)
  } catch (error) {
    throw new Error(`Cannot parse ${filePath}: ${error.message}`)
  }
}

function readAppState(appManifestPath) {
  const vdf = parseVdfFile(appManifestPath, fs.readFileSync(appManifestPath, 'utf8'))
  if (typeof vdf.AppState !== 'object') throw new Error(`${appManifestPath} has no AppState block`)
  return vdf.AppState
}

// ---- Steam roots and libraries ----

function pathKey(target) {
  const resolved = path.resolve(target)
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved
}

function dedupePaths(paths) {
  const seen = new Set()
  return paths.filter((candidate) => {
    const key = pathKey(candidate)
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

function readSteamPathFromRegistry() {
  if (process.platform !== 'win32') return null
  let output
  try {
    output = execFileSync(REG_EXE, ['query', STEAM_REGISTRY_KEY, '/v', 'SteamPath'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      windowsHide: true,
    })
  } catch {
    // Steam is not registered for this user (or reg.exe is unavailable): the default root still applies.
    return null
  }
  const match = /^\s*SteamPath\s+REG_SZ\s+(.+?)\s*$/m.exec(output)
  return match ? path.normalize(match[1]) : null
}

/** Steam install folders worth searching: the registry's SteamPath plus the default location, de-duplicated. */
export function defaultSteamRoots() {
  const registryRoot = readSteamPathFromRegistry()
  return dedupePaths(registryRoot ? [registryRoot, DEFAULT_STEAM_ROOT] : [DEFAULT_STEAM_ROOT])
}

// A Steam root is always a library itself; libraryfolders.vdf lists the others.
function libraryPathsOf(steamRoot) {
  const libraries = [steamRoot]
  const vdfPath = path.join(steamRoot, 'steamapps', 'libraryfolders.vdf')
  const text = readTextIfExists(vdfPath)
  if (text !== null) {
    const folders = parseVdfFile(vdfPath, text).libraryfolders ?? {}
    for (const entry of Object.values(folders)) {
      if (typeof entry === 'object' && typeof entry.path === 'string') libraries.push(path.normalize(entry.path))
    }
  }
  return libraries
}

// ---- Finding IdleHeroTD_Data ----

function isFile(filePath) {
  return fs.existsSync(filePath) && fs.statSync(filePath).isFile()
}

function isDataDir(dir) {
  return path.basename(dir).toLowerCase() === DATA_DIR_NAME.toLowerCase() && isFile(path.join(dir, 'boot.config'))
}

function resolveDataDir(baseDir) {
  for (const relative of DATA_DIR_CANDIDATES) {
    const candidate = path.resolve(baseDir, ...relative.split('/'))
    if (isDataDir(candidate)) return candidate
  }
  return null
}

// Inside a Steam library (<lib>/steamapps/common/<installdir>/...) the app manifest sits next to common/.
function findAppManifestNear(dataDir) {
  let child = dataDir
  for (let dir = path.dirname(child); dir !== child; child = dir, dir = path.dirname(dir)) {
    if (path.basename(dir).toLowerCase() !== 'common') continue
    const steamApps = path.dirname(dir)
    const manifestPath = path.join(steamApps, `appmanifest_${STEAM_APP_ID}.acf`)
    if (path.basename(steamApps).toLowerCase() !== 'steamapps' || !isFile(manifestPath)) return null
    const installDir = readAppState(manifestPath).installdir
    return installDir && installDir.toLowerCase() === path.basename(child).toLowerCase() ? manifestPath : null
  }
  return null
}

function notFoundMessage(detail) {
  return (
    `${detail} Set the ${GAME_DIR_ENV} environment variable to the game's install folder ` +
    `(for example "D:\\SteamLibrary\\steamapps\\common\\Idle Hero TD") and run again.`
  )
}

function findInEnvDir(envDir) {
  const dataDir = resolveDataDir(path.resolve(envDir))
  if (dataDir === null) {
    throw new GameNotFoundError(
      notFoundMessage(
        `${GAME_DIR_ENV}="${envDir}" does not contain ${DATA_DIR_NAME}/boot.config ` +
          `(looked in the folder itself, ${DATA_DIR_NAME}/ and SteamBuild/Windows/${DATA_DIR_NAME}/).`,
      ),
    )
  }
  return { dataDir, appManifestPath: findAppManifestNear(dataDir) }
}

function findInSteamLibraries(steamRoots) {
  const libraries = dedupePaths(steamRoots.flatMap(libraryPathsOf))
  for (const library of libraries) {
    const appManifestPath = path.join(library, 'steamapps', `appmanifest_${STEAM_APP_ID}.acf`)
    if (!isFile(appManifestPath)) continue
    const installDir = readAppState(appManifestPath).installdir
    if (!installDir) throw new Error(`${appManifestPath} has no installdir`)
    // A manifest can outlive an uninstall; only a library that still holds the data folder counts.
    const dataDir = resolveDataDir(path.join(library, 'steamapps', 'common', installDir))
    if (dataDir !== null) return { dataDir, appManifestPath }
  }
  const searched = libraries.length > 0 ? libraries.join('; ') : '(no Steam install found)'
  throw new GameNotFoundError(
    notFoundMessage(`Idle Hero TD (Steam app ${STEAM_APP_ID}) was not found in the Steam libraries: ${searched}.`),
  )
}

/**
 * @param {{ envDir?: string | null, steamRoots?: string[] }} [options] envDir defaults to the
 *   IDLEHERO_GAME_DIR environment variable; pass `envDir: null` to ignore it.
 * @returns {{ dataDir: string, appManifestPath: string | null }}
 */
export function findGameDataDir(options = {}) {
  const envDir = Object.hasOwn(options, 'envDir') ? options.envDir : process.env[GAME_DIR_ENV]
  if (envDir) return findInEnvDir(envDir)
  return findInSteamLibraries(options.steamRoots ?? defaultSteamRoots())
}

// ---- Build identity ----

function parseStateFlags(value, appManifestPath) {
  if (value === undefined) return null
  if (!/^\d+$/.test(value)) throw new Error(`${appManifestPath}: StateFlags "${value}" is not an integer`)
  return Number.parseInt(value, 10)
}

/**
 * @param {string} dataDir
 * @param {string | null} appManifestPath
 * @returns {{ buildGuid: string, steamBuildId: string | null, stateFlags: number | null }}
 */
export function readBuildIdentity(dataDir, appManifestPath) {
  const bootConfigPath = path.join(dataDir, 'boot.config')
  const buildGuid = /^build-guid=(\S+)\s*$/m.exec(fs.readFileSync(bootConfigPath, 'utf8'))?.[1]
  if (!buildGuid) throw new Error(`${bootConfigPath} has no build-guid entry`)
  if (!appManifestPath) return { buildGuid, steamBuildId: null, stateFlags: null }

  const appState = readAppState(appManifestPath)
  return {
    buildGuid,
    steamBuildId: appState.buildid ?? null,
    stateFlags: parseStateFlags(appState.StateFlags, appManifestPath),
  }
}
