// Bump the bundle version in both manifests and the lockfile without committing or publishing.
import { BUNDLE_MANIFEST, ROOT_MANIFEST } from '../lib/bundle.ts'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { readJsonObject, repoPath, writeFileAtomic } from '../lib/repo.ts'
import { isReleaseKind, nextVersion } from '../lib/release.ts'

interface VersionedManifest {
  version?: unknown
  [key: string]: unknown
}

interface Lockfile extends VersionedManifest {
  packages?: Record<string, { version?: unknown }>
}

const DEFINITION: CliDefinition = {
  usage: 'node tools/release/bump.ts <patch|minor|major> [--dry-run]',
  description: 'Bump the version in both manifests and package-lock.json. Does not commit or publish.',
  flags: ['dry-run'],
}

let cli: ParsedCli
try {
  cli = parseCli(process.argv.slice(2), DEFINITION)
} catch (error) {
  reportCliError(error, DEFINITION)
  process.exit(2)
}
if (cli.help) {
  console.log(formatHelp(DEFINITION))
  process.exit(0)
}
const kind = cli.positionals[0]
if (!kind || !isReleaseKind(kind) || cli.positionals.length !== 1) {
  reportCliError(new Error('expected exactly one release kind: patch, minor or major'), DEFINITION)
  process.exit(2)
}
const dryRun = cli.flags.has('dry-run')
const rootPath = repoPath(ROOT_MANIFEST)
const bundlePath = repoPath(BUNDLE_MANIFEST)
const lockPath = repoPath('package-lock.json')
const root = readJsonObject<VersionedManifest>(rootPath)
const bundle = readJsonObject<VersionedManifest>(bundlePath)
const lock = readJsonObject<Lockfile>(lockPath)
if (typeof root.version !== 'string') throw new Error(`${ROOT_MANIFEST}: version is missing`)
if (typeof bundle.version !== 'string') throw new Error(`${BUNDLE_MANIFEST}: version is missing`)
if (root.version !== bundle.version) {
  throw new Error(`manifest versions differ (${root.version} vs ${bundle.version}); fix them before bumping`)
}
const previous = root.version
if (typeof lock.version !== 'string') throw new Error('package-lock.json: version is missing')
if (lock.version !== previous) {
  throw new Error(
    `package-lock.json version ${JSON.stringify(lock.version)} does not match the manifests (${previous}); fix it before bumping`,
  )
}
const lockRoot = lock.packages?.['']
if (!lockRoot || typeof lockRoot.version !== 'string') {
  throw new Error('package-lock.json: packages[""] entry is missing or has no version')
}
if (lockRoot.version !== previous) {
  throw new Error(
    `package-lock.json packages[""] version ${JSON.stringify(lockRoot.version)} does not match the manifests (${previous}); fix it before bumping`,
  )
}
const next = nextVersion(previous, kind)
if (!dryRun) {
  root.version = next
  bundle.version = next
  lock.version = next
  lockRoot.version = next
  for (const [file, value] of [[rootPath, root], [bundlePath, bundle], [lockPath, lock]] as const) {
    writeFileAtomic(file, JSON.stringify(value, null, 2) + '\n')
  }
}
console.log(`${dryRun ? 'would bump' : 'bumped'} ${previous} -> ${next} (${kind})`)
if (dryRun) console.log(`  ${ROOT_MANIFEST}: ${previous} -> ${next}\n  ${BUNDLE_MANIFEST}: ${previous} -> ${next}\n  package-lock.json: ${previous} -> ${next}`)
