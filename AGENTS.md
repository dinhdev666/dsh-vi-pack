# AGENTS.md

Working notes for coding agents (and humans) changing this repository. Read this file before editing
anything, then read [`GUIDE.md`](GUIDE.md) for translation rules.

## What this repository is

A Vietnamese (`vi`) locale pack for the **DeepSeek Harness (DSH)**. The repository holds
seven different kinds of files, and each has a different edit policy:

1. **`extract/` — generated, read-only.** Locale dictionaries pulled out of an installed DSH build
   (`app.asar`) plus derived artifacts (`manifest.json`, `dicts-v2.json`, `summary-v2.txt`,
   `validation.txt`, `extract/en/*.json`, `meta.json`, `host-text.json`). Never hand-edit;
   regenerate with the scripts in `tools/`.
   The `extract/reference/` subfolder is different: it holds read-only dumps of the upstream client
   bundles for maintainers (see its own `README.md`). No script generates or reads it.
2. **`vi-packs/` — hand-written translation output.** One JSON file per namespace, mirroring
   `extract/en/<ns>.json` key for key. This is where namespace translation work happens.
3. **`vi-meta/` — hand-written overlay text.** `packages-*.json` maps an installed package's name
   to its Vietnamese `title` and `description`, mirroring `extract/meta.json` (the English source
   snapshot); `host-text.json` maps the English wording of Host copy — approval prompts, refusals —
   to its Vietnamese wording, mirroring `extract/host-text.json`. A locale namespace cannot carry
   either family: package titles, descriptions and approval reasons are Host data built from the
   packages' own locale files, so the bundle ships the translations and resolves them through the
   documented `locale.resolveText` entry point.
4. **`plugin/` — the shippable DSH bundle.** `client.js`, `client.data.<revision>.js` and `index.js`
   are **generated** from `src/*.ts` plus `vi-packs/` and `vi-meta/` by `tools/build/client.ts`; the
   rest (`package.json`,
   `cordis.patch.yml`, `locale/*.json`, `icon.svg`) is hand-maintained but rarely changes.
   The translation data is not in `client.js`: the build writes it to the package-local chunk whose
   name carries its content revision, and the browser half loads that chunk through
   `require.async` before it registers a dictionary. A chunk that cannot be loaded leaves the pack
   usable — the language is registered and every key falls back to English.
   `plugin/locale/` carries the
   bundle's own display text, one file per language id DSH supports (`de`, `en`, `es`, `fr`, `ja`,
   `pt`, `ru`, `zh`) plus `vi`; the Host reads every `locale/*.json` as a language map, so every file
   keeps `meta.title` at `DSH Vi Pack` and translates only `meta.description`.
5. **`src/` — the TypeScript source of the bundle.** `client.ts` is the browser half and `index.ts`
   the Host half; `types.d.ts` holds the global declarations both use. This is the only place bundle
   behaviour is written. `tools/build/client.ts` compiles `src/` with `tsc` into `.tmp/dist/`, then
   writes the three artifacts in `plugin/`.
6. **`package.json` (repository root) — the install face of a plain Git URL.** A Git install packages
   the repository root, so this manifest declares `dsh.bundle` (pointing at
   `plugin/cordis.patch.yml`) and re-exports the bundle files under `plugin/`. `plugin/package.json`
   remains the install face of the subdirectory spec
   (`<repository-url>#path:/plugin`), which downloads this folder alone;
   `node tools/validate/manifest.ts` keeps the two in sync.
7. **`translation-variants.json` — hand-written audit policy.** Each entry approves one English
   source string's contextual Vietnamese renderings and records why they legitimately differ.
   `tools/audit/consistency.ts --strict` fails on a new rendering not listed here; review a variant
   before adding it, and never use the file to hide unexplained drift.

Current baseline: **DSH 0.4.1-alpha.1** — **92 namespaces, 5,638 keys** across 78 client packages,
plus **319 package titles and 126 descriptions** (317 and 126 distinct English strings — two pairs of
packages share one English title, and the overlay keys translations by that English string) and
**4 Host reason texts**. Treat any deviation from these numbers as a signal to investigate, not to
"fix" by editing counts in prose.

