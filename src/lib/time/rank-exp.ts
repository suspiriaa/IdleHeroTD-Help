// The rank exp curve of ci::bcb (pipeline/time-model.json rankExp): the exp a hero needs in total, counted from its
// last ascension, to stand at a rank. A rank up never lowers rankExp (cl::bmd), so the exp still missing for a
// target rank is the curve at that rank minus the exp gathered.
import type { TimeModel } from './types'

/** Above this the search for a rank stops; no hero reaches it (the curve is above 1e40 there). */
const RANK_SEARCH_LIMIT = 100000

/** Math.Round(value, 0) of .NET: half to even. */
function roundHalfEven(value: number): number {
  const floor = Math.floor(value)
  const diff = value - floor
  if (diff > 0.5) return floor + 1
  if (diff < 0.5) return floor
  return floor % 2 === 0 ? floor : floor + 1
}

const withSteps = (value: number, rank: number, steps: ReadonlyArray<{ threshold: number; step: number }>): number =>
  steps.reduce((total, { threshold, step }) => (rank > threshold ? total * (1 + (rank - threshold) * step) : total), value)

function plainCurve(rank: number, curve: TimeModel['rankExp']): number {
  const below = rank - 1
  let value = curve.base.value * below * below * below
  if (rank > curve.firstAbove.value) value *= 1 + rank * curve.firstStep.value
  return withSteps(value, rank, curve.steps)
}

function ascendedCurve(rank: number, ascension: number, curve: TimeModel['rankExp']): number {
  const { start, perAscension, divisor, power, ownStep } = curve.ascended
  let first = start
  for (let at = 0; at < ascension; at += 1) first *= Math.fround(perAscension + at)
  const value = (first / Math.pow(divisor, power)) * Math.pow(rank - 1, power)
  return withSteps(value, rank, [ownStep])
}

/** The total rank exp a hero of `ascension` needs to stand at `rank` (ci::bcb(rank, ascension)). */
export function requiredRankExp(rank: number, ascension: number, model: TimeModel): number {
  const curve = model.rankExp
  const value = ascension > 0 ? ascendedCurve(rank, ascension, curve) : plainCurve(rank, curve)
  return roundHalfEven(withSteps(value, rank, curve.highSteps))
}

/** The rank a hero stands at with `exp` gathered: the highest rank whose total it reaches (1 at least). */
export function rankFromExp(exp: number, ascension: number, model: TimeModel): number {
  let low = 1
  let high = RANK_SEARCH_LIMIT
  while (low < high) {
    const middle = Math.ceil((low + high) / 2)
    if (exp >= requiredRankExp(middle, ascension, model)) low = middle
    else high = middle - 1
  }
  return low
}

/** The exp still missing for `target`; 0 when the hero already stands there or above. */
export const expToRank = (exp: number, target: number, ascension: number, model: TimeModel): number =>
  Math.max(0, requiredRankExp(target, ascension, model) - exp)
