/**
 * The query and the candidate are meant to be extended with your own fields. This file is a type test first: if the
 * generic stage factories stop accepting extended types, `tsc` (run by `npm test`) fails before any test runs.
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { runPipeline } from '../src/core/run-pipeline.js'
import type { PipelineDefinition } from '../src/core/stages.js'
import { PARA_TI_DEFAULTS } from '../src/para-ti/config.js'
import { anonymousQuery, type FeedReason, type ParaTiCandidate, type ParaTiQuery, tagsOf } from '../src/para-ti/model.js'
import { paraTiRankingStages } from '../src/para-ti/stages.js'

interface MyQuery extends ParaTiQuery {
  locale: string
}

interface MyCandidate extends ParaTiCandidate {
  title: string
}

const NOW = new Date('2026-01-15T12:00:00Z')

function candidate(id: string, authorId: string, title: string): MyCandidate {
  return {
    id,
    authorId,
    title,
    publishedAt: new Date(NOW.getTime() - 3_600_000),
    likes: 0,
    comments: 0,
    saves: 0,
    tips: 0,
    views: 0,
    seen: 0,
    topics: [],
    genres: [],
    tags: tagsOf([], [], undefined),
  }
}

describe('extended query and candidate types', () => {
  it('flow through the ranking stages without casts', async () => {
    const query: MyQuery = { ...anonymousQuery(NOW), locale: 'en' }
    const definition: PipelineDefinition<MyQuery, MyCandidate, FeedReason> = {
      sources: [{ name: 'in-memory', fetch: async () => [candidate('a', 'alice', 'Hello'), candidate('b', 'bob', 'World')] }],
      ...paraTiRankingStages<MyQuery, MyCandidate>(PARA_TI_DEFAULTS),
    }

    const result = await runPipeline(definition, query)

    const locale: string = result.query.locale
    const titles: string[] = result.selected.map(({ candidate }) => candidate.title)
    assert.equal(locale, 'en')
    assert.deepStrictEqual([...titles].sort(), ['Hello', 'World'])
  })

  it('also infer the types when passed inline', async () => {
    const result = await runPipeline(
      {
        sources: [{ name: 'in-memory', fetch: async () => [candidate('a', 'alice', 'Hello')] }],
        ...paraTiRankingStages<MyQuery, MyCandidate>(PARA_TI_DEFAULTS),
      },
      { ...anonymousQuery(NOW), locale: 'de' } satisfies MyQuery,
    )

    assert.equal(result.query.locale, 'de')
    assert.equal(result.selected[0]?.candidate.title, 'Hello')
  })
})
