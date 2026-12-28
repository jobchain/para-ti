/**
 * Staged recommendation pipeline and the "Para ti" ("For you") ranker. Plain TypeScript, no runtime dependencies
 * (see README.md).
 *
 * This list IS the public API (covered by semver). Anything not exported here is internal and may change in any
 * release; widening the list later is not a breaking change, narrowing it is.
 */

// Pipeline: stages and how they run.
export type {
  Filter,
  Hydrator,
  PipelineDefinition,
  QueryHydrator,
  Scored,
  Scorer,
  Selector,
  SideEffect,
  Source,
  StageKind,
} from './core/stages.js'
export { PipelineError, runPipeline, StageContractError, StageTimeoutError } from './core/run-pipeline.js'
export type { PipelineOptions, PipelineResult, StageReport, StageStatus } from './core/run-pipeline.js'

// Weighted sum of predicted actions.
export { contributions, weightedSum } from './core/weighted-sum.js'
export type { ActionPredictions, ActionWeights } from './core/weighted-sum.js'

// "Para ti": configuration, model, reasons and ranking stages.
export { INTEREST_DEFAULTS, PARA_TI_ACTIONS, PARA_TI_DEFAULTS, PARA_TI_WEIGHTS } from './para-ti/config.js'
export type { ParaTiAction, ParaTiConfig } from './para-ti/config.js'
export { anonymousQuery, SECTION_TAG_PREFIX, tagsOf } from './para-ti/model.js'
export type { FeedReason, FeedReasonCode, FeedTopicKind, ParaTiCandidate, ParaTiQuery } from './para-ti/model.js'
export { explain, tailReason } from './para-ti/reason.js'
export { seeLessStrength } from './para-ti/scoring.js'
export type { AuthorInteractions, Candidate, ScoreComponents, ViewerSignals } from './para-ti/scoring.js'
export { learnInterests } from './para-ti/interest.js'
export type { InteractionKind, ViewerFact, ViewerHistory, ViewerInteraction, ViewerInterests, ViewerLook } from './para-ti/interest.js'
export { diversitySelector, interestRankingStages, interestScorer, notInterestedFilter, paraTiRankingStages, seenFilter, weightedScorer } from './para-ti/stages.js'
export type { ParaTiRankingStages, ParaTiScored } from './para-ti/stages.js'

// Around the ranker: one content once, "already seen" by time windows (0.2.0).
export { compareRepresentatives, contentKeyOf, oneContentOnceFilter } from './para-ti/content.js'
export type { ContentCandidate } from './para-ti/content.js'
export { countSeenBuckets, isSeenBucketHours, SEEN_BUCKET_HOURS_ALLOWED, SEEN_BUCKET_HOURS_DEFAULT, seenBucketOf } from './para-ti/seen-buckets.js'
