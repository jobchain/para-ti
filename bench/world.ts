/**
 * A small simulated social network with people of KNOWN tastes, to compare two versions of the ranker (bench/README.md).
 *
 * What a person enjoys (`enjoyment`) is decided here, with hidden data the ranker never sees (tastes as numbers, real
 * topic and quality of each post). The ranker only gets what a real service has: tags (some missing, some wrong),
 * counters, follows and past interactions. Nothing in this file imports the ranker.
 *
 * Every random draw is a hash of (seed, what it is for, ids), never a shared stream: two rankers that show the same
 * post to the same person get the same answer, so differences come from the order and not from luck.
 */

export interface Scenario {
  name: string
  description: string
  viewers: number
  authors: number
  days: number
  /** First day that counts for the metrics (the days before only build up history). */
  measureFrom: number
  postsPerAuthorDay: number
  sections: number
  topicsPerSection: number
  /** Only posts of the first section are candidates (a feed filtered by section). */
  singleSection?: boolean
  /** Share of people who swap a favourite topic for another one half way through. */
  driftShare: number
  /** Share of authors who tag every post with every topic to appear everywhere. */
  stuffingShare: number
  /** Share of authors whose every post gets `BOUGHT_LIKES` fake views and likes as soon as it is published. */
  cheatingShare: number
  /** Share of authors whose posts hold the attention although they are worse than the rest (clickbait). */
  baitShare: number
  /** How much longer people look at what they enjoy (1 = about 2.5 times; 0 = the time says nothing). */
  watch: number
  /** Whether the ranker knows how long each post takes to read or watch. */
  knownLengths: boolean
  /** Days that the time spent is kept: older looks are deleted before the ranker sees them. */
  keepLooksDays: number
  /** Likes, comments and saves per post enjoyed, against the general scenario; "Not interested" does not change (1 = about 16 reactions per 100 posts looked at). */
  reactions: number
  /** Share of people who look and never react. */
  silentShare: number
  /** Enjoyment multiplier per post of the same topic among the previous 5 (1 = people never get tired). */
  fatigue: number
  /**
   * How people make up their mind. `sum`: topic, author and quality add up. `picky`: only the best reason counts (a
   * favourite topic OR a favourite author) and quality is only noticed on what already interests them. The second one is
   * there so that a ranker cannot win just by having the same shape as the simulator.
   */
  mind: 'sum' | 'picky'
}

/** Fake accounts of an author who cheats. */
export const BOUGHT_LIKES = 20

const BASE: Scenario = {
  name: 'general',
  description: 'mixed feed',
  viewers: 20,
  authors: 60,
  days: 21,
  measureFrom: 5,
  postsPerAuthorDay: 0.8,
  sections: 5,
  topicsPerSection: 5,
  driftShare: 0.3,
  stuffingShare: 0,
  cheatingShare: 0,
  baitShare: 0,
  watch: 1,
  knownLengths: true,
  keepLooksDays: Infinity,
  reactions: 1,
  silentShare: 0,
  fatigue: 0.9,
  mind: 'sum',
}

export const SCENARIOS: readonly Scenario[] = [
  BASE,
  { ...BASE, name: 'one-section', description: 'feed filtered to one section', singleSection: true, authors: 100, sections: 2, topicsPerSection: 8 },
  { ...BASE, name: 'small', description: 'small network: 12 people, 15 authors', viewers: 12, authors: 15, postsPerAuthorDay: 0.6 },
  { ...BASE, name: 'cold-start', description: 'first four days of everybody', days: 4, measureFrom: 0 },
  { ...BASE, name: 'changing-tastes', description: 'everybody swaps a favourite topic', driftShare: 1, days: 35, measureFrom: 18 },
  { ...BASE, name: 'tag-stuffing', description: '15 % of authors tag everything', stuffingShare: 0.15 },
  { ...BASE, name: 'bought-likes', description: '10 % of authors buy likes', cheatingShare: 0.1 },
  { ...BASE, name: 'quiet', description: 'people react ten times less', reactions: 0.1 },
  { ...BASE, name: 'silent', description: 'people react ten times less and half of them never', reactions: 0.1, silentShare: 0.5 },
  { ...BASE, name: 'clickbait', description: '15 % of authors write worse posts that hold the attention', baitShare: 0.15 },
  { ...BASE, name: 'useless-time', description: 'watch time says nothing about enjoyment', watch: 0 },
  { ...BASE, name: 'quiet-clickbait', description: 'quiet people and 15 % of clickbait', reactions: 0.1, baitShare: 0.15 },
  { ...BASE, name: 'quiet-useless-time', description: 'quiet people and a time that says nothing about enjoyment', reactions: 0.1, watch: 0 },
  { ...BASE, name: 'quiet-no-lengths', description: 'quiet people, and nobody knows how long the posts are', reactions: 0.1, knownLengths: false },
  { ...BASE, name: 'quiet-3-days', description: 'quiet people, and the time spent is kept for three days', reactions: 0.1, keepLooksDays: 3 },
  { ...BASE, name: 'picky', description: 'people who decide in another way', mind: 'picky' },
  { ...BASE, name: 'no-fatigue', description: 'people never tire of a topic', fatigue: 1 },
]

