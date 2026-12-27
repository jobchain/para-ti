/**
 * The "interest" model: how much more (or less) than usual this viewer is likely to react to a post. An alternative to
 * the weighted sum of scoring.ts, used through `interestRankingStages` (README.md, "The interest model"). Pure
 * functions: no I/O, no clock.
 *
 * Everything is a RATIO against "the usual": 1 = like any other post, 2 = twice as likely, 0.5 = half. Ratios multiply:
 *
 *   score = taste × author × relation × quality × freshness^w × (decay if already seen, "See less", …)
 *
 * The important difference with counting likes: what is measured is the RATE, reactions divided by times shown. A topic
 * you were shown 100 times and liked 5 is not a favourite; one you were shown 6 times and liked 4 is.
 */
import { AFFINITY_POINTS, INTEREST, SEE_LESS, SEEN_DECAY } from './config.js'
import { type FeedReason, type ParaTiCandidate, type ParaTiQuery, SECTION_TAG_PREFIX } from './model.js'
import { engagementPriorRate, engagementRate, freshness, type ViewerSignals } from './scoring.js'

export type InteractionKind = 'like' | 'comment' | 'save' | 'tip'

/** A post that was put in front of the viewer, and when. */
export interface ViewerFact {
  postId: string
  authorId: string
  /** Tags of the post (`tagsOf`). */
  tags: readonly string[]
  at: Date
}

export interface ViewerInteraction extends ViewerFact {
  kind: InteractionKind
}

/** What the viewer was shown and how they reacted. Leave out their own posts: they say nothing about their tastes. */
export interface ViewerHistory {
  now: Date
  /** Every time a post was shown (or served) to them. One entry per time. */
  shown: readonly ViewerFact[]
  interactions: readonly ViewerInteraction[]
  /** "Not interested" answers. Leave empty to keep them from teaching anything beyond hiding their own post. */
  rejections?: readonly ViewerFact[]
}

/** What was learned from a `ViewerHistory`. Opaque: build it with `learnInterests`, use it in `ParaTiQuery.interests`. */
export interface ViewerInterests {
  /** Reactions per time shown, over everything (the "usual"). */
  readonly usualRate: number
  readonly tags: ReadonlyMap<string, Evidence>
  /** Per author, `shown` holds the reactions EXPECTED from the tags of what was shown. */
  readonly authors: ReadonlyMap<string, Evidence>
}

export interface Evidence {
  readonly reactions: number
  readonly shown: number
}

type Tally = { reactions: number; shown: number }

const DAY_MS = 24 * 3600_000

/**
 * Learns from what was shown and how the viewer reacted. Every fact weighs 1 when it happens and half as much every
 * `INTEREST.halfLifeDays`; one with an invalid date is ignored and one "from the future" (clock skew) weighs 1. The
 * same reaction to the same post counts once, the latest (twenty comments in one conversation are one sign). A post
 * the viewer reacted to without being in `shown` (they found it in another place) counts as shown once. A rejection
 * counts as `INTEREST.rejectionShown` more times shown without a reaction. The result does not depend on the order of
 * the input.
 */
export function learnInterests(history: ViewerHistory): ViewerInterests {
  const weightOf = (at: Date) => Math.pow(2, -Math.max(0, (history.now.getTime() - at.getTime()) / DAY_MS) / INTEREST.halfLifeDays)
  const interactions = latestOnce(history.interactions, (fact) => fact.kind)
  const shown = inOrder(history.shown.filter(hasDate))
  const shownIds = new Set(shown.map((fact) => fact.postId))
  const elsewhere = latestOnce(
    interactions.filter((fact) => !shownIds.has(fact.postId)),
    () => 'shown',
  )
  const looks: Array<{ fact: ViewerFact; weight: number }> = [
    ...[...shown, ...elsewhere].map((fact) => ({ fact, weight: weightOf(fact.at) })),
    ...latestOnce(history.rejections ?? [], () => 'rejection').map((fact) => ({ fact, weight: weightOf(fact.at) * INTEREST.rejectionShown })),
  ]

  const tags = new Map<string, Tally>()
  const authors = new Map<string, Tally>()
  let reactions = 0
  let times = 0
  for (const fact of interactions) {
    const points = weightOf(fact.at) * AFFINITY_POINTS[fact.kind]
    reactions += points
    tally(authors, fact.authorId).reactions += points
    for (const tag of new Set(fact.tags)) tally(tags, tag).reactions += points
  }
  for (const { fact, weight } of looks) {
    times += weight
    for (const tag of new Set(fact.tags)) tally(tags, tag).shown += weight
  }
  const usualRate = (reactions + INTEREST.usualRate * INTEREST.evidence) / (times + INTEREST.evidence)

  // Second pass, once the tags are known: what each author would be expected to get just for what they write about.
  const learned: ViewerInterests = { usualRate, tags, authors }
  for (const { fact, weight } of looks) {
    tally(authors, fact.authorId).shown += weight * usualRate * tasteRatio(fact.tags, learned)
  }
  return learned
}

