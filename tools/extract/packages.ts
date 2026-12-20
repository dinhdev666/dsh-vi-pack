// Extract package display metadata (title / description) from the installed DeepSeek Harness
// build into extract/meta.json. Read-only generator: never hand-edit its output.
//
// Opens the archive with the shared plain-Node reader because it walks every shipped package's
// locale files. Plain `node` runs it. Set DSH_APP_ASAR or pass --asar <path> when DSH lives
// somewhere else.
import fs from 'node:fs'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { compareText, extractPath, writeJson } from '../lib/repo.ts'
import { openUpstreamArchive, UPSTREAM_ROOTS } from '../lib/asar.ts'
import { readBinding } from '../lib/bundle-text.ts'
import type { ValueEntry } from '../lib/bundle-text.ts'
import type { MetaPackage, MetaTextField } from '../lib/meta.ts'

const OUT: string = extractPath()

const DEFINITION: CliDefinition = {
  usage: 'node tools/extract/packages.ts [--asar <path>]',
  description: 'Extract package titles/descriptions from the installed DSH build into extract/meta.json.',
  options: ['asar'],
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

const archive = openUpstreamArchive(cli.options.get('asar'))
const { nodeAt, readFile } = archive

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
  const parse = <T>(file: string, fallback: string): T => {
    const text = readFile(file) ?? fallback
    try {
      return JSON.parse(text) as T
    } catch (error) {
      throw new Error(`${file}: invalid JSON (${(error as Error).message})`)
    }
  }
  const manifest = parse<PackageManifest | null>(`${dir}/package.json`, 'null')
  if (!manifest || typeof manifest.name !== 'string') return undefined
  const en = parse<LocaleFile>(`${dir}/locale/en.json`, '{}')
  if (!en.meta || typeof en.meta !== 'object') return undefined
  const zh = parse<LocaleFile>(`${dir}/locale/zh.json`, '{}')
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

for (const entry of collectOnDemandCatalog()) addPackage(entry)
packages.sort((a: MetaEntry, b: MetaEntry): number => compareText(a.name, b.name))

const version = (JSON.parse(readFile('package.json') ?? '{}') as { version?: string }).version
archive.close()
fs.mkdirSync(OUT, { recursive: true })
writeJson(extractPath('meta.json'), { appVersion: version ?? null, packages })

console.log(
  `packages=${packages.length} titles=${packages.filter((p: MetaEntry): MetaTextField | undefined => p.title).length} ` +
    `descriptions=${packages.filter((p: MetaEntry): MetaTextField | undefined => p.description).length} ` +
    `zhTitles=${packages.filter((p: MetaEntry): string | undefined => p.title?.zh).length}`,
)
