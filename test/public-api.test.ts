/**
 * The public API is the explicit list in `src/index.ts`. This test pins the runtime exports, so adding or removing one
 * is a visible, reviewed decision (removing one is a breaking change).
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import * as api from '../src/index.js'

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
