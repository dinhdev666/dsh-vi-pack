// Validate Vietnamese packs against the English source dictionaries.
// Usage: node tools/validate/vi.ts [namespace ...]
import fs from 'node:fs'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { enPath, loadFileManifest, namespaceArgs, packsPath, readJsonObject } from '../lib/repo.ts'
import type { ManifestFileEntry } from '../lib/repo.ts'
import { CJK_VI, hasNoLetters, isTokenOnly, placeholderKey } from '../lib/text.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/validate/vi.ts [--json] [namespace ...]',
  description: 'Strictly validate Vietnamese packs against the English source dictionaries.',
  flags: ['json'],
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
const JSON_OUTPUT = cli.flags.has('json')

const manifest: ManifestFileEntry[] = loadFileManifest()
const byNs = new Map<string, ManifestFileEntry>(manifest.map((m) => [m.ns, m] as const))

const args: string[] = namespaceArgs(cli.positionals)
const targets: ManifestFileEntry[] = args.length
  ? args.map((ns) => byNs.get(ns) || { ns, file: ns + '.json' })
  : manifest

// Proper nouns that may legitimately stay identical to English. This is value-based on purpose:
// an ordinary English sentence (even under a `.title` key) must still fail the identical check.
const IDENTICAL_PROPER_NOUNS: Set<string> = new Set([
  'Feishu',
  'WeCom',
  'DingTalk',
  'Tencent Meeting',
  'Notion',
  'Tencent Docs',
  'Linear',
])

const errors: string[] = []
const warnings: string[] = []
const stats: { files: number; keys: number } = { files: 0, keys: 0 }

for (const target of targets) {
  const ns = target.ns
  const file = target.file
  const enSource = enPath(file)
  const viPath = packsPath(file)
  if (!fs.existsSync(enSource)) {
    errors.push(`${ns}: no English source ${file}`)
    continue
  }
  // The English source is generated from the upstream dictionaries, so every value is a string;
  // the translation is untrusted and its value types are checked below.
  let en: Record<string, string>
  try {
    en = readJsonObject<Record<string, string>>(enSource)
  } catch (e) {
    errors.push(`${ns}: ${(e as Error).message}`)
    continue
  }
  if (!fs.existsSync(viPath)) {
    errors.push(`${ns}: missing vi-packs/${file}`)
    continue
  }
  let vi: Record<string, unknown>
  try {
    vi = readJsonObject<Record<string, unknown>>(viPath)
  } catch (e) {
    errors.push(`${ns}: ${(e as Error).message}`)
    continue
  }
  stats.files++
  const enKeys = Object.keys(en)
  const viKeys = Object.keys(vi)
  const enKeySet = new Set(enKeys)
  const viKeySet = new Set(viKeys)
  stats.keys += enKeys.length
  if (enKeys.length !== viKeys.length) errors.push(`${ns}: key count en=${enKeys.length} vi=${viKeys.length}`)
  for (const key of enKeys) if (!Object.hasOwn(vi, key)) errors.push(`${ns}: missing key ${key}`)
  for (const key of viKeys) if (!enKeySet.has(key)) errors.push(`${ns}: extra key ${key}`)

  const ordered = viKeys.filter((k) => enKeySet.has(k))
  const enOrder = enKeys.filter((k) => viKeySet.has(k))
  if (ordered.join('\u0000') !== enOrder.join('\u0000')) warnings.push(`${ns}: key order differs from source`)

  for (const key of enKeys) {
    if (!Object.hasOwn(vi, key)) continue
    const src = en[key]
    const dst = vi[key]
    if (typeof dst !== 'string') {
      errors.push(`${ns}/${key}: value is not a string`)
      continue
    }
    if (dst.trim() === '' && src.trim() !== '') errors.push(`${ns}/${key}: empty translation`)
    const srcPadded = src !== src.trim()
    const dstPadded = dst !== dst.trim()
    if (dstPadded && !srcPadded && !hasNoLetters(dst)) {
      errors.push(`${ns}/${key}: leading/trailing whitespace`)
    }
    if (srcPadded && !dstPadded && !hasNoLetters(src)) {
      warnings.push(`${ns}/${key}: source pads this concatenation fragment, translation does not`)
    }
    if (CJK_VI.test(dst)) errors.push(`${ns}/${key}: contains CJK characters`)
    const a = placeholderKey(src)
    const b = placeholderKey(dst)
    if (a !== b) errors.push(`${ns}/${key}: placeholders en=[${a}] vi=[${b}]`)
    if (/\{\{|\}\}/.test(dst) && !/\{\{|\}\}/.test(src)) warnings.push(`${ns}/${key}: stray double braces`)
    if (dst === src) {
      const allowed =
        isTokenOnly(src) ||
        hasNoLetters(src) ||
        src.trim() === '' ||
        (ns === 'open-in-app' && /^app\./.test(key)) ||
        IDENTICAL_PROPER_NOUNS.has(src.trim())
      if (!allowed) errors.push(`${ns}/${key}: identical to English ("${src}")`)
    }
    const srcNl = (src.match(/\n/g) || []).length
    const dstNl = (dst.match(/\n/g) || []).length
    if (srcNl !== dstNl) warnings.push(`${ns}/${key}: line-break count en=${srcNl} vi=${dstNl}`)
    for (const marker of ['### ', '> ', '- ']) {
      const sc = src.split(marker).length - 1
      const dc = dst.split(marker).length - 1
      if (sc !== dc) warnings.push(`${ns}/${key}: marker "${marker.trim()}" count en=${sc} vi=${dc}`)
    }
    if (src.length > 0 && src.length < 40 && dst.length > src.length * 1.8) {
      warnings.push(`${ns}/${key}: long translation (${src.length} -> ${dst.length})`)
    }
  }
}

if (JSON_OUTPUT) {
  console.log(JSON.stringify({ tool: 'validate/vi', ok: errors.length === 0, files: stats.files, keys: stats.keys, errors, warnings }, null, 2))
} else {
  console.log(`checked ${stats.files} file(s), ${stats.keys} keys`)
  if (errors.length) {
    console.log(`\nERRORS (${errors.length}):`)
    for (const e of errors.slice(0, 200)) console.log('  ' + e)
    if (errors.length > 200) console.log(`  … ${errors.length - 200} more`)
  }
  if (warnings.length) {
    console.log(`\nWARNINGS (${warnings.length}):`)
    for (const w of warnings.slice(0, 80)) console.log('  ' + w)
    if (warnings.length > 80) console.log(`  … ${warnings.length - 80} more`)
  }
  console.log(errors.length ? '\nFAIL' : '\nOK')
}
process.exit(errors.length ? 1 : 0)
