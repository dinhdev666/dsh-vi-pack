import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { nextVersion } from '../lib/release.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function run(cwd: string, script: string, args: string[] = []) {
  const result = spawnSync(process.execPath, [path.join(cwd, script), ...args], { cwd, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

function makeFixture(entries: string[]): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-report-'))
  for (const entry of entries) {
    const source = path.join(ROOT, entry)
    if (fs.existsSync(source)) fs.cpSync(source, path.join(dir, entry), { recursive: true })
  }
  return dir
}

const writeJson = (file: string, value: unknown): void => {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', 'utf8')
}

const readJson = <T>(file: string): T => JSON.parse(fs.readFileSync(file, 'utf8')) as T

test('report/coverage emits complete JSON and Markdown and passes --check', () => {
  const json = run(ROOT, 'tools/report/coverage.ts', ['--json', '--check'])
  assert.equal(json.status, 0)
  const parsed = JSON.parse(json.stdout) as {
    ok: boolean
    gaps: number
    namespaces: { total: number; complete: number; keys: number }
    packages: { titles: { total: number; covered: number }; descriptions: { total: number; covered: number } }
    host: { total: number; covered: number }
  }
  assert.equal(parsed.ok, true)
  assert.equal(parsed.gaps, 0)
  assert.equal(parsed.namespaces.total, 92)
  assert.equal(parsed.namespaces.complete, 92)
  assert.equal(parsed.namespaces.keys, 5638)
  assert.equal(parsed.packages.titles.covered, 319)
  assert.equal(parsed.packages.descriptions.covered, 126)
  assert.equal(parsed.host.covered, 4)
  const markdown = run(ROOT, 'tools/report/coverage.ts', ['--markdown'])
  assert.equal(markdown.status, 0)
  assert.match(markdown.stdout, /^# Translation coverage/m)
  assert.match(markdown.stdout, /- Gaps: 0/)
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-report-'))
  try {
    const out = path.join(outDir, 'coverage.md')
    const written = run(ROOT, 'tools/report/coverage.ts', ['--markdown', '--out', out])
    assert.equal(written.status, 0)
    assert.equal(fs.readFileSync(out, 'utf8'), markdown.stdout)
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true })
  }
})

