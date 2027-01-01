import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { loadVariantRules, staleVariantRules, unapprovedGroups } from '../lib/variants.ts'
import type { VariantGroup, VariantRule } from '../lib/variants.ts'

function withVariants(variants: unknown): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-variants-'))
  const file = path.join(dir, 'translation-variants.json')
  fs.writeFileSync(file, typeof variants === 'string' ? variants : JSON.stringify({ variants }, null, 2) + '\n', 'utf8')
  return file
}

test('loadVariantRules returns an empty map when the file is absent and parses valid rules', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-variants-'))
  try {
    assert.equal(loadVariantRules(path.join(dir, 'missing.json')).size, 0)
    const file = withVariants([{ english: 'Compact', allow: ['Gọn', 'Nén'], reason: 'Display vs command.' }])
    try {
      const rules = loadVariantRules(file)
      assert.equal(rules.size, 1)
      const rule = rules.get('Compact')
      assert(rule)
      assert.deepEqual([...rule.allow].sort(), ['Gọn', 'Nén'])
      assert.equal(rule.reason, 'Display vs command.')
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true })
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('loadVariantRules rejects duplicate English keys and empty allow entries', () => {
  const duplicate = withVariants([
    { english: 'Compact', allow: ['Gọn'], reason: 'one' },
    { english: 'Compact', allow: ['Nén'], reason: 'two' },
  ])
  try {
    assert.throws(() => loadVariantRules(duplicate), /duplicated/)
  } finally {
    fs.rmSync(path.dirname(duplicate), { recursive: true, force: true })
  }
  for (const allow of [['Gọn', ''], ['Gọn', '   '], []]) {
    const file = withVariants([{ english: 'Compact', allow, reason: 'r' }])
    try {
      assert.throws(() => loadVariantRules(file), /allow/)
    } finally {
      fs.rmSync(path.dirname(file), { recursive: true, force: true })
    }
  }
  const malformed = withVariants('{broken')
  try {
    assert.throws(() => loadVariantRules(malformed), /invalid JSON/)
  } finally {
    fs.rmSync(path.dirname(malformed), { recursive: true, force: true })
  }
})

test('unapprovedGroups only accepts groups fully covered by the allowlist', () => {
  const rules = new Map<string, VariantRule>([
    ['Compact', { english: 'Compact', allow: new Set(['Gọn', 'Nén']), reason: 'r' }],
  ])
  const groups: VariantGroup[] = [
    { english: 'Compact', values: ['Gọn', 'Nén'] },
    { english: 'Compact', values: ['Gọn', 'Thu gọn'] },
    { english: 'Remove', values: ['Gỡ', 'Xóa'] },
  ]
  assert.deepEqual(unapprovedGroups(groups, rules).map((group) => group.values), [['Gọn', 'Thu gọn'], ['Gỡ', 'Xóa']])
})

test('staleVariantRules reports unused allow values and rules with no matching group', () => {
  const rules = new Map<string, VariantRule>([
    ['Used', { english: 'Used', allow: new Set(['A', 'B']), reason: 'used' }],
    ['Partial', { english: 'Partial', allow: new Set(['C', 'D']), reason: 'partial' }],
    ['Gone', { english: 'Gone', allow: new Set(['E', 'F']), reason: 'gone' }],
  ])
  const groups: VariantGroup[] = [
    { english: 'Used', values: ['A', 'B'] },
    { english: 'Partial', values: ['C'] },
  ]
  const stale = staleVariantRules(groups, rules)
  assert.deepEqual(
    stale.map((rule) => ({ english: rule.english, unused: rule.unusedAllow })),
    [
      { english: 'Partial', unused: ['D'] },
      { english: 'Gone', unused: ['E', 'F'] },
    ],
  )
  assert.deepEqual(staleVariantRules(groups, new Map()), [])
})
