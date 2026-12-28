/**
 * The "interest" model: how much more (or less) than usual this viewer is likely to react to a post. An alternative to
 * the weighted sum of scoring.ts, used through `interestRankingStages` (README.md, "The interest model"). Pure
 * functions: no I/O, no clock.
 *
 * Everything is a RATIO against "the usual": 1 = like any other post, 2 = twice as likely, 0.5 = half. Ratios multiply:
 *
 *   score = (taste × author) × relation × quality × freshness^w × (decay if already seen, "See less", …)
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

/** A post that was on the viewer's screen, and for how long. */
export interface ViewerLook extends ViewerFact {
  /** Seconds on screen: one entry per visit, with everything they spent on the post in it. */
  seconds: number
  /** Seconds it takes to read or watch it whole, if known, so that a long post is not taken for an interesting one. */
  expectedSeconds?: number
}

/**
 * What the viewer was shown and how they reacted. Leave out their own posts: they say nothing about their tastes. The
 * lists must cover the same period: reactions whose "shown" is no longer kept look like a rate of 100 %. Without `shown`
 * almost nothing can be learned, because a rate needs both parts.
 */
export interface ViewerHistory {
  now: Date
  /** Every time a post was shown (or served) to them. One entry per time. */
  shown: readonly ViewerFact[]
  interactions: readonly ViewerInteraction[]
  /** "Not interested" answers. Leave empty to keep them from teaching anything beyond hiding their own post. */
  rejections?: readonly ViewerFact[]
  /**
   * Time spent on the posts shown. Leave it out to learn only from the answers. It may cover less than `shown`: a post
   * without a look (not scrolled to, or shown by an app that does not measure it) counts as an ordinary look.
   */
  looks?: readonly ViewerLook[]
}

