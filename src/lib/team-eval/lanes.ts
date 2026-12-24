// The enemy lanes of a map on the ground plane (X/Z, scene units): every path of src/data/map-data.json
// as a polyline walked from its first point (the spawn, by.usePath[0]) to its last (the tower), the
// arc-length intervals where a hero's range circle covers it (cl::bmk: dx² + dz² <= range², the
// boundary included) and the point at an arc length. The covered length of a lane is the one
// src/lib/placement.ts measures (pathCoverage); here the intervals themselves are needed.
import type { MapData } from '../types'
import type { GroundPosition } from './types'

export interface Lane {
  points: GroundPosition[]
  /** cumulative[i] = arc length from the spawn to points[i]. */
  cumulative: number[]
  length: number
}

/** A covered stretch of a lane: [from, to] in arc length, from <= to. */
export type Interval = readonly [number, number]

/** Arc lengths closer than this are one point (joints of consecutive segments). */
const JOIN_EPSILON = 1e-9

const laneCache = new WeakMap<object, Lane[]>()

function laneOf(points: GroundPosition[]): Lane {
  const cumulative = [0]
  for (let i = 1; i < points.length; i += 1) {
    cumulative.push(cumulative[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].z - points[i - 1].z))
  }
  return { points, cumulative, length: cumulative[cumulative.length - 1] }
}

/** The lanes of a map (memoized per map object); throws for an unknown map or a map without a lane. */
export function lanesOf(mapData: MapData, mapIndex: number): Lane[] {
  const map = mapData.maps.find((entry) => entry.index === mapIndex)
  if (!map) throw new RangeError(`map-data has no map ${mapIndex}`)
  let lanes = laneCache.get(map)
  if (!lanes) {
    lanes = map.paths.map((path) => laneOf(path.map((point) => ({ x: point.world.x, z: point.world.z }))))
    if (lanes.length === 0 || lanes.some((lane) => !(lane.length > 0))) throw new Error(`map ${mapIndex} has no enemy lane`)
    laneCache.set(map, lanes)
  }
  return lanes
}

// The part [t0, t1] of segment a → b (t from 0 to 1) inside the circle, or null.
function segmentPart(a: GroundPosition, b: GroundPosition, center: GroundPosition, range: number): [number, number] | null {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const squared = dx * dx + dz * dz
  if (squared === 0) return null
  const fx = a.x - center.x
  const fz = a.z - center.z
  const half = fx * dx + fz * dz
  const discriminant = half * half - squared * (fx * fx + fz * fz - range * range)
  if (discriminant < 0) return null
  const root = Math.sqrt(discriminant)
  const t0 = Math.max(0, (-half - root) / squared)
  const t1 = Math.min(1, (-half + root) / squared)
  return t1 >= t0 ? [t0, t1] : null
}

/** The covered intervals of a lane, in walking order, joined where they touch. */
export function coverIntervals(lane: Lane, center: GroundPosition, range: number): Interval[] {
  if (!(range > 0)) return []
  const result: Array<[number, number]> = []
  for (let i = 1; i < lane.points.length; i += 1) {
    const part = segmentPart(lane.points[i - 1], lane.points[i], center, range)
    if (!part) continue
    const start = lane.cumulative[i - 1]
    const span = lane.cumulative[i] - start
    const from = start + part[0] * span
    const to = start + part[1] * span
    const last = result[result.length - 1]
    if (last && from - last[1] <= JOIN_EPSILON) last[1] = Math.max(last[1], to)
    else result.push([from, to])
  }
  return result
}

/** True when the arc length lies in one of the intervals (ends included). */
export const covers = (intervals: ReadonlyArray<Interval>, arc: number): boolean =>
  intervals.some(([from, to]) => arc >= from - JOIN_EPSILON && arc <= to + JOIN_EPSILON)

/** The point of the lane at an arc length (clamped to the lane). */
export function pointAt(lane: Lane, arc: number): GroundPosition {
  const at = Math.min(Math.max(arc, 0), lane.length)
  let i = 1
  while (i < lane.points.length - 1 && lane.cumulative[i] < at) i += 1
  const start = lane.cumulative[i - 1]
  const span = lane.cumulative[i] - start
  const t = span > 0 ? (at - start) / span : 0
  const a = lane.points[i - 1]
  const b = lane.points[i]
  return { x: a.x + t * (b.x - a.x), z: a.z + t * (b.z - a.z) }
}
