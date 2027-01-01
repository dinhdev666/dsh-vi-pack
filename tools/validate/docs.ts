// Keep the baseline facts quoted in prose synchronized with the generated snapshots: namespace,
// key, package and Host counts, the quoted upstream DSH version, distinct English title/description
// counts, the namespace count in both manifest descriptions, the commands contributors are told to
// run, and the parallel feature list in the bundle's locale files.
import fs from 'node:fs'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { isJsonObject, loadFileManifest, readJson, readJsonObject, repoPath } from '../lib/repo.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/validate/docs.ts [--json]',
  description: 'Check that documented baseline counts, version, commands and manifest/locale text match the snapshots.',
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
const commaNumber = (value: number): string => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',')

// The English side of a snapshot field: either a plain string or a Host language map with an `en`.
const englishOf = (value: unknown): string | undefined => {
  if (typeof value === 'string') return value
  if (isJsonObject(value) && typeof value.en === 'string') return value.en
  return undefined
}

// Every locale file advertises the same three features (interface translation, installed-package
// titles/descriptions and approval prompts). One keyword per language keeps the feature lists parallel.
const APPROVAL_KEYWORDS: Record<string, string> = {
  de: 'Genehmigung',
  en: 'approval',
  es: 'aprobaci',
  fr: 'approbation',
  ja: '承認',
  pt: 'aprova',
  ru: 'подтвержд',
  vi: 'phê duyệt',
  zh: '审批',
}

interface Counts {
  namespaces: number
  keys: number
  packages: number
  packageTitles: number
  packageDescriptions: number
  distinctTitles: number
  distinctDescriptions: number
  hostCount: number
  appVersion: string
}

const problems: string[] = []
let counts: Counts | undefined

try {
  const manifest = loadFileManifest()
  const keys = manifest.reduce((sum, row) => {
    const file = repoPath('extract', 'en', row.file)
    if (!fs.existsSync(file)) throw new Error(`extract/en/${row.file} is missing`)
    return sum + Object.keys(readJsonObject<Record<string, unknown>>(file)).length
  }, 0)
  const meta = readJsonObject<{ appVersion?: unknown; packages?: unknown }>(repoPath('extract', 'meta.json'))
  if (typeof meta.appVersion !== 'string' || meta.appVersion.trim() === '') {
    throw new Error('extract/meta.json: appVersion is missing')
  }
  if (!Array.isArray(meta.packages)) throw new Error('extract/meta.json: packages is not an array')
  const packages = meta.packages.filter(isJsonObject)
  const packageTitles = packages.filter((pkg) => Boolean(pkg.title)).length
  const packageDescriptions = packages.filter((pkg) => Boolean(pkg.description)).length
  const distinctTitles = new Set<string>()
  const distinctDescriptions = new Set<string>()
  for (const pkg of packages) {
    const title = englishOf(pkg.title)
    if (title !== undefined) distinctTitles.add(title)
    const description = englishOf(pkg.description)
    if (description !== undefined) distinctDescriptions.add(description)
  }
  const host = readJsonObject<{ entries?: unknown }>(repoPath('extract', 'host-text.json'))
  if (!Array.isArray(host.entries)) throw new Error('extract/host-text.json: entries is not an array')
  const hostCount = host.entries.filter((entry) => isJsonObject(entry) && !entry.computable).length
  const dicts = readJson<unknown>(repoPath('extract', 'dicts-v2.json'))
  if (!Array.isArray(dicts)) throw new Error('extract/dicts-v2.json: top level is not an array')
  const packageNames = new Set<string>()
  for (const row of dicts) {
    if (isJsonObject(row) && typeof row.pkg === 'string' && row.pkg !== '') packageNames.add(row.pkg)
  }

  counts = {
    namespaces: manifest.length,
    keys,
    packages: packageNames.size,
    packageTitles,
    packageDescriptions,
    distinctTitles: distinctTitles.size,
    distinctDescriptions: distinctDescriptions.size,
    hostCount,
    appVersion: meta.appVersion,
  }

  const nsCount = counts.namespaces
  const keyCount = thousands(counts.keys)
  const keyCountEnglish = commaNumber(counts.keys)
  const appVersion = counts.appVersion

  const expectations: { file: string; needles: string[] }[] = [
    {
      file: 'README.md',
      needles: [
        `**${nsCount} namespace, ${keyCount} khóa**`,
        `${counts.packages} gói client`,
        `**${counts.packageTitles} tiêu đề và ${counts.packageDescriptions} mô tả gói**`,
        `**${counts.hostCount} lời nhắc phê duyệt**`,
        `**DSH ${appVersion}**`,
        `${nsCount}/${nsCount} namespace dịch đủ ${keyCount} khóa`,
        `${counts.packageTitles}/${counts.packageTitles} tiêu đề, ${counts.packageDescriptions}/${counts.packageDescriptions} mô tả gói và ${counts.hostCount}/${counts.hostCount} lời nhắc`,
        'node tools/validate/json.ts',
        'npm run verify',
        '--allow-missing',
      ],
    },
    {
      file: 'plugin/README.md',
      needles: [
        `tất cả ${nsCount} namespace`,
        `(${keyCount} khóa, đối chiếu DSH ${appVersion})`,
        `${counts.packageTitles} tiêu đề`,
        `${counts.packageDescriptions} mô tả`,
        `${counts.hostCount} lời nhắc`,
        'npm run verify',
        '--allow-missing',
      ],
    },
    {
      file: 'AGENTS.md',
      needles: [
        `**DSH ${appVersion}**`,
        `**${nsCount} namespaces, ${keyCountEnglish} keys**`,
        `${counts.packages} client packages`,
        `${counts.packageTitles} package titles and ${counts.packageDescriptions} descriptions`,
        `${counts.distinctTitles} and ${counts.distinctDescriptions} distinct English strings`,
        `${counts.hostCount} Host reason texts`,
        'node tools/validate/json.ts',
        'npm run verify',
        '--allow-missing',
      ],
    },
    {
      file: 'CONTRIBUTING.md',
      needles: [
        'node tools/validate/json.ts',
        'node tools/validate/manifest.ts',
        'node tools/validate/commits.ts <range>',
        'node tools/audit/vi.ts --strict',
        'node tools/audit/consistency.ts --strict',
        'npm run verify',
        '--allow-missing',
      ],
    },
  ]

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

  // Both install faces quote the namespace count in their description; validate/manifest.ts keeps
  // the two descriptions equal, this check keeps the shared wording in step with the snapshot.
  for (const file of ['package.json', 'plugin/package.json']) {
    try {
      const description = readJsonObject<{ description?: unknown }>(repoPath(file)).description
      if (typeof description !== 'string' || description.trim() === '') {
        problems.push(`${file}: description is missing`)
      } else if (!description.includes(`${nsCount} namespaces`)) {
        problems.push(`${file}: description does not quote ${nsCount} namespaces`)
      }
    } catch (error) {
      problems.push(`${file}: ${(error as Error).message}`)
    }
  }
} catch (error) {
  problems.push(`snapshot read failed: ${(error as Error).message}`)
}

