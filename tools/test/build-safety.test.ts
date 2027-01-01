import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function makeFixture(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-build-'))
  for (const entry of ['tools', 'src', 'extract', 'vi-packs', 'vi-meta', 'plugin', 'package.json', 'tsconfig.json', 'tsconfig.build.json', 'translation-variants.json']) {
    fs.cpSync(path.join(ROOT, entry), path.join(dir, entry), { recursive: true })
  }
  fs.symlinkSync(path.join(ROOT, 'node_modules'), path.join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir')
  return dir
}

interface BuiltData {
  DICTIONARIES: Record<string, Record<string, string>>
  HOST_TEXT: Record<string, string>
  META_TITLES: Record<string, string>
  META_DESCRIPTIONS: Record<string, string>
}

const runBuild = (dir: string, ...args: string[]) =>
  spawnSync(process.execPath, [path.join(dir, 'tools/build/client.ts'), ...args], { cwd: dir, encoding: 'utf8' })

const chunkNamesIn = (dir: string): string[] =>
  fs.readdirSync(path.join(dir, 'plugin')).filter((name) => /^client\.data\.[0-9a-f]{12}\.js$/.test(name))

function readChunkData(file: string): BuiltData {
  let registration: { factory: () => unknown } | undefined
  vm.runInNewContext(fs.readFileSync(file, 'utf8'), {
    window: { __ModuleLoader__: { load: (definition: { factory: () => unknown }) => { registration = definition } } },
    console: { warn: () => {} },
  })
  assert(registration, 'the chunk registers a factory')
  return registration.factory() as BuiltData
}

test('generated chunk preserves a __proto__ package title as an own data property', () => {
  const dir = makeFixture()
  try {
    const file = path.join(dir, 'extract/meta.json')
    const data = JSON.parse(fs.readFileSync(file, 'utf8')) as { packages: { title?: { en?: string } }[] }
    data.packages[0].title = { ...(data.packages[0].title ?? {}), en: '__proto__' }
    fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8')
    const built = spawnSync(process.execPath, [path.join(dir, 'tools/build/client.ts')], { cwd: dir, encoding: 'utf8' })
    assert.equal(built.status, 0, built.stderr || built.stdout)
    const chunks = fs.readdirSync(path.join(dir, 'plugin')).filter((name) => /^client\.data\.[0-9a-f]{12}\.js$/.test(name))
    assert.equal(chunks.length, 1)
    const chunkSource = fs.readFileSync(path.join(dir, 'plugin', chunks[0]), 'utf8')
    let registration: { factory: () => unknown } | undefined
    vm.runInNewContext(chunkSource, {
      window: { __ModuleLoader__: { load: (definition: { factory: () => unknown }) => { registration = definition } } },
      console: { warn: () => {} },
    })
    assert(registration)
    const chunkData = registration.factory() as { META_TITLES: Record<string, string>; META_DESCRIPTIONS: Record<string, string> }
    assert.equal(Object.hasOwn(chunkData.META_TITLES, '__proto__'), true)
    assert.equal(typeof chunkData.META_TITLES['__proto__'], 'string')
    assert.notEqual(chunkData.META_TITLES['__proto__'], '')
    assert.notEqual(Object.getPrototypeOf(chunkData.META_TITLES), null)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('validator and builder both ignore an empty optional description when the source has none', () => {
  const dir = makeFixture()
  try {
    const meta = JSON.parse(fs.readFileSync(path.join(dir, 'extract/meta.json'), 'utf8')) as { packages: { name: string; description?: unknown }[] }
    const target = meta.packages.find((pkg) => !pkg.description)
    assert(target, 'snapshot has a package without a description')
    const files = fs.readdirSync(path.join(dir, 'vi-meta')).filter((name) => /^packages-.*\.json$/.test(name))
    let changed = false
    for (const name of files) {
      const file = path.join(dir, 'vi-meta', name)
      const data = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, { title: string; description?: string }>
      if (!Object.hasOwn(data, target.name)) continue
      data[target.name].description = ''
      fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf8')
      changed = true
      break
    }
    assert(changed, 'found the target package in a vi-meta part file')
    const validated = spawnSync(process.execPath, [path.join(dir, 'tools/validate/meta.ts')], { cwd: dir, encoding: 'utf8' })
    assert.equal(validated.status, 0, validated.stderr || validated.stdout)
    const built = spawnSync(process.execPath, [path.join(dir, 'tools/build/client.ts')], { cwd: dir, encoding: 'utf8' })
    assert.equal(built.status, 0, built.stderr || built.stdout)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('build names the chunk by its data hash, removes stale revisions and keeps exact key order', () => {
  const dir = makeFixture()
  try {
    const stale = path.join(dir, 'plugin/client.data.000000000000.js')
    fs.writeFileSync(stale, '// stale revision\n', 'utf8')
    const first = runBuild(dir)
    assert.equal(first.status, 0, first.stderr || first.stdout)
    assert.equal(fs.existsSync(stale), false, 'the stale chunk revision is removed')
    const firstChunks = chunkNamesIn(dir)
    assert.equal(firstChunks.length, 1)
    const chunkFile = path.join(dir, 'plugin', firstChunks[0])
    const chunkSource = fs.readFileSync(chunkFile, 'utf8')
    const embedded = /factory: \(\) => JSON\.parse\(("(?:[^"\\]|\\.)*")\)/.exec(chunkSource)
    assert(embedded, 'the chunk embeds its data JSON')
    const dataJson = JSON.parse(embedded[1]) as string
    const revision = createHash('sha1').update(dataJson).digest('hex').slice(0, 12)
    assert.equal(firstChunks[0], `client.data.${revision}.js`)
    assert(chunkSource.includes(`chunk: ${JSON.stringify(firstChunks[0])}`), 'the chunk key has no ./ prefix')
    const client = fs.readFileSync(path.join(dir, 'plugin/client.js'), 'utf8')
    assert(client.includes(`const DATA_CHUNK = ${JSON.stringify('./' + firstChunks[0])};`), 'the entry names the ./ specifier')
    assert(client.includes('require.async(DATA_CHUNK)'), 'the entry loads the chunk through require.async')
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'extract/manifest.json'), 'utf8')) as { ns: string; file: string }[]
    const chunkData = readChunkData(chunkFile)
    assert.equal(Object.keys(chunkData.DICTIONARIES).length, manifest.length)
    for (const entry of manifest) {
      const en = JSON.parse(fs.readFileSync(path.join(dir, 'extract/en', entry.file), 'utf8')) as Record<string, string>
      assert.deepEqual(Object.keys(chunkData.DICTIONARIES[entry.ns]), Object.keys(en), `${entry.ns}: key parity and order`)
    }
    const packFile = path.join(dir, 'vi-packs/chat.json')
    const pack = JSON.parse(fs.readFileSync(packFile, 'utf8')) as Record<string, string>
    const firstKey = Object.keys(pack).find((key) => pack[key].trim() !== '')
    assert(firstKey, 'chat has a non-empty value to edit')
    pack[firstKey] = pack[firstKey] + ' (sửa)'
    fs.writeFileSync(packFile, JSON.stringify(pack, null, 2) + '\n', 'utf8')
    const second = runBuild(dir)
    assert.equal(second.status, 0, second.stderr || second.stdout)
    const secondChunks = chunkNamesIn(dir)
    assert.equal(secondChunks.length, 1)
    assert.notEqual(secondChunks[0], firstChunks[0], 'a data change renames the chunk')
    assert.equal(fs.existsSync(chunkFile), false, 'the previous revision is deleted')
    assert.equal(fs.existsSync(path.join(dir, 'plugin', secondChunks[0])), true)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('--allow-missing skips only absent namespace pack files and reports the count', () => {
  const dir = makeFixture()
  try {
    const manifest = JSON.parse(fs.readFileSync(path.join(dir, 'extract/manifest.json'), 'utf8')) as { ns: string; file: string }[]
    const victim = manifest[manifest.length - 1]
    fs.rmSync(path.join(dir, 'vi-packs', victim.file))
    const strict = runBuild(dir)
    assert.equal(strict.status, 1)
    assert.match(strict.stderr, /missing vi-packs\//)
    const partial = runBuild(dir, '--allow-missing')
    assert.equal(partial.status, 0, partial.stderr || partial.stdout)
    assert.match(partial.stderr, /partial build — skipped 1 namespace\(s\)/)
    assert(partial.stderr.includes(`skipped: missing vi-packs/${victim.file}`), partial.stderr)
    assert.doesNotMatch(partial.stderr, /problem\(s\)/)
    const chunks = chunkNamesIn(dir)
    assert.equal(chunks.length, 1)
    const chunkData = readChunkData(path.join(dir, 'plugin', chunks[0]))
    assert.equal(Object.hasOwn(chunkData.DICTIONARIES, victim.ns), false, 'the skipped namespace is not shipped')
    assert.equal(Object.keys(chunkData.DICTIONARIES).length, manifest.length - 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('--allow-missing keeps missing keys, missing overlays and malformed packs fatal', () => {
  const dir = makeFixture()
  try {
    const packFile = path.join(dir, 'vi-packs/chat.json')
    const originalPack = fs.readFileSync(packFile, 'utf8')
    const pack = JSON.parse(originalPack) as Record<string, string>
    const key = Object.keys(pack).find((name) => pack[name].trim() !== '')
    assert(key, 'chat has a non-empty value to remove')
    delete pack[key]
    fs.writeFileSync(packFile, JSON.stringify(pack, null, 2) + '\n', 'utf8')
    const missingKey = runBuild(dir, '--allow-missing')
    assert.equal(missingKey.status, 1)
    assert.match(missingKey.stderr, new RegExp(`chat: missing key ${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`))
    fs.writeFileSync(packFile, originalPack, 'utf8')
    const hostFile = path.join(dir, 'vi-meta/host-text.json')
    const host = JSON.parse(fs.readFileSync(hostFile, 'utf8')) as Record<string, string>
    delete host[Object.keys(host)[0]]
    fs.writeFileSync(hostFile, JSON.stringify(host, null, 2) + '\n', 'utf8')
    const missingHost = runBuild(dir, '--allow-missing')
    assert.equal(missingHost.status, 1)
    assert.match(missingHost.stderr, /host text: no Vietnamese translation/)
    fs.writeFileSync(packFile, '{ not json\n', 'utf8')
    const malformed = runBuild(dir, '--allow-missing')
    assert.equal(malformed.status, 1)
    assert.match(malformed.stderr, /vi-packs\/chat\.json.*invalid JSON/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('build refuses to overwrite artifacts with an empty translation bundle', () => {
  const dir = makeFixture()
  try {
    const manifestFile = path.join(dir, 'extract/manifest.json')
    const originalManifest = fs.readFileSync(manifestFile, 'utf8')
    const before = fs.readFileSync(path.join(dir, 'plugin/client.js'), 'utf8')
    const chunksBefore = chunkNamesIn(dir)
    fs.writeFileSync(manifestFile, '[]\n', 'utf8')
    const emptyManifest = runBuild(dir)
    assert.equal(emptyManifest.status, 1)
    assert.match(emptyManifest.stderr, /refusing to write an empty translation bundle/)
    assert.equal(fs.readFileSync(path.join(dir, 'plugin/client.js'), 'utf8'), before)
    assert.deepEqual(chunkNamesIn(dir), chunksBefore)
    fs.writeFileSync(manifestFile, originalManifest, 'utf8')
    for (const name of fs.readdirSync(path.join(dir, 'vi-packs'))) {
      if (name.endsWith('.json')) fs.rmSync(path.join(dir, 'vi-packs', name))
    }
    const noPacks = runBuild(dir, '--allow-missing')
    assert.equal(noPacks.status, 1)
    assert.match(noPacks.stderr, /refusing to write an empty translation bundle/)
    assert.equal(fs.readFileSync(path.join(dir, 'plugin/client.js'), 'utf8'), before)
    assert.deepEqual(chunkNamesIn(dir), chunksBefore)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
