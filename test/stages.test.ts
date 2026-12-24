import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { runPipeline } from '../src/core/run-pipeline.js'
import { PARA_TI_DEFAULTS } from '../src/para-ti/config.js'
import { anonymousQuery, type FeedReason, type ParaTiCandidate, type ParaTiQuery, tagsOf } from '../src/para-ti/model.js'
import { explain } from '../src/para-ti/reason.js'
import { affinity, engagement, scoreAll, type ScoreComponents, seeLessStrength } from '../src/para-ti/scoring.js'
import { diversitySelector, notInterestedFilter, paraTiRankingStages, seenFilter, weightedScorer } from '../src/para-ti/stages.js'
import { assertClose, assertMatch } from './helpers.js'

const NOW = new Date('2026-12-20T12:00:00Z')
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3600_000)

function candidate(id: string, fields: Partial<ParaTiCandidate> = {}): ParaTiCandidate {
  const topics = fields.topics ?? []
  const genres = fields.genres ?? []
  return {
    id,
    authorId: `author-${id}`,
    publishedAt: hoursAgo(1),
    likes: 0,
    comments: 0,
    saves: 0,
    tips: 0,
    views: 0,
    seen: 0,
    topics,
    genres,
    tags: tagsOf(topics, genres, fields.section),
    ...fields,
  }
}

function personal(fields: Partial<ParaTiQuery> = {}): ParaTiQuery {
  return { ...anonymousQuery(NOW), viewerId: 'viewer-1', personalised: true, ...fields }
}

const components = (fields: Partial<ScoreComponents>): ScoreComponents => ({ affinity: 0, engagement: 0, freshness: 0, topic: 0, ...fields })

describe('"Why am I seeing this?"', () => {
  it('subscribed beats follows, and follows beats any component', () => {
    const post = candidate('a', { authorId: 'x' })
    const both = personal({ followed: new Set(['x']), subscribed: new Set(['x']) })
    assert.deepStrictEqual(explain(post, components({ freshness: 1 }), both), { code: 'subscribed' })
    assert.deepStrictEqual(explain(post, components({ freshness: 1 }), personal({ followed: new Set(['x']) })), { code: 'follows' })
  })

  it('otherwise, the component that contributes most (weight × value), not the highest one', () => {
    // A = 0.5 contributes 0.20; T = 1 contributes 0.10; F = 0.7 contributes 0.175: A wins although T and F are higher.
    assert.deepStrictEqual(explain(candidate('a'), components({ affinity: 0.5, topic: 1, freshness: 0.7 }), personal()), { code: 'author_affinity' })
    assert.deepStrictEqual(explain(candidate('a'), components({ engagement: 0.8, freshness: 0.5 }), personal()), { code: 'popular' })
    assert.deepStrictEqual(explain(candidate('a'), components({ engagement: 0.5, freshness: 0.8 }), personal()), { code: 'recent' })
  })

  it('ties: A > T > E > F', () => {
    // 0.4·0.25 = 0.1 = 0.1·1 = 0.25·0.4
    assert.deepStrictEqual(explain(candidate('a'), components({ affinity: 0.25, topic: 1, engagement: 0.4, freshness: 0.4 }), personal()), {
      code: 'author_affinity',
    })
    assertMatch(
      explain(candidate('a', { topics: ['sports'] }), components({ topic: 1, engagement: 0.4 }), personal({ tagProfile: new Map([['sports', 2]]) })),
      { code: 'topic' },
    )
    assert.deepStrictEqual(explain(candidate('a'), components({ engagement: 0.4, freshness: 0.4 }), personal()), { code: 'popular' })
  })

  it('topic: the post tag that weighs most in your profile, with its origin (topic, genre or section without prefix)', () => {
    const profile = new Map([
      ['technology', 1],
      ['jazz', 3],
      ['section:music', 5],
    ])
    const post = candidate('a', { topics: ['technology'], genres: ['jazz'], section: 'music' })
    const top = components({ topic: 1 })
    assert.deepStrictEqual(explain(post, top, personal({ tagProfile: profile })), { code: 'topic', topic: 'music', topicKind: 'section' })
    assert.deepStrictEqual(explain(candidate('b', { topics: ['technology'], genres: ['jazz'] }), top, personal({ tagProfile: profile })), {
      code: 'topic',
      topic: 'jazz',
      topicKind: 'genre',
    })
    assert.deepStrictEqual(explain(candidate('c', { topics: ['technology'] }), top, personal({ tagProfile: profile })), {
      code: 'topic',
      topic: 'technology',
      topicKind: 'topic',
    })
  })

  it('topic without any post tag in the profile falls back to popular/recent', () => {
    assert.deepStrictEqual(explain(candidate('a', { topics: ['cooking'] }), components({ topic: 1, engagement: 0.3, freshness: 0.2 }), personal()), {
      code: 'popular',
    })
  })

  it('anonymous: only "popular" or "recent", even with affinity or topics', () => {
    const anon = anonymousQuery(NOW)
    assert.deepStrictEqual(explain(candidate('a'), components({ affinity: 1, topic: 1, engagement: 0.6, freshness: 0.5 }), anon), { code: 'popular' })
    assert.deepStrictEqual(explain(candidate('a'), components({ engagement: 0.5, freshness: 0.9 }), anon), { code: 'recent' })
  })
})

