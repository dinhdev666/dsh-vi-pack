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

// Repository root, resolved from this module so the checkout can live anywhere and the tools
// run from any working directory.
export const BASE: string = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

// Absolute path of a repository-relative path.
export const repoPath = (...parts: string[]): string => path.join(BASE, ...parts)

// Read and parse a UTF-8 JSON file; a parse failure surfaces its original message.
export const readJson = <T = unknown>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T

// Write a value as a UTF-8 JSON file: 2-space indentation and exactly one trailing newline.
export const writeJson = (file: string, value: unknown): void =>
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')

// The directory that holds the generated upstream snapshot consumed by every script.
export const EXTRACT_DIR = 'extract'

// Absolute path inside the generated upstream snapshot directory.
export const extractPath = (...parts: string[]): string => repoPath(EXTRACT_DIR, ...parts)

// The directory that holds the hand-written Vietnamese translation packs.
export const PACKS_DIR = 'vi-packs'

// Absolute path inside the translation packs directory.
export const packsPath = (...parts: string[]): string => repoPath(PACKS_DIR, ...parts)

// The directory that holds the hand-written Host/package overlay text.
export const META_DIR = 'vi-meta'

// Absolute path inside the overlay directory.
export const metaPath = (...parts: string[]): string => repoPath(META_DIR, ...parts)

// The namespace manifest that extract-dicts.ts / prepare-dataset.ts maintain under extract/.
export const loadManifest = (): ManifestEntry[] => readJson<ManifestEntry[]>(extractPath('manifest.json'))