import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import {
  affinity,
  ANONYMOUS_SIGNALS,
  compareScored,
  type Candidate,
  diversify,
  engagement,
  engagementPriorRate,
  freshness,
  scoreCandidates,
  topicMatch,
  type ViewerSignals,
} from '../src/para-ti/scoring.js'
import { TOPIC_VARIETY_LOOKAHEAD } from '../src/para-ti/config.js'
import { assertClose } from './helpers.js'

const NOW = new Date('2026-11-22T12:00:00Z')
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3600_000)

function candidate(id: string, fields: Partial<Candidate> = {}): Candidate {
  return { id, authorId: `author-${id}`, publishedAt: hoursAgo(1), likes: 0, comments: 0, saves: 0, tips: 0, views: 0, tags: [], seen: 0, ...fields }
}

function signals(fields: Partial<ViewerSignals> = {}): ViewerSignals {
  return { personalised: true, followed: new Set(), subscribed: new Set(), authorInteractions: new Map(), tagProfile: new Map(), ...fields }
}

describe('Para ti: components', () => {
  it('affinity: saturates and respects subscribed+follow > follow > nothing', () => {
    const followOnly = affinity('a', signals({ followed: new Set(['a']) }))
    const both = affinity('a', signals({ followed: new Set(['a']), subscribed: new Set(['a']) }))
    assert.equal(affinity('a', signals()), 0)
    assertClose(followOnly, 1 - Math.exp(-3 / 5), 6)
    assertClose(both, 1 - Math.exp(-7 / 5), 6)
    const heavy = affinity('a', signals({ authorInteractions: new Map([['a', { likes: 10_000, comments: 0, saves: 0, tips: 0 }]]) }))
    assert.ok(heavy <= 1)
    assert.ok(heavy > both)
  })

  it('affinity: always 0 for anonymous viewers', () => {
    assert.equal(affinity('a', ANONYMOUS_SIGNALS), 0)
  })

  it('quality: a post without data is worth 0.5 and the prior dampens small samples', () => {
    const m = 0.05
    assertClose(engagement(candidate('new'), m), 0.5, 6)
    const tiny = engagement(candidate('2 views, 2 likes', { views: 2, likes: 2 }), m)
    const solid = engagement(candidate('1000 views, 150 likes', { views: 1000, likes: 150 }), m)
    const weak = engagement(candidate('1000 views, 5 likes', { views: 1000, likes: 5 }), m)
    assert.ok(solid > tiny)
    assert.ok(tiny > weak)
    for (const value of [tiny, solid, weak]) {
      assert.ok(value > 0)
      assert.ok(value < 1)
    }
  })

  it('quality: odd counters (negative, NaN, more interactions than views) break nothing', () => {
    const m = 0.05
    assert.ok(Number.isFinite(engagement(candidate('x', { views: -5, likes: Number.NaN }), m)))
    assert.ok(engagement(candidate('x', { views: 0, likes: 30 }), m) < 1)
  })

  it('prior: clamped average of the set; 0.05 without views', () => {
    assert.equal(engagementPriorRate([]), 0.05)
    assert.equal(engagementPriorRate([candidate('a')]), 0.05)
    assertClose(engagementPriorRate([candidate('a', { views: 100, likes: 10 })]), 0.1, 6)
    assert.equal(engagementPriorRate([candidate('a', { views: 1000, likes: 1 })]), 0.01)
    assert.equal(engagementPriorRate([candidate('a', { views: 10, likes: 10, comments: 10 })]), 0.5)
  })

  it('freshness: exact half-life and never > 1', () => {
    assert.equal(freshness(NOW, NOW, 36), 1)
    assertClose(freshness(hoursAgo(36), NOW, 36), 0.5, 6)
    assertClose(freshness(hoursAgo(72), NOW, 36), 0.25, 6)
    assert.equal(freshness(new Date(NOW.getTime() + 3600_000), NOW, 36), 1)
  })

  it('topics: 1 for your favourite topic, proportional for the others, 0 without history', () => {
    const profile = new Map([
      ['sports', 4],
      ['art', 1],
    ])
    assert.equal(topicMatch(['sports'], profile, 4), 1)
    assert.equal(topicMatch(['art', 'cooking'], profile, 4), 0.25)
    assert.equal(topicMatch(['cooking'], profile, 4), 0)
    assert.equal(topicMatch(['sports'], new Map(), 0), 0)
  })
})

