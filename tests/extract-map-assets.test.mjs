// Map and image extractor (scripts/extract-map-assets.py): reads hero portraits, map pictures, stat
// and currency icons, tower placements and enemy paths (and the picture positions of both, calibrated
// on the yellow markers of each map picture) from the integrity-checked snapshot of the reviewed build
// (v17.02, the build in pipeline/expectations.json; the snapshot tests skip without it). Class
// identities and enum names come from the index.json written by `GameIl index`; every picture and
// position is reached through a serialized reference. The checks on synthetic inputs need only the
// Python venv.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test, { after } from 'node:test'
import { ToolError, runGameIl, runPython } from '../scripts/pipeline/tools.mjs'
import { NO_REVIEWED_SNAPSHOT, ROOT, reviewedSnapshotDir, skipUnless } from './helpers/env.mjs'

const EXTRACTOR = path.join(ROOT, 'scripts', 'extract-map-assets.py')

const MAP_COUNT = 7
const PLACEMENTS_PER_MAP = 10
const HERO_COUNT = 42
const MAP_PICTURE_SIZE = { w: 512, h: 288 }
const EXPECTED_MAPS = [
  { key: 'islandHideout', nameEn: 'Island Hideout' },
  { key: 'snowFort', nameEn: 'Snow Fort' },
  { key: 'barrenDesert', nameEn: 'Barren Desert' },
  { key: 'hauntedCemetery', nameEn: 'Haunted Cemetery' },
  { key: 'lavaDungeon', nameEn: 'Lava Dungeon' },
  { key: 'sunnyFarm', nameEn: 'Sunny Farm' },
  { key: 'astralBattleground', nameEn: 'Astral Battleground' },
]
// Lanes the enemy manager lists per map (forest, snow, desert, cemetery, dungeon, farm, astral).
const EXPECTED_LANE_COUNTS = [1, 1, 3, 2, 1, 2, 1]
// Numbered path points per lane, in the order the enemy manager walks them.
const EXPECTED_POINT_COUNTS = [[8], [10], [2, 6, 6], [6, 6], [8], [6, 6], [12]]
const ICON_FILES = ['damage', 'gold', 'energy', 'exp', 'synergy']
// The currency icons the upgrade model names (gold and energy are stat icons as well).
const CURRENCY_ICON_FILES = [
  ...new Set(Object.values(JSON.parse(fs.readFileSync(path.join(ROOT, 'pipeline', 'upgrade-model.json'), 'utf8')).currencies).map(({ icon }) => icon)),
]
const ALL_ICON_FILES = [...new Set([...ICON_FILES, ...CURRENCY_ICON_FILES])]
// The token pictures are the smallest currency textures (101 x 101).
const MIN_CURRENCY_ICON_SIZE = 100
// Limits of the placement-to-marker calibration (picture pixels).
const MAX_MEAN_CALIBRATION_ERROR = 6
const MAX_CALIBRATION_ERROR = 12
// Scales and offsets are stored rounded, so a position recomputed from them differs a little.
const PIXEL_ROUNDING_SLACK = 0.02
// Scene heights: the tower placements hover at 0.51, the enemy path points are at -0.5.
const PLACEMENT_HEIGHT = 0.51
const LANE_HEIGHT = -0.5
// A unit of height is |sx| * cos(pitch) = about 12.8 to 13.3 px; the lane points are 1.01 lower.
const LOWER_LANE_MIN = 12.5
const LOWER_LANE_MAX = 13.7

const snapshotDir = reviewedSnapshotDir()
const hasVenv = fs.existsSync(path.join(ROOT, '.venv', 'Scripts', 'python.exe'))

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'idlehero-maps-'))
after(() => fs.rmSync(tempDir, { recursive: true, force: true }))

let dirCount = 0
function newDir() {
  dirCount += 1
  const dir = path.join(tempDir, `run-${dirCount}`)
  fs.mkdirSync(dir)
  return dir
}

