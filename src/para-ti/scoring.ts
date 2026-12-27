/**
 * "Para ti" scoring and diversity. Pure functions: no I/O, no clock (`now` is passed in).
 * Formula and rationale: README.md, "Scoring".
 */
import { weightedSum } from '../core/weighted-sum.js'
import {
  AFFINITY_POINTS,
  AFFINITY_SCALE,
  ENGAGEMENT_POINTS,
  ENGAGEMENT_PRIOR_RATE,
  ENGAGEMENT_PRIOR_VIEWS,
  PARA_TI_ACTIONS,
  PARA_TI_WEIGHTS,
  QUALIFIED_VIEW_POINTS,
  SEE_LESS,
  SEEN_DECAY,
  TOPIC_VARIETY_LOOKAHEAD,
} from './config.js'

/** A candidate post, with the minimum needed to score it. */
export interface Candidate {
  id: string
  authorId: string
  publishedAt: Date
  likes: number
  comments: number
  saves: number
  /** Number of paid tips (a count, not an amount). */
  tips: number
  views: number
  /** Topics, genres and `section:<key>` of the post (`tagsOf`). */
  tags: readonly string[]
  /** Times the viewer already saw it (served, or real impressions when signals are on). */
  seen: number
  /** People who "really" viewed it (watch time or playback; only when signals are on). */
  qualifiedViews?: number
}

export interface AuthorInteractions {
  likes: number
  comments: number
  saves: number
  tips: number
}

/** What is known about the viewer. Anonymous = `personalised: false` and everything empty. */
export interface ViewerSignals {
  personalised: boolean
  followed: ReadonlySet<string>
  subscribed: ReadonlySet<string>
  authorInteractions: ReadonlyMap<string, AuthorInteractions>
  /** Tag → number of interactions with posts carrying it. */
  tagProfile: ReadonlyMap<string, number>
  /** Author → "See less of @author" strength in (0, 1] (`seeLessStrength`). Empty or missing = none. */
  seeLessAuthors?: ReadonlyMap<string, number>
}

export const ANONYMOUS_SIGNALS: ViewerSignals = Object.freeze({
  personalised: false,
  followed: new Set<string>(),
  subscribed: new Set<string>(),
  authorInteractions: new Map<string, AuthorInteractions>(),
  tagProfile: new Map<string, number>(),
})

export interface ScoreComponents {
  affinity: number
  engagement: number
  freshness: number
  topic: number
}

export interface ScoredCandidate {
  id: string
  authorId: string
  publishedAt: Date
  score: number
  components: ScoreComponents
}

const HOUR_MS = 3600_000

/** A: affinity with the author, in [0, 1). Saturates: `1 − e^(−raw/5)`. */
export function affinity(authorId: string, signals: ViewerSignals): number {
  if (!signals.personalised) {
    return 0
  }
  const interactions = signals.authorInteractions.get(authorId)
  const raw =
    (signals.followed.has(authorId) ? AFFINITY_POINTS.follow : 0) +
    (signals.subscribed.has(authorId) ? AFFINITY_POINTS.subscription : 0) +
    (interactions
      ? interactions.likes * AFFINITY_POINTS.like +
        interactions.comments * AFFINITY_POINTS.comment +
        interactions.saves * AFFINITY_POINTS.save +
        interactions.tips * AFFINITY_POINTS.tip
      : 0)
  const value = 1 - Math.exp(-raw / AFFINITY_SCALE)
  const seeLess = seeLessOf(authorId, signals)
  return seeLess > 0 ? value * (1 - seeLess) : value
}

function seeLessOf(authorId: string, signals: ViewerSignals): number {
  const strength = signals.seeLessAuthors?.get(authorId) ?? 0
  return Number.isFinite(strength) ? Math.min(1, Math.max(0, strength)) : 0
}

/**
 * Strength of a "See less of @author" requested at `updatedAt`: 1 when requested, half every 30 days and 0 from 90 days
 * on. A date "in the future" (clock skew) is worth 1.
 */
export function seeLessStrength(updatedAt: Date, now: Date): number {
  const ageDays = Math.max(0, (now.getTime() - updatedAt.getTime()) / (24 * HOUR_MS))
  if (!Number.isFinite(ageDays) || ageDays >= SEE_LESS.maxAgeDays) {
    return 0
  }
  return Math.pow(2, -ageDays / SEE_LESS.halfLifeDays)
}

function weightedInteractions(candidate: Candidate): number {
  return (
    nonNegative(candidate.likes) * ENGAGEMENT_POINTS.like +
    nonNegative(candidate.comments) * ENGAGEMENT_POINTS.comment +
    nonNegative(candidate.saves) * ENGAGEMENT_POINTS.save +
    nonNegative(candidate.tips) * ENGAGEMENT_POINTS.tip +
    // With signals off this is 0 and the sum is exactly the one without signals.
    nonNegative(candidate.qualifiedViews ?? 0) * QUALIFIED_VIEW_POINTS
  )
}

function nonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0
}

/** `m`: average interaction rate per view of the whole set, clamped (prior of E). */
export function engagementPriorRate(candidates: readonly Candidate[]): number {
  let interactions = 0
  let views = 0
  for (const candidate of candidates) {
    const weighted = weightedInteractions(candidate)
    interactions += weighted
    views += Math.max(nonNegative(candidate.views), weighted)
  }
  if (views === 0) {
    return ENGAGEMENT_PRIOR_RATE.fallback
  }
  return Math.min(ENGAGEMENT_PRIOR_RATE.max, Math.max(ENGAGEMENT_PRIOR_RATE.min, interactions / views))
}

/** E: interaction quality with a Bayesian prior, in (0, 1). No data = 0.5. */
export function engagement(candidate: Candidate, priorRate: number): number {
  const rate = engagementRate(candidate, priorRate)
  return rate / (rate + priorRate)
}

/** Interactions per view, pulled towards `priorRate` while there are few views. */
export function engagementRate(candidate: Candidate, priorRate: number): number {
  const interactions = weightedInteractions(candidate)
  const views = Math.max(nonNegative(candidate.views), interactions)
  return (interactions + priorRate * ENGAGEMENT_PRIOR_VIEWS) / (views + ENGAGEMENT_PRIOR_VIEWS)
}

/** F: freshness with half-life `halfLifeHours`, in (0, 1]. A post "from the future" (clock skew) is worth 1. */
export function freshness(publishedAt: Date, now: Date, halfLifeHours: number): number {
  const ageHours = Math.max(0, (now.getTime() - publishedAt.getTime()) / HOUR_MS)
  return Math.pow(2, -ageHours / halfLifeHours)
}

/** T: how close the post is to your favourite topic, in [0, 1]. */
export function topicMatch(tags: readonly string[], profile: ReadonlyMap<string, number>, maxInProfile: number): number {
  if (maxInProfile <= 0 || tags.length === 0) {
    return 0
  }
  let best = 0
  for (const tag of tags) {
    best = Math.max(best, profile.get(tag) ?? 0)
  }
  return best / maxInProfile
}

/**
 * Total, deterministic order: score, then most recent, then `id`. A score that is not a finite number sorts last and an
 * invalid date (`new Date('garbage')`) counts as the oldest one, so the comparator never returns `NaN` (which would
 * leave the order to the engine's sort algorithm).
 */
export function compareScored(
  a: Pick<ScoredCandidate, 'id' | 'score' | 'publishedAt'>,
  b: Pick<ScoredCandidate, 'id' | 'score' | 'publishedAt'>,
): number {
  const byScore = descending(finiteOr(a.score, -Infinity), finiteOr(b.score, -Infinity))
  if (byScore !== 0) {
    return byScore
  }
  const byDate = descending(finiteOr(a.publishedAt.getTime(), 0), finiteOr(b.publishedAt.getTime(), 0))
  if (byDate !== 0) {
    return byDate
  }
  return a.id < b.id ? 1 : a.id > b.id ? -1 : 0
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback
}

/** Higher first, without subtracting (−Infinity − −Infinity is NaN). */
function descending(a: number, b: number): number {
  return a > b ? -1 : a < b ? 1 : 0
}

/** A candidate's score: the weighted sum and its components (what explains the result). */
export interface CandidateScore {
  score: number
  components: ScoreComponents
}

/**
 * Scores every candidate (same length and order as the input; does not sort). The E prior and the topic-profile maximum
 * come from the whole set: that is why scoring is done in batches and not one by one.
 */
export function scoreAll(candidates: readonly Candidate[], signals: ViewerSignals, now: Date, halfLifeHours: number): CandidateScore[] {
  const weights = signals.personalised ? PARA_TI_WEIGHTS.personalised : PARA_TI_WEIGHTS.anonymous
  const priorRate = engagementPriorRate(candidates)
  let maxInProfile = 0
  for (const count of signals.tagProfile.values()) {
    maxInProfile = Math.max(maxInProfile, count)
  }
  return candidates.map((candidate): CandidateScore => {
    const components: ScoreComponents = {
      affinity: affinity(candidate.authorId, signals),
      engagement: engagement(candidate, priorRate),
      freshness: freshness(candidate.publishedAt, now, halfLifeHours),
      topic: signals.personalised ? topicMatch(candidate.tags, signals.tagProfile, maxInProfile) : 0,
    }
    // Weighted sum of the "predicted actions" (config.ts, PARA_TI_ACTIONS), × 0.7 per time you already saw it.
    const base = weightedSum(PARA_TI_ACTIONS, weights, components)
    const decayed = base * Math.pow(SEEN_DECAY, nonNegative(candidate.seen))
    const seeLess = seeLessOf(candidate.authorId, signals)
    const score = seeLess > 0 ? decayed * (1 - SEE_LESS.scorePenalty * seeLess) : decayed
    return { score, components }
  })
}

