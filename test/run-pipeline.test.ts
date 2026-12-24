import assert from 'node:assert/strict'
import { describe, it, mock } from 'node:test'
import { errorLabel, PipelineError, runPipeline, type StageReport, StageTimeoutError } from '../src/core/run-pipeline.js'
import type { Hydrator, PipelineDefinition, QueryHydrator, Scored, Source } from '../src/core/stages.js'
import { contributions, weightedSum } from '../src/core/weighted-sum.js'
import { assertMatch, rejectionOf } from './helpers.js'

interface Q {
  user: string
  follows: string[]
  history: number
}

interface C {
  id: string
  value: number
  label?: string
  extra?: string
}

type R = string

const query = (): Q => ({ user: 'u', follows: [], history: 0 })

/** A promise the test resolves whenever it wants (to check what runs concurrently). */
function deferred<T>(): { promise: Promise<T>; resolve(value: T): void } {
  let resolve: (value: T) => void = () => undefined
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

const source = (name: string, items: C[], extra: Partial<Source<Q, C>> = {}): Source<Q, C> => ({ name, fetch: async () => items, ...extra })
const failingSource = (name: string, critical = false): Source<Q, C> => ({
  name,
  critical,
  fetch: async () => {
    throw new Error(`${name} down`)
  },
})
const byValue: PipelineDefinition<Q, C, R>['scorers'][number] = {
  name: 'value',
  score: (_q, scored) => scored.map((item) => ({ ...item, score: item.candidate.value, reason: `value=${item.candidate.value}` })),
}
const topFirst: PipelineDefinition<Q, C, R>['selector'] = {
  name: 'top-first',
  select: (_q, scored) => [...scored].sort((a, b) => b.score - a.score),
}
const ids = (selected: Array<Scored<C, R>>) => selected.map((item) => item.candidate.id)
const statusOf = (stages: StageReport[], name: string) => stages.find((stage) => stage.name === name)?.status
const stageNamed = (stages: StageReport[], name: string) => stages.find((stage) => stage.name === name)

describe('runPipeline: order and merging', () => {
  it('sources run in parallel and are concatenated in declaration order even if the second finishes first', async () => {
    const slow = deferred<C[]>()
    const promise = runPipeline<Q, C, R>(
      {
        sources: [{ name: 'slow', fetch: () => slow.promise }, source('fast', [{ id: 'b', value: 1 }])],
        scorers: [byValue],
        selector: { name: 'as-is', select: (_q, scored) => [...scored] },
      },
      query(),
    )
    await new Promise((r) => setImmediate(r))
    slow.resolve([{ id: 'a', value: 2 }])
    const result = await promise
    assert.deepStrictEqual(ids(result.selected), ['a', 'b'])
    assert.equal(result.candidates, 2)
    assert.equal(result.degraded, false)
  })

  it('query hydrators: merged in order; "withSources" ones run alongside the sources', async () => {
    const events: string[] = []
    const history = deferred<Partial<Q>>()
    const hydrators: Array<QueryHydrator<Q>> = [
      { name: 'relations', hydrate: async () => (events.push('relations'), { follows: ['x'] }) },
      { name: 'history', phase: 'withSources', hydrate: () => (events.push('history:start'), history.promise) },
    ]
    let followsSeenBySource: string[] = []
    const promise = runPipeline<Q, C, R>(
      {
        queryHydrators: hydrators,
        sources: [
          {
            name: 'network',
            fetch: async (q) => {
              events.push('source')
              followsSeenBySource = q.follows
              history.resolve({ history: 7 })
              return [{ id: 'a', value: 1 }]
            },
          },
        ],
        scorers: [{ name: 'history', score: (q, scored) => scored.map((item) => ({ ...item, score: q.history })) }],
        selector: topFirst,
      },
      query(),
    )
    const result = await promise
    assert.deepStrictEqual(followsSeenBySource, ['x'])
    assert.ok(events.indexOf('relations') < events.indexOf('source'))
    // History started before the source finished (and the source is what resolves it).
    assert.ok(events.indexOf('history:start') < events.indexOf('source') + 1)
    assert.deepStrictEqual(result.query, { user: 'u', follows: ['x'], history: 7 })
    assert.equal(result.selected[0].score, 7)
  })

  it('"start" query hydrators: begin alongside the "beforeSources" ones and are merged before hydrating', async () => {
    const events: string[] = []
    const relations = deferred<Partial<Q>>()
    let historySaw: string[] | null = null
    let hydratorSaw = -1
    const promise = runPipeline<Q, C, R>(
      {
        queryHydrators: [
          { name: 'relations', hydrate: () => (events.push('relations:start'), relations.promise) },
          {
            name: 'history',
            phase: 'start',
            hydrate: async (q) => {
              events.push('history:start')
              historySaw = q.follows
              relations.resolve({ follows: ['x'] }) // only possible if history runs without waiting for "relations"
              return { history: 3 }
            },
          },
        ],
        sources: [source('s', [{ id: 'a', value: 1 }])],
        hydrators: [{ name: 'uses-history', hydrate: async (q, c) => ((hydratorSaw = q.history), c.map(() => ({}))) }],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
    )
    const result = await promise
    assert.deepStrictEqual(events.slice().sort(), ['history:start', 'relations:start'])
    assert.deepStrictEqual(historySaw, []) // the initial query, without "relations"
    assert.equal(hydratorSaw, 3)
    assert.deepStrictEqual(result.query, { user: 'u', follows: ['x'], history: 3 })
  })

  it('a critical "start" hydrator that fails brings the pipeline down; a non-critical one is skipped (degraded)', async () => {
    const failing = (critical: boolean): QueryHydrator<Q> => ({
      name: 'early',
      phase: 'start',
      critical,
      hydrate: async () => {
        throw new Error('down')
      },
    })
    const base = { sources: [source('s', [{ id: 'a', value: 1 }])], scorers: [byValue], selector: topFirst }
    assertMatch(await rejectionOf(runPipeline<Q, C, R>({ ...base, queryHydrators: [failing(true)] }, query())), {
      kind: 'query_hydrator',
      stage: 'early',
    })
    const soft = await runPipeline<Q, C, R>({ ...base, queryHydrators: [failing(false)] }, query())
    assert.equal(soft.degraded, true)
    assert.equal(statusOf(soft.stages, 'early'), 'failed')
  })

  it('hydrator patches: in declaration order (last one wins) without touching what is not patched', async () => {
    const result = await runPipeline<Q, C, R>(
      {
        sources: [source('s', [{ id: 'a', value: 1, label: 'original' }])],
        hydrators: [
          { name: 'label', hydrate: async (_q, c) => c.map(() => ({ label: 'first' })) },
          { name: 'extra', hydrate: async (_q, c) => c.map(() => ({ label: 'second', extra: 'yes' })) },
        ],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
    )
    assert.deepStrictEqual(result.selected[0].candidate, { id: 'a', value: 1, label: 'second', extra: 'yes' })
  })

  it('filters in order, scorers in order and the reason reaches the end', async () => {
    const result = await runPipeline<Q, C, R>(
      {
        sources: [
          source('s', [
            { id: 'a', value: 1 },
            { id: 'b', value: 5 },
            { id: 'c', value: 3 },
            { id: 'd', value: 9 },
          ]),
        ],
        filters: [
          { name: 'without-d', filter: (_q, c) => c.filter((item) => item.id !== 'd') },
          { name: 'without-a', filter: (_q, c) => c.filter((item) => item.id !== 'a') },
        ],
        scorers: [byValue, { name: 'double', score: (_q, scored) => scored.map((item) => ({ ...item, score: item.score * 2 })) }],
        selector: topFirst,
      },
      query(),
    )
    assert.deepStrictEqual(ids(result.selected), ['b', 'c'])
    assert.deepStrictEqual(
      result.selected.map((item) => item.score),
      [10, 6],
    )
    assert.equal(result.selected[0].reason, 'value=5')
    const filters = result.stages.filter((stage) => stage.kind === 'filter')
    assert.deepStrictEqual(
      filters.map((stage) => [stage.name, stage.input, stage.output]),
      [
        ['without-d', 4, 3],
        ['without-a', 3, 2],
      ],
    )
  })
})

describe('runPipeline: error isolation', () => {
  it('a non-critical source that fails is reported and skipped', async () => {
    const result = await runPipeline<Q, C, R>(
      { sources: [failingSource('out-of-network'), source('network', [{ id: 'a', value: 1 }])], scorers: [byValue], selector: topFirst },
      query(),
    )
    assert.deepStrictEqual(ids(result.selected), ['a'])
    assert.equal(result.degraded, true)
    assertMatch(stageNamed(result.stages, 'out-of-network'), { status: 'failed', error: 'Error' })
  })

  it('if every source fails, the pipeline fails (an empty feed is not "degraded")', async () => {
    const error = await rejectionOf(
      runPipeline<Q, C, R>({ sources: [failingSource('a'), failingSource('b')], scorers: [byValue], selector: topFirst }, query()),
    )
    assert.ok(error instanceof PipelineError)
  })

  it('a critical source that fails brings the pipeline down even if the others succeed', async () => {
    const error = await rejectionOf(
      runPipeline<Q, C, R>(
        { sources: [failingSource('network', true), source('other', [{ id: 'a', value: 1 }])], scorers: [byValue], selector: topFirst },
        query(),
      ),
    )
    assert.ok(error instanceof PipelineError)
    assertMatch(error, { kind: 'source', stage: 'network' })
  })

  it('a non-critical hydrator that fails (or returns another length) is skipped; the others are applied', async () => {
    const broken: Hydrator<Q, C> = {
      name: 'broken',
      hydrate: async () => {
        throw new Error('database went away')
      },
    }
    const short: Hydrator<Q, C> = { name: 'short', hydrate: async () => [] }
    const result = await runPipeline<Q, C, R>(
      {
        sources: [source('s', [{ id: 'a', value: 1 }])],
        hydrators: [broken, short, { name: 'good', hydrate: async (_q, c) => c.map(() => ({ label: 'ok' })) }],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
    )
    assert.equal(result.selected[0].candidate.label, 'ok')
    assert.equal(result.degraded, true)
    assert.equal(statusOf(result.stages, 'broken'), 'failed')
    assert.equal(stageNamed(result.stages, 'short')?.error, 'StageContract')
  })

  it('a critical hydrator that fails brings the pipeline down', async () => {
    const critical: Hydrator<Q, C> = {
      name: 'essential',
      critical: true,
      hydrate: async () => {
        throw new Error('no')
      },
    }
    assertMatch(
      await rejectionOf(
        runPipeline<Q, C, R>({ sources: [source('s', [{ id: 'a', value: 1 }])], hydrators: [critical], scorers: [byValue], selector: topFirst }, query()),
      ),
      { kind: 'hydrator', stage: 'essential' },
    )
  })

  it('query hydrator: critical brings it down; non-critical is skipped (also when running alongside the sources)', async () => {
    const fail = (name: string, critical: boolean, phase?: 'withSources'): QueryHydrator<Q> => ({
      name,
      critical,
      ...(phase !== undefined ? { phase } : {}),
      hydrate: async () => {
        throw new Error('down')
      },
    })
    const base = { sources: [source('s', [{ id: 'a', value: 1 }])], scorers: [byValue], selector: topFirst }
    assertMatch(await rejectionOf(runPipeline<Q, C, R>({ ...base, queryHydrators: [fail('blocks', true)] }, query())), {
      kind: 'query_hydrator',
      stage: 'blocks',
    })
    const alongside = await rejectionOf(runPipeline<Q, C, R>({ ...base, queryHydrators: [fail('blocks', true, 'withSources')] }, query()))
    assert.ok(alongside instanceof PipelineError)
    const soft = await runPipeline<Q, C, R>({ ...base, queryHydrators: [fail('history', false, 'withSources')] }, query())
    assert.equal(soft.degraded, true)
    assert.equal(soft.query.history, 0)
  })

  it('degradesOnFailure:false: the stage is reported as failed but the result is NOT degraded (for every kind)', async () => {
    const boom = async (): Promise<never> => {
      throw new Error('down')
    }
    const result = await runPipeline<Q, C, R>(
      {
        queryHydrators: [
          { name: 'query-signal', degradesOnFailure: false, hydrate: boom },
          { name: 'early-signal', phase: 'start', degradesOnFailure: false, hydrate: boom },
          { name: 'alongside-signal', phase: 'withSources', degradesOnFailure: false, hydrate: boom },
        ],
        sources: [{ name: 'extra-source', degradesOnFailure: false, fetch: boom }, source('s', [{ id: 'a', value: 1 }])],
        hydrators: [{ name: 'candidate-signal', degradesOnFailure: false, hydrate: boom }],
        filters: [{ name: 'optional-filter', critical: false, degradesOnFailure: false, filter: boom }],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
    )
    assert.deepStrictEqual(ids(result.selected), ['a'])
    assert.equal(result.degraded, false)
    for (const name of ['query-signal', 'early-signal', 'alongside-signal', 'extra-source', 'candidate-signal', 'optional-filter']) {
      assert.equal(statusOf(result.stages, name), 'failed', name)
    }
    // A single stage that does degrade is enough for the result to be degraded.
    const mixed = await runPipeline<Q, C, R>(
      {
        sources: [source('s', [{ id: 'a', value: 1 }])],
        hydrators: [
          { name: 'signal', degradesOnFailure: false, hydrate: boom },
          { name: 'topics', hydrate: boom },
        ],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
    )
    assert.equal(mixed.degraded, true)
  })

  it('degradesOnFailure:false does not change a critical stage: it still brings the pipeline down', async () => {
    assertMatch(
      await rejectionOf(
        runPipeline<Q, C, R>(
          {
            sources: [source('s', [{ id: 'a', value: 1 }])],
            hydrators: [
              {
                name: 'essential',
                critical: true,
                degradesOnFailure: false,
                hydrate: async () => {
                  throw new Error('no')
                },
              },
            ],
            scorers: [byValue],
            selector: topFirst,
          },
          query(),
        ),
      ),
      { kind: 'hydrator', stage: 'essential' },
    )
  })

  it('a filter is critical by default (it may protect something); with critical:false it is skipped and removes nothing', async () => {
    const broken = (critical?: boolean) => ({
      name: 'filter',
      ...(critical !== undefined ? { critical } : {}),
      filter: (): C[] => {
        throw new Error('broken')
      },
    })
    const base = { sources: [source('s', [{ id: 'a', value: 1 }])], scorers: [byValue], selector: topFirst }
    assertMatch(await rejectionOf(runPipeline<Q, C, R>({ ...base, filters: [broken()] }, query())), { kind: 'filter' })
    const soft = await runPipeline<Q, C, R>({ ...base, filters: [broken(false)] }, query())
    assert.deepStrictEqual(ids(soft.selected), ['a'])
    assert.equal(soft.degraded, true)
  })

  it('a filter that adds, repeats, reorders or does not return a list breaks its contract (StageContract)', async () => {
    const a: C = { id: 'a', value: 2 }
    const b: C = { id: 'b', value: 1 }
    const base = { sources: [source('s', [a, b])], scorers: [byValue], selector: topFirst }
    const broken: Array<[string, (input: readonly C[]) => C[]]> = [
      ['adds', (input) => [...input, { id: 'x', value: 9 }]],
      ['repeats', (input) => [input[0], input[0]]],
      ['reorders', (input) => [...input].reverse()],
      ['copies', (input) => input.map((item) => ({ ...item }))],
      ['not-a-list', () => Object.assign(Object.create(null) as C[], { length: 0 })],
    ]
    for (const [name, filter] of broken) {
      const failed = await rejectionOf(runPipeline<Q, C, R>({ ...base, filters: [{ name, filter: (_q, input) => filter(input) }] }, query()))
      assertMatch(failed, { kind: 'filter', stage: name, message: /StageContract/ })
      // With critical:false it is skipped (removing nothing) and the result is degraded.
      const soft = await runPipeline<Q, C, R>({ ...base, filters: [{ name, critical: false, filter: (_q, input) => filter(input) }] }, query())
      assert.deepStrictEqual(ids(soft.selected), ['a', 'b'])
      assert.equal(soft.degraded, true)
    }
    // Removing without reordering is fine (also all or nothing).
    const ok = await runPipeline<Q, C, R>({ ...base, filters: [{ name: 'without-a', filter: (_q, input) => input.filter((item) => item !== a) }] }, query())
    assert.deepStrictEqual(ids(ok.selected), ['b'])
  })

  it('a scorer that fails or changes the length, or a selector that fails, brings the pipeline down', async () => {
    const base = { sources: [source('s', [{ id: 'a', value: 1 }])], selector: topFirst }
    assertMatch(
      await rejectionOf(
        runPipeline<Q, C, R>(
          {
            ...base,
            scorers: [
              {
                name: 'broken',
                score: () => {
                  throw new Error('x')
                },
              },
            ],
          },
          query(),
        ),
      ),
      { kind: 'scorer' },
    )
    assertMatch(await rejectionOf(runPipeline<Q, C, R>({ ...base, scorers: [{ name: 'short', score: () => [] }] }, query())), {
      kind: 'scorer',
      stage: 'short',
    })
    assertMatch(
      await rejectionOf(
        runPipeline<Q, C, R>(
          {
            sources: base.sources,
            scorers: [byValue],
            selector: {
              name: 'broken',
              select: () => {
                throw new Error('x')
              },
            },
          },
          query(),
        ),
      ),
      { kind: 'selector' },
    )
  })

  it('if `enabled` throws, it is a stage failure (never silently "disabled")', async () => {
    const result = runPipeline<Q, C, R>(
      {
        sources: [source('s', [{ id: 'a', value: 1 }])],
        filters: [
          {
            name: 'blocks',
            enabled: () => {
              throw new Error('x')
            },
            filter: (_q, c) => [...c],
          },
        ],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
    )
    assertMatch(await rejectionOf(result), { kind: 'filter', stage: 'blocks' })
  })

  it('if `enabled` throws in a non-critical stage, it is reported as failed and skipped (degraded), as when running', async () => {
    const boom = () => {
      throw new Error('x')
    }
    const hydrate = mock.fn(async () => [{ label: 'no' }])
    const fetch = mock.fn(async () => [{ id: 'z', value: 9 }])
    const queryHydrate = mock.fn(async () => ({ history: 1 }))
    const result = await runPipeline<Q, C, R>(
      {
        queryHydrators: [{ name: 'history', phase: 'withSources', enabled: boom, hydrate: queryHydrate }],
        sources: [{ name: 'optional', enabled: boom, fetch }, source('s', [{ id: 'a', value: 1 }])],
        hydrators: [{ name: 'labels', enabled: boom, hydrate }],
        filters: [{ name: 'cosmetic', critical: false, enabled: boom, filter: () => [] }],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
    )
    assert.deepStrictEqual(ids(result.selected), ['a'])
    assert.equal(result.degraded, true)
    for (const name of ['history', 'optional', 'labels', 'cosmetic']) {
      assertMatch(stageNamed(result.stages, name), { status: 'failed', error: 'Error' })
    }
    assert.equal(queryHydrate.mock.callCount(), 0)
    assert.equal(fetch.mock.callCount(), 0)
    assert.equal(hydrate.mock.callCount(), 0)
    assert.equal(result.query.history, 0)
  })

  it('an `enabled` that throws with degradesOnFailure:false is failed without degrading; in a critical stage, it brings it down', async () => {
    const boom = () => {
      throw new Error('x')
    }
    const quiet = await runPipeline<Q, C, R>(
      {
        sources: [source('s', [{ id: 'a', value: 1 }])],
        hydrators: [{ name: 'signal', enabled: boom, degradesOnFailure: false, hydrate: async (_q, c) => c.map(() => ({})) }],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
    )
    assert.equal(quiet.degraded, false)
    assert.equal(statusOf(quiet.stages, 'signal'), 'failed')
    assertMatch(
      await rejectionOf(
        runPipeline<Q, C, R>(
          {
            queryHydrators: [{ name: 'blocks', critical: true, enabled: boom, hydrate: async () => ({}) }],
            sources: [source('s', [])],
            scorers: [byValue],
            selector: topFirst,
          },
          query(),
        ),
      ),
      { kind: 'query_hydrator', stage: 'blocks' },
    )
  })

  it('if the `enabled` of every source throws, the pipeline fails (not an empty feed); all disabled, it is', async () => {
    const boom = () => {
      throw new Error('x')
    }
    assertMatch(
      await rejectionOf(
        runPipeline<Q, C, R>(
          {
            sources: [
              { name: 'a', enabled: boom, fetch: async () => [] },
              { name: 'b', enabled: () => false, fetch: async () => [] },
            ],
            scorers: [byValue],
            selector: topFirst,
          },
          query(),
        ),
      ),
      { kind: 'source', stage: 'a' },
    )
    const off = await runPipeline<Q, C, R>({ sources: [{ name: 'a', enabled: () => false, fetch: async () => [] }], scorers: [byValue], selector: topFirst }, query())
    assert.deepStrictEqual(off.selected, [])
  })

  it('the `enabled` of a "withSources" hydrator and of the sources sees the query completed by the "beforeSources" ones', async () => {
    const seen: Array<[string, string[]]> = []
    const result = await runPipeline<Q, C, R>(
      {
        queryHydrators: [
          {
            name: 'alongside',
            phase: 'withSources',
            enabled: (q) => {
              seen.push(['alongside', q.follows])
              return q.follows.length > 0
            },
            hydrate: async () => ({ history: 7 }),
          },
          {
            name: 'at-start',
            phase: 'start',
            enabled: (q) => {
              seen.push(['at-start', q.follows])
              return true
            },
            hydrate: async () => ({}),
          },
          { name: 'follows', hydrate: async () => ({ follows: ['x'] }) },
        ],
        sources: [
          {
            name: 's',
            enabled: (q) => {
              seen.push(['s', q.follows])
              return true
            },
            fetch: async () => [{ id: 'a', value: 1 }],
          },
        ],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
    )
    assert.deepStrictEqual(seen, [
      ['at-start', []],
      ['alongside', ['x']],
      ['s', ['x']],
    ])
    assert.equal(result.query.history, 7)
  })

  it('precondition: no sources or no scorers, no pipeline', async () => {
    await assert.rejects(runPipeline<Q, C, R>({ sources: [], scorers: [byValue], selector: topFirst }, query()), /at least one source/)
    await assert.rejects(runPipeline<Q, C, R>({ sources: [source('s', [])], scorers: [], selector: topFirst }, query()), /at least one source/)
  })
})

describe('runPipeline: per-stage deadlines', () => {
  /** A promise that never settles (a hung query). */
  const never = <T>() => new Promise<T>(() => undefined)

  it('a non-critical source, hydrator or query hydrator that does not finish in time is skipped (degraded)', async () => {
    const result = await runPipeline<Q, C, R>(
      {
        queryHydrators: [{ name: 'slow-q', phase: 'withSources', timeoutMs: 5, hydrate: () => never<Partial<Q>>() }],
        sources: [source('network', [{ id: 'a', value: 1 }]), { name: 'slow', timeoutMs: 5, fetch: () => never<C[]>() }],
        hydrators: [
          { name: 'slow-h', timeoutMs: 5, hydrate: () => never<Array<Partial<C>>>() },
          { name: 'on-time', timeoutMs: 1000, hydrate: async (_q, c) => c.map(() => ({ label: 'ok' })) },
        ],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
    )
    assert.deepStrictEqual(ids(result.selected), ['a'])
    assert.equal(result.selected[0].candidate.label, 'ok')
    assert.equal(result.degraded, true)
    for (const name of ['slow-q', 'slow', 'slow-h']) {
      assertMatch(stageNamed(result.stages, name), { status: 'failed', error: 'StageTimeout' })
    }
    assert.equal(statusOf(result.stages, 'on-time'), 'ok')
  })

  it('a critical stage that does not finish in time brings the pipeline down with StageTimeoutError as cause', async () => {
    const error = await rejectionOf(
      runPipeline<Q, C, R>({ sources: [{ name: 'network', critical: true, timeoutMs: 5, fetch: () => never<C[]>() }], scorers: [byValue], selector: topFirst }, query()),
    )
    assert.ok(error instanceof PipelineError)
    assert.ok(error.cause instanceof StageTimeoutError)
  })

  it('if the stage fails AFTER the deadline no unhandled rejection is left behind', async () => {
    const late = deferred<C[]>()
    const failing = late.promise.then((): C[] => {
      throw new Error('late')
    })
    const result = await runPipeline<Q, C, R>(
      {
        sources: [source('network', [{ id: 'a', value: 1 }]), { name: 'late', timeoutMs: 5, fetch: () => failing }],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
    )
    late.resolve([])
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(result.degraded, true)
  })
})

describe('Errors without data (logs and metrics)', () => {
  const id = 'user-123'

  it('errorLabel: only name and code, never the message', () => {
    const duplicate = Object.assign(new Error(`unique constraint violated for owner '${id}'`), { name: 'DbError', code: 'E_DUPLICATE' })
    assert.equal(errorLabel(duplicate), 'DbError code=E_DUPLICATE')
    assert.equal(errorLabel(Object.assign(new Error(`row ${id} is locked`), { name: 'DbError', code: 42 })), 'DbError code=42')
    const cast = Object.assign(new Error(`could not parse id "${id}"`), { name: 'ParseError' })
    assert.equal(errorLabel(cast), 'ParseError')
    // An odd code or name is not copied as-is.
    assert.equal(errorLabel(Object.assign(new Error('x'), { name: `Odd ${id}`, code: `dup ${id}` })), 'Error')
    assert.equal(errorLabel('plain text'), 'unknown')
  })

  it('neither the stage report nor the PipelineError carry the original message', async () => {
    const leaky: Source<Q, C> = {
      name: 'leaky',
      critical: true,
      fetch: async () => {
        throw Object.assign(new Error(`could not parse id "${id}"`), { name: 'ParseError' })
      },
    }
    const reports: StageReport[] = []
    const error = await rejectionOf(
      runPipeline<Q, C, R>({ sources: [leaky], scorers: [byValue], selector: topFirst }, query(), {
        onStage: (stage) => reports.push(stage),
      }),
    )
    assert.ok(error instanceof PipelineError)
    assert.ok(!error.message.includes(id))
    assert.ok(!JSON.stringify(reports).includes(id))
    assert.equal(reports[0].error, 'ParseError')
  })
})

describe('runPipeline: disabled stages, side effects and measurements', () => {
  it('a stage with enabled=false does not run and is reported as "disabled"', async () => {
    const fetch = mock.fn(async () => [{ id: 'x', value: 1 }])
    const result = await runPipeline<Q, C, R>(
      {
        sources: [{ name: 'off', enabled: () => false, fetch }, source('s', [{ id: 'a', value: 1 }])],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
    )
    assert.equal(fetch.mock.callCount(), 0)
    assert.equal(statusOf(result.stages, 'off'), 'disabled')
    assert.equal(result.degraded, false)
  })

  it('without candidates, every active hydrator leaves its entry (ok, 0 in and out) without being called', async () => {
    const hydrate = mock.fn(async (_q: Q, c: readonly C[]) => c.map(() => ({})))
    const seen: StageReport[] = []
    const result = await runPipeline<Q, C, R>(
      {
        sources: [source('empty', [])],
        hydrators: [
          { name: 'topics', hydrate },
          { name: 'off', enabled: () => false, hydrate },
        ],
        scorers: [byValue],
        selector: topFirst,
      },
      query(),
      { onStage: (stage) => seen.push(stage) },
    )
    assert.equal(hydrate.mock.callCount(), 0)
    assert.deepStrictEqual(stageNamed(result.stages, 'topics'), {
      kind: 'hydrator',
      name: 'topics',
      status: 'ok',
      ms: 0,
      input: 0,
      output: 0,
    })
    assert.equal(statusOf(result.stages, 'off'), 'disabled')
    assert.ok(seen.map((stage) => stage.name).includes('topics'))
    assert.deepStrictEqual(result.selected, [])
  })

  it('side effects do not delay the result and a failure does not bring it down', async () => {
    const gate = deferred<void>()
    const run = mock.fn(async () => gate.promise)
    const result = await runPipeline<Q, C, R>(
      {
        sources: [source('s', [{ id: 'a', value: 1 }])],
        scorers: [byValue],
        selector: topFirst,
        sideEffects: [
          { name: 'cache', run },
          {
            name: 'broken',
            run: async () => {
              throw new Error('cache down')
            },
          },
        ],
      },
      query(),
    )
    assert.deepStrictEqual(ids(result.selected), ['a'])
    assert.equal(run.mock.callCount(), 1)
    gate.resolve()
    const reports = await result.sideEffects
    assert.deepStrictEqual(
      reports.map((report) => [report.name, report.status]),
      [
        ['cache', 'ok'],
        ['broken', 'failed'],
      ],
    )
  })

  it('a side effect whose `enabled` throws is failed and does not bring the pipeline down; a disabled one does not run', async () => {
    const run = mock.fn(async () => undefined)
    const seen: StageReport[] = []
    const result = await runPipeline<Q, C, R>(
      {
        sources: [source('s', [{ id: 'a', value: 1 }])],
        scorers: [byValue],
        selector: topFirst,
        sideEffects: [
          {
            name: 'broken-switch',
            enabled: () => {
              throw new Error('config')
            },
            run,
          },
          { name: 'off', enabled: () => false, run },
          { name: 'cache', run },
        ],
      },
      query(),
      { onStage: (stage) => seen.push(stage) },
    )
    assert.deepStrictEqual(ids(result.selected), ['a'])
    const reports = await result.sideEffects
    assert.deepStrictEqual(
      reports.map((report) => [report.name, report.status, report.error]),
      [
        ['broken-switch', 'failed', 'Error'],
        ['cache', 'ok', undefined],
      ],
    )
    assert.equal(run.mock.callCount(), 1)
    const sideEffectEvents = seen.filter((stage) => stage.kind === 'side_effect').map((stage) => `${stage.name}:${stage.status}`)
    for (const expected of ['broken-switch:failed', 'off:disabled', 'cache:ok']) {
      assert.ok(sideEffectEvents.includes(expected), expected)
    }
    // Side effects never go into `stages` (they finish later).
    assert.equal(
      result.stages.some((stage) => stage.kind === 'side_effect'),
      false,
    )
  })

  it('every stage is measured with the given clock and onStage is notified (an onStage that throws breaks nothing)', async () => {
    let tick = 0
    const seen: string[] = []
    const result = await runPipeline<Q, C, R>({ sources: [source('s', [{ id: 'a', value: 1 }])], scorers: [byValue], selector: topFirst }, query(), {
      clock: () => tick++,
      onStage: (stage) => {
        seen.push(`${stage.kind}:${stage.name}`)
        throw new Error('metrics are failing')
      },
    })
    assert.deepStrictEqual(seen, ['source:s', 'scorer:value', 'selector:top-first'])
    for (const stage of result.stages) {
      assert.equal(stage.ms, 1)
    }
    assert.ok(result.msTotal > 0)
  })
})

describe('Weighted sum', () => {
  const actions = ['a', 'b', 'c'] as const
  it('sums in the given order, with negative weights, and non-numbers count as 0', () => {
    assert.equal(weightedSum(actions, { a: 0.5, b: -1, c: 2 }, { a: 1, b: 0.25, c: Number.NaN }), 0.25)
    assert.deepStrictEqual(contributions(actions, { a: 0.5, b: -1, c: 2 }, { a: 1, b: 0.25, c: Number.POSITIVE_INFINITY }), { a: 0.5, b: -0.25, c: 0 })
  })

  it('is exactly the hand-written sum (golden tests depend on this)', () => {
    const w = { a: 0.4, b: 0.25, c: 0.1 }
    const p = { a: 0.123456789, b: 0.987654321, c: 0.5555 }
    assert.equal(weightedSum(actions, w, p), w.a * p.a + w.b * p.b + w.c * p.c)
  })
})
