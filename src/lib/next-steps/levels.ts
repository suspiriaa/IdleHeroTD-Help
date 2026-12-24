// The hero level recurrences of dl::bpv (upgrade-model.json formulas.heroLevel): a level is paid at the copy's
// cost, then the level damage becomes round((d + dpsAdd) × dpsGrowth) and the cost round((c + costAdd) × r), with
// r = f32(1 + f32(costGrowthPerBhd × ci.bhy)) (dl::bpv IL_0116-IL_0133) and every value rounded by BigDouble::cfc.
// Small values are played level by level (the rounding matters there); from EXACT_BELOW on the affine
// recurrence x' = r(x + a) takes its closed form x_j = (x + c) r^j − c with c = r·a / (r − 1), whose c is a
// relative 1e-13 of x by then. Everything is log10: costs pass the double range long before the levels end.
import { log10Add } from '../economy/log-number'
import { bigRoundValue } from '../team-eval/big'
import { f32 } from '../team-eval/f32'

/** upgrade-model.json formulas.heroLevel, the part the levels read. */
export interface HeroLevelRule {
  dpsAdd: number
  dpsGrowth: number
  costAdd: number
  costGrowthPerBhd: number
}

/** Values below this are played level by level: BigDouble::cfc rounds them to whole numbers. */
const EXACT_BELOW = 1e15
/** Past this exponent of r^m, r^m − 1 is r^m in doubles. */
const LARGE_EXPONENT = 40

/** The cost growth of a level (dl.hkg): f32(1 + f32(costGrowthPerBhd × bhy)), bhy the level cost helper ci.bhy. */
export const levelCostGrowth = (rule: HeroLevelRule, bhy: number): number => f32(1 + f32(f32(rule.costGrowthPerBhd) * f32(bhy)))

/** The level damage growth (dl.baseDmgScale, a float the IL widens to BigDouble). */
export const levelDpsGrowth = (rule: HeroLevelRule): number => f32(rule.dpsGrowth)

/** log10 of (r^m − 1) / (r − 1), the sum of r^0 … r^(m−1); m for r = 1. */
function geometricLog10(growth: number, m: number): number {
  if (Math.abs(growth - 1) < 1e-12) return Math.log10(m)
  const exponent = m * Math.log(growth)
  if (exponent > LARGE_EXPONENT) return m * Math.log10(growth) - Math.log10(growth - 1)
  return Math.log10(Math.expm1(exponent) / (growth - 1))
}

/**
 * `levels` levels of the recurrence from a value of 10^startLog10: the value after them and the sum of the
 * values paid on the way (the first is the start), both log10; the sum of no level is -Infinity.
 */
export function advanceLevels(startLog10: number, levels: number, growth: number, add: number): { endLog10: number; sumLog10: number } {
  let k = 0
  let paid = 0
  let valueLog10 = startLog10
  if (startLog10 < Math.log10(EXACT_BELOW)) {
    let value = 10 ** startLog10
    for (; k < levels && value < EXACT_BELOW; k += 1) {
      paid += value
      value = bigRoundValue((value + add) * growth)
    }
    valueLog10 = Math.log10(value)
  }
  const paidLog10 = paid > 0 ? Math.log10(paid) : -Infinity
  const m = levels - k
  if (m <= 0) return { endLog10: valueLog10, sumLog10: paidLog10 }
  const shiftedLog10 = growth > 1 ? log10Add(valueLog10, Math.log10((growth * add) / (growth - 1))) : valueLog10
  return {
    endLog10: shiftedLog10 + m * Math.log10(growth),
    sumLog10: log10Add(paidLog10, shiftedLog10 + geometricLog10(growth, m)),
  }
}
