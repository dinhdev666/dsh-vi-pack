// Build per-namespace English source files plus validation facts from dicts-v2.json.
import fs from 'node:fs'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { compareText, extractPath, readJson, writeJson } from '../lib/repo.ts'
import type { ManifestFileEntry } from '../lib/repo.ts'
import { placeholderKey } from '../lib/text.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/extract/dataset.ts',
  description: 'Build extract/en/*.json, manifest.json and validation.txt from extract/dicts-v2.json.',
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

/** One row of `extract/dicts-v2.json`: one locale dictionary of one namespace. */
interface DictRow {
  pkg: string
  ns: string
  locale: string
  dict: Record<string, string>
}

/** One namespace being assembled: its package, plus the dictionaries read so far, keyed by locale. */
interface NsSlot {
  ns: string
  pkg: string | undefined
  en: Record<string, string> | undefined
  zh: Record<string, string> | undefined
  [locale: string]: string | Record<string, string> | undefined
}

/** One row of the generated `extract/manifest.json`: a manifest entry whose key count is known. */
type NsManifestRow = ManifestFileEntry & { keys: number }

const dicts = readJson<DictRow[]>(extractPath('dicts-v2.json'))

const issues: string[] = []
const byNs = new Map<string, NsSlot>()
const seenLocales = new Map<string, Set<string>>()
for (const entry of dicts) {
  if (!byNs.has(entry.ns)) byNs.set(entry.ns, { ns: entry.ns, pkg: entry.pkg, en: undefined, zh: undefined })
  const slot = byNs.get(entry.ns)!
  let locales = seenLocales.get(entry.ns)
  if (!locales) {
    locales = new Set()
    seenLocales.set(entry.ns, locales)
  }
  if (locales.has(entry.locale)) issues.push(`${entry.ns}: duplicate ${entry.locale} dictionary (later row wins)`)
  locales.add(entry.locale)
  slot[entry.locale] = entry.dict
}

const enDir = extractPath('en')
fs.mkdirSync(enDir, { recursive: true })

const manifest: NsManifestRow[] = []
const fileOwners = new Map<string, string>()
for (const [ns, slot] of [...byNs].sort((a: [string, NsSlot], b: [string, NsSlot]): number => compareText(a[0], b[0]))) {
  const fileNs = ns.replace(/[^A-Za-z0-9._-]/g, '_')
  const owner = fileOwners.get(fileNs)
  if (owner !== undefined && owner !== ns) issues.push(`${ns}: filename ${fileNs}.json collides with ${owner}`)
  else fileOwners.set(fileNs, ns)
  if (!slot.en) {
    issues.push(`${ns}: missing en dictionary`)
    continue
  }
  if (!slot.zh) issues.push(`${ns}: missing zh dictionary`)
  const enKeys = Object.keys(slot.en)
  const zhKeys = slot.zh ? Object.keys(slot.zh) : []
  if (slot.zh && enKeys.length !== zhKeys.length) issues.push(`${ns}: key count en=${enKeys.length} zh=${zhKeys.length}`)
  if (slot.zh) {
    const missingInZh = enKeys.filter((k) => !Object.hasOwn(slot.zh!, k))
    const extraInZh = zhKeys.filter((k) => !Object.hasOwn(slot.en!, k))
    if (missingInZh.length) issues.push(`${ns}: keys missing zh: ${missingInZh.slice(0, 8).join(', ')}`)
    if (extraInZh.length) issues.push(`${ns}: keys only in zh: ${extraInZh.slice(0, 8).join(', ')}`)
    for (const k of enKeys) {
      if (!Object.hasOwn(slot.zh, k)) continue
      const a = placeholderKey(slot.en[k])
      const b = placeholderKey(slot.zh[k])
      if (a !== b) issues.push(`${ns}/${k}: placeholder mismatch en=[${a}] zh=[${b}]`)
    }
  }
  writeJson(extractPath('en', fileNs + '.json'), slot.en)
  const lengths = enKeys.map((k) => slot.en![k].length)
  const maxLength = lengths.length ? Math.max(...lengths) : 0
  manifest.push({
    ns,
    pkg: slot.pkg,
    file: fileNs + '.json',
    keys: enKeys.length,
    maxLength,
    longestKey: lengths.length ? enKeys[lengths.indexOf(maxLength)] : '',
    multiLineKeys: enKeys.filter((k) => slot.en![k].includes('\n')).length,
    placeholderKeys: enKeys.filter((k) => placeholderKey(slot.en![k]).length > 0).length,
  })
}

writeJson(extractPath('manifest.json'), manifest)
// Drop namespace snapshots whose upstream namespace disappeared or was renamed, so extract/en/
// always mirrors the current manifest instead of accumulating retired files.
const currentFiles = new Set(manifest.map((entry) => entry.file))
for (const file of fs.readdirSync(enDir)) {
  if (file.endsWith('.json') && !currentFiles.has(file)) fs.rmSync(extractPath('en', file))
}
fs.writeFileSync(extractPath('validation.txt'), (issues.join('\n') || 'no issues') + '\n', 'utf8')
const totalKeys = manifest.reduce((sum: number, m: NsManifestRow): number => sum + m.keys, 0)
console.log('namespaces=' + manifest.length + ' keys=' + totalKeys + ' issues=' + issues.length)
