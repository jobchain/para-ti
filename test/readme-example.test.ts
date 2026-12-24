/**
 * The README example is real code: it lives in `examples/basic.ts`, this test runs it and checks its output, and it
 * fails if the snippet in README.md drifts from the file.
 */
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, it, mock } from 'node:test'
import { fileURLToPath } from 'node:url'

const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const EXPECTED = ['p2 by alice: follows', 'p4 by carol: popular', 'p1 by alice: follows', 'p3 by bob: topic']

/** The first ```ts block that follows the "Quick start" heading. */
function quickStartSnippet(readme: string): string {
  const section = readme.slice(readme.indexOf('## Quick start'))
  const match = /```ts\n([\s\S]*?)```/.exec(section)
  assert.ok(match, 'README.md has no ```ts block under "## Quick start"')
  return match[1]
}

describe('README example', () => {
  it('runs and prints the documented feed', async () => {
    const log = mock.method(console, 'log', () => undefined)
    try {
      const example = (await import('../examples/basic.js')) as { feed: string[] }
      assert.deepStrictEqual(example.feed, EXPECTED)
      assert.equal(log.mock.callCount(), 1)
      assert.equal(log.mock.calls[0].arguments[0], EXPECTED.join('\n'))
    } finally {
      log.mock.restore()
    }
  })

  it('the expected output is documented in the example itself', () => {
    const source = readFileSync(join(ROOT, 'examples', 'basic.ts'), 'utf8')
    assert.ok(source.endsWith(EXPECTED.map((line) => `// ${line}`).join('\n') + '\n'))
  })

  it('README.md shows exactly examples/basic.ts (importing the package instead of ../src)', () => {
    const readme = readFileSync(join(ROOT, 'README.md'), 'utf8')
    const example = readFileSync(join(ROOT, 'examples', 'basic.ts'), 'utf8').replace("from '../src/index.js'", "from '@jobchain/para-ti'")
    assert.equal(quickStartSnippet(readme), example)
  })
})
