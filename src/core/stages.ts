/**
 * Stages of a recommendation pipeline (inspired by the open design of xai-org/x-algorithm; ideas only, no code).
 * Plain TypeScript: no framework, no database, no cache. The caller supplies the adapters (where candidates come from,
 * where their data comes from) and the core supplies the execution order, error isolation and measurements.
 *
 * Order: hydrate the query (whatever nobody depends on starts right away) → sources (in parallel) → hydrate candidates
 * (in parallel) → filters (in order) → scorers (in order) → selector → side effects (not awaited).
 *
 * Types: `Q` = the query (who is asking and what is known about them), `C` = a candidate, `R` = the reason that
 * explains why a candidate is where it is ("Why am I seeing this?").
 */

/** Kind of stage (goes to metrics and to the report). */
export type StageKind = 'query_hydrator' | 'source' | 'hydrator' | 'filter' | 'scorer' | 'selector' | 'side_effect'

interface StageBase<Q> {
  /** Short, stable name. Goes to metrics and logs: never ids or anyone's data. */
  readonly name: string
  /**
   * If it returns `false`, the stage does not run for this query (e.g. a signal behind a switch). Runs by default.
   * It sees the query the stage would run with (a `withSources` query hydrator sees the one already completed by the
   * `beforeSources` ones). If it throws, that is a stage failure: a critical stage fails the pipeline; a non-critical
   * one is skipped.
   */
  enabled?(query: Q): boolean
}

/** Stages that can be skipped when they fail (query hydrators, sources, hydrators and non-critical filters). */
interface SkippableStage {
  /**
   * If it fails (and is not critical), is the result `degraded`? Yes by default. `false` for a stage whose failure
   * leaves the result as good as without it (e.g. an optional signal behind a switch): it is reported as failed but
   * does not count as degraded (a caller may, for example, cache a degraded result for less time, and that should not
   * happen because of a stage the result was already fine without).
   */
  readonly degradesOnFailure?: boolean
}

/** Stages that read from outside (query hydrators, sources, hydrators): they can have a deadline. */
interface TimedStage extends SkippableStage {
  /**
   * Deadline in ms. If the stage does not finish in time it counts as failed (`StageTimeout`): a non-critical stage is
   * skipped and the result is `degraded`; a critical one fails the pipeline. Without a deadline it waits as long as it
   * takes. The work is not cancelled (JavaScript cannot do that): it is just no longer awaited.
   */
  readonly timeoutMs?: number
}

/**
 * Completes the query with what is known about the viewer (who they follow, their history…). They run in parallel and
 * their results are merged into the query in declaration order.
 */
export interface QueryHydrator<Q> extends StageBase<Q>, TimedStage {
  /** `true`: if it fails, the whole pipeline fails (e.g. blocks: without them you cannot choose safely). Default `false`. */
  readonly critical?: boolean
  /**
   * `beforeSources` (default): sources need it and wait for it.
   * `withSources`: nobody needs it to fetch candidates; it runs alongside the sources, with the query already completed
   * by the `beforeSources` hydrators.
   * `start`: sources do not need it and it needs nothing from the others; it runs from the very beginning (alongside
   * the `beforeSources` hydrators and the sources) with the initial query. Like `withSources`, it is merged before
   * candidates are hydrated.
   */
  readonly phase?: 'start' | 'beforeSources' | 'withSources'
  hydrate(query: Q): Promise<Partial<Q>>
}

/** Where candidates come from (in-network, out-of-network, popular…). Run in parallel; results are concatenated in declaration order. */
export interface Source<Q, C> extends StageBase<Q>, TimedStage {
  /** `true`: if it fails, the whole pipeline fails. Default `false` (skipped). If ALL sources fail, the pipeline fails anyway. */
  readonly critical?: boolean
  fetch(query: Q): Promise<C[]>
}

/**
 * Adds data to the candidates (topics, counters, signals). Run in parallel. Returns one patch per candidate, in the same
 * order and with the same length; patches are applied in the order the hydrators are declared.
 */
export interface Hydrator<Q, C> extends StageBase<Q>, TimedStage {
  /** `true`: if it fails, the whole pipeline fails. Default `false` (candidates stay without that data). */
  readonly critical?: boolean
  hydrate(query: Q, candidates: readonly C[]): Promise<ReadonlyArray<Partial<C>>>
}

/**
 * Removes candidates. Run in order. Returns the ones that stay (without reordering).
 *
 * Unlike sources and hydrators, a filter is critical by default: if it fails you do not know what it should have
 * removed (and it may be something that must not be shown). Only a filter that never protects anything may be
 * `critical: false`.
 */
export interface Filter<Q, C> extends StageBase<Q>, SkippableStage {
  readonly critical?: boolean
  filter(query: Q, candidates: readonly C[]): C[] | Promise<C[]>
}

/** A candidate with its score and its reason. */
export interface Scored<C, R> {
  candidate: C
  score: number
  /** Why it is here (set by a scorer); `null` if no scorer explains it. */
  reason: R | null
}

/**
 * Scores. Run in order; each one receives what the previous one left (initially score 0 and no reason) and returns the
 * same list, in the same order, with the new score. Always critical.
 */
export interface Scorer<Q, C, R> extends StageBase<Q> {
  score(query: Q, scored: ReadonlyArray<Scored<C, R>>): Array<Scored<C, R>> | Promise<Array<Scored<C, R>>>
}

/** Decides the final order (sort by score, diversity…) and may truncate. Always critical. */
export interface Selector<Q, C, R> {
  readonly name: string
  select(query: Q, scored: ReadonlyArray<Scored<C, R>>): Array<Scored<C, R>>
}

/** Something done with the result without delaying the response (cache, counters). A failure is reported and that is it. */
export interface SideEffect<Q, C, R> extends StageBase<Q> {
  run(query: Q, selected: ReadonlyArray<Scored<C, R>>): Promise<void>
}

/** A complete pipeline. */
export interface PipelineDefinition<Q, C, R> {
  queryHydrators?: ReadonlyArray<QueryHydrator<Q>>
  sources: ReadonlyArray<Source<Q, C>>
  hydrators?: ReadonlyArray<Hydrator<Q, C>>
  filters?: ReadonlyArray<Filter<Q, C>>
  scorers: ReadonlyArray<Scorer<Q, C, R>>
  selector: Selector<Q, C, R>
  sideEffects?: ReadonlyArray<SideEffect<Q, C, R>>
}
