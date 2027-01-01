// Quality audit over translated packs and vi-meta overlays: leftover English, glossary drift,
// spacing artifacts, plus a low-signal advisory bucket for suspicious ASCII-only values.
import fs from 'node:fs'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { formatMetaProblem, hostTextCoverage, loadMetaSource, readMetaTranslations } from '../lib/meta.ts'
import { enPath, loadFileManifest, namespaceArgs, packsPath, readJson, readJsonObject, selectNamespaces, unknownNamespaces } from '../lib/repo.ts'
import type { ManifestFileEntry } from '../lib/repo.ts'
import { TECHNICAL_WORDS, hasNoLetters, isTokenOnly, stripPlaceholders } from '../lib/text.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/audit/vi.ts [--strict] [--json] [--meta|--no-meta] [namespace ...]',
  description: 'Advisory quality audit for leftover English, glossary drift and spacing in vi-packs and vi-meta.',
  flags: ['strict', 'json', 'meta', 'no-meta'],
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
if (cli.flags.has('meta') && cli.flags.has('no-meta')) {
  reportCliError(new Error('--meta and --no-meta cannot be combined'), DEFINITION)
  process.exit(2)
}

// The four finding buckets the audit prints, in print order. A type alias (not an interface) so
// `Object.entries` below keeps the string[] value type.
type Findings = {
  english: string[]
  glossary: string[]
  spacing: string[]
  ascii: string[]
}

const manifest: ManifestFileEntry[] = loadFileManifest()
const only = namespaceArgs(cli.positionals)
const unknown = unknownNamespaces(manifest, only)
if (unknown.length > 0) {
  const message = `unknown namespace: ${unknown.join(', ')}`
  if (JSON_OUTPUT) console.log(JSON.stringify({ tool: 'audit/vi', ok: false, error: message }, null, 2))
  else console.error(message)
  process.exit(1)
}
const targets: ManifestFileEntry[] = selectNamespaces(manifest, only)
// Namespace arguments scope the audit to packs; overlays run only when asked for (or when no
// namespace was named), so `audit/vi.ts chat` does not fail on unrelated vi-meta findings.
const auditMeta: boolean = cli.flags.has('meta') ? true : cli.flags.has('no-meta') ? false : only.length === 0

const ENGLISH_WORDS: Set<string> = new Set([
  'the', 'a', 'an', 'to', 'of', 'for', 'and', 'with', 'from', 'this', 'that', 'these',
  'those', 'is', 'are', 'was', 'were', 'on', 'in', 'at', 'by', 'you', 'your', 'will',
  'be', 'or', 'not', 'no', 'if', 'when', 'then', 'than', 'as', 'it', 'its', 'can',
  'cannot', 'may', 'should', 'must', 'have', 'has', 'do', 'does', 'use', 'using',
  'into', 'out', 'up', 'down', 'here', 'there', 'which', 'while', 'after', 'before',
  'only', 'also', 'all', 'any', 'each', 'other', 'more', 'most', 'some', 'such', 'but',
  'how', 'what', 'where', 'who', 'why', 'click', 'select', 'enter', 'press',
])
const GLOSSARY_TERMS: [string, string][] = [
  ['session', 'phiên'], ['workspace', 'không gian làm việc'], ['setting', 'cài đặt'],
  ['message', 'tin nhắn'], ['model', 'mô hình'], ['tool', 'công cụ'], ['file', 'tệp'],
  ['folder', 'thư mục'], ['permission', 'quyền'], ['approval', 'phê duyệt'],
]
// Product/protocol phrases that legitimately keep these English words.
const KEEP_PHRASES: RegExp[] = [
  /Anthropic Messages/gi, /Messages API/gi, /DeepSeek Messages/gi, /\/messages\b/gi,
  /File Explorer/gi, /Coding Tools/gi, /pnpm-workspace\.yaml/gi,
  /workspace-write/gi, /read-only/gi, /full-access/gi,
]
const DIACRITIC: RegExp = /[ăâđêôơưàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ]/i
const stripKeep = (value: string): string => KEEP_PHRASES.reduce((acc, re) => acc.replace(re, ' '), value)

const findings: Findings = { english: [], glossary: [], spacing: [], ascii: [] }
let checked: number = 0
const readErrors: string[] = []

