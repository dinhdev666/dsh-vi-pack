// Extract package display metadata (title / description) from the installed DeepSeek Harness
// build into extract/meta.json. Read-only generator: never hand-edit its output.
//
// Opens the archive with the shared plain-Node reader because it walks every shipped package's
// locale files. Plain `node` runs it. Set DSH_APP_ASAR or pass --asar <path> when DSH lives
// somewhere else.
import fs from 'node:fs'
import path from 'node:path'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { compareText, extractPath, isJsonObject, writeJson } from '../lib/repo.ts'
import { listArchiveFiles, openUpstreamArchive, UPSTREAM_ROOTS } from '../lib/asar.ts'
import { readBinding } from '../lib/bundle-text.ts'
import type { Value, ValueEntry } from '../lib/bundle-text.ts'
import type { MetaPackage, MetaTextField } from '../lib/meta.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/extract/packages.ts [--asar <path>] [--out <dir>] [--dry-run]',
  description: 'Extract package titles/descriptions from the installed DSH build into extract/meta.json.',
  flags: ['dry-run'],
  options: ['asar', 'out'],
  allowPositional: false,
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

const outDir = cli.options.has('out') ? path.resolve(cli.options.get('out')!) : extractPath()
const dryRun = cli.flags.has('dry-run')
const archive = openUpstreamArchive(cli.options.get('asar'))
const { nodeAt, readFile } = archive

/** One package row of extract/meta.json. */
interface MetaEntry extends Omit<MetaPackage, 'title'> {
  title?: MetaTextField
  icon?: boolean
}

/** The `meta` object of a package locale file. */
interface LocaleMeta {
  title?: unknown
  description?: unknown
  icon?: unknown
}

/** One named property of an object literal read out of a bundle. */
function getProperty(entries: ValueEntry[], key: string): ValueEntry[1] | undefined {
  return entries.find(([name]) => name === key)?.[1]
}

/** Read one package directory's display metadata, or undefined when it carries none. */
function readMeta(dir: string): MetaEntry | undefined {
  const parse = (file: string, fallback: string): unknown => {
    const text = readFile(file) ?? fallback
    try {
      return JSON.parse(text) as unknown
    } catch (error) {
      throw new Error(`${file}: invalid JSON (${(error as Error).message})`)
    }
  }
  const manifest = parse(`${dir}/package.json`, 'null')
  if (!isJsonObject(manifest) || typeof manifest.name !== 'string') return undefined
  const enRaw = parse(`${dir}/locale/en.json`, '{}')
  const enMeta = isJsonObject(enRaw) && isJsonObject(enRaw.meta) ? (enRaw.meta as LocaleMeta) : undefined
  if (!enMeta) return undefined
  const zhRaw = parse(`${dir}/locale/zh.json`, '{}')
  const zhMeta = isJsonObject(zhRaw) && isJsonObject(zhRaw.meta) ? (zhRaw.meta as LocaleMeta) : undefined
  const entry: MetaEntry = { name: manifest.name }
  if (typeof enMeta.title === 'string') {
    entry.title = { en: enMeta.title }
    if (typeof zhMeta?.title === 'string') entry.title.zh = zhMeta.title
  }
  if (typeof enMeta.description === 'string') {
    entry.description = { en: enMeta.description }
    if (typeof zhMeta?.description === 'string') entry.description.zh = zhMeta.description
  }
  if (typeof enMeta.icon === 'string') entry.icon = true
  return entry.title || entry.description ? entry : undefined
}

/** Package directories DSH ships: the main tree and the generated dsh tree. */
const packages: MetaEntry[] = []
const seen = new Set<string>()

/** Record a package once; installed packages are collected before the on-demand catalog. */
function addPackage(entry: MetaEntry | undefined): void {
  if (!entry || seen.has(entry.name)) return
  seen.add(entry.name)
  packages.push(entry)
}

/** Names of the child entries directly inside one archive directory. */
function children(dir: string): string[] {
  return Object.keys(nodeAt(dir)?.files ?? {})
}

/** Record one package directory and the demo packages its skills templates ship. */
function collect(dir: string): void {
  const entry = readMeta(dir)
  addPackage(entry)
  for (const skill of children(`${dir}/skills`)) {
    const templatesDir = `${dir}/skills/${skill}/templates`
    for (const template of children(templatesDir)) collect(`${templatesDir}/${template}`)
  }
  for (const template of children(`${dir}/templates`)) collect(`${dir}/templates/${template}`)
}

const rootsSeen: string[] = []
for (const root of UPSTREAM_ROOTS) {
  const rootNode = nodeAt(root)
  if (!rootNode?.files) {
    console.warn(`${root}: not found in app.asar`)
    continue
  }
  rootsSeen.push(root)
  for (const name of Object.keys(rootNode.files).sort()) {
    if (rootNode.files[name].files) collect(`${root}/${name}`)
  }
}
if (rootsSeen.length === 0) {
  archive.close()
  console.error(`Could not find an upstream package root in app.asar (tried: ${UPSTREAM_ROOTS.join(', ')}).`)
  process.exit(1)
}

