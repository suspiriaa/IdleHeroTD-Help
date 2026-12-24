// Turns the raw output of scripts/extract-map-assets.py into the map data the app ships
// (src/data/map-data.json) and checks it. Pure: no file or process access.
//
// Map data holds, per map: its picture, the ten tower placements (scene position and picture pixel),
// every enemy lane (scene position and picture pixel) and the calibration of the scene-to-picture
// transform. Per hero it holds the head and full picture and the attack range in scene units. The
// pictures themselves are files under public/game-assets/; map data only refers to them by their
// path relative to that folder.

/** @typedef {{ x: number, y: number, z: number }} WorldPosition */
/** @typedef {{ x: number, y: number }} PixelPosition */
/** @typedef {{ world: WorldPosition, px: PixelPosition }} PathPoint */
/** @typedef {{ num: number, world: WorldPosition, px: PixelPosition }} Placement */

/**
 * @typedef {object} MapRecord
 * @property {number} index
 * @property {string} key
 * @property {string} nameEn
 * @property {string} image
 * @property {{ w: number, h: number }} size
 * @property {Placement[]} placements
 * @property {PathPoint[]} path the first lane
 * @property {PathPoint[][]} paths every enemy lane
 * @property {Record<string, number | boolean>} calibration
 */

/**
 * @typedef {object} MapData
 * @property {Record<string, unknown>} source the source of the game data it was built with
 * @property {MapRecord[]} maps
 * @property {Record<string, { head: string, full: string, rangeWorld: number }>} heroes
 * @property {Record<string, string>} icons
 */

/**
 * @typedef {object} MapExpectations
 * @property {number} [mapCount]
 * @property {number} [placementsPerMap]
 * @property {number} [heroArtCount]
 */

/** The stat icons the extractor writes, in the order the app lists them. */
export const ICON_NAMES = ['damage', 'gold', 'energy', 'exp', 'synergy']

// Limits of the placement-to-marker calibration, in picture pixels (the extractor refuses the same).
export const MAX_MEAN_CALIBRATION_ERROR_PX = 6
export const MAX_CALIBRATION_ERROR_PX = 12

const MIN_POINTS_PER_LANE = 2
const PATH_LIKE = /[\\/]/
const DRIVE_PREFIX = /^[A-Za-z]:/

const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value)
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value)
const isNonEmptyString = (value) => typeof value === 'string' && value !== ''
const isWholeNumber = (value) => Number.isInteger(value) && value >= 0

// A value as it appears in a message: strings quoted, everything else as String() shows it.
const show = (value) => (typeof value === 'string' ? JSON.stringify(value) : String(value))

const plural = (count, noun) => `${count} ${noun}${count === 1 ? '' : 's'}`

/** Heroes of the game data that have no usable picture or range in the extraction. */
export class MissingHeroArtError extends Error {
  /** @param {string[]} heroIds */
  constructor(heroIds) {
    super(`No picture or range for ${plural(heroIds.length, 'hero')}: ${heroIds.join(', ')}`)
    this.name = 'MissingHeroArtError'
    this.heroIds = heroIds
  }
}

// ---- build ----

const pickWorld = (world) => ({ x: world?.x, y: world?.y, z: world?.z })
const pickPixel = (px) => ({ x: px?.x, y: px?.y })
const pickPoint = (point) => ({ world: pickWorld(point?.world), px: pickPixel(point?.px) })
const pickPlacement = (placement) => ({ num: placement?.num, ...pickPoint(placement) })
const asList = (value) => (Array.isArray(value) ? value : [])

function pickMap(map) {
  return {
    index: map.index,
    key: map.key,
    nameEn: map.nameEn,
    image: map.image,
    size: { w: map.size?.w, h: map.size?.h },
    placements: asList(map.placements).map(pickPlacement),
    path: asList(map.path).map(pickPoint),
    paths: asList(map.paths).map((lane) => asList(lane).map(pickPoint)),
    calibration: { ...(map.calibration ?? {}) },
  }
}

const hasHeroArt = (art) =>
  isObject(art) && isNonEmptyString(art.head) && isNonEmptyString(art.full) && isFiniteNumber(art.rangeWorld)

// Only the heroes of the game data, in its order, so the two datasets always describe the same heroes.
function pickHeroes(rawHeroes, heroes) {
  const picked = {}
  const missing = []
  for (const { id } of heroes) {
    const art = Object.hasOwn(rawHeroes, id) ? rawHeroes[id] : undefined
    if (hasHeroArt(art)) picked[id] = { head: art.head, full: art.full, rangeWorld: art.rangeWorld }
    else missing.push(id)
  }
  if (missing.length > 0) throw new MissingHeroArtError(missing)
  return picked
}

