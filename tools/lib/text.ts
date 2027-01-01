// Shared text helpers: placeholder extraction and the CJK ranges the validators scan for.

// Placeholders found in a string, sorted so source and translation compare order-independently.
const placeholders = (text: string): string[] => {
  const out: string[] = []
  for (const m of text.matchAll(/\{\{\s*([\w.]+)\s*\}\}|\{([\w.]+)\}/g)) out.push(m[1] || m[2])
  return out.sort()
}

// Placeholders as one comparable string: sorted names joined with "|".
export const placeholderKey = (text: string): string => placeholders(text).join('|')

// Placeholder names of a Host text template: `{name}` only, with `$` allowed in the name.
//
// Host templates never use the `{{x}}` form and their names are JavaScript identifiers, so this is
// deliberately a different pattern from `placeholders()`; the meta validator compares these names
// between the English template and its Vietnamese wording.
export const placeholderNames = (text: string): string[] =>
  [...text.matchAll(/\{([A-Za-z_$][\w$]*)\}/g)].map((match) => match[1]).sort()

// Technical tokens and loanwords that may legitimately stay identical to English.
export const TECHNICAL_WORDS: Set<string> = new Set([
  'ok', 'json', 'html', 'markdown', 'pdf', 'csv', 'yaml', 'toml', 'mcp', 'cli', 'api',
  'url', 'uri', 'uuid', 'ssh', 'sftp', 'pty', 'git', 'diff', 'tab', 'enter', 'esc',
  'escape', 'ctrl', 'shift', 'alt', 'mod', 'command', 'cmd', 'backspace', 'space',
  'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'deepseek', 'dsh', 'cordis', 'ptc',
  'plugin', 'agent', 'shell', 'token', 'workspace', 'web', 'ui', 'id', 'http', 'https',
  'ws', 'css', 'js', 'ts', 'tsx', 'jsx', 'node', 'npm', 'pnpm', 'react', 'vs', 'code',
  'python', 'bash', 'zsh', 'powershell', 'pwsh', 'x', 'k', 'm', 'gb', 'mb', 'kb', 'ms',
  's', 'px', 'h', 'vi', 'en', 'zh', 'aa', 'ai', 'tts', 'stt', 'asr', 'mime', 'utf',
  'macos', 'windows', 'linux', 'wsl', 'slot', 'factory', 'dom',
  'base64', 'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'docx', 'xlsx', 'pptx', 'mp3',
  'wav', 'opus', 'rtl', 'ltr', 'app', 'pro', 'max', 'plus', 'auto', 'none',
  'terminal', 'hugging', 'face', 'hf', 'mirror', 'exp', 'openai', 'anthropic', 'ollama',
  'lmstudio', 'vllm', 'sglang', 'groq', 'mistral', 'qwen', 'llama', 'gemini', 'azure',
  'google', 'bing', 'deepl', 'yandex', 'chat', 'completions', 'responses', 'messages',
  'gateway', 'example', 'v', 'endpoint', 'harness', 'utc', 'grep', 'glob',
])

// Replace every {...} and {{...}} run with a replacement string, keeping the rest of the text.
export const stripPlaceholders = (text: string, replacement: string = ' '): string =>
  text.replace(/\{\{[^}]*\}\}|\{[^}]*\}/g, replacement)

// Values with no letters outside placeholders (e.g. "{percent}%") need no translation either.
export const hasNoLetters = (value: string): boolean => !/[A-Za-zÀ-ỹ]/.test(stripPlaceholders(value, ''))

// A value made only of allowed tokens, numbers, units, and punctuation needs no translation.
export const isTokenOnly = (value: string): boolean => {
  const trimmed = value.trim()
  if (/^https?:\/\/\S+$/i.test(trimmed)) return true
  // Identifiers, slugs, and path-like literals: a path/namespace/scope separator, an internal dot
  // extension, or a lowercase hyphenated identifier that carries a known technical word. A plain
  // hyphenated English phrase such as "click-to-copy" is prose and must still be translated.
  if (/^[\w.@/-]+$/.test(trimmed)) {
    if (/[/_@]/.test(trimmed)) return true
    if (/^[\w-]+(?:\.[\w-]+)+$/.test(trimmed)) return true
    if (/^[a-z0-9]+(?:-[a-z0-9]+)+$/.test(trimmed)) {
      return trimmed.split('-').some((word) => TECHNICAL_WORDS.has(word))
    }
  }
  const bare = stripPlaceholders(value).replace(/\[\^?[^\]]*\]/g, ' ')
  if (bare.trim() === '') return true
  const words = (bare.match(/[A-Za-z]+/g) || []) as string[]
  return words.every((w) => TECHNICAL_WORDS.has(w.toLowerCase()))
}

// The two validators scan deliberately different CJK ranges, and both must stay exactly as they
// were before this module existed: CJK_VI (tools/validate/vi.ts) starts at U+3000 (CJK symbols and
// punctuation), while CJK_META (tools/validate/meta.ts) starts lower at U+2E80 (CJK radicals
// supplement), so it also rejects the radical-range characters below U+3000. Do not unify them.
export const CJK_VI: RegExp = /[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/
export const CJK_META: RegExp = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/
