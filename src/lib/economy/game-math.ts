// Arithmetic the way the game's code does it: Unity floats are single precision, System.Math.Round
// rounds a tie to the even neighbour, and ci::bby rounds a fraction of .5 or more up.

/** The single-precision value of x (a C# float). */
export const single = Math.fround

/** System.Math.Round(double): the nearest integer, a tie going to the even one. */
export function roundHalfEven(value: number): number {
  const floor = Math.floor(value)
  const fraction = value - floor
  if (fraction !== 0.5) return Math.round(value)
  return floor % 2 === 0 ? floor : floor + 1
}

/** ci::bby(float): up when the fraction is .5 or more, else down, on the single-precision value. */
export function roundHalfUpSingle(value: number): number {
  const x = single(value)
  const floor = Math.floor(x)
  return x - floor >= 0.5 ? floor + 1 : floor
}
