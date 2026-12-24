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
  assert.equal(parsed.namespaces.total, 91)
  assert.equal(parsed.namespaces.complete, 91)
  assert.equal(parsed.namespaces.keys, 5542)
  assert.equal(parsed.packages.titles.covered, 314)
  assert.equal(parsed.packages.descriptions.covered, 122)
  assert.equal(parsed.host.covered, 3)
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
  assert.equal(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'), original)

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-release-'))
  try {
    for (const entry of ['tools', 'plugin', 'package.json', 'package-lock.json', 'extract', 'vi-packs', 'vi-meta', 'translation-variants.json']) {
      const source = path.join(ROOT, entry)
      if (fs.existsSync(source)) fs.cpSync(source, path.join(dir, entry), { recursive: true })
    }
    const bumped = run(dir, 'tools/release/bump.ts', ['minor'])
    assert.equal(bumped.status, 0)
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
