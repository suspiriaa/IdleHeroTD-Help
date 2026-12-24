// buildMapData / validateMapData (scripts/pipeline/build-map-data.mjs) on a small synthetic raw
// extraction (tests/fixtures/mini-raw-maps.json: two maps, three placements each, heroes alpha and
// beta plus one hero the game data does not list). No game files are needed.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { buildGameData } from '../scripts/pipeline/build-game-data.mjs'
import {
  ICON_NAMES,
  MAX_CALIBRATION_ERROR_PX,
  MAX_MEAN_CALIBRATION_ERROR_PX,
  MissingHeroArtError,
  buildMapData,
  referencedAssets,
  validateMapData,
} from '../scripts/pipeline/build-map-data.mjs'

const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'))
const fixture = (name) => readJson(path.join(import.meta.dirname, 'fixtures', name))

const GUID = 'b'.repeat(32)
const EXPECTATIONS = { mapCount: 2, placementsPerMap: 3, heroArtCount: 2 }

const gameData = () =>
  buildGameData({
    master: fixture('mini-master.json'),
    amounts: fixture('mini-amounts.json'),
    source: { buildGuid: GUID, steamBuildId: '123', unityVersion: '6000.0.0f1', label: 'v1.0' },
  })

const rawMaps = () => fixture('mini-raw-maps.json')
const validMapData = () => buildMapData(rawMaps(), gameData())

function deepFreeze(value) {
  if (value && typeof value === 'object') {
    Object.freeze(value)
    for (const child of Object.values(value)) deepFreeze(child)
  }
  return value
}

// A valid map data with one change applied to a copy of it.
function mapDataWith(change) {
  const mapData = validMapData()
  change(mapData)
  return mapData
}

// ---- buildMapData ----

test('a valid extraction builds map data without validation errors', () => {
  const mapData = validMapData()

  assert.deepEqual(validateMapData(mapData), [])
  assert.deepEqual(validateMapData(mapData, EXPECTATIONS), [])
})

test('map data carries the source of the game data it was built with', () => {
  const data = gameData()

  assert.deepEqual(buildMapData(rawMaps(), data).source, data.source)
})

test('maps keep placements, the first lane as path, all lanes, world heights and the calibration', () => {
  const [meadow, canyon] = validMapData().maps

  assert.deepEqual(Object.keys(meadow).sort(), [
    'calibration', 'image', 'index', 'key', 'nameEn', 'path', 'paths', 'placements', 'size',
  ])
  assert.deepEqual([meadow.index, meadow.key, meadow.nameEn, meadow.image], [0, 'meadow', 'Meadow', 'maps/0.webp'])
  assert.deepEqual(meadow.size, { w: 100, h: 60 })
  assert.deepEqual(meadow.placements[0], { num: 0, world: { x: -3, y: 0.5, z: 1 }, px: { x: 20, y: 22 } })
  assert.deepEqual(meadow.path[0], { world: { x: -4.5, y: -0.5, z: 0 }, px: { x: 5, y: 30 } })
  assert.deepEqual(meadow.calibration, rawMaps().maps[0].calibration)
  assert.equal(canyon.paths.length, 2)
  assert.deepEqual(canyon.path, canyon.paths[0])
  assert.equal(canyon.paths[1].length, 2)
})

test('the detected picture markers are not part of the map data', () => {
  for (const map of validMapData().maps) assert.equal('markers' in map, false, map.key)
})

test('maps are ordered by index whatever the order of the extraction', () => {
  const raw = rawMaps()
  raw.maps.reverse()

  assert.deepEqual(buildMapData(raw, gameData()).maps.map((map) => map.index), [0, 1])
})

test('heroes are the game data heroes in their order; other pictures are left out', () => {
  const mapData = validMapData()

  assert.deepEqual(Object.keys(mapData.heroes), ['alpha', 'beta'])
  assert.deepEqual(mapData.heroes.alpha, { head: 'heroes/alpha-head.webp', full: 'heroes/alpha-full.webp', rangeWorld: 3.6 })
  assert.equal('gamma' in mapData.heroes, false)
})

test('icons point at the five stat icons', () => {
  assert.deepEqual(ICON_NAMES, ['damage', 'gold', 'energy', 'exp', 'synergy'])
  assert.deepEqual(validMapData().icons, {
    damage: 'icons/damage.webp',
    gold: 'icons/gold.webp',
    energy: 'icons/energy.webp',
    exp: 'icons/exp.webp',
    synergy: 'icons/synergy.webp',
  })
})

test('building does not change its inputs and gives the same bytes every time', () => {
  const raw = deepFreeze(rawMaps())
  const data = deepFreeze(gameData())

  const first = JSON.stringify(buildMapData(raw, data))
  const second = JSON.stringify(buildMapData(raw, data))

  assert.equal(first, second)
})

