// Shared access to the display text a language pack overlays on Host-provided strings: the English
// snapshot and the hand-written Vietnamese translations.
//
// Two families sit side by side because both are resolved by the English wording, not by a locale
// key: package titles/descriptions (`vi-meta/packages-*.json`) and Host copy that reaches the GUI as
// an approval reason (`vi-meta/host-text.json`).
//
// The readers below also answer the coverage questions the build and the validator both ask — which
// package has no translation, which two packages share one English string but not its wording, and
// which Host template is missing or stale — so that logic lives here once instead of being repeated
// in `tools/build/client.ts` and `tools/validate/meta.ts`.
import fs from 'node:fs'
import { extractPath, metaPath, readJson } from './repo.ts'

/** One localized field of an installed package: the English wording plus its translations. */
export interface MetaTextField {
  en: string
  zh?: string
}

/** One installed package as `extract/meta.json` records it. */
export interface MetaPackage {
  name: string
  title: MetaTextField
  description?: MetaTextField
}

/** The English package snapshot extracted from the installed build. */
export interface MetaSource {
  appVersion: string
  packages: MetaPackage[]
}

/** One Host string the GUI localizes, as `extract/host-text.json` records it. */
export interface HostTextEntry {
  pkg: string
  file: string
  property: string
  template: string
  params: string[]
  computable: boolean
}

/** The English Host copy snapshot extracted from the installed build. */
export interface HostTextSource {
  entries: HostTextEntry[]
}

/** One `vi-meta/packages-<batch>.json` part file: package name → Vietnamese text. */
export type MetaPart = Record<string, { title: string; description?: string }>

/** The `vi-meta/host-text.json` overlay: English template → Vietnamese wording. */
export type HostTextPart = Record<string, string>

// English package titles/descriptions extracted from the installed build; do not hand-edit it.
export const loadMetaSource = (): MetaSource => readJson<MetaSource>(extractPath('meta.json'))

// English Host copy extracted from the installed build; do not hand-edit it.
export const loadHostTextSource = (): HostTextSource => readJson<HostTextSource>(extractPath('host-text.json'))

// Hand-written package text lives in packages-<batch>.json files only.
const PART_NAME = /^packages-[a-z0-9-]+\.json$/

// The hand-written Host copy overlay, keyed by the English template.
export const HOST_TEXT_FILE = 'host-text.json'

// Sorted names of the vi-meta part files; empty when the directory has not been created yet.
export const listMetaParts = (): string[] => {
  const dir = metaPath()
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((file) => PART_NAME.test(file)).sort() : []
}

// Parse one vi-meta part file by name.
export const readMetaPart = (file: string): MetaPart => readJson<MetaPart>(metaPath(file))

// The Host copy overlay, or an empty object when it has not been written yet.
export const readHostTextPart = (): HostTextPart => {
  const file = metaPath(HOST_TEXT_FILE)
  return fs.existsSync(file) ? readJson<HostTextPart>(file) : {}
}

/** One package entry read from a part file, together with the file it came from. */
export interface MetaPartEntry {
  file: string
  entry: MetaPart[string]
}

/** A problem found while reading the `vi-meta/packages-*.json` part files. */
export type MetaProblem =
  | { kind: 'invalid-json'; file: string; message: string }
  | { kind: 'not-an-object'; file: string }
  | { kind: 'duplicate'; name: string; first: string; second: string }
  | { kind: 'unknown-field'; name: string; field: string }
  | { kind: 'entry-not-an-object'; name: string }
  | { kind: 'unknown-package'; file: string; name: string }

/** The part files, the packages they translate, and the problems found while reading them. */
export interface MetaReadResult {
  files: string[]
  entries: Map<string, MetaPartEntry>
  problems: MetaProblem[]
}

/**
 * Read every `vi-meta/packages-*.json` part file.
 *
 * The first entry for a package wins and a later one is reported as a duplicate, so a package is
 * never translated twice. Entries that name a package the snapshot does not know, or whose shape is
 * not an object, are reported and skipped. Callers format the problems themselves, because the build
 * and the validator word them differently.
 */
