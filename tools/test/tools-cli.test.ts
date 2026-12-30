import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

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

test('commands expose --help, reject unknown flags and support --json', () => {
  for (const script of [
    'tools/validate/vi.ts',
    'tools/validate/meta.ts',
    'tools/validate/manifest.ts',
    'tools/validate/json.ts',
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