let indexPromise = null
// Indexes the snapshot's Assembly-CSharp.dll once per test process; resolves to the index.json path.
function snapshotIndex() {
  if (!indexPromise) {
    const dll = path.join(snapshotDir, 'IdleHeroTD_Data', 'Managed', 'Assembly-CSharp.dll')
    const out = path.join(newDir(), 'index.json')
    indexPromise = runGameIl(['index', '--assembly', dll, '--out', out]).then(() => out)
  }
  return indexPromise
}

let extractionPromise = null
// Runs the extractor once per test process; resolves to { text, raw, assetsOut, index }.
function extraction() {
  if (!extractionPromise) {
    extractionPromise = (async () => {
      const dir = newDir()
      const assetsOut = path.join(dir, 'game-assets')
      const out = path.join(dir, 'raw-maps.json')
      const indexPath = await snapshotIndex()
      await runPython(EXTRACTOR, ['--snapshot', snapshotDir, '--index', indexPath, '--assets-out', assetsOut, '--out', out])
      const text = fs.readFileSync(out, 'utf8')
      return { text, raw: JSON.parse(text), assetsOut, index: JSON.parse(fs.readFileSync(indexPath, 'utf8')) }
    })()
  }
  return extractionPromise
}

// Width and height of a WebP file from its first chunk (lossy, lossless or extended format).
function webpSize(file) {
  const buffer = fs.readFileSync(file)
  assert.equal(buffer.toString('latin1', 0, 4), 'RIFF', `${file} is not a RIFF file`)
  assert.equal(buffer.toString('latin1', 8, 12), 'WEBP', `${file} is not a WebP file`)
  const chunk = buffer.toString('latin1', 12, 16)
  if (chunk === 'VP8X') return { w: 1 + buffer.readUIntLE(24, 3), h: 1 + buffer.readUIntLE(27, 3) }
  if (chunk === 'VP8L') {
    const bits = buffer.readUInt32LE(21)
    return { w: 1 + (bits & 0x3fff), h: 1 + ((bits >> 14) & 0x3fff) }
  }
  assert.equal(chunk, 'VP8 ', `${file} has an unknown first chunk`)
  return { w: buffer.readUInt16LE(26) & 0x3fff, h: buffer.readUInt16LE(28) & 0x3fff }
}

const requirement = () => snapshotDir

// The maps, placements, lanes, pictures and hero ranges are the same in v17.02 and v17.1, so these
// checks hold whichever of the two is the reviewed build.
test('the reviewed build has seven maps with their English names', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw } = await extraction()
  assert.equal(raw.maps.length, MAP_COUNT)
  assert.deepEqual(
    raw.maps.map(({ index, key, nameEn }) => ({ index, key, nameEn })),
    EXPECTED_MAPS.map((map, index) => ({ index, ...map })),
  )
})

test('every map has ten placements numbered 0 to 9', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw } = await extraction()
  for (const map of raw.maps) {
    assert.equal(map.placements.length, PLACEMENTS_PER_MAP, map.key)
    assert.deepEqual(
      map.placements.map((placement) => placement.num),
      Array.from({ length: PLACEMENTS_PER_MAP }, (_, num) => num),
      map.key,
    )
    for (const { world } of map.placements) {
      assert.ok(Number.isFinite(world.x) && Number.isFinite(world.z), `${map.key} has a non-finite position`)
    }
  }
})

test('a forest placement sits at x -6, z 2', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw } = await extraction()
  const forest = raw.maps[0]
  assert.ok(forest.placements.some(({ world }) => world.x === -6 && world.z === 2))
  assert.deepEqual(forest.placements[0].world, { x: -6, y: PLACEMENT_HEIGHT, z: 2 })
})

test('positions include the map offset in the scene', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw } = await extraction()
  // The desert map object is placed 0.25 forward, the astral one 0.75 back; the forest one is at the origin.
  assert.deepEqual(raw.maps[2].placements[0].world, { x: -4, y: PLACEMENT_HEIGHT, z: -1.75 })
  assert.deepEqual(raw.maps[6].placements[0].world, { x: -6, y: PLACEMENT_HEIGHT, z: 0.25 })
  assert.deepEqual(raw.maps[2].path[0].world, { x: -10.25, y: LANE_HEIGHT, z: 0.25 })
})

