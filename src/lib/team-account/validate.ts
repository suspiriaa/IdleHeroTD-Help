// Checks of the values a caller passes in, and the errors the readers raise.
import { SaveFieldError } from '../save/types'

/** @throws RangeError when the value is not a whole number of at least `min`. */
export function assertWholeNumber(value: unknown, name: string, min: number): asserts value is number {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min) {
    throw new RangeError(`${name} must be a whole number of at least ${min}`)
  }
}

export function missingFieldsError(fields: string[]): SaveFieldError {
  const names = [...new Set(fields)].sort()
  return new SaveFieldError('missing-fields', names, `The save lacks fields the model reads: ${names.join(', ')}`)
}

export function badShape(label: string, expected: string): SaveFieldError {
  return new SaveFieldError('bad-shape', [label], `${label}: expected ${expected}`)
}
