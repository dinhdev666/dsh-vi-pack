// Shared app.asar access for the extraction scripts: auto-detection of the installed build and a
// plain node:fs archive reader. Runs under plain node; extracts nothing at import time.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

/** One node of the archive directory header, as `app.asar` records it. */
interface AsarNode {
  files?: Record<string, AsarNode>
  size?: number | string
  offset?: number | string
  unpacked?: boolean
}

/** An opened archive: nodes by archive-relative path, and file reads by the same path. */
export interface AsarArchive {
  nodeAt: (relPath: string) => AsarNode | undefined
  readFile: (relPath: string) => string | undefined
  close: () => void
}

/** Every file path under one archive directory, recursively, sorted deterministically. */
export function listArchiveFiles(archive: AsarArchive, dir: string): string[] {
  const files: string[] = []
  const walk = (current: string): void => {
    const node = archive.nodeAt(current)
    if (!node?.files) return
    for (const [name, child] of Object.entries(node.files)) {
      const childPath = `${current}/${name}`
      if (child.files) walk(childPath)
      else files.push(childPath)
    }
  }
  walk(dir)
  return files.sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
}

// Package roots DSH ships inside app.asar, in the order the metadata extractors walk them.
export const UPSTREAM_ROOTS: string[] = ['node_modules/@deepseek-ai', 'dsh/node_modules/@deepseek-ai']

// Resolve the installed app.asar or exit with the standard "not found" message. The extraction
// scripts share this guard, either directly or through `openUpstreamArchive()`.
export function requireAppAsar(): string {
  const tried = candidateAsars()
  const appAsar = tried.find((candidate) => fs.existsSync(candidate))
  if (!appAsar || !fs.existsSync(appAsar)) {
    console.error('Could not find the installed DeepSeek Harness app.asar.')
    for (const candidate of tried) console.error(`  tried: ${candidate}`)
    console.error('Set DSH_APP_ASAR or pass --asar <path> when DSH lives somewhere else.')
    process.exit(1)
  }
  return appAsar
}

// Candidate app.asar paths in priority order: explicit env override, then platform defaults.
function candidateAsars(): string[] {
  if (process.env.DSH_APP_ASAR) return [path.resolve(process.env.DSH_APP_ASAR)]
  if (process.platform === 'win32') {
    return [
      path.join(
        process.env.LOCALAPPDATA || path.join(os.homedir(), 'AppData', 'Local'),
        'Programs',
        'DeepSeek Harness',
        'resources',
        'app.asar',
      ),
      path.join(
        process.env.ProgramFiles || 'C:\\Program Files',
        'DeepSeek Harness',
        'resources',
        'app.asar',
      ),
    ]
  }
  if (process.platform === 'darwin') {
    return [
      '/Applications/DeepSeek Harness.app/Contents/Resources/app.asar',
      path.join(os.homedir(), 'Applications', 'DeepSeek Harness.app', 'Contents', 'Resources', 'app.asar'),
    ]
  }
  const dataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), '.local', 'share')
  return [
    '/opt/DeepSeek Harness/resources/app.asar',
    '/usr/lib/deepseek-harness/resources/app.asar',
    path.join(dataHome, 'deepseek-harness', 'resources', 'app.asar'),
    path.join(dataHome, 'DeepSeek Harness', 'resources', 'app.asar'),
  ]
}

/**
 * The installed build's archive, ready to read.
 *
 * All three extractors call this with an optional explicit `--asar` path. When no path is given it
 * exits through `requireAppAsar()` with the tried locations if DSH is absent.
 */
export const openUpstreamArchive = (archivePath?: string): AsarArchive =>
  openAsarArchive(archivePath ? path.resolve(archivePath) : requireAppAsar())

// Read exactly `length` bytes or throw, naming the archive in the error.
function readExact(fd: number, buffer: Buffer, length: number, position: number, archivePath: string): void {
  let read = 0
  while (read < length) {
    const count = fs.readSync(fd, buffer, read, length - read, position + read)
    if (count === 0) throw new Error(`${archivePath}: unexpected end of app.asar`)
    read += count
  }
}