export interface Author {
  id: string
  topics: readonly number[]
  quality: number
  stuffer: boolean
  cheater: boolean
  /** Clickbait: people stay longer on their posts, although they enjoy them less. */
  bait: boolean
  /** Hours since the start at which they joined (new authors join during the run). */
  joined: number
}

export interface WorldPost {
  id: string
  author: Author
  /** Hours since the start. */
  at: number
  topic: number
  quality: number
  section: string
  tags: readonly string[]
  /** Seconds it takes to read or watch it whole at a normal pace. Public, like the text itself. */
  length: number
}

export interface Viewer {
  id: string
  /** Hidden taste per topic, about −1 (dislikes) to 1 (loves), before and after `changesAt`. */
  before: readonly number[]
  after: readonly number[]
  changesAt: number
  follows: ReadonlySet<string>
  /** Reactions per post enjoyed, against the general scenario. 0 = looks and never reacts. */
  reactions: number
  /** Hidden personal bond with some authors, whatever they post about. */
  bonds: ReadonlyMap<string, number>
  /** Hidden: how slowly they read (1 = normal). */
  pace: number
}

export interface World {
  scenario: Scenario
  seed: number
  authors: readonly Author[]
  viewers: readonly Viewer[]
  posts: readonly WorldPost[]
}

/** A number in [0, 1) that depends only on the seed and the key (FNV-1a, then the murmur3 finalizer). */
export function draw(seed: number, key: string): number {
  let hash = (2166136261 ^ Math.imul(seed, 0x9e3779b1)) >>> 0
  for (let i = 0; i < key.length; i++) {
    hash = Math.imul(hash ^ key.charCodeAt(i), 16777619) >>> 0
  }
  hash = Math.imul(hash ^ (hash >>> 16), 0x85ebca6b)
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35)
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296
}

/** Standard normal from two draws (Box–Muller). */
function normal(seed: number, key: string): number {
  return Math.sqrt(-2 * Math.log(1 - draw(seed, `${key}/u`))) * Math.cos(2 * Math.PI * draw(seed, `${key}/v`))
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))

