/**
 * "Why am I seeing this?": the reason for each "Para ti" post (closed list of codes). Computed while scoring, from the
 * same components that decide the order: it explains, it does not make things up.
 *
 * Rule:
 * 1. Subscribed to the author ⇒ `subscribed`; otherwise, following them ⇒ `follows`.
 * 2. Otherwise, the component that contributes most (`weight × value`): A ⇒ `author_affinity`, T ⇒ `topic` (with the
 *    post tag that weighs most in your profile), E ⇒ `popular`, F ⇒ `recent`. Ties: A > T > E > F.
 * 3. Anonymous viewers: only `popular` or `recent`.
 */
import { contributions } from '../core/weighted-sum.js'
import { PARA_TI_ACTIONS, PARA_TI_WEIGHTS, type ParaTiAction } from './config.js'
import { type FeedReason, type FeedReasonCode, type FeedTopicKind, type ParaTiCandidate, SECTION_TAG_PREFIX } from './model.js'
import type { ScoreComponents, ViewerSignals } from './scoring.js'

/** Tie-break order between components. */
const TIE_ORDER: readonly ParaTiAction[] = ['affinity', 'topic', 'engagement', 'freshness']
const CODE_BY_ACTION: Readonly<Record<ParaTiAction, FeedReasonCode>> = {
  affinity: 'author_affinity',
  topic: 'topic',
  engagement: 'popular',
  freshness: 'recent',
}

export function explain(candidate: ParaTiCandidate, components: ScoreComponents, signals: ViewerSignals): FeedReason {
  if (signals.personalised) {
    if (signals.subscribed.has(candidate.authorId)) return { code: 'subscribed' }
    if (signals.followed.has(candidate.authorId)) return { code: 'follows' }
  }
  const weights = signals.personalised ? PARA_TI_WEIGHTS.personalised : PARA_TI_WEIGHTS.anonymous
  const parts = contributions(PARA_TI_ACTIONS, weights, components)
  const allowed: readonly ParaTiAction[] = signals.personalised ? TIE_ORDER : ['engagement', 'freshness']
  let best = allowed[0]
  for (const action of allowed) {
    if (parts[action] > parts[best]) best = action
  }
  if (best === 'topic') {
    const topic = bestTopic(candidate, signals.tagProfile)
    // No tag in your profile means no topic to show: fall back to the next reason that can be explained.
    if (topic === null) {
      return { code: parts.engagement >= parts.freshness ? 'popular' : 'recent' }
    }
    return { code: 'topic', ...topic }
  }
  return { code: CODE_BY_ACTION[best] }
}

/** The post tag that weighs most in your profile (the first one on ties) and where it comes from. */
function bestTopic(candidate: ParaTiCandidate, profile: ReadonlyMap<string, number>): { topic: string; topicKind: FeedTopicKind } | null {
  let bestTag: string | null = null
  let bestCount = 0
  for (const tag of candidate.tags) {
    const count = profile.get(tag) ?? 0
    if (count > bestCount) {
      bestTag = tag
      bestCount = count
    }
  }
  if (bestTag === null) return null
  if (bestTag.startsWith(SECTION_TAG_PREFIX)) {
    return { topic: bestTag.slice(SECTION_TAG_PREFIX.length), topicKind: 'section' }
  }
  return { topic: bestTag, topicKind: candidate.topics.includes(bestTag) ? 'topic' : 'genre' }
}

/**
 * The reason for a post of a second, OLDER list ranked separately and appended after the main one (for example when
 * the main time window runs short of candidates). Such a post is not `recent`, even if freshness was what won inside
 * its own list: it falls back to the next reason that can be explained, as `explain` does when `topic` wins without a
 * tag, and without freshness that is `popular`. A missing reason becomes `popular` too; any other reason is returned
 * as it is (the same object).
 */
export function tailReason(reason: FeedReason | null): FeedReason {
  return reason === null || reason.code === 'recent' ? { code: 'popular' } : reason
}