test('every map has an enemy path of at least two points', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw } = await extraction()
  for (const map of raw.maps) {
    assert.ok(map.path.length >= 2, `${map.key} path has ${map.path.length} points`)
    assert.deepEqual(map.path, map.paths[0], `${map.key}: path is the first lane`)
  }
})

test('lanes and their numbered points follow the enemy manager lists', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw } = await extraction()
  assert.deepEqual(
    raw.maps.map((map) => map.paths.length),
    EXPECTED_LANE_COUNTS,
  )
  assert.deepEqual(
    raw.maps.map((map) => map.paths.map((lane) => lane.length)),
    EXPECTED_POINT_COUNTS,
  )
  // Forest lane: enters left, ends right, in the order the points are walked.
  assert.deepEqual(raw.maps[0].path[0].world, { x: -10.25, y: LANE_HEIGHT, z: 0 })
  assert.deepEqual(raw.maps[0].path.at(-1).world, { x: 10.25, y: LANE_HEIGHT, z: 0 })
  assert.deepEqual(raw.maps[0].path[1].world, { x: -4, y: LANE_HEIGHT, z: 0 })
  // Desert lane 2 lists its end point (named "(1)") last, not second.
  assert.deepEqual(raw.maps[2].paths[1].at(-1).world, { x: 10.25, y: LANE_HEIGHT, z: 0.25 })
})

test('heroes: one head and one full picture per hero id', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw, assetsOut, index } = await extraction()
  const heroIds = index.enums.heroId.members.map((member) => member.name)
  assert.equal(heroIds.length, HERO_COUNT)
  assert.deepEqual(Object.keys(raw.heroes).sort(), [...heroIds].sort())
  for (const heroId of heroIds) {
    // rangeWorld is checked in hero-range.test.mjs.
    const { head, full, ...rest } = raw.heroes[heroId]
    assert.deepEqual({ head, full }, { head: `heroes/${heroId}-head.webp`, full: `heroes/${heroId}-full.webp` })
    assert.deepEqual(Object.keys(rest), ['rangeWorld'], heroId)
    for (const relative of [head, full]) {
      const { w, h } = webpSize(path.join(assetsOut, relative))
      assert.ok(w > 0 && h > 0, `${relative} is empty`)
    }
  }
})

test('map pictures are 512x288 and match the recorded size', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw, assetsOut } = await extraction()
  for (const map of raw.maps) {
    assert.equal(map.image, `maps/${map.index}.webp`)
    assert.deepEqual(map.size, MAP_PICTURE_SIZE, map.key)
    assert.deepEqual(webpSize(path.join(assetsOut, map.image)), map.size, map.key)
  }
})

test('every picture shows ten markers and the placements land on them', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw } = await extraction()
  for (const map of raw.maps) {
    assert.equal(map.markers.length, PLACEMENTS_PER_MAP, `${map.key} markers`)
    const taken = new Set()
    for (const { px } of map.placements) {
      const nearest = map.markers
        .map((marker, at) => ({ at, miss: Math.hypot(marker.x - px.x, marker.y - px.y) }))
        .sort((a, b) => a.miss - b.miss)[0]
      assert.ok(nearest.miss <= MAX_CALIBRATION_ERROR, `${map.key}: a placement is ${nearest.miss} px from its marker`)
      taken.add(nearest.at)
    }
    assert.equal(taken.size, PLACEMENTS_PER_MAP, `${map.key}: two placements share a marker`)
  }
})

