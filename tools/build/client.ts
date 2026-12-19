// Generate the browser bundle at plugin/client.js and the Host entry at plugin/index.js from the
// TypeScript sources in src/ plus the translation data in vi-packs/*.json and vi-meta/*.json.
//
// The sources are compiled with the stock `tsc` (tsconfig.build.json) into .tmp/dist, then this
// script writes three artifacts: the Host entry, the browser entry, and the package-local chunk
// that carries the translation data. The chunk is named after its content revision, so a browser
// that cached an older pack can never be served stale bytes, and the entry only has to name it.
// Fails unless every manifest namespace has a translation with matching keys and placeholders,
// and unless every shipped package title/description has a Vietnamese translation.
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { BUNDLE_DIR, MODULE_ID, SRC_DIR, dataChunks } from '../lib/bundle.ts'
import { hostTextCoverage, loadMetaSource, metaCoverage, readMetaTranslations } from '../lib/meta.ts'
import type { MetaPackage } from '../lib/meta.ts'
import { enPath, loadFileManifest, packsPath, readJson, repoPath } from '../lib/repo.ts'
import { placeholderKey } from '../lib/text.ts'

/** One namespace of the generated bundle: its Vietnamese dictionary, keyed by the English key. */
interface Section {
  ns: string
  dict: Record<string, string>
}

/** Where `tsc` writes the compiled sources; `.tmp/` is git-ignored, so only the artifacts are committed. */
const BUILD_DIR = '.tmp/dist'

// Compile src/ with the stock compiler. `stdio: 'inherit'` keeps tsc's own diagnostics visible, so a
// type error reads exactly as it would from `npm run build`.
if (!fs.existsSync(repoPath(SRC_DIR, 'client.ts')) || !fs.existsSync(repoPath(SRC_DIR, 'index.ts'))) {
  console.error(`build/client: ${SRC_DIR}/client.ts and ${SRC_DIR}/index.ts are the bundle source — both are required`)
  process.exit(1)
}
const tsc = repoPath('node_modules', 'typescript', 'bin', 'tsc')
if (!fs.existsSync(tsc)) {
  console.error('build/client: TypeScript is not installed — run `npm install` first')
  process.exit(1)
}
const compiled = spawnSync(process.execPath, [tsc, '-p', repoPath('tsconfig.build.json')], { stdio: 'inherit' })
if (compiled.status !== 0) {
  console.error('build/client: tsc failed')
  process.exit(compiled.status ?? 1)
}

const manifest = loadFileManifest()
const metaSource = loadMetaSource()

const problems: string[] = []
const sections: Section[] = []
let keyTotal: number = 0
const partial: boolean = process.argv.includes('--allow-missing')

for (const entry of manifest) {
  const en = readJson<Record<string, string>>(enPath(entry.file))
  const viPath = packsPath(entry.file)
  if (!fs.existsSync(viPath)) {
    problems.push(`missing vi-packs/${entry.file}${partial ? ' (skipped)' : ''}`)
    continue
  }
  let vi: Record<string, string>
  try {
    vi = readJson<Record<string, string>>(viPath)
  } catch (e) {
    problems.push(`invalid JSON in vi-packs/${entry.file}: ${(e as Error).message}`)
    continue
  }
  const enKeys = Object.keys(en)
  for (const key of enKeys) {
    if (!(key in vi)) {
      problems.push(`${entry.ns}: missing key ${key}`)
      continue
    }
    if (typeof vi[key] !== 'string' || (vi[key].trim() === '' && en[key].trim() !== '')) {
      problems.push(`${entry.ns}/${key}: empty or non-string value`)
      continue
    }
    if (placeholderKey(en[key]) !== placeholderKey(vi[key])) {
      problems.push(`${entry.ns}/${key}: placeholder mismatch`)
    }
  }
  for (const key of Object.keys(vi)) {
    if (!(key in en)) problems.push(`${entry.ns}: extra key ${key}`)
  }
  const dict: Record<string, string> = {}
  for (const key of enKeys) if (key in vi) dict[key] = vi[key]
  keyTotal += Object.keys(dict).length
  sections.push({ ns: entry.ns, dict })
}

