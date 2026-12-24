import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import {
  GameNotFoundError,
  defaultSteamRoots,
  findGameDataDir,
  parseVdf,
  readBuildIdentity,
} from '../scripts/pipeline/locate-game.mjs'

const APP_ID = '2897580'
const INSTALL_DIR = 'Idle Hero TD'
const NO_ENV = { envDir: null }

function makeTempRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-locate-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  return root
}

function writeFile(target, content = '') {
  fs.mkdirSync(path.dirname(target), { recursive: true })
  fs.writeFileSync(target, content)
  return target
}

function vdfEscape(value) {
  return value.replaceAll('\\', '\\\\')
}

function dataDirOf(library) {
  return path.join(library, 'steamapps', 'common', INSTALL_DIR, 'SteamBuild', 'Windows', 'IdleHeroTD_Data')
}

function manifestPathOf(library) {
  return path.join(library, 'steamapps', `appmanifest_${APP_ID}.acf`)
}

function writeLibraryList(steamRoot, libraries) {
  const entries = libraries
    .map((library, index) => `\t"${index}"\n\t{\n\t\t"path"\t\t"${vdfEscape(library)}"\n\t\t"label"\t\t""\n\t}`)
    .join('\n')
  writeFile(path.join(steamRoot, 'steamapps', 'libraryfolders.vdf'), `"libraryfolders"\n{\n${entries}\n}\n`)
}

function installGame(library, { stateFlags = 4, buildId = '26180061', buildGuid = 'abc123' } = {}) {
  writeFile(
    manifestPathOf(library),
    `"AppState"\n{\n\t"appid"\t\t"${APP_ID}"\n\t"StateFlags"\t\t"${stateFlags}"\n\t"installdir"\t\t"${INSTALL_DIR}"\n\t"buildid"\t\t"${buildId}"\n\t"TargetBuildID"\t\t"999"\n}\n`,
  )
  writeFile(path.join(dataDirOf(library), 'boot.config'), `gfx-enable-gfx-jobs=1\nbuild-guid=${buildGuid}\n`)
}

test('finds the game in the second library listed in libraryfolders.vdf', (t) => {
  const root = makeTempRoot(t)
  const steamRoot = path.join(root, 'Steam')
  const secondLibrary = path.join(root, 'SteamLibrary')
  writeLibraryList(steamRoot, [steamRoot, secondLibrary])
  installGame(secondLibrary)

  const found = findGameDataDir({ ...NO_ENV, steamRoots: [steamRoot] })

  assert.equal(found.dataDir, dataDirOf(secondLibrary))
  assert.equal(found.appManifestPath, manifestPathOf(secondLibrary))
  assert.ok(found.dataDir.endsWith('IdleHeroTD_Data'))
})

test('accepts envDir pointing at install root, SteamBuild/Windows or IdleHeroTD_Data', (t) => {
  const root = makeTempRoot(t)
  const library = path.join(root, 'SteamLibrary')
  installGame(library)
  const installRoot = path.join(library, 'steamapps', 'common', INSTALL_DIR)

  const candidates = [installRoot, path.join(installRoot, 'SteamBuild', 'Windows'), dataDirOf(library)]
  for (const envDir of candidates) {
    const found = findGameDataDir({ envDir })
    assert.equal(found.dataDir, dataDirOf(library), `envDir ${envDir}`)
    assert.equal(found.appManifestPath, manifestPathOf(library), `envDir ${envDir}`)
  }
})

test('envDir without IdleHeroTD_Data throws GameNotFoundError mentioning IDLEHERO_GAME_DIR', (t) => {
  const root = makeTempRoot(t)
  const emptyDir = path.join(root, 'not-the-game')
  fs.mkdirSync(emptyDir)

  assert.throws(
    () => findGameDataDir({ envDir: emptyDir }),
    (error) => error instanceof GameNotFoundError && error.message.includes('IDLEHERO_GAME_DIR'),
  )
})

test('envDir pointing at a data folder without boot.config is rejected', (t) => {
  const root = makeTempRoot(t)
  const dataDir = path.join(root, 'IdleHeroTD_Data')
  fs.mkdirSync(dataDir)

  assert.throws(() => findGameDataDir({ envDir: dataDir }), GameNotFoundError)
})

test('envDir outside any Steam library resolves without an app manifest', (t) => {
  const root = makeTempRoot(t)
  const dataDir = path.join(root, 'copy', 'IdleHeroTD_Data')
  writeFile(path.join(dataDir, 'boot.config'), 'build-guid=abc123\n')

  const found = findGameDataDir({ envDir: path.join(root, 'copy') })

  assert.equal(found.dataDir, dataDir)
  assert.equal(found.appManifestPath, null)
})

