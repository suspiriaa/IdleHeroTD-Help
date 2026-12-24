// Amounts as log10. Gold reaches 1e155, prestige points 1e63 and enemy HP 1e300 and beyond, past
// what a double holds, so the economy adds and subtracts amounts through their logarithms.
// An amount of 0 is -Infinity.

export type NumberLang = 'tr' | 'en'

const NUMBER_LOCALE: Record<NumberLang, string> = { en: 'en-US', tr: 'tr-TR' }
/** Amounts below this are written in full with a thousands separator. */
const FULL_NUMBER_LIMIT = 1e6

function checkLog10(value: number, label: string): void {
  if (Number.isNaN(value) || value === Infinity) throw new RangeError(`${label}: expected a finite log10 or -Infinity`)
}

/** log10(10^a + 10^b). */
export function log10Add(a: number, b: number): number {
  checkLog10(a, 'log10Add')
  checkLog10(b, 'log10Add')
  const high = Math.max(a, b)
  const low = Math.min(a, b)
  if (low === -Infinity) return high
  return high + Math.log1p(10 ** (low - high)) / Math.LN10
}

/** log10(10^a - 10^b); a must not be below b. */
export function log10Sub(a: number, b: number): number {
  checkLog10(a, 'log10Sub')
  checkLog10(b, 'log10Sub')
  if (b === -Infinity) return a
  if (b > a) throw new RangeError('log10Sub: the result would be negative')
  if (b === a) return -Infinity
  return a + Math.log1p(-(10 ** (b - a))) / Math.LN10
}

/** log10 of the sum of the amounts whose log10 values are given. */
export function log10Sum(values: Iterable<number>): number {
  let total = -Infinity
  for (const value of values) total = log10Add(total, value)
  return total
}

/**
 * An amount for display, as the game writes it: below 1e6 in full with a thousands separator
 * ("123.456" in Turkish), above that as a mantissa with one decimal ("8,5e152" in Turkish).
 */
export function formatLog10(value: number, lang: NumberLang): string {
  checkLog10(value, 'formatLog10')
  if (value === -Infinity) return '0'
  const locale = NUMBER_LOCALE[lang]
  const whole = Math.round(10 ** value)
  if (whole < FULL_NUMBER_LIMIT) return new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(whole)

  let exponent = Math.floor(value)
  let mantissa = Math.round(10 ** (value - exponent) * 10) / 10
  if (mantissa >= 10) {
    mantissa /= 10
    exponent += 1
  }
  const digits = new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(mantissa)
  return `${digits}e${exponent}`
}
