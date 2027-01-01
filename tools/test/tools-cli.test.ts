import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { hasNoLetters, isTokenOnly } from '../lib/text.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const COPY_ENTRIES = ['tools', 'src', 'extract', 'vi-packs', 'vi-meta', 'plugin', 'package.json', 'package-lock.json', 'tsconfig.json', 'tsconfig.build.json', 'translation-variants.json']

interface RunResult {
  status: number | null
  stdout: string
  stderr: string
}

function run(cwd: string, script: string, args: string[] = []): RunResult {
  const result = spawnSync(process.execPath, [path.join(cwd, script), ...args], { cwd, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

function makeFixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-cli-'))
  for (const entry of COPY_ENTRIES) {
    const source = path.join(ROOT, entry)
    if (!fs.existsSync(source)) continue
    fs.cpSync(source, path.join(dir, entry), { recursive: true })
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  return dir
}

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T
const writeJson = (file: string, value: unknown): void => {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

test('commands expose --help, reject unknown flags and support --json', () => {
  for (const script of [
    'tools/validate/vi.ts',
    'tools/validate/meta.ts',
    'tools/validate/manifest.ts',
    'tools/validate/json.ts',
    'tools/validate/docs.ts',
    'tools/validate/commits.ts',
    'tools/audit/vi.ts',
    'tools/audit/consistency.ts',
    'tools/build/client.ts',
    'tools/test/client.ts',
    'tools/extract/dicts.ts',
    'tools/extract/dataset.ts',
    'tools/extract/packages.ts',
    'tools/extract/host-text.ts',
    'tools/check/upstream.ts',
    'tools/report/coverage.ts',
    'tools/release/bump.ts',
  ]) {
    const help = run(ROOT, script, ['--help'])
    assert.equal(help.status, 0, `${script} --help`)
    assert.match(help.stdout, /Usage:/)
  }
  const unknown = run(ROOT, 'tools/validate/vi.ts', ['--not-a-flag'])
  assert.equal(unknown.status, 2)
  assert.match(unknown.stderr, /unknown option/)
  for (const script of [
    'tools/validate/vi.ts',
    'tools/validate/meta.ts',
    'tools/validate/manifest.ts',
    'tools/validate/json.ts',
    'tools/validate/docs.ts',
    'tools/validate/commits.ts',
    'tools/audit/vi.ts',
    'tools/audit/consistency.ts',
    'tools/report/coverage.ts',
    'tools/release/bump.ts',
  ]) {
    const rejected = run(ROOT, script, ['--not-a-flag'])
    assert.equal(rejected.status, 2, `${script} unknown flag`)
    assert.match(rejected.stderr, /unknown option/, script)
  }
  const json = run(ROOT, 'tools/validate/vi.ts', ['--json', 'chat'])
  assert.equal(json.status, 0)
  const parsed = JSON.parse(json.stdout) as { ok: boolean; errors: string[] }
  assert.equal(parsed.ok, true)
  assert.deepEqual(parsed.errors, [])
})

test('audits reject unknown namespace names instead of silently succeeding', () => {
  for (const script of ['tools/audit/vi.ts', 'tools/audit/consistency.ts']) {
    const result = run(ROOT, script, ['chatt'])
    assert.equal(result.status, 1, script)
    assert.match(result.stderr, /unknown namespace: chatt/)
  }
})

test('strict audits pass with the committed corpus', () => {
  const vi = run(ROOT, 'tools/audit/vi.ts', ['--strict', '--json'])
  assert.equal(vi.status, 0)
  const parsed = JSON.parse(vi.stdout) as { blocking: number; findings: { english: string[]; glossary: string[]; spacing: string[] } }
  assert.equal(parsed.blocking, 0)
  assert.deepEqual(parsed.findings.english, [])
  const consistency = run(ROOT, 'tools/audit/consistency.ts', ['--strict', '--json'])
  assert.equal(consistency.status, 0)
  assert.deepEqual((JSON.parse(consistency.stdout) as { groups: unknown[] }).groups, [])
})

test('validate/vi reports malformed top-level JSON without a stack trace', () => {
  const dir = makeFixture()
  try {
    fs.writeFileSync(path.join(dir, 'vi-packs/chat.json'), 'null\n', 'utf8')
    const result = run(dir, 'tools/validate/vi.ts', ['chat'])
    assert.equal(result.status, 1)
    assert.match(result.stdout, /top level must be a JSON object/)
    assert.doesNotMatch(result.stdout + result.stderr, /TypeError|at Object\.keys/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('build refuses invalid Host placeholders and leaves artifacts untouched', () => {
  const dir = makeFixture()
  try {
    const hostFile = path.join(dir, 'vi-meta/host-text.json')
    const host = JSON.parse(fs.readFileSync(hostFile, 'utf8')) as Record<string, string>
    host['Allow this operation with {mode} permissions: {justification}'] = 'Cho phép thao tác này với quyền {mode}: {reason}'
    fs.writeFileSync(hostFile, JSON.stringify(host, null, 2) + '\n', 'utf8')
    const before = fs.readFileSync(path.join(dir, 'plugin/client.js'), 'utf8')
    const chunkBefore = fs.readdirSync(path.join(dir, 'plugin')).filter((name) => name.startsWith('client.data.'))
    const result = run(dir, 'tools/build/client.ts')
    assert.equal(result.status, 1)
    assert.match(result.stderr, /placeholders differ/)
    assert.equal(fs.readFileSync(path.join(dir, 'plugin/client.js'), 'utf8'), before)
    assert.deepEqual(fs.readdirSync(path.join(dir, 'plugin')).filter((name) => name.startsWith('client.data.')), chunkBefore)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('manifest validator enforces documented dsh.client and keywords equality and survives missing patch', () => {
  const dir = makeFixture()
  try {
    const file = path.join(dir, 'plugin/package.json')
    const manifest = JSON.parse(fs.readFileSync(file, 'utf8')) as { dsh: { client: { immediately: boolean } }; keywords: string[] }
    manifest.dsh.client.immediately = false
    fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
    const drift = run(dir, 'tools/validate/manifest.ts')
    assert.equal(drift.status, 1)
    assert.match(drift.stderr, /dsh\.client/)
    manifest.dsh.client.immediately = true
    manifest.keywords = manifest.keywords.filter((word) => word !== 'vietnamese')
    fs.writeFileSync(file, JSON.stringify(manifest, null, 2) + '\n', 'utf8')
    const keywordDrift = run(dir, 'tools/validate/manifest.ts')
    assert.equal(keywordDrift.status, 1)
    assert.match(keywordDrift.stderr, /keywords/)
    fs.unlinkSync(path.join(dir, 'plugin/cordis.patch.yml'))
    const missing = run(dir, 'tools/validate/manifest.ts')
    assert.equal(missing.status, 1)
    assert.match(missing.stderr, /cordis\.patch\.yml is missing/)
    assert.doesNotMatch(missing.stderr, /Error: ENOENT/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('manifest validator rejects null or primitive top-level manifests', () => {
  const dir = makeFixture()
  try {
    const pluginFile = path.join(dir, 'plugin/package.json')
    const pluginOriginal = fs.readFileSync(pluginFile, 'utf8')
    for (const text of ['null\n', '[]\n', '"x"\n', '42\n']) {
      fs.writeFileSync(pluginFile, text, 'utf8')
      const result = run(dir, 'tools/validate/manifest.ts', ['--json'])
      assert.equal(result.status, 1)
      const parsed = JSON.parse(result.stdout) as { ok: boolean; problems: string[] }
      assert.equal(parsed.ok, false)
      assert(parsed.problems.some((line) => /top level must be a JSON object/.test(line)))
    }
    fs.writeFileSync(pluginFile, pluginOriginal, 'utf8')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('audit/vi scans vi-meta for leftover English and strict mode fails on it', () => {
  const dir = makeFixture()
  try {
    const file = path.join(dir, 'vi-meta/packages-01.json')
    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, { title: string; description?: string }>
    const first = Object.keys(data)[0]
    data[first].title = 'The quick brown fox jumps over the lazy dog'
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8')
    const result = run(dir, 'tools/audit/vi.ts', ['--strict', '--json'])
    assert.equal(result.status, 1)
    const parsed = JSON.parse(result.stdout) as { findings: { english: string[] } }
    assert(parsed.findings.english.some((line) => line.startsWith('vi-meta/')))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('validate/json reports duplicate keys and formatting drift', () => {
  const dir = makeFixture()
  try {
    const file = path.join(dir, 'vi-packs/chat.json')
    const text = fs.readFileSync(file, 'utf8')
    fs.writeFileSync(file, text.replace('{\n', '{\n  "dup": "x",\n  "dup": "y",\n'), 'utf8')
    const result = run(dir, 'tools/validate/json.ts', ['--json'])
    assert.equal(result.status, 1)
    const parsed = JSON.parse(result.stdout) as { problems: string[] }
    assert(parsed.problems.some((line) => /not canonical/.test(line)))
    assert(parsed.problems.some((line) => /duplicate key "dup"/.test(line)))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('validate/vi reports placeholder, CJK, identical-English, missing and extra key failures', () => {
  const dir = makeFixture()
  try {
    const enFile = path.join(dir, 'extract/en/chat.json')
    const viFile = path.join(dir, 'vi-packs/chat.json')
    const en = readJson<Record<string, string>>(enFile)
    const vi = readJson<Record<string, string>>(viFile)
    const keys = Object.keys(en)
    const placeholderName = keys.find((key) => /\{\{?[\w.]+\}?\}/.test(en[key]))
    const cjkKey = keys.find((key) => key !== placeholderName && /[A-Za-z]/.test(en[key]) && en[key].length > 3)
    const identicalKey = keys.find(
      (key) =>
        key !== placeholderName &&
        key !== cjkKey &&
        en[key].trim() !== '' &&
        !isTokenOnly(en[key]) &&
        !hasNoLetters(en[key]),
    )
    assert(placeholderName && cjkKey && identicalKey, 'chat fixture needs sample keys')
    vi[placeholderName] = 'Sai placeholder {khac}'
    vi[cjkKey] = 'Giá trị 中文'
    vi[identicalKey] = en[identicalKey]
    en['badge.title'] = 'Enable automatic updates'
    vi['badge.title'] = 'Enable automatic updates'
    const removedKey = keys.find((key) => key !== placeholderName && key !== cjkKey && key !== identicalKey)!
    delete vi[removedKey]
    vi['extra.key'] = 'Giá trị thừa'
    writeJson(enFile, en)
    writeJson(viFile, vi)
    const result = run(dir, 'tools/validate/vi.ts', ['--json', 'chat'])
    assert.equal(result.status, 1)
    const parsed = JSON.parse(result.stdout) as { ok: boolean; errors: string[] }
    assert.equal(parsed.ok, false)
    assert(parsed.errors.some((line) => line.includes(`${placeholderName}: placeholders en=`)))
    assert(parsed.errors.some((line) => line.includes(`${cjkKey}: contains CJK characters`)))
    assert(parsed.errors.some((line) => line.includes(`${identicalKey}: identical to English`)))
    assert(parsed.errors.some((line) => line.includes('chat/badge.title: identical to English')))
    assert(parsed.errors.some((line) => line.includes(`missing key ${removedKey}`)))
    assert(parsed.errors.some((line) => line.includes('extra key extra.key')))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

interface MetaSourceShape {
  packages: { name: string; title?: { en: string }; description?: { en: string } }[]
}

function metaParts(dir: string): { file: string; data: Record<string, { title?: string; description?: unknown }> }[] {
  const metaDir = path.join(dir, 'vi-meta')
  return fs
    .readdirSync(metaDir)
    .filter((name) => /^packages-.+\.json$/.test(name))
    .sort()
    .map((file) => ({ file, data: readJson(path.join(metaDir, file)) }))
}

test('validate/meta reports coverage gaps, title conflicts and wrong-type fields', () => {
  const dir = makeFixture()
  try {
    const metaFile = path.join(dir, 'extract/meta.json')
    const source = readJson<MetaSourceShape>(metaFile)
    const parts = metaParts(dir)
    const entryFor = (name: string) => parts.find((part) => Object.hasOwn(part.data, name))
    const target = source.packages.find(
      (pkg) =>
        pkg.title &&
        pkg.description &&
        typeof entryFor(pkg.name)?.data[pkg.name].title === 'string' &&
        typeof entryFor(pkg.name)?.data[pkg.name].description === 'string',
    )!
    assert(target, 'fixture needs a fully translated package')
    delete entryFor(target.name)!.data[target.name].title
    delete entryFor(target.name)!.data[target.name].description

    const byTitle = new Map<string, string[]>()
    for (const pkg of source.packages) {
      if (!pkg.title) continue
      if (!byTitle.has(pkg.title.en)) byTitle.set(pkg.title.en, [])
      byTitle.get(pkg.title.en)!.push(pkg.name)
    }
    const shared = [...byTitle.values()].find(
      (names) =>
        names.length > 1 &&
        names.every((name) => name !== target.name && typeof entryFor(name)?.data[name].title === 'string'),
    )!
    assert(shared, 'fixture needs two packages sharing one English title')
    entryFor(shared[1])!.data[shared[1]].title = 'Tiêu đề khác biệt hẳn'

    const wrongType = source.packages.find(
      (pkg) =>
        !pkg.description &&
        pkg.title &&
        pkg.name !== target.name &&
        !shared.includes(pkg.name) &&
        entryFor(pkg.name) !== undefined,
    )!
    assert(wrongType, 'fixture needs a package without a source description')
    entryFor(wrongType.name)!.data[wrongType.name].description = 42

    for (const part of parts) writeJson(path.join(dir, 'vi-meta', part.file), part.data)
    const result = run(dir, 'tools/validate/meta.ts', ['--json'])
    assert.equal(result.status, 1)
    const parsed = JSON.parse(result.stdout) as { ok: boolean; problems: string[] }
    assert.equal(parsed.ok, false)
    assert(parsed.problems.some((line) => line.includes(`${target.name}: no title translation`)))
    assert(parsed.problems.some((line) => line.includes(`${target.name}: no description translation`)))
    assert(parsed.problems.some((line) => /^title ".*" has two translations/.test(line)))
    assert(parsed.problems.some((line) => line.includes(`${wrongType.name}: description must be a non-empty string`)))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('validate/meta reports stale Host translations, computable templates, collisions and English descriptions', () => {
  const dir = makeFixture()
  try {
    const hostFile = path.join(dir, 'vi-meta/host-text.json')
    const host = readJson<Record<string, string>>(hostFile)
    host['Stale template'] = 'Mẫu cũ'
    host['Computed {value}'] = 'Tính toán {value}'
    writeJson(hostFile, host)
    const hostSourceFile = path.join(dir, 'extract/host-text.json')
    const hostSource = readJson<{ entries: unknown[] }>(hostSourceFile)
    hostSource.entries.push({
      pkg: 'test-pkg',
      file: 'index.js',
      property: 'displayReason',
      template: 'Computed {value}',
      params: ['value'],
      computable: true,
    })
    writeJson(hostSourceFile, hostSource)

    const metaFile = path.join(dir, 'extract/meta.json')
    const source = readJson<MetaSourceShape>(metaFile)
    const parts = metaParts(dir)
    const entryFor = (name: string) => parts.find((part) => Object.hasOwn(part.data, name))
    const titleOwner = source.packages.find(
      (pkg) => pkg.title && typeof entryFor(pkg.name)?.data[pkg.name].title === 'string',
    )!
    const descriptionOwner = source.packages.find(
      (pkg) =>
        pkg.name !== titleOwner.name &&
        pkg.description &&
        typeof entryFor(pkg.name)?.data[pkg.name].description === 'string',
    )!
    const englishDescriptionOwner = source.packages.find(
      (pkg) =>
        pkg.name !== titleOwner.name &&
        pkg.name !== descriptionOwner.name &&
        pkg.description &&
        typeof entryFor(pkg.name)?.data[pkg.name].description === 'string',
    )!
    assert(titleOwner && descriptionOwner && englishDescriptionOwner)
    const titleTranslation = entryFor(titleOwner.name)!.data[titleOwner.name].title as string
    const descriptionTranslation = entryFor(descriptionOwner.name)!.data[descriptionOwner.name].description as string
    descriptionOwner.description!.en = titleOwner.title!.en
    entryFor(descriptionOwner.name)!.data[descriptionOwner.name].description =
      descriptionTranslation === titleTranslation ? 'Mô tả khác biệt' : descriptionTranslation
    entryFor(englishDescriptionOwner.name)!.data[englishDescriptionOwner.name].description =
      englishDescriptionOwner.description!.en
    writeJson(metaFile, source)
    for (const part of parts) writeJson(path.join(dir, 'vi-meta', part.file), part.data)

    const result = run(dir, 'tools/validate/meta.ts', ['--json'])
    assert.equal(result.status, 1)
    const parsed = JSON.parse(result.stdout) as { ok: boolean; problems: string[]; warnings: string[] }
    assert.equal(parsed.ok, false)
    assert(parsed.problems.some((line) => line.includes('host text: "Stale template" is not in extract/host-text.json')))
    assert(parsed.problems.some((line) => line.includes('host text: "Computed {value}" is not in extract/host-text.json')))
    assert(parsed.problems.some((line) => /^title\/description ".*" has two translations/.test(line)))
    assert(
      parsed.warnings.some((line) =>
        line.includes(`${englishDescriptionOwner.name}: description is still the English text`),
      ),
    )
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('manifest validator reports missing plugin directory and chunk/patch/main drift', () => {
  const dir = makeFixture()
  try {
    const missingDir = makeFixture()
    try {
      fs.rmSync(path.join(missingDir, 'plugin'), { recursive: true, force: true })
      const result = run(missingDir, 'tools/validate/manifest.ts', ['--json'])
      assert.equal(result.status, 1)
      const parsed = JSON.parse(result.stdout) as { ok: boolean; problems: string[] }
      assert.equal(parsed.ok, false)
      assert(parsed.problems.some((line) => line.includes('plugin/package.json')))
      assert.doesNotMatch(result.stderr, /ENOENT|at Object\./)
    } finally {
      fs.rmSync(missingDir, { recursive: true, force: true })
    }

    const pluginDir = path.join(dir, 'plugin')
    const chunks = fs.readdirSync(pluginDir).filter((name) => /^client\.data\.[0-9a-f]{12}\.js$/.test(name))
    assert.equal(chunks.length, 1)
    fs.writeFileSync(path.join(pluginDir, 'client.data.aaaaaaaaaaaa.js'), '// stale\n', 'utf8')
    const stale = run(dir, 'tools/validate/manifest.ts', ['--json'])
    assert.equal(stale.status, 1)
    const staleParsed = JSON.parse(stale.stdout) as { problems: string[] }
    assert(staleParsed.problems.some((line) => /expected exactly one client\.data/.test(line)))
    assert(staleParsed.problems.some((line) => /client\.data\.aaaaaaaaaaaa\.js is a stale chunk/.test(line)))
    fs.unlinkSync(path.join(pluginDir, 'client.data.aaaaaaaaaaaa.js'))

    const patchFile = path.join(pluginDir, 'cordis.patch.yml')
    const patchOriginal = fs.readFileSync(patchFile, 'utf8')
    fs.writeFileSync(patchFile, patchOriginal.replace("      name: '@dinhdev666/dsh-vi-pack'", "      # name: '@dinhdev666/dsh-vi-pack'"), 'utf8')
    const patch = run(dir, 'tools/validate/manifest.ts', ['--json'])
    assert.equal(patch.status, 1)
    assert((JSON.parse(patch.stdout) as { problems: string[] }).problems.some((line) => /does not insert a row named/.test(line)))
    fs.writeFileSync(patchFile, patchOriginal, 'utf8')

    const rootFile = path.join(dir, 'package.json')
    const rootOriginal = fs.readFileSync(rootFile, 'utf8')
    const root = JSON.parse(rootOriginal) as { main: string }
    root.main = './plugin/client.js'
    writeJson(rootFile, root)
    const main = run(dir, 'tools/validate/manifest.ts', ['--json'])
    assert.equal(main.status, 1)
    assert((JSON.parse(main.stdout) as { problems: string[] }).problems.some((line) => /main: package\.json entry/.test(line)))
    fs.writeFileSync(rootFile, rootOriginal, 'utf8')

    fs.unlinkSync(path.join(pluginDir, chunks[0]))
    const missingChunk = run(dir, 'tools/validate/manifest.ts', ['--json'])
    assert.equal(missingChunk.status, 1)
    const missingParsed = JSON.parse(missingChunk.stdout) as { problems: string[] }
    assert(missingParsed.problems.some((line) => line.includes(`client.js names ${chunks[0]}, which is not present`)))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('audit/vi reports double spaces when the English source has none', () => {
  const dir = makeFixture()
  try {
    const viFile = path.join(dir, 'vi-packs/chat.json')
    const vi = readJson<Record<string, string>>(viFile)
    const key = Object.keys(vi).find((name) => vi[name].includes(' ') && !vi[name].includes('\n'))!
    assert(key, 'fixture needs a chat value with a space')
    vi[key] = vi[key].replace(' ', '  ')
    writeJson(viFile, vi)
    const result = run(dir, 'tools/audit/vi.ts', ['chat', '--json'])
    assert.equal(result.status, 0)
    const parsed = JSON.parse(result.stdout) as { meta: boolean; findings: { spacing: string[] } }
    assert.equal(parsed.meta, false)
    assert(parsed.findings.spacing.some((line) => line.includes(`chat/${key}: double space`)))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('audit/vi reports missing packs, unreadable English sources and corrupt overlays', () => {
  const dir = makeFixture()
  try {
    const viFile = path.join(dir, 'vi-packs/chat.json')
    const viOriginal = fs.readFileSync(viFile, 'utf8')
    fs.unlinkSync(viFile)
    const missingPack = run(dir, 'tools/audit/vi.ts', ['chat', '--json'])
    assert.equal(missingPack.status, 1)
    const missingParsed = JSON.parse(missingPack.stdout) as { ok: boolean; errors: string[] }
    assert.equal(missingParsed.ok, false)
    assert(missingParsed.errors.includes('chat: missing vi-packs/chat.json'))
    fs.writeFileSync(viFile, viOriginal, 'utf8')

    const enFile = path.join(dir, 'extract/en/chat.json')
    const enOriginal = fs.readFileSync(enFile, 'utf8')
    fs.unlinkSync(enFile)
    const missingEn = run(dir, 'tools/audit/vi.ts', ['chat', '--json'])
    assert.equal(missingEn.status, 1)
    const enParsed = JSON.parse(missingEn.stdout) as { ok: boolean; errors: string[] }
    assert.equal(enParsed.ok, false)
    assert(enParsed.errors.some((line) => line.startsWith('chat:')))
    assert.doesNotMatch(missingEn.stderr, /ENOENT|at .*\.ts:/)
    fs.writeFileSync(enFile, enOriginal, 'utf8')

    const metaFile = path.join(dir, 'vi-meta/packages-01.json')
    const metaOriginal = fs.readFileSync(metaFile, 'utf8')
    fs.writeFileSync(metaFile, '{broken', 'utf8')
    const corruptMeta = run(dir, 'tools/audit/vi.ts', ['--json'])
    assert.equal(corruptMeta.status, 1)
    const metaParsed = JSON.parse(corruptMeta.stdout) as { ok: boolean; errors: string[] }
    assert.equal(metaParsed.ok, false)
    assert(metaParsed.errors.some((line) => /packages-01\.json: invalid JSON/.test(line)))
    fs.writeFileSync(metaFile, metaOriginal, 'utf8')

    const hostFile = path.join(dir, 'vi-meta/host-text.json')
    const hostOriginal = fs.readFileSync(hostFile, 'utf8')
    fs.writeFileSync(hostFile, '{broken', 'utf8')
    const corruptHost = run(dir, 'tools/audit/vi.ts', ['--json'])
    assert.equal(corruptHost.status, 1)
    const hostParsed = JSON.parse(corruptHost.stdout) as { ok: boolean; errors: string[] }
    assert.equal(hostParsed.ok, false)
    assert(hostParsed.errors.some((line) => /vi-meta\/host-text\.json/.test(line)))
    fs.writeFileSync(hostFile, hostOriginal, 'utf8')

    const metaSourceFile = path.join(dir, 'extract/meta.json')
    const metaSourceOriginal = fs.readFileSync(metaSourceFile, 'utf8')
    fs.writeFileSync(metaSourceFile, '{broken', 'utf8')
    const corruptSource = run(dir, 'tools/audit/vi.ts', ['--json'])
    assert.equal(corruptSource.status, 1)
    const sourceParsed = JSON.parse(corruptSource.stdout) as { ok: boolean; errors: string[] }
    assert.equal(sourceParsed.ok, false)
    assert(sourceParsed.errors.some((line) => /extract\/meta\.json:/.test(line)))
    fs.writeFileSync(metaSourceFile, metaSourceOriginal, 'utf8')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('audit/vi scopes overlays with namespace arguments and --meta/--no-meta', () => {
  const dir = makeFixture()
  try {
    const metaFile = path.join(dir, 'vi-meta/packages-01.json')
    fs.writeFileSync(metaFile, '{broken', 'utf8')
    const scoped = run(dir, 'tools/audit/vi.ts', ['chat', '--json'])
    assert.equal(scoped.status, 0)
    const scopedParsed = JSON.parse(scoped.stdout) as { ok: boolean; meta: boolean; errors: string[] }
    assert.equal(scopedParsed.ok, true)
    assert.equal(scopedParsed.meta, false)
    assert.deepEqual(scopedParsed.errors, [])
    const withMeta = run(dir, 'tools/audit/vi.ts', ['chat', '--meta', '--json'])
    assert.equal(withMeta.status, 1)
    const metaParsed = JSON.parse(withMeta.stdout) as { meta: boolean; errors: string[] }
    assert.equal(metaParsed.meta, true)
    assert(metaParsed.errors.some((line) => /packages-01\.json: invalid JSON/.test(line)))
    const noMeta = run(dir, 'tools/audit/vi.ts', ['--no-meta', '--json'])
    assert.equal(noMeta.status, 0)
    const noMetaParsed = JSON.parse(noMeta.stdout) as { meta: boolean; errors: string[] }
    assert.equal(noMetaParsed.meta, false)
    assert.deepEqual(noMetaParsed.errors, [])
    const conflict = run(dir, 'tools/audit/vi.ts', ['--meta', '--no-meta'])
    assert.equal(conflict.status, 2)
    assert.match(conflict.stderr, /cannot be combined/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('audit/consistency reports missing packs and malformed variant files structurally', () => {
  const dir = makeFixture()
  try {
    const viFile = path.join(dir, 'vi-packs/chat.json')
    const viOriginal = fs.readFileSync(viFile, 'utf8')
    fs.unlinkSync(viFile)
    const missingPack = run(dir, 'tools/audit/consistency.ts', ['--json'])
    assert.equal(missingPack.status, 1)
    const parsed = JSON.parse(missingPack.stdout) as { ok: boolean; errors: string[] }
    assert.equal(parsed.ok, false)
    assert(parsed.errors.includes('chat: missing vi-packs/chat.json'))
    fs.writeFileSync(viFile, viOriginal, 'utf8')

    const variantsFile = path.join(dir, 'translation-variants.json')
    fs.writeFileSync(variantsFile, '{broken', 'utf8')
    const malformed = run(dir, 'tools/audit/consistency.ts', ['--json'])
    assert.equal(malformed.status, 1)
    const malformedParsed = JSON.parse(malformed.stdout) as { tool: string; ok: boolean; error: string }
    assert.equal(malformedParsed.tool, 'audit/consistency')
    assert.equal(malformedParsed.ok, false)
    assert.match(malformedParsed.error, /invalid JSON/)
    assert.doesNotMatch(malformed.stderr, /at .*\.ts:/)
    const plain = run(dir, 'tools/audit/consistency.ts')
    assert.equal(plain.status, 1)
    assert.match(plain.stderr, /audit\/consistency: .*invalid JSON/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('audit/consistency reports stale variant rules and fails strict on them', () => {
  const dir = makeFixture()
  try {
    const variantsFile = path.join(dir, 'translation-variants.json')
    const variants = readJson<{ variants: { english: string; allow: string[]; reason: string }[] }>(variantsFile)
    variants.variants[0].allow.push('Không dùng')
    variants.variants.push({ english: 'Not in corpus', allow: ['X'], reason: 'stale test rule' })
    writeJson(variantsFile, variants)
    const strict = run(dir, 'tools/audit/consistency.ts', ['--strict', '--json'])
    assert.equal(strict.status, 1)
    const parsed = JSON.parse(strict.stdout) as {
      ok: boolean
      staleRules: { english: string; unusedAllow: string[] }[]
      groups: unknown[]
    }
    assert.equal(parsed.ok, false)
    assert.deepEqual(parsed.groups, [])
    assert(
      parsed.staleRules.some(
        (rule) => rule.english === variants.variants[0].english && rule.unusedAllow.includes('Không dùng'),
      ),
    )
    assert(
      parsed.staleRules.some(
        (rule) => rule.english === 'Not in corpus' && rule.unusedAllow.join(',') === 'X',
      ),
    )
    const soft = run(dir, 'tools/audit/consistency.ts', ['--json'])
    assert.equal(soft.status, 0)
    assert.equal((JSON.parse(soft.stdout) as { ok: boolean }).ok, true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('validate/json reports a UTF-8 BOM instead of generic invalid JSON', () => {
  const dir = makeFixture()
  try {
    const file = path.join(dir, 'vi-packs/chat.json')
    fs.writeFileSync(file, '\uFEFF' + fs.readFileSync(file, 'utf8'), 'utf8')
    const result = run(dir, 'tools/validate/json.ts', ['--json'])
    assert.equal(result.status, 1)
    const parsed = JSON.parse(result.stdout) as { problems: string[] }
    assert(parsed.problems.some((line) => line.includes('vi-packs/chat.json: contains a UTF-8 BOM')))
    assert(!parsed.problems.some((line) => /vi-packs\/chat\.json: invalid JSON/.test(line)))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
