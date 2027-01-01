// Approved contextual variants for the cross-namespace consistency audit.
import fs from 'node:fs'
import { readJsonObject, repoPath } from './repo.ts'

/** One accepted set of Vietnamese renderings for an English source string. */
export interface VariantRule {
  english: string
  allow: Set<string>
  reason: string
}

/** One English source string with every Vietnamese rendering found in the packs. */
export interface VariantGroup {
  english: string
  values: string[]
}

/** Load the variant allowlist; a missing file means no variants have been approved yet. */
export const loadVariantRules = (file: string = repoPath('translation-variants.json')): Map<string, VariantRule> => {
  if (!fs.existsSync(file)) return new Map()
  const parsed = readJsonObject<{ variants?: unknown }>(file)
  if (!Array.isArray(parsed.variants)) throw new Error(`${file}: variants must be an array`)
  const rules = new Map<string, VariantRule>()
  for (const [index, raw] of parsed.variants.entries()) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      throw new Error(`${file}: variants[${index}] must be an object`)
    }
    const rule = raw as { english?: unknown; allow?: unknown; reason?: unknown }
    if (typeof rule.english !== 'string' || rule.english === '') {
      throw new Error(`${file}: variants[${index}].english must be a non-empty string`)
    }
    if (!Array.isArray(rule.allow) || rule.allow.length === 0 || rule.allow.some((value) => typeof value !== 'string')) {
      throw new Error(`${file}: variants[${index}].allow must be a non-empty string array`)
    }
    if (typeof rule.reason !== 'string' || rule.reason.trim() === '') {
      throw new Error(`${file}: variants[${index}].reason must be a non-empty string`)
    }
    if (rule.allow.some((value) => typeof value !== 'string' || value.trim() === '')) {
      throw new Error(`${file}: variants[${index}].allow must not contain empty strings`)
    }
    if (rules.has(rule.english)) {
      throw new Error(`${file}: variants[${index}].english ${JSON.stringify(rule.english)} is duplicated`)
    }
    rules.set(rule.english, { english: rule.english, allow: new Set(rule.allow as string[]), reason: rule.reason })
  }
  return rules
}

/** Groups whose distinct Vietnamese renderings are not all covered by the allowlist. */
export const unapprovedGroups = <T extends VariantGroup>(groups: T[], rules: Map<string, VariantRule>): T[] =>
  groups.filter((group) => {
    const rule = rules.get(group.english)
    if (!rule) return true
    return group.values.some((value) => !rule.allow.has(value))
  })

/** One allowlist rule that no longer matches the current corpus. */
export interface StaleVariantRule {
  english: string
  reason: string
  unusedAllow: string[]
}

/** Allowlist rules and allowed renderings that no current translation group uses. */
export const staleVariantRules = (groups: VariantGroup[], rules: Map<string, VariantRule>): StaleVariantRule[] => {
  const valuesByEnglish = new Map(groups.map((group) => [group.english, new Set(group.values)] as const))
  const stale: StaleVariantRule[] = []
  for (const rule of rules.values()) {
    const values = valuesByEnglish.get(rule.english)
    if (!values) {
      stale.push({ english: rule.english, reason: rule.reason, unusedAllow: [...rule.allow] })
      continue
    }
    const unusedAllow = [...rule.allow].filter((value) => !values.has(value))
    if (unusedAllow.length > 0) stale.push({ english: rule.english, reason: rule.reason, unusedAllow })
  }
  return stale
}
