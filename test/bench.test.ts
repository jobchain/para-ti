/** The bench must be reproducible and fair; and the interest model must keep beating the weighted sum in it. */
import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { newestFirst, perfect, rankerOf } from '../bench/rankers.js'
import { simulate } from '../bench/simulate.js'
import { buildWorld, SCENARIOS } from '../bench/world.js'
import * as api from '../src/index.js'

const SMALL = { ...SCENARIOS[0], viewers: 10, authors: 40, days: 14 }

describe('bench', () => {
  it('the same seed gives the same world and the same result; another seed, another world', async () => {
    assert.deepStrictEqual(buildWorld(SMALL, 1), buildWorld(SMALL, 1))
    assert.notDeepStrictEqual(buildWorld(SMALL, 1).posts, buildWorld(SMALL, 2).posts)
    assert.deepStrictEqual(await simulate(SMALL, 1, newestFirst), await simulate(SMALL, 1, newestFirst))
  })

  // A guard against regressions, not evidence: the constants were tried on these same seeds (bench/README.md).
  it('newest < weighted sum < interest model < perfect order', async () => {
    const seeds = [1, 2, 3, 4]
    const score = async (ranker: Parameters<typeof simulate>[2]) => {
      let total = 0
      for (const seed of seeds) total += (await simulate(SMALL, seed, ranker)).enjoyment
      return total / seeds.length
    }
    const newest = await score(newestFirst)
    const weighted = await score(rankerOf(api, { model: 'weighted' }))
    const interest = await score(rankerOf(api, { model: 'interest' }))
    const best = await score({ oracle: perfect })
    assert.ok(newest < weighted, `newest ${newest} < weighted ${weighted}`)
    assert.ok(weighted * 1.05 < interest, `weighted ${weighted} × 1.05 < interest ${interest}`)
    assert.ok(interest < best, `interest ${interest} < perfect ${best}`)
  })

  it('the time spent helps with people who almost never react', async () => {
    let without = 0
    let withTime = 0
    for (const seed of [1, 2, 3, 4]) {
      const quiet = { ...SMALL, reactions: 0.1 }
      without += (await simulate(quiet, seed, rankerOf(api, { model: 'interest', rejections: true }))).enjoyment
      withTime += (await simulate(quiet, seed, rankerOf(api, { model: 'interest', rejections: true, watch: true }))).enjoyment
    }
    assert.ok(withTime > without, `with time ${withTime} > without ${without}`)
  })
})
