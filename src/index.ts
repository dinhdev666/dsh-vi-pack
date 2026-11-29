/**
 * Host half of the Vietnamese language bundle — the source of the generated `plugin/index.js`.
 *
 * `tools/build/client.ts` compiles this file with `tsc`, so `plugin/index.js` is a pure artifact
 * and never edited by hand. The Host half is deliberately empty: every behaviour lives in the
 * browser half (`src/client.ts`), which owns the dictionaries and the package/Host text overlay.
 *
 * The file stays an ES module with one named export, because the Host Loader imports the bundle
 * entry directly (`exports["."]` in both manifests) and the smoke test asserts that shape.
 */

/** Activate the Host half; the language pack needs no Host-side state. */
export function apply(): void {}