function tally(map: Map<string, Tally>, key: string): Tally {
  let value = map.get(key)
  if (value === undefined) {
    value = { reactions: 0, shown: 0 }
    map.set(key, value)
  }
  return value
}

const hasDate = (fact: ViewerFact) => Number.isFinite(fact.at.getTime())

/** Oldest first, then by post: a fixed order, so the floating point sums are reproducible. */
function inOrder<F extends ViewerFact>(facts: readonly F[]): F[] {
  return [...facts].sort((a, b) => a.at.getTime() - b.at.getTime() || (a.postId < b.postId ? -1 : a.postId > b.postId ? 1 : 0))
}

function latestOnce<F extends ViewerFact>(facts: readonly F[], kindOf: (fact: F) => string): F[] {
  const latest = new Map<string, F>()
  for (const fact of facts) {
    if (!hasDate(fact)) continue
    const key = `${kindOf(fact)}:${fact.postId}`
    const known = latest.get(key)
    if (known === undefined || fact.at.getTime() > known.at.getTime()) latest.set(key, fact)
  }
  return inOrder([...latest.values()])
}

const isSection = (tag: string) => tag.startsWith(SECTION_TAG_PREFIX)

/** Reaction rate of a tag, pulled towards `prior` while there is little evidence. */
function rateOf(tag: string, prior: number, interests: ViewerInterests): number {
  const evidence = interests.tags.get(tag)
  return ((evidence?.reactions ?? 0) + prior * INTEREST.evidence) / ((evidence?.shown ?? 0) + INTEREST.evidence)
}

/**
 * Taste: the rate of the post's topics and genres against the usual one. With little evidence about a topic it stays
 * near the rate of the post's section, and that one near the usual rate: person → section → topic. So the section
 * only speaks for what is not known about the topic and can never hide it. Several topics are averaged (geometric
 * mean): tagging a post with everything gives an average post, not one that matches everybody.
 */
export function tasteRatio(tags: readonly string[], interests: ViewerInterests): number {
  const bySection = averageRate(tags.filter(isSection), interests.usualRate, interests)
  const byTopic = averageRate(
    tags.filter((tag) => !isSection(tag)),
    bySection,
    interests,
  )
  return byTopic / interests.usualRate
}

function averageRate(tags: readonly string[], prior: number, interests: ViewerInterests): number {
  if (tags.length === 0) {
    return prior
  }
  let sum = 0
  // In a fixed order, so that the same tags in another order give the same number bit for bit.
  for (const tag of [...tags].sort()) sum += Math.log(rateOf(tag, prior, interests))
  return Math.exp(sum / tags.length)
}

/** Author: reactions against the ones expected from what they write about. Unknown author = 1 (nobody starts below). */
export function authorRatio(authorId: string, interests: ViewerInterests): number {
  const evidence = interests.authors.get(authorId)
  const prior = INTEREST.evidence * interests.usualRate
  return ((evidence?.reactions ?? 0) + prior) / ((evidence?.shown ?? 0) + prior)
}

/**
 * Bounds a ratio smoothly between 0 and `limit` keeping 1 where it is: no single signal (a viral post, a group of
 * friends that likes everything) can outweigh all the others.
 */
export function bounded(ratio: number, limit: number): number {
  return (limit * ratio) / (ratio + limit - 1)
}

export interface InterestFactors {
  taste: number
  author: number
  /** Following or subscribed. */
  relation: number
  quality: number
  freshness: number
}

