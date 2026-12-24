// A running value of a game method in the precision the method computes in: float32 (Single), double,
// int, or BigDouble. A BigDouble product is kept as log10 (`log`), or as a plain double (`big`) while it
// stays in the double range; both take float32 literals, as BigDouble::cfp(Single) does. Terms are
// factors: multiply or add.

export type Precision = 'single' | 'double' | 'int' | 'log' | 'big'

export interface Factor {
  op: 'mul' | 'add'
  value: number
}

/** A running value; for `log` precision `value` is log10 and `zero` marks a product that hit 0. */
export interface Acc {
  precision: Precision
  value: number
  zero: boolean
}

/** The precision of a method from its goals-inputs.json return type, or the fallback. */
export function precisionOf(returns: string | undefined, fallback: Precision): Precision {
  if (returns === 'System.Single') return 'single'
  if (returns === 'System.Double') return 'double'
  if (returns === 'System.Int32') return 'int'
  if (returns === 'BreakInfinity.BigDouble') return 'log'
  return fallback
}

export function accStart(precision: Precision, start: number): Acc {
  if (precision === 'log') {
    if (start < 0) throw new RangeError('a BigDouble product cannot start below 0')
    return { precision, value: start === 0 ? 0 : Math.log10(start), zero: start === 0 }
  }
  return { precision, value: precision === 'single' ? Math.fround(start) : start, zero: false }
}

/** The running value after one factor. */
export function accApply(acc: Acc, factor: Factor): Acc {
  if (acc.precision === 'log') {
    if (factor.op === 'add') throw new Error('a BigDouble product takes only factors')
    if (factor.value < 0) throw new RangeError('a BigDouble product cannot take a negative factor')
    if (factor.value === 0 || acc.zero) return { ...acc, value: 0, zero: true }
    return { ...acc, value: acc.value + Math.log10(factor.value) }
  }
  const raw = factor.op === 'mul' ? acc.value * factor.value : acc.value + factor.value
  return { ...acc, value: acc.precision === 'single' ? Math.fround(raw) : raw }
}

export const accApplyAll = (acc: Acc, factors: Iterable<Factor>): Acc => {
  let result = acc
  for (const factor of factors) result = accApply(result, factor)
  return result
}

/** The plain value; for `log` precision, 10^log10 (0 for a zero product). */
export function accValue(acc: Acc): number {
  if (acc.precision !== 'log') return acc.value
  return acc.zero ? 0 : 10 ** acc.value
}

/** log10 of the value of a `log` accumulator; -Infinity for zero. */
export function accLog10(acc: Acc): number {
  if (acc.precision !== 'log') return acc.value > 0 ? Math.log10(acc.value) : -Infinity
  return acc.zero ? -Infinity : acc.value
}

/** A literal constant in the precision of the method: float32 in a Single or BigDouble (cfp) method. */
export const literal = (precision: Precision, value: number): number =>
  precision === 'single' || precision === 'log' || precision === 'big' ? Math.fround(value) : value
