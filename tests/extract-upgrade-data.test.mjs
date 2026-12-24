// Upgrade cell extractor (scripts/extract-upgrade-data.py): reads every cell of the nine upgrade trees
// from the integrity-checked snapshot of each pinned build (tests/helpers/env.mjs PINNED_BUILDS; a
// build's tests skip without its snapshot). Cell classes come from the
// index.json written by `GameIl index`; the upgrade and prerequisite of a cell are reached through
// its serialized references. The checks on synthetic inputs need only the Python venv.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { ToolError, runGameIl, runPython } from '../scripts/pipeline/tools.mjs'
import { PINNED_BUILDS, ROOT, noPinnedSnapshot, pinnedSnapshotDir, skipUnless } from './helpers/env.mjs'

const EXTRACTOR = path.join(ROOT, 'scripts', 'extract-upgrade-data.py')

// Per pinned build: cells per role (the tech role holds the regular and the supreme tech cells),
// ultimus cells per token colour and supreme tech cells.
const PINNED_UPGRADES = {
  'v17.02': {
    counts: { researchCell: 42, prestigeCell: 53, techCell: 51, tournamentCell: 37, weeklyCell: 37, ultimusCell: 58, gemsCell: 23, masteryCell: 29 },
    ultimusByColour: { 0: 14, 1: 14, 2: 14, 3: 16 },
    supremeTech: 25,
  },
  'v17.1': {
    counts: { researchCell: 45, prestigeCell: 56, techCell: 53, tournamentCell: 39, weeklyCell: 38, ultimusCell: 62, gemsCell: 24, masteryCell: 30 },
    ultimusByColour: { 0: 15, 1: 15, 2: 15, 3: 17 },
    supremeTech: 26,
  },
}
// Fields of the cell classes that are references to UI objects, never written.
const UI_FIELDS = ['frame', 'icon', 'titleText', 'statText', 'levelAmtText', 'upgradeButton', 'upgradeButtonText', 'maxCover', 'waveReqCover', 'waveReqText', 'border', 'levelText', 'lockedCover']

const BUILDS = Object.keys(PINNED_BUILDS)
const hasVenv = fs.existsSync(path.join(ROOT, '.venv', 'Scripts', 'python.exe'))
const requirement = (build) => (pinnedSnapshotDir(build) && hasVenv ? true : null)
// The checks of the tool itself run on one build: the first pinned build with a snapshot.
const ANY_BUILD = BUILDS.find(requirement)
const ANY = { ...skipUnless(ANY_BUILD ? true : null, 'no snapshot of a pinned build, or no Python venv') }

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-upgrades-'))
after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

let dirCount = 0
function newDir() {
  dirCount += 1
  const dir = path.join(tempDir, `run-${dirCount}`)
  fs.mkdirSync(dir)
  return dir
}

const indexPromises = new Map()
// Indexes a build's Assembly-CSharp.dll once per test process; resolves to the index.json path.
function snapshotIndex(build) {
  if (!indexPromises.has(build)) {
    const dll = path.join(pinnedSnapshotDir(build), 'IdleHeroTD_Data', 'Managed', 'Assembly-CSharp.dll')
    const out = path.join(newDir(), 'index.json')
    indexPromises.set(build, runGameIl(['index', '--assembly', dll, '--out', out]).then(() => out))
  }
  return indexPromises.get(build)
}

async function runExtractor(indexPath, build) {
  const out = path.join(newDir(), 'raw-upgrades.json')
  const run = await runPython(EXTRACTOR, ['--snapshot', pinnedSnapshotDir(build), '--index', indexPath, '--out', out]).then(
    (result) => result,
    (error) => error,
  )
  return { run, out }
}

const extractionPromises = new Map()
// Runs the extractor once per build and test process; resolves to { text, raw }.
function extraction(build) {
  if (!extractionPromises.has(build)) {
    extractionPromises.set(build, (async () => {
      const { run, out } = await runExtractor(await snapshotIndex(build), build)
      if (run instanceof Error) throw run
      const text = fs.readFileSync(out, 'utf8')
      return { text, raw: JSON.parse(text) }
    })())
  }
  return extractionPromises.get(build)
}