export interface InterestScore {
  score: number
  factors: InterestFactors
}

/** Scores every candidate (same length and order as the input; does not sort). */
export function interestScores(
  candidates: readonly ParaTiCandidate[],
  signals: ViewerSignals & Pick<ParaTiQuery, 'interests'>,
  now: Date,
  halfLifeHours: number,
): InterestScore[] {
  const usual = engagementPriorRate(candidates)
  const interests = signals.personalised ? signals.interests : undefined
  return candidates.map((candidate) => {
    const seeLess = signals.personalised ? Math.min(1, Math.max(0, signals.seeLessAuthors?.get(candidate.authorId) || 0)) : 0
    const relation = !signals.personalised
      ? 1
      : signals.subscribed.has(candidate.authorId)
        ? INTEREST.subscribed
        : signals.followed.has(candidate.authorId)
          ? INTEREST.followed
          : 1
    const factors: InterestFactors = {
      taste: interests === undefined ? 1 : bounded(tasteRatio(candidate.tags, interests), INTEREST.personalLimit),
      // "See less of @author" takes away what the relation and the past reactions add (all of it when just requested).
      author: interests === undefined ? 1 : Math.pow(bounded(authorRatio(candidate.authorId, interests), INTEREST.personalLimit), 1 - seeLess),
      relation: Math.pow(relation, 1 - seeLess),
      quality: bounded(engagementRate(candidate, usual) / usual, INTEREST.qualityLimit),
      freshness: Math.pow(freshness(candidate.publishedAt, now, halfLifeHours), INTEREST.freshnessWeight),
    }
    const seen = Number.isFinite(candidate.seen) && candidate.seen > 0 ? candidate.seen : 0
    const score =
      factors.taste *
      factors.author *
      factors.relation *
      factors.quality *
      factors.freshness *
      Math.pow(SEEN_DECAY, seen) *
      (1 - SEE_LESS.scorePenalty * seeLess)
    return { score, factors }
  })
}

/**
 * "Why am I seeing this?", from the same factors that made the score: `subscribed`, `follows` or the one that raised
 * the post the most (`author_affinity`, `topic`, `popular`). If none raised it noticeably (`INTEREST.reasonFrom`), it is
 * there because it is new (`recent`) or, once it is not, because of how people react to it (`popular`).
 */
export function explainInterest(
  candidate: ParaTiCandidate,
  factors: InterestFactors,
  signals: ViewerSignals & Pick<ParaTiQuery, 'interests'>,
): FeedReason {
  if (signals.personalised) {
    if (signals.subscribed.has(candidate.authorId)) return { code: 'subscribed' }
    if (signals.followed.has(candidate.authorId)) return { code: 'follows' }
  }
  const { author, taste, quality } = factors
  const best = Math.max(author, taste, quality)
  if (best >= INTEREST.reasonFrom) {
    if (author === best) return { code: 'author_affinity' }
    if (taste === best) {
      const topic = favouriteTag(candidate, signals.interests)
      if (topic !== null) return topic
    }
    if (quality >= INTEREST.reasonFrom) return { code: 'popular' }
  }
  return { code: factors.freshness >= Math.pow(0.5, INTEREST.freshnessWeight) ? 'recent' : 'popular' }
}

/** The tag of the post with the best rate, if it is above the usual one. A topic or genre goes before the section. */
function favouriteTag(candidate: ParaTiCandidate, interests: ViewerInterests | undefined): FeedReason | null {
  if (interests === undefined) return null
  const best = (tags: readonly string[]): string | null => {
    let found: string | null = null
    let bestRate = interests.usualRate
    for (const tag of tags) {
      const rate = rateOf(tag, interests.usualRate, interests)
      if (rate > bestRate) {
        found = tag
        bestRate = rate
      }
    }
    return found
  }
  const topic = best(candidate.tags.filter((tag) => !isSection(tag)))
  if (topic !== null) return { code: 'topic', topic, topicKind: candidate.topics.includes(topic) ? 'topic' : 'genre' }
  const section = best(candidate.tags.filter(isSection))
  return section === null ? null : { code: 'topic', topic: section.slice(SECTION_TAG_PREFIX.length), topicKind: 'section' }
}