/** Audit one Vietnamese value against its English source. */
function auditValue(id: string, value: string, source: string): void {
  checked++
  // Inline code spans and allowed technical tokens must not count as leftover English.
  const probe = stripKeep(stripPlaceholders(value)).replace(/`[^`]*`/g, ' ')
  const asciiWords = ((probe.toLowerCase().match(/[\p{L}\p{M}]+/gu) || []) as string[]).filter((w) => /^[a-z][a-z'-]*$/.test(w))
  const englishRun = asciiWords.filter((w) => ENGLISH_WORDS.has(w) && !TECHNICAL_WORDS.has(w))
  if (englishRun.length >= 2) {
    findings.english.push(`${id}: ${englishRun.join(' ')} :: ${value.slice(0, 110)}`)
  }
  for (const [term, expected] of GLOSSARY_TERMS) {
    const match = probe.match(new RegExp(`\\b${term}s?\\b`))
    if (match && !new RegExp(expected, 'i').test(value) && match[0] === match[0].toLowerCase()) {
      findings.glossary.push(`${id}: "${match[0]}" :: ${value.slice(0, 110)}`)
    }
  }
  if (/ {2,}/.test(value.replace(/\s*\n\s*/g, '\n')) && !source.includes('  ')) {
    findings.spacing.push(`${id}: double space :: ${value.slice(0, 90)}`)
  }
  if (/ [.,;:!?]/.test(value) && !/ [.,;:!?]/.test(source)) {
    findings.spacing.push(`${id}: space before punctuation :: ${value.slice(0, 90)}`)
  }
  if (
    value.length > 12 &&
    !DIACRITIC.test(value) &&
    /[a-zA-Z]{3,}/.test(value) &&
    !/^https?:/.test(value) &&
    !hasNoLetters(value) &&
    !isTokenOnly(value) &&
    !/\{[^}]+\}/.test(value)
  ) {
    findings.ascii.push(`${id} :: ${value.slice(0, 110)}`)
  }
}

for (const entry of targets) {
  const viPath = packsPath(entry.file)
  if (!fs.existsSync(viPath)) {
    readErrors.push(`${entry.ns}: missing vi-packs/${entry.file}`)
    continue
  }
  // The English source is generated from the upstream dictionaries, so every value is a string.
  let en: Record<string, string>
  try {
    en = readJson<Record<string, string>>(enPath(entry.file))
  } catch (error) {
    readErrors.push(`${entry.ns}: ${(error as Error).message}`)
    continue
  }
  let raw: Record<string, unknown>
  try {
    raw = readJsonObject<Record<string, unknown>>(viPath)
  } catch (error) {
    readErrors.push(`${entry.ns}: ${(error as Error).message}`)
    continue
  }
  for (const [key, value] of Object.entries(raw)) {
    if (typeof value !== 'string') continue
    auditValue(`${entry.ns}/${key}`, value, en[key] ?? '')
  }
}

if (auditMeta) {
  // Audit the hand-written overlays as well: package titles/descriptions and Host copy.
  let metaSource: ReturnType<typeof loadMetaSource> | undefined
  try {
    metaSource = loadMetaSource()
  } catch (error) {
    readErrors.push(`extract/meta.json: ${(error as Error).message}`)
  }
  if (metaSource) {
    const byName = new Map((metaSource.packages ?? []).map((pkg) => [pkg.name, pkg] as const))
    const readMeta = readMetaTranslations(byName)
    for (const problem of readMeta.problems) readErrors.push(formatMetaProblem(problem))
    for (const [name, { entry }] of readMeta.entries) {
      const pkg = byName.get(name)
      if (typeof entry.title === 'string') auditValue(`vi-meta/${name}/title`, entry.title, pkg?.title?.en ?? '')
      if (typeof entry.description === 'string') {
        auditValue(`vi-meta/${name}/description`, entry.description, pkg?.description?.en ?? '')
      }
    }
  }
  const host = hostTextCoverage()
  for (const error of host.errors) readErrors.push(error)
  for (const [template, value] of Object.entries(host.part)) {
    if (typeof value === 'string') auditValue(`vi-meta/host-text/${JSON.stringify(template)}`, value, template)
  }
}

const blocking = findings.english.length + findings.glossary.length + findings.spacing.length
const ok = readErrors.length === 0 && (!STRICT || blocking === 0)
if (JSON_OUTPUT) {
  console.log(JSON.stringify({ tool: 'audit/vi', ok, strict: STRICT, meta: auditMeta, checked, findings, blocking, errors: readErrors }, null, 2))
} else {
  console.log(`audited ${checked} values`)
  for (const [name, list] of Object.entries(findings)) {
    console.log(`\n${name.toUpperCase()} (${list.length}):`)
    for (const line of list.slice(0, 40)) console.log('  ' + line)
    if (list.length > 40) console.log(`  … ${list.length - 40} more`)
  }
  if (STRICT && blocking > 0) console.error(`\naudit/vi: ${blocking} blocking finding(s) in strict mode`)
  for (const error of readErrors) console.error(`audit/vi: ${error}`)
}
process.exit(ok ? 0 : 1)