describe('Pure "Para ti" stages', () => {
  it('seen filter: dropped from maxSeen on', async () => {
    const out = await seenFilter(3).filter(personal(), [candidate('a', { seen: 2 }), candidate('b', { seen: 3 }), candidate('c', { seen: 9 })])
    assert.deepStrictEqual(
      out.map((item) => item.id),
      ['a'],
    )
  })

  it('scorer: same length and order as the input, with a reason', async () => {
    const items = [candidate('old', { publishedAt: hoursAgo(100) }), candidate('new')]
    const scored = await weightedScorer(36).score(
      personal(),
      items.map((item) => ({ candidate: item, score: 0, reason: null })),
    )
    assert.deepStrictEqual(
      scored.map((item) => item.candidate.id),
      ['old', 'new'],
    )
    assert.ok(scored[1].score > scored[0].score)
    assert.ok(scored.every((item) => item.reason !== null))
  })

  it('selector: sorts by score and spreads authors', () => {
    const scored = ['a1', 'a2', 'b1'].map((id, index) => ({
      candidate: candidate(id, { authorId: id[0] }),
      score: 3 - index,
      reason: { code: 'recent' } as FeedReason,
    }))
    const out = diversitySelector(PARA_TI_DEFAULTS).select(personal(), scored)
    assert.deepStrictEqual(
      out.map((item) => item.candidate.id),
      ['a1', 'b1', 'a2'],
    )
  })

  it('whole pipeline with an in-memory source: filters, scores, diversifies and explains', async () => {
    const posts = [
      candidate('seen', { seen: 5, authorId: 'x' }),
      candidate('followed', { authorId: 'f', publishedAt: hoursAgo(30) }),
      candidate('new', { authorId: 'y' }),
    ]
    const result = await runPipeline(
      { sources: [{ name: 'memory', fetch: async () => posts }], ...paraTiRankingStages(PARA_TI_DEFAULTS) },
      personal({ followed: new Set(['f']) }),
    )
    assert.deepStrictEqual(
      result.selected.map((item) => [item.candidate.id, item.reason?.code]),
      [
        ['followed', 'follows'],
        ['new', 'recent'],
      ],
    )
  })
})

describe('Optional engagement signals in scoring', () => {
  const DAY = 24 * 3600_000

  it('"see less" strength: 1 when requested, half at 30 days, 0 from 90 on', () => {
    assert.equal(seeLessStrength(NOW, NOW), 1)
    assertClose(seeLessStrength(new Date(NOW.getTime() - 30 * DAY), NOW), 0.5, 9)
    assert.ok(seeLessStrength(new Date(NOW.getTime() - 89 * DAY), NOW) > 0)
    assert.equal(seeLessStrength(new Date(NOW.getTime() - 90 * DAY), NOW), 0)
    assert.equal(seeLessStrength(new Date(NOW.getTime() + DAY), NOW), 1)
  })

  it('"see less" lowers the affinity and the score of the author, without removing them', () => {
    const query = personal({ followed: new Set(['x']), seeLessAuthors: new Map([['x', 1]]) })
    const withoutSeeLess = personal({ followed: new Set(['x']) })
    assert.equal(affinity('x', query), 0)
    assertClose(affinity('x', personal({ followed: new Set(['x']), seeLessAuthors: new Map([['x', 0.5]]) })), affinity('x', withoutSeeLess) / 2, 9)
    const post = candidate('a', { authorId: 'x' })
    const [lowered] = scoreAll([post], query, NOW, 36)
    const [normal] = scoreAll([post], withoutSeeLess, NOW, 36)
    assert.ok(lowered.score > 0)
    assert.ok(lowered.score < normal.score * 0.5 + 1e-12)
  })

  it('"qualified views" raise quality, less than the same number of likes', () => {
    const m = 0.05
    const plain = engagement(candidate('a', { views: 100 }), m)
    const watched = engagement(candidate('a', { views: 100, qualifiedViews: 10 }), m)
    const liked = engagement(candidate('a', { views: 100, likes: 10 }), m)
    assert.ok(watched > plain)
    assert.ok(watched < liked)
  })

  it('without signals, the score is exactly the same as before (bit for bit)', () => {
    const posts = [candidate('a', { views: 37, likes: 3, seen: 1 }), candidate('b', { authorId: 'f', publishedAt: hoursAgo(9) })]
    const plain = scoreAll(posts, personal({ followed: new Set(['f']) }), NOW, 36)
    const zeroed = scoreAll(
      posts.map((post) => ({ ...post, qualifiedViews: 0 })),
      personal({ followed: new Set(['f']), seeLessAuthors: new Map() }),
      NOW,
      36,
    )
    assert.deepStrictEqual(zeroed, plain)
  })

  it('"Not interested" only filters with signals on', async () => {
    const posts = [candidate('a', { notInterested: true }), candidate('b')]
    const filter = notInterestedFilter()
    assert.equal(filter.enabled?.(personal({ signals: false })), false)
    assert.equal(filter.enabled?.(personal({ signals: true })), true)
    const kept = await filter.filter(personal({ signals: true }), posts)
    assert.deepStrictEqual(
      kept.map((item) => item.id),
      ['b'],
    )
  })
})
