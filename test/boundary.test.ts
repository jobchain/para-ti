/**
 * The library must stay plain, self-contained TypeScript with no runtime dependencies. This test fails if a file under
 * `src/` imports anything from outside `src/` (any package, including Node built-ins), uses Node-only globals, or
 * mentions infrastructure details that have no place in a generic ranking library.
 *
 * Imports are extracted with the TypeScript parser (`ts.preProcessFile`), not with a regular expression: that way
 * multi-line imports, `export … from`, `require()` and `import()` are all caught.
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { describe, it } from 'node:test'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { forbiddenReferencesIn, forbiddenReferencesInMessage, internalReferencesIn } from './internal-references.js'

/** Repository root (tests run from `.test-build/test/`). */
const ROOT = fileURLToPath(new URL('../../', import.meta.url))
const SRC = join(ROOT, 'src')

function filesUnder(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? filesUnder(path) : path.endsWith('.ts') ? [path] : []
  })
}

/** Folders that are generated or installed, never published from the repository. */
const NOT_PUBLISHED = new Set(['.git', 'node_modules', 'dist', '.test-build', '.bench', 'coverage'])

/**
 * Every file that would be published with the repository: the files tracked by git or, outside a git checkout (e.g. an
 * extracted tarball), every file except generated and installed folders.
 */
function publishedFiles(): string[] {
  if (existsSync(join(ROOT, '.git'))) {
    const tracked = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' })
    return tracked
      .split('\0')
      .filter((name) => name.length > 0)
      .map((name) => join(ROOT, name))
      .filter((path) => existsSync(path))
  }
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      if (NOT_PUBLISHED.has(name)) return []
      const path = join(dir, name)
      return statSync(path).isDirectory() ? walk(path) : [path]
    })
  return walk(ROOT)
}

/** Everything a file imports (import, export … from, require, import(), also multi-line). */
function importsOf(source: string): string[] {
  return ts.preProcessFile(source, true, true).importedFiles.map((file) => file.fileName)
}

/** Imports of `file` that leave `src/` (any bare specifier counts: the library has no dependencies). */
function offendingImports(file: string, source: string): string[] {
  return importsOf(source).filter((target) => {
    if (target.startsWith('.')) {
      const absolute = resolve(dirname(file), target)
      return absolute !== SRC && !absolute.startsWith(SRC + sep)
    }
    return true
  })
}

