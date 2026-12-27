import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { runPipeline } from '../src/core/run-pipeline.js'
import { INTEREST, INTEREST_DEFAULTS } from '../src/para-ti/config.js'
import {
  authorRatio,
  bounded,
  interestScores,
  learnInterests,
  tasteRatio,
  type ViewerFact,
  type ViewerHistory,
  type ViewerInteraction,
} from '../src/para-ti/interest.js'
import { anonymousQuery, type ParaTiCandidate, type ParaTiQuery, tagsOf } from '../src/para-ti/model.js'
import { interestRankingStages } from '../src/para-ti/stages.js'
import { assertClose } from './helpers.js'

const NOW = new Date('2026-12-27T12:00:00Z')
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)

/** `count` posts shown about `topic`, the first `liked` of them with a like. */
function seenAndLiked(topic: string, count: number, liked: number, extra: Partial<ViewerFact> = {}) {
  const shown = Array.from({ length: count }, (_, i): ViewerFact => ({
    postId: `${topic}-${i}`,
    authorId: `${topic}-author-${i}`,
    tags: tagsOf([topic], [], 'news'),
    at: hoursAgo(2),
    ...extra,
  }))
  return { shown, interactions: shown.slice(0, liked).map((fact): ViewerInteraction => ({ ...fact, kind: 'like' })) }
}

function history(...parts: Array<Partial<ViewerHistory>>): ViewerHistory {
  return {
    now: NOW,
    shown: parts.flatMap((part) => part.shown ?? []),
    interactions: parts.flatMap((part) => part.interactions ?? []),
    rejections: parts.flatMap((part) => part.rejections ?? []),
  }
}

function post(id: string, extra: Partial<ParaTiCandidate> = {}): ParaTiCandidate {
  const topics = extra.topics ?? []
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
    tags: tagsOf(topics, extra.genres, extra.section),
    ...extra,
  }
}

function viewer(extra: Partial<ParaTiQuery> = {}): ParaTiQuery {
  return { ...anonymousQuery(NOW), viewerId: 'viewer', personalised: true, ...extra }
}

async function rank(posts: ParaTiCandidate[], query: ParaTiQuery) {
  const result = await runPipeline({ sources: [{ name: 'memory', fetch: async () => posts }], ...interestRankingStages(INTEREST_DEFAULTS) }, query)
  return result.selected.map((item) => ({ id: item.candidate.id, score: item.score, reason: item.reason }))
}

const tags = (...topics: string[]) => tagsOf(topics, [], 'news')

