import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { COMMIT_SUBJECT_MAX_LENGTH, COMMIT_TYPES, checkCommitMessage } from '../lib/commits.ts'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

function run(script: string, args: string[] = []) {
  const result = spawnSync(process.execPath, [path.join(ROOT, script), ...args], { cwd: ROOT, encoding: 'utf8' })
  return { status: result.status, stdout: result.stdout, stderr: result.stderr }
}

test('commit message validator accepts all documented Conventional Commit forms', () => {
  for (const type of COMMIT_TYPES) assert.deepEqual(checkCommitMessage(`${type}: do the thing\n`), [])
  assert.deepEqual(checkCommitMessage('feat(locale): cover DSH 0.4.0-alpha.2 — 91 namespaces\n'), [])
  assert.deepEqual(checkCommitMessage('fix(client)!: change the overlay lifecycle\n\nBREAKING CHANGE: callers must dispose.\n'), [])
  assert.deepEqual(checkCommitMessage(`feat(tools): ${'x'.repeat(COMMIT_SUBJECT_MAX_LENGTH - 'feat(tools): '.length)}\n`), [])
})

test('commit message validator rejects non-conventional headers and merge commits', () => {
  assert.match(checkCommitMessage('Merge pull request #3 from dinhdev666/feat/x\n')[0], /merge commits are not exempt/)
  assert.match(checkCommitMessage('Update README\n')[0], /expected "<type>\(<scope>\): <imperative summary>"/)
  assert.match(checkCommitMessage('feature(locale): add a thing\n')[0], /unsupported type "feature"/)
  assert.match(checkCommitMessage('feat(Locale): add a thing\n')[0], /invalid scope "Locale"/)
  assert.match(checkCommitMessage('feat(locale):add a thing\n')[0], /expected "<type>\(<scope>\): <imperative summary>"/)
  assert.match(checkCommitMessage('feat(locale):   \n')[0], /summary after ": " is empty/)
  assert.match(checkCommitMessage('feat(locale): add a thing \n')[0], /leading or trailing whitespace/)
  assert.match(checkCommitMessage(`feat(locale): ${'x'.repeat(COMMIT_SUBJECT_MAX_LENGTH)}\n`)[0], /maximum 72/)
  assert.deepEqual(checkCommitMessage(''), ['commit message is empty'])
})

test('validate/commits CLI checks a commit range and emits JSON', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-commits-'))
  try {
    fs.cpSync(path.join(ROOT, 'tools'), path.join(dir, 'tools'), { recursive: true })
    const git = (args: string[]) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' })
    assert.equal(git(['init', '-q']).status, 0)
    assert.equal(git(['config', 'user.email', 'test@example.com']).status, 0)
    assert.equal(git(['config', 'user.name', 'Test']).status, 0)
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n')
    assert.equal(git(['add', 'a.txt']).status, 0)
    assert.equal(git(['commit', '-q', '-m', 'feat(test): valid first commit']).status, 0)
    const result = spawnSync(process.execPath, [path.join(dir, 'tools/validate/commits.ts'), '--json', 'HEAD'], {
      cwd: dir,
      encoding: 'utf8',
    })
    assert.equal(result.status, 0, result.stderr)
    const parsed = JSON.parse(result.stdout) as { tool: string; ok: boolean; range: string; checked: number; problems: string[] }
    assert.equal(parsed.tool, 'validate/commits')
    assert.equal(parsed.ok, true)
    assert.equal(parsed.range, 'HEAD')
    assert.equal(parsed.checked, 1)
    assert.deepEqual(parsed.problems, [])
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('validate/commits CLI rejects extra arguments and invalid revision ranges', () => {
  const extra = run('tools/validate/commits.ts', ['HEAD', 'HEAD'])
  assert.equal(extra.status, 2)
  assert.match(extra.stderr, /expected at most one revision range/)
  const invalid = run('tools/validate/commits.ts', ['no-such-ref..HEAD'])
  assert.equal(invalid.status, 1)
  assert.match(invalid.stderr, /invalid revision range/)
})

test('validate/commits CLI fails on a non-conventional commit in a range', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-commits-'))
  try {
    fs.cpSync(path.join(ROOT, 'tools'), path.join(dir, 'tools'), { recursive: true })
    const git = (args: string[]) => spawnSync('git', args, { cwd: dir, encoding: 'utf8' })
    assert.equal(git(['init', '-q']).status, 0)
    assert.equal(git(['config', 'user.email', 'test@example.com']).status, 0)
    assert.equal(git(['config', 'user.name', 'Test']).status, 0)
    fs.writeFileSync(path.join(dir, 'a.txt'), 'one\n')
    assert.equal(git(['add', 'a.txt']).status, 0)
    assert.equal(git(['commit', '-q', '-m', 'feat(test): valid first commit']).status, 0)
    const base = git(['rev-parse', 'HEAD']).stdout.trim()
    fs.writeFileSync(path.join(dir, 'a.txt'), 'two\n')
    assert.equal(git(['add', 'a.txt']).status, 0)
    assert.equal(git(['commit', '-q', '-m', 'Merge pull request #9 from example/branch']).status, 0)

    const result = spawnSync(process.execPath, [path.join(dir, 'tools/validate/commits.ts'), `${base}..HEAD`], {
      cwd: dir,
      encoding: 'utf8',
    })
    assert.equal(result.status, 1)
    assert.match(result.stderr, /merge commits are not exempt/)
    const json = spawnSync(
      process.execPath,
      [path.join(dir, 'tools/validate/commits.ts'), '--json', `${base}..HEAD`],
      { cwd: dir, encoding: 'utf8' },
    )
    assert.equal(json.status, 1)
    const parsed = JSON.parse(json.stdout) as { ok: boolean; checked: number; problems: string[] }
    assert.equal(parsed.ok, false)
    assert.equal(parsed.checked, 1)
    assert.equal(parsed.problems.length, 1)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
