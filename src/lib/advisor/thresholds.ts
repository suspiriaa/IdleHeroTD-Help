// Ban rules and ban caps compare save values with constants. banInputs holds BigDouble fields
// (`*_big`) as log10, so a constant compared with one of them is turned into log10 as well.

const BIG_SUFFIX = '_big'

/** True when banInputs holds this field as log10 (a BigDouble amount; its `.exponent` is a plain number). */
export const isLog10Field = (field: string): boolean => field.endsWith(BIG_SUFFIX)

/** A constant on the scale banInputs uses for the field: log10 for a BigDouble (0 is -Infinity). */
export function comparableThreshold(threshold: number, isLog10: boolean, where: string): number {
  if (!isLog10) return threshold
  if (threshold < 0) throw new Error(`${where}: a negative threshold has no log10`)
  return threshold === 0 ? -Infinity : Math.log10(threshold)
}
