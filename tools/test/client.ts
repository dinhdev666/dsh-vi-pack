// Smoke-test the generated plugin/client.js, its package-local translation chunk, and plugin/index.js
// against a stub of the Client locale service. The artifacts are generated, so this asserts their
// shape (a classic script for the browser halves, a module for the Host half, no TypeScript left)
// before exercising the behaviour, including re-execution in one page realm and the English
// fallback when the chunk cannot be loaded.
import fs from 'node:fs'
import vm from 'node:vm'
import { pathToFileURL } from 'node:url'
import { BUNDLE_DIR, MODULE_ID, dataChunks } from '../lib/bundle.ts'
import { enPath, loadFileManifest, readJson, repoPath } from '../lib/repo.ts'

const source: string = fs.readFileSync(repoPath(BUNDLE_DIR, 'client.js'), 'utf8')
const hostSource: string = fs.readFileSync(repoPath(BUNDLE_DIR, 'index.js'), 'utf8')
const manifest = loadFileManifest()
const expectedKeys = new Map<string, number>(
  manifest.map((m): [string, number] => [
    m.ns,
    Object.keys(readJson<Record<string, unknown>>(enPath(m.file))).length,
  ]),
)

// The translation data is a package-local chunk whose file name carries its content revision, so
// exactly one must be present and the entry must name that exact file.
const chunkNames: string[] = dataChunks()
const chunkName: string = chunkNames[0] ?? ''
const chunkSource: string = chunkNames.length === 1 ? fs.readFileSync(repoPath(BUNDLE_DIR, chunkName), 'utf8') : ''

const failed: string[] = []
const assertOk = (condition: boolean, message: string): void => {
  if (condition) console.log('  ok  ' + message)
  else {
    failed.push(message)
    console.log('  ERR ' + message)
  }
}

/** Minimal Client locale service: language catalog with an English built-in, namespaced dicts, effects. */
function createLocaleStub(): {
  locale: LocaleService
  ctx: ClientContext
  catalog: Map<string, CatalogLanguage>
  dicts: Map<string, Map<string, NamespaceDict>>
  registered: string[]
  effects: (() => void)[]
  state: { active: string }
} {
  const catalog = new Map<string, CatalogLanguage>([['en', { id: 'en', label: 'English', fallback: undefined }]])
  const dicts = new Map<string, Map<string, NamespaceDict>>()
  const registered: string[] = []
  const effects: (() => void)[] = []
  const state = { active: 'en' }
  const locale: LocaleService = {
    getLocale() {
      return { active: state.active, locales: [...catalog.values()], revision: 0 }
    },
    resolveText(text) {
      if (typeof text === 'string') return text
      // Same fallback walk as the real service: vi first, then the English original.
      return text[state.active] ?? text.en
    },
    addLanguage(language) {
      if (!/^[A-Za-z]{2,8}$/.test(language.id)) throw new Error(`bad id ${language.id}`)
      if (typeof language.label !== 'string' || language.label.trim() === '') throw new Error('empty label')
      if (!catalog.has(language.fallback!)) throw new Error(`fallback ${language.fallback} not registered`)
      if (catalog.has(language.id)) throw new Error(`duplicate language ${language.id}`)
      catalog.set(language.id, language)
      if (state.active === 'en') state.active = language.id
      return () => catalog.delete(language.id)
    },
    register(ns, id, dict) {
      if (!/^[A-Za-z]{2,8}$/.test(id)) throw new Error(`bad locale ${id}`)
      if (!dicts.has(ns)) dicts.set(ns, new Map())
      const byLocale = dicts.get(ns)!
      if (byLocale.has(id)) throw new Error(`duplicate ${ns}/${id}`)
      byLocale.set(id, dict)
      registered.push(ns)
      return () => byLocale.delete(id)
    },
  }
  const ctx: ClientContext = {
    locale,
    effect(fn) {
      const dispose = fn()
      effects.push(dispose)
      return dispose
    },
  }
  return { locale, ctx, catalog, dicts, registered, effects, state }
}

/** Run one classic-script artifact in a fresh context, collecting `console.warn` calls. */
function runScript(code: string, filename: string, load: (definition: ModuleDefinition) => void): unknown[][] {
  const warnings: unknown[][] = []
  const sandbox = {
    window: { __ModuleLoader__: { load } },
    console: { warn: (...args: unknown[]) => warnings.push(args) },
  }
  vm.runInNewContext(code, sandbox, { filename })
  return warnings
}

