/**
 * Publication check: `test/boundary.test.ts` only scans the files of the current tree, but a push publishes the whole
 * history. This script applies the same rules (`test/internal-references.ts`) to every version of every file reachable
 * from any branch or tag, and to every commit message. Run it before the first push and before every release:
 *
 *   npm run check:history
 *
 * It is not part of `npm test` on purpose: once something is published, history cannot be fixed, and a permanently
 * red test would help nobody. Exits with 1 and lists the findings when something is found.
 */
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { forbiddenReferencesIn, forbiddenReferencesInMessage } from '../test/internal-references.js'

/** Repository root (the script runs from `.test-build/scripts/`). */
const ROOT = fileURLToPath(new URL('../../', import.meta.url))

function git(args: readonly string[], input?: string): string {
  return execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', input, maxBuffer: 256 * 1024 * 1024 })
}

if (!existsSync(join(ROOT, '.git'))) {
  console.error('check-history: not a git checkout, nothing to check (run it from a clone).')
  process.exit(1)
}

const findings: string[] = []

// Every object reachable from a branch or tag, with the path it was first seen at; keep only the files.
const objects = git(['rev-list', '--all', '--objects'])
const types = git(['cat-file', '--batch-check=%(objecttype) %(objectname)'], objects.split('\n').map((line) => line.split(' ')[0]).join('\n'))
const isBlob = new Set(types.split('\n').filter((line) => line.startsWith('blob ')).map((line) => line.slice('blob '.length)))
let blobs = 0
for (const line of objects.split('\n')) {
  const space = line.indexOf(' ')
  if (space < 0) continue
  const [sha, path] = [line.slice(0, space), line.slice(space + 1)]
  if (!isBlob.has(sha)) continue
  blobs += 1
  const found = forbiddenReferencesIn(path, git(['cat-file', 'blob', sha]))
  if (found.length > 0) findings.push(`file ${path} (blob ${sha.slice(0, 12)}): ${found.join(', ')}`)
}

// Every commit message reachable from a branch or tag.
const commits = git(['log', '--all', '--format=%H%x00%B%x00']).split('\0')
let messages = 0
for (let i = 0; i + 1 < commits.length; i += 2) {
  const sha = (commits[i] ?? '').trim()
  if (sha.length === 0) continue
  messages += 1
  const found = forbiddenReferencesInMessage(commits[i + 1] ?? '')
  if (found.length > 0) findings.push(`message of commit ${sha.slice(0, 12)}: ${found.join(', ')}`)
}

if (findings.length > 0) {
  console.error(`check-history: ${findings.length} finding(s) in ${blobs} file versions and ${messages} commit messages:`)
  for (const finding of findings) console.error(`  - ${finding}`)
  process.exit(1)
}
console.log(`check-history: clean (${blobs} file versions, ${messages} commit messages).`)
