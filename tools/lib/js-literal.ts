// A small, dependency-free reader for the JavaScript literal values DSH bundles pass to
// `locale.register`. It intentionally supports only literals and a few string helpers; when a
// value cannot be resolved statically the caller reports the site instead of guessing.
//
// The parser is shared by the extraction tooling and its tests. It never executes bundle code.

/** A primitive, array or plain object recovered from a literal. */
export type ParsedValue = string | number | boolean | null | undefined | ParsedValue[] | ParsedObject

/** A parsed object; created without a prototype so `__proto__` remains an ordinary key. */
export interface ParsedObject {
  [key: string]: ParsedValue
}

/** One `[key, value]` pair of a parsed object. */
export type ParsedEntry = [string, ParsedValue]

/** One `const|let|var NAME = …` declaration a parser can resolve identifiers against. */
export interface Decl {
  id: string
  start: number
  valueStart: number
}

/** One argument range of a call's argument list. */
export interface ArgRange {
  start: number
  end: number
}

/** One lexical token outside comments and literals; used by the declaration and call-site scanners. */
interface CodeToken {
  type: 'ident' | 'punct' | 'literal'
  start: number
  end: number
  value: string
}

/** One call site of a dotted callee, with the index of its opening parenthesis. */
export interface CallSite {
  start: number
  openParen: number
}

const IDENT_START = /[A-Za-z_$]/
const IDENT_CHAR = /[A-Za-z0-9_$]/
const declIndexCache = new WeakMap<Decl[], Map<string, Decl[]>>()

function declIndex(decls: Decl[]): Map<string, Decl[]> {
  const cached = declIndexCache.get(decls)
  if (cached) return cached
  const index = new Map<string, Decl[]>()
  for (const decl of [...decls].sort((a, b) => a.start - b.start)) {
    const bucket = index.get(decl.id)
    if (bucket) bucket.push(decl)
    else index.set(decl.id, [decl])
  }
  declIndexCache.set(decls, index)
  return index
}

function isIdentStart(c: string): boolean {
  return IDENT_START.test(c)
}

function isIdentChar(c: string): boolean {
  return IDENT_CHAR.test(c)
}

/** Decode one JavaScript escape sequence starting at its backslash. */
export function decodeEscape(text: string, start: number): { value: string; end: number } {
  const c = text[start + 1]
  if (c === undefined) return { value: '', end: start + 1 }
  const simple: Record<string, string> = {
    n: '\n',
    t: '\t',
    r: '\r',
    b: '\b',
    f: '\f',
    v: '\v',
    0: '\0',
  }
  if (c in simple) return { value: simple[c], end: start + 2 }
  if (c === '\n') return { value: '', end: start + 2 }
  if (c === '\r') return { value: '', end: text[start + 2] === '\n' ? start + 3 : start + 2 }
  if (c === 'x') {
    const digits = text.slice(start + 2, start + 4)
    if (/^[0-9A-Fa-f]{2}$/.test(digits)) return { value: String.fromCharCode(parseInt(digits, 16)), end: start + 4 }
    return { value: 'x', end: start + 2 }
  }
  if (c === 'u') {
    if (text[start + 2] === '{') {
      const close = text.indexOf('}', start + 3)
      if (close > start + 3) {
        const codePoint = Number.parseInt(text.slice(start + 3, close), 16)
        if (Number.isInteger(codePoint) && codePoint >= 0 && codePoint <= 0x10ffff) {
          return { value: String.fromCodePoint(codePoint), end: close + 1 }
        }
      }
      return { value: 'u', end: start + 2 }
    }
    const digits = text.slice(start + 2, start + 6)
    if (/^[0-9A-Fa-f]{4}$/.test(digits)) return { value: String.fromCharCode(parseInt(digits, 16)), end: start + 6 }
    return { value: 'u', end: start + 2 }
  }
  return { value: c, end: start + 2 }
}

function skipQuoted(text: string, start: number): number {
  const quote = text[start]
  let i = start + 1
  while (i < text.length) {
    if (text[i] === '\\') {
      i += 2
      continue
    }
    if (text[i] === quote) return i + 1
    i++
  }
  return text.length
}

function skipComment(text: string, start: number): number {
  if (text[start + 1] === '/') {
    const newline = text.indexOf('\n', start + 2)
    return newline < 0 ? text.length : newline + 1
  }
  if (text[start + 1] === '*') {
    const close = text.indexOf('*/', start + 2)
    return close < 0 ? text.length : close + 2
  }
  return start
}

