// Smoke-test the generated plugin/client.js and plugin/index.js against a stub of the Client locale
// service. The artifacts are generated, so this asserts their shape (a classic script for the
// browser half, a module for the Host half, no TypeScript left) before exercising the behaviour.
import fs from 'node:fs'
import vm from 'node:vm'
import { pathToFileURL } from 'node:url'
import { BUNDLE_DIR } from './lib/bundle.ts'
import { loadManifest, readJson, repoPath } from './lib/repo.ts'
import type { ManifestEntry } from './lib/repo.ts'

// Every manifest row names the English source file it was built from, while the shared
// `ManifestEntry` keeps `file` optional; the smoke test counts that file's keys per namespace.
type ManifestFileEntry = ManifestEntry & { file: string }

const source: string = fs.readFileSync(repoPath(BUNDLE_DIR, 'client.js'), 'utf8')
const hostSource: string = fs.readFileSync(repoPath(BUNDLE_DIR, 'index.js'), 'utf8')
const manifest = loadManifest() as ManifestFileEntry[]
const expectedKeys = new Map<string, number>(
  manifest.map((m): [string, number] => [
    m.ns,
    Object.keys(readJson<Record<string, unknown>>(repoPath('extract/en', m.file))).length,
  ]),
)

const registered: string[] = []
const failed: string[] = []
const assertOk = (condition: boolean, message: string): void => {
  if (condition) console.log('  ok  ' + message)
  else {
    failed.push(message)
    console.log('  ERR ' + message)
  }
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

// Minimal Client locale service: language catalog with an English built-in, namespaced dicts, effects.
const catalog = new Map<string, CatalogLanguage>([['en', { id: 'en', label: 'English', fallback: undefined }]])
const dicts = new Map<string, Map<string, NamespaceDict>>()
const effects: LocaleEffect[] = []
let active: string = 'en'
const locale: LocaleService = {
  getLocale() {
    return { active, locales: [...catalog.values()], revision: 0 }
  },
  resolveText(text) {
    if (typeof text === 'string') return text
    // Same fallback walk as the real service: vi first, then the English original.
    return text[active] ?? text.en
  },
  addLanguage(language) {
    if (!/^[A-Za-z]{2,8}$/.test(language.id)) throw new Error(`bad id ${language.id}`)
    if (typeof language.label !== 'string' || language.label.trim() === '') throw new Error('empty label')
    if (!catalog.has(language.fallback!)) throw new Error(`fallback ${language.fallback} not registered`)
    if (catalog.has(language.id)) throw new Error(`duplicate language ${language.id}`)
    catalog.set(language.id, language)
    if (active === 'en') active = language.id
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
    effects.push({ label: 'smoke test', dispose })
    return dispose
  },
}

let loaded: ModuleDefinition | undefined
const sandbox = {
  window: {
    __ModuleLoader__: {
      load(definition: ModuleDefinition): void {
        if (loaded) throw new Error('more than one load() call')
        loaded = definition
      },
    },
  },
}
vm.runInNewContext(source, sandbox, { filename: 'client.js' })

console.log('module registration')
assertOk(loaded !== undefined, 'client.js calls __ModuleLoader__.load once')
assertOk(loaded!.id === '@dinhdev666/dsh-vi-pack', `bundle id is ${loaded!.id}`)
assertOk(typeof loaded!.factory === 'function', 'factory is a function')

const exports: BundleExports = loaded!.factory((request: string): unknown => {
  throw new Error(`unexpected require(${JSON.stringify(request)})`)
})

console.log('module face')
assertOk(Array.isArray(exports.inject) && exports.inject.includes('locale'), 'inject includes locale')
assertOk(typeof exports.apply === 'function', 'apply is a function')
assertOk(exports.LANGUAGE?.id === 'vi', 'language id is vi')
assertOk(exports.LANGUAGE?.label === 'Tiếng Việt', 'language label is Tiếng Việt')
assertOk(exports.LANGUAGE?.fallback === 'en', 'language fallback is en')

const built = Object.keys(exports.DICTIONARIES)
const expectedTotal = built.reduce((sum: number, ns: string): number => sum + Object.keys(exports.DICTIONARIES[ns]).length, 0)

exports.apply(ctx)

console.log('registration effects')
assertOk(catalog.has('vi'), 'locale service received the vi language')
assertOk(catalog.get('vi')!.fallback === 'en', 'vi falls back to en')
assertOk(active === 'vi', 'vi becomes the active locale in the stub')
assertOk(registered.length === built.length, `registered ${registered.length}/${built.length} namespaces`)
assertOk(new Set(registered).size === registered.length, 'no namespace registered twice')
assertOk(effects.length === built.length + 2, `created ${effects.length} effects`)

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
active = 'en'
assertOk(locale.resolveText({ en: firstTitle }) === firstTitle, 'English locale ignores the overlay')
active = 'vi'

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
  locale.resolveText({
    en: 'Allow this operation with danger-full-access permissions: run (npm test) & exit [0] now.',
  }) ===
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
for (const ns of registered) {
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
for (const effect of effects) effect.dispose()
assertOk(!catalog.has('vi'), 'language removed after disposal')
assertOk(locale.resolveText({ en: firstTitle }) === firstTitle, 'package text overlay removed after disposal')
assertOk(
  locale.resolveText({ en: 'Auto review denied this call.' }) === 'Auto review denied this call.',
  'host text overlay removed after disposal',
)
assertOk(dicts.size === registered.length, 'namespace maps retained, locale entries removed')

// The Host half is a module with one no-op export; importing it proves the artifact loads as ESM.
console.log('host half')
const host: { apply?: () => undefined } = await import(pathToFileURL(repoPath(BUNDLE_DIR, 'index.js')).href)
assertOk(typeof host.apply === 'function', 'index.js exports apply()')
assertOk(host.apply?.() === undefined, 'apply() returns undefined')

console.log(failed.length ? `\nFAIL (${failed.length})` : '\nOK')
process.exit(failed.length ? 1 : 0)