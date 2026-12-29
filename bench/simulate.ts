/** Runs one ranker inside a simulated world, day by day: it ranks, people react, and their reactions are its next input. */
import { annoyance, BOUGHT_LIKES, buildWorld, draw, enjoyment, type Scenario, type Viewer, type World, type WorldPost, watchTime } from './world.js'

export interface HistoryItem {
  kind: 'like' | 'comment' | 'save'
  post: WorldPost
  at: number
}

export interface Counters {
  likes: number
  comments: number
  saves: number
  views: number
}

/** Everything a ranker may look at (never `World.viewers[].before`, `quality` or `topic`, which are hidden). */
export interface RankRequest {
  viewer: Pick<Viewer, 'id' | 'follows'>
  now: number
  posts: readonly WorldPost[]
  history: readonly HistoryItem[]
  rejected: ReadonlyArray<{ post: WorldPost; at: number }>
  /** Every time a post was served to them, read or not (what a server knows; the same facts as `seen`), oldest first. */
  shown: ReadonlyArray<{ post: WorldPost; at: number }>
  /** The posts that were really on screen, and for how long (what an app that sends signals knows). */
  looks: ReadonlyArray<{ post: WorldPost; at: number; seconds: number; expectedSeconds?: number }>
  seen: ReadonlyMap<string, number>
  counters: ReadonlyMap<string, Counters>
}

export type Ranker = (request: RankRequest) => Promise<readonly WorldPost[]>
/** The upper bound: a ranker that knows the truth. */
export type Oracle = (viewer: Viewer, now: number, posts: readonly WorldPost[], seen: ReadonlyMap<string, number>, mind: Scenario['mind']) => readonly WorldPost[]

export interface Metrics {
  /** Average enjoyment of the posts looked at (with fatigue), 0–1. The main one. */
  enjoyment: number
  /** "Not interested" expected per 1000 posts looked at. */
  rejections: number
  /** Distinct real topics among the first 10. */
  topicsTop10: number
  /** Distinct authors among the first 10. */
  authorsTop10: number
  /** Share of the posts looked at written by authors who joined during the run. */
  newAuthors: number
  /** Share of the posts looked at written by authors who cheat (tag everything, buy likes or write clickbait). */
  cheaters: number
}

const PAGE = 20
/** Chance of still being there at each position. */
const KEEP_READING = 0.95
const WINDOW_HOURS = 14 * 24

export async function simulate(scenario: Scenario, seed: number, rank: Ranker | { oracle: Oracle }): Promise<Metrics> {
  const world: World = buildWorld(scenario, seed)
  const counters = new Map<string, Counters>(world.posts.map((post) => [post.id, { likes: post.author.cheater ? BOUGHT_LIKES : 0, comments: 0, saves: 0, views: post.author.cheater ? BOUGHT_LIKES : 0 }]))
  const state = new Map(
    world.viewers.map((viewer) => [viewer.id, { history: [] as HistoryItem[], rejected: [] as Array<{ post: WorldPost; at: number }>, shown: [] as Array<{ post: WorldPost; at: number }>, looks: [] as Array<{ post: WorldPost; at: number; seconds: number; expectedSeconds?: number }>, seen: new Map<string, number>() }]),
  )
  const sums = { enjoyed: 0, looked: 0, rejected: 0, topics: 0, authors: 0, fresh: 0, cheats: 0, feeds: 0 }

  for (let day = 0; day < scenario.days; day++) {
    // In the order in which they open the app, so that nobody sees the reactions of somebody who comes later.
    const visits = world.viewers
      .map((viewer) => ({ viewer, now: (day + 0.3 + 0.6 * draw(seed, `${viewer.id}/opens/${day}`)) * 24 }))
      .sort((a, b) => a.now - b.now)
    for (const { viewer, now } of visits) {
      const mine = state.get(viewer.id)
      if (mine === undefined) continue
      const posts = world.posts.filter(
        (post) => post.at <= now && now - post.at < WINDOW_HOURS && (scenario.singleSection !== true || post.section === 's0'),
      )
      const looks = mine.looks.filter((look) => now - look.at <= scenario.keepLooksDays * 24)
      const visible = { id: viewer.id, follows: viewer.follows }
      const ranked =
        typeof rank === 'function'
          ? await rank({ viewer: visible, now, posts, history: mine.history, rejected: mine.rejected, shown: mine.shown, looks, seen: mine.seen, counters })
          : rank.oracle(viewer, now, posts, mine.seen, scenario.mind)
      const page = ranked.slice(0, PAGE)

      let attention = 1
      const measured = day >= scenario.measureFrom
      page.forEach((post, position) => {
        const recent = page.slice(Math.max(0, position - 5), position).filter((other) => other.topic === post.topic).length
        const joy = enjoyment(viewer, post, now, scenario.mind) * Math.pow(scenario.fatigue, recent)
        const anger = annoyance(viewer, post, now)
        if (measured) {
          sums.enjoyed += attention * joy
          sums.rejected += attention * anger
          sums.looked += attention
          if (post.author.joined > 0) sums.fresh += attention
          if (post.author.stuffer || post.author.cheater || post.author.bait) sums.cheats += attention
        }
        const key = `${viewer.id}/${post.id}/${mine.seen.get(post.id) ?? 0}`
        mine.seen.set(post.id, (mine.seen.get(post.id) ?? 0) + 1)
        const count = counters.get(post.id)
        if (count === undefined) return
        // The server counts a post as shown and viewed when it serves it, even if nobody scrolled that far.
        count.views++
        mine.shown.push({ post, at: now })
        if (draw(seed, `${viewer.id}/${day}/reads`) < attention) {
          const seconds = watchTime(scenario, seed, viewer, post, joy, anger, key)
          mine.looks.push({ post, at: now, seconds, ...(scenario.knownLengths && { expectedSeconds: post.length }) })
          if (draw(seed, `${key}/like`) < joy * 0.5 * viewer.reactions) {
            count.likes++
            mine.history.push({ kind: 'like', post, at: now })
          }
          if (draw(seed, `${key}/comment`) < joy * 0.1 * viewer.reactions) {
            count.comments++
            mine.history.push({ kind: 'comment', post, at: now })
          }
          if (draw(seed, `${key}/save`) < joy * 0.08 * viewer.reactions) {
            count.saves++
            mine.history.push({ kind: 'save', post, at: now })
          }
          if (draw(seed, `${key}/reject`) < anger && viewer.reactions > 0) mine.rejected.push({ post, at: now })
        }
        attention *= KEEP_READING
      })
      if (measured && page.length > 0) {
        const top = page.slice(0, 10)
        sums.topics += new Set(top.map((post) => post.topic)).size
        sums.authors += new Set(top.map((post) => post.author.id)).size
        sums.feeds++
      }
    }
  }
  return {
    enjoyment: sums.enjoyed / sums.looked,
    rejections: (1000 * sums.rejected) / sums.looked,
    topicsTop10: sums.topics / sums.feeds,
    authorsTop10: sums.authors / sums.feeds,
    newAuthors: sums.fresh / sums.looked,
    cheaters: sums.cheats / sums.looked,
  }
}
