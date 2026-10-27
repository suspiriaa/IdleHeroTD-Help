// Smoke test against the real Steam install. Opt-in: it only runs when IDLEHERO_REAL_TESTS=1 is set
// (and the game is installed), because the first run copies ~113 MB into forensics/snapshots/.
// Otherwise it is skipped, so a plain `npm test` never touches the game or forensics/.
//   IDLEHERO_REAL_TESTS=1 node --test tests/snapshot.real.test.mjs      (PowerShell: $env:IDLEHERO_REAL_TESTS = '1')
import assert from 'node:assert/strict'
import path from 'node:path'
import test from 'node:test'
import { GameNotFoundError, findGameDataDir, readBuildIdentity } from '../scripts/pipeline/locate-game.mjs'
import { createSnapshot } from '../scripts/pipeline/snapshot.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'

const REAL_TESTS_ENV = 'IDLEHERO_REAL_TESTS'
const isOptedIn = process.env[REAL_TESTS_ENV] === '1'

function locateInstalledGame() {
  try {
    return findGameDataDir()
  } catch (error) {
    if (error instanceof GameNotFoundError) return null
    throw error
  }
}

// Not looked up at all unless opted in, so the default run does no registry or Steam folder access.
const installedGame = isOptedIn ? locateInstalledGame() : null
const skipReason = isOptedIn
  ? 'Idle Hero TD is not installed on this machine'
  : `set ${REAL_TESTS_ENV}=1 to run against the installed game`

test(
  'snapshots the installed game with a verified manifest',
  { ...skipUnless(installedGame, skipReason), timeout: 300_000 },
  async () => {
    const snapshotsRoot = path.join(ROOT, 'forensics', 'snapshots')
    const { dataDir, appManifestPath } = installedGame

    const manifest = await createSnapshot(dataDir, appManifestPath, snapshotsRoot)

    const identity = readBuildIdentity(dataDir, appManifestPath)
    assert.equal(manifest.buildGuid, identity.buildGuid)
    assert.equal(manifest.steamBuildId, identity.steamBuildId)
    assert.equal(manifest.dir, path.join(snapshotsRoot, manifest.buildGuid))
    assert.match(manifest.files['Managed/Assembly-CSharp.dll'], /^[0-9a-f]{64}$/)
    assert.match(manifest.files['data.unity3d'], /^[0-9a-f]{64}$/)
  },
)
