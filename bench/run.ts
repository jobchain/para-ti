/**
 * Compares this version of the ranker with a published one (bench/README.md).
 *
 *   npm run bench                          against v0.2.0
 *   npm run bench -- --baseline=v0.2.0 --seeds=1-40 --scenario=small --jobs=4
 *
 * Every (scenario, seed, ranker) is an independent simulation: they are shared out among `--jobs` processes and the result
 * does not depend on how many there are.
 */
import { type ChildProcess, execFileSync, fork } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import * as current from '../src/index.js'
import { newestFirst, perfect, rankerOf } from './rankers.js'
import { type Metrics, type Oracle, type Ranker, simulate } from './simulate.js'
import { SCENARIOS } from './world.js'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))

function option(name: string, fallback: string): string {
  const prefix = `--${name}=`
  return process.argv.find((arg) => arg.startsWith(prefix))?.slice(prefix.length) ?? fallback
}

/** Builds a tag of this repository in `.bench/<tag>` (once) and loads it. */
async function versionAt(tag: string): Promise<typeof current> {
  const folder = join(ROOT, '.bench', tag)
  if (!existsSync(join(folder, 'dist', 'index.js'))) {
    mkdirSync(join(ROOT, '.bench'), { recursive: true })
    const building = mkdtempSync(join(ROOT, '.bench', 'building-'))
    execFileSync('git', ['archive', '--format=tar', `--output=${join(building, 'source.tar')}`, tag], { cwd: ROOT })
    execFileSync('tar', ['-xf', 'source.tar'], { cwd: building })
    symlinkSync(join(ROOT, 'node_modules'), join(building, 'node_modules'), 'dir')
    execFileSync(process.execPath, [join(ROOT, 'node_modules', 'typescript', 'bin', 'tsc'), '-p', 'tsconfig.build.json'], { cwd: building, stdio: 'inherit' })
    rmSync(folder, { recursive: true, force: true })
    renameSync(building, folder)
  }
  return (await import(pathToFileURL(join(folder, 'dist', 'index.js')).href)) as typeof current
}

const mean = (values: readonly number[]) => values.reduce((total, value) => total + value, 0) / values.length

/** Mean of the paired differences and half the width of its 95 % interval (Student's t: exact up to 4 degrees of freedom, then a series good to 1 %). */
function paired(a: readonly number[], b: readonly number[]): { mean: number; margin: number } {
  const differences = a.map((value, i) => value - b[i])
  const average = mean(differences)
  const variance = differences.reduce((total, value) => total + (value - average) ** 2, 0) / Math.max(1, differences.length - 1)
  const freedom = differences.length - 1
  const t = [Number.NaN, 12.706, 4.303, 3.182, 2.776][freedom] ?? 1.96 + 2.37 / freedom + 2.8 / freedom ** 2
  return { mean: average, margin: t * Math.sqrt(variance / differences.length) }
}

const NAMES = ['newest', 'baseline', 'interest', 'interest+no', '+no+watch', 'perfect'] as const
type Name = (typeof NAMES)[number]
interface Job {
  scenario: string
  seed: number
  name: Name
}

const baselineTag = option('baseline', 'v0.2.0')
if (!/^v\d+\.\d+\.\d+$/.test(baselineTag)) throw new Error(`--baseline must be a version tag (vX.Y.Z), not "${baselineTag}"`)

async function work(): Promise<void> {
  const rankers: Record<Name, Ranker | { oracle: Oracle }> = {
    newest: newestFirst,
    baseline: rankerOf(await versionAt(baselineTag), { model: 'weighted' }),
    interest: rankerOf(current, { model: 'interest' }),
    'interest+no': rankerOf(current, { model: 'interest', rejections: true }),
    '+no+watch': rankerOf(current, { model: 'interest', rejections: true, watch: true }),
    perfect: { oracle: perfect },
  }
  process.on('message', (job: Job) => {
    const scenario = SCENARIOS.find((item) => item.name === job.scenario)
    if (scenario === undefined) throw new Error(`unknown scenario ${job.scenario}`)
    void simulate(scenario, job.seed, rankers[job.name]).then((metrics) => process.send?.({ job, metrics }))
  })
  process.send?.('ready')
}