describe('Para ti: order', () => {
  it('all else equal, an author you follow goes before a stranger', () => {
    const ranked = scoreCandidates(
      [candidate('stranger', { authorId: 's' }), candidate('followed', { authorId: 'f' })],
      signals({ followed: new Set(['f']) }),
      NOW,
      36,
    )
    assert.deepStrictEqual(
      ranked.map((item) => item.id),
      ['followed', 'stranger'],
    )
  })

  it('a followed author beats a brand-new post by a stranger even if theirs is two days old', () => {
    const ranked = scoreCandidates(
      [candidate('stranger-1h', { authorId: 's', publishedAt: hoursAgo(1) }), candidate('followed-48h', { authorId: 'f', publishedAt: hoursAgo(48) })],
      signals({ followed: new Set(['f']) }),
      NOW,
      36,
    )
    assert.equal(ranked[0].id, 'followed-48h')
  })

  it('fresh goes before old (signed in and anonymous)', () => {
    const items = [candidate('old', { publishedAt: hoursAgo(120) }), candidate('fresh', { publishedAt: hoursAgo(2) })]
    assert.equal(scoreCandidates(items, signals(), NOW, 36)[0].id, 'fresh')
    assert.equal(scoreCandidates(items, ANONYMOUS_SIGNALS, NOW, 36)[0].id, 'fresh')
  })

  it('every time it was already served to you it drops (0.7 per time)', () => {
    const ranked = scoreCandidates([candidate('seen', { seen: 1 }), candidate('new')], signals(), NOW, 36)
    assert.deepStrictEqual(
      ranked.map((item) => item.id),
      ['new', 'seen'],
    )
    assertClose(ranked[1].score / ranked[0].score, 0.7, 6)
  })

  it('deterministic tie-break: most recent, then id', () => {
    const same = { authorId: 'a', publishedAt: hoursAgo(5) }
    const ranked = scoreCandidates([candidate('aaa', same), candidate('ccc', same), candidate('bbb', same)], ANONYMOUS_SIGNALS, NOW, 36)
    assert.deepStrictEqual(
      ranked.map((item) => item.id),
      ['ccc', 'bbb', 'aaa'],
    )
  })

  it('an invalid date or a non-finite score never makes the order depend on the input order', () => {
    const items = [
      { id: 'bad-date', score: 0.5, publishedAt: new Date('not a date') },
      { id: 'old', score: 0.5, publishedAt: new Date(0) },
      { id: 'recent', score: 0.5, publishedAt: hoursAgo(1) },
      { id: 'nan-score', score: Number.NaN, publishedAt: hoursAgo(1) },
      { id: 'best', score: 0.9, publishedAt: new Date('also not a date') },
    ]
    for (const [a, b] of items.flatMap((x) => items.map((y) => [x, y] as const))) {
      assert.equal(Number.isNaN(compareScored(a, b)), false, `${a.id} vs ${b.id}`)
      assert.equal(Math.sign(compareScored(a, b)), -Math.sign(compareScored(b, a)) || 0, `${a.id} vs ${b.id}`)
    }
    const expected = ['best', 'recent', 'old', 'bad-date', 'nan-score']
    for (let shift = 0; shift < items.length; shift++) {
      const rotated = [...items.slice(shift), ...items.slice(0, shift)]
      assert.deepStrictEqual(
        [...rotated].sort(compareScored).map((item) => item.id),
        expected,
      )
      assert.deepStrictEqual(
        [...rotated].reverse().sort(compareScored).map((item) => item.id),
        expected,
      )
    }
  })

  it('the components are part of the response so it can be explained', () => {
    const [item] = scoreCandidates([candidate('x', { authorId: 'f' })], signals({ followed: new Set(['f']) }), NOW, 36)
    assert.deepStrictEqual(Object.keys(item.components).sort(), ['affinity', 'engagement', 'freshness', 'topic'])
    const { affinity: a, engagement: e, freshness: f, topic: t } = item.components
    assertClose(item.score, 0.4 * a + 0.25 * e + 0.25 * f + 0.1 * t, 9)
  })
})

