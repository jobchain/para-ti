/**
 * Determinism: the same input always produces the same order (and bit-for-bit the same scores). The ranker reads no
 * clock (`now` is part of the query) and no randomness, and ties are broken by a total order (score, date, id).
 */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { runPipeline } from '../src/core/run-pipeline.js'
import { PARA_TI_DEFAULTS } from '../src/para-ti/config.js'
import { anonymousQuery, type ParaTiCandidate, type ParaTiQuery, tagsOf } from '../src/para-ti/model.js'
import { paraTiRankingStages } from '../src/para-ti/stages.js'

const NOW = new Date('2026-06-01T00:00:00Z')
const TOPICS = ['jazz', 'football', 'cooking', 'travel', 'science']

/** Small seeded PRNG (mulberry32) so the fixture is random-looking but fixed. */
function prng(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function fixture(seed: number, size: number): { posts: ParaTiCandidate[]; query: ParaTiQuery } {
  const random = prng(seed)
  const int = (max: number) => Math.floor(random() * max)
  const posts: ParaTiCandidate[] = []
  for (let i = 0; i < size; i++) {
    const topics = [TOPICS[int(TOPICS.length)]]
    const views = int(2000)
    posts.push({
      id: `post-${String(i).padStart(4, '0')}`,
      authorId: `author-${int(12)}`,
      // Some posts share the exact same timestamp and counters, to exercise the tie-break.
      publishedAt: new Date(NOW.getTime() - int(96) * 3_600_000),
      likes: int(Math.max(1, views / 10)),
      comments: int(20),
      saves: int(10),
      tips: int(3),
      views,
      seen: int(4),
      topics,
      genres: [],
      tags: tagsOf(topics, [], undefined),
      qualifiedViews: int(50),
      notInterested: random() < 0.05,
    })
  }
  const query: ParaTiQuery = {
    ...anonymousQuery(NOW),
    viewerId: 'viewer',
    personalised: true,
    signals: true,
    followed: new Set(['author-1', 'author-4']),
    subscribed: new Set(['author-4']),
    authorInteractions: new Map([['author-7', { likes: 5, comments: 1, saves: 0, tips: 0 }]]),
    tagProfile: new Map([
      ['jazz', 6],
      ['science', 2],
    ]),
    seeLessAuthors: new Map([['author-9', 0.6]]),
  }
  return { posts, query }
}

async function rank(posts: ParaTiCandidate[], query: ParaTiQuery) {
  const result = await runPipeline({ sources: [{ name: 'memory', fetch: async () => posts }], ...paraTiRankingStages(PARA_TI_DEFAULTS) }, query)
  return result.selected.map((item) => ({ id: item.candidate.id, score: item.score, reason: item.reason }))
}

/** Fisher–Yates with the seeded PRNG. */
function shuffled<T>(items: readonly T[], seed: number): T[] {
  const random = prng(seed)
  const out = [...items]
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1))
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out
}

describe('determinism', () => {
  it('same input → same order, scores and reasons (20 runs on fresh copies)', async () => {
    const reference = await rank(fixture(42, 300).posts, fixture(42, 300).query)
    assert.ok(reference.length > 100)
    for (let run = 0; run < 20; run++) {
      const { posts, query } = fixture(42, 300)
      assert.deepStrictEqual(await rank(posts, query), reference)
    }
  })

  it('the order does not depend on the order in which sources return candidates (integer counters)', async () => {
    const { posts, query } = fixture(7, 250)
    const reference = await rank(posts, query)
    for (const seed of [1, 2, 3, 4, 5]) {
      assert.deepStrictEqual(await rank(shuffled(posts, seed), query), reference, `shuffle seed ${seed}`)
    }
  })
})