test('a hero without a picture entry stops the build and names the hero', () => {
  const raw = rawMaps()
  delete raw.heroes.beta

  assert.throws(
    () => buildMapData(raw, gameData()),
    (error) => {
      assert.ok(error instanceof MissingHeroArtError)
      assert.deepEqual(error.heroIds, ['beta'])
      assert.match(error.message, /beta/)
      return true
    },
  )
})

test('a hero missing its head, its full picture or a numeric range is reported', () => {
  const raw = rawMaps()
  raw.heroes.alpha.full = ''
  raw.heroes.beta.rangeWorld = null

  assert.throws(
    () => buildMapData(raw, gameData()),
    (error) => {
      assert.ok(error instanceof MissingHeroArtError)
      assert.deepEqual(error.heroIds, ['alpha', 'beta'])
      return true
    },
  )
})

test('an extraction without any heroes reports every game data hero', () => {
  const raw = { maps: rawMaps().maps }

  assert.throws(
    () => buildMapData(raw, gameData()),
    (error) => error instanceof MissingHeroArtError && error.heroIds.length === 2,
  )
})

// ---- referencedAssets ----

test('referencedAssets lists every picture the map data points at, once', () => {
  assert.deepEqual(referencedAssets(validMapData()), [
    'maps/0.webp',
    'maps/1.webp',
    'heroes/alpha-head.webp',
    'heroes/alpha-full.webp',
    'heroes/beta-head.webp',
    'heroes/beta-full.webp',
    'icons/damage.webp',
    'icons/gold.webp',
    'icons/energy.webp',
    'icons/exp.webp',
    'icons/synergy.webp',
  ])
})

// ---- validateMapData: structure ----

test('a repeated placement number is an error naming the map and the number', () => {
  const errors = validateMapData(mapDataWith((mapData) => { mapData.maps[1].placements[2].num = 1 }))

  assert.deepEqual(errors, ['map canyon: placement number 1 appears more than once'])
})

test('a placement number that is not a whole number is an error', () => {
  const errors = validateMapData(mapDataWith((mapData) => { mapData.maps[0].placements[0].num = 0.5 }))

  assert.match(errors.join('\n'), /map meadow: placement number 0.5/)
})

test('a map without placements is an error', () => {
  const errors = validateMapData(mapDataWith((mapData) => { mapData.maps[0].placements = [] }))

  assert.match(errors.join('\n'), /map meadow: no placements/)
})

test('a path of fewer than two points is an error', () => {
  const errors = validateMapData(
    mapDataWith((mapData) => {
      mapData.maps[0].path = mapData.maps[0].path.slice(0, 1)
      mapData.maps[0].paths[0] = mapData.maps[0].path
    }),
  )

  assert.ok(errors.some((error) => /map meadow: path has 1 point, at least 2/.test(error)), errors.join('\n'))
})

test('a lane of fewer than two points is an error', () => {
  const errors = validateMapData(mapDataWith((mapData) => { mapData.maps[1].paths[1].pop() }))

  assert.deepEqual(errors, ['map canyon: lane 1 has 1 point, at least 2 are needed'])
})

test('path must be the first lane', () => {
  const errors = validateMapData(mapDataWith((mapData) => { mapData.maps[1].path = mapData.maps[1].paths[1] }))

  assert.match(errors.join('\n'), /map canyon: path is not the first lane/)
})

test('a calibration mean error over the limit is an error', () => {
  const errors = validateMapData(
    mapDataWith((mapData) => { mapData.maps[0].calibration.meanError = MAX_MEAN_CALIBRATION_ERROR_PX + 0.5 }),
  )

  assert.equal(errors.length, 1)
  assert.match(errors[0], /map meadow: calibration mean error 6\.5 px is over 6 px/)
})

test('a calibration max error over the limit is an error', () => {
  const errors = validateMapData(
    mapDataWith((mapData) => { mapData.maps[1].calibration.maxError = MAX_CALIBRATION_ERROR_PX + 1 }),
  )

  assert.equal(errors.length, 1)
  assert.match(errors[0], /map canyon: calibration max error 13 px is over 12 px/)
})

test('a calibration at the limits is accepted', () => {
  const errors = validateMapData(
    mapDataWith((mapData) => {
      mapData.maps[0].calibration.meanError = MAX_MEAN_CALIBRATION_ERROR_PX
      mapData.maps[0].calibration.maxError = MAX_CALIBRATION_ERROR_PX
    }),
  )

  assert.deepEqual(errors, [])
})

test('a missing calibration error is an error', () => {
  const errors = validateMapData(mapDataWith((mapData) => { delete mapData.maps[0].calibration.meanError }))

  assert.match(errors.join('\n'), /map meadow: calibration mean error is undefined/)
})

test('a placement outside the picture is an error', () => {
  const errors = validateMapData(mapDataWith((mapData) => { mapData.maps[0].placements[1].px.x = 100.5 }))

  assert.deepEqual(errors, ['map meadow: placement 1 is at px (100.5, 46), outside the 100x60 picture'])
})