const iconPaths = () => Object.fromEntries(ICON_NAMES.map((name) => [name, `icons/${name}.webp`]))

/**
 * @param {{ maps?: object[], heroes?: Record<string, object> }} rawMaps the extractor's raw-maps.json
 * @param {{ source: object, heroes: { id: string }[] }} gameData the payload of buildGameData
 * @returns {MapData}
 * @throws {MissingHeroArtError} when a hero of the game data has no picture or range
 */
export function buildMapData(rawMaps, gameData) {
  return {
    source: { ...gameData.source },
    maps: [...asList(rawMaps.maps)].sort((a, b) => a.index - b.index).map(pickMap),
    heroes: pickHeroes(rawMaps.heroes ?? {}, gameData.heroes),
    icons: iconPaths(),
  }
}

/**
 * Every picture the map data points at (paths relative to the assets folder), each once.
 * @param {MapData} mapData
 * @returns {string[]}
 */
export function referencedAssets(mapData) {
  const heroPaths = Object.values(mapData.heroes ?? {}).flatMap((hero) => [hero.head, hero.full])
  const paths = [
    ...asList(mapData.maps).map((map) => map.image),
    ...heroPaths,
    ...Object.values(mapData.icons ?? {}),
  ]
  return [...new Set(paths.filter(isNonEmptyString))]
}

// ---- validate ----

// Relative to the assets folder: no drive, no leading slash, no backslash, no "." or ".." segment.
function isRelativeAssetPath(value) {
  if (!isNonEmptyString(value) || value.includes('\\') || value.startsWith('/') || DRIVE_PREFIX.test(value)) return false
  return value.split('/').every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}

const badPathError = (what, value) => `${what} ${show(value)} is not a relative path inside the assets folder`

function validateSource(source) {
  if (!isObject(source)) return ['source is missing']
  return Object.entries(source)
    .filter(([, value]) => typeof value === 'string' && PATH_LIKE.test(value))
    .map(([name]) => `source.${name} contains a filesystem path`)
}

const mapLabel = (map, position) => (isNonEmptyString(map?.key) ? `map ${map.key}` : `map #${position}`)

const hasValidSize = (size) => isObject(size) && Number.isInteger(size.w) && size.w > 0 && Number.isInteger(size.h) && size.h > 0

function validateIdentity(map, position, label) {
  const errors = []
  if (!isNonEmptyString(map.key)) errors.push(`${label}: key is ${show(map.key)}, not a name`)
  if (!isNonEmptyString(map.nameEn)) errors.push(`${label}: nameEn is ${show(map.nameEn)}, not a name`)
  if (map.index !== position) errors.push(`${label}: index ${show(map.index)} is out of order, expected ${position}`)
  if (!isRelativeAssetPath(map.image)) errors.push(`${label}: ${badPathError('image', map.image)}`)
  if (!hasValidSize(map.size)) {
    errors.push(`${label}: size ${map.size?.w}x${map.size?.h} is not a positive whole-pixel size`)
  }
  return errors
}

const isInsidePicture = ({ x, y }, { w, h }) => isFiniteNumber(x) && isFiniteNumber(y) && x >= 0 && x <= w && y >= 0 && y <= h

// Checks one point: finite scene position and a picture pixel inside the picture.
function validatePoint(label, what, point, size) {
  const errors = []
  const world = point?.world
  if (!isFiniteNumber(world?.x) || !isFiniteNumber(world?.y) || !isFiniteNumber(world?.z)) {
    errors.push(`${label}: ${what} has no finite scene position`)
  }
  const px = point?.px ?? {}
  if (hasValidSize(size) && !isInsidePicture(px, size)) {
    errors.push(`${label}: ${what} is at px (${show(px.x)}, ${show(px.y)}), outside the ${size.w}x${size.h} picture`)
  }
  return errors
}

function validatePlacements(map, label) {
  if (map.placements.length === 0) return [`${label}: no placements`]
  const errors = []
  const seen = new Set()
  const reported = new Set()
  for (const placement of map.placements) {
    const num = placement?.num
    if (!isWholeNumber(num)) {
      errors.push(`${label}: placement number ${show(num)} is not a whole number from 0`)
    } else if (seen.has(num) && !reported.has(num)) {
      reported.add(num)
      errors.push(`${label}: placement number ${num} appears more than once`)
    }
    seen.add(num)
    errors.push(...validatePoint(label, `placement ${show(num)}`, placement, map.size))
  }
  return errors
}