// The bundle's own locale files must advertise the same feature list in every language.
const localeDir = repoPath('plugin', 'locale')
if (!fs.existsSync(localeDir) || !fs.statSync(localeDir).isDirectory()) {
  problems.push('plugin/locale: directory is missing')
} else {
  const localeFiles = fs.readdirSync(localeDir).filter((name) => name.endsWith('.json')).sort()
  for (const [language, keyword] of Object.entries(APPROVAL_KEYWORDS)) {
    const name = `${language}.json`
    if (!localeFiles.includes(name)) {
      problems.push(`plugin/locale/${name}: file is missing`)
      continue
    }
    try {
      const description = readJsonObject<{ meta?: { description?: unknown } }>(repoPath('plugin', 'locale', name)).meta?.description
      if (typeof description !== 'string' || description.trim() === '') {
        problems.push(`plugin/locale/${name}: meta.description is missing`)
      } else if (!description.toLowerCase().includes(keyword.toLowerCase())) {
        problems.push(`plugin/locale/${name}: meta.description does not mention approval prompts (expected ${JSON.stringify(keyword)})`)
      }
    } catch (error) {
      problems.push(`plugin/locale/${name}: ${(error as Error).message}`)
    }
  }
  for (const name of localeFiles) {
    if (!Object.hasOwn(APPROVAL_KEYWORDS, name.slice(0, -'.json'.length))) {
      problems.push(`plugin/locale/${name}: unexpected locale file`)
    }
  }
}

if (cli.flags.has('json')) {
  console.log(JSON.stringify({ tool: 'validate/docs', ok: problems.length === 0, counts: counts ?? null, problems }, null, 2))
} else if (problems.length) {
  console.error(`validate/docs: ${problems.length} problem(s)`)
  for (const problem of problems) console.error('  ' + problem)
} else if (counts) {
  console.log(
    `validate/docs: OK (DSH ${counts.appVersion}, ${counts.namespaces} namespaces, ${thousands(counts.keys)} keys, ` +
      `${counts.packages} client packages, ${counts.packageTitles} titles (${counts.distinctTitles} distinct), ` +
      `${counts.packageDescriptions} descriptions (${counts.distinctDescriptions} distinct), ${counts.hostCount} host texts)`,
  )
}
process.exit(problems.length ? 1 : 0)
