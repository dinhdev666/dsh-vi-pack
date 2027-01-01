// Check that the two bundle manifests still describe the same bundle. The repository-root manifest
// is the install face of a plain Git URL (a Git install packages the repository root), and the
// bundle-directory manifest is the install face of a subdirectory spec
// (`<repository-url>#path:/plugin`). DSH loads whichever manifest the install target selects, so a
// drift between them installs a different bundle than the one the repository documents.
import fs from 'node:fs'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import { BUNDLE_DIR, BUNDLE_MANIFEST, DATA_CHUNK_PATTERN, ROOT_MANIFEST, readBundleManifest, readRootManifest } from '../lib/bundle.ts'
import type { Manifest } from '../lib/bundle.ts'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition } from '../lib/cli.ts'
import { repoPath } from '../lib/repo.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/validate/manifest.ts [--json]',
  description: 'Check that both bundle manifests, exports, files and locale files describe one bundle.',
  flags: ['json'],
  allowPositional: false,
}

let cli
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
const JSON_OUTPUT: boolean = cli.flags.has('json')
const problems: string[] = []

let root: Manifest | undefined
let bundle: Manifest | undefined
try {
  root = readRootManifest()
} catch (error) {
  problems.push(`${ROOT_MANIFEST}: ${(error as Error).message}`)
}
try {
  bundle = readBundleManifest()
} catch (error) {
  problems.push(`${BUNDLE_MANIFEST}: ${(error as Error).message}`)
}

/** Convert a simple `*` glob into a regular expression matching one relative path. */
function globPattern(pattern: string): RegExp {
  const escaped = pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')
  return new RegExp(`^${escaped}$`)
}

/** Whether a `files` array includes the given bundle-relative file. */
function filesCover(files: unknown, relative: string): boolean {
  if (!Array.isArray(files)) return false
  return files.some((entry) => typeof entry === 'string' && globPattern(entry).test(relative))
}