/** Node-only globals: the library must also run in browsers and other runtimes. */
const NODE_GLOBALS = /\bprocess\.|\bBuffer\b|\brequire\(|__dirname|__filename/

describe('boundary: self-contained library', () => {
  const files = filesUnder(SRC)

  it('finds the repository and the code to check', () => {
    assert.ok(existsSync(join(ROOT, 'package.json')))
    assert.ok(files.length > 5, `only ${files.length} files under src/`)
  })

  for (const file of files) {
    it(`${relative(ROOT, file)} only imports from inside src/ and uses no Node-only globals`, () => {
      const source = readFileSync(file, 'utf8')
      assert.deepStrictEqual(offendingImports(file, source), [])
      assert.equal(NODE_GLOBALS.test(source), false)
    })
  }

  const published = publishedFiles()

  it('scans every published file (code, tests, docs, examples, package metadata)', () => {
    const names = new Set(published.map((file) => relative(ROOT, file)))
    for (const expected of ['README.md', 'README.es.md', 'NOTICE', 'CHANGELOG.md', 'CONTRIBUTING.md', 'SECURITY.md', 'LICENSE', 'package.json']) {
      assert.ok(names.has(expected), expected)
    }
    assert.ok(files.every((file) => names.has(relative(ROOT, file))), 'every file under src/')
    assert.ok(names.has(join('examples', 'basic.ts')))
    assert.ok([...names].some((name) => name.startsWith(`test${sep}`)), 'test/')
    assert.ok(![...names].some((name) => name.split(sep).some((part) => NOT_PUBLISHED.has(part))), 'generated folders')
  })

  for (const file of published) {
    const name = relative(ROOT, file)
    it(`${name} mentions nothing internal`, () => {
      assert.deepStrictEqual(forbiddenReferencesIn(name, readFileSync(file, 'utf8')), [])
    })
  }

  it('the brand only appears where it must (never in library code)', () => {
    for (const file of files) {
      assert.equal(/jobchain/i.test(readFileSync(file, 'utf8')), false, relative(ROOT, file))
    }
  })

  it('package.json has no runtime dependencies', () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Record<string, unknown>
    for (const key of ['dependencies', 'peerDependencies', 'optionalDependencies', 'bundledDependencies']) {
      assert.equal(pkg[key], undefined, key)
    }
  })

  describe('the checks detect what they must detect', () => {
    const inCore = join(SRC, 'core', 'something.ts')

    it('a multi-line import (as formatters leave them)', () => {
      const source = "import {\n  Router,\n  Context,\n} from 'some-framework'\nexport const x = 1\n"
      assert.deepStrictEqual(offendingImports(inCore, source), ['some-framework'])
    })

    it('export … from, require(), import(), types and Node built-ins', () => {
      const source = [
        "export {\n  Model,\n} from 'some-orm'",
        "const cache = require('some-cache')",
        "const later = import('@scope/http')",
        "import type { Post } from '../../../interfaces/posts'",
        "import { readFileSync } from 'node:fs'",
      ].join('\n')
      assert.deepStrictEqual(offendingImports(inCore, source).sort(), ['../../../interfaces/posts', '@scope/http', 'node:fs', 'some-cache', 'some-orm'])
    })

    it('a relative import that climbs out of src/, or into a sibling folder with the same prefix', () => {
      assert.deepStrictEqual(offendingImports(inCore, "import { x } from '../../test/helpers'"), ['../../test/helpers'])
      assert.deepStrictEqual(offendingImports(join(SRC, 'index.ts'), "import { x } from '../src-other/thing'"), ['../src-other/thing'])
    })

    it('imports inside src/ are fine', () => {
      assert.deepStrictEqual(offendingImports(inCore, "import { x } from './stages.js'\nimport { y } from '../para-ti/model.js'"), [])
    })

    it('internal references and Node globals', () => {
      assert.deepStrictEqual(internalReferencesIn('// stored in PostgreSQL'), ['storage engine'])
      assert.deepStrictEqual(internalReferencesIn('// cached in Valkey'), ['storage engine'])
      assert.deepStrictEqual(internalReferencesIn("import Koa from 'koa'"), ['server framework'])
      assert.deepStrictEqual(internalReferencesIn('// see docs/feed.md'), ['docs path'])
      assert.deepStrictEqual(internalReferencesIn('// ask someone@example.org'), ['email address'])
      assert.deepStrictEqual(internalReferencesIn('// call 10.0.0.12'), ['IPv4 address'])
      assert.deepStrictEqual(internalReferencesIn('// cached in Memcached, indexed in OpenSearch'), ['storage engine'])
      assert.deepStrictEqual(internalReferencesIn("import { Controller } from '@hapi/hapi'"), ['server framework'])
      assert.deepStrictEqual(internalReferencesIn("const notes = '/home/someone/notes.md'"), ['local path'])
      assert.deepStrictEqual(internalReferencesIn('// GET http://feed.ranking.svc/ready'), ['internal host'])
      assert.deepStrictEqual(internalReferencesIn('// run it against localhost:3000'), ['internal host'])
      assert.deepStrictEqual(internalReferencesIn("fetch('/internal/feed')"), ['internal route'])
      assert.deepStrictEqual(internalReferencesIn("fetch('/api/v2/posts')"), ['internal route'])
      assert.deepStrictEqual(internalReferencesIn('// only enabled in staging2'), ['environment name'])
      assert.deepStrictEqual(internalReferencesIn('if (flags.RANKING_SIGNALS_ENABLED) {}'), ['feature flag'])
      assert.deepStrictEqual(internalReferencesIn('const on = FEATURE_NEW_FEED'), ['feature flag'])
      assert.deepStrictEqual(internalReferencesIn("{ name: 'DbError', code: 'E_DUPLICATE' }"), [])
      assert.deepStrictEqual(internalReferencesIn('src/index.ts is public; everything else is internal.'), [])
      assert.deepStrictEqual(internalReferencesIn('compare against a staging copy, then production'), [])
      assert.deepStrictEqual(internalReferencesIn('the expressed preference, a postal code'), [])
      assert.deepStrictEqual(internalReferencesIn('const n = posts.length // a normal variable'), [])
      assert.deepStrictEqual(internalReferencesIn('PARA_TI_WEIGHTS and PARA_TI_DEFAULTS are public constants'), [])
      assert.deepStrictEqual(internalReferencesIn('npm install github:org/repo'), [])
      assert.equal(NODE_GLOBALS.test('const t = setTimeout(() => undefined, 1)'), false)
      assert.equal(NODE_GLOBALS.test('if (process.env.X) {}'), true)
    })

    it('anything that looks like a credential (samples are assembled at run time, none is stored)', () => {
      const x = (n: number) => 'x'.repeat(n)
      const samples = [
        ['-----BEGIN', 'PRIVATE KEY-----'].join(' '),
        ['-----BEGIN', 'EC PRIVATE KEY-----'].join(' '),
        'AK' + 'IA' + 'X'.repeat(16),
        'gh' + 'p_' + x(36),
        'github' + '_pat_' + x(40),
        'gl' + 'pat-' + x(20),
        'np' + 'm_' + x(36),
        's' + 'k_live_' + x(24),
        's' + 'k-' + x(40),
        'xo' + 'xb-' + x(24),
        'AI' + 'za' + x(35),
        'ey' + 'J' + x(12) + '.ey' + 'J' + x(12) + '.' + x(12),
        'amqp' + '://user:' + x(12) + '@queue',
        'api' + 'Key: "' + x(16) + '"',
        'pass' + 'word = \'' + x(12) + '\'',
      ]
      for (const sample of samples) assert.deepStrictEqual(internalReferencesIn(sample), ['secret'], sample.slice(0, 12))
      assert.deepStrictEqual(internalReferencesIn('const token = query.viewerToken // from a verified token'), [])
      assert.deepStrictEqual(internalReferencesIn('a task-based score, at risk-adjusted rates'), [])
    })

    it('exceptions apply only to their own file, with either path separator', () => {
      assert.deepStrictEqual(forbiddenReferencesIn('LICENSE', 'express or implied'), [])
      assert.deepStrictEqual(forbiddenReferencesIn('README.md', 'express or implied'), ['server framework'])
      assert.deepStrictEqual(forbiddenReferencesIn('test\\boundary.test.ts', '// stored in PostgreSQL'), [])
      assert.deepStrictEqual(forbiddenReferencesIn('test/other.test.ts', '// stored in PostgreSQL'), ['storage engine'])
    })

    it('commit messages: standard trailers are skipped, everything else is scanned', () => {
      assert.deepStrictEqual(forbiddenReferencesInMessage('feat: x\n\nCo-Authored-By: Someone <someone@example.org>\n'), [])
      assert.deepStrictEqual(forbiddenReferencesInMessage('fix: drop the CouchDB hint\n\nCo-Authored-By: A <a@example.org>'), ['storage engine'])
      assert.deepStrictEqual(forbiddenReferencesInMessage('docs: write to someone@example.org'), ['email address'])
    })
  })
})