test('no library contains app 2897580 throws GameNotFoundError', (t) => {
  const root = makeTempRoot(t)
  const steamRoot = path.join(root, 'Steam')
  const secondLibrary = path.join(root, 'SteamLibrary')
  writeLibraryList(steamRoot, [steamRoot, secondLibrary])
  writeFile(path.join(secondLibrary, 'steamapps', 'appmanifest_570.acf'), '"AppState"\n{\n\t"appid"\t\t"570"\n}\n')

  assert.throws(
    () => findGameDataDir({ ...NO_ENV, steamRoots: [steamRoot] }),
    (error) => error instanceof GameNotFoundError && error.message.includes('IDLEHERO_GAME_DIR'),
  )
})

test('handles paths with spaces and parentheses', (t) => {
  const root = makeTempRoot(t)
  const steamRoot = path.join(root, 'Program Files (x86)', 'Steam')
  const secondLibrary = path.join(root, 'Games (D)', 'Steam Library')
  writeLibraryList(steamRoot, [steamRoot, secondLibrary])
  installGame(secondLibrary)

  const found = findGameDataDir({ ...NO_ENV, steamRoots: [steamRoot] })

  assert.equal(found.dataDir, dataDirOf(secondLibrary))
})

test('searches the Steam root itself when libraryfolders.vdf is missing', (t) => {
  const root = makeTempRoot(t)
  const steamRoot = path.join(root, 'Steam')
  installGame(steamRoot)

  const found = findGameDataDir({ ...NO_ENV, steamRoots: [steamRoot] })

  assert.equal(found.dataDir, dataDirOf(steamRoot))
})

test('moves on to the next library when the manifest is left over from an uninstall', (t) => {
  const root = makeTempRoot(t)
  const steamRoot = path.join(root, 'Steam')
  const secondLibrary = path.join(root, 'SteamLibrary')
  writeLibraryList(steamRoot, [steamRoot, secondLibrary])
  writeFile(manifestPathOf(steamRoot), `"AppState"\n{\n\t"installdir"\t\t"${INSTALL_DIR}"\n}\n`)
  installGame(secondLibrary)

  const found = findGameDataDir({ ...NO_ENV, steamRoots: [steamRoot] })

  assert.equal(found.dataDir, dataDirOf(secondLibrary))
})

test('parseVdf unescapes doubled backslashes and reads nested blocks', () => {
  const vdf = parseVdf('"libraryfolders"\n{\n\t"0"\n\t{\n\t\t"path"\t\t"C:\\\\Program Files (x86)\\\\Steam"\n\t}\n}\n')

  assert.equal(vdf.libraryfolders['0'].path, 'C:\\Program Files (x86)\\Steam')
})

test('parseVdf rejects unbalanced blocks', () => {
  assert.throws(() => parseVdf('"AppState"\n{\n\t"appid"\t\t"1"\n'), /Malformed VDF/)
})

test('readBuildIdentity parses build-guid, buildid and StateFlags', (t) => {
  const root = makeTempRoot(t)
  const library = path.join(root, 'SteamLibrary')
  installGame(library, { buildGuid: 'abc123' })

  const identity = readBuildIdentity(dataDirOf(library), manifestPathOf(library))

  assert.deepEqual(identity, { buildGuid: 'abc123', steamBuildId: '26180061', stateFlags: 4 })
})

test('readBuildIdentity without an app manifest leaves Steam fields null', (t) => {
  const root = makeTempRoot(t)
  const library = path.join(root, 'SteamLibrary')
  installGame(library, { buildGuid: 'abc123' })

  assert.deepEqual(readBuildIdentity(dataDirOf(library), null), {
    buildGuid: 'abc123',
    steamBuildId: null,
    stateFlags: null,
  })
})

test('readBuildIdentity fails loudly when boot.config has no build-guid', (t) => {
  const root = makeTempRoot(t)
  const dataDir = path.join(root, 'IdleHeroTD_Data')
  writeFile(path.join(dataDir, 'boot.config'), 'gfx-enable-gfx-jobs=1\n')

  assert.throws(() => readBuildIdentity(dataDir, null), /build-guid/)
})

test('defaultSteamRoots includes the default Steam folder once', () => {
  const roots = defaultSteamRoots()
  const keys = roots.map((root) => path.resolve(root).toLowerCase())

  assert.ok(keys.includes(path.resolve('C:\\Program Files (x86)\\Steam').toLowerCase()))
  assert.equal(new Set(keys).size, keys.length)
})

test('locate-game queries the registry with the full reg.exe path', () => {
  const source = fs.readFileSync(new URL('../scripts/pipeline/locate-game.mjs', import.meta.url), 'utf8')
  assert.match(source, /import \{ REG_EXE \} from '\.\.\/lib\/reg-exe\.mjs'/)
  const calls = [...source.matchAll(/execFile\w*\(\s*([^,]+),\s*\[\s*'(\w+)'/g)].map((match) => [match[1], match[2]])
  assert.deepEqual(calls, [['REG_EXE', 'query']])
  assert.ok(!/execFile\w*\(\s*['"]/.test(source), 'no program is started by a bare name')
})
