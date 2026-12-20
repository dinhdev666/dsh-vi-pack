import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { compareText, isJsonObject, readJsonObject, unknownNamespaces } from '../lib/repo.ts'

test('compareText is deterministic by code unit', () => {
  assert.deepEqual(['b', 'A', 'a', 'ä', 'aa', 'a-b'].sort(compareText), ['A', 'a', 'a-b', 'aa', 'b', 'ä'])
  assert.equal(compareText('a', 'a'), 0)
  assert.equal(compareText('a', 'b'), -1)
  assert.equal(compareText('b', 'a'), 1)
})

test('isJsonObject rejects null, arrays and primitives', () => {
  assert.equal(isJsonObject({}), true)
  assert.equal(isJsonObject(Object.create(null)), true)
  for (const value of [null, undefined, [], ['x'], 'x', 1, true]) assert.equal(isJsonObject(value), false)
})

test('readJsonObject reports invalid JSON and non-object roots with the path', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-json-'))
  try {
    const invalid = path.join(dir, 'invalid.json')
    fs.writeFileSync(invalid, '{oops', 'utf8')
    assert.throws(() => readJsonObject(invalid), (error: unknown) => {
      assert(error instanceof Error)
      assert.match(error.message, /invalid\.json: invalid JSON/)
      return true
    })
    for (const text of ['null', '[]', '"x"', '1', 'true']) {
      const file = path.join(dir, 'shape.json')
      fs.writeFileSync(file, text, 'utf8')
      assert.throws(() => readJsonObject(file), (error: unknown) => {
        assert(error instanceof Error)
        assert.match(error.message, /shape\.json: top level must be a JSON object/)
        return true
      })
    }
    const ok = path.join(dir, 'ok.json')
    fs.writeFileSync(ok, '{"a":1}\n', 'utf8')
    assert.deepEqual(readJsonObject(ok), { a: 1 })
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('unknownNamespaces reports only names missing from the manifest', () => {
  const manifest = [
    { ns: 'chat', file: 'chat.json' },
    { ns: 'common', file: 'common.json' },
  ]
  assert.deepEqual(unknownNamespaces(manifest, []), [])
  assert.deepEqual(unknownNamespaces(manifest, ['chat', 'chatt', 'common']), ['chatt'])
})
