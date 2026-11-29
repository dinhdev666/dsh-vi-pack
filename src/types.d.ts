// Shared types for the Vietnamese language bundle.
//
// This is a GLOBAL declaration file: it has no top-level `import` or `export`, so every interface
// below is visible to both halves of the bundle and to the tools without an import statement. That
// matters because `src/client.ts` must compile to a CLASSIC SCRIPT (no top-level `import`/`export`),
// and a type-only import would still make TypeScript mark the file as a module and emit `export {}`.
//
// The declarations describe the slice of the DeepSeek Harness Client locale service the bundle talks
// to. They are types only: nothing here reaches the generated artifacts.

/** One language of the Client locale catalog, as `locale.addLanguage` records it. */
interface CatalogLanguage {
  id: string
  label: string
  fallback: string | undefined
}

/** The text `locale.resolveText` accepts: a plain string or a language map. */
type LocalizedText = string | Record<string, string | undefined>

/** One namespaced dictionary the bundle registers. */
type NamespaceDict = Record<string, string>

/** The part of the Client locale service the bundle talks to. */
interface LocaleService {
  getLocale(): { active: string; locales: CatalogLanguage[]; revision: number }
  resolveText(text: LocalizedText): string | undefined
  addLanguage(language: CatalogLanguage): () => void
  register(ns: string, id: string, dict: NamespaceDict): () => void
}

/** The context the bundle's `apply` receives. */
interface ClientContext {
  locale: LocaleService
  effect(fn: () => () => void, label: string): () => void
  /** Cordis fiber identity; `uid` is `null` once the owning fiber has been disposed. */
  fiber?: { uid: number | null }
}

/** The language-pack definition the bundle registers. */
interface Language {
  id: string
  label: string
  fallback: string
}

/** The translation data `tools/build/client.ts` prepends to the browser half. */
interface BundleData {
  DICTIONARIES: Record<string, NamespaceDict>
  HOST_TEXT: Record<string, string>
  META_TITLES: Record<string, string>
  META_DESCRIPTIONS: Record<string, string>
}

/** The exports the Client module system hands back to the Host. */
interface BundleExports extends BundleData {
  LANGUAGE: Language
  inject: string[]
  apply: (ctx: ClientContext) => void | Promise<void>
}

/**
 * The module-table require a bundle factory receives.
 *
 * The synchronous call resolves a registered module; `async` loads one package-local chunk
 * (`./client.<name>.js`) that the build wrote beside the bundle entry.
 */
interface ClientRequire {
  (request: string): unknown
  async(request: string): Promise<unknown>
}

/** The module definition the generated bundle hands to `window.__ModuleLoader__.load`. */
interface ModuleDefinition {
  id: string
  factory: (require: ClientRequire) => BundleExports
}

/** One effect the bundle created, with the label it was created under. */
interface LocaleEffect {
  label: string
  dispose: () => void
}