/**
 * What must not appear in the repository. The library is storage- and framework-agnostic, so naming a storage engine or
 * server framework is a sign that code was copied from an application; the other rules catch details of where the code
 * comes from (hosts, paths, environment and flag names), contact details and anything that looks like a credential.
 * Every rule is generic on purpose: the lists name many products so that none of them stands out.
 *
 * Shared by `test/boundary.test.ts` (the files of the current tree) and `scripts/check-history.ts` (every version of
 * every file in the git history, and every commit message).
 */
export const INTERNAL_REFERENCES: ReadonlyArray<readonly [string, RegExp]> = [
  [
    'storage engine',
    /\b(mongo\w*|redis|valkey|memcached?|postgres\w*|mysql|mariadb|sqlite\d?|mssql|oracledb|cassandra|scylla\w*|couchdb|couchbase|dynamodb|firestore|elasticsearch|opensearch|neo4j|clickhouse|cockroach\w*|supabase|prisma|typeorm|sequelize|knex|drizzle-orm)\b/i,
  ],
  [
    'server framework',
    /\b(nest(js)?|express|fastify|koa|hapi|adonis(js)?|loopback|feathers(js)?|sails(js)?|django|fastapi|laravel|symfony|spring boot|ruby on rails)\b|@(nestjs|hapi|adonisjs|loopback|feathersjs)\//i,
  ],
  ['docs path', /\bdocs\//],
  ['local path', /(^|[\s'"`(])(\/Users\/|\/home\/|~\/|[A-Za-z]:\\Users\\)\w/],
  ['internal host', /\b[a-z0-9-]+(\.[a-z0-9-]+)*\.(internal|local|localdomain|lan|corp|intranet|svc)\b|\blocalhost:\d+/i],
  ['internal route', /\/(internal|admin|private)\/[\w-]|\/api\/v\d+\//i],
  ['environment name', /\b(dev|stage|staging|prod|production|preprod|qa|uat)[-_]?\d+\b/i],
  ['feature flag', /\b[A-Z][A-Z0-9]*(_[A-Z0-9]+)*_(ENABLED|DISABLED|FLAG|FLAGS|TOGGLE)\b|\b(FEATURE|FF)_[A-Z0-9_]+\b/],
  [
    'secret',
    /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bAKIA[0-9A-Z]{16}\b|\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}|\bgithub_pat_\w{30,}|\bglpat-[\w-]{20,}|\bnpm_[A-Za-z0-9]{30,}|\b[sr]k_(live|test)_[A-Za-z0-9]{10,}|\bsk-[\w-]{20,}|\bxox[abprs]-[\w-]{10,}|\bAIza[\w-]{35}|\beyJ[\w-]{8,}\.eyJ[\w-]{8,}\.|\b[a-z][a-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@|\b(password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)\b['"]?\s*[:=]\s*['"][^'"\s]{8,}['"]/i,
  ],
  ['email address', /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/],
  ['IPv4 address', /\b\d{1,3}(\.\d{1,3}){3}\b/],
]

const ALL_LABELS = INTERNAL_REFERENCES.map(([label]) => label)

/**
 * The only exceptions, by repository path (always with `/`): the standard license text ("express or implied"), the
 * address that receives vulnerability reports, and the files whose patterns and self-checks must spell out what they
 * look for.
 */
export const ALLOWED: Readonly<Record<string, readonly string[]>> = {
  LICENSE: ['server framework'],
  'SECURITY.md': ['email address'],
  'test/internal-references.ts': ALL_LABELS,
  'test/boundary.test.ts': ALL_LABELS,
}

/** Labels of every internal reference found in `source`, ignoring exceptions. */
export function internalReferencesIn(source: string): string[] {
  return INTERNAL_REFERENCES.filter(([, pattern]) => pattern.test(source)).map(([label]) => label)
}

/** Internal references in the file at `path` (repository path, `/` or the platform separator) not allowed for it. */
export function forbiddenReferencesIn(path: string, source: string): string[] {
  const allowed = ALLOWED[path.replaceAll('\\', '/')] ?? []
  return internalReferencesIn(source).filter((label) => !allowed.includes(label))
}

/** Commit trailers (`Co-Authored-By: Name <address>`) carry an address by design; they are not scanned. */
const TRAILER = /^(Co-Authored-By|Signed-off-by|Reviewed-by):.*$/gim

/** Internal references in a commit message. No exceptions apart from the standard trailers. */
export function forbiddenReferencesInMessage(message: string): string[] {
  return internalReferencesIn(message.replace(TRAILER, ''))
}
