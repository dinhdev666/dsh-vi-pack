// Keep the baseline counts quoted in prose synchronized with the generated snapshots.
import fs from 'node:fs'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { loadFileManifest, readJsonObject, repoPath } from '../lib/repo.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/validate/docs.ts [--json]',
  description: 'Check that README/AGENTS/plugin README baseline counts and commands match the snapshots.',
  flags: ['json'],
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

const thousands = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, '.')
const manifest = loadFileManifest()
const keys = manifest.reduce((sum, row) => sum + Object.keys(readJsonObject<Record<string, unknown>>(repoPath('extract', 'en', row.file))).length, 0)
const meta = readJsonObject<{ packages?: { title?: unknown; description?: unknown }[] }>(repoPath('extract', 'meta.json'))
const packages = meta.packages ?? []
const packageTitles = packages.filter((pkg) => pkg.title).length
const packageDescriptions = packages.filter((pkg) => pkg.description).length
const host = readJsonObject<{ entries?: unknown[] }>(repoPath('extract', 'host-text.json'))
const hostCount = Array.isArray(host.entries)
  ? host.entries.filter((entry) => entry !== null && typeof entry === 'object' && !(entry as { computable?: unknown }).computable).length
  : 0
const nsCount = manifest.length
const keyCount = thousands(keys)
const keyCountEnglish = String(keys).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

const expectations: { file: string; needles: string[] }[] = [
  {
    file: 'README.md',
    needles: [
      `**${nsCount} namespace, ${keyCount} khóa**`,
      `**${packageTitles} tiêu đề và ${packageDescriptions} mô tả gói**`,
      `**${hostCount} lời nhắc phê duyệt**`,
      `${nsCount}/${nsCount} namespace dịch đủ ${keyCount} khóa`,
      `${packageTitles}/${packageTitles} tiêu đề, ${packageDescriptions}/${packageDescriptions} mô tả gói và ${hostCount}/${hostCount} lời nhắc`,
      'node tools/validate/json.ts',
    ],
  },
  {
    file: 'plugin/README.md',
    needles: [
      `tất cả ${nsCount} namespace`,
      `(${keyCount} khóa`,
      `${packageTitles} tiêu đề`,
      `${packageDescriptions} mô tả`,
      `${hostCount} lời nhắc`,
    ],
  },
  {
    file: 'AGENTS.md',
    needles: [
      `**${nsCount} namespaces, ${keyCountEnglish} keys**`,
      `${packageTitles} package titles and ${packageDescriptions} descriptions`,
      `${hostCount} Host reason texts`,
      'node tools/validate/json.ts',
    ],
  },
  {
    file: 'CONTRIBUTING.md',
    needles: ['node tools/validate/json.ts', 'node tools/audit/vi.ts --strict', 'node tools/audit/consistency.ts --strict'],
  },
]

const problems: string[] = []
for (const item of expectations) {
  const file = repoPath(item.file)
  if (!fs.existsSync(file)) {
    problems.push(`${item.file}: file is missing`)
    continue
  }
  const text = fs.readFileSync(file, 'utf8')
  for (const needle of item.needles) {
    if (!text.includes(needle)) problems.push(`${item.file}: expected to quote ${JSON.stringify(needle)}`)
  }
}

if (cli.flags.has('json')) {
  console.log(JSON.stringify({ tool: 'validate/docs', ok: problems.length === 0, counts: { namespaces: nsCount, keys, packageTitles, packageDescriptions, hostCount }, problems }, null, 2))
} else if (problems.length) {
  console.error(`validate/docs: ${problems.length} problem(s)`)
  for (const problem of problems) console.error('  ' + problem)
} else {
  console.log(`validate/docs: OK (${nsCount} namespaces, ${keyCount} keys, ${packageTitles} titles, ${packageDescriptions} descriptions, ${hostCount} host texts)`)
}
process.exit(problems.length ? 1 : 0)
