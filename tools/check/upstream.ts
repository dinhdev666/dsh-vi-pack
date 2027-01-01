// Compare the committed extract/ snapshot with a fresh extraction from the installed DSH build
// without modifying the repository. Exits 1 on drift unless --allow-drift is passed.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { formatHelp, parseCli, reportCliError } from '../lib/cli.ts'
import type { CliDefinition, ParsedCli } from '../lib/cli.ts'
import { repoPath } from '../lib/repo.ts'
import { compareSnapshots, countChanges, loadSnapshot } from '../lib/upstream.ts'

const DEFINITION: CliDefinition = {
  usage: 'node tools/check/upstream.ts [--asar <path>] [--allow-drift] [--json] [--keep]',
  description: 'Extract installed DSH locale data into a temp directory and diff it against extract/.',
  flags: ['allow-drift', 'json', 'keep'],
  options: ['asar'],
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

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-vi-pack-upstream-'))
const outDir = path.join(temp, 'extract')
let failure: string | undefined
try {
  fs.mkdirSync(outDir, { recursive: true })
  const asarArgs = cli.options.has('asar') ? ['--asar', cli.options.get('asar')!] : []
  const outArgs = ['--out', outDir]
  const steps: [string, string[]][] = [
    ['tools/extract/dicts.ts', [...asarArgs, ...outArgs]],
    ['tools/extract/dataset.ts', outArgs],
    ['tools/extract/packages.ts', [...asarArgs, ...outArgs]],
    ['tools/extract/host-text.ts', [...asarArgs, ...outArgs]],
  ]
  for (const [script, args] of steps) {
    const result = spawnSync(process.execPath, [repoPath(script), ...args], {
      cwd: temp,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    })
    if (result.error) {
      failure = `${script} could not start: ${result.error.message}`
      break
    }
    if (result.status !== 0) {
      failure = `${script} failed (${result.status ?? 'no status'}):\n${result.stderr || result.stdout}`
      break
    }
  }
  if (!failure) {
    try {
      const current = loadSnapshot(repoPath('extract'))
      const next = loadSnapshot(outDir)
      const diff = compareSnapshots(current, next)
      const total = countChanges(diff)
      if (cli.flags.has('json')) {
        console.log(JSON.stringify({ tool: 'check/upstream', ok: total === 0, changes: total, diff }, null, 2))
      } else if (total === 0) {
        console.log('check/upstream: no drift')
      } else {
        console.log(`check/upstream: ${total} change(s)`)
        const show = <T>(label: string, values: T[], render: (value: T) => string): void => {
          if (!values.length) return
          console.log(`\n${label} (${values.length})`)
          for (const value of values.slice(0, 20)) console.log('  ' + render(value))
          if (values.length > 20) console.log(`  … ${values.length - 20} more`)
        }
        show('namespaces added', diff.namespacesAdded, (ns) => ns)
        show('namespaces removed', diff.namespacesRemoved, (ns) => ns)
        show('keys added', diff.keysAdded, (row) => `${row.ns}/${row.key} = ${JSON.stringify(row.value.slice(0, 90))}`)
        show('keys removed', diff.keysRemoved, (row) => `${row.ns}/${row.key}`)
        show('keys changed', diff.keysChanged, (row) => `${row.ns}/${row.key}: ${JSON.stringify(row.before.slice(0, 60))} -> ${JSON.stringify(row.after.slice(0, 60))}`)
        show('meta added', diff.metaAdded, (name) => name)
        show('meta removed', diff.metaRemoved, (name) => name)
        show('meta changed', diff.metaChanged, (row) => `${row.name}/${row.field}: ${JSON.stringify(row.before)} -> ${JSON.stringify(row.after)}`)
        show('host added', diff.hostAdded, (template) => template)
        show('host removed', diff.hostRemoved, (template) => template)
        show('host changed', diff.hostChanged, (row) => `${row.template}: ${JSON.stringify(row.before)} -> ${JSON.stringify(row.after)}`)
      }
      if (total > 0 && !cli.flags.has('allow-drift')) process.exitCode = 1
    } catch (error) {
      failure = `snapshot comparison failed: ${(error as Error).message}`
    }
  }
} finally {
  if (cli.flags.has('keep')) console.error(`check/upstream: kept temporary extraction at ${temp}`)
  else fs.rmSync(temp, { recursive: true, force: true })
}

if (failure) {
  if (cli.flags.has('json')) {
    console.log(JSON.stringify({ tool: 'check/upstream', ok: false, error: failure }, null, 2))
  } else {
    console.error(`check/upstream: ${failure}`)
  }
  process.exit(1)
}
