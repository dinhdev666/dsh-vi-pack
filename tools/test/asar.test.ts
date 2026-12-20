import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'
import { openAsarArchive, openUpstreamArchive } from '../lib/asar.ts'

/** Build a minimal modern-format app.asar with packed files. */
function writeFixture(dir: string, files: Record<string, string>): string {
  const entries = Object.entries(files)
  const headerFiles: Record<string, { size: number; offset: string }> = {}
  let offset = 0
  for (const [name, content] of entries) {
    headerFiles[name] = { size: Buffer.byteLength(content), offset: String(offset) }
    offset += Buffer.byteLength(content)
  }
  const header = JSON.stringify({ files: headerFiles })
  const jsonLength = Buffer.byteLength(header)
  const headerSize = 8 + jsonLength
  const total = 8 + headerSize + offset
  const buffer = Buffer.alloc(total)
  buffer.writeUInt32LE(4, 0)
  buffer.writeUInt32LE(headerSize, 4)
  buffer.writeUInt32LE(4 + jsonLength, 8)
  buffer.writeUInt32LE(jsonLength, 12)
  buffer.write(header, 16, 'utf8')
  let at = 8 + headerSize
  for (const [, content] of entries) {
    buffer.write(content, at, 'utf8')
    at += Buffer.byteLength(content)
  }
  const archive = path.join(dir, 'app.asar')
  fs.writeFileSync(archive, buffer)
  return archive
}

test('openAsarArchive reads packed files and close is idempotent', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-asar-'))
  try {
    const archive = writeFixture(dir, { 'a.txt': 'hello', 'b.txt': 'world' })
    const opened = openAsarArchive(archive)
    assert.equal(opened.readFile('a.txt'), 'hello')
    assert.equal(opened.readFile('b.txt'), 'world')
    assert.equal(opened.readFile('missing.txt'), undefined)
    assert.equal(opened.nodeAt('a.txt')?.size, 5)
    assert.equal(opened.nodeAt('b.txt')?.offset, '5')
    opened.close()
    opened.close()
    assert.throws(() => opened.readFile('a.txt'), /closed/i)
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('openAsarArchive reports truncated archives with app.asar context', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-asar-'))
  try {
    const archive = writeFixture(dir, { 'a.txt': 'hello' })
    const bytes = fs.readFileSync(archive)
    fs.writeFileSync(archive, bytes.subarray(0, 10))
    assert.throws(() => openAsarArchive(archive), /app\.asar/)
    fs.writeFileSync(archive, bytes.subarray(0, bytes.length - 2))
    const opened = openAsarArchive(archive)
    try {
      assert.throws(() => opened.readFile('a.txt'), /app\.asar/)
    } finally {
      opened.close()
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('openUpstreamArchive honors DSH_APP_ASAR and exposes close', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-asar-'))
  const previous = process.env.DSH_APP_ASAR
  try {
    const archive = writeFixture(dir, { 'x.json': '{"ok":true}' })
    process.env.DSH_APP_ASAR = archive
    const opened = openUpstreamArchive()
    assert.equal(opened.readFile('x.json'), '{"ok":true}')
    opened.close()
  } finally {
    if (previous === undefined) delete process.env.DSH_APP_ASAR
    else process.env.DSH_APP_ASAR = previous
    fs.rmSync(dir, { recursive: true, force: true })
  }
})

test('openAsarArchive parses a modern header whose JSON length low byte is `{` (0x7b)', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-asar-'))
  try {
    let chosen = ''
    for (let length = 1; length < 300; length++) {
      const name = 'f'.repeat(length)
      const header = JSON.stringify({ files: { [name]: { size: 1, offset: '0' } } })
      if (Buffer.byteLength(header) === 123) {
        chosen = name
        break
      }
    }
    assert.notEqual(chosen, '', 'fixture with a 123-byte JSON header exists')
    const archive = writeFixture(dir, { [chosen]: 'x' })
    assert.equal(fs.readFileSync(archive)[12], 0x7b)
    const opened = openAsarArchive(archive)
    try {
      assert.equal(opened.readFile(chosen), 'x')
    } finally {
      opened.close()
    }
  } finally {
    fs.rmSync(dir, { recursive: true, force: true })
  }
})
