/**
 * The public API is the explicit list in `src/index.ts`. This test pins the runtime exports, so adding or removing one
 * is a visible, reviewed decision (removing one is a breaking change).
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import * as api from '../src/index.js'
import type { FeedReasonCode } from '../src/index.js'

const RUNTIME_EXPORTS = [
  'INTEREST_DEFAULTS',
  'PARA_TI_ACTIONS',
  'PARA_TI_DEFAULTS',
  'PARA_TI_WEIGHTS',
  'PipelineError',
  'SECTION_TAG_PREFIX',
  'SEEN_BUCKET_HOURS_ALLOWED',
  'SEEN_BUCKET_HOURS_DEFAULT',
  'StageContractError',
  'StageTimeoutError',
  'anonymousQuery',
  'compareRepresentatives',
  'contentKeyOf',
  'contributions',
  'countSeenBuckets',
  'diversitySelector',
  'explain',
  'interestRankingStages',
  'interestScorer',
  'isSeenBucketHours',
  'learnInterests',
  'notInterestedFilter',
  'oneContentOnceFilter',
  'paraTiRankingStages',
  'runPipeline',
  'seeLessStrength',
  'seenBucketOf',
  'seenFilter',
  'tailReason',
  'tagsOf',
  'weightedScorer',
  'weightedSum',
]

describe('public API', () => {
  it('exports exactly the documented runtime symbols', () => {
    assert.deepStrictEqual(Object.keys(api).sort(), [...RUNTIME_EXPORTS].sort())
  })
})

/**
 * Values callers see without importing them (README.md, "Stable names"): stage names reach metrics and dashboards, the
 * section prefix reaches stored tag profiles. Changing any of them is a breaking change, so it must show up here.
 */
describe('stable names', () => {
  it('keeps the stage names of the ranking stages', () => {
    const stages = api.paraTiRankingStages(api.PARA_TI_DEFAULTS)
    assert.deepStrictEqual(
      stages.filters.map((filter) => filter.name),
      ['seen', 'not-interested'],
    )
    assert.deepStrictEqual(
      stages.scorers.map((scorer) => scorer.name),
      ['weighted-sum'],
    )
    assert.strictEqual(stages.selector.name, 'author-diversity')
  })

  it('keeps the stage names of the interest model', () => {
    const stages = api.interestRankingStages(api.INTEREST_DEFAULTS)
    assert.deepStrictEqual(
      [...stages.filters, ...stages.scorers, stages.selector].map((stage) => stage.name),
      ['seen', 'not-interested', 'interest', 'author-diversity'],
    )
  })

  it('keeps the name of the one-content-once filter (not part of the ranking stages)', () => {
    assert.strictEqual(api.oneContentOnceFilter(api.PARA_TI_DEFAULTS.maxSeen).name, 'one-content-once')
  })

  it('accepts at least these seen window lengths (the default is not part of the contract)', () => {
    for (const hours of [1, 2, 3, 4, 6, 8, 12, 24]) {
      assert.ok(api.isSeenBucketHours(hours), String(hours))
      assert.ok(api.SEEN_BUCKET_HOURS_ALLOWED.includes(hours), String(hours))
    }
    assert.ok(api.isSeenBucketHours(api.SEEN_BUCKET_HOURS_DEFAULT))
  })

  it('keeps the section tag prefix', () => {
    assert.strictEqual(api.SECTION_TAG_PREFIX, 'section:')
    assert.deepStrictEqual(api.tagsOf([], [], 'music'), ['section:music'])
  })

  it('keeps the reason codes', () => {
    // A code added to or removed from `FeedReasonCode` makes this object fail to compile.
    const codes: Record<FeedReasonCode, true> = {
      subscribed: true,
      follows: true,
      author_affinity: true,
      topic: true,
      popular: true,
      recent: true,
    }
    assert.strictEqual(Object.keys(codes).length, 6)
  })
})