## Documentation language policy

This is a settled decision — do not ask again.

| File | Language |
|---|---|
| `README.md` | **Vietnamese** |
| `AGENTS.md` | English |
| `CONTRIBUTING.md` | English |
| `GUIDE.md` | English (the glossary table stays bilingual by design) |
| `plugin/README.md` | **Vietnamese** |
| `tools/lib/README.md`, `extract/reference/README.md` | **Vietnamese** |
| Code comments, commit messages, task notes | English |
| User-facing UI copy in `vi-packs/` | Vietnamese |

When you add a new top-level document, follow the same split: user-facing overview in Vietnamese,
maintainer-facing material in English. Do not rewrite existing documents into the other language
unless explicitly asked.

## Golden rules

- **Never hand-edit `plugin/client.js`, `plugin/client.data.*.js` or `plugin/index.js`.** All are
  generated from `src/*.ts` plus `vi-packs/*.json` and `vi-meta/*.json` by
  `node tools/build/client.ts`. Bundle behaviour belongs in `src/`; translation wording belongs in
  `vi-packs/` and `vi-meta/`.
- **Two manifests, one bundle.** The repository-root `package.json` and `plugin/package.json` describe
  the same package: keep their name, version, description, type, keywords, `dsh.client`, and
  `engines.node` identical, keep exports aligned after the root's `plugin/` prefix, and keep every
  required artifact in `files`. Each manifest needs a module entry at its own root (`main`, or an
  `index.js` beside the manifest): the Loader resolves the bundle module the CommonJS way, so a
  manifest with only `exports` installs and then fails to activate. `node tools/validate/manifest.ts`
  checks name/version/description/`type`/`keywords`/`dsh.client` equality, exports, files, module
  entries, the wrapper patch and locale files; `engines.node` is not compared, so keep it identical by hand.
- **Never edit `extract/`.** It is a snapshot of the upstream DSH locale data. If it looks wrong,
  re-run the extraction scripts.
- **Same keys, same order, same placeholders.** No added, removed, renamed, or reordered keys;
  `{name}`, `{count}`, `{{x}}` keep identical spelling and braces; no CJK characters; `…` stays `…`.
- **`vi-meta/` keys are package names, not UI keys.** Keep `extract/meta.json` order inside each
  part file, never rename a package, and give two packages that share an English title the same
  Vietnamese wording — the browser overlay looks translations up by the English string.
- **`vi-meta/host-text.json` keys are English templates.** One key per Host string, `{name}`
  placeholders unchanged; a key that no longer exists upstream is stale and the validator rejects
  it.
- **Keep technical tokens verbatim** and follow the glossary in `GUIDE.md`. Terminology is settled
  repo-wide: change a term only by sweeping every pack, not one file.
- **JSON hygiene:** UTF-8, 2-space indentation, exactly one trailing newline, no trailing spaces, no
  duplicate keys. `node tools/validate/json.ts` enforces it for translation data and snapshots.
- **No tooling churn.** Do not reformat unrelated packs, do not rename scripts or restructure
  `tools/` as a side effect of another task. Shared code that two scripts need belongs in
  `tools/lib/`, not copied into each of them. Adding a dependency is allowed when the task needs it
  (the build needs `typescript` and `@types/node`, both devDependencies), but say so in the change.

## Commands

Run these from the repository root. Each script resolves the repository root from its own location,
so an absolute script path also works from any working directory. The scripts are grouped by role —
`tools/extract/` reads the installed build, `tools/build/` composes the bundle, `tools/validate/`
and `tools/audit/` check the packs, `tools/test/` smoke-tests the artifacts — and the shared helpers
they build on live in `tools/lib/` (see `tools/lib/README.md`).

