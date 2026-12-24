import type { EffectKey, HeroArt, HeroRecord, MapInfo, MapPlacement } from './types'

/** A point on the ground plane; the height axis does not matter for ranges and lanes. */
interface GroundPoint {
  x: number
  z: number
}

export interface PlacementInput {
  presetEntries: Array<{ heroId: string; count: number }>
  map: MapInfo
  heroes: Record<string, HeroArt>
  heroRecords: HeroRecord[]
  effect: EffectKey
  /** Heroes that take part in an active synergy of the preset. */
  synergyHeroIds: ReadonlySet<string>
}

export interface PlacedHero {
  heroId: string
  /** 0-based index among the copies of the same hero. */
  copy: number
  /** `num` of the map placement the hero stands on. */
  num: number
  /** Share of the map's total enemy lane length inside the hero's range from that spot (0-1). */
  coverage: number
}

type GoalKind = 'damage' | 'economy'

const GOAL_KIND: Record<EffectKey, GoalKind> = {
  dps: 'damage',
  crit: 'damage',
  'attack-speed': 'damage',
  skill: 'damage',
  gold: 'economy',
  energy: 'economy',
  exp: 'economy',
  cooldown: 'economy',
}

/** On economy goals a synergy member already pays off through its synergy, so where it stands matters less. */
const SYNERGY_MEMBER_ECONOMY_WEIGHT = 0.35
/** Weighted totals closer than this are treated as equal when breaking ties. */
const TIE_EPSILON = 1e-9
/** The assignment search is a bitmask over the spots, which stays small up to this many. */
const MAX_SPOTS = 16

function segmentLength(from: GroundPoint, to: GroundPoint): number {
  return Math.hypot(to.x - from.x, to.z - from.z)
}

/** Length of the segment from -> to that lies inside the circle (exact, from the circle/line intersection). */
function segmentLengthInCircle(from: GroundPoint, to: GroundPoint, center: GroundPoint, radius: number): number {
  const dx = to.x - from.x
  const dz = to.z - from.z
  const squaredLength = dx * dx + dz * dz
  if (squaredLength === 0) return 0

  const fx = from.x - center.x
  const fz = from.z - center.z
  const halfLinear = fx * dx + fz * dz
  const discriminant = halfLinear * halfLinear - squaredLength * (fx * fx + fz * fz - radius * radius)
  if (discriminant <= 0) return 0

  const root = Math.sqrt(discriminant)
  const enter = Math.min(1, Math.max(0, (-halfLinear - root) / squaredLength))
  const leave = Math.min(1, Math.max(0, (-halfLinear + root) / squaredLength))
  return (leave - enter) * Math.sqrt(squaredLength)
}

function pathLength(path: readonly GroundPoint[]): number {
  return path.slice(1).reduce((sum, point, index) => sum + segmentLength(path[index], point), 0)
}

interface PathMeasure {
  covered: number
  total: number
}

function measurePath(spot: GroundPoint, range: number, path: readonly GroundPoint[]): PathMeasure {
  const segments = path.slice(1).map((point, index) => ({ from: path[index], to: point }))
  return segments.reduce<PathMeasure>(
    (sum, { from, to }) => ({
      covered: sum.covered + (range > 0 ? segmentLengthInCircle(from, to, spot, range) : 0),
      total: sum.total + segmentLength(from, to),
    }),
    { covered: 0, total: 0 },
  )
}

function toCoverage({ covered, total }: PathMeasure): number {
  return total > 0 ? Math.min(1, covered / total) : 0
}

/** Share (0-1) of one lane polyline that lies within `range` of `spot`. */
export function pathCoverage(spot: GroundPoint, range: number, path: readonly GroundPoint[]): number {
  return toCoverage(measurePath(spot, range, path))
}

/** Share (0-1) of all lanes together (covered length over total length) within `range` of `spot`. */
export function lanesCoverage(spot: GroundPoint, range: number, lanes: ReadonlyArray<readonly GroundPoint[]>): number {
  const measure = lanes.reduce<PathMeasure>(
    (sum, lane) => {
      const next = measurePath(spot, range, lane)
      return { covered: sum.covered + next.covered, total: sum.total + next.total }
    },
    { covered: 0, total: 0 },
  )
  return toCoverage(measure)
}

/**
 * How much a hero's coverage counts. Damage goals favour strong base DPS (1 to 2, relative to the
 * strongest hero in `maxBaseDpsRatio`); economy goals discount synergy members to 0.35.
 */
export function heroWeight(
  hero: HeroRecord,
  effect: EffectKey,
  synergyParticipant: boolean,
  maxBaseDpsRatio: number,
): number {
  if (GOAL_KIND[effect] === 'damage') {
    return maxBaseDpsRatio > 0 ? 1 + hero.baseDpsRatio / maxBaseDpsRatio : 1
  }
  return synergyParticipant ? SYNERGY_MEMBER_ECONOMY_WEIGHT : 1
}

interface RosterSlot {
  heroId: string
  copy: number
}

