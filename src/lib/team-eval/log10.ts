// Yields as log10. Gold passes the double range at high waves, so every yield is carried as log10;
// a yield of 0 is carried as the log10 of the smallest positive double, so a yield is never NaN or
// an Infinity. A payout is an Amount: its plain value while it is small enough for the game's
// roundings to matter, its log10 always. Expected values are summed with a running reference
// exponent (LogSum).
import { bigRoundValue } from './big'
import { roundHalfEven } from './f32'

/** The log10 a zero yield is carried as: log10 of the smallest positive double. */
export const LOG10_ZERO = Math.log10(Number.MIN_VALUE)

/** Payouts above 10^15 are carried as log10 only: the game's roundings are below their precision. */
const PLAIN_LIMIT = 1e15

/** A log10 as a yield: -Infinity becomes LOG10_ZERO; NaN and +Infinity are errors. */
export function yieldLog10(log10: number): number {
  if (Number.isNaN(log10) || log10 === Infinity) throw new RangeError(`a yield is not a finite log10: ${log10}`)
  return log10 === -Infinity ? LOG10_ZERO : Math.max(log10, LOG10_ZERO)
}

/** A payout: log10 (-Infinity for 0) and the plain value while it is at most 1e15 (else null). */
export interface Amount {
  log10: number
  value: number | null
}

export const ZERO_AMOUNT: Amount = Object.freeze({ log10: -Infinity, value: 0 })

/** An amount from a plain non-negative value. */
export function amountOf(value: number): Amount {
  if (!(value >= 0) || !Number.isFinite(value)) throw new RangeError(`not a payout: ${value}`)
  return value <= PLAIN_LIMIT ? { log10: value > 0 ? Math.log10(value) : -Infinity, value } : { log10: Math.log10(value), value: null }
}

/** An amount from a log10. */
export function amountFromLog10(log10: number): Amount {
  if (Number.isNaN(log10) || log10 === Infinity) throw new RangeError(`not a payout log10: ${log10}`)
  if (log10 === -Infinity) return ZERO_AMOUNT
  return log10 <= Math.log10(PLAIN_LIMIT) ? amountOf(10 ** log10) : { log10, value: null }
}

/** The amount times a positive factor given as a plain number (a double product). */
export function scaleAmount(amount: Amount, factor: number): Amount {
  if (!(factor >= 0)) throw new RangeError(`not a payout factor: ${factor}`)
  if (amount.value !== null) {
    const product = amount.value * factor
    if (Number.isFinite(product)) return amountOf(product)
  }
  return amountFromLog10(amount.log10 + Math.log10(factor))
}

/** The amount times a factor given as log10. */
export const scaleAmountLog10 = (amount: Amount, factorLog10: number): Amount =>
  factorLog10 < 300 && factorLog10 > -300 ? scaleAmount(amount, 10 ** factorLog10) : amountFromLog10(amount.log10 + factorLog10)

/** The rounding a payout takes: System.Math.Round (half to even) or BigDouble::cfc. */
export type Rounding = 'mathRound' | 'bigRound'

/** The amount after the rounding: exact while it is plain, unchanged above. */
export function roundAmount(amount: Amount, rounding: Rounding): Amount {
  if (amount.value === null) return amount
  return amountOf(rounding === 'bigRound' ? bigRoundValue(amount.value) : roundHalfEven(amount.value))
}

/** The sum of two amounts. */
export function addAmounts(a: Amount, b: Amount): Amount {
  if (a.value !== null && b.value !== null) return amountOf(a.value + b.value)
  const acc = emptySum()
  addLog(acc, a.log10)
  addLog(acc, b.log10)
  return amountFromLog10(sumLog10(acc))
}

/**
 * A proc chain: chance shares (0 to 1) and amount multipliers of the super, ultra and divine roll. The
 * divine roll comes after an ultra proc; without divineShare the chain has two tiers.
 */