test('the calibration of every map is within the limits and has the camera orientation', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw } = await extraction()
  for (const { key, calibration } of raw.maps) {
    assert.deepEqual(Object.keys(calibration), ['swap', 'sx', 'sy', 'tx', 'ty', 'meanError', 'maxError', 'yRef'], key)
    assert.ok(calibration.meanError <= MAX_MEAN_CALIBRATION_ERROR, `${key} mean error ${calibration.meanError}`)
    assert.ok(calibration.maxError <= MAX_CALIBRATION_ERROR, `${key} max error ${calibration.maxError}`)
    // The scene camera looks down and forward: world x runs right on the picture, world z runs up.
    assert.equal(calibration.swap, false, key)
    assert.ok(calibration.sx > 0 && calibration.sy < 0, `${key}: sx ${calibration.sx}, sy ${calibration.sy}`)
  }
})

// Picture row of a scene position: the fit gives the row at the placements' height, and the camera
// looks down at an angle, so a point at another height moves along the rows.
function expectedPosition({ sx, sy, tx, ty, yRef }, world) {
  const heightScale = Math.abs(sx) * Math.sqrt(1 - (sy / sx) ** 2)
  return { x: sx * world.x + tx, y: sy * world.z + ty + heightScale * (yRef - world.y) }
}

test('every placement and lane point has a picture position that follows from its world position', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw } = await extraction()
  const twoDecimals = (value) => Number.isFinite(value) && value === Math.round(value * 100) / 100
  for (const map of raw.maps) {
    for (const { world, px } of [...map.placements, ...map.paths.flat()]) {
      const expected = expectedPosition(map.calibration, world)
      assert.ok(twoDecimals(px.x) && twoDecimals(px.y), `${map.key}: ${JSON.stringify(px)} has more than two decimals`)
      assert.ok(Math.abs(px.x - expected.x) < PIXEL_ROUNDING_SLACK, `${map.key}: x ${px.x} for world ${JSON.stringify(world)}`)
      assert.ok(Math.abs(px.y - expected.y) < PIXEL_ROUNDING_SLACK, `${map.key}: y ${px.y} for world ${JSON.stringify(world)}`)
      assert.ok(px.x >= 0 && px.x <= map.size.w && px.y >= 0 && px.y <= map.size.h, `${map.key}: ${JSON.stringify(px)} is outside the picture`)
    }
    for (const marker of map.markers) {
      assert.ok(twoDecimals(marker.x) && twoDecimals(marker.y), `${map.key}: marker ${JSON.stringify(marker)}`)
    }
  }
})

test('lane points sit about 13 px lower than the flat formula says, placements do not move', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw } = await extraction()
  for (const map of raw.maps) {
    const { sy, ty, yRef } = map.calibration
    assert.equal(yRef, PLACEMENT_HEIGHT, `${map.key}: reference height`)
    for (const { world, px } of map.placements) {
      assert.equal(world.y, PLACEMENT_HEIGHT, `${map.key}: placement height`)
      assert.ok(Math.abs(px.y - (sy * world.z + ty)) < PIXEL_ROUNDING_SLACK, `${map.key}: a placement moved`)
    }
    for (const { world, px } of map.paths.flat()) {
      assert.equal(world.y, LANE_HEIGHT, `${map.key}: lane point height`)
      const lower = px.y - (sy * world.z + ty)
      assert.ok(lower >= LOWER_LANE_MIN && lower <= LOWER_LANE_MAX, `${map.key}: a lane point is ${lower} px lower`)
    }
  }
})

test('the forest placement at x -6, z 2 sits on the marker near pixel 121, 103', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { raw } = await extraction()
  const { px } = raw.maps[0].placements[0]
  assert.ok(Math.abs(px.x - 121) <= 1.5 && Math.abs(px.y - 103.4) <= 1.5, JSON.stringify(px))
})

test('a second run writes the same file', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { text } = await extraction()
  const dir = newDir()
  const out = path.join(dir, 'raw-maps.json')
  await runPython(EXTRACTOR, ['--snapshot', snapshotDir, '--index', await snapshotIndex(), '--assets-out', path.join(dir, 'game-assets'), '--out', out])
  assert.equal(fs.readFileSync(out, 'utf8'), text)
})