function regexAllowed(previous: string, previousWord: string): boolean {
  if (previous === '' || '([{=,:;!&|?+-*%^~<>'.includes(previous)) return true
  return /^(return|case|throw|typeof|instanceof|in|of|new|delete|void)$/.test(previousWord)
}

function skipRegex(text: string, start: number): number {
  let i = start + 1
  let inClass = false
  while (i < text.length) {
    const c = text[i]
    if (c === '\\') {
      i += 2
      continue
    }
    if (c === '[') inClass = true
    else if (c === ']') inClass = false
    else if (c === '/' && !inClass) {
      i++
      while (i < text.length && /[a-z]/i.test(text[i])) i++
      return i
    } else if (c === '\n') return i
    i++
  }
  return text.length
}

function skipTemplateExpression(text: string, start: number): number {
  let depth = 1
  let i = start
  let previous = ''
  let previousWord = ''
  while (i < text.length) {
    const c = text[i]
    if (c === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      i = skipComment(text, i)
      continue
    }
    if (c === '"' || c === "'") {
      i = skipQuoted(text, i)
      previous = c
      previousWord = ''
      continue
    }
    if (c === '`') {
      i = skipTemplate(text, i)
      previous = '`'
      previousWord = ''
      continue
    }
    if (c === '/' && regexAllowed(previous, previousWord)) {
      i = skipRegex(text, i)
      previous = '/'
      previousWord = ''
      continue
    }
    if (c === '{') depth++
    else if (c === '}') {
      depth--
      if (depth === 0) return i + 1
    }
    if (!/\s/.test(c)) {
      previous = c
      if (/[A-Za-z_$]/.test(c)) {
        let end = i + 1
        while (end < text.length && /[A-Za-z0-9_$]/.test(text[end])) end++
        previousWord = text.slice(i, end)
        i = end
        continue
      }
      previousWord = ''
    }
    i++
  }
  return text.length
}

function skipTemplate(text: string, start: number): number {
  let i = start + 1
  while (i < text.length) {
    const c = text[i]
    if (c === '\\') {
      i += 2
      continue
    }
    if (c === '`') return i + 1
    if (c === '$' && text[i + 1] === '{') {
      i = skipTemplateExpression(text, i + 2)
      continue
    }
    i++
  }
  return text.length
}

/**
 * Return the top-level argument ranges of a call whose opening parenthesis is at `openParen`.
 * Comments, strings, template literals and regexes are skipped so their punctuation cannot split
 * the argument list. Returns null when the call is unterminated.
 */
export function readCallArgs(text: string, openParen: number): { args: ArgRange[] } | null {
  let depth = 0
  let start = openParen + 1
  const args: ArgRange[] = []
  let previous = '('
  let previousWord = ''
  let i = openParen + 1
  while (i < text.length) {
    const c = text[i]
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (c === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      i = skipComment(text, i)
      continue
    }
    if (c === '"' || c === "'") {
      i = skipQuoted(text, i)
      previous = c
      previousWord = ''
      continue
    }
    if (c === '`') {
      i = skipTemplate(text, i)
      previous = '`'
      previousWord = ''
      continue
    }
    if (c === '/' && regexAllowed(previous, previousWord)) {
      i = skipRegex(text, i)
      previous = '/'
      previousWord = ''
      continue
    }
    if (c === '(' || c === '[' || c === '{') {
      depth++
      previous = c
      previousWord = ''
      i++
      continue
    }
    if (c === ')' || c === ']' || c === '}') {
      if (c === ')' && depth === 0) {
        args.push({ start, end: i })
        return { args }
      }
      depth--
      previous = c
      previousWord = ''
      i++
      continue
    }
    if (c === ',' && depth === 0) {
      args.push({ start, end: i })
      start = i + 1
      previous = c
      previousWord = ''
      i++
      continue
    }
    previous = c
    if (isIdentStart(c)) {
      let end = i + 1
      while (end < text.length && isIdentChar(text[end])) end++
      previousWord = text.slice(i, end)
      i = end
      continue
    }
    previousWord = ''
    i++
  }
  return null
}

/**
 * Yield code tokens with comments, strings, templates and regex literals skipped. Literals become one
 * opaque token so declarations or calls written inside them are never mistaken for code.
 */
