# Contributing

Thanks for helping improve the Vietnamese language pack for DeepSeek Harness. Contributions of every
size are welcome: fixing one awkward string, translating a new namespace, or improving the tooling.

## Before you start

- Read [`GUIDE.md`](GUIDE.md) — it holds the translation rules, style guide, and the terminology
  glossary that all packs must follow.
- Read [`AGENTS.md`](AGENTS.md) — it explains which files are generated, which are hand-written, and
  the documentation language policy.
- You need **Node.js 22.18+** (any 24.x/26.x release) to run the tools. Both manifests declare
  `engines.node: ">=22.18"`; CI runs Ubuntu with Node 22.18, 24 and 26 plus one Windows leg (Node 24).
  The tools are TypeScript and Node executes them directly through native type stripping, so
  `node tools/validate/vi.ts` works in a fresh checkout.
- The bundle is the exception: run `npm install` once (it installs the `typescript` and `@types/node`
  devDependencies), then `node tools/build/client.ts` compiles `src/*.ts` and regenerates
  `plugin/client.js`, the `plugin/client.data.<revision>.js` chunk it loads, and `plugin/index.js`.
- Typecheck the whole repository with `npm run typecheck` (`tsc --noEmit` over `tools/` and `src/`).
- Run `npm test` for the unit suite under `tools/test/*.test.ts` (shared libraries, parsers, build
  safety, reports/release, commit messages, upstream snapshots and CLI behavior) plus the
  generated-artifact smoke test. `npm run verify` is the canonical pre-push check: it runs typecheck,
  validate, build, test and audit, and CI runs the same script before checking the worktree is clean
  (`git status --porcelain`, so untracked generated files fail too). Every CLI tool accepts `--help`;
  validators, audits and reports also accept `--json`.
- Re-extracting upstream strings additionally needs a local DSH installation, because the
  `tools/extract/dicts.ts`, `tools/extract/packages.ts` and `tools/extract/host-text.ts` scripts read
  their data directly out of the DSH `app.asar`. They run under plain Node, auto-detect the default
  Windows/macOS/Linux installs, and accept `--asar <path>` or `DSH_APP_ASAR` for other locations.

## The seven kinds of files

| Path | Policy |
|---|---|
| `extract/` | Generated snapshot of upstream DSH locale data. Do not edit. (`extract/reference/` holds read-only dumps of the upstream client bundles for maintainers — see its own `README.md`.) |
| `vi-packs/` | The translation output. **This is where namespace translation contributions go.** |
| `vi-meta/` | Overlay text for the plugin list and the approval card: package titles/descriptions (keyed by package name) and Host approval prompts (keyed by their English wording). Hand-written. |
| `src/` | The TypeScript source of the bundle: `client.ts` (browser half), `index.ts` (Host half), `types.d.ts` (global declarations). **This is where bundle behaviour changes go.** |
| `plugin/` | The installable bundle. `client.js`, `client.data.<revision>.js` and `index.js` are generated; the rest is hand-maintained. |
| `package.json` | The bundle manifest at the repository root, used when someone installs the plain Git URL. Keep it identical in name, version, description, `type`, `keywords`, `dsh.client` and `engines.node` to `plugin/package.json`; `tools/validate/manifest.ts` checks the identity fields up to `dsh.client`, exports, `files`, module entries, patch and locale files (keep `engines.node` aligned by hand). |
| `translation-variants.json` | Hand-written audit policy: each entry approves contextual Vietnamese renderings of one English source string and records why they differ. `tools/audit/consistency.ts --strict` fails on a new unapproved rendering; review a variant before adding it. |

## Translating or fixing strings

1. Open the English source for the namespace, e.g. `extract/en/chat.json`.
2. Open the Vietnamese pack, e.g. `vi-packs/chat.json`, and change **only the values**. Keys, key
   order, placeholders, and JSON formatting stay exactly as they are.
3. Validate the namespaces you touched:

   ```bash
   node tools/validate/vi.ts chat
   ```

   Errors must be fixed. Warnings (key order, line counts, length) are advisory — fix the ones your
   change introduced.