describe('interest model: what is learned', () => {
  it('measures the rate and not the amount: 4 likes out of 6 beat 10 out of 100', () => {
    const interests = learnInterests(history(seenAndLiked('golf', 100, 10), seenAndLiked('jazz', 6, 4)))
    assert.ok(tasteRatio(tags('jazz'), interests) > 1)
    assert.ok(tasteRatio(tags('golf'), interests) < tasteRatio(tags('jazz'), interests))
  })

  it('the section does not hide the topic: inside one section, jazz > no topic > golf', () => {
    const interests = learnInterests(history(seenAndLiked('jazz', 40, 30), seenAndLiked('golf', 40, 0)))
    const [jazz, none, golf] = [tags('jazz'), tags(), tags('golf')].map((value) => tasteRatio(value, interests))
    assert.ok(jazz > none && none > golf, `${jazz} > ${none} > ${golf}`)
  })

  it('a topic never shown counts like its section', () => {
    const interests = learnInterests(history(seenAndLiked('jazz', 40, 30)))
    assertClose(tasteRatio(tags('chess'), interests), tasteRatio(tags(), interests), 9)
  })

  it('without history everything is worth 1', () => {
    const interests = learnInterests(history())
    assert.equal(interests.usualRate, INTEREST.usualRate)
    assertClose(tasteRatio(tags('jazz'), interests), 1, 9)
    assert.equal(authorRatio('anybody', interests), 1)
  })

  it('one like is a hint, not a taste: more evidence of the same rate weighs more', () => {
    // Enough history of other things for the usual rate to stay put.
    const others = seenAndLiked('other', 1000, 100)
    const ratio = (count: number) => tasteRatio(tags('jazz'), learnInterests(history(others, seenAndLiked('jazz', count, count))))
    assert.ok(ratio(1) < ratio(5) && ratio(5) < ratio(20))
    assert.ok(ratio(1) < 2)
  })

  it('tagging a post with everything does not make it match', () => {
    const topics = ['a', 'b', 'c', 'd', 'e', 'f']
    const interests = learnInterests(history(seenAndLiked('jazz', 20, 15), ...topics.map((topic) => seenAndLiked(topic, 20, 1))))
    assert.ok(tasteRatio(tags('jazz'), interests) > 2 * tasteRatio(tags('jazz', ...topics), interests))
  })

  it('the author only gets the credit their topics do not explain', () => {
    const jazz = seenAndLiked('jazz', 60, 45)
    const golf = seenAndLiked('golf', 60, 3)
    const byStar = seenAndLiked('golf', 10, 8, { authorId: 'star' })
    byStar.shown.forEach((fact, i) => (fact.postId = `star-${i}`))
    byStar.interactions = byStar.shown.slice(0, 8).map((fact): ViewerInteraction => ({ ...fact, kind: 'like' }))
    const oneJazz = jazz.shown[0].authorId
    const interests = learnInterests(history(jazz, golf, byStar))
    assert.ok(authorRatio('star', interests) > 1.5)
    assert.ok(authorRatio(oneJazz, interests) < authorRatio('star', interests))
  })

  it('old facts fade: what you liked a year ago weighs less than what you like now', () => {
    const interests = learnInterests(history(seenAndLiked('old', 20, 15, { at: hoursAgo(365 * 24) }), seenAndLiked('new', 20, 15), seenAndLiked('rest', 60, 3)))
    assert.ok(tasteRatio(tags('new'), interests) > 1.5 * tasteRatio(tags('old'), interests))
  })

  it('"Not interested" lowers the topic and the author, and only them', () => {
    const base = [seenAndLiked('golf', 10, 2), seenAndLiked('jazz', 10, 2)]
    const rejections = base[0].shown.slice(5, 8).map((fact) => ({ ...fact, authorId: 'pest' }))
    const before = learnInterests(history(...base))
    const after = learnInterests(history(...base, { rejections }))
    assert.ok(tasteRatio(tags('golf'), after) < tasteRatio(tags('golf'), before))
    assert.ok(tasteRatio(tags('jazz'), after) >= tasteRatio(tags('jazz'), before))
    assert.ok(authorRatio('pest', after) < 1)
  })

  it('the same reaction to the same post counts once, and a post found elsewhere counts as shown', () => {
    const fact: ViewerInteraction = { kind: 'comment', postId: 'p', authorId: 'a', tags: tags('jazz'), at: hoursAgo(1) }
    const once = learnInterests(history({ interactions: [fact] }))
    assert.deepStrictEqual(learnInterests(history({ interactions: [{ ...fact, at: hoursAgo(9) }, fact, fact] })), once)
    assertClose(once.tags.get('jazz')?.shown ?? 0, 1, 2)
  })

  it('invalid dates are ignored, future ones weigh 1, and the order of the input does not matter', () => {
    const { shown, interactions } = seenAndLiked('jazz', 30, 11)
    shown.forEach((fact, i) => (fact.at = hoursAgo(i * 7)))
    const good = learnInterests(history({ shown, interactions }))
    const bad = { ...shown[0], at: new Date('garbage') }
    assert.deepStrictEqual(learnInterests(history({ shown: [bad, ...shown], interactions: [{ ...bad, kind: 'like' }, ...interactions] })), good)
    assert.deepStrictEqual(learnInterests(history({ shown: [...shown].reverse(), interactions: [...interactions].reverse() })).usualRate, good.usualRate)
    const future = learnInterests(history({ shown: [{ ...shown[0], at: hoursAgo(-48) }] }))
    assert.equal(future.tags.get('jazz')?.shown, 1)
  })
})