export interface ProcRoll {
  superShare: number
  superAmount: number
  ultraShare: number
  ultraAmount: number
  divineShare?: number
  divineAmount?: number
}

export const NO_PROCS: ProcRoll = Object.freeze({ superShare: 0, superAmount: 1, ultraShare: 0, ultraAmount: 1 })

/**
 * The expected payout after the super, ultra and divine rolls of a base payout (goals.json procRoll):
 * (1 − s)·x + s(1 − u)·R(x·S) + s·u(1 − d)·R(x·S·U) + s·u·d·R(x·S·U·D), R the payout's last rounding. The
 * value is an expectation, so it is not rounded itself. Without a divine share (d = 0) it is the two-tier
 * sum, term for term.
 */
export function expectProcs(base: Amount, roll: ProcRoll, rounding: Rounding): Amount {
  const { superShare: s, superAmount: S, ultraShare: u, ultraAmount: U } = roll
  if ((roll.divineShare ?? 0) > 0 && s > 0 && u > 0) return expectDivine(base, roll, rounding)
  const noProc = roundAmount(base, rounding)
  const superOnly = roundAmount(scaleAmount(base, S), rounding)
  const ultra = roundAmount(scaleAmount(base, S * U), rounding)
  if (noProc.value !== null && superOnly.value !== null && ultra.value !== null) {
    return amountOf((1 - s) * noProc.value + s * (1 - u) * superOnly.value + s * u * ultra.value)
  }
  const acc = emptySum()
  addLog(acc, noProc.log10, 1 - s)
  addLog(acc, superOnly.log10, s * (1 - u))
  addLog(acc, ultra.log10, s * u)
  return amountFromLog10(sumLog10(acc))
}

// The four-tier chain, for a divine share above 0.
function expectDivine(base: Amount, roll: ProcRoll, rounding: Rounding): Amount {
  const { superShare: s, superAmount: S, ultraShare: u, ultraAmount: U, divineShare: d = 0, divineAmount: D = 1 } = roll
  const noProc = roundAmount(base, rounding)
  const superOnly = roundAmount(scaleAmount(base, S), rounding)
  const ultra = roundAmount(scaleAmount(base, S * U), rounding)
  const divine = roundAmount(scaleAmount(base, S * U * D), rounding)
  if (noProc.value !== null && superOnly.value !== null && ultra.value !== null && divine.value !== null) {
    return amountOf((1 - s) * noProc.value + s * (1 - u) * superOnly.value + s * u * (1 - d) * ultra.value + s * u * d * divine.value)
  }
  const acc = emptySum()
  addLog(acc, noProc.log10, 1 - s)
  addLog(acc, superOnly.log10, s * (1 - u))
  addLog(acc, ultra.log10, s * u * (1 - d))
  addLog(acc, divine.log10, s * u * d)
  return amountFromLog10(sumLog10(acc))
}

/** A running sum of weighted values given as log10: sum × 10^ref. */
export interface LogSum {
  ref: number
  sum: number
}

export const emptySum = (): LogSum => ({ ref: 0, sum: 0 })

/** Adds weight × 10^log10 to the running sum (the sum is a local accumulator of its caller). */
export function addLog(acc: LogSum, log10: number, weight = 1): void {
  if (!(weight > 0) || log10 === -Infinity) return
  if (acc.sum === 0) {
    acc.ref = log10
    acc.sum = weight
    return
  }
  if (log10 > acc.ref) {
    acc.sum = acc.sum * 10 ** (acc.ref - log10) + weight
    acc.ref = log10
    return
  }
  acc.sum += weight * 10 ** (log10 - acc.ref)
}

/** log10 of the sum; -Infinity for an empty sum. */
export const sumLog10 = (acc: LogSum): number => (acc.sum > 0 ? acc.ref + Math.log10(acc.sum) : -Infinity)

/** A chance in percentage points as the share the roll Random.Range(0, rollRange) < chance gives. */
export const chanceShare = (chance: number, rollRange: number): number => Math.min(1, Math.max(0, chance / rollRange))
