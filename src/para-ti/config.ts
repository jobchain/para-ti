/**
 * Configuration and weights of the "Para ti" ("For you") ranker (see README.md, "Scoring").
 *
 * The weights are code constants on purpose: changing them is a product decision reviewed in a pull request, not an
 * environment tweak. What is operational (half-life, diversity rules…) comes from outside (`ParaTiConfig`).
 */

export interface ParaTiConfig {
  /** Freshness half-life, in hours. */
  halfLifeHours: number
  /** A post seen this many times or more by the viewer is dropped from the candidates. */
  maxSeen: number
  /** Maximum number of consecutive posts by the same author. */
  maxSameAuthorRun: number
  /** Window (in posts) and maximum per author inside it. */
  authorWindow: number
  maxPerAuthorInWindow: number
  /**
   * Maximum number of posts sharing a topic or genre inside `authorWindow`. It gives way when the alternative scores
   * much worse (`TOPIC_VARIETY_FLOOR`). Missing = no limit.
   */
  maxPerTopicInWindow?: number
}

/** Reasonable defaults: a starting point, tune them for your product. */
export const PARA_TI_DEFAULTS: Readonly<ParaTiConfig> = Object.freeze({
  halfLifeHours: 36,
  maxSeen: 3,
  maxSameAuthorRun: 1,
  authorWindow: 10,
  maxPerAuthorInWindow: 3,
})

/** Defaults for the interest model (`interestRankingStages`): the same, plus topic variety. */
export const INTEREST_DEFAULTS: Readonly<ParaTiConfig> = Object.freeze({ ...PARA_TI_DEFAULTS, maxPerTopicInWindow: 4 })

/** For the sake of topic variety, a post is only passed over by one worth at least this share of its score. */
export const TOPIC_VARIETY_FLOOR = 0.7
/** Topic variety looks for an alternative among this many of the next posts (a bound on the cost, not a matter of taste). */
export const TOPIC_VARIETY_LOOKAHEAD = 500

/** Constants of the interest model (interest.ts; README.md, "The interest model"). */
export const INTEREST = Object.freeze({
  /**
   * Times shown that a taste needs to weigh as much as what is assumed without evidence, for somebody who reacts at
   * `usualRate`. Whoever reacts less needs proportionally more: silence says little about people who rarely react.
   */
  evidence: 10,
  /** Reactions per time shown assumed for somebody without history. */
  usualRate: 0.15,
  /**
   * Points of the longest looks (a like is 1): time is a weaker sign than an answer, but there is one for every post, also
   * from people who never answer. A look is worth half of them when it is `watchFrom` standard deviations longer than usual
   * for that person; `watchSlope` is how sharply it goes from nothing to all of them.
   */
  watchPoints: 0.3,
  watchFrom: 0.5,
  watchSlope: 4,
  /** Half-life of what the viewer was shown and did. */
  halfLifeDays: 45,
  /** A "Not interested" counts as this many more times shown without a reaction, for somebody who reacts at `usualRate`. */
  rejectionShown: 5,
  followed: 2,
  subscribed: 3,
  /** The most that taste and author together can multiply or divide a score. */
  personalLimit: 6,
  /** The most that the reactions of other people can multiply or divide a score. */
  qualityLimit: 2,
  /** Exponent of quality: what other people do is a weaker sign (and easier to fake) than what the viewer does. */
  qualityWeight: 0.5,
  /** Exponent of freshness: with a 36 h half-life, the score halves every 36 / 0.3 = 120 h. */
  freshnessWeight: 0.3,
  /** From this ratio on, a factor is worth giving as the reason. */
  reasonFrom: 1.1,
})

/**
 * The "predicted actions" that are summed, in this order (the order fixes the floating point sum: do not change it
 * without regenerating `test/golden.test.ts`). Today each one is a heuristic estimate between 0 and 1:
 * - `affinity` (A): that you engage with the author;
 * - `engagement` (E): that the post engages people (interaction quality with a Bayesian prior);
 * - `freshness` (F): that it is still of interest (recency);
 * - `topic` (T): that the topic is one of yours.
 */
export const PARA_TI_ACTIONS = Object.freeze(['affinity', 'engagement', 'freshness', 'topic'] as const)
export type ParaTiAction = (typeof PARA_TI_ACTIONS)[number]

/** Weights of the sum (README.md, "Scoring"). */
export const PARA_TI_WEIGHTS = Object.freeze({
  personalised: Object.freeze({ affinity: 0.4, engagement: 0.25, freshness: 0.25, topic: 0.1 }),
  anonymous: Object.freeze({ affinity: 0, engagement: 0.5, freshness: 0.5, topic: 0 }),
})

/** Raw affinity points per signal towards an author: A = 1 − e^(−raw / AFFINITY_SCALE). */
export const AFFINITY_POINTS = Object.freeze({ follow: 3, subscription: 4, like: 1, comment: 2, save: 2, tip: 3 })
export const AFFINITY_SCALE = 5

/** Weight of each interaction in quality (E) and the Bayesian prior. */
export const ENGAGEMENT_POINTS = Object.freeze({ like: 1, comment: 2, save: 2, tip: 3 })
export const ENGAGEMENT_PRIOR_VIEWS = 50
export const ENGAGEMENT_PRIOR_RATE = Object.freeze({ fallback: 0.05, min: 0.01, max: 0.5 })

/** Multiplier applied once per time the viewer already saw the post. */
export const SEEN_DECAY = 0.7

/**
 * "See less of @author": lowers affinity and the score of that author's posts with a strength that fades with a
 * 30-day half-life and disappears at 90 days. Strength `s` in (0, 1]: affinity × (1 − s), score × (1 − 0.5·s). It does
 * not hide the author (that is what mute and block are for).
 */
export const SEE_LESS = Object.freeze({ halfLifeDays: 30, maxAgeDays: 90, scorePenalty: 0.5 })

/** Weight of a "qualified view" (watch time or playback) in quality (E): less than a like. */
export const QUALIFIED_VIEW_POINTS = 0.5
