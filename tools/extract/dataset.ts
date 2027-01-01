// Build per-namespace English source files plus validation facts from dicts-v2.json.
import fs from 'node:fs'
import path from 'node:path'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { compareText, extractPath, readJson, writeFileAtomic, writeJson } from '../lib/repo.ts'
import type { ManifestFileEntry } from '../lib/repo.ts'
import { placeholderKey } from '../lib/text.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/extract/dataset.ts [--out <dir>] [--dry-run]',
  description: 'Build extract/en/*.json, manifest.json and validation.txt from extract/dicts-v2.json.',
  flags: ['dry-run'],
  options: ['out'],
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
const fail = (message: string): never => {
  console.error(`dataset: ${message}`)
  process.exit(1)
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
  dicts: Map<string, Record<string, string>>
}

/** One row of the generated `extract/manifest.json`: a manifest entry whose key count is known. */
type NsManifestRow = ManifestFileEntry & { keys: number }

let dicts: unknown
try {
  dicts = readJson(path.join(outDir, 'dicts-v2.json'))
} catch (error) {
  fail((error as Error).message)
}
const rows: unknown[] = Array.isArray(dicts) ? dicts : fail(`${outDir}/dicts-v2.json: expected an array`)
if (rows.length === 0) fail('extraction produced no dictionaries; refusing to overwrite snapshot')

const issues: string[] = []
const byNs = new Map<string, NsSlot>()
for (const [index, rawEntry] of rows.entries()) {
  if (rawEntry === null || typeof rawEntry !== 'object' || Array.isArray(rawEntry)) {
    issues.push(`row ${index}: not an object`)
    continue
  }
  const entry = rawEntry as Partial<DictRow>
  if (typeof entry.ns !== 'string' || typeof entry.locale !== 'string' || typeof entry.pkg !== 'string') {
    issues.push(`row ${index}: needs string pkg, ns and locale`)
    continue
  }
  if (entry.dict === null || typeof entry.dict !== 'object' || Array.isArray(entry.dict)) {
    issues.push(`${entry.ns}/${entry.locale}: dictionary is not an object`)
    continue
  }
  const dict: Record<string, string> = {}
  for (const [key, value] of Object.entries(entry.dict as Record<string, unknown>)) {
    if (typeof value !== 'string') {
      issues.push(`${entry.ns}/${entry.locale}/${key}: non-string value (${typeof value})`)
      continue
    }
    dict[key] = value
  }
  let slot = byNs.get(entry.ns)
  if (!slot) {
    slot = { ns: entry.ns, pkg: entry.pkg, dicts: new Map() }
    byNs.set(entry.ns, slot)
  }
  if (slot.dicts.has(entry.locale)) issues.push(`${entry.ns}: duplicate ${entry.locale} dictionary (later row wins)`)
  slot.dicts.set(entry.locale, dict)
}

const manifest: NsManifestRow[] = []
const outputs: { file: string; data: Record<string, string> }[] = []
const fileOwners = new Map<string, string>()
for (const [ns, slot] of [...byNs].sort((a: [string, NsSlot], b: [string, NsSlot]): number => compareText(a[0], b[0]))) {
  const fileNs = ns.replace(/[^A-Za-z0-9._-]/g, '_')
  const owner = fileOwners.get(fileNs)
  if (owner !== undefined && owner !== ns) {
    issues.push(`${ns}: filename ${fileNs}.json collides with ${owner}; skipped`)
    continue
  }
  fileOwners.set(fileNs, ns)
  const en = slot.dicts.get('en')
  if (!en) {
    issues.push(`${ns}: missing en dictionary`)
    continue
  }
  const zh = slot.dicts.get('zh')
  if (!zh) issues.push(`${ns}: missing zh dictionary`)
  const enKeys = Object.keys(en)
  const zhKeys = zh ? Object.keys(zh) : []
  if (zh && enKeys.length !== zhKeys.length) issues.push(`${ns}: key count en=${enKeys.length} zh=${zhKeys.length}`)
  if (zh) {
    const missingInZh = enKeys.filter((k) => !Object.hasOwn(zh, k))
    const extraInZh = zhKeys.filter((k) => !Object.hasOwn(en, k))
    if (missingInZh.length) issues.push(`${ns}: keys missing zh: ${missingInZh.slice(0, 8).join(', ')}`)
    if (extraInZh.length) issues.push(`${ns}: keys only in zh: ${extraInZh.slice(0, 8).join(', ')}`)
    for (const k of enKeys) {
      if (!Object.hasOwn(zh, k)) continue
      const a = placeholderKey(en[k])
      const b = placeholderKey(zh[k])
      if (a !== b) issues.push(`${ns}/${k}: placeholder mismatch en=[${a}] zh=[${b}]`)
    }
  }
  outputs.push({ file: fileNs + '.json', data: en })
  const lengths = enKeys.map((k) => en[k].length)
  const maxLength = lengths.length ? Math.max(...lengths) : 0
  manifest.push({
    ns,
    pkg: slot.pkg,
    file: fileNs + '.json',
    keys: enKeys.length,
    maxLength,
    longestKey: lengths.length ? enKeys[lengths.indexOf(maxLength)] : '',
    multiLineKeys: enKeys.filter((k) => en[k].includes('\n')).length,
    placeholderKeys: enKeys.filter((k) => placeholderKey(en[k]).length > 0).length,
  })
}

/** Write the validation report; called even when issues block the snapshot update. */
const writeValidation = (): void => {
  if (dryRun) return
  fs.mkdirSync(outDir, { recursive: true })
  writeFileAtomic(path.join(outDir, 'validation.txt'), (issues.join('\n') || 'no issues') + '\n')
}

if (issues.length > 0) {
  writeValidation()
  console.error(`dataset: ${issues.length} blocking issue(s); snapshot not updated`)
  for (const issue of issues) console.error(`  ${issue}`)
  process.exit(1)
}
if (manifest.length === 0) fail('extraction produced no namespaces; refusing to overwrite snapshot')

const totalKeys = manifest.reduce((sum: number, m: NsManifestRow): number => sum + m.keys, 0)
if (!dryRun) {
  const enDir = path.join(outDir, 'en')
  fs.mkdirSync(enDir, { recursive: true })
  for (const output of outputs) writeJson(path.join(enDir, output.file), output.data)
  writeJson(path.join(outDir, 'manifest.json'), manifest)
  // Drop namespace snapshots whose upstream namespace disappeared or was renamed, so extract/en/
  // always mirrors the current manifest instead of accumulating retired files.
  const currentFiles = new Set(manifest.map((entry) => entry.file))
  for (const file of fs.readdirSync(enDir)) {
    if (file.endsWith('.json') && !currentFiles.has(file)) fs.rmSync(path.join(enDir, file))
  }
  writeValidation()
}
console.log(`namespaces=${manifest.length} keys=${totalKeys} issues=0${dryRun ? ' (dry-run)' : ''}`)
