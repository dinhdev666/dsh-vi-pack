import assert from 'node:assert/strict'
import test from 'node:test'
import { CliUsageError, formatHelp, parseCli } from '../lib/cli.ts'
import type { CliDefinition } from '../lib/cli.ts'

const definition: CliDefinition = {
  usage: 'node tools/demo.ts [--json] [--out <path>] [item ...]',
  description: 'Demo command.',
  flags: ['json'],
  options: ['out'],
}

test('parseCli reads flags, options and positionals', () => {
  const parsed = parseCli(['--json', '--out', 'report.md', '--extra=other', 'alpha', 'beta'], {
    ...definition,
    options: ['out', 'extra'],
  })
  assert.equal(parsed.help, false)
  assert.equal(parsed.flags.has('json'), true)
  assert.equal(parsed.options.get('out'), 'report.md')
  assert.equal(parsed.options.get('extra'), 'other')
  assert.deepEqual(parsed.positionals, ['alpha', 'beta'])
  const equals = parseCli(['--out=report.md'], definition)
  assert.equal(equals.options.get('out'), 'report.md')
})

test('parseCli rejects unknown flags, bad values and duplicate options', () => {
  assert.throws(() => parseCli(['--nope'], definition), CliUsageError)
  assert.throws(() => parseCli(['-x'], definition), CliUsageError)
  assert.throws(() => parseCli(['--json=yes'], definition), /does not take a value/)
  assert.throws(() => parseCli(['--out'], definition), /requires a value/)
  assert.throws(() => parseCli(['--out='], definition), /requires a value/)
  assert.throws(() => parseCli(['--out', 'a', '--out', 'b'], definition), /more than once/)
  assert.throws(
    () => parseCli(['extra'], { ...definition, allowPositional: false }),
    /unexpected argument: extra/,
  )
  assert.deepEqual(parseCli(['-'], definition).positionals, ['-'])
})

test('parseCli treats --help and -h only before the end-of-options separator', () => {
  assert.equal(parseCli(['--help'], definition).help, true)
  assert.equal(parseCli(['-h'], definition).help, true)
  assert.equal(parseCli(['--json', '-h'], definition).help, true)
  const afterSeparator = parseCli(['--', '--help'], definition)
  assert.equal(afterSeparator.help, false)
  assert.deepEqual(afterSeparator.positionals, ['--help'])
  const shortAfter = parseCli(['--', '-h'], definition)
  assert.equal(shortAfter.help, false)
  assert.deepEqual(shortAfter.positionals, ['-h'])
  const optionValue = parseCli(['--out=--help'], definition)
  assert.equal(optionValue.help, false)
  assert.equal(optionValue.options.get('out'), '--help')
  // A bare --help in an option slot is not a value: the parser reports the missing value.
  assert.throws(() => parseCli(['--out', '--help'], definition), /requires a value/)
  assert.throws(
    () => parseCli(['--', 'extra'], { ...definition, allowPositional: false }),
    /unexpected argument/,
  )
})

test('formatHelp lists usage, description, flags and options', () => {
  const help = formatHelp(definition)
  assert.match(help, /^Usage: node tools\/demo\.ts/)
  assert.match(help, /Demo command\./)
  assert.match(help, /--help/)
  assert.match(help, /--json/)
  assert.match(help, /--out <value>/)
})