/** What was learned from a `ViewerHistory`. Opaque: build it with `learnInterests`, use it in `ParaTiQuery.interests`. */
export interface ViewerInterests {
  /** Reactions (and points for long looks) per time shown, over everything (the "usual"). */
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
 * counts as `INTEREST.rejectionShown` more times shown without a reaction (more if the viewer rarely reacts), for its
 * author and topics (its section, if it has no topics); it does not change the usual rate. Long looks teach about topics,
 * never about the author: holding the attention is easier than being liked, and clickbait lives on it. The result does not
 * depend on the order of the input.
 */
export function learnInterests(history: ViewerHistory): ViewerInterests {
  const weightOf = (at: Date) => Math.pow(2, -Math.max(0, (history.now.getTime() - at.getTime()) / DAY_MS) / INTEREST.halfLifeDays)
  const interactions = latestOnce(
    history.interactions.filter((fact) => Object.hasOwn(AFFINITY_POINTS, fact.kind)),
    (fact) => fact.kind,
  )
  const shown = inOrder(history.shown.filter(hasDate))
  const shownIds = new Set(shown.map((fact) => fact.postId))
  const rejections = latestOnce(history.rejections ?? [], () => 'rejection')
  const looks = inOrder((history.looks ?? []).filter((look) => hasDate(look) && Number.isFinite(look.seconds) && look.seconds > 0))
  const elsewhere = latestOnce(
    [...interactions, ...looks].filter((fact) => !shownIds.has(fact.postId)),
    () => 'shown',
  )
  const views = [...shown, ...elsewhere].map((fact) => ({ fact, weight: weightOf(fact.at) }))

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
  for (const { weight } of views) times += weight
  const reactionRate = (reactions + INTEREST.usualRate * INTEREST.evidence) / (times + INTEREST.evidence)

  const long = longLooks(looks, new Set(rejections.map((fact) => fact.postId)), weightOf)
  if (long !== undefined) {
    for (const { fact, weight } of views) {
      const points = weight * INTEREST.watchPoints * (long.byPost.get(fact.postId) ?? long.usual)
      reactions += points
      for (const tag of new Set(fact.tags)) tally(tags, tag).reactions += points
    }
  }
  const usualRate = (reactions + INTEREST.usualRate * INTEREST.evidence) / (times + INTEREST.evidence)

  // A rejection is an answer, not silence: for somebody who rarely reacts it has to weigh as much more as silence weighs less.
  const rejected = rejections.map((fact) => {
    // About the most specific thing: rejecting a post about golf says nothing against the whole section.
    const topics = fact.tags.filter((tag) => !isSection(tag))
    return { fact: topics.length > 0 ? { ...fact, tags: topics } : fact, weight: weightOf(fact.at) }
  })
  const timesShown = (rate: number) => [...views, ...rejected.map(({ fact, weight }) => ({ fact, weight: weight * (INTEREST.rejectionShown * scarcity(rate)) }))]
  for (const { fact, weight } of timesShown(usualRate)) {
    for (const tag of new Set(fact.tags)) tally(tags, tag).shown += weight
  }

  // Second pass, once the tags are known: what each author would be expected to get just for what they write about.
  const learned: ViewerInterests = { usualRate, tags, authors }
  for (const { fact, weight } of timesShown(reactionRate)) {
    tally(authors, fact.authorId).shown += weight * reactionRate * tasteRatio(fact.tags, learned)
  }
  return learned
}

/**
 * How long each post was looked at, from 0 to 1, against what is usual FOR THIS PERSON (a slow reader does not like
 * everything) and for the length of the post, if known. On a logarithmic scale and bounded: a phone left open is one long
 * look, no more. What was rejected is 0: people also stay on what annoys them.
 */
function longLooks(
  looks: readonly ViewerLook[],
  rejected: ReadonlySet<string>,
  weightOf: (at: Date) => number,
): { byPost: ReadonlyMap<string, number>; usual: number } | undefined {
  // Also when all of them are so old that they weigh nothing.
  if (!looks.some((look) => weightOf(look.at) > 0)) return undefined
  const known = looks.flatMap(({ expectedSeconds }) => (hasLength(expectedSeconds) ? [Math.log(expectedSeconds)] : []))
  // A post of unknown length is taken for an average one, or it would be compared on another scale.
  const averageLength = known.length === 0 ? 0 : known.reduce((total, length) => total + length, 0) / known.length
  const measured = looks.map((fact) => ({
    postId: fact.postId,
    weight: weightOf(fact.at),
    time: Math.log(fact.seconds) - (hasLength(fact.expectedSeconds) ? Math.log(fact.expectedSeconds) : averageLength),
  }))
  const average = (valueOf: (look: (typeof measured)[number]) => number) => {
    let sum = 0
    let weights = 0
    for (const look of measured) {
      sum += look.weight * valueOf(look)
      weights += look.weight
    }
    return { sum, weights, mean: sum / weights }
  }
  const usualTime = average((look) => look.time).mean
  const squares = average((look) => (look.time - usualTime) ** 2)
  // As if there were one more look at distance 1: two almost equal looks must not become "short" and "long".
  const spread = Math.sqrt((squares.sum + 1) / (squares.weights + 1))
  const shareOf = (look: (typeof measured)[number]) =>
    rejected.has(look.postId) ? 0 : 1 / (1 + Math.exp(-INTEREST.watchSlope * ((look.time - usualTime) / spread - INTEREST.watchFrom)))

  const totals = new Map<string, { sum: number; count: number }>()
  for (const look of measured) {
    const total = totals.get(look.postId) ?? { sum: 0, count: 0 }
    totals.set(look.postId, { sum: total.sum + shareOf(look), count: total.count + 1 })
  }
  return { byPost: new Map([...totals].map(([postId, { sum, count }]) => [postId, sum / count])), usual: average(shareOf).mean }
}

const hasLength = (seconds: number | undefined): seconds is number => seconds !== undefined && Number.isFinite(seconds) && seconds > 0

function tally(map: Map<string, Tally>, key: string): Tally {
  let value = map.get(key)
  if (value === undefined) {
    value = { reactions: 0, shown: 0 }
    map.set(key, value)
  }
  return value
}

const hasDate = (fact: ViewerFact) => Number.isFinite(fact.at.getTime())

/** Oldest first, then by everything else: a total order, so the floating point sums are reproducible. */
function compareFacts(a: ViewerFact, b: ViewerFact): number {
  return a.at.getTime() - b.at.getTime() || compareText(keyOf(a), keyOf(b))
}

const keyOf = (fact: ViewerFact & { kind?: string; seconds?: number; expectedSeconds?: number }) =>
  JSON.stringify([fact.postId, fact.kind ?? '', fact.authorId, [...fact.tags].sort(), fact.seconds ?? 0, fact.expectedSeconds ?? 0])
const compareText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

function inOrder<F extends ViewerFact>(facts: readonly F[]): F[] {
  return [...facts].sort(compareFacts)
}

function latestOnce<F extends ViewerFact>(facts: readonly F[], kindOf: (fact: F) => string): F[] {
  const latest = new Map<string, F>()
  for (const fact of inOrder(facts.filter(hasDate))) {
    latest.set(`${kindOf(fact)}:${fact.postId}`, fact)
  }
  return inOrder([...latest.values()])
}

const isSection = (tag: string) => tag.startsWith(SECTION_TAG_PREFIX)

/**
 * How many times something has to be shown to this viewer to be worth as much as the assumption. What gives evidence is
 * the number of reactions one would EXPECT: with one reaction per 100 posts, ten posts without any mean nothing.
 */
function evidenceNeeded(interests: ViewerInterests): number {
  return INTEREST.evidence * scarcity(interests.usualRate)
}

/** How many times less than assumed somebody reacts (1 if they react as much or more). */
const scarcity = (usualRate: number) => Math.max(1, INTEREST.usualRate / usualRate)

/** Reaction rate of a tag, pulled towards `prior` while there is little evidence. */
function rateOf(tag: string, prior: number, interests: ViewerInterests): number {
  const evidence = interests.tags.get(tag)
  const needed = evidenceNeeded(interests)
  return ((evidence?.reactions ?? 0) + prior * needed) / ((evidence?.shown ?? 0) + needed)
}

/**
 * Taste: the rate of the post's topics and genres against the usual one. With little evidence about a topic it stays
 * near the rate of the post's section, and that one near the usual rate: person → section → topic. So the section
 * only speaks for what is not known about the topic and can never hide it. Several topics are averaged (geometric
 * mean, each with the weight of its evidence): tagging a post with everything gives an average post, not one that
 * matches everybody, and adding invented tags changes nothing.
 */
export function tasteRatio(tags: readonly string[], interests: ViewerInterests): number {
  return topicRate(tags, sectionRate(tags, interests), interests) / interests.usualRate
}

const sectionRate = (tags: readonly string[], interests: ViewerInterests) => averageRate(tags.filter(isSection), interests.usualRate, interests)
const topicRate = (tags: readonly string[], bySection: number, interests: ViewerInterests) =>
  averageRate(
    tags.filter((tag) => !isSection(tag)),
    bySection,
    interests,
  )

function averageRate(tags: readonly string[], prior: number, interests: ViewerInterests): number {
  const needed = evidenceNeeded(interests)
  let sum = 0
  let weights = 0
  // In a fixed order, so that the same tags in another order give the same number bit for bit.
  for (const tag of [...new Set(tags)].sort()) {
    const shown = interests.tags.get(tag)?.shown ?? 0
    const weight = shown / (shown + needed)
    sum += weight * Math.log(rateOf(tag, prior, interests))
    weights += weight
  }
  return weights === 0 ? prior : Math.exp(sum / weights)
}

/** Author: reactions against the ones expected from what they write about. Unknown author = 1 (nobody starts below). */
export function authorRatio(authorId: string, interests: ViewerInterests): number {
  const evidence = interests.authors.get(authorId)
  const prior = evidenceNeeded(interests) * interests.usualRate
  return ((evidence?.reactions ?? 0) + prior) / ((evidence?.shown ?? 0) + prior)
}

/**
 * Bounds a ratio smoothly between `1 / limit` and `limit`; near 1 it stays as it is. No single signal (a viral post, a
 * group of friends that likes everything, a rival who inflates the views) can outweigh all the others, up or down.
 */
export function bounded(ratio: number, limit: number): number {
  const most = Math.log(limit)
  return Math.exp(most * Math.tanh(Math.log(ratio) / most))
}

export interface InterestFactors {
  /** Not bounded one by one: together they are, by `INTEREST.personalLimit`. */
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

/** Takes away the share `strength` of what a factor adds; one that already lowers the post stays as it is. */
const less = (factor: number, strength: number) => (factor > 1 ? Math.pow(factor, 1 - strength) : factor)

/** Leaves only the share `strength` of what a factor takes away; one that raises the post stays as it is. */
const spared = (factor: number, strength: number) => (factor < 1 ? Math.pow(factor, strength) : factor)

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
    // What was learned never lowers an author they pay for: subscribing says more than not reacting. It protects the product
    // and not each factor: `author` is relative to the topics, so a high one can be just making up for a low `taste`.
    // "See less of @author" takes that protection away, as much as it is still in force.
    const learned = (factor: number) => (relation === INTEREST.subscribed ? spared(factor, seeLess) : factor)
    const factors: InterestFactors = {
      taste: interests === undefined ? 1 : tasteRatio(candidate.tags, interests),
      // "See less of @author" takes away what the relation and the past reactions ADD (all of it when just requested).
      author: interests === undefined ? 1 : less(authorRatio(candidate.authorId, interests), seeLess),
      relation: less(relation, seeLess),
      quality: bounded(Math.pow(engagementRate(candidate, usual) / usual, INTEREST.qualityWeight), INTEREST.qualityLimit),
      freshness: Math.pow(freshness(candidate.publishedAt, now, halfLifeHours), INTEREST.freshnessWeight),
    }
    const seen = Number.isFinite(candidate.seen) && candidate.seen > 0 ? candidate.seen : 0
    const score =
      bounded(learned(factors.taste * factors.author), INTEREST.personalLimit) *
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
 * `recent`, or `popular` when it is no longer new and people do react to it more than to others.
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
  // A personal reason is only true if the personal part, as a whole, raised the post.
  const personal = author * taste >= INTEREST.reasonFrom
  const best = Math.max(personal ? Math.max(author, taste) : 0, quality)
  if (best >= INTEREST.reasonFrom) {
    if (personal && author === best) return { code: 'author_affinity' }
    if (personal && taste === best) {
      const topic = favouriteTag(candidate, signals.interests)
      if (topic !== null) return topic
    }
    if (quality >= INTEREST.reasonFrom) return { code: 'popular' }
  }
  const isNew = factors.freshness >= Math.pow(0.5, INTEREST.freshnessWeight)
  return { code: !isNew && quality > 1 ? 'popular' : 'recent' }
}

/**
 * The tag that explains the taste for the post: the topic or genre with the best rate, if the viewer reacted to it and
 * it does better than the section; otherwise the section, if it does better than usual.
 */
function favouriteTag(candidate: ParaTiCandidate, interests: ViewerInterests | undefined): FeedReason | null {
  if (interests === undefined) return null
  const best = (tags: readonly string[], prior: number): string | null => {
    let found: string | null = null
    let bestRate = prior
    for (const tag of tags) {
      if ((interests.tags.get(tag)?.reactions ?? 0) <= 0) continue
      const rate = rateOf(tag, prior, interests)
      if (rate > bestRate) {
        found = tag
        bestRate = rate
      }
    }
    return found
  }
  const topic = best(
    candidate.tags.filter((tag) => !isSection(tag)),
    sectionRate(candidate.tags, interests),
  )
  if (topic !== null) return { code: 'topic', topic, topicKind: candidate.topics.includes(topic) ? 'topic' : 'genre' }
  const section = best(candidate.tags.filter(isSection), interests.usualRate)
  return section === null ? null : { code: 'topic', topic: section.slice(SECTION_TAG_PREFIX.length), topicKind: 'section' }
}
