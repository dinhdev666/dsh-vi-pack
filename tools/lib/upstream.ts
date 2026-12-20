// Normalize an extract/ snapshot and compare two snapshots without touching either checkout.
import path from 'node:path'
import { compareText, readJson, readJsonObject } from './repo.ts'

export interface MetaDisplay {
  title?: string
  description?: string
}

export interface Snapshot {
  namespaces: Map<string, Map<string, string>>
  meta: Map<string, MetaDisplay>
  host: Set<string>
}

export interface TextChange {
  ns: string
  key: string
  before: string
  after: string
}

export interface MetaChange {
  name: string
  field: 'title' | 'description'
  before: string | undefined
  after: string | undefined
}

export interface SnapshotDiff {
  namespacesAdded: string[]
  namespacesRemoved: string[]
  keysAdded: { ns: string; key: string; value: string }[]
  keysRemoved: { ns: string; key: string }[]
  keysChanged: TextChange[]
  metaAdded: string[]
  metaRemoved: string[]
  metaChanged: MetaChange[]
  hostAdded: string[]
  hostRemoved: string[]
}

/** Read an extract/ directory into a normalized snapshot. */
export function loadSnapshot(extractDir: string): Snapshot {
  const manifest = readJson<{ ns?: unknown; file?: unknown }[]>(path.join(extractDir, 'manifest.json'))
  if (!Array.isArray(manifest)) throw new Error(`${extractDir}/manifest.json: expected an array`)
  const namespaces = new Map<string, Map<string, string>>()
  for (const row of manifest) {
    if (row === null || typeof row !== 'object' || typeof row.ns !== 'string' || typeof row.file !== 'string') {
      throw new Error(`${extractDir}/manifest.json: each row needs string ns and file`)
    }
    const dict = readJsonObject<Record<string, string>>(path.join(extractDir, 'en', row.file))
    namespaces.set(row.ns, new Map(Object.entries(dict).filter((entry): entry is [string, string] => typeof entry[1] === 'string')))
  }
  const metaSource = readJsonObject<{ packages?: unknown }>(path.join(extractDir, 'meta.json'))
  const meta = new Map<string, MetaDisplay>()
  if (Array.isArray(metaSource.packages)) {
    for (const row of metaSource.packages) {
      if (row === null || typeof row !== 'object') continue
      const pkg = row as { name?: unknown; title?: { en?: unknown }; description?: { en?: unknown } }
      if (typeof pkg.name !== 'string') continue
      meta.set(pkg.name, {
        title: typeof pkg.title?.en === 'string' ? pkg.title.en : undefined,
        description: typeof pkg.description?.en === 'string' ? pkg.description.en : undefined,
      })
    }
  }
  const hostSource = readJsonObject<{ entries?: unknown }>(path.join(extractDir, 'host-text.json'))
  const host = new Set<string>()
  if (Array.isArray(hostSource.entries)) {
    for (const row of hostSource.entries) {
      if (row !== null && typeof row === 'object' && typeof (row as { template?: unknown }).template === 'string') {
        host.add((row as { template: string }).template)
      }
    }
  }
  return { namespaces, meta, host }
}

/** Compare a committed snapshot (`current`) with a freshly extracted one (`next`). */
export function compareSnapshots(current: Snapshot, next: Snapshot): SnapshotDiff {
  const namespacesAdded = [...next.namespaces.keys()].filter((ns) => !current.namespaces.has(ns)).sort(compareText)
  const namespacesRemoved = [...current.namespaces.keys()].filter((ns) => !next.namespaces.has(ns)).sort(compareText)
  const keysAdded: SnapshotDiff['keysAdded'] = []
  const keysRemoved: SnapshotDiff['keysRemoved'] = []
  const keysChanged: TextChange[] = []
  for (const [ns, nextDict] of next.namespaces) {
    const currentDict = current.namespaces.get(ns)
    if (!currentDict) continue
    for (const [key, value] of nextDict) {
      if (!currentDict.has(key)) keysAdded.push({ ns, key, value })
      else if (currentDict.get(key) !== value) keysChanged.push({ ns, key, before: currentDict.get(key)!, after: value })
    }
    for (const key of currentDict.keys()) if (!nextDict.has(key)) keysRemoved.push({ ns, key })
  }
  const metaAdded = [...next.meta.keys()].filter((name) => !current.meta.has(name)).sort(compareText)
  const metaRemoved = [...current.meta.keys()].filter((name) => !next.meta.has(name)).sort(compareText)
  const metaChanged: MetaChange[] = []
  for (const [name, value] of next.meta) {
    const before = current.meta.get(name)
    if (!before) continue
    for (const field of ['title', 'description'] as const) {
      if (before[field] !== value[field]) metaChanged.push({ name, field, before: before[field], after: value[field] })
    }
  }
  const hostAdded = [...next.host].filter((template) => !current.host.has(template)).sort(compareText)
  const hostRemoved = [...current.host].filter((template) => !next.host.has(template)).sort(compareText)
  const byNsKey = <T extends { ns: string; key: string }>(a: T, b: T): number => compareText(a.ns, b.ns) || compareText(a.key, b.key)
  keysAdded.sort(byNsKey)
  keysRemoved.sort(byNsKey)
  keysChanged.sort(byNsKey)
  metaChanged.sort((a, b) => compareText(a.name, b.name) || compareText(a.field, b.field))
  return { namespacesAdded, namespacesRemoved, keysAdded, keysRemoved, keysChanged, metaAdded, metaRemoved, metaChanged, hostAdded, hostRemoved }
}

/** Total number of individual changes in a diff. */
export function countChanges(diff: SnapshotDiff): number {
  return (
    diff.namespacesAdded.length +
    diff.namespacesRemoved.length +
    diff.keysAdded.length +
    diff.keysRemoved.length +
    diff.keysChanged.length +
    diff.metaAdded.length +
    diff.metaRemoved.length +
    diff.metaChanged.length +
    diff.hostAdded.length +
    diff.hostRemoved.length
  )
}
