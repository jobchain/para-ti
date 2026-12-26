import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  countSeenBuckets,
  isSeenBucketHours,
  SEEN_BUCKET_HOURS_ALLOWED,
  SEEN_BUCKET_HOURS_DEFAULT,
  seenBucketOf,
} from '../src/para-ti/seen-buckets.js'

const at = (iso: string) => new Date(iso).getTime()

describe('seen buckets', () => {
  it('allows exactly the divisors of 24, and the default is one of them', () => {
    const divisors = Array.from({ length: 24 }, (_, index) => index + 1).filter((hours) => 24 % hours === 0)
    assert.deepStrictEqual(SEEN_BUCKET_HOURS_ALLOWED, divisors)
    assert.ok(isSeenBucketHours(SEEN_BUCKET_HOURS_DEFAULT))
    for (const hours of [0, -6, 5, 7, 9, 48, 6.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.strictEqual(isSeenBucketHours(hours), false, String(hours))
    }
  })

  it('6-hour windows have fixed UTC edges at 00, 06, 12 and 18 h', () => {
    assert.strictEqual(seenBucketOf(at('2026-12-20T00:00:00Z'), 6), seenBucketOf(at('2026-12-20T05:59:59.999Z'), 6))
    assert.strictEqual(seenBucketOf(at('2026-12-20T06:00:00Z'), 6) - seenBucketOf(at('2026-12-20T05:59:59.999Z'), 6), 1)
    // Same hour on two days: exactly 4 windows apart.
    assert.strictEqual(seenBucketOf(at('2026-12-21T13:00:00Z'), 6) - seenBucketOf(at('2026-12-20T13:00:00Z'), 6), 4)
    // The edge does not depend on the offset of the original string, only on the instant.
    assert.strictEqual(seenBucketOf(at('2026-12-20T07:30:00+01:00'), 6), seenBucketOf(at('2026-12-20T06:30:00Z'), 6))
  })

  it('every allowed length starts a window at midnight UTC every day', () => {
    for (const hours of SEEN_BUCKET_HOURS_ALLOWED) {
      for (const day of ['2026-01-01', '2026-06-15', '2026-12-31', '1969-12-31']) {
        const midnight = at(`${day}T00:00:00Z`)
        assert.strictEqual(seenBucketOf(midnight, hours) - seenBucketOf(midnight - 1, hours), 1, `${hours} h on ${day}`)
      }
    }
  })

  it('works before the epoch (floor, not truncation)', () => {
    assert.strictEqual(seenBucketOf(0, 6), 0)
    assert.strictEqual(seenBucketOf(-1, 6), -1)
    assert.strictEqual(seenBucketOf(-6 * 3600_000, 6), -1)
  })

  it('fails fast on a length that does not divide 24 or a non-finite time', () => {
    assert.throws(() => seenBucketOf(0, 5), RangeError)
    assert.throws(() => seenBucketOf(0, 0), RangeError)
    assert.throws(() => seenBucketOf(Number.NaN, 6), RangeError)
    assert.throws(() => seenBucketOf(Number.POSITIVE_INFINITY, 6), RangeError)
  })

  it('counts distinct windows: opening the app many times in one window counts once', () => {
    const afternoon = ['2026-12-20T12:01:00Z', '2026-12-20T13:30:00Z', '2026-12-20T17:59:00Z'].map((iso) => new Date(iso))
    assert.strictEqual(countSeenBuckets(afternoon, 6), 1)
    // Worst case accepted for fixed windows: 17:59, 18:00 and 00:00 UTC are three windows.
    assert.strictEqual(countSeenBuckets([at('2026-12-20T17:59:00Z'), at('2026-12-20T18:00:00Z'), at('2026-12-21T00:00:00Z')], 6), 3)
    // No time limit: three windows on different days are three as well.
    assert.strictEqual(countSeenBuckets([at('2026-12-01T10:00:00Z'), at('2026-12-10T10:00:00Z'), at('2026-12-19T10:00:00Z')], 6), 3)
    assert.strictEqual(countSeenBuckets([], 6), 0)
    assert.strictEqual(countSeenBuckets(new Set([at('2026-12-20T01:00:00Z'), at('2026-12-20T02:00:00Z')]), 1), 2)
  })

  it('the count does not depend on order or repetition', () => {
    const moments = [at('2026-12-20T05:00:00Z'), at('2026-12-20T07:00:00Z'), at('2026-12-20T05:30:00Z'), at('2026-12-20T07:00:00Z')]
    assert.strictEqual(countSeenBuckets(moments, 6), 2)
    assert.strictEqual(countSeenBuckets([...moments].reverse(), 6), 2)
  })

  it('validates the length even with no moments, and every moment', () => {
    assert.throws(() => countSeenBuckets([], 7), RangeError)
    assert.throws(() => countSeenBuckets([0, new Date(Number.NaN)], 6), RangeError)
  })
})
