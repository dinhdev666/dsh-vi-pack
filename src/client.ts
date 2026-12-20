/**
 * Browser half of the Vietnamese language pack — the source of the generated `plugin/client.js`.
 *
 * `tools/build/client.ts` compiles this file with `tsc`, wraps it in a private function scope with
 * the name of the translation chunk it reads from `vi-packs/` and `vi-meta/`, and writes the result
 * to `plugin/client.js`. The artifact is therefore generated in full: never edit
 * `plugin/client.js`, edit this file and rebuild.
 *
 * The emitted bundle must stay a CLASSIC SCRIPT: `@deepseek-ai/dsh-client-modules` serves every
 * plugin client bundle as one concatenated script, so a top-level `import` or `export` would not be
 * a module boundary — it would be a syntax error in the middle of the combined bundle. Nor may its
 * declarations reach the page's global lexical scope: the Client module system executes a changed
 * entry again after HMR or an uninstall/reinstall, and redeclaring a global `const` in the same
 * page realm is a `SyntaxError`. This file therefore has no import at all, the build wraps the
 * entry in a private scope, and the smoke test asserts both a clean re-execution and no leftover
 * top-level `import`/`export`.
 *
 * The translation data is NOT in this file. The build writes it to a package-local chunk beside the
 * entry (`client.data.<revision>.js`, the name this file receives as `DATA_CHUNK`) and this half
 * loads it through the module table's asynchronous chunk operation before it registers anything.
 * That keeps the entry small, lets the browser cache the data by its content revision, and leaves
 * the pack usable when the chunk cannot be fetched: the language is still registered, every key
 * falls back to English, and the failure is reported once on the console.
 *
 * The bundle imports no DeepSeek Harness package: a profile-installed bundle cannot resolve
 * `@deepseek-ai/*`. The locale service arrives through the Cordis context `apply` receives, and the
 * module loader is the browser global the Client module system installs. The types this file uses
 * come from the global declarations in `src/types.d.ts`, so no import statement is needed — which is
 * exactly what keeps the compiled file a classic script.
 */

/** The Client module loader the generated bundle registers with. */
declare const window: { __ModuleLoader__: { load(definition: ModuleDefinition): void } }

/** Package-local chunk the build writes beside the entry, as a `./client.<name>.js` specifier. */
declare const DATA_CHUNK: string

const MODULE_ID: string = '@dinhdev666/dsh-vi-pack'

/** Vietnamese language-pack definition; English is the fallback for missing keys. */
const LANGUAGE: Language = Object.freeze({ id: 'vi', label: 'Tiếng Việt', fallback: 'en' })

/** The services this bundle injects. */
const INJECT: string[] = ['locale']

/** One `{name}` interpolation placeholder in Host copy. */
const HOST_PLACEHOLDER = /\{[A-Za-z_$][\w$]*\}/

/** One Host text template: the pattern that matches the English original and its Vietnamese wording. */
interface HostTemplate {
  pattern: RegExp
  text: string
}

/** Translation data and compiled matchers owned by one plugin instance. */
interface RuntimeState {
  dictionaries: Record<string, NamespaceDict>
  hostText: Record<string, string>
  metaTitles: Record<string, string>
  metaDescriptions: Record<string, string>
  hostTemplates: HostTemplate[]
}

/** Log a pack warning; used once per chunk failure and once per unusable Host template. */
function warn(message: string, error?: unknown): void {
  if (error === undefined) console.warn(message)
  else console.warn(message, error)
}

/** Whether a loaded value is a plain object map. */
function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

/** Whether a loaded value is an object whose own values are all strings. */
function isStringMap(value: unknown): value is Record<string, string> {
  return isRecord(value) && Object.values(value).every((entry) => typeof entry === 'string')
}

/** Validate the chunk payload before touching any locale effect or API field. */
function validateBundleData(value: unknown): BundleData | undefined {
  if (!isRecord(value)) return undefined
  const dictionaries = value.DICTIONARIES
  if (!isRecord(dictionaries) || !Object.values(dictionaries).every(isStringMap)) return undefined
  if (!isStringMap(value.HOST_TEXT)) return undefined
  if (!isStringMap(value.META_TITLES)) return undefined
  if (!isStringMap(value.META_DESCRIPTIONS)) return undefined
  return value as unknown as BundleData
}

/**
 * Load the translation chunk through the module table.
 *
 * A missing, unregistered, malformed or failing chunk is not fatal: the pack then registers only
 * the language and every key resolves through the English fallback. Exactly one warning is logged.
 *
 * @param require - the module-table require the factory received
 * @returns the translation data, or undefined when the chunk could not be loaded or validated
 */
async function loadBundleData(require: ClientRequire): Promise<BundleData | undefined> {
  let raw: unknown
  try {
    raw = await require.async(DATA_CHUNK)
  } catch (error) {
    warn(`dsh-vi-pack: could not load ${DATA_CHUNK}; falling back to English`, error)
    return undefined
  }
  const data = validateBundleData(raw)
  if (data === undefined) {
    warn(`dsh-vi-pack: invalid or missing data in ${DATA_CHUNK}; falling back to English`)
  }
  return data
}

/**
 * Build the matcher for one Host text template.
 *
 * The English original decides where a placeholder sits; the Vietnamese text may reorder them,
 * so the pattern only captures the values and the translation re-inserts them.
 */