describe('interest model: score', () => {
  const lover = viewer({ interests: learnInterests(history(seenAndLiked('jazz', 40, 30), seenAndLiked('golf', 40, 1))) })

  it('the case that the weighted sum gets wrong: jazz before golf in a feed of one section', async () => {
    const ranked = await rank([post('golf', { topics: ['golf'], section: 'news' }), post('none', { section: 'news' }), post('jazz', { topics: ['jazz'], section: 'news' })], lover)
    assert.deepStrictEqual(
      ranked.map((item) => item.id),
      ['jazz', 'none', 'golf'],
    )
    assert.deepStrictEqual(ranked[0].reason, { code: 'topic', topic: 'jazz', topicKind: 'topic' })
  })

  it('bounded: keeps 1, never reaches the limit and keeps the order', () => {
    assertClose(bounded(1, 6), 1, 12)
    assert.equal(bounded(0, 6), 0)
    assert.ok(bounded(1e9, 6) <= 6)
    assert.ok(bounded(2, 6) < bounded(3, 6))
  })

  it('bought likes cannot more than double a post', () => {
    const [bought, plain] = interestScores([post('bought', { views: 500, likes: 500, comments: 500 }), post('plain'), post('rest', { views: 900, likes: 9 })], viewer(), NOW, 36)
    assert.ok(bought.score > plain.score)
    assert.ok(bought.score <= INTEREST.qualityLimit * plain.score)
  })

  it('subscribed > followed > stranger, all else equal; freshness keeps its half-life', () => {
    const query = viewer({ followed: new Set(['f']), subscribed: new Set(['s']) })
    const [s, f, x, old] = interestScores(
      [post('1', { authorId: 's' }), post('2', { authorId: 'f' }), post('3'), post('4', { publishedAt: hoursAgo(5 + 36) })],
      query,
      NOW,
      36,
    )
    assertClose(s.score / x.score, INTEREST.subscribed, 9)
    assertClose(f.score / x.score, INTEREST.followed, 9)
    assertClose(old.score / x.score, Math.pow(0.5, INTEREST.freshnessWeight), 9)
  })

  it('"See less of @author" takes away the relation and lowers the post; already seen lowers it 0.7 per time', () => {
    const posts = [post('1', { authorId: 'f' }), post('2'), post('3', { seen: 1 })]
    const [f, x, seen] = interestScores(posts, viewer({ followed: new Set(['f']), seeLessAuthors: new Map([['f', 1]]) }), NOW, 36)
    assertClose(f.score / x.score, 0.5, 9)
    assertClose(seen.score / x.score, 0.7, 9)
  })

  it('odd data gives finite scores', () => {
    const odd = post('odd', { likes: Number.NaN, views: -3, seen: Number.NaN })
    const query = viewer({ seeLessAuthors: new Map([[odd.authorId, Number.NaN]]), interests: lover.interests })
    assert.ok(Number.isFinite(interestScores([odd], query, NOW, 36)[0].score))
    assert.deepStrictEqual(interestScores([], query, NOW, 36), [])
  })

  it('anonymous: only quality and freshness, and only `popular` or `recent`', async () => {
    const posts = [post('new', { publishedAt: hoursAgo(1) }), post('good', { views: 1000, likes: 300 }), post('ignored', { views: 1000, topics: ['jazz'], publishedAt: hoursAgo(90) })]
    const ranked = await rank(posts, { ...anonymousQuery(NOW), interests: lover.interests })
    assert.deepStrictEqual(
      ranked.map((item) => [item.id, item.reason?.code]),
      [
        ['good', 'popular'],
        ['new', 'recent'],
        ['ignored', 'popular'],
      ],
    )
  })

  it('does not depend on the order of the candidates', async () => {
    const posts = Array.from({ length: 80 }, (_, i) =>
      post(`p${i}`, { authorId: `a${i % 9}`, topics: [['jazz', 'golf', 'chess'][i % 3]], views: i * 7, likes: i % 11, publishedAt: hoursAgo(i % 30) }),
    )
    const reference = await rank(posts, lover)
    assert.deepStrictEqual(await rank([...posts].reverse(), lover), reference)
    assert.equal(reference.length, posts.length)
  })

  it('reasons: relation first; the section when no topic stands out; the author when they do', async () => {
    const shown = Array.from({ length: 60 }, (_, i): ViewerFact => ({ postId: `m${i}`, authorId: i < 20 ? 'star' : `x${i}`, tags: [i < 40 ? 'section:music' : 'section:news'], at: hoursAgo(3) }))
    const interests = learnInterests(history({ shown, interactions: shown.filter((_, i) => i < 20 || (i < 40 && i % 2 === 0)).map((fact) => ({ ...fact, kind: 'like' })) }))
    const ranked = await rank(
      [post('1', { section: 'music' }), post('2', { authorId: 'star', section: 'news' }), post('3', { authorId: 'friend', section: 'music' })],
      viewer({ interests, followed: new Set(['friend']) }),
    )
    const reasons = new Map(ranked.map((item) => [item.id, item.reason]))
    assert.deepStrictEqual(reasons.get('1'), { code: 'topic', topic: 'music', topicKind: 'section' })
    assert.deepStrictEqual(reasons.get('2'), { code: 'author_affinity' })
    assert.deepStrictEqual(reasons.get('3'), { code: 'follows' })
  })
})