console.log('artifact shape')
// `@deepseek-ai/dsh-client-modules` concatenates every plugin client bundle into one classic
// script, so a top-level `import`/`export` in the browser half would be a syntax error there.
assertOk(!/^\s*(?:import|export)\s/m.test(source), 'client.js is a classic script (no top-level import/export)')
// The Host Loader imports the bundle entry directly, so the Host half must stay a module.
assertOk(/^\s*export\s/m.test(hostSource), 'index.js is a module (has a top-level export)')
// Neither artifact may still carry TypeScript: the sources are compiled, not stripped at runtime.
assertOk(!/^\s*(?:interface|type)\s+[A-Za-z_$]/m.test(source), 'client.js carries no TypeScript declarations')
assertOk(!/^\s*(?:interface|type)\s+[A-Za-z_$]/m.test(hostSource), 'index.js carries no TypeScript declarations')
assertOk(!/:\s*(?:string|number|boolean|void|unknown)\b/.test(source), 'client.js carries no type annotations')
assertOk(chunkNames.length === 1, `exactly one translation chunk (${chunkNames.join(', ') || 'none'})`)
assertOk(chunkSource !== '' && !/^\s*(?:import|export)\s/m.test(chunkSource), 'the chunk is a classic script')
assertOk(
  source.includes(`const DATA_CHUNK = ${JSON.stringify('./' + chunkName)};`),
  `client.js names the chunk ${chunkName}`,
)

console.log('module re-execution')
// HMR and an uninstall/reinstall in an open page execute the entry again in the same page realm.
// Its declarations must stay private to that execution, and every run must register a new factory.
const reloaded: ModuleDefinition[] = []
const reloadContext = vm.createContext({
  window: { __ModuleLoader__: { load: (definition: ModuleDefinition) => reloaded.push(definition) } },
  console: { warn: () => {} },
})
let firstRunError: unknown
let secondRunError: unknown
try {
  vm.runInContext(source, reloadContext, { filename: 'client.js' })
} catch (error) {
  firstRunError = error
}
try {
  vm.runInContext(source, reloadContext, { filename: 'client.js' })
} catch (error) {
  secondRunError = error
}
const leakedDeclarations: string[] = vm.runInContext(
  "['DATA_CHUNK', 'MODULE_ID', 'HOST_TEXT'].filter((name) => eval('typeof ' + name) !== 'undefined')",
  reloadContext,
)
assertOk(firstRunError === undefined, 'client.js executes in a page realm')
assertOk(
  secondRunError === undefined,
  'client.js re-executes without redeclaring page globals' +
    (secondRunError instanceof Error ? ` (${secondRunError.name}: ${secondRunError.message})` : ''),
)
assertOk(reloaded.length === 2, `each client.js execution registers a factory (${reloaded.length})`)
assertOk(leakedDeclarations.length === 0, 'client.js leaves no module declarations in page scope')

/** A module-table require whose synchronous call refuses every request. */
const createRequire = (load: (request: string) => Promise<unknown>): ClientRequire =>
  Object.assign(
    (request: string): unknown => {
      throw new Error(`unexpected require(${JSON.stringify(request)})`)
    },
    { async: load },
  )

/** The chunk factory itself never calls require; a call is a build-time drift the test must catch. */
const rejectRequire: ClientRequire = createRequire(async (request: string): Promise<unknown> => {
  throw new Error(`unexpected chunk request ${JSON.stringify(request)}`)
})

console.log('chunk registration')
let chunkRegistration: ModuleDefinition | undefined
if (chunkSource !== '') {
  const warnings = runScript(chunkSource, chunkName, (definition) => {
    if (chunkRegistration) throw new Error('more than one load() call')
    chunkRegistration = definition
  })
  assertOk(chunkRegistration !== undefined, 'the chunk calls __ModuleLoader__.load once')
  assertOk(chunkRegistration!.id === MODULE_ID, `chunk id is ${chunkRegistration!.id}`)
  assertOk(typeof chunkRegistration!.factory === 'function', 'chunk factory is a function')
  assertOk(warnings.length === 0, 'the chunk registers without warnings')
}
const data: BundleData = chunkRegistration?.factory(rejectRequire) ?? {
  DICTIONARIES: {},
  HOST_TEXT: {},
  META_TITLES: {},
  META_DESCRIPTIONS: {},
}

