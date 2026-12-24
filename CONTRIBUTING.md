# Contributing

Thanks for your interest in para-ti.

## Before you start

- For anything larger than a small fix, open an issue first so we can agree on the approach.
- Keep the library small: no runtime dependencies, no I/O, no storage code. `test/boundary.test.ts` enforces this.
- Changing default weights or constants in `src/para-ti/config.ts` is a product decision: explain the reason and the
  expected effect in the pull request.

## Workflow

Development needs Node.js 24 or later (the test script relies on `node --test` with a glob). CI runs on Node.js 24
and 26 (`.github/workflows/ci.yml`).

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run example
```

- Add or update tests in the same pull request as the code change (`node:test`, under `test/`).
- Keep the ranking deterministic: no clocks (`now` comes from the query) and no randomness.
- Code, comments and docs are in English.
- Describe user-visible changes in `CHANGELOG.md`.

## Releasing

Before the first push and before every release:

1. `npm run typecheck && npm test && npm run build`.
2. `npm run check:history`: the boundary scan of `npm test` only sees the current files, while a push publishes every
   commit. This check scans every version of every file and every commit message with the same rules.
3. Update `CHANGELOG.md` and the version in `package.json`.

## License of contributions

By submitting a contribution you agree that it is licensed under the Apache License 2.0, as described in section 5 of
the [LICENSE](LICENSE).

## Security

Please do not report vulnerabilities in public issues; see [SECURITY.md](SECURITY.md).
