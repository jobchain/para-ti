/**
 * Runs a pipeline (see stages.ts): stage order, parallelism, error isolation and timings.
 *
 * Contract:
 * - Pre: `definition.sources` and `definition.scorers` are not empty.
 * - Post (success): `selected` comes from the selector; every stage has an entry in `stages` (also the ones that failed
 *   or did not run; candidate hydrators with no candidates are `ok` with 0 in and 0 out); `degraded` = some
 *   non-critical stage failed and was skipped (except those with `degradesOnFailure: false`, which are only `failed`).
 * - Error (`PipelineError`): a critical stage failed, or every source failed. Nothing half-done: the caller decides
 *   what to do (e.g. serve a fallback order).
 * - Side effects are NOT awaited: `sideEffects` resolves when they finish and never rejects (a failure, including one
 *   in `enabled`, is reported as `failed`).
 * - A filter that returns something that is not a subsequence of its input (adds, repeats or reorders) fails with
 *   `StageContractError`, like a hydrator or a scorer that changes the length.
 * - If `enabled` throws, it counts as a stage failure (never silently "disabled"): a critical stage fails the pipeline
 *   and a non-critical one is reported as `failed` and skipped, exactly as if it had failed while running.
 * - `enabled` sees the query the stage will see: `start` and `beforeSources` query hydrators, the initial one;
 *   `withSources` query hydrators and sources, the one completed by the `beforeSources` hydrators; the rest, the full one.
 */
import type { Filter, Hydrator, PipelineDefinition, QueryHydrator, Scored, Source, StageKind } from './stages.js'

export type StageStatus = 'ok' | 'failed' | 'disabled'

/** What is known about each stage once it finishes. Nobody's data: names, timings and counts. */
export interface StageReport {
  kind: StageKind
  name: string
  status: StageStatus
  /** Time spent in that stage (parallel stages are measured separately). */
  ms: number
  /** Candidates in and out (sources: only `output`). */
  input?: number
  output?: number
  /**
   * What failed, without the message: only the error name and, if present, its code (`DbError code=E_DUPLICATE`,
   * `StageTimeout`). Error messages from storage and other services often carry values (keys, ids, user input) and
   * this goes to metrics and logs.
   */
  error?: string
}

export interface PipelineResult<Q, C, R> {
  /** The hydrated query. */
  query: Q
  /** Selector output, in order. */
  selected: Array<Scored<C, R>>
  /** Candidates returned by the sources (before filtering). */
  candidates: number
  stages: StageReport[]
  /** Some non-critical stage failed and was skipped (those with `degradesOnFailure: false` do not count). */
  degraded: boolean
  msTotal: number
  /** Resolves when the side effects finish (never rejects). */
  sideEffects: Promise<StageReport[]>
}

export interface PipelineOptions {
  /**
   * Clock in milliseconds used for measurements. Defaults to `Date.now` (available everywhere); for more precision
   * pass `() => performance.now()`.
   */
  clock?: () => number
  /** Called with every stage when it finishes (metrics, logs). A failure here does not affect the pipeline. */
  onStage?: (report: StageReport) => void
}

/** A critical stage failed (or every source did). `cause` is the original error. */
export class PipelineError extends Error {
  readonly kind: StageKind
  readonly stage: string
  override readonly cause: unknown

  constructor(kind: StageKind, stage: string, cause: unknown) {
    // Without the original message (it may contain data): only its name and code. `cause` has all of it.
    super(`pipeline: ${kind} "${stage}" failed: ${errorLabel(cause)}`)
    this.name = 'PipelineError'
    this.kind = kind
    this.stage = stage
    this.cause = cause
  }
}

/** A stage with `timeoutMs` that did not finish in time. */
export class StageTimeoutError extends Error {
  readonly ms: number

  constructor(ms: number) {
    super(`stage took longer than ${ms} ms`)
    this.name = 'StageTimeout'
    this.ms = ms
  }
}

/** A stage returned something that breaks its contract (e.g. a different number of patches than candidates). */
export class StageContractError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'StageContract'
  }
}

/**
 * Describes an error without its message: `name` and, if present, ` code=…` (numbers or short words only). For logs
 * and metrics: error messages from storage and other services often carry values (keys, ids, user input).
 */
