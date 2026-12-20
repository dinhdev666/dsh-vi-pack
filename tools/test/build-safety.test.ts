import assert from 'node:assert/strict'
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
