// Extract zh/en locale dictionaries from installed DSH client bundles.
// Runs under plain Node now that the shared app.asar reader is used; set --asar or DSH_APP_ASAR when
// DSH lives somewhere other than the default install paths. The parser/scanner live in
// tools/lib/js-literal.ts so they can be unit-tested and shared with the other extractors.
import fs from 'node:fs'
import path from 'node:path'
import { listArchiveFiles, openUpstreamArchive, UPSTREAM_ROOTS } from '../lib/asar.ts'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { collectDeclarations, findCallSites, LiteralParser, readCallArgs } from '../lib/js-literal.ts'
import type { ArgRange, Decl, ParsedEntry, ParsedObject, ParsedValue } from '../lib/js-literal.ts'
import { compareText, extractPath, writeFileAtomic, writeJson } from '../lib/repo.ts'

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
}

const DEFINITION: CliDefinition = {
  usage: 'node tools/extract/dicts.ts [--asar <path>] [--out <dir>] [--dry-run]',
  description: 'Extract zh/en dictionaries from installed DSH client bundles.',
  flags: ['dry-run'],
  options: ['asar', 'out'],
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
const report: string[] = []
const dicts: DictEntry[] = []
const archive = openUpstreamArchive(cli.options.get('asar'))
const seenRoots: string[] = []
const seenPackages = new Set<string>()
const noSite = new Map<string, string>()

/** Whether an identifier appears as a whole word in one source range. */
function mentionsIdentifier(text: string, id: string): boolean {
  let at = text.indexOf(id)
  while (at >= 0) {
    const before = at === 0 ? '' : text[at - 1]
    const after = text[at + id.length] ?? ''
    if (!/[A-Za-z0-9_$]/.test(before) && !/[A-Za-z0-9_$]/.test(after)) return true
    at = text.indexOf(id, at + 1)
  }
  return false
}

/** Resolve one string declaration visible before a call site. */
function resolveStringIdentifier(text: string, decls: Decl[], site: number, id: string): string | undefined {
  const candidates = decls.filter((decl) => decl.id === id && decl.start < site).reverse()
  for (const decl of candidates) {
    try {
      const parser = new LiteralParser(text, decls, site)
      parser.pos = decl.valueStart
      const value = parser.value()
      if (typeof value === 'string') return value
    } catch {
      // Try the next declaration of the same name.
    }
  }
  return undefined
}

/** Arrays of [locale, dictionary] pairs declared before a register call. */
function recoverDictionaries(text: string, decls: Decl[], site: number): RecoveredDict[] {
  const recovered: RecoveredDict[] = []
  for (const decl of decls) {
    if (decl.start >= site) continue
    let pos = decl.valueStart
    while (pos < text.length && /\s/.test(text[pos])) pos++
    if (text[pos] !== '[') continue
    try {
      const parser = new LiteralParser(text, decls, site)
      parser.pos = decl.valueStart
      parser.skip()
      const arr = parser.array()
      if (
        Array.isArray(arr) &&
        arr.length > 0 &&
        arr.every((entry): boolean => Array.isArray(entry) && typeof entry[0] === 'string')
      ) {
        recovered.push({ name: decl.id, arr: arr as ParsedEntry[] })
      }
    } catch {
      // A parse failure is not fatal here; another candidate may still resolve.
    }
  }
  return recovered
}

try {
  // Prefer the generated dsh tree, matching the layout used for the committed snapshot; fall back
  // to the other upstream root when a build only ships that one. A package is only marked seen once
  // a register site is found, so a stub copy in one root cannot hide the real copy in the other.
  for (const root of [...UPSTREAM_ROOTS].reverse()) {
    const rootNode = archive.nodeAt(root)
    if (!rootNode?.files) continue
    seenRoots.push(root)
    for (const pkg of Object.keys(rootNode.files).sort(compareText)) {
      if (seenPackages.has(pkg)) continue
      const libNode = rootNode.files[pkg]?.files?.lib
      if (!libNode?.files) {
        if (!noSite.has(pkg)) noSite.set(pkg, 'NO locale.register site')
        continue
      }
      const prefix = `${root}/${pkg}/lib/`
      const files = listArchiveFiles(archive, `${root}/${pkg}/lib`).filter((archiveFile) => {
        if (!archiveFile.endsWith('.js')) return false
        const base = archiveFile.slice(archiveFile.lastIndexOf('/') + 1)
        return /^client(\.|$)/.test(base)
      })
      if (!files.length) {
        if (!noSite.has(pkg)) noSite.set(pkg, 'NO client*.js bundle under lib (unsupported layout?)')
        continue
      }
      let pkgHadSite = false
      for (const archiveFile of files) {
        const name = archiveFile.slice(prefix.length)
        const text = archive.readFile(archiveFile)
        if (typeof text !== 'string') continue
        const decls = collectDeclarations(text)
        const sites = findCallSites(text, 'locale.register')
        if (!sites.length) continue
        pkgHadSite = true
        for (const { start: site, openParen } of sites) {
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
          let nsError: string | undefined
          const tryNs = (): ParsedValue | undefined => {
            try {
              return parse(args[0])
            } catch (error) {
              nsError = (error as Error).message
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
              if (!args[1]) throw new Error('missing dictionary argument')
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
            if (typeof ns !== 'string') {
              throw new Error(nsError ? `ns: ${nsError}` : `ns not a string: ${JSON.stringify(ns)}`)
            }
          } catch (error) {
            err = (error as Error).message
          }
          if (err) {
            // Loop form: dictionaries declared as [[locale, dict], ...] before the call.
            const recovered = recoverDictionaries(text, decls, site)
            if (recovered.length) {
              const callText = text.slice(args[0].start, args[args.length - 1].end)
              const referenced = recovered.filter((candidate) => mentionsIdentifier(callText, candidate.name))
              if (recovered.length > 1) {
                report.push(`${pkg}@${site}: ${recovered.length} loop dictionary candidates (${recovered.map((candidate) => candidate.name).join(', ')})`)
              }
              const chosen =
                referenced.length === 1
                  ? referenced[0]
                  : referenced.length
                    ? referenced[referenced.length - 1]
                    : recovered[recovered.length - 1]
              let recoveredNs: ParsedValue | undefined = ns
              if (typeof recoveredNs !== 'string') {
                const firstArg = text.slice(args[0].start, args[0].end).trim()
                if (/^[A-Za-z_$][\w$]*$/.test(firstArg)) {
                  recoveredNs = resolveStringIdentifier(text, decls, site, firstArg)
                }
                if (typeof recoveredNs !== 'string') {
                  recoveredNs = resolveStringIdentifier(text, decls, site, 'LOCALE_NS')
                }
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
      if (pkgHadSite) {
        seenPackages.add(pkg)
        noSite.delete(pkg)
      } else if (!noSite.has(pkg)) {
        noSite.set(pkg, 'NO locale.register site')
      }
    }
  }
} finally {
  archive.close()
}

if (seenRoots.length === 0) {
  console.error(`Could not find an upstream package root in app.asar (tried: ${UPSTREAM_ROOTS.join(', ')}).`)
  process.exit(1)
}
for (const pkg of [...noSite.keys()].sort(compareText)) {
  if (!seenPackages.has(pkg)) report.push(`${pkg}: ${noSite.get(pkg)}`)
}
if (dicts.length === 0) {
  console.error('dicts: extraction produced no dictionaries; refusing to overwrite extract/dicts-v2.json')
  process.exit(1)
}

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
if (!dryRun) {
  fs.mkdirSync(outDir, { recursive: true })
  writeJson(path.join(outDir, 'dicts-v2.json'), dicts)
  writeFileAtomic(path.join(outDir, 'summary-v2.txt'), summary.join('\n') + '\n')
}
console.log(`entries=${dicts.length} enKeys=${enTotal}${dryRun ? ' (dry-run)' : ''}`)