const stub = createLocaleStub()
const { locale, ctx, catalog, dicts, registered: built, effects } = stub

let loaded: ModuleDefinition | undefined
const warnings = runScript(source, 'client.js', (definition) => {
  if (loaded) throw new Error('more than one load() call')
  loaded = definition
})

console.log('module registration')
assertOk(loaded !== undefined, 'client.js calls __ModuleLoader__.load once')
assertOk(loaded!.id === MODULE_ID, `bundle id is ${loaded!.id}`)
assertOk(typeof loaded!.factory === 'function', 'factory is a function')
assertOk(warnings.length === 0, 'client.js registers without warnings')

// The module table hands the factory a require whose `async` operation loads the package-local
// chunk; anything else is a build-time drift the smoke test must catch.
const requireStub: ClientRequire = createRequire(async (request: string): Promise<unknown> => {
  if (request !== './' + chunkName) throw new Error(`unexpected chunk request ${JSON.stringify(request)}`)
  return data
})

const exports: BundleExports = loaded!.factory(requireStub)

console.log('module face')
assertOk(Array.isArray(exports.inject) && exports.inject.includes('locale'), 'inject includes locale')
assertOk(typeof exports.apply === 'function', 'apply is a function')
assertOk(exports.LANGUAGE?.id === 'vi', 'language id is vi')
assertOk(exports.LANGUAGE?.label === 'Tiếng Việt', 'language label is Tiếng Việt')
assertOk(exports.LANGUAGE?.fallback === 'en', 'language fallback is en')

const builtNamespaces = Object.keys(data.DICTIONARIES)
const expectedTotal = builtNamespaces.reduce((sum: number, ns: string): number => sum + Object.keys(data.DICTIONARIES[ns]).length, 0)

await exports.apply(ctx)

console.log('registration effects')
assertOk(catalog.has('vi'), 'locale service received the vi language')
assertOk(catalog.get('vi')!.fallback === 'en', 'vi falls back to en')
assertOk(stub.state.active === 'vi', 'vi becomes the active locale in the stub')
assertOk(built.length === builtNamespaces.length, `registered ${built.length}/${builtNamespaces.length} namespaces`)
assertOk(new Set(built).size === built.length, 'no namespace registered twice')
assertOk(effects.length === builtNamespaces.length + 2, `created ${effects.length} effects`)
assertOk(Object.keys(exports.DICTIONARIES).length === builtNamespaces.length, 'the module face carries the loaded dictionaries')

console.log('package text')
const metaTitles = exports.META_TITLES
const metaDescriptions = exports.META_DESCRIPTIONS
assertOk(metaTitles !== null && typeof metaTitles === 'object', 'META_TITLES is an object')
assertOk(Object.keys(metaTitles).length > 0, `${Object.keys(metaTitles).length} package titles`)
assertOk(Object.keys(metaDescriptions).length > 0, `${Object.keys(metaDescriptions).length} descriptions`)
assertOk(
  Object.values(metaTitles).every((value) => typeof value === 'string' && value.trim() !== ''),
  'every title is a non-empty string',
)
const firstTitle = Object.keys(metaTitles)[0]
assertOk(locale.resolveText({ en: firstTitle, zh: '中文' }) === metaTitles[firstTitle], `title ${firstTitle} resolves to Vietnamese`)
const firstDescription = Object.keys(metaDescriptions)[0]
assertOk(
  locale.resolveText({ en: firstDescription, zh: '中文' }) === metaDescriptions[firstDescription],
  'description resolves to Vietnamese',
)
assertOk(locale.resolveText({ en: 'An unknown package title' }) === 'An unknown package title', 'unknown map text passes through')
assertOk(locale.resolveText('plain string') === 'plain string', 'plain strings stay verbatim')
assertOk(locale.resolveText({ en: firstTitle, vi: 'Bản dịch sẵn' }) === 'Bản dịch sẵn', 'a shipped vi key wins over the overlay')
stub.state.active = 'en'
assertOk(locale.resolveText({ en: firstTitle }) === firstTitle, 'English locale ignores the overlay')
stub.state.active = 'vi'