const cellsOf = (raw, role) => raw.roles[role]
const findCell = (raw, role, name, where = () => true) => {
  const found = cellsOf(raw, role).filter((cell) => cell.cell === name && where(cell))
  assert.equal(found.length, 1, `${role} "${name}": ${found.length} cells`)
  return found[0]
}

for (const build of BUILDS) {
  const pinned = PINNED_UPGRADES[build]
  const options = { ...skipUnless(requirement(build), noPinnedSnapshot(build)) }

  test(`${build}: every cell of the eight cell roles is read`, options, async () => {
    const { raw } = await extraction(build)
    assert.deepEqual(Object.keys(raw.roles), Object.keys(pinned.counts))
    for (const [role, count] of Object.entries(pinned.counts)) assert.equal(cellsOf(raw, role).length, count, role)
  })

  if (build === 'v17.1') {
    // v17.1 ships a second research panel no button opens; its cells (ij) lie dormant and are not read
    test(`${build}: the second research panel's cells are the research role's dormant sibling`, options, async () => {
      const index = JSON.parse(fs.readFileSync(await snapshotIndex(build), 'utf8'))
      assert.deepEqual(index.excludedSiblings.researchCell, ['ij'])
      await extraction(build)
    })
  }

  test(`${build}: ultimus cells carry their token colour`, options, async () => {
    const { raw } = await extraction(build)
    const byColour = {}
    for (const cell of cellsOf(raw, 'ultimusCell')) byColour[cell.fields.tokenColor] = (byColour[cell.fields.tokenColor] ?? 0) + 1
    assert.deepEqual(byColour, pinned.ultimusByColour)
  })

  test(`${build}: supreme tech cells`, options, async () => {
    const { raw } = await extraction(build)
    assert.equal(cellsOf(raw, 'techCell').filter((cell) => cell.fields.isSupremeCell).length, pinned.supremeTech)
  })
}

test('a cell keeps its own values and the name of the upgrade it points to', ANY, async () => {
  const { raw } = await extraction(ANY_BUILD)

  const damage = findCell(raw, 'researchCell', 'damage 1')
  assert.equal(damage.upgrade, 'damage')
  assert.deepEqual(
    [damage.fields.upgradeNum, damage.fields.statAmt, damage.fields.maxLevel, damage.fields.baseCost, damage.fields.multCost, damage.fields.waveReq],
    [1, 5, 999999, 5, 1, 0],
  )
  assert.equal(findCell(raw, 'tournamentCell', 'enemy hp skip chance').upgrade, 'enemy hp skip chance')
  // Booleans are stored as one byte in the asset and read as 0 or 1.
  assert.ok([0, 1].includes(findCell(raw, 'prestigeCell', 'damage 1').fields.overrideFormulaEndGameUpgrade))
  assert.equal(findCell(raw, 'masteryCell', 'damage').fields.stopCostIncreaseAtLevel, 3)
})

test('a tech prerequisite points to the cell it names, and only within its own role', ANY, async () => {
  const { raw } = await extraction(ANY_BUILD)
  const tech = cellsOf(raw, 'techCell')
  const byId = new Map(tech.map((cell) => [cell.id, cell]))

  const dmg3 = findCell(raw, 'techCell', 'dmg 3', (cell) => cell.fields.isSupremeCell)
  assert.equal(byId.get(dmg3.fields.prevReqCell1.ref).cell, 'boss exp max level')
  assert.equal(dmg3.fields.prevReqLevel1, 3)
  assert.equal(dmg3.fields.prevReqCell2, null)

  for (const cell of tech) {
    for (const slot of [1, 2, 3]) {
      const pointer = cell.fields[`prevReqCell${slot}`]
      assert.ok(pointer === null || byId.has(pointer.ref), `${cell.cell} prevReqCell${slot}`)
    }
  }
})

