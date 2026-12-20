// Check JSON hygiene for hand-written data and generated snapshots: canonical formatting, LF,
// final newline, and no duplicate keys. Source-code configuration files with their own style are
// outside this script's scope.
import fs from 'node:fs'
import path from 'node:path'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { checkJsonFile } from '../lib/json-hygiene.ts'
import { BUNDLE_DIR, BUNDLE_MANIFEST, ROOT_MANIFEST } from '../lib/bundle.ts'
import { compareText, repoPath } from '../lib/repo.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/validate/json.ts [--json]',
  description: 'Check canonical JSON formatting and duplicate keys for translation data and snapshots.',
  flags: ['json'],
  allowPositional: false,
}

let cli: ParsedCli
try {
  cli = parseCli(process.argv.slice(2), DEFINITION)
} catch (error) {
  reportCliError(error, DEFINITION)
  process.exit(2)
}
if (cli.help) {
  console.log(formatHelp(DEFINITION))
  process.exit(0)
}
const JSON_OUTPUT = cli.flags.has('json')

const files: { file: string; label: string }[] = []
const add = (relative: string): void => {
  files.push({ file: repoPath(relative), label: relative })
}
const addDir = (relativeDir: string, filter: (name: string) => boolean): void => {
  const dir = repoPath(relativeDir)
  if (!fs.existsSync(dir)) return
  for (const name of fs.readdirSync(dir).filter(filter).sort(compareText)) {
    const full = path.join(dir, name)
    if (fs.statSync(full).isFile()) add(path.posix.join(relativeDir, name))
  }
}

add(ROOT_MANIFEST)
add(BUNDLE_MANIFEST)
add('translation-variants.json')
addDir('vi-packs', (name) => name.endsWith('.json'))
addDir('vi-meta', (name) => name.endsWith('.json'))
addDir('extract/en', (name) => name.endsWith('.json'))
addDir(`${BUNDLE_DIR}/locale`, (name) => name.endsWith('.json'))
for (const file of ['extract/manifest.json', 'extract/meta.json', 'extract/host-text.json', 'extract/dicts-v2.json']) {
  add(file)
}

const problems: string[] = []
for (const { file, label } of files) {
  if (!fs.existsSync(file)) {
    problems.push(`${label}: file is missing`)
    continue
  }
  problems.push(...checkJsonFile(file, label))
}

if (JSON_OUTPUT) {
  console.log(JSON.stringify({ tool: 'validate/json', ok: problems.length === 0, files: files.length, problems }, null, 2))
} else if (problems.length) {
  console.error(`validate/json: ${problems.length} problem(s) in ${files.length} file(s)`)
  for (const problem of problems.slice(0, 100)) console.error('  ' + problem)
} else {
  console.log(`validate/json: OK (${files.length} files canonical)`)
}
process.exit(problems.length ? 1 : 0)
