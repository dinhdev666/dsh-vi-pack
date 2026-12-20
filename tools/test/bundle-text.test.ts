import assert from 'node:assert/strict'
import test from 'node:test'
import { languageMaps, readBinding } from '../lib/bundle-text.ts'

test('languageMaps finds maps after spread and computed keys', () => {
  const source = 'const x = { ...base, [key]: compute(a, b), en: `Hello ${name}`, zh: "你好" };'
  const maps = languageMaps(source)
  assert.equal(maps.length, 1)
  assert.equal(maps[0].english.value, 'Hello {name}')
  assert.deepEqual(maps[0].english.params, ['name'])
})

test('languageMaps survives computed key with ternary value and spread string', () => {
  const source = 'const obj = { ..."ab", [key]: cond ? a : b, en: `Hi ${who}`, zh: "嗨" };'
  const maps = languageMaps(source)
  assert.equal(maps.length, 1)
  assert.equal(maps[0].english.value, 'Hi {who}')
  assert.deepEqual(maps[0].english.params, ['who'])
})

test('readBinding parses arrays and objects containing spread and computed keys', () => {
  const source = 'const DATA = [{ ...base, [key]: cond ? a : b, name: "pkg", meta: { en: "Title" } }, "plain"];'
  const value = readBinding(source, 'DATA')
  assert.equal(value?.kind, 'array')
  if (value?.kind !== 'array') return
  assert.equal(value.items.length, 2)
  const row = value.items[0]
  assert.equal(row.kind, 'object')
  if (row.kind !== 'object') return
  assert.deepEqual(row.entries.map(([key]) => key), ['name', 'meta'])
  const meta = row.entries[1][1]
  assert.equal(meta.kind, 'object')
  if (meta.kind === 'object') assert.equal(meta.entries[0][1].kind, 'string')
})

test('readBinding handles unicode and hex escapes in strings and templates', () => {
  const value = readBinding('const S = "A\\x42\\u0043\\n"; const T = `X\\tY\\x21`;', 'T')
  assert.equal(value?.kind, 'template')
  if (value?.kind === 'template') assert.equal(value.value, 'X\tY!')
  const s = readBinding('const S = "A\\x42\\u0043\\n";', 'S')
  assert.equal(s?.kind, 'string')
  if (s?.kind === 'string') assert.equal(s.value, 'ABC\n')
})
