# Vendored node-semver 7.8.6

This directory is a verbatim copy of the runtime files of
[`semver@7.8.6`](https://github.com/npm/node-semver) (ISC License, see `LICENSE`)
that DeepSeek Harness 0.3.0-rc.2 itself resolves for plugin admission.

- Source: `resources/app.asar/dsh/node_modules/semver` in the installed
  DeepSeek Harness desktop app. `@deepseek-ai/dsh-app-boot` depends on
  `semver ^7.8.5`; 7.8.6 is the copy installed next to it, and it is the one
  that implements `range.trim() !== '' && semver.satisfies(runtime, range, {
  includePrerelease: true })` for `engines.dsh` / peer ranges in DSH 0.3.0-rc.2.
  (The separate `resources/app.asar/node_modules/semver` is 7.8.5 and belongs
  to Electron; it is not the admission oracle.)
- Upstream: <https://github.com/npm/node-semver>, package `semver@7.8.6`,
  author GitHub Inc., license ISC.

## What was copied

`index.js`, `classes/`, `functions/`, `internal/`, `ranges/`, `package.json`
metadata and `LICENSE`. All 48 copied runtime files plus `LICENSE` are
byte-for-byte identical to the installed package. In particular
`internal/trim-comparator-whitespace.js` and the 7.8.6 `classes/range.js` /
`internal/constants.js` parser changes are included; 7.8.6 fixes the
comparator-whitespace trimming path that used to backtrack on long inputs.

Not copied because they are not required at runtime: `bin/`, `preload.js`,
`range.bnf`, upstream `README.md` and tests.

## Local modifications

- `package.json` adds `"type": "commonjs"` (required: this repository is
  `"type": "module"`, while node-semver's sources are CommonJS), plus
  `"private": true` and `dshVendor` provenance. Upstream `name`, `version`
  (`7.8.6`), `license` (`ISC`) and other descriptive fields are preserved.
- No file under `classes/`, `functions/`, `internal/` or `ranges/`, nor
  `index.js`, differs from upstream. Do not edit them in place; the wrapper at
  `lib/host/semver.js` is the only place where this plugin adds semantics.

There are no external dependencies: every `require()` in these files is a
relative path within this directory.