export function buildWorld(scenario: Scenario, seed: number): World {
  const topicCount = scenario.sections * scenario.topicsPerSection
  const pick = (key: string, max: number) => Math.floor(draw(seed, key) * max)
  const sectionOf = (topic: number) => `s${Math.floor(topic / scenario.topicsPerSection)}`

  const authors = Array.from({ length: scenario.authors }, (_, i): Author => {
    const id = `a${i}`
    const main = pick(`${id}/main`, topicCount)
    return {
      id,
      topics: draw(seed, `${id}/two`) < 0.5 ? [main] : [main, pick(`${id}/second`, topicCount)],
      quality: normal(seed, `${id}/quality`) * 0.6,
      stuffer: draw(seed, `${id}/stuffer`) < scenario.stuffingShare,
      cheater: draw(seed, `${id}/cheater`) < scenario.cheatingShare,
      bait: draw(seed, `${id}/bait`) < scenario.baitShare,
      joined: draw(seed, `${id}/new`) < 0.2 ? draw(seed, `${id}/joined`) * scenario.days * 24 : -Infinity,
    }
  })

  const posts: WorldPost[] = []
  // Ten days of earlier posts, so that the first feeds are not empty.
  for (let day = -10; day < scenario.days; day++) {
    for (const author of authors) {
      const key = `${author.id}/d${day}`
      if (draw(seed, `${key}/posts`) >= scenario.postsPerAuthorDay) continue
      const at = (day + draw(seed, `${key}/hour`)) * 24
      if (at < author.joined) continue
      const topic = author.topics[pick(`${key}/topic`, author.topics.length)]
      const tagging = draw(seed, `${key}/tagging`)
      // 70 % well tagged, 15 % without topics, 15 % with a topic that is not the real one.
      const own = tagging < 0.7 ? [topic] : tagging < 0.85 ? [] : [pick(`${key}/wrong`, topicCount)]
      const tagged = author.stuffer ? Array.from({ length: topicCount }, (_, i) => i) : own
      posts.push({
        id: `p${posts.length}`,
        author,
        at,
        topic,
        quality: author.quality + normal(seed, `${key}/quality`) * 0.8 - (author.bait ? 0.8 : 0),
        section: sectionOf(topic),
        tags: tagged.map((t) => `t${t}`),
        // Some topics and some authors go for long posts: time alone would take that for taste.
        length: 12 * Math.exp(normal(seed, `t${topic}/length`) * 0.3 + normal(seed, `${author.id}/length`) * 0.4 + normal(seed, `${key}/length`) * 0.5),
      })
    }
  }

  const viewers = Array.from({ length: scenario.viewers }, (_, i): Viewer => {
    const id = `v${i}`
    const before = Array.from({ length: topicCount }, (_, t) => normal(seed, `${id}/t${t}`) * 0.15 - 0.1)
    const loved = Array.from({ length: 3 }, (_, n) => pick(`${id}/loved${n}`, topicCount))
    for (const topic of loved) before[topic] = 0.6 + 0.4 * draw(seed, `${id}/strength${topic}`)
    const hated = pick(`${id}/hated`, topicCount)
    if (!loved.includes(hated)) before[hated] = -1
    const after = [...before]
    if (draw(seed, `${id}/drifts`) < scenario.driftShare) {
      after[loved[0]] = -0.1
      after[pick(`${id}/new-love`, topicCount)] = 0.9
    }
    const follows = new Set<string>()
    const bonds = new Map<string, number>()
    for (const author of authors) {
      const likesTheirTopic = Math.max(...author.topics.map((topic) => before[topic]))
      // People follow authors of their topics and also friends who write about anything.
      if (draw(seed, `${id}/follows/${author.id}`) < 0.05 + 0.3 * Math.max(0, likesTheirTopic)) follows.add(author.id)
      if (draw(seed, `${id}/bond/${author.id}`) < (follows.has(author.id) ? 0.4 : 0.03)) bonds.set(author.id, 1)
    }
    const reactions = draw(seed, `${id}/silent`) < scenario.silentShare ? 0 : scenario.reactions
    const pace = Math.exp(normal(seed, `${id}/pace`) * 0.5)
    return { id, reactions, before, after, changesAt: (scenario.days / 2) * 24, follows, bonds, pace }
  })
  return { scenario, seed, authors, viewers, posts }
}

/** Probability that `viewer` enjoys `post` at hour `now`: the truth the ranker tries to guess. Fatigue is not included. */
export function enjoyment(viewer: Viewer, post: WorldPost, now: number, mind: Scenario['mind']): number {
  const taste = (now >= viewer.changesAt ? viewer.after : viewer.before)[post.topic]
  const ageDays = Math.max(0, now - post.at) / 24
  const bond = viewer.bonds.get(post.author.id) ?? 0
  if (mind === 'picky') {
    const interest = Math.max(taste, bond * 0.8)
    if (interest < 0.4) return 0.05
    return Math.min(0.9, (0.25 + 0.45 * interest) * (post.quality > 0 ? 1.3 : 0.6) * Math.pow(0.93, ageDays))
  }
  return sigmoid(-2.2 + 2.4 * taste + 0.8 * post.quality + 1.2 * bond - 0.15 * ageDays)
}

/** Probability that `viewer` answers "Not interested" to `post`: only for topics they dislike. */
export function annoyance(viewer: Viewer, post: WorldPost, now: number): number {
  const taste = (now >= viewer.changesAt ? viewer.after : viewer.before)[post.topic]
  return taste < -0.5 ? 0.25 : 0.01
}

/**
 * Seconds that `viewer` spends on `post`, given how likely they are to enjoy it. A poor clue on purpose: it also depends on
 * the length, on the person and on chance, some stay on what annoys them, and now and then the phone is left open.
 */
export function watchTime(scenario: Scenario, seed: number, viewer: Viewer, post: WorldPost, joy: number, anger: number, key: string): number {
  if (draw(seed, `${key}/left-open`) < 0.03) return 60 + 540 * draw(seed, `${key}/left-open-for`)
  const hooked = draw(seed, `${key}/hooked`) < Math.max(joy, anger > 0.1 ? 0.4 : 0)
  const log = scenario.watch * (hooked ? 0.6 : -0.3) + (post.author.bait ? 0.8 : 0) + normal(seed, `${key}/time`) * 0.7
  return Math.min(600, viewer.pace * Math.pow(post.length / 12, 0.8) * 6 * Math.exp(log))
}
