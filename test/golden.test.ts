/**
 * Golden values: a fixed input and the exact order, reasons and scores it must produce. Scores are compared as
 * strings (`Number#toString` round-trips every double), so any change to a weight, a constant or the order of the
 * floating point sum fails here and must be a deliberate update of this file.
 *
 * The values are those of V8 (Node.js). `Math.exp` and `Math.pow` are not required to be correctly rounded, so another
 * JavaScript engine may differ in the last digit; the order is what matters across engines.
 *
 * To regenerate after an intended change: `GOLDEN_PRINT=1 npm test` prints the new values (review them before
 * pasting).
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import { runPipeline } from '../src/core/run-pipeline.js'
import { AFFINITY_POINTS, ENGAGEMENT_POINTS, INTEREST, INTEREST_DEFAULTS, PARA_TI_DEFAULTS, PARA_TI_WEIGHTS, TOPIC_VARIETY_LOOKAHEAD } from '../src/para-ti/config.js'
import { learnInterests, type ViewerFact } from '../src/para-ti/interest.js'
import { anonymousQuery, type ParaTiCandidate, type ParaTiQuery, tagsOf } from '../src/para-ti/model.js'
import { seeLessStrength } from '../src/para-ti/scoring.js'
import { interestRankingStages, paraTiRankingStages } from '../src/para-ti/stages.js'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const NOW = new Date('2026-03-01T09:00:00Z')
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000)

function post(id: string, authorId: string, ageHours: number, extra: Partial<ParaTiCandidate> = {}): ParaTiCandidate {
  const topics = extra.topics ?? []
  const genres = extra.genres ?? []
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
    genres,
    tags: tagsOf(topics, genres, extra.section),
    ...extra,
  }
}

const POSTS: readonly ParaTiCandidate[] = [
  post('g01', 'ana', 1, { views: 40, likes: 4 }),
  post('g02', 'ana', 6, { views: 900, likes: 120, comments: 30, saves: 12, tips: 2 }),
  post('g03', 'ana', 20, { topics: ['cooking'], views: 150, likes: 9 }),
  post('g04', 'ben', 3, { genres: ['jazz'], views: 60, likes: 2, seen: 1 }),
  post('g05', 'ben', 50, { section: 'music', views: 2_000, likes: 300, comments: 45, qualifiedViews: 800 }),
  post('g06', 'cleo', 12, { topics: ['cycling'], views: 10 }),
  post('g07', 'cleo', 0.5, { views: 0 }),
  post('g08', 'dan', 30, { views: 500, likes: 5, seen: 2 }),
  post('g09', 'dan', 8, { topics: ['cooking', 'cycling'], views: 300, likes: 40, comments: 8, notInterested: true }),
  post('g10', 'eve', 100, { views: 5_000, likes: 900, comments: 200, saves: 150, tips: 20 }),
  post('g11', 'eve', 2, { views: 80, likes: 1, seen: 3 }),
  post('g12', 'fay', 72, { section: 'music', views: 120, likes: 30 }),
]

const SIGNED_IN: ParaTiQuery = {
  ...anonymousQuery(NOW),
  viewerId: 'viewer-golden',
  personalised: true,
  signals: true,
  followed: new Set(['ana', 'fay']),
  subscribed: new Set(['ben']),
  authorInteractions: new Map([
    ['cleo', { likes: 3, comments: 1, saves: 0, tips: 0 }],
    ['dan', { likes: 1, comments: 0, saves: 1, tips: 1 }],
  ]),
  tagProfile: new Map([
    ['cooking', 6],
    ['cycling', 2],
    ['jazz', 3],
    ['section:music', 4],
  ]),
  seeLessAuthors: new Map([['dan', seeLessStrength(new Date('2026-02-14T09:00:00Z'), NOW)]]),
}

const shown = Array.from({ length: 24 }, (_, i): ViewerFact => {
  const about = [['cooking'], ['cycling'], ['section:music', 'jazz'], ['section:music']][i % 4]
  return { postId: `old-${i}`, authorId: ['ana', 'cleo', 'dan', 'eve', 'gus'][i % 5], tags: about, at: hoursAgo(24 * i) }
})
const INTERESTS = learnInterests({
  now: NOW,
  shown,
  interactions: shown.filter((_, i) => i % 4 === 0 || i % 7 === 0).map((fact, i) => ({ ...fact, kind: i % 3 === 0 ? 'comment' : 'like' })),
  rejections: [shown[1], shown[5]],
})

async function rank(query: ParaTiQuery, ranking = paraTiRankingStages(PARA_TI_DEFAULTS)): Promise<string[]> {
  const result = await runPipeline({ sources: [{ name: 'golden', fetch: async () => [...POSTS] }], ...ranking }, query)
  const lines = result.selected.map(({ candidate, score, reason }) =>
    [candidate.id, score.toString(), reason?.code ?? 'none', reason?.topic ?? '', reason?.topicKind ?? ''].join(' ').trimEnd(),
  )
  if (process.env['GOLDEN_PRINT'] === '1') {
    console.log(JSON.stringify(lines, null, 2))
  }
  return lines
}

describe('golden values', () => {
  it('signed in, with engagement signals', async () => {
    assert.deepStrictEqual(await rank(SIGNED_IN), SIGNED_IN_GOLDEN)
  })

  it('signed in, without engagement signals', async () => {
    assert.deepStrictEqual(await rank({ ...SIGNED_IN, signals: false, seeLessAuthors: new Map() }), NO_SIGNALS_GOLDEN)
  })

  it('anonymous', async () => {
    assert.deepStrictEqual(await rank(anonymousQuery(NOW)), ANONYMOUS_GOLDEN)
  })

  it('interest model, signed in', async () => {
    assert.deepStrictEqual(await rank({ ...SIGNED_IN, interests: INTERESTS }, interestRankingStages(INTEREST_DEFAULTS)), INTEREST_GOLDEN)
  })

  it('the numbers of the interest model in README.md match INTEREST', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8').replace(/\s+/g, ' ')
    for (const text of [
      `freshness^${INTEREST.freshnessWeight}`,
      `${INTEREST.followed} if you follow them, ${INTEREST.subscribed} if you are subscribed`,
      `the score halves every ${PARA_TI_DEFAULTS.halfLifeHours / INTEREST.freshnessWeight} h`,
      `\`taste\` and \`author\` together multiply or divide by ${INTEREST.personalLimit} at most, and quality by ${INTEREST.qualityLimit}`,
      `half its weight every ${INTEREST.halfLifeDays} days`,
      `counts as ${INTEREST.rejectionShown} more times shown`,
      `is worth up to ${INTEREST.watchPoints} of a like`,
      `or is more than ${TOPIC_VARIETY_LOOKAHEAD} posts away`,
      `At most ${INTEREST_DEFAULTS.maxPerTopicInWindow} posts of the same topic in any ${INTEREST_DEFAULTS.authorWindow}`,
    ]) {
      assert.ok(readme.includes(text), text)
    }
    for (const points of [AFFINITY_POINTS, ENGAGEMENT_POINTS]) {
      assert.deepEqual([points.like, points.comment, points.save, points.tip], [1, 2, 2, 3]) // "A tip is the strongest reaction"
    }
    assert.equal(INTEREST.evidence, 10) // "Ten times shown weigh as much…"
    assert.equal(INTEREST.qualityWeight, 0.5) // "√quality"
  })

  it('the weights table in README.md matches PARA_TI_WEIGHTS', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
    for (const action of ['affinity', 'engagement', 'freshness', 'topic'] as const) {
      const row = new RegExp('^\\| `' + action + '` \\([A-Z]\\)[^\\n]*\\|\\s*([0-9.]+) \\|\\s*([0-9.]+) \\|$', 'm').exec(readme)
      assert.ok(row, `README.md has no weights row for ${action}`)
      assert.equal(Number(row[1]), PARA_TI_WEIGHTS.personalised[action], `${action}, signed in`)
      assert.equal(Number(row[2]), PARA_TI_WEIGHTS.anonymous[action], `${action}, anonymous`)
    }
  })
})

const SIGNED_IN_GOLDEN: string[] = [
  'g07 0.6254530103981296 author_affinity',
  'g01 0.5286100193661375 follows',
  'g06 0.598243051997145 author_affinity',
  'g05 0.5224090424140568 subscribed',
  'g03 0.5214644884356643 follows',
  'g12 0.4256552742113734 follows',
  'g02 0.5118620216717639 follows',
  'g04 0.41373618468579343 subscribed',
  'g10 0.1659652630208467 popular',
  'g08 0.07888430419818394 recent',
]
const NO_SIGNALS_GOLDEN: string[] = [
  'g09 0.6939614938474262 author_affinity',
  'g07 0.6254530103981296 author_affinity',
  'g01 0.5287747293173743 follows',
  'g06 0.598243051997145 author_affinity',
  'g05 0.5232026699833064 subscribed',
  'g03 0.5217116760916747 follows',
  'g12 0.4261962963865278 follows',
  'g02 0.5126151509320916 follows',
  'g04 0.41379570028826634 subscribed',
  'g08 0.21891512202093164 author_affinity',
  'g10 0.16677799391159448 popular',
]
const ANONYMOUS_GOLDEN: string[] = [
  'g07 0.7452095737334131 recent',
  'g01 0.6965987675099699 recent',
  'g09 0.6288783572246143 recent',
  'g02 0.6642796107394043 recent',
  'g06 0.6241229902647771 recent',
  'g03 0.48247266105857056 recent',
  'g05 0.47253517792705674 popular',
  'g12 0.3581085683149434 popular',
  'g04 0.44921562048217667 recent',
  'g10 0.33355598782318896 popular',
  'g08 0.16389837511144656 recent',
]
const INTEREST_GOLDEN: string[] = [
  'g05 2.5326169800219445 subscribed',
  'g03 2.2643897774829105 follows',
  'g04 1.5141053720560247 subscribed',
  'g02 1.6772984490127627 follows',
  'g07 0.9945462415145457 recent',
  'g01 1.6506386493567358 follows',
  'g12 0.8880550145036724 follows',
  'g10 0.6126001154641545 popular',
  'g06 0.42503309391422284 recent',
  'g08 0.14393988568688373 recent',
]
