// scripts/unity_snapshot.py: the Unity version the game classes' type trees are generated for. It
// must be the one version of the serialized files that hold game MonoBehaviours; files nothing is
// read from that way (Unity's built-in resources, an Addressables bundle) may carry another one, as
// in v17.1 (data.unity3d 6000.3.28f1, "unity default resources" 6000.3.19f1, a bundle 6000.3.27f1).
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { runPython } from '../scripts/pipeline/tools.mjs'
import { ROOT, skipUnless } from './helpers/env.mjs'

const MODULE = path.join(ROOT, 'scripts', 'unity_snapshot.py')
const hasVenv = fs.existsSync(path.join(ROOT, '.venv', 'Scripts', 'python.exe'))

const DRIVER = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("unity_snapshot", sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)

def outcome(file_versions, read_files):
    try:
        return module.typetree_version(file_versions, set(read_files))
    except module.ExtractionError as error:
        return {"error": str(error)}

print(json.dumps({
    "otherFilesDiffer": outcome({"level1": "6000.3.28f1", "unity default resources": "6000.3.19f1"}, ["level1"]),
    "readFilesDiffer": outcome({"level0": "6000.3.28f1", "level1": "6000.3.27f1"}, ["level0", "level1"]),
    "nothingRead": outcome({"level1": "6000.3.28f1"}, []),
}))
`

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-unity-snapshot-'))
after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

test('the type tree version is the one version of the files game MonoBehaviours are read from', { ...skipUnless(hasVenv ? true : null, 'requires the Python venv') }, async () => {
  const driver = path.join(tempDir, 'driver.py')
  fs.writeFileSync(driver, DRIVER)
  const outcomes = JSON.parse((await runPython(driver, [MODULE])).stdout)
  assert.equal(outcomes.otherFilesDiffer, '6000.3.28f1')
  assert.match(outcomes.readFilesDiffer.error, /6000\.3\.27f1.*6000\.3\.28f1/)
  assert.match(outcomes.readFilesDiffer.error, /level0 6000\.3\.28f1, level1 6000\.3\.27f1/)
  assert.match(outcomes.nothingRead.error, /no serialized file/)
})