// Open an .asar archive and return nodes by archive-relative path. The directory header sits at
// the front of the archive; file payloads follow under the recorded data offset.
export function openAsarArchive(archivePath: string): AsarArchive {
  let fd: number
  try {
    fd = fs.openSync(archivePath, 'r')
  } catch (error) {
    throw new Error(
      `${archivePath}: cannot open app.asar (${(error as Error).message}). Set DSH_APP_ASAR or pass --asar <path>.`,
    )
  }
  try {
    const fileSize = fs.fstatSync(fd).size
    if (fileSize < 16) throw new Error(`${archivePath}: truncated app.asar header`)
    const head = Buffer.alloc(16)
    readExact(fd, head, 16, 0, archivePath)
    const headerSize = head.readUInt32LE(4)
    if (headerSize < 8 || 8 + headerSize > fileSize) throw new Error(`${archivePath}: invalid app.asar header size`)
    // Current builds start the JSON header at 16 and keep its length at 12; older ones start at 12
    // and keep the length at 8. Try both layouts by parsing the candidate bytes, never by looking
    // at byte 12 (which is a length byte in modern archives and can legitimately be `{`).
    const candidates = [
      { start: 16, length: head.readUInt32LE(12) },
      { start: 12, length: head.readUInt32LE(8) },
    ]
    let header: AsarNode | undefined
    let lastError: unknown
    const headerEnd = 8 + headerSize
    for (const candidate of candidates) {
      if (
        candidate.length <= 0 ||
        candidate.start + candidate.length > headerEnd ||
        candidate.start + candidate.length > fileSize
      ) {
        continue
      }
      try {
        const raw = Buffer.alloc(candidate.length)
        readExact(fd, raw, candidate.length, candidate.start, archivePath)
        const parsed = JSON.parse(raw.toString('utf8')) as unknown
        if (parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)) {
          header = parsed as AsarNode
          break
        }
      } catch (error) {
        lastError = error
      }
    }
    if (!header) {
      const detail = lastError instanceof Error ? ` (${lastError.message})` : ''
      throw new Error(`${archivePath}: invalid app.asar JSON header${detail}`)
    }
    const baseOffset = 8 + headerSize
    let closed = false

    // The archive node for one archive-relative path, or undefined when it does not exist.
    const nodeAt = (relPath: string): AsarNode | undefined => {
      let node: AsarNode | undefined = header
      for (const part of relPath.split('/')) {
        const files: Record<string, AsarNode> | undefined = node?.files
        if (!files || !Object.hasOwn(files, part)) return undefined
        node = files[part]
      }
      return node
    }

    // Read one packed file by archive-relative path, or undefined when it is absent.
    const readFile = (relPath: string): string | undefined => {
      if (closed) throw new Error(`${archivePath}: app.asar is closed`)
      const node = nodeAt(relPath)
      if (!node || node.files) return undefined
      if (node.unpacked) {
        const unpackedDir = path.resolve(archivePath + '.unpacked')
        const unpackedFile = path.resolve(unpackedDir, relPath)
        if (unpackedFile !== unpackedDir && !unpackedFile.startsWith(unpackedDir + path.sep)) {
          throw new Error(`${archivePath}: unsupported unpacked path ${relPath}`)
        }
        try {
          return fs.readFileSync(unpackedFile, 'utf8')
        } catch (error) {
          throw new Error(`${archivePath}: cannot read unpacked ${relPath} (${(error as Error).message})`)
        }
      }
      const size = Number(node.size)
      const offset = Number(node.offset)
      if (!Number.isSafeInteger(size) || size < 0 || !Number.isSafeInteger(offset) || offset < 0) {
        throw new Error(`${archivePath}: invalid size/offset for ${relPath}`)
      }
      if (baseOffset + offset + size > fileSize) {
        throw new Error(`${archivePath}: ${relPath} extends past the end of app.asar`)
      }
      const buffer = Buffer.alloc(size)
      readExact(fd, buffer, size, baseOffset + offset, archivePath)
      return buffer.toString('utf8')
    }

    const close = (): void => {
      if (closed) return
      closed = true
      fs.closeSync(fd)
    }

    return { nodeAt, readFile, close }
  } catch (error) {
    try {
      fs.closeSync(fd)
    } catch {
      // The descriptor may already be closed by a successful path that failed later.
    }
    throw error
  }
}