/** One slot per hero copy, ordered by hero id and then copy index. */
function buildRoster(presetEntries: PlacementInput['presetEntries']): RosterSlot[] {
  const counts = new Map<string, number>()
  for (const { heroId, count } of presetEntries) {
    if (!Number.isInteger(count) || count < 0) {
      throw new Error(`Preset entry for "${heroId}" has an invalid count: ${count}`)
    }
    counts.set(heroId, (counts.get(heroId) ?? 0) + count)
  }

  return [...counts.keys()]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .flatMap((heroId) => Array.from({ length: counts.get(heroId) ?? 0 }, (_, copy) => ({ heroId, copy })))
}

function countBits(value: number): number {
  let bits = 0
  for (let rest = value; rest > 0; rest >>= 1) bits += rest & 1
  return bits
}

/**
 * Picks one spot per row so that the sum of `values[row][spot]` is the maximum over all assignments.
 * Among equally good assignments it returns the one whose spot indices, read row by row, are the
 * smallest. `values` has one row per hero (at most `spotCount` rows) and one column per spot.
 */
function solveAssignment(values: number[][], spotCount: number): number[] {
  const rowCount = values.length
  const maskCount = 1 << spotCount

  // bestFrom[mask]: best total for the rows popcount(mask)..rowCount-1 on the spots outside `mask`.
  const bestFrom = new Float64Array(maskCount).fill(-Infinity)
  for (let mask = maskCount - 1; mask >= 0; mask -= 1) {
    const row = countBits(mask)
    if (row > rowCount) continue
    if (row === rowCount) {
      bestFrom[mask] = 0
      continue
    }
    for (let spot = 0; spot < spotCount; spot += 1) {
      const bit = 1 << spot
      if ((mask & bit) === 0) {
        bestFrom[mask] = Math.max(bestFrom[mask], values[row][spot] + bestFrom[mask | bit])
      }
    }
  }

  const chosen: number[] = []
  let used = 0
  for (let row = 0; row < rowCount; row += 1) {
    const target = bestFrom[used] - TIE_EPSILON
    let pick = -1
    for (let spot = 0; spot < spotCount && pick < 0; spot += 1) {
      const bit = 1 << spot
      if ((used & bit) === 0 && values[row][spot] + bestFrom[used | bit] >= target) pick = spot
    }
    chosen.push(pick)
    used |= 1 << pick
  }
  return chosen
}

interface HeroCoverage {
  weight: number
  /** Coverage of the hero from each spot, in spot order. */
  bySpot: number[]
}

function measureHero(
  heroId: string,
  input: PlacementInput,
  spots: ReadonlyArray<MapPlacement>,
  lanes: ReadonlyArray<readonly GroundPoint[]>,
  maxBaseDpsRatio: number,
): HeroCoverage {
  const art = Object.hasOwn(input.heroes, heroId) ? input.heroes[heroId] : undefined
  if (!art) throw new Error(`No art data (rangeWorld) for hero "${heroId}"`)
  const record = input.heroRecords.find((candidate) => candidate.id === heroId)
  if (!record) throw new Error(`No hero record for "${heroId}"`)

  const weight = heroWeight(record, input.effect, input.synergyHeroIds.has(heroId), maxBaseDpsRatio)
  return { weight, bySpot: spots.map((placement) => lanesCoverage(placement.world, art.rangeWorld, lanes)) }
}

/**
 * Assigns every hero copy of the preset to its own placement of the map so that the weighted
 * coverage of the enemy lanes (see `heroWeight`, `lanesCoverage`) is as large as possible.
 * Exact ties go to the lower placement `num`, then to the lower hero id, then to the lower copy index.
 * The result is ordered by hero id and copy index.
 */
export function placeTeam(input: PlacementInput): PlacedHero[] {
  const roster = buildRoster(input.presetEntries)
  if (roster.length === 0) return []

  const { map } = input
  const spots = [...map.placements].sort((a, b) => a.num - b.num)
  if (roster.length > spots.length) {
    throw new Error(`Preset has ${roster.length} heroes but map "${map.key}" has only ${spots.length} spots`)
  }
  if (spots.length > MAX_SPOTS) {
    throw new Error(`Map "${map.key}" has ${spots.length} spots, more than the ${MAX_SPOTS} supported`)
  }

  const lanes = map.paths.map((lane) => lane.map((point) => point.world))
  if (lanes.reduce((sum, lane) => sum + pathLength(lane), 0) <= 0) {
    throw new Error(`Map "${map.key}" has no enemy lane`)
  }

  const maxBaseDpsRatio = Math.max(0, ...input.heroRecords.map((record) => record.baseDpsRatio))
  const heroIds = [...new Set(roster.map((slot) => slot.heroId))]
  const measured = new Map(heroIds.map((heroId) => [heroId, measureHero(heroId, input, spots, lanes, maxBaseDpsRatio)]))

  const values = roster.map(({ heroId }) => {
    const { weight, bySpot } = measured.get(heroId) as HeroCoverage
    return bySpot.map((coverage) => weight * coverage)
  })
  const chosen = solveAssignment(values, spots.length)

  return roster.map(({ heroId, copy }, row) => ({
    heroId,
    copy,
    num: spots[chosen[row]].num,
    coverage: (measured.get(heroId) as HeroCoverage).bySpot[chosen[row]],
  }))
}
