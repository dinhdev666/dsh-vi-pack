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
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import {
  checkHostText,
  checkMetaText,
  hostTextCoverage,
  loadMetaSource,
  metaCoverage,
  readMetaTranslations,
} from '../lib/meta.ts'
import type { MetaPackage } from '../lib/meta.ts'
import {
  enPath,
  loadFileManifest,
  packsPath,
  readJsonObject,
  repoPath,
  writeFileAtomic,
} from '../lib/repo.ts'
import { placeholderKey } from '../lib/text.ts'

/** One namespace of the generated bundle: its Vietnamese dictionary, keyed by the English key. */
interface Section {
  ns: string
  dict: Record<string, string>
}

/** Where `tsc` writes the compiled sources; `.tmp/` is git-ignored, so only the artifacts are committed. */
const BUILD_DIR = '.tmp/dist'

const DEFINITION: CliDefinition = {
  usage: 'node tools/build/client.ts [--allow-missing]',
  description:
    'Compile src/ and regenerate plugin/client.js, the translation chunk and plugin/index.js.\n' +
    '--allow-missing skips missing namespace pack files (vi-packs/<ns>.json) and reports how many\n' +
    'were skipped; missing keys, empty values, placeholder mismatches, malformed data and missing\n' +
    'package/Host translations stay fatal.',
  flags: ['allow-missing'],
  allowPositional: false,
}

/** A missing namespace pack file is the one finding --allow-missing tolerates; the rest are fatal. */
type ProblemKind = 'missing-namespace' | 'invalid'

/** One build finding, tagged so --allow-missing can tolerate exactly a missing namespace file. */
interface Problem {
  kind: ProblemKind
  message: string
}

/** Only a missing namespace pack file is tolerated by --allow-missing. */
const isSkippedNamespace = (problem: Problem): boolean => problem.kind === 'missing-namespace'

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

const problems: Problem[] = []
const sections: Section[] = []
let keyTotal: number = 0
const partial: boolean = cli.flags.has('allow-missing')

for (const entry of manifest) {
  const en = readJsonObject<Record<string, string>>(enPath(entry.file))
  const viPath = packsPath(entry.file)
  if (!fs.existsSync(viPath)) {
    problems.push({ kind: 'missing-namespace', message: `missing vi-packs/${entry.file}` })
    continue
  }
  let vi: Record<string, unknown>
  try {
    vi = readJsonObject<Record<string, unknown>>(viPath)
  } catch (e) {
    problems.push({ kind: 'invalid', message: `vi-packs/${entry.file}: ${(e as Error).message}` })
    continue
  }
  const enKeys = Object.keys(en)
  const enKeySet = new Set(enKeys)
  for (const key of enKeys) {
    if (!Object.hasOwn(vi, key)) {
      problems.push({ kind: 'invalid', message: `${entry.ns}: missing key ${key}` })
      continue
    }
    const value = vi[key]
    if (typeof value !== 'string' || (value.trim() === '' && en[key].trim() !== '')) {
      problems.push({ kind: 'invalid', message: `${entry.ns}/${key}: empty or non-string value` })
      continue
    }
    if (placeholderKey(en[key]) !== placeholderKey(value)) {
      problems.push({ kind: 'invalid', message: `${entry.ns}/${key}: placeholder mismatch` })
    }
  }
  for (const key of Object.keys(vi)) {
    if (!enKeySet.has(key)) problems.push({ kind: 'invalid', message: `${entry.ns}: extra key ${key}` })
  }
  const dict: Record<string, string> = Object.create(null) as Record<string, string>
  for (const key of enKeys) if (Object.hasOwn(vi, key) && typeof vi[key] === 'string') dict[key] = vi[key]
  keyTotal += Object.keys(dict).length
  sections.push({ ns: entry.ns, dict })
}

// Package display text: the browser overlay resolves it by the English original, so a shipped
// package title or description without a translation is a build failure.
const metaSourcePackages: MetaPackage[] = metaSource.packages ?? []
const byName = new Map<string, MetaPackage>(metaSourcePackages.map((pkg) => [pkg.name, pkg] as const))
const readMeta = readMetaTranslations(byName)
const problemsMeta: Problem[] = []
for (const p of readMeta.problems) {
  switch (p.kind) {
    case 'invalid-json':
      problemsMeta.push({ kind: 'invalid', message: `invalid JSON in vi-meta/${p.file}: ${p.message}` })
      break
    case 'not-an-object':
      problemsMeta.push({ kind: 'invalid', message: `${p.file}: top level must be an object keyed by package name` })
      break
    case 'duplicate':
      problemsMeta.push({ kind: 'invalid', message: `vi-meta: ${p.name} translated twice (again in ${p.second})` })
      break
    case 'unknown-field':
      problemsMeta.push({ kind: 'invalid', message: `${p.name}: unknown field ${p.field}` })
      break
    case 'entry-not-an-object':
      problemsMeta.push({ kind: 'invalid', message: `${p.name}: entry must be an object` })
      break
    case 'unknown-package':
      problemsMeta.push({ kind: 'invalid', message: `vi-meta: ${p.file}: ${p.name} is not in extract/meta.json` })
      break
  }
}
problems.push(...problemsMeta)

