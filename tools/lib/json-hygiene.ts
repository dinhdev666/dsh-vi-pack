// JSON hygiene checks: canonical formatting (2-space indentation, LF, one trailing newline), plus
// duplicate-key detection that JSON.parse alone cannot report.
import fs from 'node:fs'

/** Locate duplicate object keys in JSON text, returning dotted paths in discovery order. */
export function findDuplicateJsonKeys(text: string): string[] {
  let i = 0
  const duplicates: string[] = []
  const skipWhitespace = (): void => {
    while (i < text.length && (text[i] === ' ' || text[i] === '\n' || text[i] === '\r' || text[i] === '\t')) i++
  }
  const readString = (): string => {
    const start = i
    i++
    while (i < text.length) {
      if (text[i] === '\\') {
        i += 2
        continue
      }
      if (text[i] === '"') {
        i++
        return JSON.parse(text.slice(start, i)) as string
      }
      i++
    }
    throw new Error('unterminated JSON string')
  }
  const readValue = (path: string): void => {
    skipWhitespace()
    const c = text[i]
    if (c === '{') {
      i++
      const seen = new Set<string>()
      skipWhitespace()
      if (text[i] === '}') {
        i++
        return
      }
      for (;;) {
        skipWhitespace()
        const key = readString()
        const keyPath = path ? `${path}.${key}` : key
        if (seen.has(key)) duplicates.push(keyPath)
        seen.add(key)
        skipWhitespace()
        if (text[i] !== ':') throw new Error(`expected : at ${i}`)
        i++
        readValue(keyPath)
        skipWhitespace()
        if (text[i] === ',') {
          i++
          continue
        }
        if (text[i] === '}') {
          i++
          return
        }
        throw new Error(`expected , or } at ${i}`)
      }
    }
    if (c === '[') {
      i++
      skipWhitespace()
      if (text[i] === ']') {
        i++
        return
      }
      let index = 0
      for (;;) {
        readValue(`${path}[${index++}]`)
        skipWhitespace()
        if (text[i] === ',') {
          i++
          continue
        }
        if (text[i] === ']') {
          i++
          return
        }
        throw new Error(`expected , or ] at ${i}`)
      }
    }
    if (c === '"') {
      readString()
      return
    }
    const start = i
    while (i < text.length && !/[\s,\]}]/.test(text[i])) i++
    if (i === start) throw new Error(`expected value at ${i}`)
    JSON.parse(text.slice(start, i))
  }
  skipWhitespace()
  readValue('')
  skipWhitespace()
  return duplicates
}

/** Human-readable hygiene issues for one JSON text; canonical formatting matches `writeJson`. */
export function checkJsonHygiene(text: string, value: unknown): string[] {
  const issues: string[] = []
  const bom = text.startsWith('\uFEFF')
  if (bom) issues.push('contains a UTF-8 BOM')
  // The BOM is a hygiene issue of its own, so every other check runs on the decoded body.
  const body = bom ? text.slice(1) : text
  if (body.includes('\r')) issues.push('contains CR line endings (use LF)')
  if (!body.endsWith('\n')) issues.push('missing final newline')
  if (body.endsWith('\n\n')) issues.push('more than one final newline')
  if (/[ \t]+\n/.test(body)) issues.push('trailing whitespace before newline')
  if (/\t/.test(body)) issues.push('contains tab characters')
  if (JSON.stringify(value, null, 2) + '\n' !== body) issues.push('not canonical 2-space JSON')
  try {
    for (const key of findDuplicateJsonKeys(body)) issues.push(`duplicate key ${JSON.stringify(key)}`)
  } catch (error) {
    issues.push(`cannot scan duplicate keys (${(error as Error).message})`)
  }
  return issues
}

/** Check one JSON file and return issues prefixed with its path, or an empty list. */
export function checkJsonFile(file: string, label: string = file): string[] {
  let text: string
  try {
    text = fs.readFileSync(file, 'utf8')
  } catch (error) {
    return [`${label}: cannot read file (${(error as Error).message})`]
  }
  let value: unknown
  try {
    // JSON.parse rejects a leading BOM, so strip it here and let checkJsonHygiene report it.
    value = JSON.parse(text.startsWith('\uFEFF') ? text.slice(1) : text)
  } catch (error) {
    return [`${label}: invalid JSON (${(error as Error).message})`]
  }
  return checkJsonHygiene(text, value).map((issue) => `${label}: ${issue}`)
}
