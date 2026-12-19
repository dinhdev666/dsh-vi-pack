// Extract package display metadata (title / description) from the installed DeepSeek Harness
// build into extract/meta.json. Read-only generator: never hand-edit its output.
//
// Unlike tools/extract/dicts.ts, which reads through the asar-aware runtime, this script opens the
// archive with the shared plain-Node reader because it walks every shipped package's locale files.
// Plain `node` runs it.
// Set DSH_APP_ASAR to the installed app.asar when DSH lives somewhere else.
import fs from 'node:fs'
import { extractPath, writeJson } from '../lib/repo.ts'
import { openUpstreamArchive, UPSTREAM_ROOTS } from '../lib/asar.ts'
import { readBinding } from '../lib/bundle-text.ts'
import type { ValueEntry } from '../lib/bundle-text.ts'
import type { MetaPackage, MetaTextField } from '../lib/meta.ts'

const OUT: string = extractPath()
const { nodeAt, readFile } = openUpstreamArchive()

/** One package row of extract/meta.json. */
interface MetaEntry extends Omit<MetaPackage, 'title'> {
  title?: MetaTextField
  icon?: boolean
}

/** The package.json fields this script reads. */
interface PackageManifest {
  name?: unknown
}

/** The `meta` object of a package locale file. */
interface LocaleMeta {
  title?: unknown
  description?: unknown
  icon?: unknown
}

/** One package locale file: the display metadata the package declares. */
interface LocaleFile {
  meta?: LocaleMeta
}

/** One named property of an object literal read out of a bundle. */
function getProperty(entries: ValueEntry[], key: string): ValueEntry[1] | undefined {
  return entries.find(([name]) => name === key)?.[1]
}

/** Read one package directory's display metadata, or undefined when it carries none. */
function readMeta(dir: string): MetaEntry | undefined {
  const manifest = JSON.parse(readFile(`${dir}/package.json`) ?? 'null') as PackageManifest | null
  if (!manifest || typeof manifest.name !== 'string') return undefined
  const en = JSON.parse(readFile(`${dir}/locale/en.json`) ?? '{}') as LocaleFile
  if (!en.meta || typeof en.meta !== 'object') return undefined
  const zh = JSON.parse(readFile(`${dir}/locale/zh.json`) ?? '{}') as LocaleFile
  const entry: MetaEntry = { name: manifest.name }
  if (typeof en.meta.title === 'string') {
    entry.title = { en: en.meta.title }
    if (typeof zh.meta?.title === 'string') entry.title.zh = zh.meta.title
  }
  if (typeof en.meta.description === 'string') {
    entry.description = { en: en.meta.description }
    if (typeof zh.meta?.description === 'string') entry.description.zh = zh.meta.description
  }
  if (typeof en.meta.icon === 'string') entry.icon = true
  return entry.title || entry.description ? entry : undefined
}

/** Package directories DSH ships: the main tree and the generated dsh tree. */
const packages: MetaEntry[] = []
const seen = new Set<string>()

/** Names of the child entries directly inside one archive directory. */
function children(dir: string): string[] {
  return Object.keys(nodeAt(dir)?.files ?? {})
}

/** Record one package directory and the demo packages its skills templates ship. */
function collect(dir: string): void {
  const entry = readMeta(dir)
  if (entry && !seen.has(entry.name)) {
    seen.add(entry.name)
    packages.push(entry)
  }
  for (const skill of children(`${dir}/skills`)) {
    const templatesDir = `${dir}/skills/${skill}/templates`
    for (const template of children(templatesDir)) collect(`${templatesDir}/${template}`)
  }
  for (const template of children(`${dir}/templates`)) collect(`${dir}/templates/${template}`)
}

for (const root of UPSTREAM_ROOTS) {
  const rootNode = nodeAt(root)
  if (!rootNode?.files) {
    console.error(`${root}: not found in app.asar`)
    process.exit(1)
  }
  for (const name of Object.keys(rootNode.files).sort()) {
    if (rootNode.files[name].files) collect(`${root}/${name}`)
  }
}

/**
 * Record the official on-demand catalog (`dsh-app-boot`), which defines display text for bundles
 * that are not installed: its rows reach the Plugin Manager with `availability: "missing"` and the
 * browser bundle resolves the same `meta.title`/`meta.description` maps as installed packages.
 */
function collectOnDemandCatalog(): MetaEntry[] {
  let text: string | undefined
  for (const root of UPSTREAM_ROOTS) {
    text = readFile(`${root}/dsh-app-boot/lib/index.js`)
    if (typeof text === 'string') break
  }
  if (typeof text !== 'string') return []
  const catalog = readBinding(text, 'OFFICIAL_ON_DEMAND_CATALOG')
  if (catalog?.kind !== 'array') return []
  const entries: MetaEntry[] = []
  for (const row of catalog.items ?? []) {
    if (row?.kind !== 'object') continue
    const name = getProperty(row.entries, 'packageName')
    if (name?.kind !== 'string') continue
    const meta = getProperty(row.entries, 'meta')
    if (meta?.kind !== 'object') continue
    const entry: MetaEntry = { name: name.value }
    const title = mapOf(meta, 'title')
    const description = mapOf(meta, 'description')
    if (title) entry.title = title
    if (description) entry.description = description
    const icon = getProperty(meta.entries, 'icon')
    if (icon && 'value' in icon && typeof icon.value === 'string') entry.icon = true
    if (entry.title || entry.description) entries.push(entry)
  }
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

packages.push(...collectOnDemandCatalog())
packages.sort((a: MetaEntry, b: MetaEntry): number => a.name.localeCompare(b.name))

const version = (JSON.parse(readFile('package.json') ?? '{}') as { version?: string }).version
fs.mkdirSync(OUT, { recursive: true })
writeJson(extractPath('meta.json'), { appVersion: version ?? null, packages })

console.log(
  `packages=${packages.length} titles=${packages.filter((p: MetaEntry): MetaTextField | undefined => p.title).length} ` +
    `descriptions=${packages.filter((p: MetaEntry): MetaTextField | undefined => p.description).length} ` +
    `zhTitles=${packages.filter((p: MetaEntry): string | undefined => p.title?.zh).length}`,
)
