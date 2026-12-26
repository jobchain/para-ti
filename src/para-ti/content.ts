/**
 * "One content, once": when several candidates are copies of the same content (an original and its reposts, or
 * several reposts of the same original), only one of them is recommended.
 *
 * Which candidates are copies of what is the caller's business: resolve the chain of copies in your own hydrator and
 * set `contentId` on each copy (ideally only after checking that every post of the chain may still be recommended).
 * This file only groups by content and picks one per group, with a fixed rule that does not depend on arrival order.
 */
import type { Filter } from '../core/stages.js'
import type { ParaTiCandidate, ParaTiQuery } from './model.js'
import type { ViewerSignals } from './scoring.js'

/** A candidate that may be a copy of another post. */
export interface ContentCandidate extends ParaTiCandidate {
  /**
   * Only on a copy (a repost): the id of the content it copies, i.e. the original at the start of the chain of copies.
   * Absent, or equal to `id`, means the candidate is the original.
   */
  contentId?: string
}

/** The content a candidate shows: `contentId` on a copy, its own `id` otherwise. */
export function contentKeyOf(candidate: Pick<ContentCandidate, 'id' | 'contentId'>): string {
  return candidate.contentId ?? candidate.id
}

/** Is the candidate the original (not a copy of something else)? */
function isOriginal(candidate: Pick<ContentCandidate, 'id' | 'contentId'>): boolean {
  return candidate.contentId === undefined || candidate.contentId === candidate.id
}

/**
 * Which of two copies of the same content is shown (negative: `a` goes first). A total order, independent of arrival
 * order:
 * 1. by someone in your network (you follow them or are subscribed to them): on a copy, whoever reposted it; on the
 *    original, its author;
 * 2. the original before a copy;
 * 3. the most recent (`publishedAt`; an invalid date counts as the epoch);
 * 4. the greater id.
 *
 * In words: the original if its author is in your network; otherwise the copy of someone in your network (reason
 * `follows` / `subscribed`, which is what makes it interesting); otherwise the original; and if the original is not
 * among the candidates, the most recent copy.
 */
export function compareRepresentatives(
  query: Pick<ViewerSignals, 'followed' | 'subscribed'>,
  a: Pick<ContentCandidate, 'id' | 'authorId' | 'publishedAt' | 'contentId'>,
  b: Pick<ContentCandidate, 'id' | 'authorId' | 'publishedAt' | 'contentId'>,
): number {
  const inNetwork = (candidate: Pick<ContentCandidate, 'authorId'>) =>
    query.followed.has(candidate.authorId) || query.subscribed.has(candidate.authorId) ? 1 : 0
  const original = (candidate: Pick<ContentCandidate, 'id' | 'contentId'>) => (isOriginal(candidate) ? 1 : 0)
  return (
    inNetwork(b) - inNetwork(a) ||
    original(b) - original(a) ||
    descending(timeOf(a.publishedAt), timeOf(b.publishedAt)) ||
    (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
  )
}

function timeOf(date: Date): number {
  const time = date.getTime()
  return Number.isFinite(time) ? time : 0
}

/** Higher first, without subtracting. */
function descending(a: number, b: number): number {
  return a > b ? -1 : a < b ? 1 : 0
}

/**
 * The same content appears once: of each group of candidates with the same `contentKeyOf`, the first one according to
 * `compareRepresentatives` stays, in the position it already had (a filter never reorders). For a group of two or more
 * it looks at the content as a whole:
 * - if the viewer already saw it `maxSeen` times or more, adding up every copy, the whole group goes (otherwise each new
 *   copy would show it again);
 * - if the viewer marked any of the copies "Not interested" (only with `signals: true`), the whole group goes too.
 *
 * A content with a single candidate is left alone, so without copies the result is exactly the same as without this
 * filter. Two candidates with the same `id` and no `contentId` are the same content as well: only one stays.
 *
 * Put it BEFORE `seen` and `not-interested`:
 * `filters: [oneContentOnceFilter(config.maxSeen), ...paraTiRankingStages(config).filters]`.
 * It is not part of `paraTiRankingStages` (that would change the stage names of existing pipelines).
 */
export function oneContentOnceFilter<Q extends ParaTiQuery = ParaTiQuery, C extends ContentCandidate = ContentCandidate>(
  maxSeen: number,
): Filter<Q, C> {
  return {
    name: 'one-content-once',
    filter: (query, candidates) => {
      const groups = new Map<string, C[]>()
      for (const candidate of candidates) {
        const key = contentKeyOf(candidate)
        const group = groups.get(key)
        if (group === undefined) groups.set(key, [candidate])
        else if (!group.includes(candidate)) group.push(candidate)
      }
      const kept = new Set<C>()
      for (const group of groups.values()) {
        if (group.length === 1) {
          kept.add(group[0])
          continue
        }
        const seen = group.reduce((total, candidate) => total + candidate.seen, 0)
        const notInterested = query.signals && group.some((candidate) => candidate.notInterested === true)
        if (seen >= maxSeen || notInterested) continue
        let best = group[0]
        for (const candidate of group) {
          if (compareRepresentatives(query, candidate, best) < 0) best = candidate
        }
        kept.add(best)
      }
      // `delete` instead of `has`: the same object listed twice is still shown once.
      return candidates.filter((candidate) => kept.delete(candidate))
    },
  }
}