test('a path or lane point outside the picture is an error', () => {
  const errors = validateMapData(
    mapDataWith((mapData) => {
      mapData.maps[0].path[2].px.y = -1
      mapData.maps[0].paths[0][2].px.y = -1
      mapData.maps[1].paths[1][0].px.x = Number.NaN
    }),
  )

  assert.deepEqual(errors, [
    'map meadow: path point 2 is at px (95, -1), outside the 100x60 picture',
    'map meadow: lane 0 point 2 is at px (95, -1), outside the 100x60 picture',
    'map canyon: lane 1 point 0 is at px (NaN, 7), outside the 100x60 picture',
  ])
})

test('px on the picture edge is inside', () => {
  const errors = validateMapData(
    mapDataWith((mapData) => {
      mapData.maps[0].placements[0].px = { x: 0, y: 0 }
      mapData.maps[0].placements[1].px = { x: 100, y: 60 }
    }),
  )

  assert.deepEqual(errors, [])
})

test('a picture size that is not positive whole pixels is an error', () => {
  const errors = validateMapData(mapDataWith((mapData) => { mapData.maps[0].size = { w: 0, h: 60 } }))

  assert.match(errors.join('\n'), /map meadow: size 0x60 is not a positive whole-pixel size/)
})

test('map indexes must be unique and follow the order', () => {
  const errors = validateMapData(mapDataWith((mapData) => { mapData.maps[1].index = 0 }))

  assert.match(errors.join('\n'), /map canyon: index 0 is out of order, expected 1/)
})

test('image and picture paths must stay relative to the assets folder', () => {
  const errors = validateMapData(
    mapDataWith((mapData) => {
      mapData.maps[0].image = '../maps/0.webp'
      mapData.heroes.alpha.head = '/heroes/alpha-head.webp'
      mapData.heroes.beta.full = 'heroes\\beta-full.webp'
      mapData.icons.gold = 'C:/icons/gold.webp'
    }),
  )

  assert.equal(errors.length, 4, errors.join('\n'))
  assert.ok(errors.some((error) => error.includes('map meadow: image "../maps/0.webp"')))
  assert.ok(errors.some((error) => error.includes('hero alpha: head "/heroes/alpha-head.webp"')))
  assert.ok(errors.some((error) => error.includes('hero beta: full "heroes\\\\beta-full.webp"')))
  assert.ok(errors.some((error) => error.includes('icons.gold "C:/icons/gold.webp"')))
})

test('a hero range that is not a positive number is an error', () => {
  const errors = validateMapData(
    mapDataWith((mapData) => {
      mapData.heroes.alpha.rangeWorld = 0
      mapData.heroes.beta.rangeWorld = '4'
    }),
  )

  assert.deepEqual(errors, [
    'hero alpha: rangeWorld is 0, not a positive number',
    'hero beta: rangeWorld is "4", not a positive number',
  ])
})

test('a missing stat icon is an error', () => {
  const errors = validateMapData(mapDataWith((mapData) => { delete mapData.icons.energy }))

  assert.deepEqual(errors, ['icons.energy is missing'])
})

test('a filesystem path in source is an error', () => {
  const errors = validateMapData(mapDataWith((mapData) => { mapData.source.label = 'D:\\Games\\Idle Hero TD' }))

  assert.match(errors.join('\n'), /source\.label contains a filesystem path/)
})

test('map data without a source is an error', () => {
  const errors = validateMapData(mapDataWith((mapData) => { delete mapData.source }))

  assert.match(errors.join('\n'), /source is missing/)
})

test('garbage input gives errors instead of throwing', () => {
  for (const value of [{}, { maps: 'x', heroes: [], icons: null }, { maps: [null], heroes: {}, icons: {} }]) {
    assert.ok(validateMapData(value, EXPECTATIONS).length > 0)
  }
})

// ---- validateMapData: expectations ----

test('expectations are optional per field', () => {
  assert.deepEqual(validateMapData(validMapData(), { mapCount: 2 }), [])
  assert.deepEqual(validateMapData(validMapData(), { buildGuid: 'unrelated', heroCount: 99 }), [])
})

test('expectation mapCount is reported with both numbers', () => {
  assert.deepEqual(validateMapData(validMapData(), { mapCount: 8 }), ['mapCount: expected 8, got 2'])
})

test('expectation placementsPerMap is reported per map', () => {
  assert.deepEqual(validateMapData(validMapData(), { placementsPerMap: 10 }), [
    'placementsPerMap: expected 10, map meadow has 3',
    'placementsPerMap: expected 10, map canyon has 3',
  ])
})

test('expectation heroArtCount is reported with both numbers', () => {
  assert.deepEqual(validateMapData(validMapData(), { heroArtCount: 42 }), ['heroArtCount: expected 42, got 2'])
})