test('no UI reference and no other kind of value is written', ANY, async () => {
  const { raw } = await extraction(ANY_BUILD)

  for (const [role, cells] of Object.entries(raw.roles)) {
    for (const cell of cells) {
      assert.deepEqual(Object.keys(cell), ['id', 'cell', 'upgrade', 'fields'], `${role} ${cell.cell}`)
      for (const field of UI_FIELDS) assert.equal(Object.hasOwn(cell.fields, field), false, `${role} ${cell.cell} ${field}`)
      for (const [name, value] of Object.entries(cell.fields)) {
        const isScalar = ['number', 'boolean', 'string'].includes(typeof value)
        const isReference = value === null || (typeof value === 'object' && Object.keys(value).join() === 'ref')
        assert.ok(isScalar || isReference, `${role} ${cell.cell} ${name}: ${JSON.stringify(value)}`)
      }
    }
  }
})

test('a second run writes the same file', ANY, async () => {
  const { text } = await extraction(ANY_BUILD)
  const { run, out } = await runExtractor(await snapshotIndex(ANY_BUILD), ANY_BUILD)

  assert.ok(!(run instanceof Error), String(run))
  assert.equal(fs.readFileSync(out, 'utf8'), text)
})

test('no absolute local path in output', ANY, async () => {
  const { text } = await extraction(ANY_BUILD)
  const jsonEscaped = (value) => JSON.stringify(value).slice(1, -1)
  for (const fragment of [':\\Users\\', '\\Users\\', ':\\\\Users\\\\', '\\\\Users\\\\', jsonEscaped(ROOT), jsonEscaped(pinnedSnapshotDir(ANY_BUILD))]) {
    assert.equal(text.includes(fragment), false, `output contains ${fragment}`)
  }
})

test('a null cell role is an error that names the role', ANY, async () => {
  const index = JSON.parse(fs.readFileSync(await snapshotIndex(ANY_BUILD), 'utf8'))
  const changedIndex = path.join(newDir(), 'index.json')
  fs.writeFileSync(changedIndex, JSON.stringify({ ...index, roles: { ...index.roles, gemsCell: null } }))

  const { run, out } = await runExtractor(changedIndex, ANY_BUILD)

  assert.ok(run instanceof ToolError)
  assert.match(run.stderr, /gemsCell/)
  assert.equal(fs.existsSync(out), false)
})

test('an index built from another assembly is rejected', ANY, async () => {
  const index = JSON.parse(fs.readFileSync(await snapshotIndex(ANY_BUILD), 'utf8'))
  const changedIndex = path.join(newDir(), 'index.json')
  fs.writeFileSync(changedIndex, JSON.stringify({ ...index, assemblySha256: '0'.repeat(64) }))

  const { run, out } = await runExtractor(changedIndex, ANY_BUILD)

  assert.ok(run instanceof ToolError)
  assert.match(run.stderr, /different Assembly-CSharp\.dll/)
  assert.equal(fs.existsSync(out), false)
})

// Imports the extractor by path and judges how it turns one serialized cell into fields.
// Bytecode writing is off: a .pyc next to the script would embed the absolute path of the checkout.
const HELPER_DRIVER = `
import importlib.util, json, sys

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('extractor', sys.argv[1])
extractor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extractor)

def outcome(action):
    try:
        return {'value': action()}
    except extractor.ExtractionError as error:
        return {'error': str(error)}

NULL = {'m_FileID': 0, 'm_PathID': 0}
def pointer(path_id):
    return {'m_FileID': 0, 'm_PathID': path_id}

# Field types as the type tree names them: a pointer to the cell's own class is a cell reference,
# any other pointer a UI reference.
TYPES = {'statAmt': 'int', 'baseCost': 'float', 'isSupremeCell': 'UInt8', 'label': 'string', 'frame': 'PPtr<$Image>',
         'prevReqCell1': 'PPtr<$io>', 'prevReqCell2': 'PPtr<$io>', 'prevReqCell3': 'PPtr<$io>', 'colors': 'vector'}
CELL_IDS = {'level0#7'}
def pointer_id(value):
    return f"level0#{value['m_PathID']}" if value['m_PathID'] else None
def fields(data):
    return extractor.cell_fields(data, TYPES, 'io', pointer_id, CELL_IDS, 'cell "x"')

print(json.dumps({
    'mixed': outcome(lambda: fields({'statAmt': 5, 'baseCost': 2.5, 'isSupremeCell': 1, 'label': 'a',
                                     'frame': pointer(99), 'prevReqCell1': pointer(7), 'prevReqCell2': NULL})),
    'nested': outcome(lambda: fields({'statAmt': 5, 'colors': [1, 2]})),
    'strayReference': outcome(lambda: fields({'prevReqCell3': pointer(8)})),
}))
`

