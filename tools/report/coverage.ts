// Read-only translation coverage report in human, JSON or Markdown form. `--check` fails when any
// shipped namespace key, package title/description or Host copy lacks a translation.
import fs from 'node:fs'
import path from 'node:path'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { formatMetaProblem, hostTextCoverage, loadMetaSource, metaCoverage, readMetaTranslations } from '../lib/meta.ts'
import { compareText, enPath, loadFileManifest, packsPath, readJsonObject, repoPath, writeFileAtomic } from '../lib/repo.ts'
import { placeholderKey } from '../lib/text.ts'

interface NamespaceReport {
  ns: string
  file: string
  keys: number
  missing: number
  extra: number
  placeholderMismatches: number
  errors: string[]
}

const DEFINITION: CliDefinition = {
  usage: 'node tools/report/coverage.ts [--json|--markdown] [--out <path>] [--check]',
  description: 'Report translation coverage for namespaces, package display text and Host copy.',
  flags: ['json', 'markdown', 'check'],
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
if (cli.flags.has('json') && cli.flags.has('markdown')) {
  reportCliError(new Error('--json and --markdown cannot be combined'), DEFINITION)
  process.exit(2)
}

const manifest = loadFileManifest()
const namespaces: NamespaceReport[] = []
const readErrors: string[] = []
let keyTotal = 0
let missingTotal = 0
let extraTotal = 0
let mismatchTotal = 0
for (const entry of manifest) {
  let en: Record<string, string>
  try {
    en = readJsonObject<Record<string, string>>(enPath(entry.file))
  } catch (error) {
    const message = `${entry.ns}: ${(error as Error).message}`
    readErrors.push(message)
    namespaces.push({ ns: entry.ns, file: entry.file, keys: 0, missing: 0, extra: 0, placeholderMismatches: 0, errors: [message] })
    continue
  }
  const enKeys = Object.keys(en)
  keyTotal += enKeys.length
  const viPath = packsPath(entry.file)
  if (!fs.existsSync(viPath)) {
    namespaces.push({ ns: entry.ns, file: entry.file, keys: enKeys.length, missing: enKeys.length, extra: 0, placeholderMismatches: 0, errors: [] })
    missingTotal += enKeys.length
    continue
  }
  let vi: Record<string, unknown>
  try {
    vi = readJsonObject<Record<string, unknown>>(viPath)
  } catch (error) {
    const message = `${entry.ns}: ${(error as Error).message}`
    readErrors.push(message)
    namespaces.push({ ns: entry.ns, file: entry.file, keys: enKeys.length, missing: enKeys.length, extra: 0, placeholderMismatches: 0, errors: [message] })
    missingTotal += enKeys.length
    continue
  }
  const viKeySet = new Set(Object.keys(vi))
  let missing = 0
  let mismatches = 0
  for (const key of enKeys) {
    if (
      !Object.hasOwn(vi, key) ||
      typeof vi[key] !== 'string' ||
      ((vi[key] as string).trim() === '' && en[key].trim() !== '')
    ) {
      missing++
      continue
    }
    if (placeholderKey(en[key]) !== placeholderKey(vi[key] as string)) mismatches++
  }
  const extra = Object.keys(vi).filter((key) => !Object.hasOwn(en, key)).length
  missingTotal += missing
  extraTotal += extra
  mismatchTotal += mismatches
  namespaces.push({ ns: entry.ns, file: entry.file, keys: enKeys.length, missing, extra, placeholderMismatches: mismatches, errors: [] })
}
namespaces.sort((a, b) => compareText(a.ns, b.ns))

const metaSource = loadMetaSource()
const packages = metaSource.packages ?? []
const byName = new Map(packages.map((pkg) => [pkg.name, pkg] as const))
const readMeta = readMetaTranslations(byName)
const metaProblems = readMeta.problems.map(formatMetaProblem)
const coverage = metaCoverage(packages, readMeta.entries)
const host = hostTextCoverage()
const hostSource = host.source.filter((entry) => !entry.computable)
const packageTitles = packages.filter((pkg) => pkg.title).length
const packageDescriptions = packages.filter((pkg) => pkg.description).length
const hostCovered = hostSource.length - host.missing.length
const gaps =
  missingTotal +
  extraTotal +
  mismatchTotal +
  readErrors.length +
  coverage.missingTitles.length +
  coverage.missingDescriptions.length +
  coverage.extraFields.length +
  coverage.conflicts.length +
  coverage.collisions.length +
  host.missing.length +
  host.stale.length +
  host.errors.length +
  readMeta.problems.length

const report = {
  tool: 'report/coverage',
  ok: gaps === 0,
  namespaces: {
    total: namespaces.length,
    complete: namespaces.filter(
      (row) => row.missing === 0 && row.extra === 0 && row.placeholderMismatches === 0 && row.errors.length === 0,
    ).length,
    keys: keyTotal,
    missing: missingTotal,
    extra: extraTotal,
    placeholderMismatches: mismatchTotal,
    detail: namespaces.filter(
      (row) => row.missing > 0 || row.extra > 0 || row.placeholderMismatches > 0 || row.errors.length > 0,
    ),
    errors: readErrors,
  },
  packages: {
    total: packages.length,
    titles: { total: packageTitles, covered: packageTitles - coverage.missingTitles.length },
    descriptions: { total: packageDescriptions, covered: packageDescriptions - coverage.missingDescriptions.length },
    extraFields: coverage.extraFields,
    problems: readMeta.problems.length + coverage.conflicts.length + coverage.collisions.length,
    missingTitles: coverage.missingTitles.map((pkg) => pkg.name),
    missingDescriptions: coverage.missingDescriptions.map((pkg) => pkg.name),
    conflicts: coverage.conflicts,
    collisions: coverage.collisions,
    readProblems: metaProblems,
  },
  host: {
    total: hostSource.length,
    covered: hostCovered,
    missing: host.missing,
    stale: host.stale,
    errors: host.errors,
  },
  errors: readErrors,
  gaps,
}

let output: string
if (cli.flags.has('json')) {
  output = JSON.stringify(report, null, 2) + '\n'
} else if (cli.flags.has('markdown')) {
  const lines = [
    '# Translation coverage',
    '',
    `- Namespaces: ${report.namespaces.complete}/${namespaces.length}, keys ${keyTotal - missingTotal}/${keyTotal}`,
    `- Package titles: ${report.packages.titles.covered}/${packageTitles}`,
    `- Package descriptions: ${report.packages.descriptions.covered}/${packageDescriptions}`,
    `- Host texts: ${report.host.covered}/${report.host.total}`,
    `- Stale Host texts: ${host.stale.length}`,
    `- Gaps: ${gaps}`,
  ]
  if (report.namespaces.detail.length > 0) {
    lines.push(
      '',
      '## Incomplete namespaces',
      '',
      '| Namespace | Missing | Extra | Placeholder mismatches | Errors |',
      '|---|---:|---:|---:|---:|',
    )
    for (const row of report.namespaces.detail) {
      lines.push(
        `| ${row.ns} | ${row.missing} | ${row.extra} | ${row.placeholderMismatches} | ${row.errors.length} |`,
      )
    }
  }
  lines.push('', '## Parser failures', '')
  if (readErrors.length === 0) lines.push('- None')
  else for (const error of readErrors) lines.push(`- ${error}`)
  lines.push('', '## Package gaps', '')
  lines.push(
    `- Missing titles: ${coverage.missingTitles.length}`,
    `- Missing descriptions: ${coverage.missingDescriptions.length}`,
    `- Extra fields: ${coverage.extraFields.length}`,
    `- Conflicts: ${coverage.conflicts.length}`,
    `- Cross-role collisions: ${coverage.collisions.length}`,
    `- Overlay read problems: ${metaProblems.length}`,
  )
  if (coverage.missingTitles.length > 0) {
    lines.push('', '### Missing titles', '')
    for (const pkg of coverage.missingTitles) lines.push(`- ${pkg.name}`)
  }
  if (coverage.missingDescriptions.length > 0) {
    lines.push('', '### Missing descriptions', '')
    for (const pkg of coverage.missingDescriptions) lines.push(`- ${pkg.name}`)
  }
  if (coverage.extraFields.length > 0) {
    lines.push('', '### Extra fields', '')
    for (const extra of coverage.extraFields) lines.push(`- ${extra.pkg}: ${extra.role}`)
  }
  if (coverage.conflicts.length > 0) {
    lines.push('', '### Conflicts', '')
    for (const conflict of coverage.conflicts) {
      lines.push(
        `- ${conflict.pkg}: ${conflict.role} ${JSON.stringify(conflict.english)} — ` +
          `${JSON.stringify(conflict.kept)} / ${JSON.stringify(conflict.other)}`,
      )
    }
  }
  if (coverage.collisions.length > 0) {
    lines.push('', '### Cross-role collisions', '')
    for (const collision of coverage.collisions) {
      lines.push(
        `- ${JSON.stringify(collision.english)} — title ${JSON.stringify(collision.title)}, ` +
          `description ${JSON.stringify(collision.description)}`,
      )
    }
  }
  if (metaProblems.length > 0) {
    lines.push('', '### Overlay read problems', '')
    for (const problem of metaProblems) lines.push(`- ${problem}`)
  }
  lines.push('', '## Host copy', '')
  lines.push(
    `- Missing: ${host.missing.length}`,
    `- Stale: ${host.stale.length}`,
    `- Errors: ${host.errors.length}`,
  )
  if (host.missing.length > 0) {
    lines.push('', '### Missing Host texts', '')
    for (const template of host.missing) lines.push(`- ${JSON.stringify(template)}`)
  }
  if (host.stale.length > 0) {
    lines.push('', '### Stale Host texts', '')
    for (const key of host.stale) lines.push(`- ${JSON.stringify(key)}`)
  }
  if (host.errors.length > 0) {
    lines.push('', '### Host read errors', '')
    for (const error of host.errors) lines.push(`- ${error}`)
  }
  output = lines.join('\n') + '\n'
} else {
  output = [
    `namespaces: ${report.namespaces.complete}/${namespaces.length} complete, keys ${keyTotal - missingTotal}/${keyTotal}`,
    `packages: ${report.packages.titles.covered}/${packageTitles} titles, ${report.packages.descriptions.covered}/${packageDescriptions} descriptions`,
    `host text: ${hostCovered}/${hostSource.length}`,
    `gaps: ${gaps}`,
  ].join('\n') + '\n'
}

const out = cli.options.get('out')
if (out) {
  writeFileAtomic(path.isAbsolute(out) ? out : repoPath(out), output)
  console.log(`report/coverage: wrote ${out}`)
} else process.stdout.write(output)
if (cli.flags.has('check') && gaps > 0) process.exitCode = 1