export function errorLabel(error: unknown): string {
  if (!(error instanceof Error)) return 'unknown'
  const name = /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(error.name) ? error.name : 'Error'
  const code: unknown = (error as { code?: unknown }).code
  const safeCode = typeof code === 'number' || (typeof code === 'string' && /^[A-Za-z0-9_]{1,32}$/.test(code)) ? ` code=${code}` : ''
  return `${name}${safeCode}`
}

const defaultClock = (): number => Date.now()

/** Waits for `work` at most `ms`; if it does not finish, rejects with `StageTimeoutError` (and `work` keeps going, unobserved). */
async function withinTimeout<T>(work: Promise<T>, ms: number | undefined): Promise<T> {
  if (ms === undefined || !Number.isFinite(ms) || ms <= 0) return work
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new StageTimeoutError(ms)), ms)
  })
  work.catch(() => undefined) // if it fails after the deadline, do not leave an "unhandled rejection"
  try {
    return await Promise.race([work, timeout])
  } finally {
    clearTimeout(timer)
  }
}

type Outcome<T> = { ok: true; value: T; report: StageReport } | { ok: false; error: unknown; report: StageReport }

export async function runPipeline<Q extends object, C extends object, R>(
  definition: PipelineDefinition<Q, C, R>,
  initialQuery: Q,
  options: PipelineOptions = {},
): Promise<PipelineResult<Q, C, R>> {
  if (definition.sources.length === 0 || definition.scorers.length === 0) {
    throw new Error('pipeline: at least one source and one scorer are required')
  }
  const clock = options.clock ?? defaultClock
  const started = clock()
  const stages: StageReport[] = []
  const report = (entry: StageReport): void => {
    // Side effects finish after the result is returned: they only go to `onStage` and `sideEffects`.
    if (entry.kind !== 'side_effect') {
      stages.push(entry)
    }
    try {
      options.onStage?.(entry)
    } catch {
      // Metrics never bring the pipeline down.
    }
  }
  /** Runs `work` measuring its time; reports and returns the error instead of throwing it. */
  const timed = async <T>(kind: StageKind, name: string, work: () => Promise<T> | T, input?: number, timeoutMs?: number): Promise<Outcome<T>> => {
    const t0 = clock()
    const counts = input !== undefined ? { input } : {}
    try {
      const value = await withinTimeout(Promise.resolve().then(work), timeoutMs)
      const entry: StageReport = { kind, name, status: 'ok', ms: clock() - t0, ...counts, ...(Array.isArray(value) ? { output: value.length } : {}) }
      report(entry)
      return { ok: true, value, report: entry }
    } catch (error) {
      const entry: StageReport = { kind, name, status: 'failed', ms: clock() - t0, ...counts, error: errorLabel(error) }
      report(entry)
      return { ok: false, error, report: entry }
    }
  }
  const skip = (kind: StageKind, name: string) => report({ kind, name, status: 'disabled', ms: 0 })
  let degraded = false
  /** A non-critical stage failed and is skipped: does it count as degraded? */
  const skipped = (stage: { degradesOnFailure?: boolean }) => {
    if (stage.degradesOnFailure !== false) degraded = true
  }
  /**
   * Does this stage run for this query? If `enabled` throws, that is a stage failure: critical ⇒ `PipelineError`;
   * non-critical ⇒ `failed` and skipped (as if it had failed while running), and recorded in `failures` for callers
   * that need to tell it apart from a disabled stage (sources: if all of them fail, the pipeline fails).
   */
  const isEnabled = <S extends { name: string; enabled?(query: Q): boolean; degradesOnFailure?: boolean }>(
    stage: S,
    current: Q,
    kind: StageKind,
    critical: boolean,
    failures?: Array<{ name: string; error: unknown }>,
  ): boolean => {
    let enabled: boolean
    try {
      enabled = stage.enabled === undefined || stage.enabled(current)
    } catch (error) {
      if (critical) throw new PipelineError(kind, stage.name, error)
      report({ kind, name: stage.name, status: 'failed', ms: 0, error: errorLabel(error) })
      skipped(stage)
      failures?.push({ name: stage.name, error })
      return false
    }
    if (!enabled) skip(kind, stage.name)
    return enabled
  }

  // 1. Query: `start` hydrators begin right away (with the initial query); `beforeSources` ones are awaited before the
  //    sources; `withSources` ones run alongside the sources. They are merged by phase (beforeSources → start →
  //    withSources) and, within each phase, in declaration order. Each one's `enabled` sees the query it will run with
  //    (`withSources` ones, the query completed by the `beforeSources` hydrators).
  let query: Q = initialQuery
  const declared = definition.queryHydrators ?? []
  const phaseOf = (stage: QueryHydrator<Q>) => stage.phase ?? 'beforeSources'
  const firstPhase = declared.filter(
    (stage) => phaseOf(stage) !== 'withSources' && isEnabled(stage, initialQuery, 'query_hydrator', stage.critical === true),
  )
  const runQueryHydrators = async (list: ReadonlyArray<QueryHydrator<Q>>, base: Q): Promise<Array<Partial<Q>>> => {
    const results = await Promise.all(list.map((stage) => timed('query_hydrator', stage.name, () => stage.hydrate(base), undefined, stage.timeoutMs)))
    const patches: Array<Partial<Q>> = []
    results.forEach((result, i) => {
      if (result.ok) {
        patches.push(result.value)
      } else if (list[i].critical === true) {
        throw new PipelineError('query_hydrator', list[i].name, result.error)
      } else {
        skipped(list[i])
      }
    })
    return patches
  }
  const early = firstPhase.filter((stage) => phaseOf(stage) === 'start')
  const before = firstPhase.filter((stage) => phaseOf(stage) === 'beforeSources')
  const earlyPromise = runQueryHydrators(early, initialQuery)
  earlyPromise.catch(() => undefined) // awaited below; this avoids an "unhandled rejection" if it fails earlier
  query = Object.assign({}, query, ...(await runQueryHydrators(before, query)))
  const alongside = declared.filter((stage) => phaseOf(stage) === 'withSources' && isEnabled(stage, query, 'query_hydrator', stage.critical === true))

  // 2. Sources in parallel (plus the query hydration they do not need).
  const sourceEnabledFailures: Array<{ name: string; error: unknown }> = []
  const sources = definition.sources.filter((stage) => isEnabled(stage, query, 'source', stage.critical === true, sourceEnabledFailures))
  const queryForSources = query
  const alongsidePromise = runQueryHydrators(alongside, queryForSources)
  alongsidePromise.catch(() => undefined) // awaited below; this avoids an "unhandled rejection" if it fails earlier
  const fetched = await Promise.all(
    sources.map((stage: Source<Q, C>) => timed('source', stage.name, () => stage.fetch(queryForSources), undefined, stage.timeoutMs)),
  )
  let candidates: C[] = []
  let sourcesOk = 0
  fetched.forEach((result, i) => {
    if (result.ok) {
      sourcesOk++
      candidates = candidates.concat(result.value)
    } else if (sources[i].critical === true) {
      throw new PipelineError('source', sources[i].name, result.error)
    } else {
      skipped(sources[i])
    }
  })
  // If none succeeded and at least one failed (while running or in its `enabled`), the pipeline fails. All disabled:
  // no candidates, as usual.
  if (sourcesOk === 0 && (sources.length > 0 || sourceEnabledFailures.length > 0)) {
    const firstFailed = fetched.find((result) => !result.ok)
    const names = [...sourceEnabledFailures.map((failure) => failure.name), ...sources.map((stage) => stage.name)]
    throw new PipelineError('source', names.join('+'), firstFailed && !firstFailed.ok ? firstFailed.error : sourceEnabledFailures[0]?.error)
  }
  const earlyPatches = await earlyPromise
  query = Object.assign({}, query, ...earlyPatches, ...(await alongsidePromise))
  const sourced = candidates.length

  // 3. Hydrate candidates in parallel; patches applied in declaration order.
  const hydrators = (definition.hydrators ?? []).filter((stage) => isEnabled(stage, query, 'hydrator', stage.critical === true))
  if (candidates.length === 0) {
    // Nothing to hydrate: each one is reported as done with 0 (per-stage metrics do not go blank).
    for (const stage of hydrators) report({ kind: 'hydrator', name: stage.name, status: 'ok', ms: 0, input: 0, output: 0 })
  } else if (hydrators.length > 0) {
    const base = candidates
    const hydrated = await Promise.all(
      hydrators.map((stage: Hydrator<Q, C>) =>
        timed(
          'hydrator',
          stage.name,
          async () => {
            const patches = await stage.hydrate(query, base)
            if (patches.length !== base.length) {
              throw new StageContractError(`returned ${patches.length} patches for ${base.length} candidates`)
            }
            return patches
          },
          base.length,
          stage.timeoutMs,
        ),
      ),
    )
    const accepted: Array<ReadonlyArray<Partial<C>>> = []
    hydrated.forEach((result, i) => {
      if (result.ok) {
        accepted.push(result.value)
      } else if (hydrators[i].critical === true) {
        throw new PipelineError('hydrator', hydrators[i].name, result.error)
      } else {
        skipped(hydrators[i])
      }
    })
    if (accepted.length > 0) {
      candidates = base.map((candidate, index) => Object.assign({}, candidate, ...accepted.map((patches) => patches[index])))
    }
  }

  // 4. Filters in order.
  for (const stage of (definition.filters ?? []) as ReadonlyArray<Filter<Q, C>>) {
    if (!isEnabled(stage, query, 'filter', stage.critical !== false)) continue
    const input = candidates
    const result = await timed(
      'filter',
      stage.name,
      async () => {
        const kept = await stage.filter(query, input)
        if (!isSubsequence(kept, input)) {
          throw new StageContractError('a filter may only remove candidates (not add, repeat or reorder them)')
        }
        return kept
      },
      input.length,
    )
    if (result.ok) {
      candidates = result.value
    } else if (stage.critical === false) {
      skipped(stage)
    } else {
      throw new PipelineError('filter', stage.name, result.error)
    }
  }

  // 5. Scorers in order (always critical).
  let scored: Array<Scored<C, R>> = candidates.map((candidate) => ({ candidate, score: 0, reason: null }))
  for (const stage of definition.scorers) {
    if (!isEnabled(stage, query, 'scorer', true)) continue
    const input = scored
    const result = await timed('scorer', stage.name, () => stage.score(query, input), input.length)
    if (!result.ok) {
      throw new PipelineError('scorer', stage.name, result.error)
    }
    if (result.value.length !== input.length) {
      throw new PipelineError('scorer', stage.name, new StageContractError(`returned ${result.value.length} for ${input.length}`))
    }
    scored = result.value
  }

  // 6. Selector (critical).
  const finalQuery = query
  const selection = await timed('selector', definition.selector.name, () => definition.selector.select(finalQuery, scored), scored.length)
  if (!selection.ok) {
    throw new PipelineError('selector', definition.selector.name, selection.error)
  }
  const selected = selection.value

  // 7. Side effects: not awaited and never failing (not even if `enabled` throws: reported as `failed`). Disabled ones
  //    only go to `onStage`.
  const sideEffects = Promise.all(
    (definition.sideEffects ?? []).map(async (stage): Promise<StageReport | null> => {
      let enabled: boolean
      try {
        enabled = stage.enabled === undefined || stage.enabled(finalQuery)
      } catch (error) {
        const entry: StageReport = { kind: 'side_effect', name: stage.name, status: 'failed', ms: 0, error: errorLabel(error) }
        report(entry)
        return entry
      }
      if (!enabled) {
        skip('side_effect', stage.name)
        return null
      }
      return (await timed('side_effect', stage.name, () => stage.run(finalQuery, selected), selected.length)).report
    }),
  ).then((reports) => reports.filter((entry): entry is StageReport => entry !== null))

  return { query: finalQuery, selected, candidates: sourced, stages, degraded, msTotal: clock() - started, sideEffects }
}

/**
 * Is `kept` obtained from `input` by removing elements, without adding, repeating or reordering? (by identity; O(n)).
 * This is a filter's contract: if it does not hold, the result cannot be trusted and the stage fails.
 */
function isSubsequence<C>(kept: unknown, input: readonly C[]): boolean {
  if (!Array.isArray(kept) || kept.length > input.length) return false
  let at = 0
  for (const item of kept) {
    while (at < input.length && input[at] !== item) at++
    if (at === input.length) return false
    at++
  }
  return true
}