4. Run the quality audit and read the findings for your namespace:

   ```bash
   node tools/audit/vi.ts chat
   ```

5. Regenerate the bundle and run the unit + smoke tests:

   ```bash
   node tools/build/client.ts
   node tools/validate/json.ts
   npm test
   ```

All must succeed before you send a change (or run `npm run verify` for the whole pre-push sequence).
`tools/build/client.ts` refuses by default when a namespace is missing, a key is missing or extra, a
value is empty, placeholders differ from English, or Host/package copy breaks the translator rules that
`tools/validate/meta.ts` checks. `node tools/build/client.ts --allow-missing` tolerates missing
namespace pack files (`vi-packs/<ns>.json`) only: those namespaces are skipped and the skipped count is
reported in the build output, while missing keys, placeholder mismatches, empty values and missing
package/Host translations still fail the build.

## Translating package titles and descriptions

The plugin list (Plugin Manager, and Settings → Plugins → Built-in plugins) shows a title and
description that come from each package's own locale files, so they are not part of any namespace.
They live in `vi-meta/packages-*.json`, mirroring `extract/meta.json`:

1. Find the package in `extract/meta.json` (English `title`/`description`) and in the matching
   `vi-meta/packages-*.json` entry. The Chinese title in the snapshot states what the package does;
   a kebab English title such as `ui-chat` is an internal id, so translate its meaning.
2. Fill `title` (short noun phrase, no trailing period) and, when the package has one, `description`
   (one sentence, product copy). Keep package keys, order, and JSON formatting unchanged.
3. Validate, regenerate, and test:

   ```bash
   node tools/validate/meta.ts
   node tools/build/client.ts
   npm test
   ```

`tools/validate/meta.ts` fails when a shipped package has no translation, when an entry names a package
that no longer exists, and when two packages that share one English title carry different Vietnamese
text — the browser overlay keys translations by the English wording. `--partial` reports coverage
without failing, which is useful while translating a batch.

### Translating approval prompts (Host copy)

The approval card shows a reason the Host builds and sends with the permission request — a sandbox
escalation ("Allow this operation with danger-full-access permissions: …") or an Auto permission
prompt ("Auto authorization couldn't run for this tool call: …"). Those arrive as Host language maps
with no `vi` key, so they live in `vi-meta/host-text.json`, keyed by the English wording and
mirrored against `extract/host-text.json`:

1. Re-run `node tools/extract/host-text.ts` to refresh `extract/host-text.json` from the installed
   build, and diff it before adding entries.
2. One key per English wording, placeholders such as `{mode}`, `{justification}`, `{reason}`,
   `{count}` and `{cause}` unchanged; the translated frame may reorder them, but the placeholder
   names must match.
3. Permission modes and reviewer reasons are kept verbatim — translate the frame, not the value.

`tools/validate/meta.ts` and `tools/build/client.ts` run the same coverage checks on this file as on the
package lists, and `tools/test/client.ts` exercises the matcher (exact wording, then template).

### Non-negotiables

- Placeholders keep identical spelling and braces: `{name}`, `{count}`, `{{x}}`. Move them where
  Vietnamese word order needs them; never translate or re-format them.
- No CJK characters, no leftover English outside the allowed technical tokens, `…` stays `…`.
- Keep technical tokens verbatim: keyboard keys, `JSON`, `Markdown`, `MCP`, `API`, `URL`, file
  extensions, product and model names, anything in backticks.
- Sentence case for labels (`Cài đặt`, not `Cài Đặt`); no trailing period on buttons, labels, menu
  items, and titles.
- Use the glossary from `GUIDE.md` consistently. If a better term exists, propose it in the change
  description — do not introduce a one-off variant in a single file.
- Preserve Markdown structure in long help texts: `###` headings, `>` quotes, `-` lists, blank lines.

## Adding a namespace

Namespaces come from the upstream dictionary extraction, not from this repository. When DSH ships a
new namespace:

```bash
node tools/extract/dicts.ts      # re-read locale data from the installed DSH build
node tools/extract/dataset.ts    # rebuild extract/en/*.json + extract/manifest.json
```

