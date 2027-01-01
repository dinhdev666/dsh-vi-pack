// Small shared command-line parser for the repository tools: strict flags, --help and --name=value options.

/** One command's accepted arguments. Flag and option names are written without the leading `--`. */
export interface CliDefinition {
  usage: string
  description: string
  flags?: string[]
  options?: string[]
  /** Set false for commands that take no positional arguments. Defaults to true. */
  allowPositional?: boolean
}

/** Parsed arguments for one invocation. */
export interface ParsedCli {
  help: boolean
  flags: Set<string>
  options: Map<string, string>
  positionals: string[]
}

/** Invalid command-line usage; scripts print the message and exit with status 2. */
export class CliUsageError extends Error {}

/** Render help text for one command. */
export function formatHelp(definition: CliDefinition): string {
  const lines = [`Usage: ${definition.usage}`, '', definition.description]
  const flags = ['help', ...(definition.flags ?? [])]
  lines.push('', 'Flags:')
  for (const flag of flags) lines.push(`  --${flag}`)
  if (definition.options?.length) {
    lines.push('', 'Options:')
    for (const option of definition.options) lines.push(`  --${option} <value>`)
  }
  return lines.join('\n')
}

/** Parse argv according to a definition; unknown flags and missing option values throw CliUsageError. */
export function parseCli(argv: string[], definition: CliDefinition): ParsedCli {
  const allowedFlags = new Set(['help', ...(definition.flags ?? [])])
  const allowedOptions = new Set(definition.options ?? [])
  const flags = new Set<string>()
  const options = new Map<string, string>()
  const positionals: string[] = []
  let endOfOptions = false
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]
    if (endOfOptions) {
      positionals.push(arg)
      continue
    }
    if (arg === '--') {
      endOfOptions = true
      continue
    }
    // Help is recognised only while options are still being parsed: after `--` the same token is a
    // positional argument, and `--option --help` fails because the option has no value.
    if (arg === '--help' || arg === '-h') return { help: true, flags, options, positionals }
    if (arg.startsWith('--')) {
      const body = arg.slice(2)
      const equals = body.indexOf('=')
      const name = equals >= 0 ? body.slice(0, equals) : body
      if (allowedFlags.has(name)) {
        if (equals >= 0) throw new CliUsageError(`--${name} does not take a value`)
        flags.add(name)
        continue
      }
      if (allowedOptions.has(name)) {
        let value: string | undefined
        if (equals >= 0) value = body.slice(equals + 1)
        else {
          const next = argv[i + 1]
          if (next !== undefined && !next.startsWith('--')) {
            value = next
            i++
          }
        }
        if (value === undefined || value === '') throw new CliUsageError(`--${name} requires a value`)
        if (options.has(name)) throw new CliUsageError(`--${name} was given more than once`)
        options.set(name, value)
        continue
      }
      throw new CliUsageError(`unknown option --${name}`)
    }
    if (arg.startsWith('-') && arg !== '-') throw new CliUsageError(`unknown option ${arg}`)
    positionals.push(arg)
  }
  if (definition.allowPositional === false && positionals.length > 0) {
    throw new CliUsageError(`unexpected argument: ${positionals[0]}`)
  }
  return { help: false, flags, options, positionals }
}

/** Print an error and help hint for invalid CLI usage. */
export function reportCliError(error: unknown, definition: CliDefinition): void {
  if (error instanceof CliUsageError) {
    console.error(`error: ${error.message}`)
    console.error(formatHelp(definition))
  } else {
    console.error(error instanceof Error ? error.message : String(error))
  }
}
