/**
 * Browser half of the Vietnamese language pack — the source of the generated `plugin/client.js`.
 *
 * `tools/build-client.ts` compiles this file with `tsc`, prepends the translation data it reads from
 * `vi-packs/` and `vi-meta/`, and writes the result to `plugin/client.js`. The artifact is therefore
 * generated in full: never edit `plugin/client.js`, edit this file and rebuild.
 *
 * The emitted bundle must stay a CLASSIC SCRIPT: `@deepseek-ai/dsh-client-modules` serves every
 * plugin client bundle as one concatenated script, so a top-level `import` or `export` would not be
 * a module boundary — it would be a syntax error in the middle of the combined bundle. This file
 * therefore has no import at all, and the smoke test asserts the artifact has no top-level
 * `import`/`export` left.
 *
 * The bundle imports no DeepSeek Harness package: a profile-installed bundle cannot resolve
 * `@deepseek-ai/*`. The locale service arrives through the Cordis context `apply` receives, and the
 * module loader is the browser global the Client module system installs. The types this file uses
 * come from the global declarations in `src/types.d.ts`, so no import statement is needed — which is
 * exactly what keeps the compiled file a classic script.
 */

/** The Client module loader the generated bundle registers with. */
declare const window: { __ModuleLoader__: { load(definition: ModuleDefinition): void } }

/** The translation data the build prepends to the generated bundle. */
declare const BUNDLE_DATA: BundleData

const { DICTIONARIES, HOST_TEXT, META_TITLES, META_DESCRIPTIONS } = BUNDLE_DATA

/** Module id the Client module system keys this bundle by; the build checks it against the manifest. */
const MODULE_ID: string = '@dinhdev666/dsh-vi-pack'

/** Vietnamese language-pack definition; English is the fallback for missing keys. */
const LANGUAGE: Language = Object.freeze({ id: 'vi', label: 'Tiếng Việt', fallback: 'en' })

/** The services this bundle injects. */
const INJECT: string[] = ['locale']

/** One Host text template: the pattern that matches the English original and its Vietnamese wording. */
interface HostTemplate {
  pattern: RegExp
  text: string
}

/**
 * Build the matcher for one Host text template.
 *
 * The English original decides where a placeholder sits; the Vietnamese text may reorder them,
 * so the pattern only captures the values and the translation re-inserts them.
 */
function hostTextPattern(template: string): RegExp {
  const token = /\{[A-Za-z_$][\w$]*\}/
  let source = '^'
  let rest = template
  for (;;) {
    const at = rest.search(token)
    if (at < 0) {
      source += escapeHostText(rest)
      break
    }
    source += escapeHostText(rest.slice(0, at))
    const name = rest.slice(at).match(token)![0].slice(1, -1)
    const after = rest.slice(at + name.length + 2)
    source += after.length ? '(?<' + name + '>.*?)' : '(?<' + name + '>.*)'
    rest = after
  }
  return new RegExp(source + '$', 's')
}

/** Escape the literal parts of a template so they match verbatim. */
function escapeHostText(text: string): string {
  return text.replace(/[.*+?^$(){}|[\]\\]/g, '\\$&')
}

/** Host templates, matched after the exact wording misses. */
const HOST_TEXT_TEMPLATES: HostTemplate[] = Object.entries(HOST_TEXT)
  .filter(([source]) => /\{[A-Za-z_$][\w$]*\}/.test(source))
  .map(([source, text]) => ({ pattern: hostTextPattern(source), text }))

/**
 * Translate Host copy that reaches the GUI through locale.resolveText.
 *
 * Such copy is a Host-built language map with no `vi` key, so the overlay supplies the
 * Vietnamese wording instead of a dictionary.
 *
 * @param text - the Host language map
 * @returns the Vietnamese wording, or undefined when the pack does not cover it
 */
function localizeHostText(text: Record<string, string | undefined>): string | undefined {
  const english = text.en
  // The caller only reaches this after checking `text.en` is a string; the guard keeps the matcher
  // honest about the language map it accepts.
  if (typeof english !== 'string') return undefined
  if (Object.hasOwn(HOST_TEXT, english)) return HOST_TEXT[english]
  for (const template of HOST_TEXT_TEMPLATES) {
    const match = template.pattern.exec(english)
    if (!match) continue
    return template.text.replace(/\{([A-Za-z_$][\w$]*)\}/g, (whole, name) => match.groups?.[name] ?? whole)
  }
  return undefined
}

/**
 * Supply the missing `vi` key for installed-package display text.
 *
 * Package titles and descriptions are Host data built from each package's own locale files,
 * so a language pack cannot reach them through a namespace. The documented entry point for
 * that text is `locale.resolveText`; this wrapper extends it while the pack is loaded and
 * restores it on dispose. Maps that already carry `vi`, and every other language, pass through.
 */
function localizePackageText(ctx: ClientContext): () => void {
  const locale = ctx.locale
  const original = locale.resolveText
  if (typeof original !== 'function' || typeof locale.getLocale !== 'function') return () => {}
  const resolve = (text: LocalizedText): string | undefined => original.call(locale, text)
  locale.resolveText = function (text: LocalizedText): string | undefined {
    if (text === null || typeof text !== 'object' || typeof text.en !== 'string') return resolve(text)
    if (typeof text.vi === 'string' || locale.getLocale().active !== LANGUAGE.id) return resolve(text)
    if (Object.hasOwn(META_TITLES, text.en)) return META_TITLES[text.en]
    if (Object.hasOwn(META_DESCRIPTIONS, text.en)) return META_DESCRIPTIONS[text.en]
    const host = localizeHostText(text)
    if (host !== undefined) return host
    return resolve(text)
  }
  return () => {
    locale.resolveText = original
  }
}

/**
 * Assemble the module definition the Client module system loads.
 *
 * @returns the module definition, whose `apply` registers the language, every namespace dictionary
 *   and the package/Host text overlay on the locale service
 */
function createModule(): ModuleDefinition {
  /** Register the language, every namespace dictionary and the package/Host text overlay. */
  function apply(ctx: ClientContext): void {
    ctx.effect(() => ctx.locale.addLanguage(LANGUAGE), 'dsh-vi-pack: language')
    for (const ns of Object.keys(DICTIONARIES)) {
      ctx.effect(() => ctx.locale.register(ns, LANGUAGE.id, DICTIONARIES[ns]), 'dsh-vi-pack: ' + ns)
    }
    ctx.effect(() => localizePackageText(ctx), 'dsh-vi-pack: package text')
  }

  const api: BundleExports = {
    LANGUAGE,
    DICTIONARIES,
    HOST_TEXT,
    META_TITLES,
    META_DESCRIPTIONS,
    inject: INJECT,
    apply,
  }
  return { id: MODULE_ID, factory: () => api }
}

window.__ModuleLoader__.load(createModule())