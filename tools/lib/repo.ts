// Shared repository root and JSON file helpers for the scripts in tools/.
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

/** One namespace row of the generated manifest under `extract/manifest.json`. */
interface ManifestEntry {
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
 * Every generated row has one, while `ManifestEntry` keeps `file` optional for the raw manifest
 * shape; consumers that read a pack per namespace narrow the type with this alias instead of
 * repeating the intersection.
 */
export type ManifestFileEntry = ManifestEntry & { file: string }

// Repository root, resolved from this module so the checkout can live anywhere and the tools
// run from any working directory.
const BASE: string = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// Absolute path of a repository-relative path.
export const repoPath = (...parts: string[]): string => path.join(BASE, ...parts)

// Read and parse a UTF-8 JSON file; a parse failure surfaces its original message.
export const readJson = <T = unknown>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T

// Whether a parsed JSON value is an object map: not null, not an array.
export const isJsonObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

// Parse JSON and require an object at the top level, naming the source in every failure.
export const parseJsonObject = <T = Record<string, unknown>>(
  text: string,
  label: string,
): T => {
  let value: unknown
  try {
    value = JSON.parse(text)
  } catch (error) {
    throw new Error(`${label}: invalid JSON (${(error as Error).message})`)
  }
  if (!isJsonObject(value)) throw new Error(`${label}: top level must be a JSON object`)
  return value as T
}

// Read a JSON file whose top level must be an object; errors include the path.
export const readJsonObject = <T = Record<string, unknown>>(file: string): T => {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    throw new Error(`${file}: cannot read file (${(error as Error).message})`)
  }
  return parseJsonObject<T>(text, file)
}

// Write a value as a UTF-8 JSON file atomically: 2-space indentation and exactly one trailing newline.
export const writeJson = (file: string, value: unknown): void =>
  writeFileAtomic(file, JSON.stringify(value, null, 2) + '\n')

// Replace a file atomically through a sibling temporary file and rename, cleaning up on failure.
export const writeFileAtomic = (file: string, data: string): void => {
  const temp = `${file}.${process.pid}.${Date.now()}.${Math.random().toString(16).slice(2)}.tmp`
  try {
    fs.writeFileSync(temp, data, 'utf8')
    fs.renameSync(temp, file)
  } catch (error) {
    try {
      fs.unlinkSync(temp)
    } catch {
      // The temporary file may not have been created or may already have been renamed.
    }
    throw error
  }
}

// Deterministic code-unit ordering, independent of the host locale or ICU data.
export const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0)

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

// The namespace manifest that tools/extract/dataset.ts maintains under extract/.
const loadManifest = (): ManifestEntry[] => readJson<ManifestEntry[]>(extractPath('manifest.json'))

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
 * `tools/validate/vi.ts` and both audits accept `[namespace ...]` and treat `chat.json` as `chat`;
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

// Requested namespace names that the manifest does not know, in argument order.
export const unknownNamespaces = (
  manifest: ManifestFileEntry[],
  only: string[] = namespaceArgs(),
): string[] => {
  const known = new Set(manifest.map((row) => row.ns))
  return only.filter((ns) => !known.has(ns))
}

// Absolute path of one namespace's English source dictionary under extract/en/.
export const enPath = (file: string): string => extractPath('en', file)
