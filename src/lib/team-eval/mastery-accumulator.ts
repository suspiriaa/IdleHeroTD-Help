// The mastery accumulators of the aura heroes whose mastery grows with the kills (skill-mastery.json
// accumulator: the ballista and the veteran). On each kill of an enemy carrying the tag of the type (by::zt),
// each copy of the type whose skill is active and whose range covers the enemy adds the step perLevel × mp × L
// (float32) while it is below step × cap (the others are skipped, IL_323C-IL_325A); a copy is reset when its
// own active time ends (cl::Update); the enemy keeps the largest accumulator among the active copies covering
// it, read at its death before the kill adds (by::bag). So each copy is a counter of its own window.
// The closed form (accumulator.timeAverage, a modelChoice) takes the kills a copy covers as a Poisson stream:
// a kill in the copy's window reads step × min(N, n), N the kills it covered earlier in the same window.
import { add32, f32, mul32 } from './f32'
import type { GroundPosition } from './types'

/** The accumulator of one hero type at a mastery level. */
export interface AccumulatorSpec {
  /** perLevel × mp × L, float32. */
  step: number
  /** Adds until the loop stops: 100 or 101 by float32 rounding (0 at mastery level 0). */
  steps: number
  /** The value after the last add. */
  cap: number
}

const NEUTRAL: AccumulatorSpec = Object.freeze({ step: 0, steps: 0, cap: 0 })

/** The float32 replay of `m += step while m < step × capSteps` (by::zt): the step, the number of adds and the cap. */
export function accumulatorSpec(perLevel: number, masteryPower: number, level: number, capSteps: number): AccumulatorSpec {
  if (!Number.isInteger(capSteps) || capSteps < 1) throw new Error(`skill-mastery.json accumulator: the cap must be a whole number of steps, got ${capSteps}`)
  const step = mul32(mul32(f32(perLevel), masteryPower), level)
  if (!(step > 0)) return NEUTRAL
  const limit = mul32(step, capSteps)
  let cap = 0
  let steps = 0
  while (cap < limit) {
    cap = add32(cap, step)
    steps += 1
    if (steps > capSteps + 1) throw new Error(`skill-mastery.json accumulator: the float32 loop has not stopped after ${steps} steps`)
  }
  if (steps < capSteps) throw new Error(`skill-mastery.json accumulator: the float32 loop stopped after ${steps} of ${capSteps} steps`)
  return { step, steps, cap }
}

// P(X > j) for j = 0 … count − 1, X ~ Poisson(mean), from the log of each term (no underflow at large means).
function tailsAbove(mean: number, count: number): number[] {
  const tails = new Array<number>(count)
  if (!(mean > 0)) return tails.fill(0)
  const logMean = Math.log(mean)
  let logFactorial = 0
  let below = 0
  for (let j = 0; j < count; j += 1) {
    if (j > 0) logFactorial += Math.log(j)
    below += Math.exp(-mean + j * logMean - logFactorial)
    tails[j] = Math.max(0, 1 - below)
  }
  return tails
}

/**
 * The kill-weighted mean step count of the kills a copy's window covers: E[Σ_{k=1..K} min(k − 1, n)] / Λ with
 * K ~ Poisson(Λ) the kills the window covers (the k-th kill reads the k − 1 before it); 0 without kills.
 */
export function meanSteps(perWindow: number, steps: number): number {
  if (!(steps > 0) || !(perWindow > 0)) return 0
  const atLeast = tailsAbove(perWindow, steps) // P(K ≥ k) = P(K > k − 1), k = 1 … n
  let sum = 0
  let counted = 0
  for (let k = 1; k <= steps; k += 1) {
    sum += atLeast[k - 1] * (k - 1)
    counted += atLeast[k - 1]
  }
  // Past the n-th kill every kill reads n: Σ_{k>n} P(K ≥ k) = Λ − Σ_{k≤n} P(K ≥ k). A mean of min(·, n) is at most n.
  return Math.min(steps, (sum + steps * Math.max(0, perWindow - counted)) / perWindow)
}

/**
 * The kill-weighted law of the steps a kill of the window reads, X = min(k − 1, n): P(X ≥ j) for j = 1 … n,
 * (1/Λ) Σ_{k>j} P(K ≥ k) = (Λ − Σ_{k≤j} P(K ≥ k)) / Λ; 0 without kills. Its sum is meanSteps.
 */
export function readTails(perWindow: number, steps: number): number[] {
  if (!(steps > 0)) return []
  if (!(perWindow > 0)) return new Array<number>(steps).fill(0)
  let counted = 0
  return tailsAbove(perWindow, steps).map((atLeast) => {
    counted += atLeast
    return Math.min(1, Math.max(0, (perWindow - counted) / perWindow))
  })
}

