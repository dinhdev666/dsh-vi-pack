import assert from 'node:assert/strict'
import test from 'node:test'
import { compareSnapshots, countChanges } from '../lib/upstream.ts'
import type { Snapshot } from '../lib/upstream.ts'

const snapshot = (namespaces: Record<string, Record<string, string>>, meta: Snapshot['meta'], host: string[]): Snapshot => ({
  namespaces: new Map(Object.entries(namespaces).map(([ns, dict]) => [ns, new Map(Object.entries(dict))])),
  meta,
  host: new Set(host),
})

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
  assert.equal(countChanges(diff), 8)
})

test('compareSnapshots reports no drift for identical snapshots', () => {
  const current = snapshot({ chat: { a: 'A' } }, new Map([['pkg', { title: 'T' }]]), ['x'])
  const diff = compareSnapshots(current, current)
  assert.equal(countChanges(diff), 0)
})