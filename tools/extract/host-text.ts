// Extract Host-provided language maps from the installed DSH build into extract/host-text.json.
// Read-only generator: never hand-edit its output.
//
// The DSH interface localizes its own copy through locale namespaces, but a few strings are Host data
// that reaches the GUI through `ctx.locale.resolveText` — for example the approval prompt a
// sandbox escalation or an auto review raises. Those maps ship `en` and `zh` only, so a language
// pack has to supply its own wording. This script snapshots the English wording of every such map
// so the pack can be checked against it.
//
// Plain `node` runs it and opens app.asar through tools/lib/asar.ts. Set DSH_APP_ASAR or pass
// --asar <path> when DSH lives somewhere else.
import fs from 'node:fs'
import path from 'node:path'
import { listArchiveFiles, openUpstreamArchive, UPSTREAM_ROOTS } from '../lib/asar.ts'
import { languageMaps } from '../lib/bundle-text.ts'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { collectDeclarations, decodeEscape } from '../lib/js-literal.ts'
import type { HostTextEntry } from '../lib/meta.ts'
import { compareText, extractPath, readJsonObject, repoPath, writeJson } from '../lib/repo.ts'

interface SpecialTemplateRule {
  pkg: string
  requires?: string
  property: string
  regex: string
  params: string[]
  pluralParam?: string
}

interface CompiledRule extends SpecialTemplateRule {
  pattern: RegExp
}

const DEFINITION: CliDefinition = {
  usage: 'node tools/extract/host-text.ts [--asar <path>] [--out <dir>] [--dry-run] [--config <file>] [--list-unmatched]',
  description: 'Extract Host approval/refusal copy from the installed DSH build into extract/host-text.json.',
  flags: ['dry-run', 'list-unmatched'],
  options: ['asar', 'out', 'config'],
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
const configOption = cli.options.get('config')
const configLabel = configOption ?? 'tools/extract/host-text.config.json'
const configFile = configOption ? path.resolve(configOption) : repoPath(configLabel)
const failConfig = (message: string): never => {
  console.error(`${configLabel}: ${message}`)
  process.exit(1)
}

let rawConfig: Record<string, unknown> = {}
try {
  rawConfig = readJsonObject<Record<string, unknown>>(configFile)
} catch (error) {
  failConfig((error as Error).message)
}

const rawPatterns = rawConfig.reasonPropertyPattern
const patterns: string[] =
  typeof rawPatterns === 'string'
    ? [rawPatterns]
    : Array.isArray(rawPatterns) && rawPatterns.every((pattern): pattern is string => typeof pattern === 'string')
      ? rawPatterns
      : []
if (patterns.length === 0 || patterns.some((pattern) => pattern === '')) {
  failConfig('reasonPropertyPattern must be a non-empty string or an array of non-empty strings')
}
const reasonPatterns = patterns.map((pattern, index) => {
  try {
    return new RegExp(pattern, 'i')
  } catch (error) {
    return failConfig(`reasonPropertyPattern[${index}] is not a valid regular expression (${(error as Error).message})`)
  }
})

/** Whether a regex source contains a capturing group (named or plain). */
function hasCapturingGroup(source: string): boolean {
  let inClass = false
  for (let i = 0; i < source.length; i++) {
    const c = source[i]
    if (c === '\\') {
      i++
      continue
    }
    if (inClass) {
      if (c === ']') inClass = false
      continue
    }
    if (c === '[') {
      inClass = true
      continue
    }
    if (c !== '(') continue
    if (source[i + 1] !== '?') return true
    if (source[i + 2] === '<' && source[i + 3] !== '=' && source[i + 3] !== '!') return true
  }
  return false
}

const rawSpecialTemplates = rawConfig.specialTemplates
if (!Array.isArray(rawSpecialTemplates)) failConfig('specialTemplates must be an array')
const specialRules: CompiledRule[] = (rawSpecialTemplates as unknown[]).map((raw, index): CompiledRule => {
  const where = `specialTemplates[${index}]`
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) failConfig(`${where} must be an object`)
  const rule = raw as Record<string, unknown>
  if (typeof rule.pkg !== 'string' || rule.pkg === '') failConfig(`${where}.pkg must be a non-empty string`)
  if (typeof rule.property !== 'string' || rule.property === '') failConfig(`${where}.property must be a non-empty string`)
  if (typeof rule.regex !== 'string' || rule.regex === '') failConfig(`${where}.regex must be a non-empty string`)
  if (rule.requires !== undefined && typeof rule.requires !== 'string') failConfig(`${where}.requires must be a string`)
  if (!Array.isArray(rule.params) || rule.params.some((param) => typeof param !== 'string' || param === '')) {
    failConfig(`${where}.params must be an array of non-empty strings`)
  }
  if (rule.pluralParam !== undefined && (typeof rule.pluralParam !== 'string' || rule.pluralParam === '')) {
    failConfig(`${where}.pluralParam must be a non-empty string`)
  }
  const params = rule.params as string[]
  const pluralParam = rule.pluralParam as string | undefined
  if (pluralParam !== undefined && !params.includes(pluralParam)) {
    failConfig(`${where}.pluralParam must be listed in params`)
  }
  let pattern: RegExp
  try {
    pattern = new RegExp(rule.regex as string, 'g')
  } catch (error) {
    return failConfig(`${where}.regex is not a valid regular expression (${(error as Error).message})`)
  }
  if (!hasCapturingGroup(rule.regex as string)) {
    failConfig(`${where}.regex must contain a capture group for the template body`)
  }
  return {
    pkg: rule.pkg as string,
    requires: rule.requires as string | undefined,
    property: rule.property as string,
    regex: rule.regex as string,
    params,
    pluralParam,
    pattern,
  }
})

