// Shared repository root and JSON file helpers for the scripts in tools/.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** One namespace row of the generated manifest under `extract/manifest.json`. */
export interface ManifestEntry {
  ns: string
  pkg?: string
  file?: string
  keys?: number
  maxLength?: number
  longestKey?: string
  multiLineKeys?: number
  placeholderKeys?: number
}

/**
 * A manifest row that carries the English source file name.
 *
 * Every generated row has one, while `ManifestEntry` keeps `file` optional because the extraction
 * scripts build rows before they know the name; the consumers that read a pack per namespace narrow
 * the type with this alias instead of repeating the intersection.
 */
export type ManifestFileEntry = ManifestEntry & { file: string }

// Repository root, resolved from this module so the checkout can live anywhere and the tools
// run from any working directory.
const BASE: string = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// Absolute path of a repository-relative path.
export const repoPath = (...parts: string[]): string => path.join(BASE, ...parts)

// Read and parse a UTF-8 JSON file; a parse failure surfaces its original message.
export const readJson = <T = unknown>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T

// Write a value as a UTF-8 JSON file: 2-space indentation and exactly one trailing newline.
export const writeJson = (file: string, value: unknown): void =>
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')

// The directory that holds the generated upstream snapshot consumed by every script.
const EXTRACT_DIR = 'extract'

// Absolute path inside the generated upstream snapshot directory.
export const extractPath = (...parts: string[]): string => repoPath(EXTRACT_DIR, ...parts)

// The directory that holds the hand-written Vietnamese translation packs.
const PACKS_DIR = 'vi-packs'

// Absolute path inside the translation packs directory.
export const packsPath = (...parts: string[]): string => repoPath(PACKS_DIR, ...parts)

// The directory that holds the hand-written Host/package overlay text.
const META_DIR = 'vi-meta'

// Absolute path inside the overlay directory.
export const metaPath = (...parts: string[]): string => repoPath(META_DIR, ...parts)

// The namespace manifest that tools/extract/dicts.ts / tools/extract/dataset.ts maintain under extract/.
export const loadManifest = (): ManifestEntry[] => readJson<ManifestEntry[]>(extractPath('manifest.json'))

/**
 * The manifest narrowed to the rows that carry their English source file name.
 *
 * Every generated row has one, so the consumers that read a pack per namespace use this instead of
 * casting the manifest or asserting `file` at each use site.
 */
export const loadFileManifest = (): ManifestFileEntry[] => loadManifest() as ManifestFileEntry[]

/**
 * Namespace names given on the command line, with a trailing `.json` removed.
 *
 * The validators and the audits all accept `[namespace ...]` and all treat `chat.json` as `chat`;
 * an empty result means "every namespace in the manifest".
 */
export const namespaceArgs = (argv: string[] = process.argv.slice(2)): string[] =>
  argv.map((arg) => arg.replace(/\.json$/, ''))

/**
 * The manifest rows the command line selects, or every row when it names none.
 *
 * The audits share this selection; `tools/validate/vi.ts` keeps its own form because it also has to
 * report a namespace the manifest does not know, which needs a row that does not exist yet.
 */
export const selectNamespaces = (
  manifest: ManifestFileEntry[],
  only: string[] = namespaceArgs(),
): ManifestFileEntry[] => (only.length ? manifest.filter((row) => only.includes(row.ns)) : manifest)

// Absolute path of one namespace's English source dictionary under extract/en/.
export const enPath = (file: string): string => extractPath('en', file)