test('serialized cell fields: scalars kept, cell references by id, UI references dropped', { ...skipUnless(hasVenv ? true : null, 'requires the Python venv') }, async () => {
  const driver = path.join(newDir(), 'helper-check.py')
  fs.writeFileSync(driver, HELPER_DRIVER)

  const outcomes = JSON.parse((await runPython(driver, [EXTRACTOR])).stdout)

  assert.deepEqual(outcomes.mixed, {
    value: { statAmt: 5, baseCost: 2.5, isSupremeCell: 1, label: 'a', prevReqCell1: { ref: 'level0#7' }, prevReqCell2: null },
  })
  assert.match(outcomes.nested.error, /cell "x".*colors/)
  assert.match(outcomes.strayReference.error, /cell "x".*prevReqCell3.*level0#8/)
})

// A class a role's Without fields kept out (index.json excludedSiblings) that is no role itself must lie
// dormant in the scene: every instance under an inactive GameObject of its own branch, one that is no
// ancestor of the role's own cells. A panel the game keeps closed until it is opened (the upgrades panel
// over both research panels) does not count, so a game that switched the two panels stops the run.
const DORMANCY_DRIVER = `
import importlib.util, json, sys
spec = importlib.util.spec_from_file_location("extract_upgrade_data", sys.argv[1])
module = importlib.util.module_from_spec(spec)
spec.loader.exec_module(module)
role = {"cell", "combat panel", "research panel", "upgrades panel", "canvas"}
print(json.dumps({
    "ownBranchOff": module.dormant_node([("cell2", True), ("research panel (new)", False), ("upgrades panel", False), ("canvas", True)], role),
    "onlySharedOff": module.dormant_node([("cell2", True), ("research panel (new)", True), ("upgrades panel", False), ("canvas", True)], role),
    "allOn": module.dormant_node([("manager", True), ("managers", True)], role),
}))
`

test('a sibling instance is dormant only below an inactive GameObject of its own branch', { ...skipUnless(hasVenv ? true : null, 'requires the Python venv') }, async () => {
  const driver = path.join(newDir(), 'driver.py')
  fs.writeFileSync(driver, DORMANCY_DRIVER)
  const { stdout } = await runPython(driver, [EXTRACTOR])
  assert.deepEqual(JSON.parse(stdout), { ownBranchOff: 'research panel (new)', onlySharedOff: null, allOn: null })
})

test('an active instance of a class a Without field kept out of a role stops the run', ANY, async () => {
  const index = JSON.parse(fs.readFileSync(await snapshotIndex(ANY_BUILD), 'utf8'))
  const changedIndex = path.join(newDir(), 'index.json')
  // cf, the game manager, is no role and is active in the scene
  fs.writeFileSync(changedIndex, JSON.stringify({ ...index, excludedSiblings: { ...index.excludedSiblings, researchCell: ['cf'] } }))

  const { run, out } = await runExtractor(changedIndex, ANY_BUILD)

  assert.ok(run instanceof ToolError)
  assert.match(run.stderr, /researchCell.*'cf'.*not dormant/)
  assert.equal(fs.existsSync(out), false)
})

test('an index without excludedSiblings, from an older GameIl, is rejected', ANY, async () => {
  const { excludedSiblings, ...index } = JSON.parse(fs.readFileSync(await snapshotIndex(ANY_BUILD), 'utf8'))
  assert.ok(excludedSiblings, 'GameIl index writes excludedSiblings')
  const changedIndex = path.join(newDir(), 'index.json')
  fs.writeFileSync(changedIndex, JSON.stringify(index))

  const { run, out } = await runExtractor(changedIndex, ANY_BUILD)

  assert.ok(run instanceof ToolError)
  assert.match(run.stderr, /excludedSiblings/)
  assert.equal(fs.existsSync(out), false)
})