/** The mean of the largest of independent reads given by their laws (readTails): Σ_j 1 − Π (1 − P(X_c ≥ j)). */
export function largestRead(laws: ReadonlyArray<ReadonlyArray<number>>): number {
  if (laws.length === 0) return 0
  if (laws.length === 1) return laws[0].reduce((sum, tail) => sum + tail, 0)
  // A copy that reads nothing has an empty law: its P(X ≥ j) is 0 at every j.
  const length = Math.max(...laws.map((law) => law.length))
  let sum = 0
  for (let j = 0; j < length; j += 1) sum += 1 - laws.reduce((none, law) => none * (1 - (law[j] ?? 0)), 1)
  return sum
}

/** Where an accumulator enters a kill's payout (TagValues): the ballista's kill exp, the veteran's super exp amount. */
export type AccumulatorSlot = 'killExpMastery' | 'superExpMastery'

const SLOT_OF_READ: Readonly<Record<string, AccumulatorSlot>> = { killExp: 'killExpMastery', superExpAmount: 'superExpMastery' }

interface AccumulatorView {
  mastery: Record<string, {
    accumulator?: { step?: { value?: number }; cap?: { value?: number } }
    reads?: Array<{ applies: string; k?: { value?: number } }>
  }>
}

/** The accumulator of a hero type as skill-mastery.json states it. */
export interface AccumulatorTable {
  perLevel: number
  capSteps: number
  slot: AccumulatorSlot
  /** The factor of m in the Training Dummy's read (1 + k·m). */
  trainerK: number
}

/** The accumulator of `heroId` (skill-mastery.json mastery.<hero>.accumulator), or null for a hero without one. */
export function accumulatorTable(models: { skillMastery: unknown }, heroId: string): AccumulatorTable | null {
  const entry = (models.skillMastery as AccumulatorView).mastery[heroId]
  if (!entry?.accumulator) return null
  const where = `skill-mastery.json mastery.${heroId}`
  const perLevel = entry.accumulator.step?.value
  const capSteps = entry.accumulator.cap?.value
  if (typeof perLevel !== 'number' || typeof capSteps !== 'number') throw new Error(`${where}.accumulator: no step or cap value`)
  const main = entry.reads?.find((read) => SLOT_OF_READ[read.applies])
  const trainer = entry.reads?.find((read) => read.applies.startsWith('trainer'))
  if (!main || typeof trainer?.k?.value !== 'number') throw new Error(`${where}.reads: no read of a kill and of the Training Dummy with its k`)
  return { perLevel, capSteps, slot: SLOT_OF_READ[main.applies], trainerK: trainer.k.value }
}

/** One copy of an accumulator hero type, as the tag model sees it. */
export interface AccumulatorCopy {
  /** Share of time its skill is active (skill-timing.json window form). */
  uptime: number
  /** Active time A, seconds. */
  activeTime: number
  /** True when its aura covers a death point. */
  covers: (point: GroundPosition) => boolean
}

/** A death point of the waves with the enemies per wave that die there. */
export interface TaggedDeath {
  point: GroundPosition
  perWave: number
}

/** What a kill of a copy's window reads: the kill-weighted mean accumulator and the law of its steps. */
export interface AccumulatorRead {
  mean: number
  /** P(X ≥ j) for j = 1 … n (readTails). */
  tails: number[]
}

/**
 * What the kills a copy's window covers read (timeAverage): a copy grows only on the deaths it covers while
 * its own window is open (by::zt IL_323C-IL_325A), so it counts the kills per second it covers, over the
 * seconds a wave lasts, for the A seconds of its window; the other copies do not change it.
 */
export function accumulatorReads(spec: AccumulatorSpec, copies: ReadonlyArray<AccumulatorCopy>, deaths: ReadonlyArray<TaggedDeath>, waveSeconds: number): AccumulatorRead[] {
  return copies.map((copy) => {
    if (!(spec.steps > 0) || !(waveSeconds > 0) || !(copy.uptime > 0) || !(copy.activeTime > 0)) return { mean: 0, tails: [] }
    const covered = deaths.reduce((sum, death) => sum + (copy.covers(death.point) ? death.perWave : 0), 0)
    const perWindow = (covered / waveSeconds) * copy.activeTime
    return { mean: spec.step * meanSteps(perWindow, spec.steps), tails: readTails(perWindow, spec.steps) }
  })
}

/** The Training Dummy's factor k of each payout slot (1 + k·m), from the accumulator heroes of skill-mastery.json. */
export function trainerKBySlot(models: { skillMastery: unknown }): Record<AccumulatorSlot, number> {
  const bySlot: Partial<Record<AccumulatorSlot, number>> = {}
  for (const heroId of Object.keys((models.skillMastery as AccumulatorView).mastery)) {
    const table = accumulatorTable(models, heroId)
    if (table) bySlot[table.slot] = table.trainerK
  }
  if (bySlot.killExpMastery === undefined || bySlot.superExpMastery === undefined) throw new Error('skill-mastery.json: an accumulator slot without a hero')
  return bySlot as Record<AccumulatorSlot, number>
}