console.log('host text')
const hostText = exports.HOST_TEXT
assertOk(hostText !== null && typeof hostText === 'object', 'HOST_TEXT is an object')
assertOk(
  Object.values(hostText).every((value) => typeof value === 'string' && value.trim() !== ''),
  'every host text is a non-empty string',
)
assertOk(
  locale.resolveText({ en: 'Auto review denied this call.' }) === 'Tự động xem xét đã từ chối lệnh gọi này.',
  'an exact host text resolves to Vietnamese',
)
assertOk(
  locale.resolveText({ en: 'Auto review denied this call: the file looks stale' }) ===
    'Tự động xem xét đã từ chối lệnh gọi này: the file looks stale',
  'a host template keeps the reason wording',
)
assertOk(
  locale.resolveText({ en: 'Allow this operation with danger-full-access permissions: run (npm test) & exit [0] now.' }) ===
    'Cho phép thao tác này với quyền danger-full-access: run (npm test) & exit [0] now.',
  'a sandbox prompt survives permission mode and justification',
)
assertOk(
  locale.resolveText({ en: 'Allow this operation with workspace-write permissions: A\nB' }) ===
    'Cho phép thao tác này với quyền workspace-write: A\nB',
  'a sandbox prompt keeps newlines in the justification',
)
assertOk(
  locale.resolveText({ en: 'Some other refusal reason', zh: '其他拒绝原因' }) === 'Some other refusal reason',
  'a host text the pack does not cover passes through',
)

let keyTotal = 0
const badNamespaces: string[] = []
for (const ns of built) {
  const dict = dicts.get(ns)!.get('vi')!
  const expected = expectedKeys.get(ns)
  keyTotal += Object.keys(dict).length
  if (expected !== undefined && Object.keys(dict).length !== expected) {
    badNamespaces.push(`${ns}: ${Object.keys(dict).length}/${expected}`)
  }
}
assertOk(badNamespaces.length === 0, `namespace key counts: ${badNamespaces.join(', ') || 'all match'}`)
assertOk(keyTotal === expectedTotal, `total keys ${keyTotal}`)
assertOk(Object.values(exports.DICTIONARIES).every((d) => Object.values(d).every((v) => typeof v === 'string')), 'all values are strings')

console.log('disposal')
for (const dispose of effects) dispose()
assertOk(!catalog.has('vi'), 'language removed after disposal')
assertOk(locale.resolveText({ en: firstTitle }) === firstTitle, 'package text overlay removed after disposal')
assertOk(
  locale.resolveText({ en: 'Auto review denied this call.' }) === 'Auto review denied this call.',
  'host text overlay removed after disposal',
)
assertOk(dicts.size === built.length, 'namespace maps retained, locale entries removed')

// A chunk that cannot be loaded must not take the language pack down: the entry still registers the
// language, every key falls back to English, and the failure is reported once.
console.log('chunk fallback')
const fallback = createLocaleStub()
let fallbackLoaded: ModuleDefinition | undefined
const fallbackWarnings = runScript(source, 'client.js', (definition) => {
  fallbackLoaded = definition
})
const failingRequire: ClientRequire = createRequire(async (request: string): Promise<unknown> => {
  throw new Error(`chunk ${request} is unavailable`)
})
let fallbackError: unknown
try {
  await fallbackLoaded!.factory(failingRequire).apply(fallback.ctx)
} catch (error) {
  fallbackError = error
}
assertOk(fallbackError === undefined, 'apply resolves when the chunk is unavailable')
assertOk(fallback.catalog.has('vi'), 'the language is still registered')
assertOk(fallback.registered.length === 0, 'no dictionary is registered without the chunk')
assertOk(fallback.effects.length === 1, 'only the language effect is created')
assertOk(fallbackWarnings.length === 1, 'the failure is reported once')
assertOk(fallback.locale.resolveText({ en: 'Auto review denied this call.' }) === 'Auto review denied this call.', 'text falls back to English')

// The Host half is a module with one no-op export; importing it proves the artifact loads as ESM.
console.log('host half')
const host: { apply?: () => undefined } = await import(pathToFileURL(repoPath(BUNDLE_DIR, 'index.js')).href)
assertOk(typeof host.apply === 'function', 'index.js exports apply()')
assertOk(host.apply?.() === undefined, 'apply() returns undefined')

console.log(failed.length ? `\nFAIL (${failed.length})` : '\nOK')
process.exit(failed.length ? 1 : 0)
