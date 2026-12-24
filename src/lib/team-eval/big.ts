// BigDouble-like values for the damage chain, which the game computes in BreakInfinity.BigDouble and
// which passes 1e308 at high waves. A value is a mantissa in [1, 10) times 10^exponent, or zero; the
// arithmetic runs on log10, so nothing turns into NaN or Infinity.
import { roundHalfEven } from './f32'
import type { BigValue } from './types'

export const BIG_ZERO: BigValue = Object.freeze({ mantissa: 0, exponent: 0 })

/**
 * BreakInfinity BigDouble::cfc, the library's rounding: a value whose exponent is below 17 is rounded
 * half to even (System.Math.Round), a larger one is kept. The library returns 0 for an exponent below −1
 * (a value below 0.1), which the half-to-even rounding of such a value gives as well. goals.json
 * perHitRounding and the level damage steps use it.
 */
export const ROUND_LIMIT_EXPONENT = 17

/** BigDouble::cfc of a plain value. */
export function bigRoundValue(value: number): number {
  if (Number.isNaN(value)) throw new RangeError('bigRoundValue: NaN')
  if (value === 0 || !Number.isFinite(value)) return value
  return Math.floor(Math.log10(Math.abs(value))) >= ROUND_LIMIT_EXPONENT ? value : roundHalfEven(value)
}

/** BigDouble::cfc of a value given as log10; the result as log10, -Infinity for zero. */
export function bigRoundLog10(log10: number): number {
  if (Number.isNaN(log10)) throw new RangeError('bigRoundLog10: NaN')
  if (log10 === -Infinity) return log10
  if (Math.floor(log10) >= ROUND_LIMIT_EXPONENT) return log10
  const rounded = bigRoundValue(10 ** log10)
  return rounded === 0 ? -Infinity : Math.log10(rounded)
}

export const isBigZero = (value: BigValue): boolean => value.mantissa === 0

/** The value 10^log10; -Infinity gives zero. */
export function bigFromLog10(log10: number): BigValue {
  if (log10 === -Infinity) return BIG_ZERO
  if (!Number.isFinite(log10)) throw new RangeError(`bigFromLog10: ${log10} is not a finite log10`)
  let exponent = Math.floor(log10)
  let mantissa = 10 ** (log10 - exponent)
  if (mantissa >= 10) {
    mantissa /= 10
    exponent += 1
  }
  return { mantissa, exponent }
}

/** A positive finite number or 0 as a BigValue. */
export function bigFromNumber(value: number): BigValue {
  if (!Number.isFinite(value) || value < 0) throw new RangeError(`bigFromNumber: ${value} is not a finite amount`)
  return value === 0 ? BIG_ZERO : bigFromLog10(Math.log10(value))
}

/** log10 of the value; -Infinity for zero. */
export const bigLog10 = (value: BigValue): number =>
  isBigZero(value) ? -Infinity : value.exponent + Math.log10(value.mantissa)

/** The value as a plain number (Infinity past the double range). */
export const bigToNumber = (value: BigValue): number => value.mantissa * 10 ** value.exponent

/** The sum of two values. */
export function bigAdd(a: BigValue, b: BigValue): BigValue {
  if (isBigZero(a)) return b
  if (isBigZero(b)) return a
  const high = Math.max(bigLog10(a), bigLog10(b))
  const low = Math.min(bigLog10(a), bigLog10(b))
  return bigFromLog10(high + Math.log1p(10 ** (low - high)) / Math.LN10)
}
