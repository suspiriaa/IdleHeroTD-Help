// Single-precision arithmetic as the game's C# code does it (aggregation.json amount.arithmetic,
// skill-power.json arithmetic): every literal is a float32, every product and sum is rounded to
// float32 (Math.fround) right away, and ci::bby rounds last. The few places where the game computes
// in double are named by skill-power.json arithmetic.doubles (doubleExceptions below).
import type { TeamModels } from '../team-account/types'

/** The float32 value of x (a C# float, or an ldc.r4 literal). */
export const f32 = Math.fround

export const mul32 = (a: number, b: number): number => f32(a * b)
export const add32 = (a: number, b: number): number => f32(a + b)
export const sub32 = (a: number, b: number): number => f32(a - b)
export const div32 = (a: number, b: number): number => f32(a / b)

/** k × L in float32: a float literal times an int level. */
export const scaled32 = (k: number, level: number): number => f32(f32(k) * level)

/**
 * A percent amount as a share, the way the game computes it: (float)amount × the float literal of
 * aggregation.json percentScale (0.01f). This differs from amount / 100 in the last float32 bit for
 * about a quarter of the ints.
 */
export const percentOf = (scale: number, amount: number): number => mul32(f32(scale), amount)

/** 1 + k × L in float32. */
export const onePlus32 = (k: number, level: number): number => add32(1, scaled32(k, level))

/** 1 − k × L in float32. */
export const oneMinus32 = (k: number, level: number): number => sub32(1, scaled32(k, level))

/**
 * ci::bby(float): ceil when x rem 1 reaches the threshold (aggregation.json amount.rounding.value), else
 * floor, on the float32 value. The remainder keeps the sign of x (as in C#), so a negative non-integer
 * always floors: bbp(−5.25) = −6.
 */
export function roundHalfUp32(value: number, threshold: number): number {
  const x = f32(value)
  return x % 1 >= threshold ? Math.ceil(x) : Math.floor(x)
}

/** System.Math.Round(double): to the nearest integer, a tie to the even one. */
export function roundHalfEven(value: number): number {
  const floor = Math.floor(value)
  const fraction = value - floor
  if (fraction !== 0.5) return Math.round(value)
  return floor % 2 === 0 ? floor : floor + 1
}

/** A hero whose skill arithmetic is double instead of float32 (skill-power.json arithmetic.doubles). */
export interface DoubleException {
  hero: string
  /** `core`: a + b·sp itself is double; `after`: the float32 core is widened and what follows is double. */
  kind: 'core' | 'after'
  rule: string
}

interface DoublesTable {
  arithmetic: { doubles: Array<{ hero: string; kind: string; rule: string }> }
}

const exceptionCache = new WeakMap<object, Map<string, DoubleException>>()

/** The double exceptions named by the model, by hero id. */
export function doubleExceptions(models: Pick<TeamModels, 'skillPower'>): Map<string, DoubleException> {
  const cached = exceptionCache.get(models.skillPower)
  if (cached) return cached
  const table = models.skillPower as unknown as DoublesTable
  const result = new Map<string, DoubleException>()
  for (const entry of table.arithmetic.doubles) {
    if (entry.kind !== 'core' && entry.kind !== 'after') throw new Error(`skill-power.json: unknown double kind ${entry.kind}`)
    result.set(entry.hero, { hero: entry.hero, kind: entry.kind, rule: entry.rule })
  }
  exceptionCache.set(models.skillPower, result)
  return result
}

/**
 * The linear core a + b·sp of a skill effect. In float32, except for a hero with a `core` double
 * exception, where the float32 literal a is widened and b·sp is a double product.
 */
export function skillCore(a: number, b: number, skillPower: number, exception?: DoubleException): number {
  if (exception?.kind === 'core') return f32(a) + b * skillPower
  return add32(f32(a), mul32(f32(b), skillPower))
}