The tools are **TypeScript** (`.ts`). Node 22.18+ (any 24.x/26.x release) runs them straight from
source through native type stripping, so the tools themselves need no build step. The bundle is the
exception: `src/*.ts` is compiled by `tsc` (a devDependency, installed with `npm install`) into
`.tmp/dist/`, and `tools/build/client.ts` composes the three artifacts in `plugin/` from that output.
`tsconfig.json` typechecks `tools/` and `src/` together (`npm run typecheck`), while
`tsconfig.build.json` is the emit config the build uses.

```bash
npm install                                  # once: typescript + @types/node (devDependencies)
node tools/validate/vi.ts                    # strict check: parity, placeholders, CJK, whitespace
node tools/validate/vi.ts <ns> [...]         # scope to specific namespaces
node tools/validate/meta.ts                  # strict check: package titles/descriptions coverage
node tools/validate/meta.ts --partial        # same checks, missing entries reported, not failed
node tools/validate/manifest.ts              # strict check: manifests, exports, files and locale describe one bundle
node tools/validate/json.ts                  # strict check: canonical JSON, LF, final newline, no duplicate keys
node tools/validate/docs.ts                  # strict check: baseline counts quoted in docs match snapshots
node tools/validate/commits.ts <range>       # strict check: Conventional Commit subjects in a git revision range
node tools/audit/vi.ts                       # soft check: leftover English, glossary drift, spacing (packs + vi-meta)
node tools/audit/vi.ts chat --meta           # scope packs to chat but still audit vi-meta overlays (--no-meta skips them)
node tools/audit/consistency.ts              # soft check: same English source, differing Vietnamese wording across namespaces
node tools/audit/vi.ts --strict              # fail on English/glossary/spacing findings
node tools/audit/consistency.ts --strict     # fail on unapproved variant groups or stale allowlist rules (translation-variants.json)
node tools/build/client.ts                   # compile src/ and regenerate plugin/client.js + plugin/client.data.*.js + plugin/index.js
node tools/build/client.ts --allow-missing   # same, tolerating missing namespace pack files (vi-packs/<ns>.json)
node tools/test/client.ts                    # smoke-test the artifacts (entry, chunk, Host half) against a stubbed locale service
npm test                                     # unit tests under tools/test/*.test.ts, then the artifact smoke test
npm run test:unit                            # all node:test unit files under tools/test/*.test.ts (libs, build safety, reports/release, commits, CLI)
npm run verify                               # canonical pre-push check: typecheck → validate → build → test → audit
node tools/check/upstream.ts                 # extract installed DSH to temp dir and diff against extract/ (--asar, --allow-drift, --json, --keep)
node tools/report/coverage.ts                # coverage report (--json, --markdown, --out, --check)
node tools/release/bump.ts patch --dry-run   # preview bumping both manifests and package-lock.json
node tools/extract/dicts.ts                  # re-extract locales from the installed DSH build (--asar, --out, --dry-run)
node tools/extract/packages.ts                # re-extract package titles/descriptions into extract/meta.json (--asar, --out, --dry-run)
node tools/extract/host-text.ts              # re-extract Host reason texts into extract/host-text.json (--asar, --out, --dry-run, --config, --list-unmatched)
node tools/extract/dataset.ts                # rebuild extract/en/*.json + manifest.json (--out, --dry-run)
npm run typecheck                            # tsc --noEmit over tools/ and src/
```

`npm run verify` is the canonical pre-push check shared by local runs and CI: it runs typecheck,
validate, build, test and audit in that order. CI then checks the worktree with
`git status --porcelain` and fails on any modified or untracked file left by the rebuild (a new
chunk counts, not just a diff to tracked artifacts). Commit-subject validation needs a revision range,
so it stays a separate step (`npm run validate:commits -- <range>`).

The npm scripts map to the raw commands:

| Script | Runs |
|---|---|
| `npm run verify` | `npm run typecheck && npm run validate && npm run build && npm test && npm run audit` |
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