function validateLane(label, name, lane, size) {
  const errors = []
  if (lane.length < MIN_POINTS_PER_LANE) {
    errors.push(`${label}: ${name} has ${plural(lane.length, 'point')}, at least ${MIN_POINTS_PER_LANE} are needed`)
  }
  lane.forEach((point, index) => errors.push(...validatePoint(label, `${name} point ${index}`, point, size)))
  return errors
}

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b)

function validatePaths(map, label) {
  const errors = validateLane(label, 'path', map.path, map.size)
  map.paths.forEach((lane, index) => errors.push(...validateLane(label, `lane ${index}`, asList(lane), map.size)))
  if (map.paths.length === 0) errors.push(`${label}: no lanes`)
  else if (!sameJson(map.path, map.paths[0])) errors.push(`${label}: path is not the first lane`)
  return errors
}

function validateCalibrationError(label, name, value, limit) {
  if (!isFiniteNumber(value)) return [`${label}: calibration ${name} is ${show(value)}, not a finite number`]
  if (value > limit) return [`${label}: calibration ${name} ${value} px is over ${limit} px`]
  return []
}

function validateCalibration(map, label) {
  const calibration = isObject(map.calibration) ? map.calibration : {}
  return [
    ...validateCalibrationError(label, 'mean error', calibration.meanError, MAX_MEAN_CALIBRATION_ERROR_PX),
    ...validateCalibrationError(label, 'max error', calibration.maxError, MAX_CALIBRATION_ERROR_PX),
  ]
}

function validateMap(rawMap, position) {
  if (!isObject(rawMap)) return [`map #${position} is not an object`]
  const label = mapLabel(rawMap, position)
  const map = { ...rawMap, placements: asList(rawMap.placements), path: asList(rawMap.path), paths: asList(rawMap.paths) }
  return [
    ...validateIdentity(map, position, label),
    ...validatePlacements(map, label),
    ...validatePaths(map, label),
    ...validateCalibration(map, label),
  ]
}

function validateHeroes(heroes) {
  if (!isObject(heroes)) return ['heroes is missing']
  return Object.entries(heroes).flatMap(([id, art]) => {
    if (!isObject(art)) return [`hero ${id}: no picture entry`]
    const errors = ['head', 'full']
      .filter((name) => !isRelativeAssetPath(art[name]))
      .map((name) => `hero ${id}: ${badPathError(name, art[name])}`)
    if (!isFiniteNumber(art.rangeWorld) || art.rangeWorld <= 0) {
      errors.push(`hero ${id}: rangeWorld is ${show(art.rangeWorld)}, not a positive number`)
    }
    return errors
  })
}

function validateIcons(icons) {
  const given = isObject(icons) ? icons : {}
  return ICON_NAMES.flatMap((name) => {
    if (!Object.hasOwn(given, name)) return [`icons.${name} is missing`]
    return isRelativeAssetPath(given[name]) ? [] : [badPathError(`icons.${name}`, given[name])]
  })
}

function validateExpectations(mapData, expectations) {
  const maps = asList(mapData.maps)
  const errors = []

  if (expectations.mapCount !== undefined && expectations.mapCount !== maps.length) {
    errors.push(`mapCount: expected ${expectations.mapCount}, got ${maps.length}`)
  }
  if (expectations.placementsPerMap !== undefined) {
    maps.forEach((map, position) => {
      const count = asList(map?.placements).length
      if (count !== expectations.placementsPerMap) {
        errors.push(`placementsPerMap: expected ${expectations.placementsPerMap}, ${mapLabel(map, position)} has ${count}`)
      }
    })
  }
  const heroArtCount = isObject(mapData.heroes) ? Object.keys(mapData.heroes).length : 0
  if (expectations.heroArtCount !== undefined && expectations.heroArtCount !== heroArtCount) {
    errors.push(`heroArtCount: expected ${expectations.heroArtCount}, got ${heroArtCount}`)
  }
  return errors
}

/**
 * @param {MapData} mapData
 * @param {MapExpectations} [expectations] checked only for the fields it has
 * @returns {string[]} one message per problem; empty when the map data is valid
 */
export function validateMapData(mapData, expectations) {
  const data = isObject(mapData) ? mapData : {}
  return [
    ...validateSource(data.source),
    ...(Array.isArray(data.maps) ? [] : ['maps is not a list']),
    ...asList(data.maps).flatMap(validateMap),
    ...validateHeroes(data.heroes),
    ...validateIcons(data.icons),
    ...(expectations ? validateExpectations(data, expectations) : []),
  ]
}
