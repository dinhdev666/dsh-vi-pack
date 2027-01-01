import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { checkJsonFile, checkJsonHygiene, findDuplicateJsonKeys } from '../lib/json-hygiene.ts'

test('findDuplicateJsonKeys reports duplicates at nested paths and array objects', () => {
  const text = '{"a":1,"b":{"x":1,"x":2},"arr":[{"k":1,"k":2},{"k":3}],"a":4}'
  assert.deepEqual(findDuplicateJsonKeys(text), ['b.x', 'arr[0].k', 'a'])
  assert.deepEqual(findDuplicateJsonKeys('{"a":{"b":1},"c":[1,2,{"d":"ok"}]}'), [])
})

test('checkJsonHygiene accepts canonical JSON and rejects formatting defects', () => {
  const value = { b: 1, a: [true, null, 'x'] }
  const canonical = JSON.stringify(value, null, 2) + '\n'
  assert.deepEqual(checkJsonHygiene(canonical, value), [])
  assert(checkJsonHygiene('\uFEFF' + canonical, value).some((issue) => /BOM/.test(issue)))
  assert(checkJsonHygiene(canonical.replace(/\n/g, '\r\n'), value).some((issue) => /CR/.test(issue)))
  assert(checkJsonHygiene(canonical.trimEnd(), value).some((issue) => /final newline/.test(issue)))
  assert(checkJsonHygiene(canonical + '\n', value).some((issue) => /more than one/.test(issue)))
  assert(checkJsonHygiene(canonical.replace('  "b": 1,', '  "b": 1,  '), value).some((issue) => /trailing whitespace/.test(issue)))
  assert(checkJsonHygiene(canonical.replace('  "b": 1,', '\t"b": 1,'), value).some((issue) => /tab/.test(issue)))
  assert(checkJsonHygiene(canonical.replace('"b": 1', '"b":  1'), value).some((issue) => /canonical/.test(issue)))
  assert(checkJsonHygiene('{"a":1,"a":2}\n', { a: 2 }).some((issue) => /duplicate key/.test(issue)))
})

test('checkJsonFile reports invalid JSON with its label', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-hygiene-'))
  try {
    const file = path.join(dir, 'broken.json')
    fs.writeFileSync(file, '{broken', 'utf8')
    const issues = checkJsonFile(file, 'broken.json')
    assert.equal(issues.length, 1)
    assert.match(issues[0], /^broken\.json: invalid JSON/)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('checkJsonFile reports a UTF-8 BOM as a hygiene issue instead of invalid JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-hygiene-'))
  try {
    const value = { b: 1, a: 'x' }
    const file = path.join(dir, 'bom.json')
    fs.writeFileSync(file, '\uFEFF' + JSON.stringify(value, null, 2) + '\n', 'utf8')
    const issues = checkJsonFile(file, 'bom.json')
    assert.deepEqual(issues, ['bom.json: contains a UTF-8 BOM'])
    const hygiene = checkJsonHygiene('\uFEFF' + JSON.stringify(value, null, 2) + '\n', value)
    assert.deepEqual(hygiene, ['contains a UTF-8 BOM'])
    assert(!hygiene.some((issue) => /cannot scan duplicate keys/.test(issue)))
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
