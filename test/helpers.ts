/** Small assertion helpers on top of `node:assert` (the tests use the built-in `node:test` runner, no extra deps). */
import assert from 'node:assert/strict'

/** `|actual − expected| < 10^−digits / 2` (same meaning as Jest's `toBeCloseTo`). */
export function assertClose(actual: number, expected: number, digits = 2): void {
  const tolerance = Math.pow(10, -digits) / 2
  assert.ok(Math.abs(actual - expected) < tolerance, `expected ${actual} to be close to ${expected} (±${tolerance})`)
}

/** Every key in `expected` is deep-equal in `actual` (recursively for plain objects); extra keys in `actual` are fine. */
export function assertMatch(actual: unknown, expected: Record<string, unknown>): void {
  assert.ok(typeof actual === 'object' && actual !== null, `expected an object, got ${String(actual)}`)
  const record = actual as Record<string, unknown>
  for (const [key, value] of Object.entries(expected)) {
    if (value instanceof RegExp) {
      assert.match(String(record[key]), value, `property "${key}"`)
    } else if (isPlainObject(value)) {
      assertMatch(record[key], value)
    } else {
      assert.deepStrictEqual(record[key], value, `property "${key}"`)
    }
  }
}

/** Awaits `promise`, expects it to reject, and returns the rejection reason. */
export async function rejectionOf(promise: Promise<unknown>): Promise<unknown> {
  try {
    await promise
  } catch (error) {
    return error
  }
  assert.fail('expected the promise to reject')
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype
}
