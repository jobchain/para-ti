/** The rankers under test: any built version of this package, plus two references (newest first and the perfect order). */
import type * as Api from '../src/index.js'
import type { AuthorInteractions, ParaTiCandidate, ParaTiQuery } from '../src/index.js'
import type { Oracle, Ranker, RankRequest } from './simulate.js'
import { enjoyment, type WorldPost } from './world.js'

type AnyVersion = Partial<typeof Api> & Pick<typeof Api, 'anonymousQuery' | 'PARA_TI_DEFAULTS' | 'paraTiRankingStages' | 'runPipeline' | 'tagsOf'>

const EPOCH = Date.UTC(2026, 0, 1)
const dateOf = (hours: number) => new Date(EPOCH + hours * 3_600_000)

export const newestFirst: Ranker = async ({ posts, seen }) =>
  posts.filter((post) => (seen.get(post.id) ?? 0) < 3).sort((a, b) => b.at - a.at)

/** Best possible guess post by post (it ignores fatigue, so it is a reference, not a strict maximum). */
export const perfect: Oracle = (viewer, now, posts, seen, mind) =>
  posts
    .filter((post) => (seen.get(post.id) ?? 0) < 3)
    .map((post) => ({ post, joy: enjoyment(viewer, post, now, mind) }))
    .sort((a, b) => b.joy - a.joy)
    .map((item) => item.post)

/** Up to 0.2.0 the caller counted interactions itself: one per interaction, with no age. */
function plainCounts(request: RankRequest, tagsOf: AnyVersion['tagsOf']): Pick<ParaTiQuery, 'authorInteractions' | 'tagProfile'> {
  const authorInteractions = new Map<string, AuthorInteractions>()
  const tagProfile = new Map<string, number>()
  const field = { like: 'likes', comment: 'comments', save: 'saves' } as const
  for (const { kind, post } of request.history) {
    const counts = authorInteractions.get(post.author.id) ?? { likes: 0, comments: 0, saves: 0, tips: 0 }
    counts[field[kind]]++
    authorInteractions.set(post.author.id, counts)
    for (const tag of tagsOf(post.tags, [], post.section)) tagProfile.set(tag, (tagProfile.get(tag) ?? 0) + 1)
  }
  return { authorInteractions, tagProfile }
}

export interface VersionOptions {
  model: 'weighted' | 'interest'
  /** Interest model only: also learn from past "Not interested" answers. */
  rejections?: boolean
  /** Interest model only: also learn from the time spent on each post. */
  watch?: boolean
}

export function rankerOf(api: AnyVersion, options: VersionOptions): Ranker {
  const { interestRankingStages, INTEREST_DEFAULTS, learnInterests } = api
  const learns = options.model === 'interest' && interestRankingStages && INTEREST_DEFAULTS && learnInterests
  if (options.model === 'interest' && !learns) throw new Error('this version has no interest model')
  const stages = learns ? interestRankingStages(INTEREST_DEFAULTS) : api.paraTiRankingStages(api.PARA_TI_DEFAULTS)
  return async (request) => {
    const byId = new Map(request.posts.map((post) => [post.id, post]))
    const rejected = new Set(request.rejected.map((item) => item.post.id))
    const candidates = request.posts.map((post): ParaTiCandidate => {
      const count = request.counters.get(post.id)
      return {
        id: post.id,
        authorId: post.author.id,
        publishedAt: dateOf(post.at),
        likes: count?.likes ?? 0,
        comments: count?.comments ?? 0,
        saves: count?.saves ?? 0,
        tips: 0,
        views: count?.views ?? 0,
        seen: request.seen.get(post.id) ?? 0,
        topics: post.tags,
        genres: [],
        section: post.section,
        tags: api.tagsOf(post.tags, [], post.section),
        notInterested: rejected.has(post.id),
      }
    })
    const now = dateOf(request.now)
    const facts = ({ post, at }: { post: WorldPost; at: number }) => ({
      postId: post.id,
      authorId: post.author.id,
      tags: api.tagsOf(post.tags, [], post.section),
      at: dateOf(at),
    })
    const known: Pick<ParaTiQuery, 'authorInteractions' | 'tagProfile'> & Pick<ParaTiQuery, 'interests'> = learns
      ? {
          ...api.anonymousQuery(now),
          interests: learnInterests({
            now,
            shown: request.shown.map(facts),
            interactions: request.history.map((item) => ({ kind: item.kind, ...facts(item) })),
            rejections: options.rejections === true ? request.rejected.map(facts) : [],
            ...(options.watch === true && {
              looks: request.looks.map(({ seconds, expectedSeconds, ...item }) => ({ ...facts(item), seconds, ...(expectedSeconds !== undefined && { expectedSeconds }) })),
            }),
          }),
        }
      : plainCounts(request, api.tagsOf)
    const query: ParaTiQuery = {
      ...api.anonymousQuery(now),
      ...known,
      viewerId: request.viewer.id,
      personalised: true,
      signals: true,
      followed: request.viewer.follows,
    }
    const result = await api.runPipeline({ sources: [{ name: 'world', fetch: async () => candidates }], ...stages }, query)
    return result.selected.flatMap((item) => byId.get(item.candidate.id) ?? [])
  }
}