function* scanCode(text: string): Generator<CodeToken> {
  let i = 0
  let previous = ''
  let previousWord = ''
  while (i < text.length) {
    const c = text[i]
    if (/\s/.test(c)) {
      i++
      continue
    }
    if (c === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      i = skipComment(text, i)
      continue
    }
    if (c === '"' || c === "'") {
      const end = skipQuoted(text, i)
      yield { type: 'literal', start: i, end, value: '' }
      previous = c
      previousWord = ''
      i = end
      continue
    }
    if (c === '`') {
      const end = skipTemplate(text, i)
      yield { type: 'literal', start: i, end, value: '' }
      previous = '`'
      previousWord = ''
      i = end
      continue
    }
    if (c === '/' && regexAllowed(previous, previousWord)) {
      const end = skipRegex(text, i)
      yield { type: 'literal', start: i, end, value: '' }
      previous = '/'
      previousWord = ''
      i = end
      continue
    }
    if (isIdentStart(c)) {
      let end = i + 1
      while (end < text.length && isIdentChar(text[end])) end++
      const value = text.slice(i, end)
      yield { type: 'ident', start: i, end, value }
      previous = c
      previousWord = value
      i = end
      continue
    }
    yield { type: 'punct', start: i, end: i + 1, value: c }
    previous = c
    previousWord = ''
    i++
  }
}

/** Find the simple top-level `const|let|var NAME =` declarations in a bundle. */
export function collectDeclarations(text: string): Decl[] {
  const decls: Decl[] = []
  const iterator = scanCode(text)
  const buffer: CodeToken[] = []
  const next = (): CodeToken | undefined => buffer.pop() ?? iterator.next().value
  const pushBack = (...tokens: (CodeToken | undefined)[]): void => {
    for (let index = tokens.length - 1; index >= 0; index--) {
      const token = tokens[index]
      if (token) buffer.push(token)
    }
  }
  let previous: CodeToken | undefined
  let current = next()
  while (current) {
    if (current.type === 'ident' && (current.value === 'const' || current.value === 'let' || current.value === 'var')) {
      const gap = previous ? text.slice(previous.end, current.start) : ''
      const boundary =
        !previous ||
        (previous.type === 'punct' && (previous.value === ';' || previous.value === '{' || previous.value === '}')) ||
        gap.includes('\n')
      if (boundary) {
        const name = next()
        if (name?.type === 'ident') {
          const equals = next()
          if (equals?.type === 'punct' && equals.value === '=') {
            decls.push({ id: name.value, start: current.start, valueStart: equals.end })
            previous = equals
            current = next()
            continue
          }
          pushBack(name, equals)
        } else pushBack(name)
      }
    }
    previous = current
    current = next()
  }
  return decls
}

/** Find calls of a dotted callee such as `locale.register`, ignoring literals and comments. */
export function findCallSites(text: string, callee: string): CallSite[] {
  const parts = callee.split('.').filter((part) => part.length > 0)
  if (parts.length === 0) return []
  const sites: CallSite[] = []
  const iterator = scanCode(text)
  const buffer: CodeToken[] = []
  const next = (): CodeToken | undefined => buffer.pop() ?? iterator.next().value
  const pushBack = (...tokens: (CodeToken | undefined)[]): void => {
    for (let index = tokens.length - 1; index >= 0; index--) {
      const token = tokens[index]
      if (token) buffer.push(token)
    }
  }
  let current = next()
  while (current) {
    if (current.type === 'ident' && current.value === parts[0]) {
      const consumed: (CodeToken | undefined)[] = []
      let matched = true
      for (let part = 1; part < parts.length; part++) {
        const dot = next()
        consumed.push(dot)
        if (dot?.type !== 'punct' || dot.value !== '.') {
          matched = false
          break
        }
        const name = next()
        consumed.push(name)
        if (name?.type !== 'ident' || name.value !== parts[part]) {
          matched = false
          break
        }
      }
      if (matched) {
        const open = next()
        consumed.push(open)
        if (open?.type === 'punct' && open.value === '(') {
          sites.push({ start: current.start, openParen: open.start })
          current = next()
          continue
        }
      }
      pushBack(...consumed)
    }
    current = next()
  }
  return sites
}

/** Read one literal expression, resolving identifiers against earlier declarations. */
export class LiteralParser {
  text: string
  decls: Decl[]
  callIndex: number
  pos: number

  constructor(text: string, decls: Decl[], callIndex: number) {
    this.text = text
    this.decls = decls
    this.callIndex = callIndex
    this.pos = 0
  }

  fail(message: string): never {
    throw new Error(`${message} at ${this.pos}`)
  }

