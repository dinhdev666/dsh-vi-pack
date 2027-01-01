import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { compareSnapshots, countChanges, loadSnapshot } from '../lib/upstream.ts'
import type { HostEntry, Snapshot } from '../lib/upstream.ts'

const hostEntry = (template: string, overrides: Partial<HostEntry> = {}): HostEntry => ({
  pkg: 'pkg',
  file: 'index.js',
  property: 'displayReason',
  template,
  params: [],
  computable: false,
  ...overrides,
})

const snapshot = (
  namespaces: Record<string, Record<string, string>>,
  meta: Snapshot['meta'],
  host: (string | HostEntry)[],
): Snapshot => {
  const entries = host.map((value) => (typeof value === 'string' ? hostEntry(value) : value))
  const hostEntries = new Map<string, HostEntry[]>()
  for (const entry of entries) {
    const list = hostEntries.get(entry.template)
    if (list) list.push(entry)
    else hostEntries.set(entry.template, [entry])
  }
  return {
    namespaces: new Map(Object.entries(namespaces).map(([ns, dict]) => [ns, new Map(Object.entries(dict))])),
    meta,
    host: new Set(entries.map((entry) => entry.template)),
    hostEntries,
  }
}

test('compareSnapshots reports namespace, key, meta and host drift deterministically', () => {
  const current = snapshot(
    { chat: { a: 'A', b: 'B' }, common: { x: 'X' } },
    new Map([['pkg', { title: 'Old', description: 'Same' }]]),
    ['reason old'],
  )
  const next = snapshot(
    { chat: { a: 'A2', c: 'C' }, fresh: { k: 'K' } },
    new Map([['pkg', { title: 'New', description: 'Same' }], ['added', { title: 'Added' }]]),
    ['reason old', 'reason new'],
  )
  const diff = compareSnapshots(current, next)
  assert.deepEqual(diff.namespacesAdded, ['fresh'])
  assert.deepEqual(diff.namespacesRemoved, ['common'])
  assert.deepEqual(diff.keysAdded, [{ ns: 'chat', key: 'c', value: 'C' }])
  assert.deepEqual(diff.keysRemoved, [{ ns: 'chat', key: 'b' }])
  assert.deepEqual(diff.keysChanged, [{ ns: 'chat', key: 'a', before: 'A', after: 'A2' }])
  assert.deepEqual(diff.metaAdded, ['added'])
  assert.deepEqual(diff.metaRemoved, [])
  assert.deepEqual(diff.metaChanged, [{ name: 'pkg', field: 'title', before: 'Old', after: 'New' }])
  assert.deepEqual(diff.hostAdded, ['reason new'])
  assert.deepEqual(diff.hostRemoved, [])
  assert.deepEqual(diff.hostChanged, [])
  assert.equal(countChanges(diff), 8)
})

test('compareSnapshots reports no drift for identical snapshots', () => {
  const current = snapshot({ chat: { a: 'A' } }, new Map([['pkg', { title: 'T' }]]), ['x'])
  const diff = compareSnapshots(current, current)
  assert.equal(countChanges(diff), 0)
})

test('compareSnapshots reports Host metadata-only drift', () => {
  const current = snapshot({}, new Map(), [hostEntry('Prompt', { params: ['a'], pkg: 'pkg-a' })])
  const next = snapshot({}, new Map(), [hostEntry('Prompt', { params: ['a', 'b'], pkg: 'pkg-b', property: 'other' })])
  const diff = compareSnapshots(current, next)
  assert.deepEqual(diff.hostAdded, [])
  assert.deepEqual(diff.hostRemoved, [])
  assert.equal(diff.hostChanged.length, 1)
  assert.equal(diff.hostChanged[0].template, 'Prompt')
  assert.equal(diff.hostChanged[0].before[0].pkg, 'pkg-a')
  assert.equal(diff.hostChanged[0].after[0].pkg, 'pkg-b')
  assert.equal(diff.hostChanged[0].after[0].params.length, 2)
  assert.equal(countChanges(diff), 1)
  const computable = snapshot({}, new Map(), [hostEntry('Prompt', { computable: true })])
  assert.equal(compareSnapshots(current, computable).hostChanged.length, 1)
})

test('compareSnapshots reports Chinese package text drift', () => {
  const current = snapshot({}, new Map([['pkg', { title: 'T', zhTitle: '旧' }]]), [])
  const next = snapshot({}, new Map([['pkg', { title: 'T', zhTitle: '新' }]]), [])
  const diff = compareSnapshots(current, next)
  assert.deepEqual(diff.metaChanged, [{ name: 'pkg', field: 'zhTitle', before: '旧', after: '新' }])
  assert.equal(countChanges(diff), 1)
})

test('loadSnapshot keeps full Host metadata and zh package text', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-snapshot-'))
  try {
    fs.mkdirSync(path.join(dir, 'en'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'manifest.json'), JSON.stringify([{ ns: 'chat', file: 'chat.json' }]))
    fs.writeFileSync(path.join(dir, 'en', 'chat.json'), JSON.stringify({ hello: 'Hello' }))
    fs.writeFileSync(
      path.join(dir, 'meta.json'),
      JSON.stringify({
        packages: [
          {
            name: 'pkg',
            title: { en: 'Title', zh: '标题' },
            description: { en: 'Desc', zh: '描述' },
          },
        ],
      }),
    )
    fs.writeFileSync(
      path.join(dir, 'host-text.json'),
      JSON.stringify({
        entries: [
          {
            pkg: 'pkg',
            file: 'chunks/index.js',
            property: 'displayReason',
            template: 'Hello {name}',
            params: ['name'],
            computable: false,
          },
        ],
      }),
    )
    const loaded = loadSnapshot(dir)
    assert.deepEqual(loaded.meta.get('pkg'), {
      title: 'Title',
      description: 'Desc',
      zhTitle: '标题',
      zhDescription: '描述',
    })
    assert.deepEqual(loaded.hostEntries.get('Hello {name}'), [
      {
        pkg: 'pkg',
        file: 'chunks/index.js',
        property: 'displayReason',
        template: 'Hello {name}',
        params: ['name'],
        computable: false,
      },
    ])
    assert.deepEqual([...loaded.host], ['Hello {name}'])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
