import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { runPipeline } from '../src/core/run-pipeline.js'
import { INTEREST, INTEREST_DEFAULTS, PARA_TI_DEFAULTS } from '../src/para-ti/config.js'
import {
  authorRatio,
  bounded,
  interestScores,
  learnInterests,
  tasteRatio,
  type ViewerFact,
  type ViewerHistory,
  type ViewerInteraction,
  type ViewerLook,
} from '../src/para-ti/interest.js'
import { anonymousQuery, type ParaTiCandidate, type ParaTiQuery, tagsOf } from '../src/para-ti/model.js'
import { interestRankingStages, paraTiRankingStages } from '../src/para-ti/stages.js'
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
    ...(parts.some((part) => part.looks !== undefined) && { looks: parts.flatMap((part) => part.looks ?? []) }),
  }
}

/** `count` posts shown about `topic` and looked at for `seconds` each. */
function seenAndWatched(topic: string, count: number, seconds: number, extra: Partial<ViewerLook> = {}) {
  const { shown } = seenAndLiked(topic, count, 0)
  return { shown, looks: shown.map((fact): ViewerLook => ({ ...fact, seconds, ...extra })) }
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

describe('interest model: careful with its input', () => {
  const jazz = seenAndLiked('jazz', 20, 10)

  it('invented tags change nothing: neither the match nor the rejection', () => {
    const interests = learnInterests(history(jazz, seenAndLiked('golf', 20, 0)))
    for (const topic of ['jazz', 'golf']) {
      assertClose(tasteRatio(tags(topic, 'made-up-1', 'made-up-2', 'made-up-3'), interests), tasteRatio(tags(topic), interests), 12)
    }
  })

  it('an unknown kind of interaction is ignored', () => {
    const strange = { ...jazz.shown[0], kind: 'share' } as unknown as ViewerInteraction
    assert.deepStrictEqual(learnInterests(history(jazz, { interactions: [strange] })), learnInterests(history(jazz)))
  })

  it('the order of the input does not matter even with ties of date and post', () => {
    const at = hoursAgo(3.7)
    const kinds = ['like', 'comment', 'save', 'tip'] as const
    const interactions = Array.from({ length: 40 }, (_, i): ViewerInteraction => ({ kind: kinds[i % 4], postId: `p${i % 5}`, authorId: 'a', tags: [`t${i % 3}`], at }))
    const reference = learnInterests(history({ interactions }))
    const reversed = learnInterests(history({ interactions: [...interactions].reverse() }))
    assert.equal(reversed.usualRate, reference.usualRate)
    for (const [tag, value] of reference.tags) assert.deepStrictEqual(reversed.tags.get(tag), value)
  })

  it('no personal reason when the personal part, as a whole, lowers the post', async () => {
    const shown = Array.from({ length: 60 }, (_, i): ViewerFact => ({ postId: `g${i}`, authorId: i < 20 ? 'golfer' : `x${i}`, tags: ['golf'], at: hoursAgo(2) }))
    const interests = learnInterests(history({ shown, interactions: shown.slice(0, 3).map((fact) => ({ ...fact, kind: 'like' })) }, seenAndLiked('jazz', 60, 50)))
    assert.ok(authorRatio('golfer', interests) > INTEREST.reasonFrom && tasteRatio(['golf'], interests) < 0.5)
    const [item] = await rank([post('1', { authorId: 'golfer', topics: ['golf'] })], viewer({ interests }))
    assert.deepStrictEqual(item.reason, { code: 'recent' })
  })

  it('the reason never names a topic they did not react to, nor one that did worse than its section', async () => {
    const music = Array.from({ length: 60 }, (_, i): ViewerFact => ({ postId: `m${i}`, authorId: `x${i}`, tags: tagsOf(i < 20 ? ['ska'] : [], [], 'music'), at: hoursAgo(3) }))
    const interests = learnInterests(history({ shown: music, interactions: music.filter((_, i) => (i < 20 ? i < 5 : true)).map((fact) => ({ ...fact, kind: 'like' })) }, seenAndLiked('other', 200, 5)))
    for (const topic of ['ska', 'chess']) {
      const [item] = await rank([post('1', { topics: [topic], section: 'music' })], viewer({ interests }))
      assert.notEqual(item.reason?.topic, topic)
    }
  })
})

describe('interest model: people who react little', () => {
  const sections = ['a', 'b', 'c', 'd', 'e']
  const looked = (count: number, liked: number) => {
    const shown = Array.from({ length: count }, (_, i): ViewerFact => ({ postId: `p${i}`, authorId: i % 6 === 0 ? 'paid' : `x${i % 50}`, tags: tagsOf([`t${i % 20}`], [], sections[i % 5]), at: hoursAgo(i / 10) }))
    return history({ shown, interactions: shown.filter((_, i) => i % 6 !== 0).slice(0, liked).map((fact): ViewerInteraction => ({ ...fact, kind: 'like' })) })
  }

  it('who only looks keeps getting the authors they are subscribed to', async () => {
    for (const count of [10, 100, 600, 3000]) {
      for (const liked of [0, 3]) {
        const query = viewer({ interests: learnInterests(looked(count, liked)), subscribed: new Set(['paid']) })
        const others = Array.from({ length: 30 }, (_, i) => post(`o${i}`, { topics: [`t${i % 20}`], section: sections[i % 5] }))
        const [first] = await rank([...others, post('mine', { authorId: 'paid', topics: ['t0'], section: 'a' })], query)
        assert.equal(first.id, 'mine', `${count} shown, ${liked} liked`)
      }
    }
  })

  it('what was learned never lowers an author they pay for, by author or by topic, until they ask to see less', () => {
    const paid = { authorId: 'paid', topics: ['chess'] }
    for (const count of [10, 50, 200]) {
      const silent = seenAndLiked('chess', count, 0, { authorId: 'paid' })
      const interests = learnInterests(history(silent, seenAndLiked('jazz', 90, 30), { rejections: silent.shown.slice(0, 5) }))
      const ratio = (options: Partial<ParaTiQuery>) => {
        const [mine, stranger] = interestScores([post('1', paid), post('2')], viewer({ interests, ...options }), NOW, 36)
        return mine.score / stranger.score
      }
      const subscribed = new Set(['paid'])
      assertClose(ratio({ subscribed }), INTEREST.subscribed, 9)
      assert.ok(ratio({}) < 1, 'somebody who does not pay for them does get less')
      const strengths = [0, 0.1, 0.25, 0.5, 0.75, 1].map((strength) => ratio({ subscribed, seeLessAuthors: new Map([['paid', strength]]) }))
      for (let i = 1; i < strengths.length; i++) assert.ok(strengths[i] < strengths[i - 1], strengths.join(' '))
      assertClose(strengths[5], ratio({ seeLessAuthors: new Map([['paid', 1]]) }), 9)
    }
    // What they do like still raises it.
    const fan = learnInterests(history(seenAndLiked('chess', 40, 30, { authorId: 'paid' }), seenAndLiked('golf', 40, 1)))
    const [loved, plain] = interestScores([post('1', paid), post('2')], viewer({ interests: fan, subscribed: new Set(['paid']) }), NOW, 36)
    assert.ok(loved.score > 1.5 * INTEREST.subscribed * plain.score)
  })

  it('between two authors they pay for, the one they react to more goes first, whatever each one writes about', () => {
    const of = (authorId: string, topic: string, count: number, liked: number) => {
      const own = <F extends ViewerFact>(fact: F): F => ({ ...fact, authorId, postId: `${authorId}-${fact.postId}` })
      const { shown, interactions } = seenAndLiked(topic, count, liked)
      return { shown: shown.map(own), interactions: interactions.map(own) }
    }
    const interests = learnInterests(
      history(of('g', 'golf', 150, 3), of('below usual', 'golf', 80, 6), of('n', 'news', 200, 24), of('above usual', 'news', 80, 16)),
    )
    assert.ok(authorRatio('below usual', interests) > 1.5, 'better than expected from golf, and still below usual')
    const posts = [post('1', { authorId: 'below usual', topics: ['golf'] }), post('2', { authorId: 'above usual', topics: ['news'] }), post('3', { authorId: 'unknown' })]
    const [below, above, unknown] = interestScores(posts, viewer({ interests, subscribed: new Set(posts.map((item) => item.authorId)) }), NOW, 36)
    assert.ok(above.score > unknown.score)
    assertClose(below.score, unknown.score, 9)
  })

  it('"Not interested" teaches to who never reacts and to who reacts a lot', () => {
    const after = (count: number, liked: number, times: number) => {
      const base = looked(count, liked)
      const rejections = base.shown.filter((fact) => fact.tags.includes('t7')).slice(0, times)
      assert.equal(rejections.length, times)
      const taste = (value: ViewerHistory) => tasteRatio(tagsOf(['t7'], [], 'c'), learnInterests(value))
      return taste({ ...base, rejections }) / taste(base)
    }
    for (const liked of [0, 9, 90]) {
      assert.ok(after(600, liked, 1) < 0.9, `${liked} likes, once: ${after(600, liked, 1)}`)
      assert.ok(after(600, liked, 5) < 0.65, `${liked} likes, 5 times: ${after(600, liked, 5)}`)
    }
  })

  it('one single like weighs about as much as a subscription at most, however rare likes are', () => {
    for (const [count, section] of [0, 100, 1000, 5000].flatMap((n) => ['a', 'never seen'].map((name) => [n, name] as const))) {
      const one: ViewerFact = { postId: 'one', authorId: 'new', tags: tagsOf(['chess'], [], section), at: hoursAgo(1) }
      const base = looked(count, 0)
      const interests = learnInterests({ ...base, shown: [...base.shown, one], interactions: [{ ...one, kind: 'like' }] })
      const [liked, plain] = interestScores([post('1', { authorId: 'new', topics: ['chess'], section }), post('2')], viewer({ interests }), NOW, 36)
      assert.ok(liked.score > plain.score && liked.score < 1.1 * INTEREST.subscribed * plain.score, `${count}: ${liked.score / plain.score}`)
    }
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

  it('bounded: keeps 1, stays between 1/limit and the limit, and keeps the order', () => {
    assert.equal(bounded(1, 6), 1)
    assertClose(bounded(0, 6), 1 / 6, 9)
    assertClose(bounded(1e9, 6), 6, 3)
    assertClose(bounded(1.05, 6), 1.05, 3)
    assertClose(bounded(3, 6) * bounded(1 / 3, 6), 1, 9)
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

  it('inflating the views of a rival cannot sink them: quality never divides by more than its limit', () => {
    const [victim, plain] = interestScores([post('victim', { views: 1_000_000, likes: 15 }), post('plain'), post('rest', { views: 900, likes: 90 })], viewer(), NOW, 36)
    assert.ok(victim.score >= plain.score / INTEREST.qualityLimit - 1e-9)
  })

  it('"See less of @author" never raises an author, whatever was known about them', () => {
    const shown = seenAndLiked('golf', 30, 0, { authorId: 'pest' }).shown
    for (const interests of [learnInterests(history({ shown, rejections: shown.slice(0, 3) }, seenAndLiked('jazz', 30, 10))), lover.interests]) {
      for (const followed of [new Set<string>(), new Set(['pest'])]) {
        const scores = [0, 0.1, 0.25, 0.5, 0.75, 1].map((strength) => {
          const query = viewer({ interests, followed, seeLessAuthors: new Map([['pest', strength]]) })
          return interestScores([post('1', { authorId: 'pest', topics: ['golf'] })], query, NOW, 36)[0].score
        })
        for (let i = 1; i < scores.length; i++) assert.ok(scores[i] < scores[i - 1], scores.join(' '))
      }
    }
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
        ['ignored', 'recent'], // Old and ignored: saying it is popular would be false.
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
      [post('1', { section: 'music' }), post('2', { authorId: 'star' }), post('3', { authorId: 'friend', section: 'music' })],
      viewer({ interests, followed: new Set(['friend']) }),
    )
    const reasons = new Map(ranked.map((item) => [item.id, item.reason]))
    assert.deepStrictEqual(reasons.get('1'), { code: 'topic', topic: 'music', topicKind: 'section' })
    assert.deepStrictEqual(reasons.get('2'), { code: 'author_affinity' })
    assert.deepStrictEqual(reasons.get('3'), { code: 'follows' })
  })
})

describe('the weighted sum does not change', () => {
  it('candidates without topics or genres (plain JavaScript callers) are still ranked', async () => {
    const loose = [post('1'), post('2')].map(({ genres: _genres, topics: _topics, ...rest }) => rest as ParaTiCandidate)
    const query = anonymousQuery(NOW)
    for (const stages of [paraTiRankingStages(PARA_TI_DEFAULTS), interestRankingStages(INTEREST_DEFAULTS)]) {
      const result = await runPipeline({ sources: [{ name: 'memory', fetch: async () => loose }], ...stages }, query)
      assert.equal(result.selected.length, 2)
    }
  })
})

describe('interest model: time spent', () => {
  const tasteOf = (topic: string, learned: ReturnType<typeof learnInterests>) => tasteRatio(tagsOf([topic], [], 'news'), learned)

  it('without looks, or with none that is valid, it learns exactly the same as before', () => {
    const base = history(seenAndLiked('golf', 12, 4), seenAndLiked('chess', 9, 1), { rejections: seenAndLiked('chess', 2, 0).shown })
    const before = learnInterests(base)
    const [fact] = base.shown
    const ancient = new Date(-8.64e15)
    assert.deepStrictEqual(learnInterests({ ...base, looks: [] }), before)
    const invalid = [Number.NaN, 0, -3, Number.POSITIVE_INFINITY].map((seconds) => ({ ...fact, seconds }))
    assert.deepStrictEqual(learnInterests({ ...base, looks: [...invalid, { ...fact, seconds: 9, at: new Date(Number.NaN) }] }), before)
    assert.deepStrictEqual(learnInterests({ ...base, looks: [{ ...fact, seconds: 9, at: ancient }] }), before)
  })

  it('learns the topics of somebody who never reacts', () => {
    const learned = learnInterests(history(seenAndWatched('golf', 20, 40), seenAndWatched('chess', 20, 4)))
    assert.ok(tasteOf('golf', learned) > 1.2, String(tasteOf('golf', learned)))
    assert.ok(tasteOf('chess', learned) < 0.9, String(tasteOf('chess', learned)))
  })

  it('compares each person with themselves: a slow reader learns the same as a fast one', () => {
    const at = (pace: number) => learnInterests(history(seenAndWatched('golf', 10, 40 * pace), seenAndWatched('chess', 10, 4 * pace)))
    assertClose(tasteOf('golf', at(1)), tasteOf('golf', at(5)))
  })

  it('a long post is not an interesting one when its length is known; one of unknown length is taken for an average one', () => {
    const long = seenAndWatched('golf', 10, 40, { expectedSeconds: 40 })
    const short = seenAndWatched('chess', 10, 4, { expectedSeconds: 4 })
    const learned = learnInterests(history(long, short))
    assertClose(tasteOf('golf', learned), tasteOf('chess', learned))
    const unknown = learnInterests(history(long, short, seenAndWatched('opera', 10, Math.sqrt(40 * 4))))
    assertClose(tasteOf('opera', unknown), tasteOf('golf', unknown))
  })

  it('leaves the authors exactly as they were, also those of topics looked at for more or less time', () => {
    const by = (author: string, part: Partial<ViewerHistory>) => {
      const mine = <F extends ViewerFact>(facts: readonly F[] | undefined) => (facts ?? []).map((fact) => ({ ...fact, authorId: author }))
      return { shown: mine(part.shown), interactions: mine(part.interactions) }
    }
    const base = history(by('golfer', seenAndLiked('golf', 40, 12)), by('player', seenAndLiked('chess', 90, 3)), { rejections: seenAndLiked('chess', 3, 0).shown })
    const before = learnInterests(base)
    for (const [golf, chess] of [[5, 5], [1, 20], [20, 1]]) {
      const looks = base.shown.map((fact): ViewerLook => ({ ...fact, seconds: fact.tags.includes('golf') ? golf : chess }))
      const learned = learnInterests({ ...base, looks })
      assert.deepStrictEqual(learned.authors, before.authors)
      for (const author of ['golfer', 'player', 'unknown']) assert.equal(authorRatio(author, learned), authorRatio(author, before))
    }
  })

  it('looks at posts that were not shown (in the profile of an author) do not lower that author, nor raise the others', () => {
    const base = history(seenAndLiked('golf', 10, 4, { authorId: 'ana' }), seenAndLiked('chess', 60, 6, { authorId: 'ben' }))
    const before = learnInterests(base)
    const inProfile = seenAndWatched('golf-profile', 30, 60, { authorId: 'ana' }).looks
    const looks = [...base.shown.map((fact): ViewerLook => ({ ...fact, seconds: 5 })), ...inProfile]
    const learned = learnInterests({ ...base, looks })
    assert.deepStrictEqual(learned.authors, before.authors)
    assert.equal(learned.reactionRate, before.reactionRate)
    assert.equal(learned.tags.get('golf-profile'), undefined)
    // Neither does looking again, later, at something they liked without being shown.
    const [found] = seenAndLiked('jazz', 1, 1, { authorId: 'ana', at: hoursAgo(60 * 24) }).interactions
    const withLike = { ...base, interactions: [...base.interactions, found] }
    const lookedAgain = learnInterests({ ...withLike, looks: [...looks, { ...found, at: hoursAgo(1), seconds: 60 }] })
    assert.deepStrictEqual(lookedAgain.authors, learnInterests(withLike).authors)
  })

  it('an impossible length is taken for an unknown one', () => {
    const learnedWith = (extra: Partial<ViewerLook>) => {
      const parts = [seenAndWatched('golf', 10, 40, { expectedSeconds: 20 }), seenAndWatched('chess', 10, 4, { expectedSeconds: 5 })]
      return learnInterests(history(...parts, seenAndWatched('opera', 10, 15, extra)))
    }
    const unknown = learnedWith({})
    for (const expectedSeconds of [0, -5, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.deepStrictEqual(learnedWith({ expectedSeconds }).tags, unknown.tags, String(expectedSeconds))
    }
  })

  it('what a look is worth is fixed: these numbers only change on purpose', () => {
    const looked = [2, 4, 7, 12, 30, 90].map((seconds, i) => seenAndWatched(`t${i}`, 8, seconds, { expectedSeconds: 8 }))
    const learned = learnInterests(history(...looked, seenAndLiked('golf', 40, 1), { rejections: seenAndLiked('golf', 3, 0).shown }))
    const tastes = Object.fromEntries(['t0', 't1', 't2', 't3', 't4', 't5', 'golf'].map((topic) => [topic, Number(tasteOf(topic, learned).toFixed(6))]))
    assert.deepStrictEqual(tastes, { t0: 0.627207, t1: 0.631363, t2: 0.653683, t3: 0.758133, t4: 1.297449, t5: 1.495863, golf: 0.713101 })
  })

  it('a look counts once, however many times the post is shown: a like is still worth more', () => {
    for (const times of [1, 3, 10]) {
      const liked = seenAndLiked('jazz', 3, 3)
      const watched = seenAndWatched('golf', 3, 600)
      const plain = seenAndWatched('chess', 30, 5)
      const again = (facts: readonly ViewerFact[]) => Array.from({ length: times }, () => facts).flat()
      const looks = [...watched.looks, ...plain.looks, ...liked.shown.map((fact) => ({ ...fact, seconds: 5 }))]
      const learned = learnInterests({
        ...history(liked, { shown: plain.shown }),
        shown: [...again(liked.shown), ...again(watched.shown), ...plain.shown],
        looks,
      })
      assert.ok(tasteOf('jazz', learned) > tasteOf('golf', learned), `${times} times: ${tasteOf('jazz', learned)} > ${tasteOf('golf', learned)}`)
    }
  })

  it('an old look does not come back to life when the post is shown again', () => {
    const others = seenAndWatched('chess', 30, 5)
    const old = seenAndWatched('golf', 5, 600)
    const long = hoursAgo(180 * 24)
    const before = old.shown.map((fact) => ({ ...fact, at: long }))
    const learnedWith = (looks: readonly ViewerLook[]) => learnInterests({ ...history(others), shown: [...others.shown, ...before, ...old.shown], looks: [...others.looks, ...looks] })
    const recent = tasteOf('golf', learnedWith(old.looks))
    const ancient = tasteOf('golf', learnedWith(old.looks.map((look) => ({ ...look, at: long }))))
    const never = tasteOf('golf', learnedWith([]))
    assert.ok(ancient - never < 0.2 * (recent - never), `${never} ≈ ${ancient} < ${recent}`)
  })

  it('more looks than times shown do not count more than one look each time', () => {
    const others = seenAndWatched('chess', 20, 5)
    const once = seenAndWatched('golf', 5, 60)
    const learned = learnInterests({ ...history(others, once), looks: [...others.looks, ...Array.from({ length: 50 }, () => once.looks).flat()] })
    const points = (learned.tags.get('golf')?.reactions ?? 0) / (learned.tags.get('golf')?.shown ?? 1)
    assert.ok(points <= INTEREST.watchPoints, String(points))
  })

  it('few looks, or only old ones, change little, and none change nothing: no jump', () => {
    const base = history(seenAndLiked('golf', 60, 1), seenAndLiked('chess', 60, 0))
    const [fact] = base.shown
    const before = tasteOf('golf', learnInterests(base))
    const change = (looks: readonly ViewerLook[]) => Math.abs(tasteOf('golf', learnInterests({ ...base, looks })) - before)
    const all = change(base.shown.map((item) => ({ ...item, seconds: 5 })))
    assert.ok(change([{ ...fact, seconds: 5 }]) < all)
    assert.ok(change([{ ...fact, seconds: 5, at: hoursAgo(3650 * 24) }]) < 1e-9)
  })

  it('a like is worth more than the longest look', () => {
    const liked = seenAndLiked('golf', 10, 5)
    const learned = learnInterests(history(liked, seenAndWatched('chess', 5, 600), { shown: seenAndLiked('chess', 10, 0).shown.slice(5) }))
    assert.ok(tasteOf('golf', learned) > tasteOf('chess', learned))
  })

  it('a phone left open is one long look, no more', () => {
    const others = seenAndWatched('chess', 20, 5)
    const with600 = learnInterests(history(others, seenAndWatched('golf', 1, 600)))
    assert.ok(tasteOf('golf', with600) < 1.2, String(tasteOf('golf', with600)))
  })

  it('a post shown without a look counts as an ordinary look, not as a short one', () => {
    const watched = [seenAndWatched('golf', 10, 40), seenAndWatched('chess', 10, 4)]
    const learned = learnInterests(history(...watched, seenAndLiked('opera', 10, 0)))
    assert.ok(tasteOf('opera', learned) > tasteOf('chess', learned))
    assert.ok(tasteOf('opera', learned) < tasteOf('golf', learned))
  })

  it('staying on something and then rejecting it is not liking it', () => {
    const parts = [seenAndWatched('golf', 4, 60), seenAndWatched('chess', 10, 4)]
    const rejections = parts[0].shown
    const learned = learnInterests({ ...history(...parts), rejections })
    assert.ok(tasteOf('golf', learned) < tasteOf('chess', learned))
  })

  it('what was rejected gets nothing, with or without a look', () => {
    const golf = seenAndLiked('golf', 4, 0)
    const chess = seenAndWatched('chess', 10, 4)
    const tasteWith = (looks: readonly ViewerLook[]) => learnInterests({ ...history(golf, chess, { rejections: golf.shown }), looks: [...chess.looks, ...looks] }).tags.get('golf')?.reactions
    assert.equal(tasteWith([]), 0)
    assert.equal(tasteWith(golf.shown.map((fact) => ({ ...fact, seconds: 60 }))), 0)
  })

  it('does not depend on the order of the looks', () => {
    const { shown, looks } = seenAndWatched('golf', 6, 10)
    const several = looks.flatMap((look, i) => [0.1, 3.7, 11.3, 48.9, 260.3].map((seconds) => ({ ...look, seconds: seconds * (i + 1.1) })))
    assert.deepStrictEqual(learnInterests({ ...history({ shown }), looks: several }), learnInterests({ ...history({ shown }), looks: [...several].reverse() }))
  })
})