/** Runs every job and returns the results by `scenario/seed/ranker`. */
function share(jobs: readonly Job[], processes: number): Promise<Map<string, Metrics>> {
  const results = new Map<string, Metrics>()
  const queue = [...jobs]
  return new Promise((resolve, reject) => {
    const children: ChildProcess[] = []
    const stop = (error?: Error) => {
      for (const child of children) child.removeAllListeners().kill()
      if (error === undefined) resolve(results)
      else reject(error)
    }
    for (let i = 0; i < processes; i++) {
      const child = fork(fileURLToPath(import.meta.url), ['--worker', `--baseline=${baselineTag}`])
      children.push(child)
      child.on('exit', (code) => stop(new Error(`a worker stopped with code ${String(code)}`)))
      child.on('message', (message: 'ready' | { job: Job; metrics: Metrics }) => {
        if (message !== 'ready') results.set(`${message.job.scenario}/${message.job.seed}/${message.job.name}`, message.metrics)
        const next = queue.shift()
        if (next !== undefined) child.send(next)
        else if (results.size === jobs.length) stop()
      })
    }
  })
}

async function main(): Promise<void> {
  const [from, to] = option('seeds', '501-520').split('-').map(Number)
  if (!Number.isInteger(from) || !Number.isInteger(to) || to <= from) throw new Error('--seeds must look like 501-520')
  const processes = Number(option('jobs', '3'))
  if (!Number.isInteger(processes) || processes < 1) throw new Error('--jobs must be a positive integer')
  const only = option('scenario', '')
  const scenarios = SCENARIOS.filter((scenario) => only === '' || scenario.name === only)
  if (scenarios.length === 0) throw new Error(`--scenario must be one of: ${SCENARIOS.map((scenario) => scenario.name).join(', ')}`)
  await versionAt(baselineTag) // Built once here, not by every worker at the same time.

  const seeds = Array.from({ length: to - from + 1 }, (_, i) => from + i)
  const jobs = scenarios.flatMap((scenario) => seeds.flatMap((seed) => NAMES.map((name): Job => ({ scenario: scenario.name, seed, name }))))
  const results = await share(jobs, processes)

  console.log(`This version against ${baselineTag}, ${seeds.length} worlds per scenario (seeds ${from}-${to}). "+no" also learns from "Not interested"; "+watch", from the time spent on each post.`)
  for (const scenario of scenarios) {
    const column = (name: Name, metric: keyof Metrics) =>
      seeds.map((seed) => results.get(`${scenario.name}/${seed}/${name}`)?.[metric] ?? Number.NaN)
    const base = mean(column('baseline', 'enjoyment'))
    const withoutTime = mean(column('interest+no', 'enjoyment'))
    const percent = (value: number, of = base) => ((100 * value) / of).toFixed(1)
    console.log(`\n${scenario.name}: ${scenario.description}`)
    console.table(
      Object.fromEntries(
        NAMES.map((name) => {
          const gain = paired(column(name, 'enjoyment'), column('baseline', 'enjoyment'))
          const added = paired(column(name, 'enjoyment'), column('interest+no', 'enjoyment'))
          return [
            name,
            {
              enjoyment: mean(column(name, 'enjoyment')).toFixed(4),
              'vs baseline %': name === 'baseline' ? '' : `${percent(gain.mean)} ± ${percent(gain.margin)}`,
              // What the time adds to the same model without it.
              'vs +no %': name === '+no+watch' ? `${percent(added.mean, withoutTime)} ± ${percent(added.margin, withoutTime)}` : '',
              'rejections/1000': mean(column(name, 'rejections')).toFixed(1),
              'topics top10': mean(column(name, 'topicsTop10')).toFixed(2),
              'authors top10': mean(column(name, 'authorsTop10')).toFixed(2),
              'new authors %': (100 * mean(column(name, 'newAuthors'))).toFixed(1),
              'cheaters %': (100 * mean(column(name, 'cheaters'))).toFixed(1),
            },
          ]
        }),
      ),
    )
  }
}

await (process.argv.includes('--worker') ? work() : main())
