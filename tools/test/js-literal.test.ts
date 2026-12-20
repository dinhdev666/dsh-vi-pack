import assert from 'node:assert/strict'
import test from 'node:test'
import { LiteralParser, collectDeclarations, parseLiteral, readCallArgs } from '../lib/js-literal.ts'

test('parseLiteral decodes escapes in strings and templates', () => {
  assert.equal(parseLiteral('"A\\x42\\u0043\\n\\u{1F600}"'), 'ABC\n😀')
  assert.equal(parseLiteral('`X\\tY\\x21\\n`'), 'X\tY!\n')
  assert.equal(parseLiteral('`a${1 + 2}b`'), 'a3b')
})

test('parseLiteral handles nested templates and comments', () => {
  assert.equal(parseLiteral('`outer ${`inner ${1}`} end`'), 'outer inner 1 end')
  const value = parseLiteral('/* leading */ { // line\n en: "Hi" }')
  assert(value !== null && typeof value === 'object' && !Array.isArray(value))
  assert.equal(value.en, 'Hi')
})

test('parseLiteral keeps __proto__ as an own data property', () => {
  const value = parseLiteral('{"__proto__":"x", "constructor":"y", en:"ok"}') as Record<string, unknown>
  assert.equal(Object.getPrototypeOf(value), null)
  assert.equal(Object.hasOwn(value, '__proto__'), true)
  assert.equal(value['__proto__'], 'x')
  assert.equal(value.constructor, 'y')
})

test('parseLiteral resolves declarations, spreads and computed keys', () => {
  const text = 'const NS = "demo"; const BASE = { en: "Base" }; const DICT = { ...BASE, ["k" + 1]: "v", trimmed: " x ".trim() }; const OUT = { NS, DICT };'
  const decls = collectDeclarations(text)
  const last = decls[decls.length - 1]
  const parser = new LiteralParser(text, decls, text.length)
  parser.pos = last.valueStart
  const out = parser.value() as Record<string, any>
  assert.equal(out.NS, 'demo')
  assert.equal(out.DICT.en, 'Base')
  assert.equal(out.DICT.k1, 'v')
  assert.equal(out.DICT.trimmed, 'x')
})

test('readCallArgs ignores punctuation in strings, templates, comments and regexes', () => {
  const text = 'locale.register(NS, { en: "a)b,c", zh: `x${fn({ a: 1, b: ")" })}y`, re: /a,b\\)/i }, /* ), */ dictFactory(1, 2))'
  const range = readCallArgs(text, text.indexOf('('))
  assert(range)
  const args = range.args.map(({ start, end }) => text.slice(start, end).trim())
  assert.equal(args.length, 3)
  assert.equal(args[0], 'NS')
  assert.match(args[2], /dictFactory\(1, 2\)$/)
  assert.match(args[1], /^\{\s*en:/)
})

test('readCallArgs returns null for an unterminated call', () => {
  assert.equal(readCallArgs('f(a, b', 1), null)
})

test('collectDeclarations finds const, let and var declarations only at statement boundaries', () => {
  const decls = collectDeclarations('const A = 1; let B = "x"; { var C = 2 } obj.const D = 3; const E = 4;')
  assert.deepEqual(decls.map((decl) => decl.id), ['A', 'B', 'C', 'E'])
})