/**
 * Record the official on-demand catalog (`dsh-app-boot`), which defines display text for bundles
 * that are not installed: its rows reach the Plugin Manager with `availability: "missing"` and the
 * browser bundle resolves the same `meta.title`/`meta.description` maps as installed packages.
 */
function collectOnDemandCatalog(): MetaEntry[] {
  const candidates: string[] = []
  for (const root of UPSTREAM_ROOTS) {
    for (const file of listArchiveFiles(archive, `${root}/dsh-app-boot/lib`)) {
      if (file.endsWith('.js')) candidates.push(file)
    }
  }
  candidates.sort((a, b) => {
    const aIndex = a.endsWith('/lib/index.js') ? 0 : 1
    const bIndex = b.endsWith('/lib/index.js') ? 0 : 1
    return aIndex - bIndex || compareText(a, b)
  })
  if (candidates.length === 0) {
    console.warn('dsh-app-boot: catalog package not found in app.asar; on-demand catalog packages skipped')
    return []
  }
  let catalog: Value | undefined
  for (const file of candidates) {
    const text = readFile(file)
    if (typeof text !== 'string') continue
    const value = readBinding(text, 'OFFICIAL_ON_DEMAND_CATALOG')
    if (value !== undefined) {
      catalog = value
      break
    }
  }
  if (!catalog) {
    console.warn('dsh-app-boot: OFFICIAL_ON_DEMAND_CATALOG binding not found; on-demand catalog packages skipped')
    return []
  }
  if (catalog.kind !== 'array') {
    console.warn('dsh-app-boot: OFFICIAL_ON_DEMAND_CATALOG is not an array; on-demand catalog packages skipped')
    return []
  }
  const entries: MetaEntry[] = []
  let skipped = 0
  for (const row of catalog.items ?? []) {
    if (row?.kind !== 'object') {
      skipped++
      continue
    }
    const name = getProperty(row.entries, 'packageName')
    if (name?.kind !== 'string') {
      skipped++
      continue
    }
    const meta = getProperty(row.entries, 'meta')
    if (meta?.kind !== 'object') {
      skipped++
      continue
    }
    const entry: MetaEntry = { name: name.value }
    const title = mapOf(meta, 'title')
    const description = mapOf(meta, 'description')
    if (title) entry.title = title
    if (description) entry.description = description
    const icon = getProperty(meta.entries, 'icon')
    if (icon && 'value' in icon && typeof icon.value === 'string') entry.icon = true
    if (entry.title || entry.description) entries.push(entry)
  }
  if (skipped > 0) console.warn(`dsh-app-boot: skipped ${skipped} malformed catalog row(s)`)
  return entries
}

/** One language map inside `meta`, or undefined when absent. */
function mapOf(meta: { entries: ValueEntry[] }, key: string): MetaTextField | undefined {
  const value = getProperty(meta.entries, key)
  if (value?.kind !== 'object') return undefined
  const map: Record<string, string> = {}
  for (const [language, mapValue] of value.entries) {
    if (mapValue?.kind === 'string') map[language] = mapValue.value
  }
  if (typeof map.en !== 'string' || map.en.trim() === '') return undefined
  return { ...map, en: map.en }
}

for (const entry of collectOnDemandCatalog()) addPackage(entry)
packages.sort((a: MetaEntry, b: MetaEntry): number => compareText(a.name, b.name))

let version: string | null = null
const rootManifest = readFile('package.json')
if (typeof rootManifest === 'string') {
  try {
    const parsed = JSON.parse(rootManifest) as unknown
    if (isJsonObject(parsed) && typeof parsed.version === 'string') version = parsed.version
  } catch (error) {
    console.warn(`package.json: invalid JSON (${(error as Error).message})`)
  }
}
archive.close()
if (packages.length === 0) {
  console.error('packages: extraction produced no packages; refusing to overwrite extract/meta.json')
  process.exit(1)
}
if (!dryRun) {
  fs.mkdirSync(outDir, { recursive: true })
  writeJson(path.join(outDir, 'meta.json'), { appVersion: version, packages })
}
console.log(
  `packages=${packages.length} titles=${packages.filter((p: MetaEntry): MetaTextField | undefined => p.title).length} ` +
    `descriptions=${packages.filter((p: MetaEntry): MetaTextField | undefined => p.description).length} ` +
    `zhTitles=${packages.filter((p: MetaEntry): string | undefined => p.title?.zh).length}${dryRun ? ' (dry-run)' : ''}`,
)
