// Check that the two bundle manifests still describe the same bundle. The repository-root manifest
// is the install face of a plain Git URL (a Git install packages the repository root), and the
// bundle-directory manifest is the install face of a subdirectory spec
// (`<repository-url>#path:/plugin`). DSH loads whichever manifest the install target selects, so a
// drift between them installs a different bundle than the one the repository documents.
import fs from 'node:fs'
import path from 'node:path'
import { BUNDLE_DIR, BUNDLE_MANIFEST, ROOT_MANIFEST, readBundleManifest, readRootManifest } from '../lib/bundle.ts'
import type { Manifest } from '../lib/bundle.ts'
import { repoPath } from '../lib/repo.ts'

const problems: string[] = []
const root: Manifest = readRootManifest()
const bundle: Manifest = readBundleManifest()

// Identity fields the two manifests must agree on; `name` decides the dependency name an install
// records and must match the module name the bundle patch inserts.
for (const field of ['name', 'version', 'description', 'type']) {
  if (root[field] !== bundle[field]) {
    problems.push(`${field}: ${ROOT_MANIFEST} ${JSON.stringify(root[field])} vs ${BUNDLE_MANIFEST} ${JSON.stringify(bundle[field])}`)
  }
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
    if (target.includes('*')) continue
    if (!fs.existsSync(path.resolve(dir, target))) problems.push(`${label} manifest: ${target} (exports "${subpath}") does not exist`)
  }
  if (bundleEntry(manifest, dir) === undefined) problems.push(`${label} manifest: no module entry (set main or keep index.js at the manifest directory)`)
}

// The bundle patch inserts the row the loader resolves; its module name is the manifest name.
// The `- id:` match is anchored so a matching `name:` line cannot satisfy the id check.
const patchText: string = fs.readFileSync(repoPath(BUNDLE_DIR, 'cordis.patch.yml'), 'utf8')
if (!patchText.includes(`name: '${bundle.name}'`)) {
  problems.push(`${BUNDLE_DIR}/cordis.patch.yml does not insert a row named ${JSON.stringify(bundle.name)}`)
}
if (!/^\s*-\s+id:\s*dsh-vi-pack\s*(?:#.*)?$/m.test(patchText)) {
  problems.push(`${BUNDLE_DIR}/cordis.patch.yml does not insert a row with id dsh-vi-pack`)
}

// The locale exports carry the bundle's own display text, one file per language id DSH supports.
// The Host reads every `locale/*.json` as a language map, so each file needs a `meta.title` and all
// of them must show the same project name.
const LOCALE_TITLE: string = 'DSH Vi Pack'
const localeDir = repoPath(BUNDLE_DIR, 'locale')
for (const language of ['en', 'vi']) {
  if (!fs.existsSync(path.join(localeDir, `${language}.json`))) {
    problems.push(`${BUNDLE_DIR}/locale/${language}.json is missing`)
  }
}
for (const file of fs.readdirSync(localeDir).filter((name) => name.endsWith('.json')).sort()) {
  // The parsed locale file is only inspected for `meta.title`, so nothing else about it is typed.
  let meta: { title?: unknown } | undefined
  try {
    meta = (JSON.parse(fs.readFileSync(path.join(localeDir, file), 'utf8')) as { meta?: { title?: unknown } }).meta
  } catch (e) {
    problems.push(`${BUNDLE_DIR}/locale/${file}: invalid JSON (${(e as Error).message})`)
    continue
  }
  if (typeof meta?.title !== 'string' || meta.title.trim() === '') {
    problems.push(`${BUNDLE_DIR}/locale/${file}: meta.title is missing`)
  } else if (meta.title !== LOCALE_TITLE) {
    problems.push(
      `${BUNDLE_DIR}/locale/${file}: meta.title ${JSON.stringify(meta.title)} is not ${JSON.stringify(LOCALE_TITLE)}`,
    )
  }
}

if (problems.length) {
  console.error(`validate/manifest: ${problems.length} problem(s)`)
  for (const problem of problems) console.error('  ' + problem)
  process.exit(1)
}
console.log(`validate/manifest: OK (${root.name}@${root.version}, ${BUNDLE_DIR}/ bundle directory)`)