const archive = openUpstreamArchive(cli.options.get('asar'))
const { nodeAt, readFile } = archive
const entries: HostTextEntry[] = []
const seen = new Set<string>()
const packagesSeen = new Set<string>()
const matchedRules = new Set<number>()
const requiresSkipped = new Set<number>()
const unmatched = new Map<string, string>()
const warnedComputed = new Set<string>()

/** Index after a quoted JS string or template literal starting at `start`. */
function skipQuoted(text: string, start: number): number {
  const quote = text[start]
  let i = start + 1
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2
      continue
    }
    if (text[i] === quote) return i + 1
    i++
  }
  return text.length
}

/** Find the colon separating the branches of a top-level ternary. */
function ternaryColon(text: string): number {
  let depth = 0
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === '"' || c === "'" || c === '`') {
      i = skipQuoted(text, i)
      continue
    }
    if (c === '(' || c === '[' || c === '{') depth++
    else if (c === ')' || c === ']' || c === '}') depth--
    else if (c === ':' && depth === 0) return i
    i++
  }
  return -1
}

/** Decode JavaScript escape sequences in a literal body. */
function decodeEscapes(raw: string): string {
  let out = ''
  let i = 0
  while (i < raw.length) {
    if (raw[i] === '\\') {
      const escape = decodeEscape(raw, i)
      out += escape.value
      i = escape.end
      continue
    }
    out += raw[i]
    i++
  }
  return out
}

/** Strip quotes from a literal ternary branch, or undefined for a non-literal. */
function branchLiteral(branch: string): string | undefined {
  const trimmed = branch.trim()
  if (trimmed.length >= 2 && (trimmed[0] === '"' || trimmed[0] === "'" || trimmed[0] === '`')) {
    const quote = trimmed[0]
    if (trimmed[trimmed.length - 1] !== quote) return undefined
    return decodeEscapes(trimmed.slice(1, -1))
  }
  return undefined
}

/**
 * Expand a captured JavaScript template body into Host templates.
 *
 * `${param}` becomes `{param}`. A rule with `pluralParam` turns
 * `${param === 1 ? "one" : "many"}` into singular and plural templates. Escaped characters in the
 * captured JS source are decoded so the snapshot matches the runtime English wording.
 */
function expandTemplate(raw: string, rule: SpecialTemplateRule): string[] {
  const expand = (text: string, singular: boolean): string => {
    let out = ''
    let i = 0
    while (i < text.length) {
      if (text[i] === '\\') {
        const escape = decodeEscape(text, i)
        out += escape.value
        i = escape.end
        continue
      }
      if (text[i] !== '$' || text[i + 1] !== '{') {
        out += text[i]
        i++
        continue
      }
      let depth = 1
      let j = i + 2
      while (j < text.length && depth > 0) {
        const c = text[j]
        if (c === '\\') {
          j += 2
          continue
        }
        if (c === '"' || c === "'" || c === '`') {
          j = skipQuoted(text, j)
          continue
        }
        if (c === '{') depth++
        else if (c === '}') depth--
        if (depth > 0) j++
      }
      const expression = text.slice(i + 2, j).trim()
      const direct = /^([A-Za-z_$][\w$]*)$/.exec(expression)
      if (direct && rule.params.includes(direct[1])) {
        out += `{${direct[1]}}`
      } else if (rule.pluralParam !== undefined) {
        const condition = new RegExp(`^${rule.pluralParam}\\s*===\\s*1\\s*\\?([\\s\\S]+)$`).exec(expression)
        const colon = condition ? ternaryColon(condition[1]) : -1
        const branch =
          condition && colon >= 0
            ? branchLiteral(singular ? condition[1].slice(0, colon) : condition[1].slice(colon + 1))
            : undefined
        out += branch === undefined ? `\${${expression}}` : expand(branch, singular)
      } else {
        out += `\${${expression}}`
      }
      i = j + 1
    }
    return out
  }
  return rule.pluralParam === undefined ? [expand(raw, true)] : [expand(raw, true), expand(raw, false)]
}

