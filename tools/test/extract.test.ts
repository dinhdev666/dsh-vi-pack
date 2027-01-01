import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')
const extractScript = (name: string): string => path.join(repoRoot, 'tools', 'extract', name)

interface HeaderNode {
  files?: Record<string, HeaderNode>
  size?: number
  offset?: string
}

/** Build a synthetic app.asar whose nested directories match file paths. */
function writeAsar(dir: string, files: Record<string, string>): string {
  const header: HeaderNode = { files: {} }
  const payloads: Buffer[] = []
  let offset = 0
  for (const [filePath, content] of Object.entries(files)) {
    const parts = filePath.split('/')
    let node = header
    for (const part of parts.slice(0, -1)) {
      node.files ??= {}
      node.files[part] ??= { files: {} }
      node = node.files[part]
    }
    node.files ??= {}
    const bytes = Buffer.from(content, 'utf8')
    node.files[parts[parts.length - 1]] = { size: bytes.length, offset: String(offset) }
    offset += bytes.length
    payloads.push(bytes)
  }
  const json = JSON.stringify(header)
  const jsonLength = Buffer.byteLength(json)
  const headerSize = 8 + jsonLength
  const archive = Buffer.alloc(8 + headerSize + offset)
  archive.writeUInt32LE(4, 0)
  archive.writeUInt32LE(headerSize, 4)
  archive.writeUInt32LE(4 + jsonLength, 8)
  archive.writeUInt32LE(jsonLength, 12)
  archive.write(json, 16, 'utf8')
  let at = 8 + headerSize
  for (const bytes of payloads) {
    bytes.copy(archive, at)
    at += bytes.length
  }
  const file = path.join(dir, 'app.asar')
  fs.writeFileSync(file, archive)
  return file
}

function runExtract(name: string, args: string[]) {
  return spawnSync(process.execPath, [extractScript(name), ...args], { cwd: repoRoot, encoding: 'utf8' })
}

function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-extract-'))
}

