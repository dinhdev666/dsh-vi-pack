// Conventional Commit subject checks shared by the commit-message validator and unit tests.

/** Commit types allowed by CONTRIBUTING.md. */
export const COMMIT_TYPES = ['feat', 'fix', 'refactor', 'test', 'docs', 'ci', 'chore'] as const

/** Maximum length of a commit subject, matching the repository convention. */
export const COMMIT_SUBJECT_MAX_LENGTH = 72

const SCOPE_PATTERN = /^[a-z0-9][a-z0-9._/-]*$/

/**
 * Check one full commit message against the repository's Conventional Commits rules.
 * Only the subject line is enforced; rationale, verification, and footers stay free-form.
 */
export function checkCommitMessage(message: string): string[] {
  const subject = message.replace(/\r\n/g, '\n').split('\n', 1)[0] ?? ''
  if (subject.trim() === '') return ['commit message is empty']

  const colon = subject.indexOf(': ')
  const headerHint = 'expected "<type>(<scope>): <imperative summary>" with type in ' + COMMIT_TYPES.join(', ')
  if (colon < 0) {
    return [
      `invalid subject ${JSON.stringify(subject)}: ${headerHint}; merge commits are not exempt`,
    ]
  }

  const problems: string[] = []
  const prefix = subject.slice(0, colon)
  const summary = subject.slice(colon + 2)
  const parsed = /^([A-Za-z0-9_-]+)(?:\(([^)]*)\))?(!)?$/.exec(prefix)
  if (!parsed) {
    problems.push(`invalid subject ${JSON.stringify(subject)}: ${headerHint}`)
  } else {
    const type = parsed[1]
    const scope = parsed[2]
    if (!(COMMIT_TYPES as readonly string[]).includes(type)) {
      problems.push(`unsupported type ${JSON.stringify(type)} (expected one of: ${COMMIT_TYPES.join(', ')})`)
    }
    if (scope !== undefined && !SCOPE_PATTERN.test(scope)) {
      problems.push(`invalid scope ${JSON.stringify(scope)} (use lowercase letters, digits, ., _, / or -)`)
    }
  }

  if (summary.trim() === '') problems.push('summary after ": " is empty')
  else if (summary !== summary.trim()) problems.push('summary must not have leading or trailing whitespace')
  if (subject.length > COMMIT_SUBJECT_MAX_LENGTH) {
    problems.push(`subject is ${subject.length} characters (maximum ${COMMIT_SUBJECT_MAX_LENGTH})`)
  }
  return problems
}