`tools/build/client.ts` is strict by default: it refuses to build when a namespace is missing, a key is
missing or extra, a value is empty, placeholders differ from English, or package/Host overlay text
breaks the translator rules. `--allow-missing` only tolerates missing namespace pack files
(`vi-packs/<ns>.json`): those namespaces are skipped and the skipped count is reported in the build
output. Missing keys, placeholder mismatches, empty values and missing package/Host translations are
still build failures.

`tools/test/run.ts` runs every `tools/test/*.test.ts` file through `node --test`; `tools/test/client.ts`
is the standalone artifact smoke test and is not picked up by the unit runner.

All three extraction scripts (`dicts.ts`, `packages.ts`, `host-text.ts`) run under plain `node` and
read `app.asar` through the shared reader in `tools/lib/asar.ts`. They need the installed build and
auto-detect default Windows/macOS/Linux paths; pass `--asar <path>` or set `DSH_APP_ASAR` when DSH
lives somewhere else. The reader validates archive bounds, reads complete buffers, and exposes
`close()`; scripts close it when finished. `tools/extract/host-text.config.json` configures the
property pattern and special templates the Host-copy scanner looks for, and missing known templates
produce a warning and non-zero exit instead of silently disappearing.

## Working recipes

**Change or fix a translation.** Edit the value in `vi-packs/<ns>.json` only, keeping position and
placeholders intact → `node tools/validate/vi.ts <ns>` → `node tools/audit/vi.ts <ns>` →
`node tools/build/client.ts` → `node tools/test/client.ts`.

**Translate new or changed upstream strings.** Run `tools/extract/dicts.ts` then `tools/extract/dataset.ts`,
diff `extract/en/` against the previous state, add the missing keys in the same order as the source,
translate, then validate → build → test. If the baseline moved, update the counts quoted in
`README.md`, `plugin/README.md` and `AGENTS.md`, plus the namespace count in the `description` of both
`package.json` and `plugin/package.json`, then run `node tools/validate/docs.ts` (it also checks the
quoted DSH `appVersion`, distinct title/description counts, client-package count and locale feature
list).

**Translate a package title or description.** Re-run `node tools/extract/packages.ts`, diff
`extract/meta.json` against the previous state, add the missing package names to a
`vi-meta/packages-*.json` part file (keep the part files' ordering and the shared-English-title
rule), translate `title` and `description`, then `node tools/validate/meta.ts` → build → test.
The overlay reaches the Plugin Manager, the built-in plugin inventory and anywhere else that renders
`locale.resolveText` output; a brand-new package still needs a DSH restart before its row appears.

**Translate Host copy (approval reasons).** Re-run `node tools/extract/host-text.ts`, diff
`extract/host-text.json` against the previous state, add the missing English wording to
`vi-meta/host-text.json`, translate it, keep the `{name}` placeholders, then
`node tools/validate/meta.ts` → build → test. The overlay matches the English wording first
exactly, then as a template, so a Host prompt that interpolates values keeps them.

**Touch the plugin manifest.** `package.json` (repository root), `plugin/package.json`, and
`plugin/cordis.patch.yml` define how DSH loads the bundle (`dsh.bundle.patch` inserts the `dsh-vi-pack`
entry; `dsh.client` declares the web bundle and its `locale` dependency). Changing them changes
install behavior — verify by installing the bundle into a DSH profile and reloading the GUI. A
manifest without a module entry (`main`, or `index.js` at its root) installs but fails to activate:
`failed to import: ... /index.js`.

## Definition of done

A change is complete only when all of the following hold:

1. `node tools/validate/vi.ts` prints `OK` (zero errors).
2. `node tools/validate/meta.ts` prints `OK` (every shipped package title/description and every
   Host reason template covered).
3. `node tools/validate/manifest.ts`, `node tools/validate/json.ts` and `node tools/validate/docs.ts`
   print `OK`.
4. `node tools/build/client.ts` succeeds; `plugin/client.js` and the `plugin/client.data.*.js` chunk
   it names match the current `vi-packs/` and `vi-meta/`.
