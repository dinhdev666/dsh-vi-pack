// Shared access to the display text a language pack overlays on Host-provided strings: the English
// snapshot and the hand-written Vietnamese translations.
//
// Two families sit side by side because both are resolved by the English wording, not by a locale
// key: package titles/descriptions (`vi-meta/packages-*.json`) and Host copy that reaches the GUI as
// an approval reason (`vi-meta/host-text.json`).
import fs from 'node:fs'
import { extractPath, metaPath, readJson, repoPath } from './repo.ts'

/** One localized field of an installed package: the English wording plus its translations. */
export interface MetaTextField {
  en: string
  zh?: string
}

/** One installed package as `extract/meta.json` records it. */
export interface MetaPackage {
  name: string
  title: MetaTextField
  description?: MetaTextField
}

/** The English package snapshot extracted from the installed build. */
export interface MetaSource {
  appVersion: string
  packages: MetaPackage[]
}

/** One Host string the GUI localizes, as `extract/host-text.json` records it. */
export interface HostTextEntry {
  pkg: string
  file: string
  property: string
  template: string
  params: string[]
  computable: boolean
}

/** The English Host copy snapshot extracted from the installed build. */
export interface HostTextSource {
  entries: HostTextEntry[]
}

/** One `vi-meta/packages-<batch>.json` part file: package name → Vietnamese text. */
export type MetaPart = Record<string, { title: string; description?: string }>

/** The `vi-meta/host-text.json` overlay: English template → Vietnamese wording. */
export type HostTextPart = Record<string, string>

// English package titles/descriptions extracted from the installed build; do not hand-edit it.
export const loadMetaSource = (): MetaSource => readJson<MetaSource>(extractPath('meta.json'))

// English Host copy extracted from the installed build; do not hand-edit it.
export const loadHostTextSource = (): HostTextSource => readJson<HostTextSource>(extractPath('host-text.json'))

// Hand-written package text lives in packages-<batch>.json files only.
const PART_NAME = /^packages-[a-z0-9-]+\.json$/

// The hand-written Host copy overlay, keyed by the English template.
export const HOST_TEXT_FILE = 'host-text.json'

// Sorted names of the vi-meta part files; empty when the directory has not been created yet.
export const listMetaParts = (): string[] => {
  const dir = metaPath()
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((file) => PART_NAME.test(file)).sort() : []
}

// Parse one vi-meta part file by name.
export const readMetaPart = (file: string): MetaPart => readJson<MetaPart>(metaPath(file))

// The Host copy overlay, or an empty object when it has not been written yet.
export const readHostTextPart = (): HostTextPart => {
  const file = metaPath(HOST_TEXT_FILE)
  return fs.existsSync(file) ? readJson<HostTextPart>(file) : {}
}