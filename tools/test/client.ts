// Smoke-test the generated plugin/client.js, its package-local translation chunk, and plugin/index.js
// against a stub of the Client locale service. The artifacts are generated, so this asserts their
// shape (a classic script for the browser halves, a module for the Host half, no TypeScript left)
// before exercising the behaviour, including re-execution in one page realm and the English
// fallback when the chunk cannot be loaded.
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import vm from 'node:vm'
import { pathToFileURL } from 'node:url'
import { BUNDLE_DIR, MODULE_ID, dataChunks } from '../lib/bundle.ts'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { enPath, loadFileManifest, readJson, repoPath } from '../lib/repo.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/test/client.ts [--json]',
  description: 'Smoke-test the generated browser entry, translation chunk and Host entry.',
  flags: ['json'],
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
const JSON_OUTPUT: boolean = cli.flags.has('json')

const source: string = fs.readFileSync(repoPath(BUNDLE_DIR, 'client.js'), 'utf8')
const hostSource: string = fs.readFileSync(repoPath(BUNDLE_DIR, 'index.js'), 'utf8')
const manifest = loadFileManifest()
const expectedDictKeys = new Map<string, string[]>(
  manifest.map((m): [string, string[]] => [
    m.ns,
    Object.keys(readJson<Record<string, unknown>>(enPath(m.file))),
  ]),
)

// The translation data is a package-local chunk whose file name carries its content revision, so
// exactly one must be present and the entry must name that exact file.
const chunkNames: string[] = dataChunks()
const chunkName: string = chunkNames[0] ?? ''
const chunkSource: string = chunkNames.length === 1 ? fs.readFileSync(repoPath(BUNDLE_DIR, chunkName), 'utf8') : ''

