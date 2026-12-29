# Changelog

All notable changes to this project are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

## [0.4.0] - 2026-12-29

Additive release: without `looks`, the interest model gives exactly the same scores as 0.3.0.

### Added

- The interest model can learn from the time spent on each post: `ViewerHistory.looks` and the `ViewerLook` type. It
  helps most with people who look and hardly ever react. Each look is compared with what is usual for that person (and
  with the length of the post, if known), is worth up to 0.3 of a like and only teaches about topics: the `author` factor
  is the same with and without it.
- `ViewerInterests.reactionRate`: the usual rate without the time spent. Only matters to whoever builds that object by
  hand instead of with `learnInterests`, which was never supported, or keeps one made by another version: make it again.
- README: what collecting the time spent asks of whoever does it (privacy, and how to measure it without being cheated).
- `npm run bench` has a `+no+watch` ranker, watch time for its simulated people, and the scenarios `clickbait`,
  `useless-time`, `quiet-clickbait`, `quiet-useless-time`, `quiet-no-lengths` and `quiet-3-days`.

## [0.3.0] - 2026-12-27

Additive release: the weighted sum does not change (its golden values and tests are the same).

### Added

- The interest model, a second way to score: `interestRankingStages`, `interestScorer` (stage name `interest`),
  `INTEREST_DEFAULTS`, `learnInterests` and `ParaTiQuery.interests`. It multiplies ratios against what is usual for the
  viewer, measured as reactions divided by times shown, instead of adding up counts. It fixes two faults of the weighted
  sum: the section hid the topic, and what was shown a lot looked like a favourite. "Not interested" answers can teach
  about the topic and the author, and tastes fade with a 45-day half-life. Taste and author together, and quality, have
  an upper and a lower limit; the first two never lower an author the viewer is subscribed to, unless they asked to
  see less of them.
- Topic variety in the selector: `ParaTiConfig.maxPerTopicInWindow` (optional; 4 in `INTEREST_DEFAULTS`, no limit in
  `PARA_TI_DEFAULTS`).
- `npm run bench`: compares this version with a published one in a simulated network (`bench/`, not part of the package).

## [0.2.0] - 2026-12-26

Additive release: nothing that existed changes behaviour (the golden values and every earlier test are unchanged).

### Added

- "One content, once": `oneContentOnceFilter` (stage name `one-content-once`), `compareRepresentatives`,
  `contentKeyOf` and the `ContentCandidate` type (`contentId` on copies; an empty one counts as none). Groups copies
  of the same content and keeps one, chosen by a total order independent of arrival order (being in your network only
  counts on a personalised query); "already seen" adds the highest count of each distinct id and "Not interested"
  counts per group, while the candidate that stays keeps its own `seen`. The same post brought twice by different
  sources is not a copy and is left alone. Not part of `paraTiRankingStages`: add it before the ranking filters.
- "Already seen" by fixed UTC time windows: `seenBucketOf`, `countSeenBuckets`, `isSeenBucketHours`,
  `SEEN_BUCKET_HOURS_ALLOWED` (the divisors of 24) and `SEEN_BUCKET_HOURS_DEFAULT` (a starting point, not part of the
  contract). Invalid lengths or times throw a `RangeError`.
- `tailReason`: the reason for a post of a second, older list appended after the main one (`recent` or no reason
  becomes `popular`).
- README: "Around the ranker" and "How Jobchain runs it" (the rules the service applies around the core);
  the stable names now include `one-content-once` and the window lengths that are accepted at least.

## [0.1.0] - 2026-12-24

### Added

- Staged recommendation pipeline (`runPipeline`): query hydrators (`start`, `beforeSources`, `withSources` phases),
  sources, hydrators, filters, scorers, selector and side effects; per-stage deadlines, error isolation, `degraded`
  flag and data-free stage reports.
- Weighted sum of predicted actions (`weightedSum`, `contributions`), reproducible bit for bit.
- "Para ti" ranker: affinity, engagement with a Bayesian prior, freshness and topic match; seen decay and filter;
  author diversity; optional engagement signals ("Not interested", "See less of @author", qualified views).
- "Why am I seeing this?" reasons (`explain`).
- Generic ranking stages: `ParaTiQuery` and `ParaTiCandidate` can be extended with your own fields
  (`paraTiRankingStages<MyQuery, MyCandidate>(config)`).
- Explicit public API in `src/index.ts`; everything else is internal.
- Tests with `node:test`, including golden values, determinism and a runnable README example.
- `npm run check:history`: the boundary scan applied to the whole git history and commit messages.
- Continuous integration on GitHub Actions with Node.js 24 and 26. Requires Node.js 24 or later.

### Packaging

- Package metadata (`repository`, `homepage`, `bugs`) and the "Stable names" contract in the README: stage names,
  the `section:` tag prefix and the reason codes are covered by semver and pinned by `test/public-api.test.ts`.
- ESM only; CommonJS consumers on Node.js 24 or later load it with `require()` (checked in CI).