/** Scores and sorts (no diversity). */
export function scoreCandidates(candidates: readonly Candidate[], signals: ViewerSignals, now: Date, halfLifeHours: number): ScoredCandidate[] {
  const scores = scoreAll(candidates, signals, now, halfLifeHours)
  const scored = candidates.map((candidate, index): ScoredCandidate => ({
    id: candidate.id,
    authorId: candidate.authorId,
    publishedAt: candidate.publishedAt,
    score: scores[index].score,
    components: scores[index].components,
  }))
  return scored.sort(compareScored)
}

export interface DiversityRules {
  /** Maximum number of consecutive posts by the same author (≥ 1). */
  maxSameAuthorRun: number
  /** In every `window` consecutive posts, at most `maxPerWindow` by the same author. */
  window: number
  maxPerWindow: number
  /** In every `window` consecutive posts, at most this many that share a topic. Missing = no limit. */
  maxPerTopic?: number
  /** Topic variety only passes over a post for one worth at least this share of its score (0 = always). */
  topicFloor?: number
}

/** What `diversify` looks at. Without `topics` only the author rules apply. */
export interface DiversityItem {
  authorId: string
  topics?: readonly string[]
  score?: number
}

/**
 * Greedy re-ranking: at each position, the best remaining item that breaks no rule. The author rules come first: if no
 * item respects the topic rule too (or only much worse ones do, `topicFloor`), the best one that respects the author
 * rules; if none does (few authors left), the best remaining one. An alternative is looked for among the next
 * `TOPIC_VARIETY_LOOKAHEAD` items. Never removes items: returns a permutation of the
 * input.
 */
export function diversify<T extends DiversityItem>(sorted: readonly T[], rules: DiversityRules): T[] {
  const maxRun = Math.max(1, Math.floor(rules.maxSameAuthorRun))
  const window = Math.max(1, Math.floor(rules.window))
  const maxPerWindow = Math.max(1, Math.floor(rules.maxPerWindow))
  const maxPerTopic = rules.maxPerTopic === undefined ? Infinity : Math.max(1, Math.floor(rules.maxPerTopic))
  const topicFloor = rules.topicFloor ?? 0
  const remaining = [...sorted]
  const result: T[] = []
  const authorsInWindow = new Map<string, number>()
  const topicsInWindow = new Map<string, number>()
  const topicsOf = (item: T): ReadonlySet<string> => new Set(maxPerTopic === Infinity ? [] : item.topics)
  const count = (item: T, change: 1 | -1) => {
    authorsInWindow.set(item.authorId, (authorsInWindow.get(item.authorId) ?? 0) + change)
    for (const topic of topicsOf(item)) topicsInWindow.set(topic, (topicsInWindow.get(topic) ?? 0) + change)
  }
  /** A score that is not a number is the worst one, as in `compareScored`. */
  const scoreOf = (item: T) => finiteOr(item.score ?? 0, -Infinity)
  let runAuthor: string | null = null
  let runLength = 0

  while (remaining.length > 0) {
    let pick = 0
    /** Lowest score that may pass over the best item allowed by the author rules; `null` until that item is found. */
    let floor: number | null = null
    let looked = 0
    for (let i = 0; i < remaining.length; i++) {
      const item = remaining[i]
      if (floor !== null && (scoreOf(item) < floor || ++looked > TOPIC_VARIETY_LOOKAHEAD)) break
      if (item.authorId === runAuthor && runLength >= maxRun) continue
      if ((authorsInWindow.get(item.authorId) ?? 0) >= maxPerWindow) continue
      const repeatsTopic = maxPerTopic !== Infinity && (item.topics ?? []).some((topic) => (topicsInWindow.get(topic) ?? 0) >= maxPerTopic)
      if (!repeatsTopic) {
        pick = i
        break
      }
      if (floor === null) {
        pick = i
        floor = scoreOf(item) * topicFloor
      }
    }
    const [chosen] = remaining.splice(pick, 1)
    result.push(chosen)
    if (chosen.authorId === runAuthor) {
      runLength++
    } else {
      runAuthor = chosen.authorId
      runLength = 1
    }
    count(chosen, 1)
    // The window for the next pick is the last `window − 1` chosen items.
    if (result.length >= window) count(result[result.length - window], -1)
  }
  return result
}