5. `npm test` passes (unit tests under `tools/test/*.test.ts` plus `tools/test/client.ts`).
6. `node tools/audit/vi.ts --strict` and `node tools/audit/consistency.ts --strict` pass with no
   blocking findings. Approved contextual variants belong in `translation-variants.json` with a reason;
   do not silence new drift by adding it to the allowlist without review.
7. Any prose that quotes counts, paths, or commands still matches reality.
8. Commit subjects follow Conventional Commits; `node tools/validate/commits.ts <range>` passes (CI runs it on every pull request and pushed range).
9. `npm run verify` passes; CI runs the same script and then fails on any worktree change left by
   the rebuild, including untracked artifacts.

## Pitfalls

- **Keep paths portable.** Every script in `tools/` resolves the repository root through
  `tools/lib/repo.ts` (from its own file location), so the checkout can live anywhere and the tools
  run from any working directory; do not reintroduce hard-coded roots. The one external path is the
  installed DSH build read by the three extraction scripts (`tools/extract/dicts.ts`,
  `tools/extract/packages.ts`, `tools/extract/host-text.ts`): `tools/lib/asar.ts` auto-detects the
  default Windows/macOS/Linux installs and accepts `--asar <path>` or `DSH_APP_ASAR` (path to the
  installed `app.asar`) otherwise.
- **The bundle is compiled, the tools are not.** `src/*.ts` is TypeScript that `tsc` compiles to
  `.tmp/dist/`; `tools/build/client.ts` then writes `plugin/client.js`,
  `plugin/client.data.<revision>.js` and `plugin/index.js`. The artifacts are the shipped files, so
  they must stay plain JavaScript: the Host Loader imports `plugin/index.js` directly (it needs its
  `export`), and `@deepseek-ai/dsh-client-modules` concatenates `plugin/client.js` into one classic
  script (a top-level `import`/`export` there is a syntax error). The chunk is a classic script too:
  it registers a factory through the same browser global, and the module system only accepts the
  `client.<name>.js` shape. `tools/build/client.ts` asserts all three shapes, and `tools/test/client.ts` asserts
  them again on the written artifacts.
- **The browser entry must be safe to execute again in the same page.** HMR and an uninstall/reinstall
  in an open page re-run `plugin/client.js` in the same global realm. `tools/build/client.ts`
  therefore wraps the compiled entry and its `DATA_CHUNK` constant in a private function scope:
  top-level `const`/`let`/`class` declarations would otherwise throw a `SyntaxError` on the second
  execution, and top-level `var`/functions would leak into other bundles. The smoke test executes
  the artifact twice in one `node:vm` realm and checks for a fresh registration and no leaked
  declarations.
- **The translation chunk is content-addressed and loaded lazily.** Its file name carries the SHA-1
  revision of the JSON it holds, so a data-only change renames it and no browser can be served a
  stale copy from the immutable cache; the build deletes the previous revision. `client.js` names the
  current file in `DATA_CHUNK` and loads it with `require.async` inside `apply`, which is therefore
  asynchronous: the language is registered first, and a chunk that fails to load leaves the pack on
  the English fallback with one console warning. Do not inline the data back into `client.js`, and do
  not rename the chunk to a fixed file name — both decisions are what keep the pack small and the
  cache correct.
- **Keep the source type-strippable and module-free where it matters.** `tsconfig.json` sets
  `erasableSyntaxOnly` and `verbatimModuleSyntax`: no `enum`, no `namespace`, no parameter
  properties, type-only imports as `import type`, and every relative import names the real `.ts`
  file. `src/types.d.ts` is a **global** declaration file (no top-level `import`/`export`) so
  `src/client.ts` needs no import at all — a type-only import would still make TypeScript treat the
  file as a module and emit `export {}`, which the classic-script check rejects.
- **Dependencies are allowed but minimal.** `typescript` and `@types/node` are devDependencies the
  build needs; `tools/lib/asar.ts` still carries its own small `app.asar` reader, so the tools
  themselves run on `node:` builtins alone. Adding another dependency needs a reason in the change.