test('release/bump dry-run has no side effects and a real bump updates manifests and lockfile', () => {
  const original = fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
  const currentVersion = (JSON.parse(original) as { version: string }).version
  const expectedMinor = nextVersion(currentVersion, 'minor')
  const preview = run(ROOT, 'tools/release/bump.ts', ['patch', '--dry-run'])
  assert.equal(preview.status, 0)
  assert.match(preview.stdout, /would bump/)
  assert(preview.stdout.includes(`${currentVersion} -> ${nextVersion(currentVersion, 'patch')}`))
  assert.equal(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'), original)

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-release-'))
  try {
    for (const entry of ['tools', 'plugin', 'package.json', 'package-lock.json', 'extract', 'vi-packs', 'vi-meta', 'translation-variants.json']) {
      const source = path.join(ROOT, entry)
      if (fs.existsSync(source)) fs.cpSync(source, path.join(dir, entry), { recursive: true })
    }
    const bumped = run(dir, 'tools/release/bump.ts', ['minor'])
    assert.equal(bumped.status, 0)
    assert(bumped.stdout.includes(`bumped ${currentVersion} -> ${expectedMinor}`))
    const root = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')) as { version: string }
    const plugin = JSON.parse(fs.readFileSync(path.join(dir, 'plugin/package.json'), 'utf8')) as { version: string }
    const lock = JSON.parse(fs.readFileSync(path.join(dir, 'package-lock.json'), 'utf8')) as {
      version: string
      packages: Record<string, { version?: string }>
    }
    assert.equal(root.version, expectedMinor)
    assert.equal(plugin.version, expectedMinor)
    assert.equal(lock.version, expectedMinor)
    assert.equal(lock.packages['']?.version, expectedMinor)
    assert.equal(run(dir, 'tools/validate/manifest.ts').status, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('release/bump refuses inconsistent lockfiles and leaves manifests untouched', () => {
  const dir = makeFixture(['tools', 'package.json', 'plugin/package.json', 'package-lock.json'])
  try {
    const rootFile = path.join(dir, 'package.json')
    const pluginFile = path.join(dir, 'plugin/package.json')
    const lockFile = path.join(dir, 'package-lock.json')
    const rootOriginal = fs.readFileSync(rootFile, 'utf8')
    const pluginOriginal = fs.readFileSync(pluginFile, 'utf8')
    const lockOriginal = fs.readFileSync(lockFile, 'utf8')
    const version = (JSON.parse(rootOriginal) as { version: string }).version

    const wrongTop = JSON.parse(lockOriginal) as { version: string }
    wrongTop.version = '0.0.0'
    writeJson(lockFile, wrongTop)
    const topMismatch = run(dir, 'tools/release/bump.ts', ['minor'])
    assert.notEqual(topMismatch.status, 0)
    assert.match(topMismatch.stderr, /does not match the manifests/)
    assert.equal(fs.readFileSync(rootFile, 'utf8'), rootOriginal)
    assert.equal(fs.readFileSync(pluginFile, 'utf8'), pluginOriginal)

    const missingRoot = JSON.parse(lockOriginal) as { packages: Record<string, { version?: string }> }
    delete missingRoot.packages['']
    writeJson(lockFile, missingRoot)
    const missingEntry = run(dir, 'tools/release/bump.ts', ['minor'])
    assert.notEqual(missingEntry.status, 0)
    assert.match(missingEntry.stderr, /packages\[""\] entry is missing/)
    assert.equal(fs.readFileSync(rootFile, 'utf8'), rootOriginal)

    const wrongRoot = JSON.parse(lockOriginal) as { packages: Record<string, { version?: string }> }
    wrongRoot.packages[''].version = '0.0.0'
    writeJson(lockFile, wrongRoot)
    const rootMismatch = run(dir, 'tools/release/bump.ts', ['minor'])
    assert.notEqual(rootMismatch.status, 0)
    assert.match(rootMismatch.stderr, /packages\[""\] version/)

    fs.writeFileSync(lockFile, lockOriginal, 'utf8')
    const bumped = run(dir, 'tools/release/bump.ts', ['patch'])
    assert.equal(bumped.status, 0)
    assert(bumped.stdout.includes(`bumped ${version} -> ${nextVersion(version, 'patch')}`))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('coverage reports malformed packs and English sources without crashing', () => {
  const dir = makeFixture(['tools', 'extract', 'vi-packs', 'vi-meta'])
  try {
    const viFile = path.join(dir, 'vi-packs/chat.json')
    const originalVi = fs.readFileSync(viFile, 'utf8')
    fs.writeFileSync(viFile, '{broken', 'utf8')
    const json = run(dir, 'tools/report/coverage.ts', ['--json', '--check'])
    assert.equal(json.status, 1)
    const parsed = JSON.parse(json.stdout) as {
      ok: boolean
      gaps: number
      errors: string[]
      namespaces: { errors: string[]; detail: { ns: string; errors: string[] }[] }
    }
    assert.equal(parsed.ok, false)
    assert(parsed.gaps > 0)
    assert(parsed.errors.some((error) => error.startsWith('chat:')))
    assert(parsed.namespaces.errors.some((error) => error.startsWith('chat:')))
    assert(parsed.namespaces.detail.some((row) => row.ns === 'chat' && row.errors.length > 0))
    assert.doesNotMatch(json.stderr, /SyntaxError|at JSON\.parse/)

    const markdown = run(dir, 'tools/report/coverage.ts', ['--markdown', '--check'])
    assert.equal(markdown.status, 1)
    assert.match(markdown.stdout, /## Parser failures/)
    assert.match(markdown.stdout, /- chat:/)

    fs.writeFileSync(viFile, originalVi, 'utf8')
    const enFile = path.join(dir, 'extract/en/chat.json')
    const originalEn = fs.readFileSync(enFile, 'utf8')
    fs.writeFileSync(enFile, 'null\n', 'utf8')
    const badSource = run(dir, 'tools/report/coverage.ts', ['--json', '--check'])
    assert.equal(badSource.status, 1)
    const sourceParsed = JSON.parse(badSource.stdout) as { ok: boolean; errors: string[] }
    assert.equal(sourceParsed.ok, false)
    assert(sourceParsed.errors.some((error) => /^chat: .*top level must be a JSON object/.test(error)))
    fs.writeFileSync(enFile, originalEn, 'utf8')
    assert.equal(run(dir, 'tools/report/coverage.ts', ['--json', '--check']).status, 0)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('coverage Markdown lists package gaps, Host gaps and read errors', () => {
  const dir = makeFixture(['tools', 'extract', 'vi-packs', 'vi-meta'])
  try {
    const metaDir = path.join(dir, 'vi-meta')
    const partFiles = fs.readdirSync(metaDir).filter((name) => /^packages-.+\.json$/.test(name)).sort()
    let targetName: string | undefined
    for (const file of partFiles) {
      const part = readJson<Record<string, { title?: string; description?: string }>>(path.join(metaDir, file))
      const name = Object.keys(part).find((key) => part[key].description)
      if (name) {
        targetName = name
        delete part[name].title
        delete part[name].description
        writeJson(path.join(metaDir, file), part)
        break
      }
    }
    assert(targetName, 'fixture needs a translated package description')
    const hostFile = path.join(metaDir, 'host-text.json')
    const host = readJson<Record<string, string>>(hostFile)
    const firstTemplate = Object.keys(host)[0]
    delete host[firstTemplate]
    host['Stale template'] = 'Mẫu cũ'
    writeJson(hostFile, host)

    const markdown = run(dir, 'tools/report/coverage.ts', ['--markdown', '--check'])
    assert.equal(markdown.status, 1)
    assert.match(markdown.stdout, /## Package gaps/)
    assert.match(markdown.stdout, /### Missing titles/)
    assert.match(markdown.stdout, /### Missing descriptions/)
    assert(markdown.stdout.includes(targetName!))
    assert.match(markdown.stdout, /## Host copy/)
    assert.match(markdown.stdout, /### Missing Host texts/)
    assert.match(markdown.stdout, /### Stale Host texts/)
    assert(markdown.stdout.includes('Stale template'))

    const json = run(dir, 'tools/report/coverage.ts', ['--json', '--check'])
    assert.equal(json.status, 1)
    const parsed = JSON.parse(json.stdout) as {
      packages: { missingTitles: string[]; missingDescriptions: string[] }
      host: { missing: string[]; stale: string[] }
    }
    assert(parsed.packages.missingTitles.includes(targetName!))
    assert(parsed.packages.missingDescriptions.includes(targetName!))
    assert(parsed.host.missing.includes(firstTemplate))
    assert(parsed.host.stale.includes('Stale template'))

    fs.writeFileSync(hostFile, '{broken', 'utf8')
    const hostError = run(dir, 'tools/report/coverage.ts', ['--markdown'])
    assert.match(hostError.stdout, /### Host read errors/)
    assert.match(hostError.stdout, /vi-meta\/host-text\.json/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('coverage counts stale Host entries as gaps', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-stale-'))
  try {
    for (const entry of ['tools', 'extract', 'vi-packs', 'vi-meta']) {
      fs.cpSync(path.join(ROOT, entry), path.join(dir, entry), { recursive: true })
    }
    const hostFile = path.join(dir, 'vi-meta/host-text.json')
    const host = JSON.parse(fs.readFileSync(hostFile, 'utf8')) as Record<string, string>
    host['Stale template'] = 'Mẫu cũ'
    fs.writeFileSync(hostFile, JSON.stringify(host, null, 2) + '\n', 'utf8')
    const result = run(dir, 'tools/report/coverage.ts', ['--json', '--check'])
    assert.equal(result.status, 1)
    const parsed = JSON.parse(result.stdout) as { ok: boolean; gaps: number; host: { stale: string[] } }
    assert.equal(parsed.ok, false)
    assert(parsed.gaps > 0)
    assert.deepEqual(parsed.host.stale, ['Stale template'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
