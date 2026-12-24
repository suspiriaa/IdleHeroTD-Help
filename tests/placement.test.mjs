// Placement engine: how much enemy lane a hero covers from a spot, and which hero goes on which spot.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { loadTsModule } from '../scripts/lib/load-engine.mjs'
import { ROOT } from './helpers/env.mjs'

const { pathCoverage, lanesCoverage, heroWeight, placeTeam } = await loadTsModule('src/lib/placement.ts')

const readJson = (...segments) => JSON.parse(fs.readFileSync(path.join(ROOT, ...segments), 'utf8'))

const near = (actual, expected, epsilon = 1e-9) =>
  assert.ok(Math.abs(actual - expected) <= epsilon, `${actual} is not within ${epsilon} of ${expected}`)

const line = (...points) => points.map(([x, z]) => ({ x, z }))
const lane = (...points) => points.map(([x, z]) => ({ world: { x, y: 0, z }, px: { x: 0, y: 0 } }))
const spot = (num, x, z) => ({ num, world: { x, y: 0.5, z }, px: { x: 0, y: 0 } })

const mapOf = (placements, ...lanes) => ({
  index: 0,
  key: 'testMap',
  nameEn: 'Test Map',
  image: 'maps/test.webp',
  size: { w: 512, h: 288 },
  placements,
  path: lanes[0],
  paths: lanes,
  calibration: { meanError: 0, maxError: 0 },
})

const record = (id, baseDpsRatio = 1) => ({ id, name: id, baseDpsRatio })
const art = (rangeWorld) => ({ head: 'h.webp', full: 'f.webp', rangeWorld })
const entries = (...pairs) => pairs.map(([heroId, count]) => ({ heroId, count }))

const STRAIGHT_LANE = lane([-10, 0], [10, 0])

// Ten spots in two rows along a straight lane, all within reach of range-5 heroes.
const TEN_SPOTS = Array.from({ length: 10 }, (_, num) => spot(num, (num % 5) * 4 - 8, num < 5 ? 2 : -2))

const input = (overrides) => ({
  presetEntries: [],
  map: mapOf(TEN_SPOTS, STRAIGHT_LANE),
  heroes: {},
  heroRecords: [],
  effect: 'dps',
  synergyHeroIds: new Set(),
  ...overrides,
})

test('pathCoverage is the share of the path inside the circle', () => {
  const path = line([-10, 0], [10, 0])
  near(pathCoverage({ x: 0, z: 0 }, 5, path), 0.5)
  assert.equal(pathCoverage({ x: 0, z: 10 }, 5, path), 0)
})

test('pathCoverage uses the exact chord of an off-center circle', () => {
  // Distance 3 from the lane, range 5: the chord is 2 * sqrt(25 - 9) = 8 of 20.
  near(pathCoverage({ x: 2, z: 3 }, 5, line([-10, 0], [10, 0])), 0.4)
})

test('pathCoverage clamps to the segment ends', () => {
  const path = line([0, 0], [10, 0])
  near(pathCoverage({ x: 0, z: 0 }, 5, path), 0.5)
  near(pathCoverage({ x: 5, z: 0 }, 100, path), 1)
  // The circle only touches the infinite line past the segment end.
  assert.equal(pathCoverage({ x: -8, z: 0 }, 5, path), 0)
})

test('pathCoverage sums every segment of a bent path', () => {
  // Two 10-unit legs; a range-5 circle at the corner covers 5 of each.
  const path = line([-10, 0], [0, 0], [0, 10])
  near(pathCoverage({ x: 0, z: 0 }, 5, path), 0.5)
})

test('pathCoverage ignores y and handles degenerate input', () => {
  const withHeight = [
    { x: -10, y: 7, z: 0 },
    { x: 10, y: -3, z: 0 },
  ]
  near(pathCoverage({ x: 0, z: 0 }, 5, withHeight), 0.5)
  assert.equal(pathCoverage({ x: 0, z: 0 }, 5, line([1, 1])), 0)
  assert.equal(pathCoverage({ x: 0, z: 0 }, 5, line([1, 1], [1, 1])), 0)
  assert.equal(pathCoverage({ x: 0, z: 0 }, 0, line([-10, 0], [10, 0])), 0)
})

test('lanesCoverage weights each lane by its length', () => {
  // Lane A (20 long) is fully covered at range 12; lane B (20 long, 10 away) is only partly covered.
  const lanes = [line([-10, 0], [10, 0]), line([-10, 10], [10, 10])]
  const covered = 20 + 2 * Math.sqrt(144 - 100)
  near(lanesCoverage({ x: 0, z: 0 }, 12, lanes), covered / 40)
  assert.equal(lanesCoverage({ x: 0, z: 0 }, 12, []), 0)
})