if (partial && problems.length) console.warn(`build/client: partial build — ${problems.length} namespace(s) missing`)

// Package display text: the browser overlay resolves it by the English original, so a shipped
// package title or description without a translation is a build failure.
const metaSourcePackages: MetaPackage[] = metaSource.packages ?? []
const byName = new Map<string, MetaPackage>(metaSourcePackages.map((pkg) => [pkg.name, pkg] as const))
const readMeta = readMetaTranslations(byName)
const problemsMeta: string[] = []
for (const p of readMeta.problems) {
  switch (p.kind) {
    case 'invalid-json':
      problemsMeta.push(`invalid JSON in vi-meta/${p.file}: ${p.message}`)
      break
    case 'not-an-object':
      problemsMeta.push(`${p.file}: top level must be an object keyed by package name`)
      break
    case 'duplicate':
      problemsMeta.push(`vi-meta: ${p.name} translated twice (again in ${p.second})`)
      break
    case 'unknown-field':
      problemsMeta.push(`${p.name}: unknown field ${p.field}`)
      break
    case 'entry-not-an-object':
      problemsMeta.push(`${p.name}: entry must be an object`)
      break
    case 'unknown-package':
      problemsMeta.push(`vi-meta: ${p.file}: ${p.name} is not in extract/meta.json`)
      break
  }
}
problems.push(...problemsMeta)

const coverage = metaCoverage(metaSourcePackages, readMeta.entries)
for (const pkg of coverage.missingTitles) problems.push(`${pkg.name}: no Vietnamese title in vi-meta/`)
for (const pkg of coverage.missingDescriptions) problems.push(`${pkg.name}: no Vietnamese description in vi-meta/`)
for (const conflict of coverage.conflicts) {
  problems.push(`${conflict.pkg}: ${conflict.role} ${JSON.stringify(conflict.english)} has two translations`)
}

const metaTitles: Record<string, string> = Object.fromEntries(coverage.titles)
const metaDescriptions: Record<string, string> = Object.fromEntries(coverage.descriptions)

// Host copy that reaches the GUI as an approval reason: the browser overlay resolves it by the
// English original, so a shipped reason without a translation is a build failure.
const host = hostTextCoverage()
const hostText: Record<string, string> = {}
for (const template of host.missing) {
  problems.push(`host text: no Vietnamese translation for ${JSON.stringify(template)}`)
}
for (const key of host.stale) {
  problems.push(`host text: ${JSON.stringify(key)} is not in extract/host-text.json`)
}
for (const entry of host.source) {
  if (entry.computable) continue
  const translation = host.part[entry.template]
  if (typeof translation === 'string' && translation.trim() !== '') hostText[entry.template] = translation
}

const allProblems: string[] = partial ? problems.filter((p) => !p.startsWith('missing ')) : problems
if (allProblems.length) {
  console.error(`build/client: ${allProblems.length} problem(s)`)
  for (const p of allProblems.slice(0, 60)) console.error('  ' + p)
  process.exit(1)
}

// The translation data the browser half loads as a package-local chunk. The chunk is emitted as
// JSON inside a factory registration, so it needs no `require` and stays a classic script, and its
// file name carries the content revision the browser caches by.
const compiledClient: string = fs.readFileSync(repoPath(BUILD_DIR, 'client.js'), 'utf8')
const compiledHost: string = fs.readFileSync(repoPath(BUILD_DIR, 'index.js'), 'utf8')
const bundleData = {
  DICTIONARIES: Object.fromEntries(sections.map(({ ns, dict }) => [ns, dict])),
  HOST_TEXT: hostText,
  META_TITLES: metaTitles,
  META_DESCRIPTIONS: metaDescriptions,
}
const dataJson: string = JSON.stringify(bundleData, null, 2)
const dataRevision: string = createHash('sha1').update(dataJson).digest('hex').slice(0, 12)
const dataFileName: string = `client.data.${dataRevision}.js`
const dataSpecifier: string = `./${dataFileName}`

