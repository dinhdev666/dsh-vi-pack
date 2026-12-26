// Check Conventional Commit subjects for every commit in a revision range. Used locally and by CI.
import { spawnSync } from 'node:child_process'
import { CliUsageError, formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { checkCommitMessage } from '../lib/commits.ts'
import { repoPath } from '../lib/repo.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/validate/commits.ts [<range>] [--json]',
  description: 'Check Conventional Commit subjects for commits in a revision range (default: HEAD).',
  flags: ['json'],
  allowPositional: true,
}

let cli: ParsedCli
try {
  cli = parseCli(process.argv.slice(2), DEFINITION)
  if (cli.positionals.length > 1) throw new CliUsageError(`expected at most one revision range, got ${cli.positionals.length}`)
} catch (error) {
  reportCliError(error, DEFINITION)
  process.exit(2)
}
if (cli.help) {
  console.log(formatHelp(DEFINITION))
  process.exit(0)
}

const range = cli.positionals[0] ?? 'HEAD'
const git = (...args: string[]) => spawnSync('git', ['-C', repoPath(), ...args], { encoding: 'utf8' })
const failGit = (result: ReturnType<typeof git>, context: string): never => {
  const detail = result.error ? result.error.message : (result.stderr || result.stdout || '').trim()
  console.error(`validate/commits: ${context}${detail ? `: ${detail}` : ''}`)
  process.exit(1)
}

const list = git('rev-list', range)
if (list.status !== 0) failGit(list, `invalid revision range ${JSON.stringify(range)}`)
const hashes = list.stdout.trim() === '' ? [] : list.stdout.trim().split('\n')

const problems: string[] = []
for (const hash of hashes) {
  const show = git('log', '-1', '--format=%B', hash)
  if (show.status !== 0) failGit(show, `cannot read commit ${hash}`)
  for (const issue of checkCommitMessage(show.stdout)) problems.push(`${hash.slice(0, 7)}: ${issue}`)
}

const ok = problems.length === 0
if (cli.flags.has('json')) {
  console.log(JSON.stringify({ tool: 'validate/commits', ok, range, checked: hashes.length, problems }, null, 2))
} else if (!ok) {
  console.error(`validate/commits: ${problems.length} problem(s) in ${hashes.length} commit(s) for ${range}`)
  for (const problem of problems) console.error('  ' + problem)
} else {
  console.log(`validate/commits: OK (${hashes.length} commit(s) in ${range})`)
}
process.exit(ok ? 0 : 1)