test('the five stat icons are written', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { assetsOut } = await extraction()
  for (const name of ICON_FILES) {
    const { w, h } = webpSize(path.join(assetsOut, 'icons', `${name}.webp`))
    assert.ok(w >= 128 && h >= 128, `icon ${name} is ${w}x${h}`)
  }
})

test('every currency icon of the upgrade model is written', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { assetsOut } = await extraction()
  assert.ok(CURRENCY_ICON_FILES.length >= 13, 'the model names the currency icons')
  for (const name of CURRENCY_ICON_FILES) {
    const { w, h } = webpSize(path.join(assetsOut, 'icons', `${name}.webp`))
    assert.ok(w >= MIN_CURRENCY_ICON_SIZE && h >= MIN_CURRENCY_ICON_SIZE, `icon ${name} is ${w}x${h}`)
  }
  // Of two textures named _techPts, the 256 x 256 one: the one the game's cost icon shows.
  assert.deepEqual(webpSize(path.join(assetsOut, 'icons', 'tech.webp')), { w: 256, h: 256 })
})

test('energy prices get the game\'s green energy icon; the stat icon stays the 128 px silhouette', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { assetsOut } = await extraction()
  assert.ok(CURRENCY_ICON_FILES.includes('energyPrice'), 'the energy currency names its price icon')
  // The research cost icons are cut from the 256 x 256 texture named _energy, not the 128 x 128 one.
  assert.deepEqual(webpSize(path.join(assetsOut, 'icons', 'energyPrice.webp')), { w: 256, h: 256 })
  assert.deepEqual(webpSize(path.join(assetsOut, 'icons', 'energy.webp')), { w: 128, h: 128 })
})

test('the synergy icon is the larger of the two textures of that name', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { assetsOut } = await extraction()
  assert.deepEqual(webpSize(path.join(assetsOut, 'icons', 'synergy.webp')), { w: 256, h: 256 })
})

test('nothing but pictures lands in the assets folder', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { assetsOut } = await extraction()
  const files = fs.readdirSync(assetsOut, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile())
  assert.equal(files.length, HERO_COUNT * 2 + MAP_COUNT + ALL_ICON_FILES.length)
  assert.ok(files.every((entry) => entry.name.endsWith('.webp')))
})

test('no absolute local path in output', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { text } = await extraction()
  const jsonEscaped = (value) => JSON.stringify(value).slice(1, -1)
  const forbidden = [':\\Users\\', '\\Users\\', ':\\\\Users\\\\', '\\\\Users\\\\', jsonEscaped(ROOT), jsonEscaped(snapshotDir)]
  for (const fragment of forbidden) {
    assert.equal(text.includes(fragment), false, `output contains ${fragment}`)
  }
})

// Runs the extractor with an index changed by `mutate`; resolves to the settled run (result or ToolError).
async function extractWithIndex(mutate) {
  const index = JSON.parse(fs.readFileSync(await snapshotIndex(), 'utf8'))
  const dir = newDir()
  const changedIndex = path.join(dir, 'index.json')
  const out = path.join(dir, 'raw-maps.json')
  const assetsOut = path.join(dir, 'game-assets')
  fs.writeFileSync(changedIndex, JSON.stringify(mutate(index)))
  const args = ['--snapshot', snapshotDir, '--index', changedIndex, '--assets-out', assetsOut, '--out', out]
  const run = await runPython(EXTRACTOR, args).then(
    (result) => result,
    (error) => error,
  )
  return { run, out, assetsOut }
}

for (const role of ['mapIconList', 'enemyManager']) {
  test(`a null ${role} role is an error that names the role`, { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
    const { run, out, assetsOut } = await extractWithIndex((index) => ({ ...index, roles: { ...index.roles, [role]: null } }))
    assert.ok(run instanceof ToolError)
    assert.match(run.stderr, new RegExp(role))
    assert.equal(fs.existsSync(out), false)
    assert.equal(fs.existsSync(assetsOut), false, 'a refused run must not leave pictures behind')
  })
}

