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
import { openUpstreamArchive, UPSTREAM_ROOTS } from '../lib/asar.ts'
import { languageMaps } from '../lib/bundle-text.ts'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import type { HostTextEntry } from '../lib/meta.ts'
import { compareText, extractPath, readJsonObject, repoPath, writeJson } from '../lib/repo.ts'

interface SpecialTemplateRule {
  pkg: string
  requires?: string
  property: string
  regex: string
  params: string[]
}

interface HostTextConfig {
  reasonPropertyPattern: string
  specialTemplates: SpecialTemplateRule[]
}

const DEFINITION: CliDefinition = {
  usage: 'node tools/extract/host-text.ts [--asar <path>]',
  description: 'Extract Host approval/refusal copy from the installed DSH build into extract/host-text.json.',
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

const configFile = 'tools/extract/host-text.config.json'
const rawConfig = readJsonObject<Partial<HostTextConfig>>(repoPath(configFile))
if (typeof rawConfig.reasonPropertyPattern !== 'string' || rawConfig.reasonPropertyPattern === '') {
  console.error(`${configFile}: reasonPropertyPattern must be a non-empty string`)
  process.exit(1)
}
if (!Array.isArray(rawConfig.specialTemplates)) {
  console.error(`${configFile}: specialTemplates must be an array`)
  process.exit(1)
}
const specialRules: SpecialTemplateRule[] = rawConfig.specialTemplates.map((rule, index) => {
  if (
    rule === null ||
    typeof rule !== 'object' ||
    typeof rule.pkg !== 'string' ||
    typeof rule.property !== 'string' ||
    typeof rule.regex !== 'string' ||
    !Array.isArray(rule.params) ||
    rule.params.some((param) => typeof param !== 'string')
  ) {
    console.error(`${configFile}: specialTemplates[${index}] is invalid`)
    process.exit(1)
  }
  return rule
})
const REASON_PROPERTY = new RegExp(rawConfig.reasonPropertyPattern, 'i')

const archive = openUpstreamArchive(cli.options.get('asar'))
const { nodeAt, readFile } = archive
const entries: HostTextEntry[] = []
const seen = new Set<string>()
const packagesSeen = new Set<string>()
const matchedRules = new Set<number>()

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
  for (const [index, rule] of specialRules.entries()) {
    if (rule.pkg !== pkg) continue
    if (rule.requires && !text.includes(rule.requires)) continue
    const match = new RegExp(rule.regex).exec(text)
    if (!match) continue
    let template = match[1]
    for (const param of rule.params) template = template.split(`\${${param}}`).join(`{${param}}`)
    if (pushEntry(pkg, file, rule.property, template, rule.params)) matchedRules.add(index)
  }
}

try {
  for (const root of UPSTREAM_ROOTS) {
    const rootNode = nodeAt(root)
    if (!rootNode?.files) continue
    for (const [pkg, node] of Object.entries(rootNode.files)) {
      if (!node.files?.lib?.files) continue
      packagesSeen.add(pkg)
      for (const file of Object.keys(node.files.lib.files).sort(compareText)) {
        if (!file.endsWith('.js')) continue
        const text = readFile(`${root}/${pkg}/lib/${file}`)
        if (typeof text !== 'string' || text.length === 0) continue
        extractSpecialTemplates(text, pkg, file)
        for (const map of languageMaps(text)) {
          if (!map.property || !REASON_PROPERTY.test(map.property)) continue
          pushEntry(pkg, file, map.property, map.english.value, map.english.params ?? [])
        }
      }
    }
  }
} finally {
  archive.close()
}

let specialFailed = false
for (const [index, rule] of specialRules.entries()) {
  if (packagesSeen.has(rule.pkg) && !matchedRules.has(index)) {
    specialFailed = true
    console.warn(`host-text: warning: ${rule.pkg} special template not found (${rule.property})`)
  }
}

entries.sort((a, b) => (a.pkg === b.pkg ? compareText(a.template, b.template) : compareText(a.pkg, b.pkg)))
writeJson(extractPath('host-text.json'), { entries })
const computable = entries.filter((entry) => entry.computable)
console.log(`host text: ${entries.length} entries, ${computable.length} with computed interpolations`)
for (const entry of entries) {
  console.log(`  ${entry.pkg} (${entry.property}): ${entry.computable ? '! ' : ''}${entry.template}`)
}
if (specialFailed) process.exitCode = 1