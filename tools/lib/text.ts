// Shared text helpers: placeholder extraction and the CJK ranges the validators scan for.

// Placeholders found in a string, sorted so source and translation compare order-independently.
export const placeholders = (text: string): string[] => {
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

// Replace every {...} and {{...}} run with a replacement string, keeping the rest of the text.
export const stripPlaceholders = (text: string, replacement: string = ' '): string =>
  text.replace(/\{\{[^}]*\}\}|\{[^}]*\}/g, replacement)

// The two validators scan deliberately different CJK ranges, and both must stay exactly as they
// were before this module existed: CJK_VI (tools/validate/vi.ts) starts at U+3000 (CJK symbols and
// punctuation), while CJK_META (tools/validate/meta.ts) starts lower at U+2E80 (CJK radicals
// supplement), so it also rejects the radical-range characters below U+3000. Do not unify them.
export const CJK_VI: RegExp = /[\u3000-\u9fff\uf900-\ufaff\uff00-\uffef]/
export const CJK_META: RegExp = /[\u2E80-\u9FFF\uF900-\uFAFF\uFF00-\uFFEF]/