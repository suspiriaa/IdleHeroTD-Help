// The spawns of the waves the one-shot race (one-shot-race.ts) and the tag timing (tag-timing.ts) play, as
// the wave simulation spawns them (team-sim/enemies.ts startWave and stepEnemies):
// - a wave has the spawns of its wave kind; with the chance of the extra boss (goals-waves.json
//   waveComposition extraBoss, bz::baj IL_063D) it has one spawn more and its spawn spacing is multiplied
//   by extraBossFactor (bz::baj IL_064D-IL_065A); the draw of each wave comes from the seed + 2;
// - spawn j of a wave waits firstDelay + spacing × j from the start of the wave; with a frame time the
//   wait is counted down by one frame time per frame, by the same float64 subtraction as the simulation,
//   and the enemy spawns in the first frame in which it is at most 0 (at least one frame after the start);
//   without one it spawns when the wait ends;
// - the lanes are drawn in blocks that hold every lane once, each block shuffled (cf::bbg draws a lane
//   at random), from the seed.
import { createRng } from '../rng'

/** What the spawns of a stream depend on. */
export interface SpawnStream {
  spacing: number
  firstDelay: number
  /** The spawns of each wave kind played, in order (without the extra boss). */
  counts: ReadonlyArray<number>
  /** Chance of an extra boss per wave (0 for none) and the spacing factor of a wave with it. */
  extraBoss?: number
  extraBossFactor?: number
  seed: number
}

/** The spawns of a stream. */
export interface WaveSpawns {
  /** Game seconds from the start of each wave to each of its spawns. */
  offsets: ReadonlyArray<ReadonlyArray<number>>
  /** The lane of each spawn, in spawn order over the waves. */
  lanes: ReadonlyArray<number>
}

const drawCache = new Map<string, ReadonlyArray<number>>()

/** The lanes of `count` spawns: blocks holding every lane once, each block shuffled (kept per arguments). */
export function laneDraw(count: number, lanes: number, seed: number): ReadonlyArray<number> {
  const key = `${count}|${lanes}|${seed}`
  let known = drawCache.get(key)
  if (!known) drawCache.set(key, (known = Object.freeze(drawFresh(count, lanes, seed))))
  return known
}

function drawFresh(count: number, lanes: number, seed: number): number[] {
  const rng = createRng(seed)
  const result: number[] = []
  while (result.length < count) {
    const block = Array.from({ length: lanes }, (_, lane) => lane)
    for (let i = block.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1))
      ;[block[i], block[j]] = [block[j], block[i]]
    }
    result.push(...block)
  }
  return result.slice(0, count)
}

// The offsets of the spawns of a wave by first delay, spacing and frame time, grown as waves need more.
const offsetCache = new Map<string, number[]>()

/** The game seconds from the start of a wave to its spawn j (see the header), kept per arguments. */
export function spawnOffsets(firstDelay: number, spacing: number, frame: number, count: number): ReadonlyArray<number> {
  const key = `${firstDelay}|${spacing}|${frame}`
  let known = offsetCache.get(key)
  if (!known) offsetCache.set(key, (known = []))
  for (let j = known.length; j < count; j += 1) {
    let wait = firstDelay + spacing * j
    if (frame <= 0) {
      known.push(wait)
      continue
    }
    let frames = 0
    do {
      wait -= frame
      frames += 1
    } while (wait > 0)
    known.push(frames * frame)
  }
  return known
}

/** The spawns of every wave of a stream: the extra boss draws, the spawn offsets and the lanes. */
export function waveSpawns(stream: SpawnStream, laneCount: number, frame: number): WaveSpawns {
  const extraBoss = stream.extraBoss ?? 0
  const rng = createRng(stream.seed + 2)
  let total = 0
  const offsets = stream.counts.map((count) => {
    const extra = extraBoss > 0 && rng() < extraBoss
    const spawns = count + (extra ? 1 : 0)
    total += spawns
    const spacing = extra ? stream.spacing * (stream.extraBossFactor ?? 1) : stream.spacing
    return spawnOffsets(stream.firstDelay, spacing, frame, spawns).slice(0, spawns)
  })
  return { offsets, lanes: laneDraw(total, laneCount, stream.seed) }
}
