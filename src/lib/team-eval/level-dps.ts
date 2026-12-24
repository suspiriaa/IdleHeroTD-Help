// The level damage of a hero instance (cp.levelDps_big) at a level, from upgrade-model.json
// formulas.heroLevel: a hero starts at level 1 with dpsStart (scene data), and every level, paid or
// free (dl::bpv, cq::bnz), sets x ← BigDouble::cfc((x + dpsAdd) × dpsGrowth), dpsGrowth a float32
// literal. While x is below the rounding limit of cfc each step rounds half to even; above it the steps
// no longer round and the closed form x(n) = g^n (x0 + c) − c, c = dpsAdd·g / (g − 1), is taken in log10.
import type { HeroLevelFormula } from '../economy/types'
import { ROUND_LIMIT_EXPONENT } from './big'
import { f32, roundHalfEven } from './f32'

/** The heroLevel constants the level damage needs. */
export type LevelDpsFormula = Pick<HeroLevelFormula, 'dpsAdd' | 'dpsGrowth'> & { dpsStart: number }

/** A level damage: its log10, and its exact value while it is below the rounding limit (else null). */
export interface LevelDps {
  log10: number
  value: number | null
}

interface Trajectory {
  /** values[n − 1] = the level damage at level n, for every level whose value is below the limit. */
  values: number[]
  /** log10 of (x + c) at the first level at or past the limit, and that level. */
  tailStartLevel: number
  tailLog10: number
}

const ROUND_LIMIT = 10 ** ROUND_LIMIT_EXPONENT

function trajectoryOf(formula: LevelDpsFormula): Trajectory {
  const growth = f32(formula.dpsGrowth)
  const values: number[] = []
  let x = formula.dpsStart
  while (x < ROUND_LIMIT) {
    values.push(x)
    x = roundHalfEven((x + formula.dpsAdd) * growth)
  }
  const c = (formula.dpsAdd * growth) / (growth - 1)
  return { values, tailStartLevel: values.length + 1, tailLog10: Math.log10(x + c) }
}

const trajectories = new WeakMap<object, Trajectory>()

function trajectory(formula: LevelDpsFormula): Trajectory {
  let known = trajectories.get(formula)
  if (!known) {
    known = trajectoryOf(formula)
    trajectories.set(formula, known)
  }
  return known
}

/**
 * The level damage at a level (paid and free levels both count). A level below 1 is taken as level 1,
 * the start of a hero.
 */
export function levelDpsAt(level: number, formula: LevelDpsFormula): LevelDps {
  if (!Number.isFinite(level)) throw new RangeError(`levelDpsAt: ${level} is not a level`)
  const at = Math.max(1, Math.floor(level))
  const path = trajectory(formula)
  if (at < path.tailStartLevel) {
    const value = path.values[at - 1]
    return { log10: Math.log10(value), value }
  }
  const growth = f32(formula.dpsGrowth)
  const c = (formula.dpsAdd * growth) / (growth - 1)
  const upper = path.tailLog10 + (at - path.tailStartLevel) * Math.log10(growth)
  return { log10: upper + Math.log1p(-c * 10 ** -upper) / Math.LN10, value: null }
}

/** A level damage given as log10 (a save value or a member's own), with its value while below the limit. */
export function levelDpsFromLog10(log10: number): LevelDps {
  if (!Number.isFinite(log10)) throw new RangeError(`levelDpsFromLog10: ${log10} is not a finite log10`)
  return { log10, value: log10 < ROUND_LIMIT_EXPONENT ? 10 ** log10 : null }
}
