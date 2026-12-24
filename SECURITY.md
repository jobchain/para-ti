# Security policy

## Reporting a vulnerability

Please report vulnerabilities privately by email to **contact@jobchain.com**. Do not open a public issue.

Include a description of the problem, steps to reproduce it and the affected version or commit. We will acknowledge
your report, keep you informed while we work on a fix and credit you if you wish.

## Scope

para-ti is a pure ranking library: it has no network code, no storage and no runtime dependencies. Relevant reports
include, for example, inputs that make the pipeline crash or hang, stage reports or errors that leak data passed in by
the caller, or results that break the documented guarantees (filters that let removed items through, non-deterministic
order).

## Supported versions

Only the latest released version receives security fixes.
