# Changelog

All notable changes to this project are documented in this file. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project uses [Semantic Versioning](https://semver.org/).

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