/** Whether a wildcard export pattern matches at least one real file under its base directory. */
function wildcardMatches(dir: string, target: string): boolean {
  const normalized = target.replace(/^\.\//, '')
  const wildcardAt = normalized.indexOf('*')
  if (wildcardAt < 0) return fs.existsSync(path.resolve(dir, target))
  const prefix = normalized.slice(0, normalized.lastIndexOf('/', wildcardAt) + 1)
  const base = path.resolve(dir, prefix)
  if (!fs.existsSync(base) || !fs.statSync(base).isDirectory()) return false
  const pattern = globPattern(normalized.slice(prefix.length))
  return fs.readdirSync(base).some((name) => pattern.test(name))
}

if (root && bundle) {
  // Identity fields the two manifests must agree on; `name` decides the dependency name an install
  // records and must match the module name the bundle patch inserts.
  for (const field of ['name', 'version', 'description', 'type'] as const) {
    if (root[field] !== bundle[field]) {
      problems.push(`${field}: ${ROOT_MANIFEST} ${JSON.stringify(root[field])} vs ${BUNDLE_MANIFEST} ${JSON.stringify(bundle[field])}`)
    }
  }
  if (!isDeepStrictEqual(root.keywords, bundle.keywords)) {
    problems.push(`keywords: ${ROOT_MANIFEST} and ${BUNDLE_MANIFEST} differ`)
  }
  if (!isDeepStrictEqual(root.dsh?.client, bundle.dsh?.client)) {
    problems.push(`dsh.client: ${ROOT_MANIFEST} and ${BUNDLE_MANIFEST} differ`)
  }

  // Every resource the loader or the client module system resolves through `exports` must exist
  // relative to the manifest that declares it. The Loader's module resolution also falls back to a
  // package-root entry the CJS way (`main`, else `index.js`), so both manifests need one.
  const ENTRY_EXTENSIONS: string[] = ['js', 'mjs', 'cjs']
  const bundleEntry = (manifest: Manifest, dir: string): string | undefined => {
    const declared = typeof manifest.main === 'string' ? manifest.main : undefined
    if (declared !== undefined) {
      return fs.existsSync(path.resolve(dir, declared)) ? declared : undefined
    }
    return ENTRY_EXTENSIONS.map((extension) => `index.${extension}`).find((entry) => fs.existsSync(path.resolve(dir, entry)))
  }
  const checked: [string, Manifest, string][] = [
    ['root', root, repoPath()],
    ['bundle', bundle, repoPath(BUNDLE_DIR)],
  ]
  const rootEntry = bundleEntry(root, repoPath())
  const bundleEntryPath = bundleEntry(bundle, repoPath(BUNDLE_DIR))
  if (
    rootEntry !== undefined &&
    bundleEntryPath !== undefined &&
    path.resolve(repoPath(), rootEntry) !== path.resolve(repoPath(BUNDLE_DIR), bundleEntryPath)
  ) {
    problems.push(
      `main: ${ROOT_MANIFEST} entry ${rootEntry} does not point at the bundle entry ${BUNDLE_DIR}/${bundleEntryPath}`,
    )
  }
  for (const [label, manifest, dir] of checked) {
    // `dsh` is JSON, so the guard below also has to accept an explicit `null`.
    const dsh: Manifest['dsh'] | null = manifest.dsh
    const bundlePatch = typeof dsh === 'object' && dsh !== null ? dsh.bundle : undefined
    const patch = bundlePatch?.patch
    if (typeof patch !== 'string') problems.push(`${label} manifest: dsh.bundle.patch is not a string`)
    else if (!fs.existsSync(path.resolve(dir, patch))) problems.push(`${label} manifest: ${patch} does not exist`)
    for (const [subpath, target] of Object.entries(manifest.exports ?? {}) as [string, string][]) {
      if (subpath === './package.json') continue
      if (typeof target !== 'string') {
        problems.push(`${label} manifest: exports["${subpath}"] is not a string`)
        continue
      }
      if (target.includes('*')) {
        if (!wildcardMatches(dir, target)) {
          problems.push(`${label} manifest: exports["${subpath}"] pattern ${target} matches no file`)
        }
        continue
      }
      if (!fs.existsSync(path.resolve(dir, target))) problems.push(`${label} manifest: ${target} (exports "${subpath}") does not exist`)
    }
    if (bundleEntry(manifest, dir) === undefined) problems.push(`${label} manifest: no module entry (set main or keep index.js at the manifest directory)`)
  }

  // Both install faces expose the same subpaths; the root manifest only prefixes plugin/.
  const rootExports = root.exports ?? {}
  const bundleExports = bundle.exports ?? {}
  const expectedRoot = new Map<string, string>()
  for (const [subpath, target] of Object.entries(bundleExports)) {
    if (subpath === './package.json') continue
    if (typeof target !== 'string') continue
    expectedRoot.set(subpath, target.startsWith('./') ? `./${BUNDLE_DIR}/${target.slice(2)}` : target)
  }
  for (const [subpath, target] of expectedRoot) {
    if (rootExports[subpath] !== target) {
      problems.push(`exports["${subpath}"]: ${ROOT_MANIFEST} ${JSON.stringify(rootExports[subpath])} vs expected ${JSON.stringify(target)}`)
    }
  }
  for (const subpath of Object.keys(rootExports)) {
    if (subpath !== './package.json' && !expectedRoot.has(subpath)) {
      problems.push(`exports["${subpath}"]: ${ROOT_MANIFEST} has an extra export not present in ${BUNDLE_MANIFEST}`)
    }
  }

  // Every shipped artifact must be covered by `files` of its install face.
  const bundleDir = repoPath(BUNDLE_DIR)
  const bundleDirExists = fs.existsSync(bundleDir) && fs.statSync(bundleDir).isDirectory()
  if (!bundleDirExists) problems.push(`${BUNDLE_DIR}/ directory is missing`)
  const chunks = bundleDirExists ? fs.readdirSync(bundleDir).filter((name) => DATA_CHUNK_PATTERN.test(name)).sort() : []
  if (bundleDirExists) {
    // The translation chunk is content-addressed and client.js names exactly one of them.
    if (chunks.length !== 1) {
      problems.push(
        `${BUNDLE_DIR}: expected exactly one client.data.<revision>.js chunk, found ${chunks.length}` +
          (chunks.length ? ` (${chunks.join(', ')})` : ''),
      )
    }
    const clientFile = path.join(bundleDir, 'client.js')
    if (!fs.existsSync(clientFile)) {
      problems.push(`${BUNDLE_DIR}/client.js is missing`)
    } else {
      let clientText = ''
      try {
        clientText = fs.readFileSync(clientFile, 'utf8')
      } catch (error) {
        problems.push(`${BUNDLE_DIR}/client.js: ${(error as Error).message}`)
      }
      const named = /const DATA_CHUNK = "\.\/(client\.data\.[0-9a-f]{12}\.js)";/.exec(clientText)
      if (!named) {
        problems.push(`${BUNDLE_DIR}/client.js does not declare a DATA_CHUNK specifier`)
      } else if (!chunks.includes(named[1])) {
        problems.push(`${BUNDLE_DIR}/client.js names ${named[1]}, which is not present in ${BUNDLE_DIR}/`)
      } else {
        for (const chunk of chunks) {
          if (chunk !== named[1]) {
            problems.push(`${BUNDLE_DIR}/${chunk} is a stale chunk; ${BUNDLE_DIR}/client.js names ${named[1]}`)
          }
        }
      }
    }
  }
  const localeNames = fs.existsSync(repoPath(BUNDLE_DIR, 'locale'))
    ? fs.readdirSync(repoPath(BUNDLE_DIR, 'locale')).filter((name) => name.endsWith('.json')).sort()
    : []
  const rootRequired = [
    'package.json',
    'plugin/index.js',
    'plugin/client.js',
    'plugin/cordis.patch.yml',
    'plugin/icon.svg',
    ...localeNames.map((name) => `plugin/locale/${name}`),
    ...chunks.map((name) => `plugin/${name}`),
  ]
  for (const file of rootRequired) {
    if (!filesCover(root.files, file)) problems.push(`${ROOT_MANIFEST}: files does not include ${file}`)
  }
  const bundleRequired = [
    'index.js',
    'client.js',
    'cordis.patch.yml',
    'icon.svg',
    ...localeNames.map((name) => `locale/${name}`),
    ...chunks.map((name) => name),
  ]
  for (const file of bundleRequired) {
    if (!filesCover(bundle.files, file)) problems.push(`${BUNDLE_MANIFEST}: files does not include ${file}`)
  }
}

// The bundle patch inserts the row the loader resolves; its module name is the manifest name.
// The `- id:` match is anchored so a matching `name:` line cannot satisfy the id check.
const patchPath = repoPath(BUNDLE_DIR, 'cordis.patch.yml')
if (!fs.existsSync(patchPath)) {
  problems.push(`${BUNDLE_DIR}/cordis.patch.yml is missing`)
} else {
  try {
    const patchText: string = fs.readFileSync(patchPath, 'utf8')
    if (bundle) {
      // Anchored to a real `name:` line so a comment that quotes the row cannot satisfy it.
      const escapedName = bundle.name!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
      const nameLine = new RegExp(`^\\s*name:\\s*['"]?${escapedName}['"]?\\s*(?:#.*)?$`, 'm')
      if (!nameLine.test(patchText)) {
        problems.push(`${BUNDLE_DIR}/cordis.patch.yml does not insert a row named ${JSON.stringify(bundle.name)}`)
      }
    }
    if (!/^\s*-\s+id:\s*dsh-vi-pack\s*(?:#.*)?$/m.test(patchText)) {
      problems.push(`${BUNDLE_DIR}/cordis.patch.yml does not insert a row with id dsh-vi-pack`)
    }
  } catch (error) {
    problems.push(`${BUNDLE_DIR}/cordis.patch.yml: ${(error as Error).message}`)
  }
}

// The locale exports carry the bundle's own display text, one file per language id DSH supports.
// The Host reads every `locale/*.json` as a language map, so each file needs a `meta.title` and all
// of them must show the same project name.
const LOCALE_TITLE: string = 'DSH Vi Pack'
const EXPECTED_LANGUAGES: string[] = ['de', 'en', 'es', 'fr', 'ja', 'pt', 'ru', 'vi', 'zh']
const localeDir = repoPath(BUNDLE_DIR, 'locale')
if (!fs.existsSync(localeDir) || !fs.statSync(localeDir).isDirectory()) {
  problems.push(`${BUNDLE_DIR}/locale directory is missing`)
} else {
  const localeFiles = fs.readdirSync(localeDir).filter((name) => name.endsWith('.json')).sort()
  for (const language of EXPECTED_LANGUAGES) {
    if (!localeFiles.includes(`${language}.json`)) problems.push(`${BUNDLE_DIR}/locale/${language}.json is missing`)
  }
  for (const file of localeFiles) {
    const language = file.slice(0, -'.json'.length)
    if (!EXPECTED_LANGUAGES.includes(language)) problems.push(`${BUNDLE_DIR}/locale/${file}: unexpected locale file`)
    let meta: { title?: unknown; description?: unknown } | undefined
    try {
      const parsed = JSON.parse(fs.readFileSync(path.join(localeDir, file), 'utf8')) as { meta?: { title?: unknown; description?: unknown } }
      meta = parsed.meta
    } catch (error) {
      problems.push(`${BUNDLE_DIR}/locale/${file}: invalid JSON (${(error as Error).message})`)
      continue
    }
    if (typeof meta?.title !== 'string' || meta.title.trim() === '') {
      problems.push(`${BUNDLE_DIR}/locale/${file}: meta.title is missing`)
    } else if (meta.title !== LOCALE_TITLE) {
      problems.push(
        `${BUNDLE_DIR}/locale/${file}: meta.title ${JSON.stringify(meta.title)} is not ${JSON.stringify(LOCALE_TITLE)}`,
      )
    }
    if (typeof meta?.description !== 'string' || meta.description.trim() === '') {
      problems.push(`${BUNDLE_DIR}/locale/${file}: meta.description is missing`)
    }
  }
}

if (JSON_OUTPUT) {
  console.log(JSON.stringify({ tool: 'validate/manifest', ok: problems.length === 0, problems }, null, 2))
} else if (problems.length) {
  console.error(`validate/manifest: ${problems.length} problem(s)`)
  for (const problem of problems) console.error('  ' + problem)
} else if (root) {
  console.log(`validate/manifest: OK (${root.name}@${root.version}, ${BUNDLE_DIR}/ bundle directory)`)
}
process.exit(problems.length ? 1 : 0)