test('heroWeight scales damage goals by base DPS and discounts synergy members on economy goals', () => {
  const strong = record('strong', 3)
  const weak = record('weak', 1.5)
  near(heroWeight(strong, 'dps', false, 3), 2)
  near(heroWeight(weak, 'crit', true, 3), 1.5)
  near(heroWeight(weak, 'attack-speed', false, 3), 1.5)
  near(heroWeight(weak, 'skill', true, 3), 1.5)
  near(heroWeight(strong, 'energy', true, 3), 0.35)
  near(heroWeight(strong, 'gold', false, 3), 1)
  near(heroWeight(strong, 'exp', true, 3), 0.35)
  near(heroWeight(strong, 'cooldown', false, 3), 1)
  // A roster without positive DPS falls back to the base weight.
  near(heroWeight(record('none', 0), 'dps', false, 0), 1)
})

test('placeTeam puts the higher-DPS hero on the spot with more coverage', () => {
  // The strong hero sorts first and the far spot has the lower num, so only the weights can send it to the near spot.
  const map = mapOf([spot(0, 0, 10), spot(1, 0, 2)], STRAIGHT_LANE)
  const placed = placeTeam(
    input({
      map,
      presetEntries: entries(['archer', 1], ['zealot', 1]),
      heroes: { archer: art(5), zealot: art(5) },
      heroRecords: [record('archer', 3), record('zealot', 1)],
    }),
  )
  const byHero = Object.fromEntries(placed.map((entry) => [entry.heroId, entry]))
  assert.equal(byHero.archer.num, 1)
  assert.equal(byHero.zealot.num, 0)
  near(byHero.archer.coverage, (2 * Math.sqrt(21)) / 20)
  assert.equal(byHero.zealot.coverage, 0)
})

test('placeTeam keeps economy-goal synergy members off the best spot', () => {
  const map = mapOf([spot(0, 0, 10), spot(1, 0, 2)], STRAIGHT_LANE)
  const placed = placeTeam(
    input({
      map,
      effect: 'energy',
      presetEntries: entries(['archer', 1], ['zealot', 1]),
      heroes: { archer: art(5), zealot: art(5) },
      heroRecords: [record('archer'), record('zealot')],
      synergyHeroIds: new Set(['archer']),
    }),
  )
  const byHero = Object.fromEntries(placed.map((entry) => [entry.heroId, entry]))
  assert.equal(byHero.zealot.num, 1)
  assert.equal(byHero.archer.num, 0)
})

test('placeTeam scores a spot over every lane of the map', () => {
  // Two parallel lanes. The spot between them covers 7.21 units, the one hugging lane 1 covers 6.71.
  // Looking at the first lane alone would pick the second spot.
  const lanes = [lane([-10, 0], [10, 0]), lane([-10, 6], [10, 6])]
  const map = mapOf([spot(0, 0, -1), spot(1, 0, 3)], ...lanes)
  const [placed] = placeTeam(
    input({
      map,
      presetEntries: entries(['archer', 1]),
      heroes: { archer: art(3.5) },
      heroRecords: [record('archer')],
    }),
  )
  assert.equal(placed.num, 1)
  near(placed.coverage, (4 * Math.sqrt(12.25 - 9)) / 40)
})

test('placeTeam assigns the example preset to ten distinct spots', () => {
  const placed = placeTeam(
    input({
      presetEntries: entries(['ballista', 3], ['berserker', 3], ['gladiator', 1], ['witch', 1], ['hunter', 1], ['druid', 1]),
      heroes: Object.fromEntries(
        ['ballista', 'berserker', 'gladiator', 'witch', 'hunter', 'druid'].map((id) => [id, art(5)]),
      ),
      heroRecords: ['ballista', 'berserker', 'gladiator', 'witch', 'hunter', 'druid'].map((id) => record(id, 1.5)),
    }),
  )
  assert.equal(placed.length, 10)
  assert.equal(new Set(placed.map((entry) => entry.num)).size, 10)
  const ballistas = placed.filter((entry) => entry.heroId === 'ballista')
  assert.deepEqual(ballistas.map((entry) => entry.copy).sort(), [0, 1, 2])
  assert.equal(new Set(ballistas.map((entry) => entry.num)).size, 3)
})

test('placeTeam fills only as many spots as the preset has heroes', () => {
  const placed = placeTeam(
    input({
      presetEntries: entries(['a', 3], ['b', 2], ['c', 2]),
      heroes: { a: art(5), b: art(5), c: art(5) },
      heroRecords: [record('a'), record('b'), record('c')],
    }),
  )
  assert.equal(placed.length, 7)
  assert.equal(new Set(placed.map((entry) => entry.num)).size, 7)
  assert.ok(placed.every((entry) => entry.num >= 0 && entry.num <= 9))
})

test('placeTeam returns the same placement for the same input and does not touch it', () => {
  const deepFreeze = (value) => {
    if (value && typeof value === 'object') Object.values(value).forEach(deepFreeze)
    return Object.freeze(value)
  }
  const frozen = deepFreeze(
    input({
      presetEntries: entries(['a', 2], ['b', 2], ['c', 1]),
      heroes: { a: art(4), b: art(5), c: art(3.5) },
      heroRecords: [record('a', 1), record('b', 2), record('c', 1.4)],
    }),
  )
  const first = placeTeam(frozen)
  const second = placeTeam(frozen)
  assert.deepEqual(first, second)
})

