import assert from 'node:assert/strict'
import test from 'node:test'
import {
  CJK_META,
  CJK_VI,
  hasNoLetters,
  isTokenOnly,
  placeholderKey,
  placeholderNames,
  stripPlaceholders,
} from '../lib/text.ts'

test('placeholderKey compares names order-independently and supports both brace forms', () => {
  assert.equal(placeholderKey('{count} of {total}'), 'count|total')
  assert.equal(placeholderKey('{total} of {count}'), 'count|total')
  assert.equal(placeholderKey('{{ name }} and {{name}}'), 'name|name')
  assert.equal(placeholderKey('no placeholders'), '')
})

test('placeholderNames only reads single-brace Host names and sorts them', () => {
  assert.deepEqual(placeholderNames('Allow {mode} for {host} on {$directory}'), ['$directory', 'host', 'mode'])
  assert.deepEqual(placeholderNames('no names'), [])
})

test('stripPlaceholders and hasNoLetters classify punctuation-only values', () => {
  assert.equal(stripPlaceholders('{percent}%', ''), '%')
  assert.equal(hasNoLetters('{percent}%'), true)
  assert.equal(hasNoLetters('Lưu {name}'), false)
})

test('isTokenOnly accepts paths, identifiers, URLs and technical words', () => {
  for (const value of [
    'https://example.com/a?b=1',
    'dsh-plugin-whale-pet',
    'index.json',
    'userData/keybindings.json',
    'T/S',
    'snake_case_name',
    'dsh',
    'JSON',
    '{version}',
    'workspace',
  ]) {
    assert.equal(isTokenOnly(value), true, value)
  }
})

test('isTokenOnly rejects hyphenated English prose and dotted sentences', () => {
  for (const value of ['click-to-copy', 'user-only', 'one-shot', 'Double-click', 'Auto-merge', 'Imported.', 'click to copy']) {
    assert.equal(isTokenOnly(value), false, value)
  }
})

test('CJK_VI and CJK_META keep their intentional range difference', () => {
  // U+2E80 (CJK radicals supplement) is rejected only by the metadata validator range.
  assert.equal(CJK_VI.test('\u2E80'), false)
  assert.equal(CJK_META.test('\u2E80'), true)
  // U+3000 (CJK symbols and punctuation) starts the shared rejection range.
  assert.equal(CJK_VI.test('\u3000'), true)
  assert.equal(CJK_META.test('\u3000'), true)
  for (const sample of ['中文', '日本語', 'ひらがな', 'ＡＢＣ']) {
    assert.equal(CJK_VI.test(sample), true, sample)
    assert.equal(CJK_META.test(sample), true, sample)
  }
  for (const sample of ['Tiếng Việt', 'Đã lưu', '…']) {
    assert.equal(CJK_VI.test(sample), false, sample)
    assert.equal(CJK_META.test(sample), false, sample)
  }
})
