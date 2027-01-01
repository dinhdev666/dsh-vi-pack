// Consistency audit: group every namespace value by its English source and report
// English strings that received more than one distinct Vietnamese rendering.
// Approved contextual variants live in translation-variants.json; --strict fails on new drift.
import fs from 'node:fs'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { compareText, enPath, loadFileManifest, namespaceArgs, packsPath, readJsonObject, selectNamespaces, unknownNamespaces } from '../lib/repo.ts'
import type { ManifestFileEntry } from '../lib/repo.ts'
import { loadVariantRules, staleVariantRules, unapprovedGroups } from '../lib/variants.ts'
import type { VariantGroup } from '../lib/variants.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/audit/consistency.ts [--strict] [--json] [namespace ...]',
  description: 'Report English strings translated differently across namespaces, filtering approved contextual variants.',
  flags: ['strict', 'json'],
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
const STRICT: boolean = cli.flags.has('strict')
const JSON_OUTPUT: boolean = cli.flags.has('json')

/** One namespace value, flattened to its dotted key. */
interface FlatEntry {
  ns: string
  key: string
  vi: string
}

/** One English source string with every Vietnamese rendering it received. */
interface InconsistentGroup extends VariantGroup {
  entries: FlatEntry[]
}

const manifest: ManifestFileEntry[] = loadFileManifest()
const only = namespaceArgs(cli.positionals)
const unknown = unknownNamespaces(manifest, only)
if (unknown.length > 0) {
  const message = `unknown namespace: ${unknown.join(', ')}`
  if (JSON_OUTPUT) console.log(JSON.stringify({ tool: 'audit/consistency', ok: false, error: message }, null, 2))
  else console.error(message)
  process.exit(1)
}
const targets: ManifestFileEntry[] = selectNamespaces(manifest, only)

// Flatten a nested object into { dotted.key: string }.
const flatten = (
  obj: unknown,
  prefix: string = '',
  out: Record<string, unknown> = Object.create(null) as Record<string, unknown>,
): Record<string, unknown> => {
  if (typeof obj === 'string') { out[prefix] = obj; return out }
  if (obj && typeof obj === 'object' && !Array.isArray(obj)) {
    for (const k of Object.keys(obj)) flatten((obj as Record<string, unknown>)[k], prefix ? prefix + '.' + k : k, out)
  } else if (Array.isArray(obj)) {
    obj.forEach((v: unknown, i: number) => flatten(v, prefix + '[' + i + ']', out))
  }
  return out
}

const byEn = new Map<string, FlatEntry[]>()
const readErrors: string[] = []
for (const entry of targets) {
  let en: Record<string, unknown>
  try {
    en = readJsonObject<Record<string, unknown>>(enPath(entry.file))
  } catch (error) {
    readErrors.push(`${entry.ns}: ${(error as Error).message}`)
    continue
  }
  const viPath = packsPath(entry.file)
  if (!fs.existsSync(viPath)) {
    readErrors.push(`${entry.ns}: missing vi-packs/${entry.file}`)
    continue
  }
  let vi: Record<string, unknown>
  try {
    vi = readJsonObject<Record<string, unknown>>(viPath)
  } catch (error) {
    readErrors.push(`${entry.ns}: ${(error as Error).message}`)
    continue
  }
  const enFlat = flatten(en)
  const viFlat = flatten(vi)
  for (const key of Object.keys(enFlat)) {
    const english = enFlat[key]
    const vietnamese = viFlat[key]
    if (typeof english !== 'string' || typeof vietnamese !== 'string') continue
    if (!byEn.has(english)) byEn.set(english, [])
    byEn.get(english)!.push({ ns: entry.ns, key, vi: vietnamese })
  }
}

const groups: InconsistentGroup[] = []
for (const [english, entries] of [...byEn].sort((a, b) => compareText(a[0], b[0]))) {
  const values = [...new Set(entries.map((e) => e.vi))]
  if (values.length > 1) groups.push({ english, values, entries })
}

let rules: ReturnType<typeof loadVariantRules>
try {
  rules = loadVariantRules()
} catch (error) {
  const message = (error as Error).message
  if (JSON_OUTPUT) console.log(JSON.stringify({ tool: 'audit/consistency', ok: false, error: message }, null, 2))
  else console.error(`audit/consistency: ${message}`)
  process.exit(1)
}
const unapproved = unapprovedGroups(groups, rules)
const stale = staleVariantRules(groups, rules)
const approvedCount = groups.length - unapproved.length
const ok = readErrors.length === 0 && (!STRICT || (unapproved.length === 0 && stale.length === 0))

if (JSON_OUTPUT) {
  console.log(
    JSON.stringify(
      {
        tool: 'audit/consistency',
        ok,
        strict: STRICT,
        namespaces: targets.length,
        distinctEnglish: byEn.size,
        approvedGroups: approvedCount,
        staleRules: stale,
        errors: readErrors,
        groups: unapproved.map((group) => ({
          english: group.english,
          values: group.values,
          entries: group.entries.map((entry) => ({ ns: entry.ns, key: entry.key, vi: entry.vi })),
        })),
      },
      null,
      2,
    ),
  )
} else {
  console.log(`audited ${targets.length} namespace(s), ${byEn.size} distinct English strings`)
  console.log(`APPROVED VARIANTS (${approvedCount})`)
  console.log(`STALE RULES (${stale.length}):`)
  for (const rule of stale) {
    console.log(`\n=== EN: ${JSON.stringify(rule.english)} (unused: ${JSON.stringify(rule.unusedAllow)})`)
    console.log(`   ${rule.reason}`)
  }
  console.log(`INCONSISTENT GROUPS (${unapproved.length}):`)
  for (const g of unapproved) {
    console.log(`\n=== EN: ${JSON.stringify(g.english)}`)
    for (const e of g.entries) {
      console.log(`   ${e.ns} :: ${e.key} => ${JSON.stringify(e.vi)}`)
    }
  }
  if (STRICT && unapproved.length > 0) {
    console.error(`\naudit/consistency: ${unapproved.length} unapproved group(s) in strict mode`)
  }
  if (STRICT && stale.length > 0) {
    console.error(`audit/consistency: ${stale.length} stale variant rule(s) in strict mode`)
  }
  for (const error of readErrors) console.error(`audit/consistency: ${error}`)
}
process.exit(ok ? 0 : 1)
