// Validate vi-meta/*.json (Host-provided display text) against extract/meta.json and
// extract/host-text.json.
//
// Strict shape: every shipped package's title is translated, every English description is
// translated, and every Host reason template carries a Vietnamese counterpart with the same
// placeholders. `--partial` reports the coverage without failing, so a batch can check its own file
// while the other batches are still being written.
import { formatMetaProblem, hostTextCoverage, loadMetaSource, metaCoverage, readMetaTranslations } from '../lib/meta.ts'
import { checkHostText, checkMetaText } from '../lib/meta.ts'
import type { MetaPackage } from '../lib/meta.ts'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/validate/meta.ts [--partial] [--json]',
  description: 'Validate package titles/descriptions and Host copy against the upstream snapshots.',
  flags: ['partial', 'json'],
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
const PARTIAL: boolean = cli.flags.has('partial')
const JSON_OUTPUT: boolean = cli.flags.has('json')

const problems: string[] = []
const warnings: string[] = []
const problem = (message: string): void => {
  problems.push(message)
}
const warn = (message: string): void => {
  warnings.push(message)
}

const source = loadMetaSource()
const packages: MetaPackage[] = source.packages ?? []
const byName = new Map<string, MetaPackage>(packages.map((pkg) => [pkg.name, pkg] as const))

const read = readMetaTranslations(byName)
const translations = read.entries
if (read.files.length === 0) problem('no vi-meta/packages-*.json translation files found')

for (const message of read.problems) problem(formatMetaProblem(message))

const ALLOWED_UNTRANSLATED_TEXTS: Set<string> = new Set(['DSH', 'OK'])

for (const [name, { entry }] of translations) {
  const pkg = byName.get(name)!
  if (entry.title !== undefined && typeof entry.title !== 'string') {
    problem(`${name}: title must be a non-empty string`)
  } else if (typeof entry.title !== 'string' || entry.title.trim() === '') {
    if (pkg.title && !PARTIAL) problem(`${name}: missing title`)
  } else {
    const checked = checkMetaText(name, 'title', entry.title)
    for (const message of checked.problems) problem(message)
    for (const message of checked.warnings) warn(message)
    if (pkg.title && entry.title === pkg.title.en && !ALLOWED_UNTRANSLATED_TEXTS.has(entry.title)) {
      warn(`${name}: title is still the English text ${JSON.stringify(entry.title)}`)
    }
    if (entry.title.length > 60) warn(`${name}: long title (${entry.title.length} chars)`)
  }
  if (entry.description !== undefined) {
    if (typeof entry.description !== 'string') {
      // A wrong type is rejected whether or not the source package ships a description.
      problem(`${name}: description must be a non-empty string`)
    } else if (entry.description.trim() === '') {
      // An empty optional field is harmless when the source package has no description; the
      // builder ignores it too. A package that ships a description still needs a non-empty one.
      if (pkg.description && !PARTIAL) problem(`${name}: description must be a non-empty string`)
    } else {
      const checked = checkMetaText(name, 'description', entry.description)
      for (const message of checked.problems) problem(message)
      for (const message of checked.warnings) warn(message)
      if (
        pkg.description &&
        entry.description === pkg.description.en &&
        !ALLOWED_UNTRANSLATED_TEXTS.has(entry.description)
      ) {
        warn(`${name}: description is still the English text ${JSON.stringify(entry.description)}`)
      }
      if (entry.description.length > 240) warn(`${name}: long description (${entry.description.length} chars)`)
    }
  } else if (pkg.description && !PARTIAL) {
    problem(`${name}: missing description`)
  }
}

// The browser overlay keys Vietnamese text by the English original, so a shipped package without a
// translation is a gap and two packages that share one English string must share its wording.
const coverage = metaCoverage(packages, translations)
if (!PARTIAL) {
  for (const pkg of coverage.missingTitles) problem(`${pkg.name}: no title translation`)
  for (const pkg of coverage.missingDescriptions) problem(`${pkg.name}: no description translation`)
}
for (const conflict of coverage.conflicts) {
  problem(
    `${conflict.role} ${JSON.stringify(conflict.english)} has two translations ` +
      `(${JSON.stringify(conflict.kept)} / ${JSON.stringify(conflict.other)}); ` +
      'give both packages the same wording',
  )
}
for (const collision of coverage.collisions) {
  problem(
    `title/description ${JSON.stringify(collision.english)} has two translations ` +
      `(${JSON.stringify(collision.title)} / ${JSON.stringify(collision.description)}); ` +
      'the overlay resolves by English wording alone, so use one wording for both roles',
  )
}
for (const extra of coverage.extraFields) {
  problem(`${extra.pkg}: ${extra.role} is translated but absent from extract/meta.json`)
}

// Host copy that reaches the GUI as a reason (approval prompts) is keyed by the English template,
// so a source template without a translation is a gap and a translation without a source template
// is stale.
const host = hostTextCoverage()
for (const message of host.errors) problem(message)
for (const entry of host.computable) {
  warn(`${entry.pkg}: ${JSON.stringify(entry.template)} has a computed interpolation and cannot be translated`)
}
for (const template of host.missing) {
  if (!PARTIAL) problem(`host text: no Vietnamese translation for ${JSON.stringify(template)}`)
}
for (const key of host.stale) {
  problem(`host text: ${JSON.stringify(key)} is not in extract/host-text.json (stale translation)`)
}
for (const entry of host.source) {
  if (entry.computable) continue
  const vi = Object.hasOwn(host.part, entry.template) ? host.part[entry.template] : undefined
  if (typeof vi !== 'string' || vi.trim() === '') continue
  const checked = checkHostText(entry.template, vi)
  for (const message of checked.problems) problem(message)
  for (const message of checked.warnings) warn(message)
}

const titleCount = packages.filter((pkg) => pkg.title && translations.get(pkg.name)?.entry.title).length
const descriptionCount = packages.filter(
  (pkg) => pkg.description && translations.get(pkg.name)?.entry.description,
).length
const hostTotal = host.source.filter((entry) => !entry.computable).length
const hostCovered = hostTotal - host.missing.length
if (JSON_OUTPUT) {
  console.log(
    JSON.stringify(
      {
        tool: 'validate/meta',
        ok: problems.length === 0,
        partial: PARTIAL,
        packages: packages.length,
        translations: translations.size,
        titles: titleCount,
        descriptions: descriptionCount,
        hostTexts: hostTotal,
        hostCovered,
        problems,
        warnings,
      },
      null,
      2,
    ),
  )
} else {
  for (const warning of warnings) console.warn('warn  ' + warning)
  if (problems.length) {
    console.error(`validate/meta: ${problems.length} problem(s)`)
    for (const message of problems.slice(0, 80)) console.error('  ' + message)
  } else {
    console.log(
      `validate/meta: OK (${translations.size}/${packages.length} packages, ${titleCount} titles, ` +
        `${descriptionCount} descriptions, ${hostCovered}/${hostTotal} host texts` +
        `${warnings.length ? `, ${warnings.length} warning(s)` : ''})`,
    )
    if (PARTIAL) {
      console.log(
        `partial: ${coverage.missingTitles.length} title(s), ${coverage.missingDescriptions.length} description(s) and ` +
          `${host.missing.length} host text(s) still pending`,
      )
    }
  }
}
process.exit(problems.length ? 1 : 0)
