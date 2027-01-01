import assert from 'node:assert/strict'
import test from 'node:test'
import { checkHostText, checkMetaText, metaCoverage } from '../lib/meta.ts'
import type { MetaPackage } from '../lib/meta.ts'

const pkg = (name: string, title: string, description?: string): MetaPackage => ({
  name,
  title: { en: title },
  ...(description === undefined ? {} : { description: { en: description } }),
})

test('checkMetaText mirrors validator rules for package text', () => {
  assert.deepEqual(checkMetaText('pkg', 'title', 'Tiêu đề gọn').problems, [])
  const bad = checkMetaText('pkg', 'description', '  Mô tả  lỗi 中文  ').problems
  assert(bad.some((line) => /leading or trailing whitespace/.test(line)))
  assert(bad.some((line) => /repeated whitespace/.test(line)))
  assert(bad.some((line) => /CJK/.test(line)))
  assert(checkMetaText('pkg', 'title', 'Có {placeholder}').problems.some((line) => /must not contain placeholders/.test(line)))
})

test('checkHostText rejects missing, extra, repeated and malformed placeholders', () => {
  const source = 'Denied: {reason}'
  assert.deepEqual(checkHostText(source, 'Từ chối: {reason}').problems, [])
  assert.deepEqual(checkHostText(source, 'Lý do {reason} cho {mode}').problems.length > 0, true)
  assert.deepEqual(checkHostText('A {x} B {x}', 'A {x} B {x}').problems.length > 0, true)
  assert.deepEqual(checkHostText(source, 'Từ chối: {reason').problems.length > 0, true)
  assert.deepEqual(checkHostText(source, 'Từ chối:  {reason}').problems.length > 0, true)
  assert.deepEqual(checkHostText(source, 'Từ chối: 中文 {reason}').problems.length > 0, true)
})

test('metaCoverage reports extra translations when source has no such field', () => {
  const packages = [pkg('a', 'Alpha', 'Description'), pkg('b', 'Beta')]
  const entries = new Map([
    ['a', { file: 'p1.json', entry: { title: 'An', description: 'Mô tả' } }],
    ['b', { file: 'p1.json', entry: { title: 'Bê', description: 'Thừa' } }],
  ])
  const coverage = metaCoverage(packages, entries)
  assert.deepEqual(coverage.extraFields.map((item) => `${item.pkg}:${item.role}`), ['b:description'])
  assert.equal(coverage.titles.get('Alpha'), 'An')
})

test('metaCoverage handles description-only packages and shared English text safely', () => {
  const packages: MetaPackage[] = [
    { name: 'only-desc', title: undefined as unknown as MetaPackage['title'], description: { en: 'Only description' } },
    pkg('one', 'Shared', 'Same'),
    pkg('two', 'Shared', 'Same'),
  ]
  const entries = new Map([
    ['only-desc', { file: 'p1.json', entry: { title: 'Chỉ mô tả', description: 'Chỉ mô tả thôi' } }],
    ['one', { file: 'p1.json', entry: { title: 'Dùng chung', description: 'Giống nhau' } }],
    ['two', { file: 'p1.json', entry: { title: 'Dùng chung', description: 'Giống nhau' } }],
  ])
  const coverage = metaCoverage(packages, entries)
  assert.deepEqual(coverage.missingTitles, [])
  assert.deepEqual(coverage.extraFields.map((item) => `${item.pkg}:${item.role}`), ['only-desc:title'])
  assert.equal(coverage.descriptions.get('Only description'), 'Chỉ mô tả thôi')
  assert.equal(coverage.conflicts.length, 0)
})

test('metaCoverage reports wrong-type optional fields even when the source has no such field', () => {
  const packages: MetaPackage[] = [{ name: 'bare' }, { name: 'with-title', title: { en: 'Title' } }]
  const entries = new Map([
    ['bare', { file: 'p1.json', entry: { title: 42 as unknown as string, description: null as unknown as string } }],
    ['with-title', { file: 'p1.json', entry: { title: 7 as unknown as string } }],
  ])
  const coverage = metaCoverage(packages, entries)
  assert.deepEqual(
    coverage.extraFields.map((item) => `${item.pkg}:${item.role}`),
    ['bare:title', 'bare:description'],
  )
  assert.deepEqual(coverage.missingTitles.map((pkg) => pkg.name), ['with-title'])
})

test('metaCoverage detects English strings used as both title and description with different wording', () => {
  const packages: MetaPackage[] = [
    pkg('title-owner', 'Shared label'),
    { name: 'description-owner', description: { en: 'Shared label' } },
  ]
  const entries = new Map([
    ['title-owner', { file: 'p1.json', entry: { title: 'Nhãn' } }],
    ['description-owner', { file: 'p1.json', entry: { title: 'Chủ mô tả', description: 'Mô tả' } }],
  ])
  const coverage = metaCoverage(packages, entries)
  assert.deepEqual(coverage.collisions, [{ english: 'Shared label', title: 'Nhãn', description: 'Mô tả' }])
  const same = new Map([
    ['title-owner', { file: 'p1.json', entry: { title: 'Nhãn' } }],
    ['description-owner', { file: 'p1.json', entry: { title: 'Chủ mô tả', description: 'Nhãn' } }],
  ])
  assert.deepEqual(metaCoverage(packages, same).collisions, [])
})
