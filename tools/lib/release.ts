// Version bumping shared by the release command and its tests.

export type ReleaseKind = 'patch' | 'minor' | 'major' | 'prerelease'

/** Parse a strict MAJOR.MINOR.PATCH version; pre-release/build suffixes are intentionally rejected. */
export function parseVersion(version: string): [number, number, number] {
  const match = /^(\d+)\.(\d+)\.(\d+)$/.exec(version)
  if (!match) throw new Error(`invalid version ${JSON.stringify(version)}; expected MAJOR.MINOR.PATCH`)
  return [Number(match[1]), Number(match[2]), Number(match[3])]
}

/** Return the next semantic version for a release kind. */
export function nextVersion(version: string, kind: 'patch' | 'minor' | 'major'): string {
  let [major, minor, patch] = parseVersion(version)
  if (kind === 'major') {
    major++
    minor = 0
    patch = 0
  } else if (kind === 'minor') {
    minor++
    patch = 0
  } else {
    patch++
  }
  return `${major}.${minor}.${patch}`
}

/** Whether a string is one of the supported release kinds. */
export function isReleaseKind(value: string): value is 'patch' | 'minor' | 'major' {
  return value === 'patch' || value === 'minor' || value === 'major'
}