function hostTextPattern(template: string): RegExp {
  let source = '^'
  let rest = template
  for (;;) {
    const token = HOST_PLACEHOLDER.exec(rest)
    if (token === null) {
      source += escapeHostText(rest)
      break
    }
    const at = token.index
    source += escapeHostText(rest.slice(0, at))
    const name = token[0].slice(1, -1)
    const after = rest.slice(at + token[0].length)
    source += after.length ? '(?<' + name + '>.*?)' : '(?<' + name + '>.*)'
    rest = after
  }
  return new RegExp(source + '$', 's')
}

/** Escape the literal parts of a template so they match verbatim. */
function escapeHostText(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

/**
 * Compile the Host text templates from the loaded data.
 *
 * One unusable template (for example one that repeats a placeholder name) must not take the other
 * dictionaries and templates down with it, so each pattern is compiled in its own guard.
 *
 * @returns one matcher per template that carries a placeholder and compiles cleanly
 */
function buildHostTextTemplates(hostText: Record<string, string>): HostTemplate[] {
  const templates: HostTemplate[] = []
  for (const [source, text] of Object.entries(hostText)) {
    if (!HOST_PLACEHOLDER.test(source)) continue
    try {
      templates.push({ pattern: hostTextPattern(source), text })
    } catch (error) {
      warn(`dsh-vi-pack: skipping unusable host text template ${JSON.stringify(source)}`, error)
    }
  }
  return templates
}

/**
 * Translate Host copy that reaches the GUI through locale.resolveText.
 *
 * Such copy is a Host-built language map with no `vi` key, so the overlay supplies the
 * Vietnamese wording instead of a dictionary.
 *
 * @param text - the Host language map
 * @returns the Vietnamese wording, or undefined when the pack does not cover it
 */
function localizeHostText(state: RuntimeState, text: Record<string, string | undefined>): string | undefined {
  const english = text.en
  // The caller only reaches this after checking `text.en` is a string; the guard keeps the matcher
  // honest about the language map it accepts.
  if (typeof english !== 'string') return undefined
  if (Object.hasOwn(state.hostText, english)) return state.hostText[english]
  for (const template of state.hostTemplates) {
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
 *
 * Restoration is cooperative: if another plugin wraps resolveText after this one, disposing this
 * pack leaves that wrapper in place and only marks this layer inactive. If resolveText originally
 * came from the service prototype, the own property installed here is deleted on disposal.
 */
function localizePackageText(ctx: ClientContext, state: RuntimeState): () => void {
  const locale = ctx.locale
  const original = locale.resolveText
  if (typeof original !== 'function' || typeof locale.getLocale !== 'function') return () => {}
  const hadOwn = Object.hasOwn(locale, 'resolveText')
  let disposed = false
  const resolve = (text: LocalizedText): string | undefined => original.call(locale, text)
  const installed = function (text: LocalizedText): string | undefined {
    if (disposed) return resolve(text)
    if (text === null || typeof text !== 'object' || typeof text.en !== 'string') return resolve(text)
    if (typeof text.vi === 'string' || locale.getLocale().active !== LANGUAGE.id) return resolve(text)
    if (Object.hasOwn(state.metaTitles, text.en)) return state.metaTitles[text.en]
    if (Object.hasOwn(state.metaDescriptions, text.en)) return state.metaDescriptions[text.en]
    const host = localizeHostText(state, text)
    if (host !== undefined) return host
    return resolve(text)
  }
  locale.resolveText = installed
  return () => {
    if (disposed) return
    disposed = true
    if (locale.resolveText !== installed) return
    if (hadOwn) locale.resolveText = original
    else Reflect.deleteProperty(locale, 'resolveText')
  }
}

/**
 * Assemble the module definition the Client module system loads.
 *
 * Each factory call owns its state, so two materializations or reloads cannot overwrite each other.
 *
 * @returns the module definition, whose `apply` loads the translation chunk and registers the
 *   language, every namespace dictionary and the package/Host text overlay on the locale service
 */
function createModule(): ModuleDefinition {
  return {
    id: MODULE_ID,
    factory: (require: ClientRequire): BundleExports => {
      const api: BundleExports = {
        LANGUAGE,
        DICTIONARIES: {},
        HOST_TEXT: {},
        META_TITLES: {},
        META_DESCRIPTIONS: {},
        inject: INJECT,
        apply,
      }

      /** Register the language, then the dictionaries and the overlay once the chunk has arrived. */
      async function apply(ctx: ClientContext): Promise<void> {
        ctx.effect(() => ctx.locale.addLanguage(LANGUAGE), 'dsh-vi-pack: language')
        const data = await loadBundleData(require)
        // The fiber may have been disposed while the chunk was in flight; registering then would
        // attach effects to a dead scope.
        if (data === undefined || ctx.fiber?.uid === null) return
        const state: RuntimeState = {
          dictionaries: data.DICTIONARIES,
          hostText: data.HOST_TEXT,
          metaTitles: data.META_TITLES,
          metaDescriptions: data.META_DESCRIPTIONS,
          hostTemplates: buildHostTextTemplates(data.HOST_TEXT),
        }
        for (const ns of Object.keys(state.dictionaries)) {
          ctx.effect(() => ctx.locale.register(ns, LANGUAGE.id, state.dictionaries[ns]), 'dsh-vi-pack: ' + ns)
        }
        ctx.effect(() => localizePackageText(ctx, state), 'dsh-vi-pack: package text')
        Object.assign(api, data)
      }

      return api
    },
  }
}

window.__ModuleLoader__.load(createModule())
