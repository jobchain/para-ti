import {
  anonymousQuery,
  PARA_TI_DEFAULTS,
  type ParaTiCandidate,
  type ParaTiQuery,
  paraTiRankingStages,
  runPipeline,
  tagsOf,
} from '../src/index.js'

const now = new Date('2026-01-15T12:00:00Z')
const hoursAgo = (hours: number) => new Date(now.getTime() - hours * 3_600_000)

// Candidates normally come from your storage; here they live in memory.
function post(id: string, authorId: string, ageHours: number, extra: Partial<ParaTiCandidate> = {}): ParaTiCandidate {
  const topics = extra.topics ?? []
  return {
    id,
    authorId,
    publishedAt: hoursAgo(ageHours),
    likes: 0,
    comments: 0,
    saves: 0,
    tips: 0,
    views: 0,
    seen: 0,
    topics,
    genres: [],
    tags: tagsOf(topics, [], undefined),
    ...extra,
  }
}

const posts: ParaTiCandidate[] = [
  post('p1', 'alice', 30),
  post('p2', 'alice', 2),
  post('p3', 'bob', 72, { topics: ['jazz'], views: 300, likes: 3 }),
  post('p4', 'carol', 48, { views: 400, likes: 80, comments: 20 }),
  post('p5', 'dave', 3, { seen: 3 }),
]

// What you know about the viewer: they follow alice and like jazz.
const query: ParaTiQuery = {
  ...anonymousQuery(now),
  viewerId: 'viewer-1',
  personalised: true,
  followed: new Set(['alice']),
  tagProfile: new Map([['jazz', 4]]),
}

const result = await runPipeline(
  {
    sources: [{ name: 'in-memory', fetch: async () => posts }],
    ...paraTiRankingStages(PARA_TI_DEFAULTS),
  },
  query,
)

export const feed = result.selected.map(({ candidate, reason }) => `${candidate.id} by ${candidate.authorId}: ${reason?.code}`)
console.log(feed.join('\n'))
// Output (p5 is gone: the viewer already saw it 3 times; alice's two posts are kept apart):
// p2 by alice: follows
// p4 by carol: popular
// p1 by alice: follows
// p3 by bob: topic