- **Runtime state is per materialization.** `src/client.ts` keeps loaded maps and compiled Host
  templates inside each factory call, validates the chunk payload before registering effects, skips an
  unusable Host template with one warning, and restores `locale.resolveText` only when its own wrapper
  is still current. Keep these guards when changing the runtime; `tools/test/client.ts` covers malformed
  chunks, template skipping, prototype restoration, nested wrappers and concurrent instances.
- **Tools share one CLI and parser layer.** `tools/lib/cli.ts` provides strict `--help`/`--json`/option
  parsing for scripts; `tools/lib/js-literal.ts` owns the JavaScript literal/argument reader used by
  extraction; `tools/lib/json-hygiene.ts` checks canonical JSON and duplicate keys. Add unit tests in
  `tools/test/*.test.ts` and run them through `npm test`.
- **Package and Host text is matched by its English wording, not by package name or key.**
  `tools/build/client.ts` turns both `vi-meta/` families into English → Vietnamese maps, so an upstream
  wording change silently disables the translation until `tools/extract/packages.ts` (or
  `tools/extract/host-text.ts`) is re-run and the entry updated. `tools/validate/meta.ts` is what catches it;
  never key the maps by anything else.
- **Do not "improve" short labels for length.** The validator warns on long translations; a
  natural shorter wording beats a literal one, but meaning must not drift.
- **Warnings are not errors** (key order, line counts, Markdown markers, length). Read them, fix the
  ones your change caused, and do not silence them by editing the validators.
- **Do not reintroduce duplicated helpers.** A script that needs the repo root, JSON I/O, placeholder
  parsing, `vi-meta` discovery, or `app.asar` access imports it from `tools/lib/`; copying the block
  into a second script is what this layout exists to prevent.

## Translation consistency across namespaces

The same English source string can appear in several namespaces, and it must usually
carry **the same Vietnamese wording** everywhere. Different namespaces were often
translated in separate passes, so drift is common — e.g. `Compact` rendered as
`Gọn` in `chat` but `Nén` in `command`; `Workspace Write` as
`Ghi vào không gian làm việc` vs `Ghi không gian làm việc`; `now` as
`bây giờ` in `reference` vs `vừa xong` in `workspace`.

**Rule.** When the English source string is identical, prefer the wording that is
already used in the most places (the majority form) and change the outliers to it.
Do not invent a third variant to settle a tie. Keep the chosen form consistent
across every namespace that shares the English string.

**Before declaring a batch done, run both checks.** `node tools/audit/vi.ts --strict` flags
leftover English, glossary drift and spacing artifacts in packs and `vi-meta`, plus an
advisory ASCII bucket. `node tools/audit/consistency.ts --strict` groups every namespace
value by its English source and reports English strings with more than one distinct
Vietnamese rendering not covered by `translation-variants.json`. Both accept namespace
arguments to scope the check and reject unknown names with exit status 1.

**Contextual variants are legitimate and should stay.** Not every difference is a
bug. The audit is a starting point for judgment, not a rule to flatten everything:

- **Different meaning:** `Compact` → `Gọn` (a display setting) vs `Nén` (a compaction
  command); `Remove` → `Gỡ` (a plugin) vs `Xóa` (a source) vs `Gỡ bỏ` (a shortcut).
- **Different grammatical position:** weekdays are `Thứ 2` in a sentence but
  `thứ 2` in a schedule label; `Enable` is `Bật` (an action) but `Enabled` is
  `Đã bật` (a status).
- **Different formatting:** `{minutes}m {seconds}s` stays compact in `job` but expands
  to `{minutes} phút {seconds} giây` in `subagent`.
- **Different sense of time:** `now` → `bây giờ` vs `vừa xong`.

When a group is a genuine contextual variant, leave it and note it in the report —
do not force a one-size-fits-all wording that reads worse in one namespace.

## License

MIT — see [`LICENSE`](LICENSE). Copyright (c) 2026 Phạm Văn Định. Contributions are accepted under
the same terms.
