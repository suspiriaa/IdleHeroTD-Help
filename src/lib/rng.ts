// The seeded random source shared by the wave simulation and the team evaluator (mulberry32): the same
// seed gives the same draws, so the same team, context and options give the same result.

/** A uniform draw in [0, 1). */
export type Rng = () => number

/** A mulberry32 generator started at `seed` (an integer; other numbers are truncated to 32 bits). */
export function createRng(seed: number): Rng {
  let state = seed | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

/** An integer in [0, count). */
export const pick = (rng: Rng, count: number): number => Math.floor(rng() * count)