test('an index built from another assembly is rejected', { ...skipUnless(requirement(), NO_REVIEWED_SNAPSHOT) }, async () => {
  const { run, out } = await extractWithIndex((index) => ({ ...index, assemblySha256: '0'.repeat(64) }))
  assert.ok(run instanceof ToolError)
  assert.match(run.stderr, /different Assembly-CSharp\.dll/)
  assert.equal(fs.existsSync(out), false)
})

// Imports the extractor by path and judges its pure helpers on synthetic data.
// Bytecode writing is off: a .pyc next to the script would embed the absolute path of the checkout.
const HELPER_DRIVER = `
import importlib.util, json, math, sys

sys.dont_write_bytecode = True
spec = importlib.util.spec_from_file_location('extractor', sys.argv[1])
extractor = importlib.util.module_from_spec(spec)
spec.loader.exec_module(extractor)

def outcome(action):
    try:
        return {'value': action()}
    except extractor.ExtractionError as error:
        return {'error': str(error)}

LANE_FIELDS = ['pathForest', 'pathSnow', 'pathDesert1', 'pathDesert2', 'pathDesert3', 'pathCemetery1', 'pathCemetery2', 'pathDungeon', 'pathFarm1', 'pathFarm2', 'pathAstral']
# The fields of the v17.02 managers that the check looks at, plus fields that look alike but are not maps.
KNOWN_MANAGER = {**{field: [] for field in extractor.PLACEMENT_FIELDS}, 'useMapPlacements': [], 'selectedPlacement': {}, 'placementsTotal': 70}
KNOWN_ENEMIES = {**{field: [] for field in LANE_FIELDS}, 'pathSpeed': 1.5}
KNOWN_ICONS = {**{f'mapIcon{index}': {} for index in range(len(extractor.MAP_KEYS))}, 'listMapIcons': [{}] * 13, 'mapIconSize': 64}

def known_maps(manager=None, enemies=None, icons=None):
    return outcome(lambda: extractor.require_known_maps(
        {**KNOWN_MANAGER, **(manager or {})}, {**KNOWN_ENEMIES, **(enemies or {})}, {**KNOWN_ICONS, **(icons or {})}
    ))

IDENTITY_ROTATION = (0.0, 0.0, 0.0, 1.0)
UNIT_SCALE = (1.0, 1.0, 1.0)
HALF_TURN_SIN = math.sqrt(0.5)
QUARTER_TURN_Y = (0.0, HALF_TURN_SIN, 0.0, HALF_TURN_SIN)

def node(position, rotation=IDENTITY_ROTATION, scale=UNIT_SCALE):
    return extractor.NodeTransform(position, rotation, scale)

def world(chain):
    return [round(value, 6) for value in extractor.world_position(chain)]

print(json.dumps({
    'localOnly': world([node((-6.0, 1.01, 2.0))]),
    'offsetParent': world([node((1.0, 0.0, 2.0)), node((0.0, 0.0, 0.25))]),
    'scaledAndTurnedParent': world([node((1.0, 0.0, 2.0)), node((10.0, 0.0, 0.0), QUARTER_TURN_Y, (2.0, 1.0, 2.0))]),
    'twoLevels': world([node((1.0, 0.0, 0.0)), node((0.0, 0.0, 1.0)), node((5.0, -0.5, 0.0))]),
    'pointNumber': extractor.path_point_number('path point (7)'),
    'confusedArea': extractor.path_point_number('path point (confused area)'),
    'unknownPoint': outcome(lambda: extractor.path_point_number('spawn marker')),
    'twelve': extractor.path_point_number('path point (11)'),
    'laneFields': extractor.lane_fields(['pathDesert3', 'pathForest', 'pathDesert1', 'pathDesert2', 'pathDesertX', 'pathForestry'], 'pathDesert'),
    'singleLane': extractor.lane_fields(['pathForest', 'pathSnow'], 'pathForest'),
    'noLane': outcome(lambda: extractor.lane_fields(['pathSnow'], 'pathForest')),
    'largest': extractor.choose_texture('_synergy', [(128, 128, 'small'), (256, 256, 'big')]),
    'only': extractor.choose_texture('exp', [(128, 128, 'one')]),
    'tie': outcome(lambda: extractor.choose_texture('_x', [(128, 128, 'a'), (128, 128, 'b')])),
    'missing': outcome(lambda: extractor.choose_texture('_gold', [])),
    'knownMaps': known_maps(),
    'newPlacementList': known_maps(manager={'placementsMoon': []}),
    'newLaneLists': known_maps(enemies={'pathMoon1': [], 'pathMoon2': [], 'pathMoonBoss': []}),
    'newMapIcons': known_maps(icons={'mapIcon10': {}, 'mapIcon7': {}, 'mapIcon8': {}}),
    'everyKindOfNewMap': known_maps(manager={'placementsMoon': []}, enemies={'pathMoon': []}, icons={'mapIcon7': {}}),
}))
`