function pushEntry(pkg: string, file: string, property: string, template: string, params: string[] = []): boolean {
  if (typeof template !== 'string' || template.trim() === '') return false
  const computable = template.includes('${')
  const key = `${pkg}|${template}`
  if (seen.has(key)) return true
  seen.add(key)
  entries.push({ pkg, file, property, template, params, computable })
  return true
}

function extractSpecialTemplates(text: string, pkg: string, file: string): void {
  const decls = collectDeclarations(text)
  for (const [index, rule] of specialRules.entries()) {
    if (rule.pkg !== pkg) continue
    if (rule.requires && !text.includes(rule.requires)) {
      requiresSkipped.add(index)
      continue
    }
    rule.pattern.lastIndex = 0
    let matches = 0
    let matched = false
    for (const match of text.matchAll(rule.pattern)) {
      const body = match[1]
      if (typeof body !== 'string') continue
      const matchIndex = match.index ?? 0
      const enclosing = decls.filter((decl) => decl.start <= matchIndex).pop()
      if (enclosing && /^[a-z]{2}(?:[-_][A-Za-z]+)?$/.test(enclosing.id) && enclosing.id !== 'en') continue
      matches++
      for (const template of expandTemplate(body, rule)) {
        const params = [...new Set([...template.matchAll(/\{([A-Za-z_$][\w$]*)\}/g)].map((m) => m[1]))]
        if (template.includes('${')) {
          const warningKey = `${pkg}|${rule.property}|${template}`
          if (!warnedComputed.has(warningKey)) {
            warnedComputed.add(warningKey)
            console.warn(`host-text: warning: ${pkg} special template (${rule.property}) has computed interpolation: ${template}`)
          }
        }
        if (pushEntry(pkg, file, rule.property, template, params)) matched = true
      }
    }
    if (matches > 1) {
      console.warn(`host-text: warning: ${pkg} special template (${rule.property}) matched ${matches} times; kept all matches`)
    }
    if (matched) matchedRules.add(index)
  }
}

try {
  for (const root of UPSTREAM_ROOTS) {
    const rootNode = nodeAt(root)
    if (!rootNode?.files) continue
    for (const [pkg, node] of Object.entries(rootNode.files)) {
      if (!node.files?.lib?.files) continue
      packagesSeen.add(pkg)
      const prefix = `${root}/${pkg}/lib/`
      for (const archiveFile of listArchiveFiles(archive, `${root}/${pkg}/lib`)) {
        if (!archiveFile.endsWith('.js')) continue
        const file = archiveFile.slice(prefix.length)
        const text = readFile(archiveFile)
        if (typeof text !== 'string' || text.length === 0) continue
        extractSpecialTemplates(text, pkg, file)
        for (const map of languageMaps(text)) {
          const property = map.property
          if (!property) continue
          if (!reasonPatterns.some((pattern) => pattern.test(property))) {
            const key = `${pkg}|${property}`
            if (!unmatched.has(key)) {
              unmatched.set(key, `${pkg} (${property}) in ${file}: ${map.english.value}`)
            }
            continue
          }
          pushEntry(pkg, file, property, map.english.value, map.english.params ?? [])
        }
      }
    }
  }
} finally {
  archive.close()
}

if (cli.flags.has('list-unmatched')) {
  const rows = [...unmatched.values()].sort(compareText)
  console.log(`unmatched language-map properties: ${rows.length}`)
  for (const row of rows) console.log(`  ${row}`)
}

let specialFailed = false
for (const [index, rule] of specialRules.entries()) {
  if (!packagesSeen.has(rule.pkg)) {
    specialFailed = true
    console.warn(`host-text: warning: ${rule.pkg} package not found in app.asar; special template skipped (${rule.property})`)
  } else if (!matchedRules.has(index)) {
    specialFailed = true
    const reason =
      rule.requires !== undefined && requiresSkipped.has(index)
        ? `special template not found: required marker "${rule.requires}" absent`
        : 'special template not found'
    console.warn(`host-text: warning: ${rule.pkg} ${reason} (${rule.property})`)
  }
}

entries.sort((a, b) => (a.pkg === b.pkg ? compareText(a.template, b.template) : compareText(a.pkg, b.pkg)))
if (entries.length === 0) {
  console.error('host-text: extraction produced no entries; refusing to overwrite extract/host-text.json')
  process.exit(1)
}
if (!dryRun) {
  fs.mkdirSync(outDir, { recursive: true })
  writeJson(path.join(outDir, 'host-text.json'), { entries })
}
const computable = entries.filter((entry) => entry.computable)
console.log(`host text: ${entries.length} entries, ${computable.length} with computed interpolations${dryRun ? ' (dry-run)' : ''}`)
for (const entry of entries) {
  console.log(`  ${entry.pkg} (${entry.property}): ${entry.computable ? '! ' : ''}${entry.template}`)
}
if (specialFailed) process.exitCode = 1