test('placeTeam does not depend on the order of the preset entries or the spots', () => {
  const base = {
    heroes: { a: art(4), b: art(5), c: art(3.5) },
    heroRecords: [record('a', 1), record('b', 2), record('c', 1.4)],
  }
  const forward = placeTeam(input({ ...base, presetEntries: entries(['a', 2], ['b', 2], ['c', 1]) }))
  const shuffled = placeTeam(
    input({
      ...base,
      presetEntries: entries(['c', 1], ['b', 2], ['a', 2]),
      map: mapOf([...TEN_SPOTS].reverse(), STRAIGHT_LANE),
    }),
  )
  assert.deepEqual(shuffled, forward)
})

test('placeTeam breaks exact ties toward the lower spot number and the lower copy', () => {
  // Range 100 covers the whole lane from everywhere, so every assignment scores the same.
  const map = mapOf([spot(5, 0, 1), spot(2, 3, 1), spot(9, -3, 1), spot(4, 6, 1)], STRAIGHT_LANE)
  const placed = placeTeam(
    input({
      map,
      presetEntries: entries(['zed', 1], ['amy', 2]),
      heroes: { amy: art(100), zed: art(100) },
      heroRecords: [record('amy'), record('zed')],
    }),
  )
  const summary = placed.map(({ heroId, copy, num }) => `${heroId}#${copy}@${num}`)
  assert.deepEqual(summary, ['amy#0@2', 'amy#1@4', 'zed#0@5'])
})

test('placeTeam reaches the best weighted total over all assignments', () => {
  let seed = 12345
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  const lanes = [lane([-9, -3], [0, 2], [9, -1]), lane([-8, 5], [8, 6])]
  const spots = Array.from({ length: 7 }, (_, num) => spot(num, random() * 20 - 10, random() * 12 - 4))
  const ids = ['h0', 'h1', 'h2', 'h3', 'h4']
  const heroes = Object.fromEntries(ids.map((id) => [id, art(3 + random() * 3)]))
  const heroRecords = ids.map((id) => record(id, 1 + random() * 2))
  const presetEntries = entries(['h0', 2], ['h1', 1], ['h2', 1], ['h3', 1])
  const goal = 'dps'

  const flatLanes = lanes.map((l) => l.map((point) => point.world))
  const maxDps = Math.max(...heroRecords.map((r) => r.baseDpsRatio))
  const heroList = presetEntries.flatMap(({ heroId, count }) => Array.from({ length: count }, () => heroId))
  const value = (heroId, spotIndex) =>
    heroWeight(heroRecords.find((r) => r.id === heroId), goal, false, maxDps) *
    lanesCoverage(spots[spotIndex].world, heroes[heroId].rangeWorld, flatLanes)

  const best = (heroIndex, used) => {
    if (heroIndex === heroList.length) return 0
    let top = -Infinity
    for (let s = 0; s < spots.length; s += 1) {
      if (used.has(s)) continue
      top = Math.max(top, value(heroList[heroIndex], s) + best(heroIndex + 1, new Set([...used, s])))
    }
    return top
  }

  const placed = placeTeam(input({ map: mapOf(spots, ...lanes), presetEntries, heroes, heroRecords, effect: goal }))
  const total = placed.reduce((sum, entry) => {
    const weight = heroWeight(heroRecords.find((r) => r.id === entry.heroId), goal, false, maxDps)
    return sum + weight * entry.coverage
  }, 0)
  near(total, best(0, new Set()), 1e-9)
})

test('placeTeam reports clear errors for unusable input', () => {
  const base = {
    presetEntries: entries(['a', 1]),
    heroes: { a: art(5) },
    heroRecords: [record('a')],
  }
  assert.throws(() => placeTeam(input({ ...base, heroes: {} })), /rangeWorld|art/i)
  assert.throws(() => placeTeam(input({ ...base, heroRecords: [] })), /hero record/i)
  assert.throws(() => placeTeam(input({ ...base, presetEntries: entries(['a', 11]) })), /spots/i)
  assert.throws(() => placeTeam(input({ ...base, map: mapOf(TEN_SPOTS) })), /lane/i)
  assert.deepEqual(placeTeam(input({ ...base, presetEntries: [] })), [])
})

test('placeTeam places the example preset on the real first map', () => {
  const mapData = readJson('src', 'data', 'map-data.json')
  const gameData = readJson('src', 'data', 'game-data.json')
  const energyMembers = new Set(
    gameData.synergies.filter((synergy) => synergy.tags.includes('energy')).flatMap((synergy) => synergy.memberIds),
  )

  const placed = placeTeam({
    presetEntries: entries(['ballista', 3], ['berserker', 3], ['gladiator', 1], ['witch', 1], ['hunter', 1], ['druid', 1]),
    map: mapData.maps[0],
    heroes: mapData.heroes,
    heroRecords: gameData.heroes,
    effect: 'energy',
    synergyHeroIds: energyMembers,
  })

  assert.equal(placed.length, 10)
  assert.deepEqual(placed.map((entry) => entry.num).sort((a, b) => a - b), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
  for (const entry of placed) {
    assert.ok(entry.coverage > 0 && entry.coverage <= 1, `${entry.heroId} coverage ${entry.coverage}`)
  }
})