let helperPromise = null
// Runs the helper driver once per test process; resolves to its parsed output.
function helperOutcomes() {
  if (!helperPromise) {
    const driver = path.join(newDir(), 'helper-check.py')
    fs.writeFileSync(driver, HELPER_DRIVER)
    helperPromise = runPython(driver, [EXTRACTOR]).then(({ stdout }) => JSON.parse(stdout))
  }
  return helperPromise
}

test('pure helpers: world positions, path points, lanes and texture choice', { ...skipUnless(hasVenv ? true : null, 'requires the Python venv') }, async () => {
  const outcomes = await helperOutcomes()

  assert.deepEqual(outcomes.localOnly, [-6, 1.01, 2])
  assert.deepEqual(outcomes.offsetParent, [1, 0, 2.25])
  // (1, 0, 2) scaled by (2, 1, 2) is (2, 0, 4); a quarter turn about Y sends it to (4, 0, -2); plus (10, 0, 0).
  assert.deepEqual(outcomes.scaledAndTurnedParent, [14, 0, -2])
  assert.deepEqual(outcomes.twoLevels, [6, -0.5, 1])
  assert.equal(outcomes.pointNumber, 7)
  assert.equal(outcomes.confusedArea, null)
  assert.match(outcomes.unknownPoint.error, /spawn marker/)
  assert.equal(outcomes.twelve, 11)
  assert.deepEqual(outcomes.laneFields, ['pathDesert1', 'pathDesert2', 'pathDesert3'])
  assert.deepEqual(outcomes.singleLane, ['pathForest'])
  assert.match(outcomes.noLane.error, /pathForest/)
  assert.equal(outcomes.largest, 'big')
  assert.equal(outcomes.only, 'one')
  assert.match(outcomes.tie.error, /_x/)
  assert.match(outcomes.missing.error, /_gold/)
})

test('a game with more maps than the extractor lists is an error that names the new fields', { ...skipUnless(hasVenv ? true : null, 'requires the Python venv') }, async () => {
  const outcomes = await helperOutcomes()

  // The v17.02 fields, and fields that only look like map fields (a scalar, a differently named list), pass.
  assert.deepEqual(outcomes.knownMaps, { value: null })
  assert.match(outcomes.newPlacementList.error, /more maps than the 7 this extractor knows/)
  assert.match(outcomes.newPlacementList.error, /hero manager placement lists placementsMoon\b/)
  assert.match(outcomes.newLaneLists.error, /enemy manager lane lists pathMoon1, pathMoon2, pathMoonBoss\b/)
  // Numbered by value, not as text: mapIcon10 comes after mapIcon8.
  assert.match(outcomes.newMapIcons.error, /map icon fields mapIcon7, mapIcon8, mapIcon10\b/)
  const every = outcomes.everyKindOfNewMap.error
  for (const field of ['placementsMoon', 'pathMoon', 'mapIcon7']) assert.match(every, new RegExp(`\\b${field}\\b`))
  assert.match(every, /MAP_KEYS/)
})