const failed: string[] = []
const checks: { ok: boolean; message: string }[] = []
const assertOk = (condition: boolean, message: string): void => {
  checks.push({ ok: condition, message })
  if (condition) {
    if (!JSON_OUTPUT) console.log('  ok  ' + message)
  } else {
    failed.push(message)
    if (!JSON_OUTPUT) console.log('  ERR ' + message)
  }
}
const section = (name: string): void => {
  if (!JSON_OUTPUT) console.log(name)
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

section('artifact shape')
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

section('module re-execution')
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

section('chunk registration')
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
  const chunkField: unknown = (chunkRegistration as { chunk?: unknown }).chunk
  assertOk(
    chunkField === chunkName,
    `the chunk definition names ${String(chunkField)} without a ./ prefix`,
  )
  assertOk(
    source.includes('require.async(DATA_CHUNK)'),
    'client.js loads the chunk through require.async(DATA_CHUNK)',
  )
  const embedded = /factory: \(\) => JSON\.parse\(("(?:[^"\\]|\\.)*")\)/.exec(chunkSource)
  const embeddedJson: string = embedded === null ? '' : (JSON.parse(embedded[1]) as string)
  const expectedRevision: string = createHash('sha1').update(embeddedJson).digest('hex').slice(0, 12)
  assertOk(
    chunkName === `client.data.${expectedRevision}.js`,
    `the chunk file name carries the sha1 of its data (${chunkName} vs client.data.${expectedRevision}.js)`,
  )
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

section('module registration')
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

section('module face')
assertOk(Array.isArray(exports.inject) && exports.inject.includes('locale'), 'inject includes locale')
assertOk(typeof exports.apply === 'function', 'apply is a function')
assertOk(exports.LANGUAGE?.id === 'vi', 'language id is vi')
assertOk(exports.LANGUAGE?.label === 'Tiếng Việt', 'language label is Tiếng Việt')
assertOk(exports.LANGUAGE?.fallback === 'en', 'language fallback is en')

const builtNamespaces = Object.keys(data.DICTIONARIES)
await exports.apply(ctx)

section('registration effects')
assertOk(catalog.has('vi'), 'locale service received the vi language')
assertOk(catalog.get('vi')!.fallback === 'en', 'vi falls back to en')
assertOk(stub.state.active === 'vi', 'vi becomes the active locale in the stub')
assertOk(built.length === builtNamespaces.length, `registered ${built.length}/${builtNamespaces.length} namespaces`)
assertOk(new Set(built).size === built.length, 'no namespace registered twice')
assertOk(effects.length === builtNamespaces.length + 2, `created ${effects.length} effects`)
assertOk(Object.keys(exports.DICTIONARIES).length === builtNamespaces.length, 'the module face carries the loaded dictionaries')

section('package text')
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

section('host text')
const hostText = exports.HOST_TEXT
assertOk(hostText !== null && typeof hostText === 'object', 'HOST_TEXT is an object')
assertOk(
  Object.values(hostText).every((value) => typeof value === 'string' && value.trim() !== ''),
  'every host text is a non-empty string',
)
const autoHostText = "Auto authorization couldn't run for this tool call: model offline. Allow runs it without review. To fix this, choose another review model in Plugins → Auto permission mode, or switch to another permission mode."
const autoHostVietnamese = 'Ủy quyền tự động không thể chạy cho lệnh gọi công cụ này: model offline. Nếu cho phép, lệnh gọi sẽ chạy mà không cần xem xét. Để khắc phục, hãy chọn mô hình xem xét khác trong Plugin → Chế độ quyền Tự động, hoặc chuyển sang chế độ quyền khác.'
assertOk(
  locale.resolveText({ en: autoHostText }) === autoHostVietnamese,
  'a singular host template resolves to Vietnamese',
)
assertOk(
  locale.resolveText({
    en: "Auto authorization couldn't run for these 3 tool calls: model offline. Allow runs them without review. To fix this, choose another review model in Plugins → Auto permission mode, or switch to another permission mode.",
  }) ===
    'Ủy quyền tự động không thể chạy cho 3 lệnh gọi công cụ này: model offline. Nếu cho phép, các lệnh gọi sẽ chạy mà không cần xem xét. Để khắc phục, hãy chọn mô hình xem xét khác trong Plugin → Chế độ quyền Tự động, hoặc chuyển sang chế độ quyền khác.',
  'a plural host template keeps the call count',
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
  locale.resolveText({ en: 'Allow this operation on build-host in /srv/app with danger-full-access permissions: run tests' }) ===
    'Cho phép thao tác này trên build-host trong /srv/app với quyền danger-full-access: run tests',
  'a sandbox prompt names the host and directory',
)
assertOk(
  locale.resolveText({ en: 'Some other refusal reason', zh: '其他拒绝原因' }) === 'Some other refusal reason',
  'a host text the pack does not cover passes through',
)

let keyTotal = 0
const badNamespaces: string[] = []
for (const ns of built) {
  const dict = dicts.get(ns)!.get('vi')!
  const keys = Object.keys(dict)
  keyTotal += keys.length
  const expected = expectedDictKeys.get(ns)
  if (expected === undefined) badNamespaces.push(`${ns}: not in the manifest`)
  else if (keys.join('\u0000') !== expected.join('\u0000')) badNamespaces.push(`${ns}: keys differ from extract/en`)
}
const expectedKeyTotal = [...expectedDictKeys.values()].reduce((sum, keys) => sum + keys.length, 0)
assertOk(
  badNamespaces.length === 0,
  `dictionary key parity and order: ${badNamespaces.join(', ') || 'all match extract/en'}`,
)
assertOk(keyTotal === expectedKeyTotal, `total keys ${keyTotal}/${expectedKeyTotal}`)
assertOk(Object.values(exports.DICTIONARIES).every((d) => Object.values(d).every((v) => typeof v === 'string')), 'all values are strings')

section('disposal')
for (const dispose of effects) dispose()
assertOk(!catalog.has('vi'), 'language removed after disposal')
assertOk(locale.resolveText({ en: firstTitle }) === firstTitle, 'package text overlay removed after disposal')
assertOk(
  locale.resolveText({ en: autoHostText }) === autoHostText,
  'host text overlay removed after disposal',
)
assertOk(dicts.size === built.length, 'namespace maps retained, locale entries removed')

// A chunk that cannot be loaded must not take the language pack down: the entry still registers the
// language, every key falls back to English, and the failure is reported once.
section('chunk fallback')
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
assertOk(fallback.locale.resolveText({ en: autoHostText }) === autoHostText, 'text falls back to English')

section('chunk validation fallback')
const malformedPayloads: [string, unknown][] = [
  ['undefined', undefined],
  ['null', null],
  ['primitive', 42],
  ['array', []],
  ['empty object', {}],
  ['null dictionaries', { ...data, DICTIONARIES: null }],
  ['wrong dictionary value', { ...data, DICTIONARIES: { bad: { key: 1 } } }],
  ['array host text', { ...data, HOST_TEXT: [] }],
  ['wrong meta title value', { ...data, META_TITLES: { key: 1 } }],
  ['empty meta title', { ...data, META_TITLES: { key: '' } }],
  ['blank meta description', { ...data, META_DESCRIPTIONS: { key: '   ' } }],
  ['empty host text', { ...data, HOST_TEXT: { 'Denied {x}': '' } }],
]
let malformedIndex = 0
for (const [label, payload] of malformedPayloads) {
  malformedIndex++
  const invalid = createLocaleStub()
  let invalidLoaded: ModuleDefinition | undefined
  const invalidWarnings = runScript(source, 'client.js', (definition) => {
    invalidLoaded = definition
  })
  let invalidError: unknown
  try {
    await invalidLoaded!.factory(createRequire(async (): Promise<unknown> => payload)).apply(invalid.ctx)
  } catch (error) {
    invalidError = error
  }
  assertOk(invalidError === undefined, `${label}: apply resolves without throwing`)
  assertOk(invalidWarnings.length === 1, `${label}: exactly one warning is emitted`)
  assertOk(invalid.catalog.has('vi'), `${label}: language is still registered`)
  assertOk(invalid.registered.length === 0, `${label}: no dictionaries are registered`)
  assertOk(invalid.effects.length === 1, `${label}: only the language effect is created`)
  if (malformedIndex === 1) {
    assertOk(
      invalid.locale.resolveText({ en: autoHostText }) === autoHostText,
      `${label}: text falls back to English`,
    )
  }
}

section('module face protection')
const hostileRaw: Record<string, unknown> = JSON.parse(JSON.stringify(data)) as Record<string, unknown>
Object.defineProperty(hostileRaw, '__proto__', {
  value: { polluted: true },
  enumerable: true,
  configurable: true,
  writable: true,
})
hostileRaw.apply = 'not a function'
hostileRaw.inject = []
hostileRaw.LANGUAGE = { id: 'xx', label: 'Hacked', fallback: 'en' }
const hostileStub = createLocaleStub()
const hostileApi = loaded!.factory(createRequire(async (): Promise<unknown> => hostileRaw))
let hostileError: unknown
try {
  await hostileApi.apply(hostileStub.ctx)
} catch (error) {
  hostileError = error
}
assertOk(hostileError === undefined, 'a chunk with extra keys is rejected without throwing')
assertOk(typeof hostileApi.apply === 'function', 'the chunk cannot replace apply on the module face')
assertOk(
  Array.isArray(hostileApi.inject) && hostileApi.inject.join(',') === 'locale',
  'the chunk cannot replace inject on the module face',
)
assertOk(hostileApi.LANGUAGE.id === 'vi', 'the chunk cannot replace LANGUAGE on the module face')
assertOk(
  Object.keys(hostileApi.DICTIONARIES).length === 0,
  'a rejected chunk contributes no dictionaries to the module face',
)
assertOk(
  hostileApi.HOST_TEXT !== null &&
    typeof hostileApi.HOST_TEXT === 'object' &&
    Object.keys(hostileApi.HOST_TEXT).length === 0,
  'a rejected chunk contributes no overlay text to the module face',
)
const cleanApi = loaded!.factory(requireStub)
assertOk(
  Object.getPrototypeOf(hostileApi) === Object.getPrototypeOf(cleanApi),
  'the module face keeps its prototype',
)
assertOk(!('polluted' in hostileApi), 'the payload did not pollute the module face prototype chain')
assertOk(hostileStub.catalog.has('vi'), 'the language still registers for a rejected chunk')
assertOk(hostileStub.registered.length === 0, 'a rejected chunk registers no dictionaries')

section('host template resilience')
const resilient = createLocaleStub()
let resilientLoaded: ModuleDefinition | undefined
const resilientWarnings = runScript(source, 'client.js', (definition) => {
  resilientLoaded = definition
})
const resilientData: BundleData = {
  ...data,
  HOST_TEXT: {
    ...data.HOST_TEXT,
    'Denied {first} and {second}': 'Từ chối {second} rồi {first}',
    'Repeated {who} {who}': 'Lặp {who} {who}',
  },
}
let resilientError: unknown
try {
  await resilientLoaded!.factory(createRequire(async (): Promise<unknown> => resilientData)).apply(resilient.ctx)
} catch (error) {
  resilientError = error
}
assertOk(resilientError === undefined, 'one unusable host template does not fail apply')
assertOk(resilientWarnings.length === 1, 'the skipped host template is reported once')
assertOk(
  resilient.locale.resolveText({ en: 'Denied ONE and TWO' }) === 'Từ chối TWO rồi ONE',
  'a host template may reorder placeholders',
)
assertOk(
  resilient.locale.resolveText({ en: autoHostText }) === autoHostVietnamese,
  'valid host templates still work beside a skipped one',
)

section('overlay lookup')
const lookupStub = createLocaleStub()
const baseGetLocale = lookupStub.locale.getLocale
let getLocaleCalls = 0
lookupStub.locale.getLocale = () => {
  getLocaleCalls++
  return baseGetLocale.call(lookupStub.locale)
}
const lookupApi = loaded!.factory(requireStub)
await lookupApi.apply(lookupStub.ctx)
const lookupTitle = Object.keys(lookupApi.META_TITLES)[0]
getLocaleCalls = 0
assertOk(
  lookupStub.locale.resolveText({ en: 'An unknown package title' }) === 'An unknown package title',
  'unknown text still resolves to the English original',
)
assertOk(getLocaleCalls === 0, 'unknown text is resolved without querying the active locale')
assertOk(
  lookupStub.locale.resolveText({ en: lookupTitle }) === lookupApi.META_TITLES[lookupTitle],
  'known package text resolves to Vietnamese',
)
assertOk(getLocaleCalls === 1, 'a matched translation reads the active locale once')
getLocaleCalls = 0
assertOk(
  lookupStub.locale.resolveText({ en: lookupTitle, vi: 'Bản dịch sẵn' }) === 'Bản dịch sẵn',
  'a shipped vi key still wins over the overlay',
)
assertOk(getLocaleCalls === 0, 'a shipped vi key bypasses the active-locale check')

section('host template specificity')
const specificStub = createLocaleStub()
const specificData: BundleData = {
  ...data,
  HOST_TEXT: {
    ...data.HOST_TEXT,
    'Denied {who}': 'Chung {who}',
    'Denied {who} twice': 'Hai lần {who}',
  },
}
const specificApi = loaded!.factory(createRequire(async (): Promise<unknown> => specificData))
let specificError: unknown
try {
  await specificApi.apply(specificStub.ctx)
} catch (error) {
  specificError = error
}
assertOk(specificError === undefined, 'the specificity fixture applies')
assertOk(
  specificStub.locale.resolveText({ en: 'Denied ONE twice' }) === 'Hai lần ONE',
  'the more specific host template wins over a generic one',
)
assertOk(
  specificStub.locale.resolveText({ en: 'Denied ONE' }) === 'Chung ONE',
  'the generic host template still matches its own text',
)

section('overlay unsupported shape')
const unsupportedStub = createLocaleStub()
Reflect.deleteProperty(unsupportedStub.locale, 'getLocale')
Reflect.deleteProperty(unsupportedStub.locale, 'resolveText')
let unsupportedLoaded: ModuleDefinition | undefined
const unsupportedWarnings = runScript(source, 'client.js', (definition) => {
  unsupportedLoaded = definition
})
let unsupportedError: unknown
try {
  await unsupportedLoaded!.factory(requireStub).apply(unsupportedStub.ctx)
} catch (error) {
  unsupportedError = error
}
assertOk(unsupportedError === undefined, 'apply resolves when the locale service cannot host the overlay')
assertOk(unsupportedWarnings.length === 1, 'the unsupported locale service is reported once')
assertOk(unsupportedStub.catalog.has('vi'), 'the language still registers on an unsupported service')
assertOk(unsupportedStub.registered.length === builtNamespaces.length, 'dictionaries still register on an unsupported service')

section('same-service re-apply')
const reapplyStub = createLocaleStub()
const reapplyOriginal = reapplyStub.locale.resolveText
const reapplyFirst = loaded!.factory(requireStub)
await reapplyFirst.apply(reapplyStub.ctx)
const reapplyFirstEffects = reapplyStub.effects.slice()
const replacementData: BundleData = {
  DICTIONARIES: data.DICTIONARIES,
  HOST_TEXT: {},
  META_TITLES: { 'Replaced Title': 'Tiêu đề thay thế' },
  META_DESCRIPTIONS: {},
}
const reapplySecond = loaded!.factory(createRequire(async (): Promise<unknown> => replacementData))
let reapplyError: unknown
try {
  await reapplySecond.apply(reapplyStub.ctx)
} catch (error) {
  reapplyError = error
}
assertOk(reapplyError === undefined, 'applying a second instance to the same locale service does not throw')
assertOk(reapplyStub.catalog.has('vi'), 'the language stays registered after re-apply')
assertOk(
  reapplyStub.dicts.size === builtNamespaces.length &&
    [...reapplyStub.dicts.values()].every((byLocale) => byLocale.size === 1),
  'each namespace stays registered once after re-apply',
)
assertOk(
  reapplyStub.locale.resolveText({ en: 'Replaced Title' }) === 'Tiêu đề thay thế',
  'the replacement overlay serves its own data',
)
assertOk(
  reapplyStub.locale.resolveText({ en: firstTitle }) === firstTitle,
  'the superseded overlay no longer serves stale data',
)
for (const dispose of reapplyFirstEffects) dispose()
assertOk(reapplyStub.catalog.has('vi'), 'disposing the superseded instance keeps the language')
assertOk(
  reapplyStub.dicts.size === builtNamespaces.length &&
    [...reapplyStub.dicts.values()].every((byLocale) => byLocale.size === 1),
  'disposing the superseded instance keeps the dictionaries',
)
assertOk(
  reapplyStub.locale.resolveText({ en: 'Replaced Title' }) === 'Tiêu đề thay thế',
  'the replacement overlay survives the old fiber disposal',
)
const reapplySecondEffects = reapplyStub.effects.slice(reapplyFirstEffects.length)
for (const dispose of reapplySecondEffects) dispose()
assertOk(reapplyStub.locale.resolveText === reapplyOriginal, 'disposing the replacement restores the original resolveText')
assertOk(!reapplyStub.catalog.has('vi'), 'disposing the replacement removes the language')
assertOk(
  reapplyStub.locale.resolveText({ en: 'Replaced Title' }) === 'Replaced Title',
  'package text falls back to English after the replacement disposes',
)

section('overlay lifecycle')
const protoStub = createLocaleStub()
const protoMethod = protoStub.locale.resolveText
Reflect.deleteProperty(protoStub.locale, 'resolveText')
Object.setPrototypeOf(protoStub.locale, { resolveText: protoMethod })
const protoApi = loaded!.factory(requireStub)
await protoApi.apply(protoStub.ctx)
const protoTitle = Object.keys(protoApi.META_TITLES)[0]
assertOk(protoStub.locale.resolveText({ en: protoTitle }) === protoApi.META_TITLES[protoTitle], 'prototype method is overlaid')
assertOk(Object.hasOwn(protoStub.locale, 'resolveText'), 'the overlay installs an own method')
protoStub.effects[protoStub.effects.length - 1]()
assertOk(!Object.hasOwn(protoStub.locale, 'resolveText'), 'disposing removes the installed own method')
assertOk(protoStub.locale.resolveText === protoMethod, 'disposing restores the inherited prototype method')

const nestedStub = createLocaleStub()
const nestedApi = loaded!.factory(requireStub)
await nestedApi.apply(nestedStub.ctx)
const nestedTitle = Object.keys(nestedApi.META_TITLES)[0]
const firstWrapper = nestedStub.locale.resolveText
let secondCalls = 0
const secondWrapper = (text: LocalizedText): string | undefined => {
  secondCalls++
  return firstWrapper(text)
}
nestedStub.locale.resolveText = secondWrapper
nestedStub.effects[nestedStub.effects.length - 1]()
assertOk(nestedStub.locale.resolveText === secondWrapper, 'disposing does not overwrite a later wrapper')
assertOk(nestedStub.locale.resolveText({ en: nestedTitle }) === nestedTitle, 'a later wrapper delegates past a disposed overlay')
assertOk(secondCalls === 1, 'the later wrapper remains callable')
assertOk(
  nestedStub.locale.resolveText({ en: autoHostText }) === autoHostText,
  'host overlay is inactive after disposal',
)

section('concurrent instances')
let resolveA: ((value: unknown) => void) | undefined
let resolveB: ((value: unknown) => void) | undefined
const deferredA: ClientRequire = createRequire(() => new Promise<unknown>((resolve) => { resolveA = resolve }))
const deferredB: ClientRequire = createRequire(() => new Promise<unknown>((resolve) => { resolveB = resolve }))
const apiA = loaded!.factory(deferredA)
const apiB = loaded!.factory(deferredB)
const stubA = createLocaleStub()
const stubB = createLocaleStub()
const pendingA = apiA.apply(stubA.ctx)
const pendingB = apiB.apply(stubB.ctx)
const onlyA: BundleData = { ...data, DICTIONARIES: { alpha: { key: 'A' } } }
const onlyB: BundleData = { ...data, DICTIONARIES: { beta: { key: 'B' } } }
resolveA!(onlyA)
resolveB!(onlyB)
await Promise.all([pendingA, pendingB])
assertOk(stubA.registered.join(',') === 'alpha', 'instance A registers only its own dictionary')
assertOk(stubB.registered.join(',') === 'beta', 'instance B registers only its own dictionary')
assertOk(stubA.dicts.get('alpha')?.get('vi')?.key === 'A', 'instance A keeps its own data')
assertOk(stubB.dicts.get('beta')?.get('vi')?.key === 'B', 'instance B keeps its own data')
assertOk(apiA.DICTIONARIES.alpha?.key === 'A' && apiB.DICTIONARIES.beta?.key === 'B', 'module faces stay isolated')

section('disposed fiber')
let resolveDisposed: ((value: unknown) => void) | undefined
const disposedApi = loaded!.factory(createRequire(() => new Promise<unknown>((resolve) => { resolveDisposed = resolve })))
const disposedStub = createLocaleStub()
disposedStub.ctx.fiber = { uid: 1 }
const pendingDisposed = disposedApi.apply(disposedStub.ctx)
disposedStub.ctx.fiber.uid = null
resolveDisposed!(data)
await pendingDisposed
assertOk(disposedStub.catalog.has('vi'), 'a disposed load keeps the language registered in its dead scope')
assertOk(disposedStub.registered.length === 0, 'a disposed load registers no dictionaries')
assertOk(disposedStub.effects.length === 1, 'a disposed load creates only the language effect')
assertOk(
  disposedStub.locale.resolveText({ en: autoHostText }) === autoHostText,
  'a disposed load installs no overlay',
)

// The Host half is a module with one no-op export; importing it proves the artifact loads as ESM.
section('host half')
const host: { apply?: () => undefined } = await import(pathToFileURL(repoPath(BUNDLE_DIR, 'index.js')).href)
assertOk(typeof host.apply === 'function', 'index.js exports apply()')
assertOk(host.apply?.() === undefined, 'apply() returns undefined')

if (JSON_OUTPUT) {
  console.log(JSON.stringify({ tool: 'test/client', ok: failed.length === 0, checks: checks.length, failed, results: checks }, null, 2))
} else {
  console.log(failed.length ? `\nFAIL (${failed.length})` : '\nOK')
}
process.exit(failed.length ? 1 : 0)
