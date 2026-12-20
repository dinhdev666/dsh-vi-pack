// Shared description of the shippable bundle: the directory that holds the generated artifacts,
// the hand-maintained bundle files, and the two manifests that describe it.
import fs from 'node:fs'
import { readJsonObject, repoPath } from './repo.ts'

/** One bundle manifest: the install face of the package, as `package.json` records it. */
export interface Manifest {
  name?: string
  version?: string
  description?: string
  keywords?: string[]
  type?: string
  main?: string
  exports?: Record<string, string>
  files?: string[]
  dsh?: {
    bundle?: { patch?: string }
    client?: { platform?: string; immediately?: boolean; inject?: string[] }
  }
  [key: string]: unknown
}

// The bundle directory inside the repository; the generated artifacts are written here.
export const BUNDLE_DIR = 'plugin'

// The TypeScript source of the bundle, compiled by `tsc` before the artifacts are composed.
export const SRC_DIR = 'src'

// The manifest at the repository root: the install face of a plain Git URL, because a Git install
// packages the repository root. Its exports and its bundle patch point into the bundle directory.
export const ROOT_MANIFEST = 'package.json'

// The manifest inside the bundle directory: the install face of a subdirectory spec
// (`<repository-url>#path:/plugin`), which packages this folder alone.
export const BUNDLE_MANIFEST = `${BUNDLE_DIR}/package.json`

// The module id the browser half registers with. `src/client.ts` repeats the literal because the
// compiled browser half must stay a classic script and cannot import it; the build asserts the two
// agree, and the smoke test asserts the artifacts carry it.
export const MODULE_ID = '@dinhdev666/dsh-vi-pack'

// The translation chunk is content-addressed: its file name carries the SHA-1 revision of the JSON
// it holds, so a data-only change renames it and no browser can be served a stale copy.
export const DATA_CHUNK_PATTERN = /^client\.data\.[0-9a-f]{12}\.js$/

// Sorted names of the translation chunks currently in the bundle directory.
export const dataChunks = (): string[] =>
  fs.readdirSync(repoPath(BUNDLE_DIR)).filter((name) => DATA_CHUNK_PATTERN.test(name)).sort()

// The root manifest, read from the repository.
export const readRootManifest = (): Manifest => readJsonObject<Manifest>(repoPath(ROOT_MANIFEST))

// The bundle-directory manifest, read from the repository.
export const readBundleManifest = (): Manifest => readJsonObject<Manifest>(repoPath(BUNDLE_MANIFEST))
