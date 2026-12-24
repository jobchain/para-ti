/**
 * The public API is the explicit list in `src/index.ts`. This test pins the runtime exports, so adding or removing one
 * is a visible, reviewed decision (removing one is a breaking change).
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import * as api from '../src/index.js'
import type { FeedReasonCode } from '../src/index.js'

const RUNTIME_EXPORTS = [
  'PARA_TI_ACTIONS',
  'PARA_TI_DEFAULTS',
  'PARA_TI_WEIGHTS',
  'PipelineError',
  'SECTION_TAG_PREFIX',
  'StageContractError',
  'StageTimeoutError',
  'anonymousQuery',
  'contributions',
  'diversitySelector',
  'explain',
  'notInterestedFilter',
  'paraTiRankingStages',
  'runPipeline',
  'seeLessStrength',
  'seenFilter',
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
