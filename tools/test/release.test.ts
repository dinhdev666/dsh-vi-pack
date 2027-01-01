import assert from 'node:assert/strict'
import test from 'node:test'
import { isReleaseKind, nextVersion, parseVersion } from '../lib/release.ts'

test('parseVersion accepts strict semver and rejects suffixes', () => {
  assert.deepEqual(parseVersion('1.4.0'), [1, 4, 0])
  assert.deepEqual(parseVersion('0.0.0'), [0, 0, 0])
  assert.throws(() => parseVersion('1.4'), /invalid version/)
  assert.throws(() => parseVersion('1.4.0-beta.1'), /invalid version/)
  assert.throws(() => parseVersion('v1.4.0'), /invalid version/)
})

test('parseVersion rejects leading zeros and unsafe numeric components', () => {
  for (const version of ['01.02.03', '1.02.3', '1.2.03', '0.0.01', '-1.0.0', '1.0.0 ']) {
    assert.throws(() => parseVersion(version), /invalid version/, version)
  }
  assert.throws(() => parseVersion('9007199254740992.0.0'), /safe integers/)
  assert.throws(() => parseVersion('1.9007199254740992.0'), /safe integers/)
  assert.throws(() => parseVersion('1.0.9007199254740992'), /safe integers/)
})

test('nextVersion bumps the requested component and resets lower ones', () => {
  assert.equal(nextVersion('1.4.0', 'patch'), '1.4.1')
  assert.equal(nextVersion('1.4.0', 'minor'), '1.5.0')
  assert.equal(nextVersion('1.4.0', 'major'), '2.0.0')
  assert.equal(nextVersion('9.9.9', 'major'), '10.0.0')
})

test('isReleaseKind only accepts the three supported kinds', () => {
  assert.equal(isReleaseKind('patch'), true)
  assert.equal(isReleaseKind('minor'), true)
  assert.equal(isReleaseKind('major'), true)
  assert.equal(isReleaseKind('prerelease'), false)
  assert.equal(isReleaseKind('1.4.1'), false)
})