describe('Para ti: diversity', () => {
  const rules = { maxSameAuthorRun: 1, window: 10, maxPerWindow: 3 }
  const byAuthor = (authors: string) => authors.split('').map((authorId, index) => ({ id: `${authorId}${index}`, authorId }))

  it('never two in a row by the same author while there are others', () => {
    const out = diversify(byAuthor('AAAAABBC'), rules)
    assert.equal(out.map((item) => item.authorId).join(''), 'ABABACAA')
  })

  it('at most 3 by the same author in every 10 consecutive posts (when there is an alternative)', () => {
    const out = diversify(byAuthor('AAAAAABCDEFGHIJK'), rules)
    const authors = out.map((item) => item.authorId)
    for (let start = 0; start + 10 <= authors.length; start++) {
      assert.ok(authors.slice(start, start + 10).filter((author) => author === 'A').length <= 3)
    }
    for (let i = 1; i < authors.length; i++) {
      assert.equal(authors[i] === 'A' && authors[i - 1] === 'A', false)
    }
  })

  it('reorders but never removes or duplicates, and keeps the order within each author', () => {
    const input = byAuthor('AAABBBCCAAAB')
    const out = diversify(input, rules)
    assert.deepStrictEqual(out.map((item) => item.id).sort(), input.map((item) => item.id).sort())
    const aOrder = out.filter((item) => item.authorId === 'A').map((item) => item.id)
    assert.deepStrictEqual(
      aOrder,
      input.filter((item) => item.authorId === 'A').map((item) => item.id),
    )
  })

  it('with N = 2 it allows two in a row, not three', () => {
    const out = diversify(byAuthor('AAAAB'), { maxSameAuthorRun: 2, window: 10, maxPerWindow: 10 })
    assert.equal(out.map((item) => item.authorId).join(''), 'AABAA')
  })

  it('topics: at most `maxPerTopic` of the same one in the window, after the author rules', () => {
    const items = ['jazz', 'jazz', 'jazz', 'jazz', 'golf', 'jazz'].map((topic, i) => ({ id: `${topic}${i}`, authorId: `a${i}`, topics: [topic], score: 1 - i / 100 }))
    const out = diversify(items, { ...rules, maxPerTopic: 2, topicFloor: 0.7 })
    assert.deepStrictEqual(
      out.map((item) => item.id),
      ['jazz0', 'jazz1', 'golf4', 'jazz2', 'jazz3', 'jazz5'],
    )
  })

  it('topics: a much worse post does not pass over a good one for the sake of variety', () => {
    const items = [
      { id: 'j0', authorId: 'a', topics: ['jazz'], score: 1 },
      { id: 'j1', authorId: 'b', topics: ['jazz'], score: 0.9 },
      { id: 'g2', authorId: 'c', topics: ['golf'], score: 0.62 },
    ]
    const order = (topicFloor: number) => diversify(items, { ...rules, maxPerTopic: 1, topicFloor }).map((item) => item.id)
    assert.deepStrictEqual(order(0.7), ['j0', 'j1', 'g2'])
    assert.deepStrictEqual(order(0.6), ['j0', 'g2', 'j1'])
  })

  it('topics: a post without a valid score never passes over a good one', () => {
    const items = [1, 0.99, 0.98, Number.NaN].map((score, i) => ({ id: `${i}`, authorId: `a${i}`, topics: [i === 3 ? 'golf' : 'jazz'], score }))
    assert.equal(diversify(items, { ...rules, maxPerTopic: 1, topicFloor: 0.7 }).map((item) => item.id).join(''), '0123')
  })

  it('topics: the cost stays bounded when everything is about the same topic', () => {
    let looked = 0
    const topics = ['jazz']
    const items = Array.from({ length: 3000 }, (_, i) => ({
      authorId: `a${i}`,
      score: 1 - i / 1e6,
      get topics() {
        looked++
        return topics
      },
    }))
    assert.equal(diversify(items, { ...rules, maxPerTopic: 4, topicFloor: 0.7 }).length, items.length)
    assert.ok(looked < items.length * (TOPIC_VARIETY_LOOKAHEAD + 5), `${looked} looks (without the bound, about ${items.length ** 2 / 2})`)
  })

  it('topics: the window slides (a topic is allowed again once its posts leave it)', () => {
    const items = 'JJJGGG'.split('').map((topic, i) => ({ authorId: `a${i}`, topics: [topic], score: 1 }))
    const out = diversify(items, { maxSameAuthorRun: 1, window: 2, maxPerWindow: 1, maxPerTopic: 1 })
    assert.equal(out.map((item) => item.topics[0]).join(''), 'JGJGJG')
  })

  it('empty list and a single author', () => {
    assert.deepStrictEqual(diversify([], rules), [])
    assert.deepStrictEqual(
      diversify(byAuthor('AAA'), rules).map((item) => item.id),
      ['A0', 'A1', 'A2'],
    )
  })
})
