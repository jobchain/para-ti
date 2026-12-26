import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { runPipeline } from '../src/core/run-pipeline.js'
import { PARA_TI_DEFAULTS } from '../src/para-ti/config.js'
import { compareRepresentatives, type ContentCandidate, contentKeyOf, oneContentOnceFilter } from '../src/para-ti/content.js'
import { anonymousQuery, type ParaTiQuery, tagsOf } from '../src/para-ti/model.js'
import { paraTiRankingStages } from '../src/para-ti/stages.js'

const NOW = new Date('2026-12-20T12:00:00Z')
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3600_000)

function candidate(id: string, fields: Partial<ContentCandidate> = {}): ContentCandidate {
  const topics = fields.topics ?? []
  return {
    id,
    authorId: `author-${id}`,
    publishedAt: hoursAgo(5),
    likes: 0,
    comments: 0,
    saves: 0,
    tips: 0,
    views: 0,
    seen: 0,
    topics,
    genres: [],
    tags: tagsOf(topics, [], undefined),
    ...fields,
  }
}

/** A copy of `original` reposted by `authorId`; copies keep the original's date unless told otherwise. */
function copy(id: string, original: ContentCandidate, authorId: string, fields: Partial<ContentCandidate> = {}): ContentCandidate {
  return candidate(id, { publishedAt: original.publishedAt, ...fields, authorId, contentId: original.id })
}

function personal(fields: Partial<ParaTiQuery> = {}): ParaTiQuery {
  return { ...anonymousQuery(NOW), viewerId: 'viewer-1', personalised: true, ...fields }
}

const filter = oneContentOnceFilter(PARA_TI_DEFAULTS.maxSeen)
const run = (query: ParaTiQuery, candidates: readonly ContentCandidate[]) => filter.filter(query, candidates) as ContentCandidate[]
const ids = (candidates: readonly ContentCandidate[]) => candidates.map((item) => item.id)

/** Every ordering of `items` (small arrays only). */
function permutations<T>(items: readonly T[]): T[][] {
  if (items.length <= 1) return [[...items]]
  return items.flatMap((item, index) => permutations([...items.slice(0, index), ...items.slice(index + 1)]).map((rest) => [item, ...rest]))
}

describe('contentKeyOf', () => {
  it('a copy is keyed by the content it copies; anything else by its own id', () => {
    assert.strictEqual(contentKeyOf({ id: 'r1', contentId: 'o1' }), 'o1')
    assert.strictEqual(contentKeyOf({ id: 'o1' }), 'o1')
    assert.strictEqual(contentKeyOf({ id: 'o1', contentId: 'o1' }), 'o1')
  })
})

describe('compareRepresentatives', () => {
  const original = candidate('o', { authorId: 'olga' })

  it('in your network first, then the original, then the most recent, then the greater id', () => {
    const query = personal({ followed: new Set(['fred']) })
    // 1. In your network beats being the original.
    assert.ok(compareRepresentatives(query, copy('r', original, 'fred'), original) < 0)
    // 2. Neither in your network: the original beats a copy, even an older original against a newer copy.
    assert.ok(compareRepresentatives(query, original, copy('r', original, 'zoe', { publishedAt: hoursAgo(1) })) < 0)
    // 3. Two copies: the most recent first.
    assert.ok(compareRepresentatives(query, copy('a', original, 'zoe', { publishedAt: hoursAgo(1) }), copy('b', original, 'zoe')) < 0)
    // 4. Same date: the greater id first.
    assert.ok(compareRepresentatives(query, copy('b', original, 'zoe'), copy('a', original, 'zoe')) < 0)
    assert.strictEqual(compareRepresentatives(query, original, original), 0)
  })

  it('a subscription counts as being in your network', () => {
    const query = personal({ subscribed: new Set(['sam']) })
    assert.ok(compareRepresentatives(query, copy('r', original, 'sam'), original) < 0)
  })

  it('your network only counts on a personalised query', () => {
    const query = { ...personal({ followed: new Set(['fred']), subscribed: new Set(['sam']) }), personalised: false }
    assert.ok(compareRepresentatives(query, original, copy('r', original, 'fred')) < 0)
    assert.ok(compareRepresentatives(query, original, copy('r', original, 'sam')) < 0)
    assert.deepStrictEqual(ids(run(query, [copy('r', original, 'fred'), original])), ['o'])
  })

  it('is antisymmetric and an invalid date counts as the epoch (never NaN)', () => {
    const query = personal()
    const broken = copy('x', original, 'zoe', { publishedAt: new Date(Number.NaN) })
    const fine = copy('y', original, 'zoe')
    const forward = compareRepresentatives(query, broken, fine)
    const backward = compareRepresentatives(query, fine, broken)
    assert.ok(forward > 0 && backward < 0, `${forward} / ${backward}`)
    assert.ok(Number.isFinite(compareRepresentatives(query, broken, copy('z', original, 'zoe', { publishedAt: new Date(Number.NaN) }))))
  })
})

