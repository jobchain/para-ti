/**
 * "Already seen" by time windows: a post served several times to the same viewer inside one window counts once, so
 * opening the app ten times in an afternoon does not use up the first posts. `Candidate.seen` is then the number of
 * DISTINCT windows in which the post was served (counting them is the caller's job, next to its storage; this file
 * only says which window a moment falls in).
 *
 * Windows are fixed and absolute: window = floor(ms since the epoch / window length), in UTC. They do not depend on
 * the time of the request, so every replica and every cached ranking agrees. Only lengths that divide 24 hours are
 * allowed: with them the edges fall at the same UTC hours every day (with 6 h: 00, 06, 12 and 18); with 5 or 7 they
 * would drift from one day to the next.
 */

/** Allowed window lengths, in hours: the divisors of 24. */
export const SEEN_BUCKET_HOURS_ALLOWED: readonly number[] = Object.freeze([1, 2, 3, 4, 6, 8, 12, 24])

/** A reasonable default window length (hours): a starting point, tune it for your product. */
export const SEEN_BUCKET_HOURS_DEFAULT: number = 6

const HOUR_MS = 3600_000

/** Is `hours` an allowed window length (an integer that divides 24)? */
export function isSeenBucketHours(hours: number): boolean {
  return SEEN_BUCKET_HOURS_ALLOWED.includes(hours)
}

function assertSeenBucketHours(hours: number): void {
  if (!isSeenBucketHours(hours)) {
    throw new RangeError(`seen bucket length must divide 24 hours (${SEEN_BUCKET_HOURS_ALLOWED.join(', ')}), got ${hours}`)
  }
}

/**
 * The window that the moment `ms` (milliseconds since the epoch, e.g. `date.getTime()`) falls in, for windows of
 * `hours` hours. Two moments are in the same window if and only if they get the same number.
 *
 * @precondition `ms` is finite and `hours` is allowed (`isSeenBucketHours`); otherwise it throws a `RangeError`.
 */
export function seenBucketOf(ms: number, hours: number): number {
  assertSeenBucketHours(hours)
  if (!Number.isFinite(ms)) {
    throw new RangeError(`seen bucket time must be a finite number of milliseconds, got ${ms}`)
  }
  return Math.floor(ms / (hours * HOUR_MS))
}

/**
 * How many distinct windows of `hours` hours the given moments fall in: the value of `Candidate.seen` for a post
 * served to the viewer at those moments. Same preconditions as `seenBucketOf`, for every moment (also checked when
 * there are none).
 */
export function countSeenBuckets(moments: Iterable<number | Date>, hours: number): number {
  assertSeenBucketHours(hours)
  const buckets = new Set<number>()
  for (const moment of moments) {
    buckets.add(seenBucketOf(typeof moment === 'number' ? moment : moment.getTime(), hours))
  }
  return buckets.size
}
