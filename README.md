# para-ti

A small, transparent **"For you" feed ranker** in plain TypeScript, with no runtime dependencies.

"Para ti" is Spanish for "for you". The library has two layers:

1. **A staged recommendation pipeline** (`runPipeline`): query hydration → candidate sources → candidate hydration →
   filters → scorers → selector → side effects, with parallelism, per-stage deadlines, error isolation and per-stage
   reports for metrics.
2. **The "Para ti" ranker** built on top of it, with two ways to score to choose from: a weighted sum of a few
   interpretable "predicted actions", or [how much more than usual](#the-interest-model) you react to posts like this. Plus author
   diversity, and a **"Why am I seeing this?"** reason for every item.

It is storage-agnostic: you plug in where candidates and viewer data come from; the library decides the order.

> **Credit.** The design is inspired by the open-source recommendation algorithm published by xAI / X
> ([xai-org/x-algorithm](https://github.com/xai-org/x-algorithm), Apache-2.0): a feed assembled in stages, scored as a
> weighted sum of predicted actions, and keeping "what can be shown" separate from "in which order". This is an
> independent TypeScript implementation; no code was copied. See [NOTICE](NOTICE).

## How it works

```
                 ┌──────────────────────┐
  query ───────► │ query hydrators      │  who the viewer follows, their history…
                 │ (parallel)           │  phases: start · beforeSources · withSources
                 └──────────┬───────────┘
                            ▼
                 ┌──────────────────────┐
                 │ sources (parallel)   │  in-network, out-of-network, popular…
                 └──────────┬───────────┘  concatenated in declaration order
                            ▼
                 ┌──────────────────────┐
                 │ hydrators (parallel) │  one patch per candidate (topics, counters, signals)
                 └──────────┬───────────┘
                            ▼
                 ┌──────────────────────┐
                 │ filters (in order)   │  may only remove: already seen, "not interested"…
                 └──────────┬───────────┘
                            ▼
                 ┌──────────────────────┐
                 │ scorers (in order)   │  weighted sum of predicted actions + reason
                 └──────────┬───────────┘
                            ▼
                 ┌──────────────────────┐
                 │ selector             │  total order + author diversity
                 └──────────┬───────────┘
                            ▼
                        selected ──────► side effects (cache, counters; not awaited)
```

| Stage           | What it does                                                                                                   | If it fails                                                                         |
| --------------- | -------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------- |
| `QueryHydrator` | Completes the query with what is known about the viewer. `withSources` runs alongside sources; `start` at once | Skipped, unless `critical: true`                                                    |
| `Source`        | Fetches candidates. Several in parallel, concatenated in declaration order                                     | Skipped, unless `critical: true`. If **all** sources fail, the pipeline fails       |
| `Hydrator`      | Adds data to every candidate (one patch per candidate, same length and order)                                  | Skipped (candidates stay without that data), unless `critical: true`                |
| `Filter`        | Removes candidates, in order. Adding, repeating or reordering is a contract violation (`StageContract`)        | **Critical by default** (it may protect something); `critical: false` skips it      |
| `Scorer`        | Scores (and explains), in order                                                                                | Always critical                                                                     |
| `Selector`      | Final order (score, diversity) and optional truncation                                                         | Always critical                                                                     |
| `SideEffect`    | Does something with the result without delaying it                                                             | Reported, never thrown                                                              |

`runPipeline` returns the selected items, one `StageReport` per stage (name, kind, status, milliseconds, candidates in
and out, error label) and `degraded: true` when a non-critical stage was skipped. Reports never contain ids or error
messages, only the error name and code, so they can go straight to metrics and logs. Query hydrators,
sources and hydrators accept `timeoutMs`; a stage that misses its deadline counts as failed (`StageTimeout`).
Every stage can opt out per request with `enabled(query)`; if `enabled` throws, that is a stage failure, never a silent skip.

## Scoring

Each candidate gets four components in `[0, 1]` and a score that is their weighted sum
(`weightedSum`, summed in a fixed order so results are reproducible bit for bit on a given JavaScript engine; see
`test/golden.test.ts`):

| Action           | Estimates                                                          | Signed in | Anonymous |
| ---------------- | ------------------------------------------------------------------ | --------: | --------: |
| `affinity` (A)   | that you engage with the author: `1 − e^(−points/5)`               |      0.40 |         0 |
| `engagement` (E) | that the post engages people: interaction rate with a Bayesian prior |      0.25 |      0.50 |
| `freshness` (F)  | that it is still of interest: half-life of 36 h                    |      0.25 |      0.50 |
| `topic` (T)      | that the topic is one of yours (share of your top tag)             |      0.10 |         0 |

Then:

- **Already seen:** the score is multiplied by `0.7` per time the viewer already saw the post, and posts seen
  `maxSeen` (3) times or more are filtered out.
- **Author diversity:** at most `maxSameAuthorRun` (1) consecutive posts per author and `maxPerAuthorInWindow` (3)
  per author in any `authorWindow` (10) consecutive posts, as long as there is an alternative. Nothing is removed.
- **Deterministic:** no clock (`now` is part of the query), no randomness, and ties are broken by date, then id.

All weights and constants live in [`src/para-ti/config.ts`](src/para-ti/config.ts). They are code constants on
purpose: changing them is a product decision that deserves a reviewed pull request. When a trained model is
available, the components can become real probabilities (like, comment, watch to the end, "not interested" with a
negative weight…) and nothing else in the pipeline changes.

### Supported signals

| Signal                          | Where it goes                         | Effect                                                         |
| ------------------------------- | ------------------------------------- | -------------------------------------------------------------- |
| follows, subscriptions          | `ParaTiQuery.followed` / `subscribed` | affinity; reason `follows` / `subscribed`                      |
| likes, comments, saves, tips    | `ParaTiQuery.authorInteractions`      | affinity towards the author                                    |
| post counters                   | `Candidate.likes/comments/saves/tips/views` | engagement                                             |
| topic profile                   | `ParaTiQuery.tagProfile`              | topic match; reason `topic`                                    |
| times already seen              | `Candidate.seen`                      | decay and `seen` filter                                        |
| qualified views (watch time)    | `Candidate.qualifiedViews`            | engagement (worth half a like)                                 |
| "See less of @author"           | `ParaTiQuery.seeLessAuthors`          | lowers affinity and score; fades with a 30-day half-life       |
| "Not interested"                | `ParaTiCandidate.notInterested`       | removes the post                                               |
| times shown and reactions       | `ParaTiQuery.interests`               | [interest model](#the-interest-model) only: taste and author   |
| time spent on each post         | `ParaTiQuery.interests` (`looks`)     | [interest model](#the-interest-model) only: taste              |

Qualified views, "See less" and "Not interested" are optional engagement signals and only apply when the query has `signals: true`. Without them the
score is exactly the same as before, bit for bit.

**Blocked and muted authors** are not a ranking signal: exclude them in your sources or add your own `Filter`; the
ranker does not know about them.

### "Why am I seeing this?"

Every selected item carries a `FeedReason` computed from the same components that decide the order: `subscribed`,
`follows`, or the component that contributes the most (`author_affinity`, `topic` with the tag and its origin,
`popular`, `recent`). Anonymous viewers only get `popular` or `recent`. Your client renders the text.

## The interest model

Since 0.3.0 there is a second way to score, `interestRankingStages`: same stages, filters and reasons, another scorer.
The weighted sum of above is still there and has not changed; choose one or the other.

The weighted sum counts what you did: with 40 reactions to posts of a section, 30 of them about jazz, a jazz post and a
golf post of that section get the same score, because the section always collects the most reactions. And a topic you are
shown a lot looks like a favourite just because it is shown a lot. The interest model measures the **rate**, reactions
divided by times shown, and compares it with what is usual for you:

```
score = (taste × author) × relation × √quality × freshness^0.3
```

| Factor      | 1 means                               | How it is measured                                                                        |
| ----------- | ------------------------------------- | ----------------------------------------------------------------------------------------- |
| `taste`     | these topics interest you as usual    | rate of its topics; with little evidence, that of its section; with none, your usual one  |
| `author`    | what their topics explain, no more    | your reactions to the author against the ones expected from what they write about         |
| `relation`  | no relation                           | 2 if you follow them, 3 if you are subscribed                                             |
| `quality`   | people react to it as to any other    | the same rate with a prior as the weighted sum                                            |
| `freshness` | just published                        | the same half-life, softened: with 36 h, the score halves every 120 h                     |

- **No factor wins alone.** `taste` and `author` together multiply or divide by 6 at most, and quality by 2: a viral post
  never counts for more than twice one with the average rate, and inflating the views of a rival cannot sink them. This limits
  bought likes, it does not detect them: catch those before the counters reach the ranker.
- **Little history, little opinion.** Ten times shown weigh as much as what is assumed without evidence, and more are
  needed the less you react: silence says little about somebody who only looks. A new viewer gets follows, quality and
  freshness; a new author starts at 1, not below.
- **What you pay for stays.** What was learned about you (`taste` × `author`) can raise the posts of somebody you are
  subscribed to, never lower them. Nor do your "Not interested" answers, beyond hiding their own post: to get less of an
  author you pay for, there is "See less of @author". Age, low quality and "already seen" lower them as any other post.
- **A tip is the strongest reaction, whatever its amount.** A comment or a save counts as two likes and a paid tip as
  three, both for your tastes and for the quality of a post. The ranker takes the number of tips and has no field for the
  amount: a big tip does not buy more reach than a small one. In `Candidate.tips`, count people and not payments, or
  splitting one tip into many would.
- **Tastes change.** What you were shown and did loses half its weight every 45 days.
- **"Not interested" teaches** if you pass the `rejections`: it counts as 5 more times shown without a reaction, or
  more if you rarely react, for the author and the topics (for the section, only if the post has no topics).
- **Time also teaches, less than an answer** (since 0.4.0, if you pass the `looks`). Most people look and never react. A
  look much longer than is usual *for that person* is worth up to 0.3 of a like, for the topics of the post only. The
  `author` factor is the same with and without it, because holding the attention is easier than being liked and
  clickbait lives on it. The scale is logarithmic and bounded, so a phone left open is one long look and no more. Like a
  reaction, a look counts once, however many times the post is shown again, and fades with its own age. What was
  rejected gets nothing, however long it was looked at, and a time shown without a look counts as an ordinary one. A
  look at a rejected post, or at one that is not in `shown` and got no reaction, only helps to know how long that person
  usually looks. With few looks all of this weighs less. The reason `topic` can come from the time alone.
- **"Already seen" and "See less of @author"** lower the score as in the weighted sum. "See less" fades at the same pace,
  but here, meanwhile, it also lets what was learned lower an author you are subscribed to.
- **Topic variety.** At most 4 posts of the same topic in any 10, unless the alternative scores less than 70 %
  or is more than 500 posts away (`maxPerTopicInWindow`; the weighted sum accepts it too, off by default).

```ts
const query: ParaTiQuery = {
  ...anonymousQuery(now),
  viewerId: 'viewer-1',
  personalised: true,
  signals: true, // "Not interested" also hides its own post (`ParaTiCandidate.notInterested`)
  followed,
  subscribed,
  // Facts: { postId, authorId, tags, at }, and `kind` in the interactions. `tags` as `tagsOf` returns them.
  interests: learnInterests({ now, shown, interactions, rejections, looks }), // `looks`: the same facts, with `seconds`
}
const definition = { sources, ...interestRankingStages(INTEREST_DEFAULTS) }
```

`shown` is every time a post was put in front of the viewer: really seen if you know it, served if you do not. It must
cover the same period as the other lists, or old reactions will look like a rate of 100 %. Leave out the viewer's own
posts. This model does not read `authorInteractions` nor `tagProfile`, and `rejections` and `looks` teach whenever you
pass them, whatever `signals` says: to switch the time off, do not pass `looks`.

If you pass `looks`:

- **They may cover less than `shown`**: you keep them for fewer days, or some apps do not measure them. What you do not
  keep does not teach: in the bench, for people who hardly react, three days of `looks` gave half the gain of keeping
  them for the whole run (three weeks). Weigh that against [privacy](#privacy) and choose the shortest term that works.
- **Give `expectedSeconds`** if you know the length of the post, so that a long one is not taken for an interesting one.
  Work it out from the content, with a sensible minimum (say, 3 seconds): if the author could declare it, a very short
  one would make every look seem long.
- **Measure attention, not presence.** Stop the clock when the app is in the background or nobody touches it, and count
  a video that repeats itself as one view.
- **Keep the topics under control.** The time teaches about topics, so an author who holds the attention and tags every
  post with a popular topic takes advantage of what others earned. Use a closed vocabulary, or check the tags.
- **What limits the damage** if somebody tries anyway: a person's looks only change that same person's feed, on a
  logarithmic scale, for up to 0.3 of a like each, and `taste` and `author` together never go beyond 6. It limits
  clickbait, it does not detect it: the [bench](bench/README.md) shows how much of it gets in.
- **It is personal data**: see [Privacy](#privacy).

`npm run bench` compares both models in a simulated network ([`bench/`](bench/README.md)): people enjoy more what they
look at with the interest model in all its scenarios, at the price of a bit less variety. They are invented people: the
bench finds faults, it does not tell how much real people will like it.

## Quick start

Install: `npm install github:jobchain/para-ti`

Not published to npm yet: npm installs it from git and builds `dist/` through the `prepare` script. From a local clone,
`npm install ../para-ti` works too.

ESM only, with type declarations. Node.js 24 or later (or any ES2022 runtime with `setTimeout`). CommonJS projects
load it with `require('@jobchain/para-ti')`: Node.js 24 can `require()` an ES module, and the package has no top-level
`await` (CI checks it).

```ts
import {
  anonymousQuery,
  PARA_TI_DEFAULTS,
  type ParaTiCandidate,
  type ParaTiQuery,
  paraTiRankingStages,
  runPipeline,
  tagsOf,
} from '@jobchain/para-ti'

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
```

Run it with `npm run example`. A real deployment replaces the in-memory source with its own sources and hydrators
(see [`src/core/stages.ts`](src/core/stages.ts)) and reuses `paraTiRankingStages` for the ranking part.

**Your own fields.** `ParaTiQuery` and `ParaTiCandidate` can be extended (`interface MyCandidate extends
ParaTiCandidate { title: string }`). Every stage factory is generic, so pass your types once and they flow through to
the result: `paraTiRankingStages<MyQuery, MyCandidate>(PARA_TI_DEFAULTS)`.

## Around the ranker

Three optional, pure helpers for what usually sits around the ranking stages (all exported since 0.2.0; none of
them changes `paraTiRankingStages`):

- **One content, once** (`oneContentOnceFilter`, stage name `one-content-once`). If your product has reposts (copies
  of a post), set `contentId` on each copy (`ContentCandidate`: the id of the original at the start of the chain of
  copies; an empty `contentId` counts as none) after checking the chain in your own hydrator. The filter groups the
  candidates by content and keeps one per group, in the position it already had, chosen by a total order that does
  not depend on arrival order (`compareRepresentatives`): by someone you follow or subscribe to, on a personalised
  query (on a copy, whoever reposted it) > the original > the most recent > the greater id. For a group of copies,
  "already seen" adds up across the copies (the highest count of each distinct id, so a post that two sources
  returned is not counted twice) and "Not interested" on any copy removes the whole group. The candidate that stays
  keeps its own `seen` (a filter does not change candidates), so the seen decay and the `seen` filter after it use
  that count. A content without copies is left alone, duplicates of the same id included, so without reposts the
  result is the same as without the filter. Put it before the ranking filters:
  `filters: [oneContentOnceFilter(config.maxSeen), ...stages.filters]`.
- **"Already seen" by time windows** (`seenBucketOf`, `countSeenBuckets`). Count `Candidate.seen` as the number of
  distinct windows in which a post was served, so that opening the app ten times in one afternoon counts once. Windows
  are fixed in UTC (`floor(ms / length)`) and their length must divide 24 hours (`isSeenBucketHours`,
  `SEEN_BUCKET_HOURS_ALLOWED`; `SEEN_BUCKET_HOURS_DEFAULT` is a starting point, today 6, so edges fall at 00, 06, 12
  and 18 h UTC); anything else throws a `RangeError`.
- **Reason for a second, older list** (`tailReason`). If you rank a second list of older posts and append it after the
  main one, its posts are not `recent`: `tailReason` turns `recent` (or a missing reason) into `popular` and leaves
  every other reason as it is.

## How Jobchain runs it

Jobchain uses this package for its "Para ti" feed (news, videos and audio). Around the core, the service applies
these rules; the numbers are its default configuration:

- **Posts limited by the risk analysis are not recommended.** Posts are analysed for risk after publication; a post
  marked high-risk is not recommended in "Para ti" (personal or anonymous), but stays on the author's profile, in the
  following feed and when opened directly. Each page is checked again when served, because the analysis may finish
  after the ranking.
- **Blocks in both directions, also with the original author of a repost.** Nobody you blocked or who blocked you is
  recommended to you, neither as the author nor, on a repost, as the author of the original. A repost is only
  recommended after checking its whole chain of copies up to the original (at most 5 hops): every post in it still
  exists, is published, not hidden, not limited, still public and not by an excluded author. If a chain fails the
  check, that repost is dropped; if the chains cannot be read, all reposts are dropped and the rest of the feed is
  served.
- **One content, once**, with the same rule as `oneContentOnceFilter` above (the service runs its own equivalent
  code today).
- **"Already seen" = distinct 6-hour windows.** A post served to you in 3 different 6-hour UTC windows is no longer
  recommended (each earlier window multiplies its score by 0.7). With the optional engagement signals on, for people
  whose app reports impressions, each real impression counts instead.
- **A second list behind the first.** If fewer than 100 candidates are left after the filters in the 14-day window, a
  second list with the posts from before the window, up to 60 days old, is ranked separately with the same stages
  and appended after it. If the window reached its cap of candidates, the second list continues right after the
  window's last post instead, so nothing is skipped. It never repeats a candidate of the first list, and its posts
  are never `recent` (the same rule as `tailReason`).
- **Audio: 168-hour half-life** for freshness (36 hours everywhere else).
- **Signal retention.** Dwell time and playback progress: 3 days. The "qualified views" derived from them (that you
  really watched or read a post): 90 days. Impressions: 63 days (60 days, the oldest post that can be shown, plus
  margins). "Not interested" and "See less of @author": 90 days. The history of posts served to you: 90 days. All of
  it is erased when you delete your account.
- **Metrics only with totals.** The feed's own logs and metrics carry counts, timings and aggregated reasons, never
  the ids of people, posts or authors.

## Public API

Everything exported from the package entry point ([`src/index.ts`](src/index.ts), an explicit list) is the public API
and follows semantic versioning; before 1.0, breaking changes bump the minor version and are listed in the
[CHANGELOG](CHANGELOG.md). Anything else under `src/` (individual scoring helpers, internal constants) is an
implementation detail: read it, but do not import it by path.

### Stable names

Some values are visible to callers even though they are not exported symbols, and callers do depend on them (stage
reports feed metrics and dashboards; tags end up in stored profiles). They are part of the same contract: changing
one is a breaking change.

| What                                       | Value                                                                       |
| ------------------------------------------ | --------------------------------------------------------------------------- |
| Stage names (`StageReport.name`)           | `seen` and `not-interested` (filters), `weighted-sum` and `interest` (scorers), `author-diversity` (selector); `one-content-once` (`oneContentOnceFilter`) |
| Accepted seen window lengths               | at least 1, 2, 3, 4, 6, 8, 12 and 24 hours (`isSeenBucketHours`); the default is not part of it |
| Section tag prefix (`SECTION_TAG_PREFIX`)  | `section:`                                                                  |
| Reason codes (`FeedReasonCode`)            | `subscribed`, `follows`, `author_affinity`, `topic`, `popular`, `recent`    |

`test/public-api.test.ts` pins them. Error messages are not part of the contract: match errors with `instanceof` or
their `name`, never by message.

## What this library does NOT include

- **Storage.** No database, cache or queue code. Sources and hydrators are yours.
- **Event collection.** It does not collect impressions, clicks or watch time; it only reads the facts and
  counters you pass in.
- **Blocking and muting.** The ranker does not know about blocked or muted authors: exclude them in your sources or
  add your own `Filter`.
- **A trained model.** The weighted sum is a set of interpretable heuristics and the interest model only counts, per
  viewer; the design leaves room for one.

## Privacy

Events stay on your servers: the library has no network code, no telemetry and no dependencies, so it never sends
data anywhere. Stage reports carry names, timings and counts, never ids or error messages.

What you pass in is still personal data, and you are responsible for it. The time somebody spends on each post says a lot
about them, also when they never react on purpose. If you collect it:

- have a legal basis for it, and tell people in plain words that it is measured and what for;
- keep the minimum, for a fixed term, and delete it with the account;
- let people switch it off: without `looks` the model works as before, with the answers only;
- keep it out of logs and metrics, and do not use it for anything else. Think twice about sensitive topics (health,
  religion, politics, sexuality) and about minors: there, better not to pass it.

This is what the design asks for, not legal advice.

## Development

Development needs Node.js 24 or later; CI runs on Node.js 24 and 26.

```sh
npm ci
npm test               # compiles with tsc and runs node:test
npm run typecheck
npm run build          # emits dist/ (JS + .d.ts)
npm run bench          # compares this version with v0.2.0 in a simulated network (bench/README.md)
npm run check:history  # before a push or release: the same scan over the whole git history
```

The only dev dependencies are `typescript` and `@types/node`. `test/boundary.test.ts` keeps `src/` self-contained (no
imports from outside `src/`, no Node-only globals, no runtime dependencies) and scans every published file for
references that have no place in a generic library (storage engines, server frameworks, internal hosts, paths and
flag names, credentials, addresses). That test only sees the current files;
`npm run check:history` applies the same rules to every version of every file and to every commit message, because a
push publishes the whole history.

## Contributing

Issues and pull requests are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md). To report a vulnerability,
follow [SECURITY.md](SECURITY.md) instead of opening a public issue.

## License

[Apache License 2.0](LICENSE). Copyright 2026 Jobchain GmbH. See [NOTICE](NOTICE) for attributions.