  skip(): void {
    const text = this.text
    for (;;) {
      const c = text[this.pos]
      if (c === ' ' || c === '\t' || c === '\n' || c === '\r') {
        this.pos++
        continue
      }
      if (c === '/' && (text[this.pos + 1] === '/' || text[this.pos + 1] === '*')) {
        this.pos = skipComment(text, this.pos)
        continue
      }
      return
    }
  }

  value(): ParsedValue {
    this.skip()
    let left = this.postfix(this.primary())
    this.skip()
    while (this.text[this.pos] === '+') {
      this.pos++
      const right = this.postfix(this.primary())
      if (typeof left === 'number' && typeof right === 'number') left = left + right
      else if (typeof left === 'string' || typeof right === 'string') left = String(left) + String(right)
      else this.fail('non-string concat')
      this.skip()
    }
    return left
  }

  postfix(value: ParsedValue): ParsedValue {
    const text = this.text
    for (;;) {
      this.skip()
      if (text[this.pos] === '[') {
        this.pos++
        const key = this.value()
        this.skip()
        if (text[this.pos] !== ']') this.fail('expected ]')
        this.pos++
        if (value !== null && typeof value === 'object') value = (value as ParsedObject)[String(key)]
        else this.fail(`unsupported computed access on ${typeof value}`)
        continue
      }
      if (text[this.pos] !== '.') return value
      const method = /^\.([A-Za-z_$][\w$]*)\s*\(/.exec(text.slice(this.pos, this.pos + 80))
      if (method) {
        const name = method[1]
        this.pos += method[0].length
        const args: ParsedValue[] = []
        for (;;) {
          this.skip()
          if (text[this.pos] === ')') {
            this.pos++
            break
          }
          args.push(this.value())
          this.skip()
          if (text[this.pos] === ',') {
            this.pos++
            continue
          }
          if (text[this.pos] === ')') {
            this.pos++
            break
          }
          this.fail(`expected , or ) in ${name}`)
        }
        if (name === 'join' && Array.isArray(value)) value = value.join((args[0] ?? ',') as string)
        else if (name === 'trim' && typeof value === 'string') value = value.trim()
        else if (name === 'concat' && typeof value === 'string') value = value + args.join('')
        else if (name === 'replaceAll' && typeof value === 'string') value = value.split(String(args[0])).join(String(args[1]))
        else if (name === 'toUpperCase' && typeof value === 'string') value = value.toUpperCase()
        else if (name === 'toLowerCase' && typeof value === 'string') value = value.toLowerCase()
        else this.fail(`unsupported method ${name}`)
        continue
      }
      const property = /^\.([A-Za-z_$][\w$]*)/.exec(text.slice(this.pos, this.pos + 80))
      if (!property) return value
      this.pos += property[0].length
      const name = property[1]
      if (value !== null && typeof value === 'object') value = (value as ParsedObject)[name]
      else if (typeof value === 'string' && name === 'length') value = value.length
      else this.fail(`unsupported property access .${name} on ${typeof value}`)
    }
  }

  primary(): ParsedValue {
    this.skip()
    const text = this.text
    const c = text[this.pos]
    if (c === '{') return this.object()
    if (c === '[') return this.array()
    if (c === '"' || c === "'") return this.string()
    if (c === '`') return this.template()
    if (c === '(') {
      this.pos++
      const value = this.value()
      this.skip()
      if (text[this.pos] !== ')') this.fail('expected )')
      this.pos++
      return value
    }
    if (c === '-' || /[0-9]/.test(c || '')) {
      NUMERIC.lastIndex = this.pos
      const match = NUMERIC.exec(text)
      if (match) {
        this.pos += match[0].length
        return Number(match[0])
      }
    }
    if (c === '!' || text.startsWith('void ', this.pos)) this.fail('unsupported expression')
    if (isIdentStart(c || '')) {
      const start = this.pos
      while (isIdentChar(text[this.pos] || '')) this.pos++
      const id = text.slice(start, this.pos)
      if (id === 'true') return true
      if (id === 'false') return false
      if (id === 'null') return null
      if (id === 'undefined') return undefined
      return this.resolve(id)
    }
    this.fail(`unexpected char ${JSON.stringify(c)}`)
  }

  resolve(id: string): ParsedValue {
    const candidates = (declIndex(this.decls).get(id) ?? []).filter((decl) => decl.start < this.callIndex).reverse()
    const attempts: string[] = []
    for (const decl of candidates) {
      const parser = new LiteralParser(this.text, this.decls, decl.start)
      parser.pos = decl.valueStart
      try {
        return parser.value()
      } catch (error) {
        attempts.push((error as Error).message)
      }
    }
    this.fail(`unresolved identifier ${id}${attempts.length ? ` (${attempts.slice(0, 2).join(' | ')})` : ''}`)
  }

  string(): string {
    const text = this.text
    const quote = text[this.pos]
    this.pos++
    let out = ''
    for (;;) {
      const c = text[this.pos]
      if (c === undefined) this.fail('unterminated string')
      this.pos++
      if (c === quote) return out
      if (c === '\\') {
        const escape = decodeEscape(text, this.pos - 1)
        out += escape.value
        this.pos = escape.end
        continue
      }
      out += c
    }
  }

  template(): string {
    const text = this.text
    this.pos++
    let out = ''
    for (;;) {
      const c = text[this.pos]
      if (c === undefined) this.fail('unterminated template')
      if (c === '`') {
        this.pos++
        return out
      }
      if (c === '\\') {
        const escape = decodeEscape(text, this.pos)
        out += escape.value
        this.pos = escape.end
        continue
      }
      if (c === '$' && text[this.pos + 1] === '{') {
        this.pos += 2
        const value = this.value()
        if (value === undefined) this.fail('template expression unresolved')
        out += String(value)
        this.skip()
        if (text[this.pos] !== '}') this.fail('expected } in template')
        this.pos++
        continue
      }
      out += c
      this.pos++
    }
  }

  object(): ParsedObject {
    const text = this.text
    this.pos++
    const obj: ParsedObject = Object.create(null) as ParsedObject
    for (;;) {
      this.skip()
      if (text[this.pos] === '}') {
        this.pos++
        return obj
      }
      if (text.startsWith('...', this.pos)) {
        this.pos += 3
        const value = this.value()
        if (value === null || typeof value !== 'object' || Array.isArray(value)) this.fail('bad spread')
        for (const key of Object.keys(value)) obj[key] = (value as ParsedObject)[key]
      } else if (text[this.pos] === '[') {
        this.pos++
        const key = this.value()
        this.skip()
        if (text[this.pos] !== ']') this.fail('expected ]')
        this.pos++
        this.skip()
        if (text[this.pos] !== ':') this.fail('expected : after computed key')
        this.pos++
        obj[String(key)] = this.value()
      } else {
        let key: string
        if (text[this.pos] === '"' || text[this.pos] === "'") key = this.string()
        else if (/[0-9]/.test(text[this.pos] || '')) {
          const start = this.pos
          while (/[0-9.]/.test(text[this.pos] || '')) this.pos++
          key = text.slice(start, this.pos)
        } else {
          const start = this.pos
          while (isIdentChar(text[this.pos] || '')) this.pos++
          key = text.slice(start, this.pos)
          if (!key) this.fail('expected key')
        }
        this.skip()
        if (text[this.pos] === ':') {
          this.pos++
          obj[key] = this.value()
        } else {
          obj[key] = this.resolve(key)
        }
      }
      this.skip()
      if (text[this.pos] === ',') {
        this.pos++
        continue
      }
      if (text[this.pos] === '}') {
        this.pos++
        return obj
      }
      this.fail('expected , or }')
    }
  }

  array(): ParsedValue[] {
    const text = this.text
    this.pos++
    const arr: ParsedValue[] = []
    for (;;) {
      this.skip()
      if (text[this.pos] === ']') {
        this.pos++
        return arr
      }
      if (text.startsWith('...', this.pos)) {
        this.pos += 3
        const value = this.value()
        if (!Array.isArray(value)) this.fail('bad array spread')
        arr.push(...value)
      } else arr.push(this.value())
      this.skip()
      if (text[this.pos] === ',') {
        this.pos++
        continue
      }
      if (text[this.pos] === ']') {
        this.pos++
        return arr
      }
      this.fail('expected , or ]')
    }
  }
}

/** Sticky numeric literal scanner: matches at `lastIndex` without slicing the rest of the bundle. */
const NUMERIC = /-?[0-9]+(?:\.[0-9]+)?(?:e[+-]?[0-9]+)?/y

/** Parse one standalone literal, resolving declarations in the same text. */
export function parseLiteral(text: string): ParsedValue {
  const parser = new LiteralParser(text, collectDeclarations(text), text.length)
  return parser.value()
}