test('dataset rejects empty dictionaries without touching the snapshot', () => {
  const dir = tempDir()
  try {
    const out = path.join(dir, 'extract')
    fs.mkdirSync(path.join(out, 'en'), { recursive: true })
    fs.writeFileSync(path.join(out, 'dicts-v2.json'), '[]\n')
    fs.writeFileSync(path.join(out, 'manifest.json'), '["sentinel"]\n')
    fs.writeFileSync(path.join(out, 'en', 'keep.json'), '{}\n')
    const result = runExtract('dataset.ts', ['--out', out])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /no dictionaries/)
    assert.equal(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'), '["sentinel"]\n')
    assert.equal(fs.existsSync(path.join(out, 'en', 'keep.json')), true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('dataset validates non-string dictionary values and fails without overwriting', () => {
  const dir = tempDir()
  try {
    const out = path.join(dir, 'extract')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(
      path.join(out, 'dicts-v2.json'),
      JSON.stringify([{ pkg: 'pkg', ns: 'chat', locale: 'en', dict: { a: 'A', bad: 42 } }]),
    )
    fs.writeFileSync(path.join(out, 'manifest.json'), '["sentinel"]\n')
    const result = runExtract('dataset.ts', ['--out', out])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /non-string value/)
    assert.equal(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8'), '["sentinel"]\n')
    assert.match(fs.readFileSync(path.join(out, 'validation.txt'), 'utf8'), /non-string value/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('dataset refuses colliding namespaces instead of overwriting one file', () => {
  const dir = tempDir()
  try {
    const out = path.join(dir, 'extract')
    fs.mkdirSync(out, { recursive: true })
    const rows = [
      { pkg: 'pkg', ns: 'a b', locale: 'en', dict: { k: 'A' } },
      { pkg: 'pkg', ns: 'a b', locale: 'zh', dict: { k: '甲' } },
      { pkg: 'pkg', ns: 'a_b', locale: 'en', dict: { k: 'B' } },
      { pkg: 'pkg', ns: 'a_b', locale: 'zh', dict: { k: '乙' } },
    ]
    fs.writeFileSync(path.join(out, 'dicts-v2.json'), JSON.stringify(rows))
    const result = runExtract('dataset.ts', ['--out', out])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /collides/)
    assert.equal(fs.existsSync(path.join(out, 'manifest.json')), false)
    assert.equal(fs.existsSync(path.join(out, 'en')), false)
    assert.match(fs.readFileSync(path.join(out, 'validation.txt'), 'utf8'), /collides/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('dataset --dry-run reports the result without writing and a real run writes atomically', () => {
  const dir = tempDir()
  try {
    const out = path.join(dir, 'extract')
    fs.mkdirSync(out, { recursive: true })
    const rows = [
      { pkg: 'pkg', ns: 'chat', locale: 'en', dict: { hello: 'Hello' } },
      { pkg: 'pkg', ns: 'chat', locale: 'zh', dict: { hello: '你好' } },
    ]
    fs.writeFileSync(path.join(out, 'dicts-v2.json'), JSON.stringify(rows))
    const dry = runExtract('dataset.ts', ['--out', out, '--dry-run'])
    assert.equal(dry.status, 0)
    assert.match(dry.stdout, /namespaces=1/)
    assert.equal(fs.existsSync(path.join(out, 'manifest.json')), false)
    const real = runExtract('dataset.ts', ['--out', out])
    assert.equal(real.status, 0)
    const manifest = JSON.parse(fs.readFileSync(path.join(out, 'manifest.json'), 'utf8')) as { ns: string; file: string }[]
    assert.equal(manifest.length, 1)
    assert.equal(manifest[0].ns, 'chat')
    assert.equal(manifest[0].file, 'chat.json')
    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(out, 'en', 'chat.json'), 'utf8')), { hello: 'Hello' })
    assert.equal(fs.readFileSync(path.join(out, 'validation.txt'), 'utf8'), 'no issues\n')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('packages continues when one upstream root is missing and validates locale shapes', () => {
  const dir = tempDir()
  try {
    const archive = writeAsar(dir, {
      'package.json': '{"version":"1.2.3"}',
      'node_modules/@deepseek-ai/pkg-a/package.json': '{"name":"@deepseek-ai/pkg-a"}',
      'node_modules/@deepseek-ai/pkg-a/locale/en.json':
        '{"meta":{"title":"Pkg A","description":"Desc A"}}',
      'node_modules/@deepseek-ai/pkg-a/locale/zh.json': '{"meta":{"title":"甲","description":"描述"}}',
      'node_modules/@deepseek-ai/pkg-null/package.json': '{"name":"@deepseek-ai/pkg-null"}',
      'node_modules/@deepseek-ai/pkg-null/locale/en.json': 'null',
    })
    const out = path.join(dir, 'extract')
    const result = runExtract('packages.ts', ['--asar', archive, '--out', out])
    assert.equal(result.status, 0)
    assert.match(result.stderr, /not found in app\.asar/)
    assert.match(result.stderr, /dsh-app-boot/)
    const meta = JSON.parse(fs.readFileSync(path.join(out, 'meta.json'), 'utf8')) as {
      appVersion: string
      packages: { name: string; title?: { en: string; zh?: string } }[]
    }
    assert.equal(meta.appVersion, '1.2.3')
    assert.deepEqual(meta.packages.map((pkg) => pkg.name), ['@deepseek-ai/pkg-a'])
    assert.deepEqual(meta.packages[0].title, { en: 'Pkg A', zh: '甲' })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('packages fails on empty extraction without overwriting meta.json', () => {
  const dir = tempDir()
  try {
    const archive = writeAsar(dir, {
      'package.json': '{"version":"1.2.3"}',
      'node_modules/@deepseek-ai/stub/package.json': '{"name":"stub"}',
    })
    const out = path.join(dir, 'extract')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'meta.json'), '{"sentinel":true}\n')
    const result = runExtract('packages.ts', ['--asar', archive, '--out', out])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /no packages/)
    assert.equal(fs.readFileSync(path.join(out, 'meta.json'), 'utf8'), '{"sentinel":true}\n')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('packages reads the real const catalog binding and warns on a malformed catalog', () => {
  const dir = tempDir()
  try {
    const archive = writeAsar(dir, {
      'package.json': '{"version":"1.2.3"}',
      'node_modules/@deepseek-ai/pkg-a/package.json': '{"name":"@deepseek-ai/pkg-a"}',
      'node_modules/@deepseek-ai/pkg-a/locale/en.json': '{"meta":{"title":"Pkg A"}}',
      'node_modules/@deepseek-ai/dsh-app-boot/lib/index.js':
        'obj.OFFICIAL_ON_DEMAND_CATALOG = [{ packageName: "wrong", meta: { title: { en: "Wrong" } } }];\n' +
        'const OFFICIAL_ON_DEMAND_CATALOG = [{ packageName: "catalog-pkg", meta: { title: { en: "Catalog", zh: "目录" }, description: { en: "Cat desc" } } }];',
    })
    const out = path.join(dir, 'extract')
    const result = runExtract('packages.ts', ['--asar', archive, '--out', out])
    assert.equal(result.status, 0)
    assert.doesNotMatch(result.stderr, /OFFICIAL_ON_DEMAND_CATALOG/)
    const meta = JSON.parse(fs.readFileSync(path.join(out, 'meta.json'), 'utf8')) as {
      packages: { name: string; title?: { en: string; zh?: string } }[]
    }
    assert.deepEqual(meta.packages.map((pkg) => pkg.name), ['@deepseek-ai/pkg-a', 'catalog-pkg'])
    assert.deepEqual(meta.packages[1].title, { en: 'Catalog', zh: '目录' })

    const badDir = path.join(dir, 'bad')
    fs.mkdirSync(badDir, { recursive: true })
    const badArchive = writeAsar(badDir, {
      'package.json': '{"version":"1.2.3"}',
      'node_modules/@deepseek-ai/pkg-a/package.json': '{"name":"@deepseek-ai/pkg-a"}',
      'node_modules/@deepseek-ai/pkg-a/locale/en.json': '{"meta":{"title":"Pkg A"}}',
      'node_modules/@deepseek-ai/dsh-app-boot/lib/index.js': 'const OFFICIAL_ON_DEMAND_CATALOG = {};',
    })
    const bad = runExtract('packages.ts', ['--asar', badArchive, '--out', path.join(dir, 'bad-out')])
    assert.equal(bad.status, 0)
    assert.match(bad.stderr, /not an array/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('dicts falls back to another root for stub packages and walks nested client bundles', () => {
  const dir = tempDir()
  try {
    const archive = writeAsar(dir, {
      'dsh/node_modules/@deepseek-ai/pkg/lib/client.js': 'const stub = 1;',
      'node_modules/@deepseek-ai/pkg/lib/client.js':
        'const NS = "chat"; ctx.locale.register(NS, { en: { hello: "Hello" }, zh: { hello: "你好" } });',
      'node_modules/@deepseek-ai/nested/lib/chunks/client.extra.js':
        'const NS = "nested"; locale.register(NS, { en: { one: "One" }, zh: { one: "一" } });',
    })
    const out = path.join(dir, 'extract')
    const result = runExtract('dicts.ts', ['--asar', archive, '--out', out])
    assert.equal(result.status, 0)
    const dicts = JSON.parse(fs.readFileSync(path.join(out, 'dicts-v2.json'), 'utf8')) as {
      ns: string
      locale: string
      dict: Record<string, string>
    }[]
    assert.deepEqual(
      dicts.find((row) => row.ns === 'chat' && row.locale === 'en')?.dict,
      { hello: 'Hello' },
    )
    assert.deepEqual(
      dicts.find((row) => row.ns === 'nested' && row.locale === 'en')?.dict,
      { one: 'One' },
    )
    assert.equal(fs.existsSync(path.join(out, 'summary-v2.txt')), true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('dicts refuses empty extraction without overwriting dicts-v2.json', () => {
  const dir = tempDir()
  try {
    const archive = writeAsar(dir, {
      'node_modules/@deepseek-ai/stub/lib/index.js': 'const x = 1;',
    })
    const out = path.join(dir, 'extract')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'dicts-v2.json'), '["sentinel"]\n')
    const result = runExtract('dicts.ts', ['--asar', archive, '--out', out])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /no dictionaries/)
    assert.equal(fs.readFileSync(path.join(out, 'dicts-v2.json'), 'utf8'), '["sentinel"]\n')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('host-text config validation rejects bad patterns, missing captures and inconsistent fields', () => {
  const dir = tempDir()
  try {
    const cases: { config: unknown; expected: RegExp }[] = [
      {
        config: { reasonPropertyPattern: '[', specialTemplates: [] },
        expected: /reasonPropertyPattern\[0\]/,
      },
      {
        config: {
          reasonPropertyPattern: 'reason',
          specialTemplates: [{ pkg: 'p', property: 'displayReason', regex: '(', params: [] }],
        },
        expected: /specialTemplates\[0\]\.regex is not a valid regular expression/,
      },
      {
        config: {
          reasonPropertyPattern: 'reason',
          specialTemplates: [{ pkg: 'p', property: 'displayReason', regex: 'foo', params: [] }],
        },
        expected: /must contain a capture group/,
      },
      {
        config: {
          reasonPropertyPattern: 'reason',
          specialTemplates: [
            { pkg: 'p', property: 'displayReason', regex: '(foo)', params: [], requires: 3 },
          ],
        },
        expected: /\.requires must be a string/,
      },
      {
        config: {
          reasonPropertyPattern: 'reason',
          specialTemplates: [
            { pkg: 'p', property: 'displayReason', regex: '(foo)', params: ['a'], pluralParam: 'count' },
          ],
        },
        expected: /pluralParam must be listed in params/,
      },
    ]
    for (const [index, item] of cases.entries()) {
      const file = path.join(dir, 'config-' + index + '.json')
      fs.writeFileSync(file, JSON.stringify(item.config))
      const result = runExtract('host-text.ts', ['--config', file, '--dry-run'])
      assert.equal(result.status, 1, item.expected.source)
      assert.match(result.stderr, item.expected)
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('host-text decodes escapes, keeps every special match and supports dry-run and listing', () => {
  const dir = tempDir()
  try {
    const bt = String.fromCharCode(96)
    const esc = String.fromCharCode(92)
    const source = [
      'const a = { mark: (name) => ' + bt + 'Line' + esc + 'nA ${name}' + bt + ' };',
      'const b = { mark: (name) => ' + bt + 'Line' + esc + 'u0042 ${name}' + bt + ' };',
      'const bad = { bad: (x) => ' + bt + 'Hi ${unknown}' + bt + ' };',
      'const c = { note: { en: "Unmatched text", zh: "x" } };',
      'const d = { displayReason: { en: "Direct reason", zh: "原因" } };',
      'const zh = { mark: (name) => ' + bt + '本地 ' + esc + '${name}' + bt + ' };',
    ].join('\n')
    const archive = writeAsar(dir, {
      'node_modules/@deepseek-ai/dsh-sample/lib/chunks/deep.js': source,
    })
    const config = {
      reasonPropertyPattern: ['reason', 'displayReason'],
      specialTemplates: [
        {
          pkg: 'dsh-sample',
          property: 'displayReason',
          regex: 'mark: ' + esc + '(name' + esc + ') => ' + bt + '([^' + bt + ']+)' + bt,
          params: ['name'],
        },
        {
          pkg: 'dsh-sample',
          property: 'badReason',
          regex: 'bad: ' + esc + '(x' + esc + ') => ' + bt + '([^' + bt + ']+)' + bt,
          params: ['x'],
        },
      ],
    }
    const configFile = path.join(dir, 'host-text.config.json')
    fs.writeFileSync(configFile, JSON.stringify(config))
    const out = path.join(dir, 'extract')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'host-text.json'), '{"entries":[{"sentinel":true}]}\n')
    const dry = runExtract('host-text.ts', [
      '--asar',
      archive,
      '--out',
      out,
      '--config',
      configFile,
      '--dry-run',
      '--list-unmatched',
    ])
    assert.equal(dry.status, 0)
    assert.match(dry.stdout, /unmatched language-map properties: 1/)
    assert.match(dry.stdout, /note/)
    assert.match(dry.stderr, /matched 2 times/)
    assert.match(dry.stderr, /computed interpolation/)
    assert.equal(fs.readFileSync(path.join(out, 'host-text.json'), 'utf8'), '{"entries":[{"sentinel":true}]}\n')
    const real = runExtract('host-text.ts', ['--asar', archive, '--out', out, '--config', configFile])
    assert.equal(real.status, 0)
    const data = JSON.parse(fs.readFileSync(path.join(out, 'host-text.json'), 'utf8')) as {
      entries: { file: string; property: string; template: string; params: string[]; computable: boolean }[]
    }
    const templates = data.entries.map((entry) => entry.template)
    assert.equal(templates.includes('Line\nA {name}'), true)
    assert.equal(templates.includes('LineB {name}'), true)
    const first = data.entries.find((entry) => entry.template === 'Line\nA {name}')
    assert.equal(first?.file, 'chunks/deep.js')
    assert.equal(first?.params.length, 1)
    const computed = data.entries.find((entry) => entry.computable)
    assert.equal(computed?.template, 'Hi ${unknown}')
    assert.equal(templates.some((template) => template.includes('本地')), false)
    const direct = data.entries.find((entry) => entry.template === 'Direct reason')
    assert.equal(direct?.property, 'displayReason')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('host-text warns distinctly for absent packages, missing markers and unmatched rules', () => {
  const dir = tempDir()
  try {
    const archive = writeAsar(dir, {
      'node_modules/@deepseek-ai/dsh-sample/lib/index.js':
        'const d = { displayReason: { en: "Reason text", zh: "原因" } };',
    })
    const config = {
      reasonPropertyPattern: 'reason',
      specialTemplates: [
        { pkg: 'missing-pkg', property: 'displayReason', regex: '(foo)', params: [] },
        {
          pkg: 'dsh-sample',
          property: 'displayReason',
          regex: '(bar)',
          params: [],
          requires: 'missingMarker',
        },
        { pkg: 'dsh-sample', property: 'displayReason', regex: '(baz)', params: [] },
      ],
    }
    const configFile = path.join(dir, 'host-text.config.json')
    fs.writeFileSync(configFile, JSON.stringify(config))
    const out = path.join(dir, 'extract')
    const result = runExtract('host-text.ts', ['--asar', archive, '--out', out, '--config', configFile])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /missing-pkg package not found in app\.asar/)
    assert.match(result.stderr, /required marker "missingMarker" absent/)
    assert.match(result.stderr, /special template not found/)
    assert.equal(fs.existsSync(path.join(out, 'host-text.json')), true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('host-text refuses empty extraction without overwriting host-text.json', () => {
  const dir = tempDir()
  try {
    const archive = writeAsar(dir, {
      'node_modules/@deepseek-ai/dsh-sample/lib/index.js': 'const x = 1;',
    })
    const configFile = path.join(dir, 'host-text.config.json')
    fs.writeFileSync(
      configFile,
      JSON.stringify({ reasonPropertyPattern: 'reason', specialTemplates: [] }),
    )
    const out = path.join(dir, 'extract')
    fs.mkdirSync(out, { recursive: true })
    fs.writeFileSync(path.join(out, 'host-text.json'), '{"entries":[{"sentinel":true}]}\n')
    const result = runExtract('host-text.ts', ['--asar', archive, '--out', out, '--config', configFile])
    assert.equal(result.status, 1)
    assert.match(result.stderr, /no entries/)
    assert.equal(fs.readFileSync(path.join(out, 'host-text.json'), 'utf8'), '{"entries":[{"sentinel":true}]}\n')
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('dicts recovers loop-form dictionaries and preserves the original parse error', () => {
  const dir = tempDir()
  try {
    const archive = writeAsar(dir, {
      'node_modules/@deepseek-ai/loop-pkg/lib/client.js':
        'const NS = "loop"; const DICTS = [["en", { hello: "Hello" }], ["zh", { hello: "你好" }]]; ' +
        'for (const [locale, dict] of DICTS) { locale.register(NS, locale, dict); }',
      'node_modules/@deepseek-ai/broken/lib/client.js': 'locale.register(UNKNOWN, "en", { ok: "OK" });',
      'node_modules/@deepseek-ai/good/lib/client.js':
        'const NS = "good"; locale.register(NS, { en: { ok: "OK" }, zh: { ok: "好" } });',
    })
    const out = path.join(dir, 'extract')
    const result = runExtract('dicts.ts', ['--asar', archive, '--out', out])
    assert.equal(result.status, 0)
    const dicts = JSON.parse(fs.readFileSync(path.join(out, 'dicts-v2.json'), 'utf8')) as {
      ns: string
      locale: string
      dict: Record<string, string>
    }[]
    assert.deepEqual(dicts.find((row) => row.ns === 'loop' && row.locale === 'en')?.dict, { hello: 'Hello' })
    assert.deepEqual(dicts.find((row) => row.ns === 'good' && row.locale === 'en')?.dict, { ok: 'OK' })
    const summary = fs.readFileSync(path.join(out, 'summary-v2.txt'), 'utf8')
    assert.match(summary, /recovered loop dictionaries \(DICTS\)/)
    assert.match(summary, /unresolved identifier UNKNOWN/)
    assert.doesNotMatch(summary, /ns not a string: undefined/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('check/upstream emits a JSON failure object when an extractor step fails', () => {
  const dir = tempDir()
  try {
    const result = spawnSync(
      process.execPath,
      [path.join(repoRoot, 'tools', 'check', 'upstream.ts'), '--asar', path.join(dir, 'missing.asar'), '--json'],
      { cwd: repoRoot, encoding: 'utf8' },
    )
    assert.equal(result.status, 1)
    const payload = JSON.parse(result.stdout) as { tool: string; ok: boolean; error: string }
    assert.equal(payload.tool, 'check/upstream')
    assert.equal(payload.ok, false)
    assert.match(payload.error, /cannot open app\.asar/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
