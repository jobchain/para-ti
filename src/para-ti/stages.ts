/**
 * The pure "Para ti" stages: filters, scorer and selector. Sources and hydrators (which read from your storage) are
 * supplied by whoever uses the pipeline: this file does not know where the data comes from.
 *
 * Every factory is generic over the query (`Q`) and the candidate (`C`), so a query or candidate extended with your
 * own fields keeps its type through the pipeline: `paraTiRankingStages<MyQuery, MyCandidate>(config)`.
 */
import type { Filter, Scored, Scorer, Selector } from '../core/stages.js'
import type { ParaTiConfig } from './config.js'
import type { FeedReason, ParaTiCandidate, ParaTiQuery } from './model.js'
import { explain } from './reason.js'
import { compareScored, diversify, scoreAll } from './scoring.js'

export type ParaTiScored<C extends ParaTiCandidate = ParaTiCandidate> = Scored<C, FeedReason>

/** Drops what the viewer already saw `maxSeen` times or more. */
export function seenFilter<Q extends ParaTiQuery = ParaTiQuery, C extends ParaTiCandidate = ParaTiCandidate>(
  maxSeen: number,
): Filter<Q, C> {
  return {
    name: 'seen',
    filter: (_query, candidates) => candidates.filter((candidate) => candidate.seen < maxSeen),
  }
}

/** Drops what the viewer marked "Not interested". Without signals it removes nothing. */
export function notInterestedFilter<Q extends ParaTiQuery = ParaTiQuery, C extends ParaTiCandidate = ParaTiCandidate>(): Filter<
  Q,
  C
> {
  return {
    name: 'not-interested',
    enabled: (query) => query.signals,
    filter: (_query, candidates) => candidates.filter((candidate) => candidate.notInterested !== true),
  }
}

/** Weighted sum of the predicted actions (scoring.ts) and the reason for each post (reason.ts). */
export function weightedScorer<Q extends ParaTiQuery = ParaTiQuery, C extends ParaTiCandidate = ParaTiCandidate>(
  halfLifeHours: number,
): Scorer<Q, C, FeedReason> {
  return {
    name: 'weighted-sum',
    score: (query, scored) => {
      const candidates = scored.map((item) => item.candidate)
      const scores = scoreAll(candidates, query, query.now, halfLifeHours)
      return scored.map((item, index) => ({
        candidate: item.candidate,
        score: scores[index].score,
        reason: explain(item.candidate, scores[index].components, query),
      }))
    },
  }
}

/** Total order (score, date, id) followed by author diversity. Never removes anything. */
export function diversitySelector<Q extends ParaTiQuery = ParaTiQuery, C extends ParaTiCandidate = ParaTiCandidate>(
  rules: Pick<ParaTiConfig, 'maxSameAuthorRun' | 'authorWindow' | 'maxPerAuthorInWindow'>,
): Selector<Q, C, FeedReason> {
  const byScore = (a: ParaTiScored<C>, b: ParaTiScored<C>) =>
    compareScored(
      { id: a.candidate.id, score: a.score, publishedAt: a.candidate.publishedAt },
      { id: b.candidate.id, score: b.score, publishedAt: b.candidate.publishedAt },
    )
  return {
    name: 'author-diversity',
    select: (_query, scored) => {
      const sorted = [...scored].sort(byScore)
      const withAuthor = sorted.map((item) => ({ authorId: item.candidate.authorId, item }))
      return diversify(withAuthor, {
        maxSameAuthorRun: rules.maxSameAuthorRun,
        window: rules.authorWindow,
        maxPerWindow: rules.maxPerAuthorInWindow,
      }).map((entry) => entry.item)
    },
  }
}

/** The ranking part of a "Para ti" pipeline: spread it into a `PipelineDefinition` next to your sources. */
export interface ParaTiRankingStages<Q extends ParaTiQuery, C extends ParaTiCandidate> {
  filters: Array<Filter<Q, C>>
  scorers: Array<Scorer<Q, C, FeedReason>>
  selector: Selector<Q, C, FeedReason>
}

/**
 * The pure "Para ti" stages for a given configuration. With extended types, pass them explicitly:
 * `paraTiRankingStages<MyQuery, MyCandidate>(config)`.
 */
export function paraTiRankingStages<Q extends ParaTiQuery = ParaTiQuery, C extends ParaTiCandidate = ParaTiCandidate>(
  config: ParaTiConfig,
): ParaTiRankingStages<Q, C> {
  return {
    filters: [seenFilter<Q, C>(config.maxSeen), notInterestedFilter<Q, C>()],
    scorers: [weightedScorer<Q, C>(config.halfLifeHours)],
    selector: diversitySelector<Q, C>(config),
  }
}
