// Sums of per-level costs without adding every level, as log10: power sums (sum of n^p) and
// geometric sums (sum of r^(n-1)). Bulk purchases span up to a million levels.
import { log10Add } from './log-number'

/** Terms below this level are added one by one; from here on Euler-Maclaurin is accurate to about 1e-10. */
const EULER_MACLAURIN_FROM = 64
/** Beyond this exponent, expm1 overflows; log10(e^x - 1) is then x / ln 10 to double precision. */
const LARGE_EXPONENT = 30

// Sum of n^p for n = a..b, each term divided by b^p, so no term overflows.
function explicitPowerSumLog10(a: number, b: number, power: number): number {
  let scaled = 0
  for (let n = a; n <= b; n++) scaled += (n / b) ** power
  return power * Math.log10(b) + Math.log10(scaled)
}

// Euler-Maclaurin up to the third derivative term, divided by b^p: with t = a / b,
// integral b (1 - t^(p+1)) / (p+1), ends (1 + t^p) / 2, then p (1 - t^(p-1)) / 12b and
// -p (p-1) (p-2) (1 - t^(p-3)) / 720b^3.
function eulerMaclaurinLog10(a: number, b: number, power: number): number {
  const lnRatio = Math.log(a / b)
  const oneMinus = (exponent: number): number => -Math.expm1(exponent * lnRatio)
  const integral = (b / (power + 1)) * oneMinus(power + 1)
  const ends = (1 + Math.exp(power * lnRatio)) / 2
  const first = (power / (12 * b)) * oneMinus(power - 1)
  const third = -((power * (power - 1) * (power - 2)) / (720 * b ** 3)) * oneMinus(power - 3)
  return power * Math.log10(b) + Math.log10(integral + ends + first + third)
}

/** log10 of the sum of n^power for the integers n = a..b (1 <= a, power >= 0); -Infinity when b < a. */
export function log10PowerSum(a: number, b: number, power: number): number {
  if (b < a) return -Infinity
  let total = -Infinity
  const headEnd = Math.min(b, EULER_MACLAURIN_FROM - 1)
  if (a <= headEnd) total = explicitPowerSumLog10(a, headEnd, power)
  const tailStart = Math.max(a, EULER_MACLAURIN_FROM)
  if (tailStart <= b) total = log10Add(total, eulerMaclaurinLog10(tailStart, b, power))
  return total
}

// log10 |e^x - 1|.
function log10Expm1(x: number): number {
  if (x > LARGE_EXPONENT) return (x + Math.log1p(-Math.exp(-x))) / Math.LN10
  return Math.log10(Math.abs(Math.expm1(x)))
}

/** log10 of the sum of ratio^(n - 1) for the integers n = a..b (ratio > 0); -Infinity when b < a. */
export function log10GeometricSum(a: number, b: number, ratio: number): number {
  if (b < a) return -Infinity
  const count = b - a + 1
  const lnRatio = Math.log(ratio)
  const start = ((a - 1) * lnRatio) / Math.LN10
  if (lnRatio === 0) return start + Math.log10(count)
  return start + log10Expm1(count * lnRatio) - log10Expm1(lnRatio)
}