// The Host half is a module the Loader imports directly, so it keeps its `export`; the browser half
// is concatenated into one classic script by the Client module system, so a top-level `import` or
// `export` there would be a syntax error. The chunk is a classic script too: it registers a factory
// through the same browser global. Both invariants are asserted here rather than left to the
// browser, and the smoke test asserts them again against the written artifacts.
if (/^\s*(?:import|export)\s/m.test(compiledClient)) {
  console.error('build/client: src/client.ts compiled to a module — the browser half must stay a classic script')
  process.exit(1)
}
if (!/^\s*export\s/m.test(compiledHost)) {
  console.error('build/client: src/index.ts compiled without an export — the Host entry must stay a module')
  process.exit(1)
}
if (!compiledClient.includes(MODULE_ID)) {
  console.error(`build/client: src/client.ts does not register ${JSON.stringify(MODULE_ID)}`)
  process.exit(1)
}

// A classic script shares the page's global lexical environment. HMR and an uninstall/reinstall
// execute a changed entry again in that same realm, so top-level declarations would either collide
// with the previous run or leak into other bundles. Keep the entry and its chunk name in a private
// function scope; the leading semicolon keeps the wrapper safe in a concatenated combo script.
const clientArtifact = `// Generated by tools/build/client.ts from src/client.ts, vi-packs/ and vi-meta/ — do not edit.\n` +
  `// The translation data is the package-local chunk ${dataFileName}; the entry loads it through require.async.\n` +
  `;(function () {\nconst DATA_CHUNK = ${JSON.stringify(dataSpecifier)};\n\n${compiledClient}\n})();\n`
const chunkArtifact = `// Generated by tools/build/client.ts from vi-packs/ and vi-meta/ — do not edit.\n` +
  `// Package-local chunk ${dataFileName}: the browser half loads it through require.async.\n` +
  `window.__ModuleLoader__.load({ id: ${JSON.stringify(MODULE_ID)}, chunk: ${JSON.stringify(dataFileName)}, ` +
  `factory: () => (${dataJson}) });\n`
const hostArtifact = `// Generated by tools/build/client.ts from src/index.ts — do not edit.\n${compiledHost}`

if (/^\s*(?:import|export)\s/m.test(chunkArtifact)) {
  console.error('build/client: the translation chunk must stay a classic script')
  process.exit(1)
}
if (!chunkArtifact.includes(`chunk: ${JSON.stringify(dataFileName)}`)) {
  console.error(`build/client: the translation chunk does not register ${JSON.stringify(dataFileName)}`)
  process.exit(1)
}

for (const name of dataChunks()) {
  if (name !== dataFileName) fs.unlinkSync(repoPath(BUNDLE_DIR, name))
}

fs.writeFileSync(repoPath(BUNDLE_DIR, 'client.js'), clientArtifact, 'utf8')
fs.writeFileSync(repoPath(BUNDLE_DIR, dataFileName), chunkArtifact, 'utf8')
fs.writeFileSync(repoPath(BUNDLE_DIR, 'index.js'), hostArtifact, 'utf8')
console.log(
  `build/client: ${sections.length} namespaces, ${keyTotal} keys, ` +
    `${Object.keys(metaTitles).length} package titles, ${Object.keys(metaDescriptions).length} descriptions, ` +
    `${Object.keys(hostText).length} host texts, ` +
    `${(Buffer.byteLength(dataJson) / 1024).toFixed(1)} KiB data (${dataFileName}), ` +
    `${(Buffer.byteLength(clientArtifact) / 1024).toFixed(1)} KiB client, ` +
    `${(Buffer.byteLength(hostArtifact) / 1024).toFixed(1)} KiB host`,
)
