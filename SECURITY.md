# Security policy

## Reporting a vulnerability

Please report vulnerabilities **privately**. Do not open a public issue, pull request or discussion.

1. **Preferred:** use GitHub's private vulnerability reporting: the **"Report a vulnerability"** button in the
   [Security tab](https://github.com/jobchain/para-ti/security/advisories/new) of this repository. The report stays
   private between you and the maintainers, and a fix can be prepared in a private fork.
2. **Alternative:** email **contact@jobchain.com** if you cannot use GitHub.

Include a description of the problem, steps to reproduce it and the affected version or commit.

## What to expect

- We aim to acknowledge your report within **5 business days** and to give you a first assessment (whether we can
  reproduce it and how severe we think it is) within **15 business days**.
- We keep you informed while we work on a fix and agree on a disclosure date with you. When a fix is released, we
  publish a GitHub security advisory and credit you if you wish.
- These are targets, not guarantees: this is a small project maintained by a small team.

## Scope

para-ti is a pure ranking library: it has no network code, no storage and no runtime dependencies. Relevant reports
include, for example, inputs that make the pipeline crash or hang, stage reports or errors that leak data passed in by
the caller, or results that break the documented guarantees (filters that let removed items through, non-deterministic
order).

Out of scope: vulnerabilities in the dev dependencies that do not affect the published package, and issues in
applications that use the library (report those to the application's owner).

## Supported versions

Only the latest released version receives security fixes.