export const readMetaTranslations = (byName: Map<string, MetaPackage>): MetaReadResult => {
  const files = listMetaParts()
  const entries = new Map<string, MetaPartEntry>()
  const problems: MetaProblem[] = []
  for (const file of files) {
    let data: MetaPart | null
    try {
      data = readMetaPart(file)
    } catch (e) {
      problems.push({ kind: 'invalid-json', file, message: (e as Error).message })
      continue
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) {
      problems.push({ kind: 'not-an-object', file })
      continue
    }
    for (const [name, entry] of Object.entries(data) as [string, MetaPart[string] | null][]) {
      const first = entries.get(name)
      if (first) {
        problems.push({ kind: 'duplicate', name, first: first.file, second: file })
        continue
      }
      if (!byName.has(name)) {
        problems.push({ kind: 'unknown-package', file, name })
        continue
      }
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        problems.push({ kind: 'entry-not-an-object', name })
        continue
      }
      for (const key of Object.keys(entry)) {
        if (key !== 'title' && key !== 'description') problems.push({ kind: 'unknown-field', name, field: key })
      }
      entries.set(name, { file, entry })
    }
  }
  return { files, entries, problems }
}

/** Two packages that share one English string but received different Vietnamese wording. */
export interface MetaTextConflict {
  role: 'title' | 'description'
  english: string
  kept: string
  other: string
  pkg: string
}

/** The Vietnamese text the overlay will serve, keyed by the English original. */
export interface MetaCoverage {
  titles: Map<string, string>
  descriptions: Map<string, string>
  missingTitles: MetaPackage[]
  missingDescriptions: MetaPackage[]
  conflicts: MetaTextConflict[]
}

/**
 * Resolve the package overlay: English wording → Vietnamese text.
 *
 * A shipped package without a translation is a gap, and two packages that share one English string
 * must share its wording, because the browser overlay looks translations up by that string. Both
 * facts are returned as data so the build can fail on them and the validator can report them.
 */
export const metaCoverage = (packages: MetaPackage[], entries: Map<string, MetaPartEntry>): MetaCoverage => {
  const titles = new Map<string, string>()
  const descriptions = new Map<string, string>()
  const missingTitles: MetaPackage[] = []
  const missingDescriptions: MetaPackage[] = []
  const conflicts: MetaTextConflict[] = []
  for (const pkg of packages) {
    const translation: Partial<MetaPart[string]> = entries.get(pkg.name)?.entry ?? {}
    if (pkg.title) {
      const value = translation.title
      if (typeof value !== 'string' || value.trim() === '') missingTitles.push(pkg)
      else if (titles.has(pkg.title.en) && titles.get(pkg.title.en) !== value) {
        conflicts.push({ role: 'title', english: pkg.title.en, kept: titles.get(pkg.title.en)!, other: value, pkg: pkg.name })
      } else titles.set(pkg.title.en, value)
    }
    if (pkg.description) {
      const value = translation.description
      if (typeof value !== 'string' || value.trim() === '') missingDescriptions.push(pkg)
      else if (descriptions.has(pkg.description.en) && descriptions.get(pkg.description.en) !== value) {
        conflicts.push({
          role: 'description',
          english: pkg.description.en,
          kept: descriptions.get(pkg.description.en)!,
          other: value,
          pkg: pkg.name,
        })
      } else descriptions.set(pkg.description.en, value)
    }
  }
  return { titles, descriptions, missingTitles, missingDescriptions, conflicts }
}

/** The Host copy overlay resolved against the English snapshot. */
export interface HostTextCoverage {
  source: HostTextEntry[]
  part: HostTextPart
  computable: HostTextEntry[]
  missing: string[]
  stale: string[]
}

/**
 * Resolve the Host copy overlay.
 *
 * A source template without a non-empty translation is a gap; a translation without a source
 * template is stale. Templates the Host computes at runtime cannot be translated and are reported
 * separately so the callers can warn about them instead of failing.
 */
export const hostTextCoverage = (): HostTextCoverage => {
  const source = loadHostTextSource().entries ?? []
  const part = readHostTextPart()
  const computable: HostTextEntry[] = []
  const missing: string[] = []
  for (const entry of source) {
    if (entry.computable) {
      computable.push(entry)
      continue
    }
    const translation = part[entry.template]
    if (typeof translation !== 'string' || translation.trim() === '') missing.push(entry.template)
  }
  const stale = Object.keys(part).filter((key) => !source.some((entry) => entry.template === key))
  return { source, part, computable, missing, stale }
}