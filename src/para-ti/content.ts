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
   * Absent, empty, or equal to `id` means the candidate is the original.
   */
  contentId?: string
}

/** The id of the content a candidate copies, or `null` if it is the original (no `contentId`, empty or its own id). */
function copiedContentOf(candidate: Pick<ContentCandidate, 'id' | 'contentId'>): string | null {
  const contentId = candidate.contentId
  return contentId === undefined || contentId === '' || contentId === candidate.id ? null : contentId
}

/** The content a candidate shows: `contentId` on a copy, its own `id` otherwise (also with an empty `contentId`). */
export function contentKeyOf(candidate: Pick<ContentCandidate, 'id' | 'contentId'>): string {
  return copiedContentOf(candidate) ?? candidate.id
}

/**
 * Which of two copies of the same content is shown (negative: `a` goes first). A total order between different ids,
 * independent of arrival order:
 * 1. by someone in your network (only on a personalised query: you follow them or are subscribed to them): on a copy,
 *    whoever reposted it; on the original, its author;
 * 2. the original before a copy;
 * 3. the most recent (`publishedAt`; an invalid date counts as the epoch);
 * 4. the greater id.
 *
 * In words: the original if its author is in your network; otherwise the copy of someone in your network (reason
 * `follows` / `subscribed`, which is what makes it interesting); otherwise the original; and if the original is not
 * among the candidates, the most recent copy. Two candidates with the same id may compare as equal (0).
 */
export function compareRepresentatives(
  query: Pick<ViewerSignals, 'personalised' | 'followed' | 'subscribed'>,
  a: Pick<ContentCandidate, 'id' | 'authorId' | 'publishedAt' | 'contentId'>,
  b: Pick<ContentCandidate, 'id' | 'authorId' | 'publishedAt' | 'contentId'>,
): number {
  const inNetwork = (candidate: Pick<ContentCandidate, 'authorId'>) =>
    query.personalised && (query.followed.has(candidate.authorId) || query.subscribed.has(candidate.authorId)) ? 1 : 0
  const original = (candidate: Pick<ContentCandidate, 'id' | 'contentId'>) => (copiedContentOf(candidate) === null ? 1 : 0)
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
 * The same content appears once. Candidates are grouped by content (`contentKeyOf`) and, inside a group, by `id`
 * (two sources may bring the same post as two different objects: that is not a copy).
 *
 * - A content with a single distinct id (no copies among the candidates) is left alone, duplicates included: without
 *   copies the result is exactly the same as without this filter.
 * - A content with two or more distinct ids keeps ONE candidate, in the position it already had (a filter never
 *   reorders): the first one according to `compareRepresentatives` and, among objects with that same id, the first to
 *   arrive. The content as a whole decides whether it stays:
 *   - "already seen": the sum, over its distinct ids, of the highest `seen` of each id (a post listed twice is not seen
 *     twice). `maxSeen` or more and the whole group goes; otherwise each new copy would show it again;
 *   - "Not interested" on any of its candidates (only with `signals: true`) removes the whole group too.
 *
 * A filter does not change candidates: the one that stays keeps its own `seen`, so the seen decay and the `seen`
 * filter that come after it look at that candidate's count, not at the group's sum.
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
      // content → id → objects with that id, in arrival order (Map keeps insertion order).
      const groups = new Map<string, Map<string, C[]>>()
      for (const candidate of candidates) {
        const key = contentKeyOf(candidate)
        let byId = groups.get(key)
        if (byId === undefined) {
          byId = new Map()
          groups.set(key, byId)
        }
        const same = byId.get(candidate.id)
        if (same === undefined) byId.set(candidate.id, [candidate])
        else same.push(candidate)
      }
      const untouched = new Set<C>()
      const chosen = new Set<C>()
      for (const byId of groups.values()) {
        if (byId.size === 1) {
          for (const same of byId.values()) same.forEach((candidate) => untouched.add(candidate))
          continue
        }
        let seen = 0
        let notInterested = false
        let best: C | undefined
        for (const same of byId.values()) {
          seen += same.reduce((highest, candidate) => Math.max(highest, candidate.seen), -Infinity)
          for (const candidate of same) {
            if (query.signals && candidate.notInterested === true) notInterested = true
            // Strictly better only: among equal candidates (same id) the first to arrive stays.
            if (best === undefined || compareRepresentatives(query, candidate, best) < 0) best = candidate
          }
        }
        if (seen >= maxSeen || notInterested || best === undefined) continue
        chosen.add(best)
      }
      // `delete`: the chosen object is kept once, at its first position, even if the same object is listed twice.
      return candidates.filter((candidate) => untouched.has(candidate) || chosen.delete(candidate))
    },
  }
}