const coverage = metaCoverage(metaSourcePackages, readMeta.entries)
for (const pkg of coverage.missingTitles) {
  problems.push({ kind: 'invalid', message: `${pkg.name}: no Vietnamese title in vi-meta/` })
}
for (const pkg of coverage.missingDescriptions) {
  problems.push({ kind: 'invalid', message: `${pkg.name}: no Vietnamese description in vi-meta/` })
}
for (const conflict of coverage.conflicts) {
  problems.push({
    kind: 'invalid',
    message: `${conflict.pkg}: ${conflict.role} ${JSON.stringify(conflict.english)} has two translations`,
  })
}
for (const extra of coverage.extraFields) {
  problems.push({
    kind: 'invalid',
    message: `${extra.pkg}: ${extra.role} is translated but absent from extract/meta.json`,
  })
}
for (const [name, { entry }] of readMeta.entries) {
  if (typeof entry.title === 'string' && entry.title.trim() !== '') {
    for (const message of checkMetaText(name, 'title', entry.title).problems) {
      problems.push({ kind: 'invalid', message })
    }
  }
  if (typeof entry.description === 'string' && entry.description.trim() !== '') {
    for (const message of checkMetaText(name, 'description', entry.description).problems) {
      problems.push({ kind: 'invalid', message })
    }
  }
}

const metaTitles: Record<string, string> = Object.fromEntries(coverage.titles)
const metaDescriptions: Record<string, string> = Object.fromEntries(coverage.descriptions)

// Host copy that reaches the GUI as an approval reason: the browser overlay resolves it by the
// English original, so a shipped reason without a translation is a build failure.
const host = hostTextCoverage()
const hostText: Record<string, string> = Object.create(null) as Record<string, string>
for (const message of host.errors) problems.push({ kind: 'invalid', message })
for (const template of host.missing) {
  problems.push({
    kind: 'invalid',
    message: `host text: no Vietnamese translation for ${JSON.stringify(template)}`,
  })
}
for (const key of host.stale) {
  problems.push({ kind: 'invalid', message: `host text: ${JSON.stringify(key)} is not in extract/host-text.json` })
}
for (const entry of host.source) {
  if (entry.computable) continue
  const translation = Object.hasOwn(host.part, entry.template) ? host.part[entry.template] : undefined
  if (typeof translation === 'string' && translation.trim() !== '') {
    const hostProblems = checkHostText(entry.template, translation).problems
    for (const message of hostProblems) problems.push({ kind: 'invalid', message })
    if (!hostProblems.length) hostText[entry.template] = translation
  }
}

const skipped: Problem[] = problems.filter(isSkippedNamespace)
if (partial && skipped.length) {
  console.warn(`build/client: partial build — skipped ${skipped.length} namespace(s) with no vi-packs file`)
  for (const problem of skipped) console.warn('  skipped: ' + problem.message)
}
const fatal: Problem[] = partial ? problems.filter((problem) => !isSkippedNamespace(problem)) : problems
if (fatal.length) {
  console.error(`build/client: ${fatal.length} problem(s)`)
  for (const problem of fatal.slice(0, 60)) console.error('  ' + problem.message)
  process.exit(1)
}
// Never overwrite the shipped artifacts with an empty or dictionary-less chunk: a partial build
// must still carry at least one namespace with one key, otherwise it is a broken build.
if (sections.length === 0 || keyTotal === 0) {
  console.error('build/client: refusing to write an empty translation bundle — no namespace dictionary was produced')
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
  `factory: () => JSON.parse(${JSON.stringify(dataJson)}) });\n`
const hostArtifact = `// Generated by tools/build/client.ts from src/index.ts — do not edit.\n${compiledHost}`

if (/^\s*(?:import|export)\s/m.test(chunkArtifact)) {
  console.error('build/client: the translation chunk must stay a classic script')
  process.exit(1)
}
if (!chunkArtifact.includes(`chunk: ${JSON.stringify(dataFileName)}`)) {
  console.error(`build/client: the translation chunk does not register ${JSON.stringify(dataFileName)}`)
  process.exit(1)
}

writeFileAtomic(repoPath(BUNDLE_DIR, dataFileName), chunkArtifact)
writeFileAtomic(repoPath(BUNDLE_DIR, 'client.js'), clientArtifact)
writeFileAtomic(repoPath(BUNDLE_DIR, 'index.js'), hostArtifact)
for (const name of dataChunks()) {
  if (name !== dataFileName) fs.unlinkSync(repoPath(BUNDLE_DIR, name))
}
fs.rmSync(repoPath('.tmp', 'dist'), { recursive: true, force: true })
console.log(
  `build/client: ${sections.length} namespaces, ${keyTotal} keys, ` +
    `${Object.keys(metaTitles).length} package titles, ${Object.keys(metaDescriptions).length} descriptions, ` +
    `${Object.keys(hostText).length} host texts, ` +
    `${(Buffer.byteLength(dataJson) / 1024).toFixed(1)} KiB data (${dataFileName}), ` +
    `${(Buffer.byteLength(clientArtifact) / 1024).toFixed(1)} KiB client, ` +
    `${(Buffer.byteLength(hostArtifact) / 1024).toFixed(1)} KiB host`,
)
