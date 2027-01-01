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

test('languageMaps keeps the enclosing property across a ternary branch colon', () => {
  const source = 'const o = { displayReason: cond ? x : { en: "Hi", zh: "嗨" }, other: { en: "Yo", zh: "哟" } };'
  const maps = languageMaps(source)
  assert.equal(maps.length, 2)
  assert.equal(maps.find((map) => map.english.value === 'Hi')?.property, 'displayReason')
  assert.equal(maps.find((map) => map.english.value === 'Yo')?.property, 'other')
})

test('readBinding parses deep objects with more than five keys without truncation', () => {
  const source =
    'const DATA = { k1: "v1", k2: "v2", k3: "v3", k4: "v4", k5: "v5", k6: "v6", k7: "v7", meta: { en: "Title", zh: "标题" } };'
  const value = readBinding(source, 'DATA')
  assert.equal(value?.kind, 'object')
  if (value?.kind !== 'object') return
  assert.deepEqual(value.entries.map(([key]) => key), ['k1', 'k2', 'k3', 'k4', 'k5', 'k6', 'k7', 'meta'])
  const meta = value.entries[7][1]
  assert.equal(meta.kind, 'object')
  if (meta.kind === 'object') assert.equal(meta.entries[0][1].kind, 'string')
})

test('readObject handles shorthand properties without consuming the closing brace', () => {
  const value = readBinding('const DATA = { a: "x", b }; const OTHER = "ok";', 'DATA')
  assert.equal(value?.kind, 'object')
  if (value?.kind !== 'object') return
  assert.deepEqual(value.entries.map(([key]) => key), ['a', 'b'])
  assert.equal(value.entries[1][1].kind, 'other')
  assert.equal(readBinding('const DATA = { a: "x", b }; const OTHER = "ok";', 'OTHER')?.kind, 'string')
})

test('readBinding requires a declaration keyword and ignores earlier property assignments', () => {
  const source = 'obj.OFFICIAL_ON_DEMAND_CATALOG = ["wrong"]; const OFFICIAL_ON_DEMAND_CATALOG = [{ packageName: "right" }];'
  const value = readBinding(source, 'OFFICIAL_ON_DEMAND_CATALOG')
  assert.equal(value?.kind, 'array')
  if (value?.kind !== 'array') return
  const row = value.items[0]
  assert.equal(row.kind, 'object')
  if (row.kind === 'object') {
    assert.equal(row.entries[0][0], 'packageName')
    assert.equal(row.entries[0][1].kind === 'string' ? row.entries[0][1].value : undefined, 'right')
  }
  const reassigned = readBinding(
    'OFFICIAL_ON_DEMAND_CATALOG = ["wrong"]; const OFFICIAL_ON_DEMAND_CATALOG = ["right"];',
    'OFFICIAL_ON_DEMAND_CATALOG',
  )
  assert.equal(reassigned?.kind, 'array')
  if (reassigned?.kind === 'array') {
    const first = reassigned.items[0]
    assert.equal(first.kind === 'string' ? first.value : undefined, 'right')
  }
})

test('templates keep computed interpolations raw instead of inventing placeholders', () => {
  const quoted = readBinding("const T = `Hi ${'foo'}`;", 'T')
  assert.equal(quoted?.kind, 'template')
  if (quoted?.kind === 'template') {
    assert.equal(quoted.value, "Hi ${'foo'}")
    assert.deepEqual(quoted.params, [])
  }
  const nested = readBinding('const T = `A ${`inner ${name}`} B`;', 'T')
  assert.equal(nested?.kind, 'template')
  if (nested?.kind === 'template') {
    assert.equal(nested.value, 'A ${`inner ${name}`} B')
    assert.deepEqual(nested.params, [])
  }
  const direct = readBinding('const T = `Hi ${name}`;', 'T')
  if (direct?.kind === 'template') {
    assert.equal(direct.value, 'Hi {name}')
    assert.deepEqual(direct.params, ['name'])
  }
})

test('languageMaps tolerates regex braces and unbalanced closing braces', () => {
  const source =
    'const o = { m: function() { if (x) /}/.test(y); }, reason: { en: "Hi", zh: "嗨" } };'
  const maps = languageMaps(source)
  assert.equal(maps.length, 1)
  assert.equal(maps[0].property, 'reason')
  assert.doesNotThrow(() => languageMaps('} const o = { reason: { en: "Hi", zh: "嗨" } };'))
})