describe('oneContentOnceFilter', () => {
  const original = candidate('o', { authorId: 'olga' })

  it('the original and three copies ⇒ only the original, when nobody in your network reposted it', () => {
    const kept = run(personal(), [copy('r1', original, 'ann'), original, copy('r2', original, 'bob'), copy('r3', original, 'cid')])
    assert.deepStrictEqual(ids(kept), ['o'])
  })

  it('you follow the original author ⇒ the original, even if you also follow someone who reposted it', () => {
    const kept = run(personal({ followed: new Set(['olga', 'fred']) }), [copy('r1', original, 'fred'), original])
    assert.deepStrictEqual(ids(kept), ['o'])
  })

  it('you follow someone who reposted it, not the author ⇒ that copy', () => {
    const kept = run(personal({ followed: new Set(['fred']) }), [original, copy('r1', original, 'ann'), copy('r2', original, 'fred')])
    assert.deepStrictEqual(ids(kept), ['r2'])
  })

  it('several copies from your network ⇒ the most recent; same date ⇒ the greater id', () => {
    const query = personal({ followed: new Set(['fred', 'gus']) })
    assert.deepStrictEqual(ids(run(query, [copy('r1', original, 'fred'), copy('r2', original, 'gus', { publishedAt: hoursAgo(10) })])), ['r1'])
    assert.deepStrictEqual(ids(run(query, [copy('r9', original, 'fred'), copy('r10', original, 'gus')])), ['r9'])
  })

  it('without the original among the candidates and nobody in your network ⇒ the most recent copy (anonymous too)', () => {
    const copies = [copy('r1', original, 'ann'), copy('r2', original, 'bob', { publishedAt: hoursAgo(1) })]
    assert.deepStrictEqual(ids(run(personal(), copies)), ['r2'])
    assert.deepStrictEqual(ids(run(anonymousQuery(NOW), copies)), ['r2'])
  })

  it('deterministic: the same one is chosen whatever the arrival order, and it stays where it was', () => {
    const query = personal({ followed: new Set(['fred', 'gus']) })
    const other = candidate('p')
    const group = [original, copy('r1', original, 'fred'), copy('r2', original, 'gus'), copy('r3', original, 'ann', { publishedAt: hoursAgo(1) })]
    for (const order of permutations([...group, other])) {
      const kept = run(query, order)
      // r2 and r1 are both from your network with the same date: the greater id wins.
      assert.deepStrictEqual(new Set(ids(kept)), new Set(['r2', 'p']), ids(order).join(','))
      assert.deepStrictEqual(ids(kept), ids(order).filter((id) => id === 'r2' || id === 'p'))
    }
  })

  it('"already seen" counts per content: maxSeen or more across every copy ⇒ the whole group goes', () => {
    const group = [{ ...original, seen: 1 }, copy('r1', original, 'ann', { seen: 1 }), copy('r2', original, 'bob', { seen: 1 })]
    assert.deepStrictEqual(ids(run(personal(), group)), [])
    assert.deepStrictEqual(ids(run(personal(), group.slice(0, 2))), ['o'])
  })

  it('"Not interested" on any copy removes the content, only with signals on', () => {
    const group = [original, copy('r1', original, 'ann', { notInterested: true })]
    assert.deepStrictEqual(ids(run(personal({ signals: true }), group)), [])
    assert.deepStrictEqual(ids(run(personal({ signals: false }), group)), ['o'])
  })

  it('without copies nothing changes: the same objects, in the same order (seen and "Not interested" are left to their filters)', () => {
    const candidates = [candidate('a', { seen: 5 }), candidate('b', { notInterested: true }), candidate('c')]
    const kept = run(personal({ signals: true }), candidates)
    assert.strictEqual(kept.length, 3)
    kept.forEach((item, index) => assert.strictEqual(item, candidates[index]))
  })

  it('the same post from two sources (same id, two objects) is not a copy: without copies, nothing changes', () => {
    const fromOne = candidate('a', { seen: 2 })
    const fromTwo = candidate('a', { seen: 2 })
    // Only `seen` would keep both (2 < 3): so does this filter.
    const kept = run(personal(), [fromOne, fromTwo])
    assert.strictEqual(kept.length, 2)
    assert.strictEqual(kept[0], fromOne)
    assert.strictEqual(kept[1], fromTwo)
    const same = candidate('b', { seen: 2 })
    assert.deepStrictEqual(run(personal(), [same, same]), [same, same])
  })

  it('a post listed twice plus a copy: "already seen" counts the post once, and one candidate stays', () => {
    const first = { ...original, seen: 2 }
    const second = { ...original, seen: 2 }
    const repost = copy('r1', original, 'ann', { seen: 0 })
    // 2 (highest of "o") + 0 ("r1") = 2 < 3: it stays (summing every object would give 4 and drop it).
    assert.deepStrictEqual(run(personal(), [first, repost, second]), [first])
    // The highest `seen` of each id counts: 2 (o) + 1 (r1) = 3 ⇒ the whole group goes.
    assert.deepStrictEqual(run(personal(), [first, copy('r1', original, 'ann', { seen: 1 }), { ...original, seen: 0 }]), [])
  })

  it('duplicates in any order: the same id is chosen, and of that id the first object to arrive, kept once', () => {
    const query = personal({ followed: new Set(['fred']) })
    const repostA = copy('r1', original, 'fred', { seen: 1 })
    const repostB = copy('r1', original, 'fred', { seen: 0 })
    const items = [original, repostA, repostB, original]
    for (const order of permutations(items)) {
      const kept = run(query, order)
      assert.strictEqual(kept.length, 1, ids(order).join(','))
      assert.strictEqual(kept[0], order.find((item) => item.id === 'r1'))
    }
  })

  it('an empty contentId means "no copy": empty ones are not grouped together', () => {
    const kept = run(personal(), [candidate('a', { contentId: '' }), candidate('b', { contentId: '' })])
    assert.deepStrictEqual(ids(kept), ['a', 'b'])
    assert.strictEqual(contentKeyOf({ id: 'a', contentId: '' }), 'a')
    // And it counts as the original against a real copy.
    const repost = copy('r1', candidate('a'), 'ann')
    assert.deepStrictEqual(ids(run(personal(), [repost, candidate('a', { contentId: '' })])), ['a'])
  })

  it('the one that stays keeps its own `seen` (a filter does not change candidates)', () => {
    const repost = copy('r1', original, 'ann', { seen: 1 })
    const kept = run(personal(), [{ ...original, seen: 1 }, repost])
    assert.strictEqual(kept.length, 1)
    assert.strictEqual(kept[0].seen, 1)
  })

  it('in a pipeline: it keeps the filter contract and, without copies, the ranking is exactly the same', async () => {
    const query = personal({ followed: new Set(['author-b']) })
    const posts = [
      candidate('a', { views: 100, likes: 20 }),
      candidate('b', { publishedAt: hoursAgo(30) }),
      candidate('c', { seen: 3 }),
      candidate('d', { publishedAt: hoursAgo(2), topics: ['jazz'] }),
    ]
    const stages = paraTiRankingStages<ParaTiQuery, ContentCandidate>(PARA_TI_DEFAULTS)
    const source = { name: 'memory', fetch: async () => posts }
    const without = await runPipeline({ sources: [source], ...stages }, query)
    const withIt = await runPipeline({ sources: [source], ...stages, filters: [filter, ...stages.filters] }, query)
    assert.deepStrictEqual(
      withIt.selected.map((item) => [item.candidate.id, item.score, item.reason]),
      without.selected.map((item) => [item.candidate.id, item.score, item.reason]),
    )
    assert.deepStrictEqual(
      withIt.stages.filter((stage) => stage.kind === 'filter').map((stage) => [stage.name, stage.status]),
      [
        ['one-content-once', 'ok'],
        ['seen', 'ok'],
        ['not-interested', 'disabled'],
      ],
    )

    const withCopies = await runPipeline(
      { sources: [{ name: 'memory', fetch: async () => [...posts, copy('a-copy', posts[0], 'author-b')] }], ...stages, filters: [filter, ...stages.filters] },
      query,
    )
    const selected = withCopies.selected.map((item) => item.candidate.id)
    assert.ok(selected.includes('a-copy') && !selected.includes('a'), selected.join(','))
    assert.deepStrictEqual(withCopies.selected.find((item) => item.candidate.id === 'a-copy')?.reason, { code: 'follows' })
  })
})
