import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import type { FeedReason } from '../src/para-ti/model.js'
import { tailReason } from '../src/para-ti/reason.js'

describe('tailReason (a second, older list appended after the main one)', () => {
  it('never `recent`: it falls back to `popular`, and so does a missing reason', () => {
    assert.deepStrictEqual(tailReason({ code: 'recent' }), { code: 'popular' })
    assert.deepStrictEqual(tailReason(null), { code: 'popular' })
  })

  it('every other reason is returned as it is (the same object)', () => {
    const others: FeedReason[] = [
      { code: 'subscribed' },
      { code: 'follows' },
      { code: 'author_affinity' },
      { code: 'popular' },
      { code: 'topic', topic: 'jazz', topicKind: 'genre' },
    ]
    for (const reason of others) assert.strictEqual(tailReason(reason), reason)
  })

  it('does not change its input', () => {
    const recent: FeedReason = { code: 'recent' }
    tailReason(recent)
    assert.deepStrictEqual(recent, { code: 'recent' })
  })
})
