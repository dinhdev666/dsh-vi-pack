// Extract zh/en locale dictionaries from installed DSH client bundles.
// Runs under plain Node now that the shared app.asar reader is used; set --asar or DSH_APP_ASAR when
// DSH lives somewhere other than the default install paths. The parser/scanner live in
// tools/lib/js-literal.ts so they can be unit-tested and shared with the other extractors.
import fs from 'node:fs'
import { openUpstreamArchive, UPSTREAM_ROOTS } from '../lib/asar.ts'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { collectDeclarations, LiteralParser, readCallArgs } from '../lib/js-literal.ts'
import type { ArgRange, ParsedEntry, ParsedObject, ParsedValue } from '../lib/js-literal.ts'
import { compareText, extractPath, writeJson } from '../lib/repo.ts'

/** One extracted dictionary: the package and namespace it came from, plus its entries. */
interface DictEntry {
  pkg: string
  ns: string
  locale: string
  dict: ParsedObject
}

/** A loop-form dictionary array recovered from the source around a register call. */
interface RecoveredDict {
  name: string
  arr: ParsedEntry[]
  ns: ParsedValue | undefined
}

const DEFINITION: CliDefinition = {
  usage: 'node tools/extract/dicts.ts [--asar <path>]',
  description: 'Extract zh/en dictionaries from installed DSH client bundles.',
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

const report: string[] = []
const dicts: DictEntry[] = []
const archive = openUpstreamArchive(cli.options.get('asar'))
const seenRoots: string[] = []
const seenPackages = new Set<string>()

try {
  // Prefer the generated dsh tree, matching the layout used for the committed snapshot; fall back
  // to the other upstream root when a build only ships that one.
  for (const root of [...UPSTREAM_ROOTS].reverse()) {
    const rootNode = archive.nodeAt(root)
    if (!rootNode?.files) continue
    seenRoots.push(root)
    for (const pkg of Object.keys(rootNode.files).sort(compareText)) {
      if (seenPackages.has(pkg)) continue
      seenPackages.add(pkg)
      const libNode = rootNode.files[pkg]?.files?.lib
      if (!libNode?.files) continue
      const files = Object.keys(libNode.files)
        .filter((name) => name.endsWith('.js') && /^client(\.|$)/.test(name))
        .sort(compareText)
      if (!files.length) {
        report.push(`${pkg}: NO locale.register site`)
        continue
      }
      let pkgHadSite = false
      for (const name of files) {
        const fileNode = libNode.files[name]
        if (!fileNode || fileNode.files) continue
        const text = archive.readFile(`${root}/${pkg}/lib/${name}`)
        if (typeof text !== 'string') continue
        const decls = collectDeclarations(text)
        const sites: number[] = []
        const needle: string = 'locale.register('
        let at = text.indexOf(needle)
        while (at >= 0) {
          sites.push(at)
          at = text.indexOf(needle, at + 1)
        }
        if (!sites.length) continue
        pkgHadSite = true
        for (const site of sites) {
          const openParen = site + needle.length - 1
          const parsed = readCallArgs(text, openParen)
          if (!parsed) {
            report.push(`${pkg}: unterminated register call at ${site}`)
            continue
          }
          const { args } = parsed
          const parse = (range: ArgRange): ParsedValue => {
            const parser = new LiteralParser(text, decls, site)
            parser.pos = range.start
            return parser.value()
          }
          const tryNs = (): ParsedValue | undefined => {
            try {
              return parse(args[0])
            } catch {
              return undefined
            }
          }
          // Form A: (NS, { zh, en })   Form B: (NS, locale, dict)
          let ns: ParsedValue | undefined
          let entries: ParsedValue[][] | undefined
          let err = ''
          try {
            if (args.length >= 3) {
              ns = tryNs()
              const locale = parse(args[1])
              const dict = parse(args[2])
              entries = [[locale, dict]]
            } else {
              ns = tryNs()
              const second = text.slice(args[1].start, args[1].end).trim()
              if (second.startsWith('{')) {
                const parser = new LiteralParser(text, decls, site)
                parser.pos = args[1].start
                parser.skip()
                const obj = parser.object()
                entries = Object.entries(obj).map(([locale, dict]: ParsedEntry): ParsedValue[] => [locale, dict])
              } else {
                // identifier holding a map of locale -> dict, or loop variable
                const obj = parse(args[1])
                if (obj !== null && typeof obj === 'object' && !Array.isArray(obj)) {
                  entries = Object.entries(obj)
                } else {
                  throw new Error(`loop form: ${second}`)
                }
              }
            }
            if (typeof ns !== 'string') throw new Error(`ns not a string: ${JSON.stringify(ns)}`)
          } catch (error) {
            err = (error as Error).message
          }
          if (err) {
            // Loop form: dictionaries declared as [[locale, dict], ...] before the call.
            const loopRe = /const\s+([A-Za-z_$][\w$]*)\s*=\s*\[\s*\[\s*["'`]/g
            let loopMatch: RegExpExecArray | null
            const recovered: RecoveredDict[] = []
            while ((loopMatch = loopRe.exec(text))) {
              if (loopMatch.index > site) break
              try {
                const outer = loopMatch.index + loopMatch[0].indexOf('[')
                const parser = new LiteralParser(text, decls, site)
                parser.pos = outer
                parser.skip()
                const arr = parser.array()
                if (Array.isArray(arr) && arr.every((entry): boolean => Array.isArray(entry) && typeof entry[0] === 'string')) {
                  recovered.push({ name: loopMatch[1], arr: arr as ParsedEntry[], ns })
                }
              } catch {
                // Keep trying other candidate arrays; a parse failure is not fatal here.
              }
            }
            if (recovered.length) {
              const chosen = recovered[recovered.length - 1]
              let recoveredNs = chosen.ns
              if (typeof recoveredNs !== 'string') {
                const localeNs = /const\s+LOCALE_NS\s*=\s*["'`]([^"'`]+)["'`]/.exec(text)
                recoveredNs = localeNs ? localeNs[1] : undefined
              }
              if (typeof recoveredNs === 'string') {
                for (const [locale, dict] of chosen.arr) {
                  if (locale === 'en' || locale === 'zh') {
                    dicts.push({ pkg, ns: recoveredNs, locale, dict: dict as ParsedObject })
                  }
                }
                report.push(`${pkg}/${recoveredNs}: recovered loop dictionaries (${chosen.name})`)
                continue
              }
            }
            report.push(`${pkg}@${site}: ${err}`)
            continue
          }
          for (const [locale, dict] of entries as ParsedValue[][]) {
            if (typeof locale !== 'string') {
              report.push(`${pkg}/${ns}@${site}: non-string locale ${JSON.stringify(locale)}`)
              continue
            }
            if (dict === null || typeof dict !== 'object' || Array.isArray(dict)) {
              report.push(`${pkg}/${ns}@${site}: dictionary is not an object for ${locale}`)
              continue
            }
            dicts.push({ pkg, ns: ns as string, locale, dict })
          }
        }
      }
      if (!pkgHadSite) report.push(`${pkg}: NO locale.register site`)
    }
  }
} finally {
  archive.close()
}

if (seenRoots.length === 0) {
  console.error(`Could not find an upstream package root in app.asar (tried: ${UPSTREAM_ROOTS.join(', ')}).`)
  process.exit(1)
}

writeJson(extractPath('dicts-v2.json'), dicts)
const byNs = new Map<string, number>()
for (const d of dicts) {
  const key = `${d.ns}|${d.locale}`
  byNs.set(key, (byNs.get(key) || 0) + Object.keys(d.dict).length)
}
const summary: string[] = []
summary.push(`entries=${dicts.length}`)
let enTotal = 0
for (const d of dicts) if (d.locale === 'en') enTotal += Object.keys(d.dict).length
summary.push(`EN KEYS=${enTotal}`)
summary.push(`namespaces=${new Set(dicts.map((d: DictEntry): string => d.ns)).size}`)
for (const [key, value] of [...byNs].sort((a, b) => compareText(a[0], b[0]))) summary.push(`${key} = ${value}`)
summary.push('--- report ---')
summary.push(...report)
fs.writeFileSync(extractPath('summary-v2.txt'), summary.join('\n') + '\n', 'utf8')
console.log(`entries=${dicts.length} enKeys=${enTotal}`)
