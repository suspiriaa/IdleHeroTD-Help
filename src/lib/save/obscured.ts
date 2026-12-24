// Readers for the value wrappers the game writes into the save: the anti-tamper Obscured types
// ({ currentCryptoKey, hiddenValue, fakeValue, fakeValueActive, inited }) and BigDouble
// ({ mantissa, exponent }). Every reader throws a SaveFieldError that names `label` on a shape it
// does not know, so a changed save layout is an error and never a silent 0.
import { SaveFieldError } from './types'

type JsonObject = Record<string, unknown>

// The game stores a false Obscured bool as 181 before the key is applied; any other result is true.
const OBSCURED_FALSE = 181

function shapeError(label: string, expected: string): SaveFieldError {
  return new SaveFieldError('bad-shape', [label], `${label}: expected ${expected}`)
}

function isObject(value: unknown): value is JsonObject {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** True for an Obscured wrapper of any kind (int, bool or double). */
export function isObscured(value: unknown): value is JsonObject {
  return isObject(value) && 'fakeValueActive' in value && 'inited' in value
}

/** True for a BigDouble: an object with a numeric mantissa and exponent. */
export function isBigDouble(value: unknown): value is { mantissa: number; exponent: number } {
  return isObject(value) && typeof value.mantissa === 'number' && typeof value.exponent === 'number'
}

function numberOf(value: unknown, label: string, part: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw shapeError(label, `a finite number in ${part}`)
  return value
}

function asObscured(value: unknown, label: string): JsonObject {
  if (!isObscured(value)) throw shapeError(label, 'an Obscured value { fakeValue, fakeValueActive, inited }')
  return value
}

/** Obscured int: 0 when not inited, `fakeValue` while it is active, else `hiddenValue ^ currentCryptoKey` as int32. */
export function readObscuredInt(value: unknown, label = 'value'): number {
  const obscured = asObscured(value, label)
  if (!obscured.inited) return 0
  if (obscured.fakeValueActive) return numberOf(obscured.fakeValue, label, 'fakeValue')
  const hidden = numberOf(obscured.hiddenValue, label, 'hiddenValue')
  const key = numberOf(obscured.currentCryptoKey, label, 'currentCryptoKey')
  return (hidden ^ key) | 0
}

/** Obscured bool: false when not inited, `fakeValue` while it is active, else the xor result is not 181. */
export function readObscuredBool(value: unknown, label = 'value'): boolean {
  const obscured = asObscured(value, label)
  if (!obscured.inited) return false
  if (obscured.fakeValueActive) {
    if (typeof obscured.fakeValue !== 'boolean') throw shapeError(label, 'a boolean in fakeValue')
    return obscured.fakeValue
  }
  const hidden = numberOf(obscured.hiddenValue, label, 'hiddenValue')
  const key = numberOf(obscured.currentCryptoKey, label, 'currentCryptoKey')
  return ((hidden ^ key) | 0) !== OBSCURED_FALSE
}

/**
 * Obscured double: 0 when not inited, `fakeValue` while it is active. A hidden-only double needs
 * 64-bit arithmetic and a byte shuffle; no saved field needs it, so it is an error.
 */
export function readObscuredDouble(value: unknown, label = 'value'): number {
  const obscured = asObscured(value, label)
  if (!obscured.inited) return 0
  if (!obscured.fakeValueActive) throw shapeError(label, 'an Obscured double with an active fakeValue')
  return numberOf(obscured.fakeValue, label, 'fakeValue')
}

/**
 * log10 of a BigDouble: -Infinity for 0. A negative or non-finite mantissa, or a non-finite
 * exponent, is an error: there is no log10 of it, and NaN must not reach the account state.
 */
export function readBigLog10(value: unknown, label = 'value'): number {
  if (!isBigDouble(value)) throw shapeError(label, 'a BigDouble { mantissa, exponent }')
  const { mantissa, exponent } = value
  if (!Number.isFinite(mantissa) || !Number.isFinite(exponent) || mantissa < 0) {
    throw shapeError(label, 'a BigDouble with a finite exponent and a finite, non-negative mantissa')
  }
  if (mantissa === 0) return -Infinity
  return Math.log10(mantissa) + exponent
}

/** log10 of a plain amount: -Infinity for 0. A negative or non-finite amount is an error. */
export function numberToLog10(amount: number, label = 'value'): number {
  if (!Number.isFinite(amount) || amount < 0) throw shapeError(label, 'a finite, non-negative amount')
  return amount === 0 ? -Infinity : Math.log10(amount)
}

/** A whole number stored plainly or as an Obscured int. */
export function readInteger(value: unknown, label: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (isObscured(value)) return readObscuredInt(value, label)
  throw shapeError(label, 'a number or an Obscured int')
}

/** A boolean stored plainly or as an Obscured bool. */
export function readBoolean(value: unknown, label: string): boolean {
  if (typeof value === 'boolean') return value
  if (isObscured(value)) return readObscuredBool(value, label)
  throw shapeError(label, 'a boolean or an Obscured bool')
}

/** A plain number or an Obscured double. */
export function readDouble(value: unknown, label: string): number {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (isObscured(value)) return readObscuredDouble(value, label)
  throw shapeError(label, 'a number or an Obscured double')
}

/**
 * Any scalar a ban rule compares, picked by the shape of the stored value: a number, a boolean,
 * an Obscured wrapper or a BigDouble (as log10).
 */
export function readScalar(value: unknown, label: string): number | boolean {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (isBigDouble(value)) return readBigLog10(value, label)
  if (isObscured(value)) {
    if (typeof value.fakeValue === 'boolean') return readObscuredBool(value, label)
    return 'hiddenValueOldByte8' in value ? readObscuredDouble(value, label) : readObscuredInt(value, label)
  }
  throw shapeError(label, 'a number, a boolean, an Obscured value or a BigDouble')
}