Then create `vi-packs/<file>.json` with the same keys in the same order, translate, and run the full
check:

   ```bash
   node tools/validate/vi.ts
   node tools/validate/json.ts
   node tools/build/client.ts
   npm test
   ```

If the namespace or key count changed, update the numbers quoted in `README.md` and
`plugin/README.md` **and** `AGENTS.md`, plus the namespace count in the `description` of both
`package.json` and `plugin/package.json`, in the same change; `node tools/validate/docs.ts` fails when
any of them drift from `extract/` (it also checks the quoted DSH `appVersion`, distinct
title/description counts, client-package count and the parallel feature list in `plugin/locale/*.json`).

## npm scripts

`package.json` wires the common sequences; the raw commands are equivalent when running a single tool.

| Script | Runs |
|---|---|
| `npm run verify` | `npm run typecheck && npm run validate && npm run build && npm test && npm run audit` — canonical pre-push check, also used by CI |
| `npm run build` | `node tools/build/client.ts` |
| `npm test` | `node tools/test/run.ts && node tools/test/client.ts` |
| `npm run test:unit` | `node tools/test/run.ts` |
| `npm run validate` | `node tools/validate/vi.ts && node tools/validate/meta.ts && node tools/validate/manifest.ts && node tools/validate/json.ts && node tools/validate/docs.ts` |
| `npm run validate:commits -- <range>` | `node tools/validate/commits.ts <range>` |
| `npm run audit` | `node tools/audit/vi.ts --strict && node tools/audit/consistency.ts --strict` |
| `npm run dataset` | `node tools/extract/dataset.ts` |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run upstream:diff` | `node tools/check/upstream.ts` |
| `npm run coverage` | `node tools/report/coverage.ts` |
| `npm run release:bump` | `node tools/release/bump.ts` |

CI runs `npm run verify`, then fails when `git status --porcelain` shows any worktree change left by
the rebuild — modified tracked artifacts and newly generated untracked files alike.

## Tooling changes

The tools are **TypeScript** (`tools/**/*.ts`) that Node runs straight from source through native type
stripping, so the tools themselves need no build step and no runtime dependency. The bundle is different: `src/*.ts`
is compiled by `tsc` (a devDependency) and composed into `plugin/` by `tools/build/client.ts`. Add a
dependency only when the task clearly needs it, and say so in the change.

- Type-only syntax: `tsconfig.json` sets `erasableSyntaxOnly`, so no `enum`, no `namespace`, no
  parameter properties. Relative imports name the real file (`./lib/repo.ts`), and type-only imports
  use `import type`.
- `src/types.d.ts` is a **global** declaration file (no top-level `import`/`export`). That is what lets
  `src/client.ts` compile with no import at all — a type-only import would still make TypeScript emit
  `export {}` and break the classic-script requirement below.
- The three artifacts in `plugin/` stay plain JavaScript: the Host Loader imports `plugin/index.js`
  directly (so it keeps its `export`), and `@deepseek-ai/dsh-client-modules` concatenates
  `plugin/client.js` into one classic script (so it must have no top-level `import`/`export`). The
  translation chunk `plugin/client.data.<revision>.js` is a classic script as well: it registers a
  factory under the entry's id and its own `client.<name>.js` file name, and the browser half loads
  it with `require.async` before registering a dictionary. `tools/build/client.ts` and `tools/test/client.ts` both
  assert these shapes.
- `tools/build/client.ts` wraps the compiled browser entry and `DATA_CHUNK` in a private function
  scope. HMR and an uninstall/reinstall in an open page execute the changed entry again in the same
  page realm; top-level declarations in `plugin/client.js` would collide with the previous run or
  leak into other plugins. Do not unwrap it or emit top-level declarations in the browser artifact.
- `tsconfig.build.json` is the emit config (`src/` → `.tmp/dist/`); `tsconfig.json` is the typecheck
  config for `tools/` and `src/`. `.tmp/` and `node_modules/` are git-ignored; the `plugin/` artifacts
  are committed.

- `tools/extract/dicts.ts` — parse locale dictionaries out of the installed DSH client bundles (needs the
  shared plain-Node `app.asar` reader; no Electron-as-node interpreter). Accepts `--asar`, `--out <dir>`
  and `--dry-run`.
- `tools/extract/packages.ts` — read package titles/descriptions from the same `app.asar` into `extract/meta.json`
  (it also reads the official on-demand catalog, whose bundles are not installed yet but do appear in
  the Plugin Manager). Accepts `--asar`, `--out <dir>` and `--dry-run`.
- `tools/extract/host-text.ts` — read the approval prompts the Host localizes into `extract/host-text.json`.
  Accepts `--asar`, `--out <dir>`, `--dry-run`, `--config <file>` and `--list-unmatched`.
- `tools/extract/dataset.ts` — split `dicts-v2.json` into per-namespace English sources plus the manifest.
  Accepts `--out <dir>` and `--dry-run`.
- `tools/build/client.ts` — compile `src/` with `tsc` and generate `plugin/client.js`, the
  `plugin/client.data.<revision>.js` chunk, and `plugin/index.js` from `vi-packs/` and `vi-meta/`.
- `tools/validate/vi.ts` — strict structural validation of the dictionaries.
- `tools/validate/meta.ts` — strict coverage validation of the package titles/descriptions and Host copy.
- `tools/validate/manifest.ts` — check both manifests, exports, `files`, wrapper patch, and locale files.
- `tools/validate/json.ts` — check canonical JSON formatting and duplicate keys in translation data.
- `tools/validate/docs.ts` — check that prose baseline counts match the generated snapshots.
- `tools/audit/vi.ts` — advisory quality audit (packs and `vi-meta`); `--strict` fails on hard findings.
  Namespace arguments skip `vi-meta` overlays unless `--meta` is passed; `--no-meta` always skips them.
- `tools/audit/consistency.ts` — advisory cross-namespace wording audit; `--strict` fails on variants
  not approved in `translation-variants.json` and on stale/unused allowlist rules.
- `tools/test/run.ts` and `tools/test/*.test.ts` — `node:test` unit suite for shared libraries,
  parsers, build safety, reports/release, commit messages, upstream snapshots and CLI behavior
  (validator failure-path coverage is still being filled in).
- `tools/test/client.ts` — load the generated artifacts (the client half and its chunk in `node:vm`, the Host
  half as a module) against a stub locale service, including malformed-chunk fallback, Host-template
  skipping, overlay disposal, re-execution and concurrent instances.
- `tools/check/upstream.ts` — extract the installed DSH into a temp directory and diff it against
  `extract/` without modifying the repository. `.github/workflows/upstream-drift.yml` runs the same
  diff weekly (Monday 03:00 UTC) and on manual dispatch, alongside `tools/report/coverage.ts`; on a
  hosted runner without DSH, dispatch it with `asar_url` set to an `https://` URL of an `app.asar`.
  The JSON/Markdown reports upload as the `upstream-drift-reports` artifact.
- `tools/report/coverage.ts` — emit human/JSON/Markdown coverage; `--check` fails on gaps.
- `tools/release/bump.ts` — bump both manifests and `package-lock.json`; `--dry-run` previews.

`tools/lib/` holds what more than one script needs, so nothing is copy-pasted between them:
`repo.ts` (repository root, safe JSON I/O, atomic writes, the manifest), `text.ts` (placeholders, CJK
ranges, technical tokens), `meta.ts` (`vi-meta` part files, coverage and shared text checks),
`bundle-text.ts` (language maps in minified bundles), `js-literal.ts` (literal/argument parser),
`bundle.ts` (bundle directory/manifests), `asar.ts` (installed-build detection and bounded archive
reader), `cli.ts` (strict flags/options/help), `json-hygiene.ts`, `commits.ts` (Conventional Commit
subject checks), `variants.ts`, `upstream.ts` and `release.ts`. If two scripts start repeating a block,
move it there. See `tools/lib/README.md`.

The scripts resolve the repository root from their own location (through `tools/lib/repo.ts`), so
they run from any working directory and the checkout can live anywhere. The three `tools/extract/`
scripts that read the archive (`dicts.ts`, `packages.ts`, `host-text.ts`) are the only tools that
read outside the repository: they auto-detect the default Windows/macOS DSH install and take
`DSH_APP_ASAR` (path to the installed `app.asar`) when DSH lives
elsewhere. Do not commit machine-specific paths.

## Documentation

Documentation follows a fixed split: the user-facing `README.md`, `plugin/README.md`,
`tools/lib/README.md`, and `extract/reference/README.md` are Vietnamese; `AGENTS.md`,
`CONTRIBUTING.md`, and `GUIDE.md` are English. When you change behavior, counts, paths, or commands,
update the affected prose in the same change, then run `node tools/validate/docs.ts`.

## Branch and commit conventions

- Branch from `main` and use `<type>/<short-kebab-summary>`, for example `feat/tool-cli` or
  `fix/host-template-guard`. Do not commit directly to `main`.
- Commit messages use Conventional Commits: `<type>(<scope>): <imperative summary>`, where `type` is one
  of `feat`, `fix`, `refactor`, `test`, `docs`, `ci`, or `chore`. The scope is optional and lowercase;
  keep the subject at most 72 characters; put rationale and verification in the body. Mark a breaking
  change with `!` before the colon or a `BREAKING CHANGE:` footer.
- CI validates the subject of every commit in each pull request and pushed range, including merge
  commits. GitHub's default merge and squash messages are not conventional: edit the merge commit
  message before merging, or use a Conventional Commit pull request title when squash/rebase merging.
  Check locally with `node tools/validate/commits.ts <range>`.
- Keep each commit focused on one concern. Generated artifacts (`plugin/client.js`,
  `plugin/client.data.*.js`, `plugin/index.js`, `extract/dicts-v2.json`, `extract/summary-v2.txt`) travel
  with the source change that regenerated them.

## Sending a change

- Keep the change focused: one namespace family or one concern per change. Avoid reformatting
  untouched files, since that obscures the actual translation diff.
- In the description, name the namespaces touched and paste the tail of the validator output
  (`OK` or the remaining warnings).
- Call out anything you had to interpret: ambiguous English source, a string that must stay English,
  or a term you would like to change repo-wide.
- Never edit `plugin/client.js`, `plugin/client.data.*.js` or `plugin/index.js` by hand. If the diff
  contains hand edits to any of them, regenerate them with `node tools/build/client.ts` instead.

### Review checklist

- [ ] `npm run verify` passes (typecheck → validate → build → test → audit).
- [ ] `node tools/validate/vi.ts` reports `OK`.
- [ ] `node tools/validate/meta.ts` reports `OK` when package text changed.
- [ ] `node tools/validate/manifest.ts`, `node tools/validate/json.ts` and `node tools/validate/docs.ts` report `OK`.
- [ ] `node tools/build/client.ts` and `node tools/test/client.ts` succeed.
- [ ] `npm test` passes (unit suite + artifact smoke test).
- [ ] `node tools/validate/commits.ts <range>` passes for the commit range being sent.
- [ ] `node tools/audit/vi.ts --strict` and `node tools/audit/consistency.ts --strict` pass; any new
  approved contextual variant has a reason in `translation-variants.json`.
- [ ] Glossary terms match `GUIDE.md`; no new terminology variants.
- [ ] Placeholders, Markdown markers, line breaks, and key order unchanged.
- [ ] Quoted counts, version, commands and manifest/locale wording in the docs still match the repository.
- [ ] `npm run typecheck` reports no errors when TypeScript is installed.

## Respectful collaboration

Assume good intent, critique the wording rather than the author, and keep discussions on the content
of the pack. Vietnamese has regional variation; pick the neutral phrasing the glossary prescribes,
and if a better neutral option exists, raise it as a proposal instead of unilaterally switching a
term.

## License

The project is MIT licensed (see [`LICENSE`](LICENSE)). By contributing you agree that your
contribution is released under the same license, and that the copyright notice is retained.
