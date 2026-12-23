// Semver semantics required by DSH 0.3.0-rc.2 plugin admission.
//
// Oracle: the semver@7.8.6 copy that DeepSeek Harness 0.3.0-rc.2 itself
// resolves for admission (`resources/app.asar/dsh/node_modules/semver`, the
// copy installed next to @deepseek-ai/dsh-app-boot, whose package.json asks
// for semver ^7.8.5). The Electron-owned `app.asar/node_modules/semver` is
// 7.8.5 and is NOT the oracle. Every expected value in the golden tables below
// was generated once from that real 7.8.6 implementation with DSH's exact rule:
//
//   range.trim() !== '' &&
//     semver.satisfies(runtimeVersion, range, { includePrerelease: true })
//
// plus valid(), parse(), compare(), rcompare(), validRange() and
// maxSatisfying() with { includePrerelease: true } where applicable. Cases
// whose range is empty or whitespace-only expect the wrapper's DSH guard
// (false / null) instead of raw node-semver's '*' wildcard. All expectations
// are hardcoded data: this file has no asar, network or external-semver
// dependency, so a plain `node --test test/semver.test.mjs` reproduces the
// oracle comparison anywhere.
//
// includePrerelease is not a detail: prereleases take part in every range, and
// node-semver desugars partial ranges with prerelease-aware `-0` bounds
// (~1.2, 1.x, 1.2 - 2.3, <=1.2, >1). So 0.3.0-rc.2 satisfies '^0.3.0-rc.2',
// '0.3.x' and '0.3.0 - 0.3.1', but not '>=0.3.0' or '0.3.0'. The old
// hand-written range engine is not the oracle, and several of its verdicts
// (comma separators, `~> `, `>= 1.2.3`, empty OR alternatives, leading-zero
// prereleases, ...) intentionally differ from node-semver's.
//
// Canonical run: node --test test/semver.test.mjs

import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { moduleSuite, expectExports, hostModule, HOST_DIR, PLUGIN_DIR } from './_helpers.mjs'

const mod = await hostModule('semver')
const semver = moduleSuite(mod, 'lib/host/semver.js')
const ns = mod.ns

const EXPORTS = [
  'parse',
  'valid',
  'isValid',
  'compare',
  'rcompare',
  'satisfies',
  'validRange',
  'isWildcardRange',
  'maxSatisfying',
  'runtimeLine',
]

test('lib/host/semver.js imports and exports the locked surface', async (t) => {
  assert.equal(mod.ok, true, `lib/host/semver.js could not be imported: ${mod.reason ?? 'unknown error'}`)
  await expectExports(t, mod, 'lib/host/semver.js', EXPORTS)
  const defaultKeys = Object.keys(mod.ns.default ?? {})
  assert.deepEqual(defaultKeys.sort(), [...EXPORTS].sort(), 'the default export must mirror the named exports')
  for (const name of EXPORTS) {
    assert.equal(typeof mod.ns.default[name], 'function', `default export is missing default.${name}`)
  }
})

// ===========================================================================
// satisfies(version, range) — DSH admission golden matrix
// ===========================================================================
// [version, range, expected, why]
// Generated from semver@7.8.6 with { includePrerelease: true }, except that a
// range whose trim() is '' is always false (the DSH wrapper's non-empty gate).
const SATISFIES_CASES = [
  // ---- EXACT / EQUALITY ----
  ["1.2.3", "1.2.3", true, "exact version"],
  ["1.2.3", "=1.2.3", true, "explicit equals"],
  ["1.2.4", "1.2.3", false, "exact version differs"],
  ["1.2.3", "v1.2.3", true, "leading v on the range"],
  ["1.2.3", "=v1.2.3", true, "equals with leading v"],
  ["1.2.3", "= 1.2.3", true, "equals separated by a space"],
  ["1.2.3", " 1.2.3 ", true, "surrounding whitespace on the range"],
  ["1.2.3", "1.2.3+build.5", true, "build metadata on the range is stripped"],
  ["1.2.3+other", "1.2.3", true, "build metadata on the version is ignored"],
  ["v1.2.3", "1.2.3", true, "leading v on the version"],
  [" 1.2.3 ", "1.2.3", true, "surrounding whitespace on the version"],
  ["1.2.3", "1.2.3 || 2.0.0", true, "exact in an OR set"],
  // ---- PRIMITIVE COMPARATORS ----
  ["1.2.4", ">1.2.3", true, "greater than"],
  ["1.2.3", ">1.2.3", false, "greater than is strict"],
  ["1.2.3", ">=1.2.3", true, "greater or equal at the boundary"],
  ["1.2.2", "<1.2.3", true, "less than"],
  ["1.2.3", "<1.2.3", false, "less than is strict"],
  ["1.2.3", "<=1.2.3", true, "less or equal at the boundary"],
  ["1.3.0", "<=1.2.3", false, "less or equal above the boundary"],
  ["1.2.4", ">= 1.2.3", true, "space between operator and version"],
  ["1.2.4", "> 1.2.3", true, "space after greater than"],
  ["1.2.4", "< 2.0.0", true, "space after less than"],
  ["1.2.4", "<= 2.0.0", true, "space after less-or-equal"],
  ["1.2.4", "= 1.2.4", true, "space after equals"],
  ["1.2.4", ">=  1.2.3", true, "repeated whitespace after operator"],
  ["1.2.4", ">=1.2.3 <2.0.0", true, "two comparators"],
  ["1.2.4", ">=1.2.3\t<2.0.0", true, "tab between comparators"],
  ["1.2.4", ">=1.2.3\n<2.0.0", true, "newline between comparators"],
  ["1.2.4", "> =1.2.3", true, "legacy comparator trim reads > =1.2.3 as >=1.2.3"],
  ["1.2.2", "> =1.2.3", false, "legacy comparator trim: below the resulting floor"],
  ["1.2.4", "> = 1.2.3", false, "split operator with two spaces is invalid"],
  ["1.2.4", ">= v1.2.3", true, "v prefix after operator"],
  ["1.2.4", ">=1.2.3, <2.0.0", false, "comma-separated comparators are not valid"],
  ["1.2.4", ">=1.2.3 --foo", false, "space-separated --foo flag is not valid"],
  ["1.2.4", ">=1.2.3 --foo=bar", false, "space-separated --foo=bar flag is not valid"],
  ["1.2.4", ">= 1.2.3 --foo", false, "flag after a spaced operator is not valid"],
  // ---- PRIMITIVE COMPARATORS WITH PARTIALS ----
  ["1.3.0", ">1.2", true, "greater than a partial minor"],
  ["1.3.0-rc.1", ">1.2", true, "includePrerelease: >1.2 starts at 1.3.0-0"],
  ["1.2.0-rc.1", ">1.2", false, "a prerelease of 1.2.0 is below >1.2"],
  ["1.3.0-rc.1", "<=1.2", false, "includePrerelease: <=1.2 stops before 1.3.0-0"],
  ["1.3.0", "<=1.2", false, "less-or-equal partial minor excludes the next minor"],
  ["1.2.9", "<=1.2", true, "less-or-equal partial minor accepts its top patch"],
  ["1.2.0-rc.1", "<=1.2", true, "less-or-equal partial minor admits its own prerelease"],
  ["1.2.0-rc.1", ">=1.2", true, "greater-or-equal partial minor admits its own prerelease"],
  ["1.2.0-rc.1", ">=1.2.0", false, "a plain release comparator does not admit its prerelease"],
  ["1.1.9", ">=1.2", false, "below the partial floor"],
  ["1.2.0-rc.1", "<1.2", false, "includePrerelease: <1.2 stops before 1.2.0-0"],
  ["1.1.9-rc.1", "<1.2", true, "less-than partial minor admits prereleases below it"],
  ["1.2.0-rc.1", "<1.2.0", true, "plain comparator <1.2.0 admits prereleases with includePrerelease"],
  ["2.0.0-rc.1", ">1", true, "greater-than bare major uses the next major line"],
  ["2.0.0", ">1", true, "greater-than bare major accepts the next release"],
  ["1.9.9", ">1", false, "greater-than bare major excludes the top of the same major"],
  ["2.0.0-rc.1", "<=1", false, "less-or-equal bare major stops before 2.0.0-0"],
  ["1.9.9", "<=1", true, "less-or-equal bare major accepts the top line"],
  ["1.0.0-rc.1", "<=1", true, "less-or-equal bare major admits its own prerelease"],
  ["1.2.3", ">*", false, "greater-than wildcard is the null set"],
  ["1.2.3", "<*", false, "less-than wildcard is the null set"],
  ["1.2.3", ">=*", true, "greater-or-equal wildcard is any"],
  ["1.2.3", "<=*", true, "less-or-equal wildcard is any"],
  ["1.2.3-rc.1", ">=*", true, "greater-or-equal wildcard admits prereleases"],
  ["1.2.3", "=*", true, "equals wildcard is any"],
  // ---- CARET ----
  ["1.2.3", "^1.2.3", true, "caret at the lower bound"],
  ["1.9.9", "^1.2.3", true, "caret stays inside the major"],
  ["2.0.0", "^1.2.3", false, "caret excludes the next major"],
  ["1.2.2", "^1.2.3", false, "caret below the lower bound"],
  ["0.2.5", "^0.2.3", true, "0.x caret stays inside the minor"],
  ["0.3.0", "^0.2.3", false, "0.x caret excludes the next minor"],
  ["0.0.3", "^0.0.3", true, "0.0.x caret matches only that patch"],
  ["0.0.4", "^0.0.3", false, "0.0.x caret excludes any other patch"],
  ["1.9.0", "^1.2", true, "partial caret pins the major"],
  ["2.0.0", "^1.2", false, "partial caret excludes the next major"],
  ["0.2.9", "^0.2", true, "partial 0.x caret pins the minor"],
  ["0.3.0", "^0.2", false, "partial 0.x caret excludes the next minor"],
  ["0.0.9", "^0.0", true, "partial 0.0 caret pins the line"],
  ["0.1.0", "^0.0", false, "partial 0.0 caret excludes the next minor"],
  ["1.9.9", "^1", true, "bare major caret pins the major"],
  ["2.0.0", "^1", false, "bare major caret excludes the next major"],
  ["0.9.9", "^0", true, "bare zero major caret stays under 1.0.0"],
  ["1.0.0", "^0", false, "bare zero major caret excludes 1.0.0"],
  ["1.2.4", "^ 1.2.3", true, "space after caret"],
  ["1.2.4", "^\t1.2.3", true, "tab after caret"],
  ["1.2.1", "^ 1.2.3", false, "spaced caret still enforces the floor"],
  ["1.2.3", "^1.2.3+build", true, "build metadata on a caret range"],
  ["1.2.0-rc.1", "^1.2.0", false, "full caret floor does not admit its prerelease"],
  ["1.2.0-rc.1", "^1.2", true, "partial caret admits its own prerelease"],
  ["0.3.0-rc.2", "^0.3.0-rc.2", true, "target runtime at its own caret boundary"],
  ["0.3.0-rc.3", "^0.3.0-rc.2", true, "later prerelease of the same line"],
  ["0.3.0-rc.1", "^0.3.0-rc.2", false, "earlier prerelease is below the floor"],
  ["0.3.0", "^0.3.0-rc.2", true, "release above the prerelease floor"],
  ["0.3.5-rc.1", "^0.3.0-rc.2", true, "later line prerelease inside the caret"],
  ["0.4.0-rc.1", "^0.3.0-rc.2", false, "caret upper bound is <0.4.0-0"],
  ["0.2.9", "^0.3.0-rc.2", false, "below the 0.3 caret"],
  ["0.4.0", "^0.3.0-rc.2", false, "next minor release is outside the 0.x caret"],
  ["1.0.0-rc.2", "^1.0.0-rc.1", true, "caret with a prerelease floor"],
  ["1.0.0-rc.1", "^1.0.0-rc.1", true, "prerelease floor itself"],
  ["1.0.0-rc.0", "^1.0.0-rc.1", false, "earlier prerelease than the floor"],
  ["2.0.0-rc.1", "^1.0.0-rc.1", false, "caret floor still stops at the next major"],
  ["0.0.3-beta.2", "^0.0.3-beta", true, "0.0.x caret with prerelease floor"],
  ["0.0.4-beta.1", "^0.0.3-beta", false, "0.0.x caret excludes the next patch line"],
  // ---- TILDE ----
  ["4.0.5", "~4.0.5", true, "tilde matches the exact patch"],
  ["4.1.0", "~4.0.5", false, "tilde excludes the next minor"],
  ["4.0.9", "~4.0.5", true, "tilde stays inside the patch range"],
  ["4.0.5", "~4.0", true, "partial tilde 4.0"],
  ["4.1.0", "~4.0", false, "partial tilde 4.0 excludes 4.1.0"],
  ["4.5.0", "~4", true, "tilde on a bare major allows every minor"],
  ["4.0.5", "~4", true, "tilde on a major"],
  ["5.0.0", "~4", false, "tilde on a major excludes the next major"],
  ["1.2.4", "~>1.2.3", true, "~> is the npm tilde alias"],
  ["1.2.4", "~> 1.2.3", true, "~> with space"],
  ["1.2.4", "~ 1.2.3", true, "space after tilde"],
  ["1.2.2", "~ 1.2.3", false, "spaced tilde still enforces the floor"],
  ["1.3.0", "~>1.2.3", false, "tilde excludes the next minor"],
  ["1.2.3", "~1.2.3+build", true, "build metadata on a tilde range"],
  ["1.2.3-beta.2", "~1.2.3-beta.2", true, "tilde prerelease floor itself"],
  ["1.2.3-beta.4", "~1.2.3-beta.2", true, "tilde with prerelease floor admits later prereleases"],
  ["1.2.3-alpha", "~1.2.3-beta.2", false, "prerelease below the tilde floor"],
  ["1.2.4-beta.2", "~1.2.3-beta.2", true, "tilde prerelease floor admits later patches prereleases"],
  ["1.2.0-rc.1", "~1.2", true, "partial tilde admits its own prerelease"],
  ["1.2.0-rc.1", "~1.2.0", false, "full tilde floor does not admit its prerelease"],
  ["1.2.5-alpha.1", "~1.2.0", true, "full tilde admits prereleases of later patches"],
  ["1.3.0-rc.1", "~1.2.0", false, "next minor prerelease is above the tilde upper bound"],
  ["1.3.0-rc.1", "~1.2", false, "partial tilde excludes the next minor prerelease"],
  ["4.0.0-rc.1", "~4.0", true, "partial tilde 4.0 admits a prerelease at 4.0.0"],
  ["4.0.0-rc.1", "~4", true, "bare major tilde admits a prerelease at 4.0.0"],
  ["4.1.0-rc.1", "~4", true, "bare major tilde admits a prerelease inside the range"],
  ["5.0.0-rc.1", "~4", false, "bare major tilde excludes the next major prerelease"],
  // ---- WILDCARD / PARTIAL ----
  ["1.2.3", "*", true, "star matches any release"],
  ["1.2.3", "x", true, "x wildcard"],
  ["1.2.3", "X", true, "uppercase X wildcard"],
  ["1.2.3-rc.1", "*", true, "star admits prereleases with includePrerelease"],
  ["1.2.3-rc.1", "x", true, "x admits prereleases with includePrerelease"],
  ["1.2.3", "1.x", true, "major wildcard"],
  ["1.2.3", "1.2.x", true, "minor wildcard"],
  ["1.2.3", "1.2.*", true, "asterisk patch wildcard"],
  ["1.2.3", "1.x.x", true, "major wildcard with explicit patch wildcard"],
  ["1.3.0", "1.2.x", false, "minor wildcard excludes other minors"],
  ["2.0.0", "1.x.x", false, "major wildcard excludes other majors"],
  ["1.2.3", "1", true, "bare major is a wildcard minor/patch"],
  ["1.2.3", "1.2", true, "bare minor is a wildcard patch"],
  ["2.0.0", "1", false, "bare major excludes other majors"],
  ["1.3.0", "1.2", false, "bare minor excludes other minors"],
  ["1.2.0-rc.1", "1.2.x", true, "minor wildcard admits its own prerelease"],
  ["1.3.0-rc.1", "1.2.x", false, "next minor prerelease is above the wildcard upper bound"],
  ["1.0.0-rc.1", "1.x", true, "major wildcard admits prereleases on the line"],
  ["2.0.0-rc.1", "1.x", false, "major wildcard excludes the next major prerelease"],
  ["1.2.3-rc.1", "1.2", true, "partial minor admits prereleases on the line"],
  ["1.2.3-rc.1", "1.2.3", false, "exact version does not admit its own prerelease"],
  ["1.2.4-rc.1", "1.2", true, "partial minor admits prereleases of later patches"],
  ["0.3.0-rc.2", "0.3.x", true, "target runtime on its own x-line"],
  ["0.3.0-rc.2", "0.3", true, "target runtime on its own partial minor"],
  ["0.3.0-rc.2", "0.4.x", false, "target runtime is outside the next x-line"],
  ["0.3.0-rc.2", "0.x", true, "target runtime under zero major x-range"],
  ["1.2.3", "1.x.3", false, "x in the minor position after a major is invalid"],
  ["1.2.3", "x.1.2", false, "x in the major position followed by numbers is invalid"],
  ["1.2.3", "1.2.x.4", false, "four-part x-range is invalid"],
  // ---- HYPHEN ----
  ["1.2.3", "1.2.3 - 2.3.4", true, "hyphen at the lower bound"],
  ["2.3.4", "1.2.3 - 2.3.4", true, "hyphen at the upper bound"],
  ["2.3.5", "1.2.3 - 2.3.4", false, "hyphen above the upper bound"],
  ["1.2.2", "1.2.3 - 2.3.4", false, "hyphen below the lower bound"],
  ["1.5.0", "1.2 - 2.3", true, "partial hyphen range"],
  ["1.2.0", "1.2 - 2.3", true, "partial hyphen lower bound"],
  ["2.3.9", "1.2 - 2.3", true, "partial hyphen upper bound is <2.4.0-0"],
  ["2.4.0", "1.2 - 2.3", false, "partial hyphen excludes the next minor"],
  ["2.9.9", "1.2.3 - 2", true, "hyphen with a bare major upper bound"],
  ["3.0.0", "1.2.3 - 2", false, "bare major hyphen upper bound is <3.0.0-0"],
  ["1.2.3-rc.1", "1.2.3 - 2.3.4", true, "includePrerelease: hyphen lower bound starts at 1.2.3-0"],
  ["2.3.4-rc.9", "1.2.3 - 2.3.4", true, "includePrerelease: hyphen upper bound admits its prereleases"],
  ["2.3.5-rc.1", "1.2.3 - 2.3.4", false, "hyphen upper stops before the next patch prerelease"],
  ["1.2.3-beta.1", "1.2.3-beta.1 - 2.0.0", true, "hyphen with a prerelease lower endpoint"],
  ["1.2.3-alpha", "1.2.3-beta.1 - 2.0.0", false, "below the hyphen prerelease lower endpoint"],
  ["2.0.0-alpha", "1.2.3-beta.1 - 2.0.0", true, "hyphen upper admits the next release prerelease"],
  ["2.0.1-rc.1", "1.2.3-beta.1 - 2.0.0", false, "hyphen upper stops before the following patch prerelease"],
  ["2.0.1", "1.2.3-beta.1 - 2.0.0", false, "hyphen upper excludes the following patch release"],
  ["0.3.0-rc.2", "0.3.0 - 0.3.1", true, "target runtime inside a same-line hyphen range"],
  ["0.3.2-rc.1", "0.3.0 - 0.3.1", false, "target-line hyphen excludes the next patch prerelease"],
  ["1.2.4", "v1.2.3 - v2.0.0", true, "hyphen endpoints with leading v"],
  ["2.0.1", "v1.2.3 - v2.0.0", false, "hyphen v-prefixed upper bound is inclusive"],
  ["1.5.0", "1.2.3  -  2.0.0", true, "extra spaces around the hyphen"],
  ["1.5.0-rc.1", "1.2.3\u00a0-\u00a02.0.0", true, "non-breaking spaces around the hyphen"],
  ["1.5.0", "1.2.3 - 2.0.0 --foo", false, "space-separated --foo after a hyphen range is invalid"],
  ["1.5.0", "1.2.3 - 2.0.0--foo", true, "no space before --foo makes it a prerelease of the upper endpoint"],
  ["2.0.0", "1.2.3 - 2.0.0--foo", false, "release 2.0.0 sorts above 2.0.0--foo and is excluded"],
  ["2.0.0-rc.1", "1.2.3 - 2.0.0--foo", false, "rc.1 sorts above the -foo prerelease and is excluded"],
  ["2.0.0--foo", "1.2.3 - 2.0.0--foo", true, "the -foo prerelease of the upper endpoint itself"],
  ["1.5.0", "1.2.3 -2.0.0", false, "missing space after the hyphen is invalid"],
  ["1.5.0", "1.2.3- 2.0.0", false, "missing space before the hyphen is invalid"],
  ["1.5.0", "1.2.3 - 2.0.0 - 3.0.0", false, "chained hyphen ranges are invalid"],
  ["1.5.0", ">=1.2.3 - 2.0.0", false, "comparator followed by a hyphen range is invalid"],
  ["1.2.3-2.3.4", "1.2.3-2.3.4", true, "a hyphen without spaces is a prerelease, not a range"],
  ["1.2.4", "1.2.3-2.3.4", false, "a no-space hyphen range is just one exact prerelease version"],
  // ---- OR SETS ----
  ["1.2.3", "^1.0.0 || ^2.0.0", true, "first alternative"],
  ["2.5.0", "^1.0.0 || ^2.0.0", true, "second alternative"],
  ["3.0.0", "^1.0.0 || ^2.0.0", false, "no alternative matches"],
  ["0.3.0", "<=0.1.0 || >=0.3.0 <0.4.0", true, "second alternative with a bounded pair"],
  ["0.2.0", "<=0.1.0 || >=0.3.0 <0.4.0", false, "between the alternatives"],
  ["1.2.3", "1.2.3 || not-a-range", false, "one invalid alternative invalidates the whole range"],
  ["1.2.3", "not-a-range || 1.2.3", false, "invalid first alternative invalidates the whole range"],
  ["1.2.3", "1.2.3||2.0.0", true, "OR without spaces"],
  ["2.0.0", "1.2.3||2.0.0", true, "second alternative without spaces"],
  ["1.2.3", "1.2.3 || ", true, "trailing empty alternative is a wildcard in node-semver"],
  ["9.9.9", "1.2.3 || ", true, "trailing empty alternative matches anything in node-semver"],
  ["9.9.9", "||", true, "only empty alternatives are a wildcard in node-semver"],
  ["9.9.9", "^1.0.0 || || ^2.0.0", true, "empty alternative between two sets is a wildcard in node-semver"],
  ["9.9.9", ">=3.0.0 || ", true, "trailing empty alternative matches below the explicit floor"],
  ["3.0.0", "1.2.3 - 2.0.0 || >=3.0.0", true, "hyphen OR comparator, second branch"],
  ["3.0.1-rc.1", "1.2.3 - 2.0.0 || >=3.0.0", true, "prerelease above the second branch floor"],
  ["1.5.0", ">=1.2.3 <2.0.0 || >=3.0.0", true, "bounded pair OR a floor, first branch"],
  ["2.5.0", ">=1.2.3 <2.0.0 || >=3.0.0", false, "neither branch matches"],
  ["4.0.0", ">=1.2.3 <2.0.0 || >=3.0.0", true, "bounded pair OR a floor, second branch"],
  ["0.3.0-rc.2", "^0.3.0-rc.1 || ^0.2.0", true, "target runtime in the first alternative"],
  ["0.3.0-rc.2", "^0.2.0 || ^0.3.0-rc.3", false, "target runtime below both floors"],
  ["0.3.0-rc.2", "^0.4.0 || >=0.3.0-rc.2", true, "target runtime in the second alternative"],
  // ---- WORKSPACE PROTOCOL / NON-SEMVER RANGES ----
  ["0.3.0-rc.2", "workspace:^", false, "workspace:^ is not a semver range"],
  ["0.3.0-rc.2", "workspace:~", false, "workspace:~ is not a semver range"],
  ["0.3.0-rc.2", "workspace:*", false, "workspace:* is not a semver range"],
  ["0.3.0-rc.2", "workspace:0.3.0-rc.2", false, "workspace protocol with an exact version is not a semver range"],
  ["0.3.0-rc.2", "workspace:^0.3.0-rc.2", false, "workspace protocol with a caret is not a semver range"],
  ["0.3.0-rc.2", "workspace:>=0.3.0-rc.2", false, "workspace protocol with a comparator is not a semver range"],
  ["0.3.0-rc.2", "npm:foo@^0.3.0", false, "npm alias is not a semver range"],
  ["0.3.0-rc.2", "latest", false, "dist-tag is not a semver range"],
  ["0.3.0-rc.2", "file:../foo", false, "file spec is not a semver range"],
  ["0.3.0-rc.2", "link:../foo", false, "link spec is not a semver range"],
  // ---- INVALID RANGES AND VERSIONS ----
  ["1.2.3", "not a range", false, "words are not a range"],
  ["1.2.3", "not-a-range", false, "hyphenated words are not a range"],
  ["1.2.3", ">=banana", false, "non-version operand"],
  ["1.2.3", "1.2.3.4", false, "four components on the range are invalid"],
  ["1.2.3", "01.2.3", false, "leading zero major on the range is invalid"],
  ["1.2.3", "1.02.3", false, "leading zero minor on the range is invalid"],
  ["1.2.3", "1.2.03", false, "leading zero patch on the range is invalid"],
  ["1.2.3", "1.2.3-01", false, "leading zero numeric prerelease on the range is invalid"],
  ["1.2.3-01", "1.2.3-01", false, "leading-zero numeric prerelease version is invalid"],
  ["1.2.3-01", "*", false, "invalid version never satisfies a wildcard"],
  ["1.2.3-01a", "*", true, "alphanumeric prerelease identifier may start with zero"],
  ["1.2.3-alpha.01", "*", false, "leading zero in a later numeric prerelease identifier is invalid"],
  ["1.2.3", "V1.2.3", false, "uppercase V is invalid"],
  ["1.2.3", "v=1.2.3", false, "reversed v and equals prefixes are invalid"],
  ["1.2.3", ">=", false, "operator without operand"],
  ["1.2.3", "^", false, "caret without operand"],
  ["1.2.3", "~", false, "tilde without operand"],
  ["1.2.3", ">", false, "greater-than without operand"],
  ["1.2.3", "1.2.3 -", false, "dangling hyphen is invalid"],
  ["1.2.3", "--foo", false, "bare --foo is invalid"],
  ["1.2.3", "1.2.3 --foo", false, "trailing space-separated --foo flag is invalid"],
  ["1.2.3", "1.2.3 --foo 2.0.0", false, "--foo flag between versions is invalid"],
  ["1.2.3", "* --foo", false, "wildcard followed by --foo flag is invalid"],
  ["1.2.3", "foo >=1.2.3", false, "leading word before a comparator is invalid"],
  ["1.2.3", ">=1.2.3 foo", false, "trailing word after a comparator is invalid"],
  ["1.2.3", ">=1.2.3 --foo || >=1.0.0", false, "invalid alternative is not rescued by a valid OR branch"],
  ["1.2.3", ">=1.2.3 || --foo", false, "invalid trailing alternative invalidates the whole range"],
  ["not-a-version", "^1.0.0", false, "invalid version against a valid range"],
  ["not-a-version", "*", false, "invalid version against a wildcard"],
  ["", "^1.0.0", false, "empty version against a valid range"],
  ["", "*", false, "empty version against a wildcard"],
  ["v1.2", "^1.0.0", false, "partial version with a leading v is not valid"],
  ["1.2", "*", false, "partial version is not valid"],
  ["1.2.3.4", "*", false, "four-component version is not valid"],
  ["9007199254740992.0.0", "*", false, "component above MAX_SAFE_INTEGER is invalid"],
  ["9007199254740991.0.0", "9007199254740991.0.0", true, "MAX_SAFE_INTEGER component is valid as an exact version"],
  ["9007199254740991.0.0", "^9007199254740991.0.0", false, "caret upper bound exceeds MAX_SAFE_INTEGER, so the range is invalid"],
  ["1.2.3", "", false, "empty range is rejected by the DSH rule (raw node-semver would treat it as star)"],
  ["1.2.3", "   ", false, "whitespace range is rejected by the DSH rule (raw node-semver would treat it as star)"],
  ["1.2.3", "\t\n", false, "tab/newline range is rejected by the DSH rule (raw node-semver would treat it as star)"],
  // ---- NON-STRING / JUNK RANGES ----
  ["1.2.3", null, false, "null range"],
  ["1.2.3", undefined, false, "undefined range"],
  ["1.2.3", 0, false, "zero range"],
  ["1.2.3", 123, false, "numeric range"],
  ["1.2.3", {}, false, "object range"],
  ["1.2.3", [], false, "array range"],
  ["1.2.3", ["^1.0.0"], false, "array containing a range string"],
  ["1.2.3", true, false, "boolean range"],
  // ---- TARGET RUNTIME 0.3.0-rc.2 ----
  ["0.3.0-rc.2", "0.3.0-rc.2", true, "exact target runtime"],
  ["0.3.0-rc.2", "=0.3.0-rc.2", true, "equals target runtime"],
  ["0.3.0-rc.2", ">=0.3.0-rc.2 <0.4.0-0", true, "the peer-style window for the target runtime"],
  ["0.3.0-rc.2", ">=0.3.0-rc.1 <0.4.0-0", true, "wider prerelease window around the target"],
  ["0.3.0-rc.2", ">=0.3.0-rc.2", true, "inclusive target floor"],
  ["0.3.0-rc.2", ">=0.3.0-rc.3", false, "above the target prerelease"],
  ["0.3.0-rc.2", "<0.3.0-rc.2", false, "strictly below the target"],
  ["0.3.0-rc.2", "<=0.3.0-rc.2", true, "inclusive target ceiling"],
  ["0.3.0-rc.2", ">0.3.0-rc.1 <0.3.0-rc.3", true, "open window around the target"],
  ["0.3.0-rc.2", "~0.3.0-rc.1", true, "tilde with a prerelease floor below the target"],
  ["0.3.0-rc.2", "0.3.0", false, "release is not equal to its prerelease"],
  ["0.3.0-rc.2", ">=0.3.0", false, "release floor excludes the prerelease"],
  ["0.3.0-rc.2", ">=0.3.0-0", true, "zero prerelease floor admits the target"],
  ["0.3.0-rc.2", "<=0.3.0-0 || >=0.3.0-rc.2", true, "second OR branch at the rc boundary"],
  ["0.3.0-rc.2", ">=0.2.0-rc.1 <0.4.0-0", true, "old-plugin-style window widened to 0.4"],
  ["0.3.0-rc.2", ">=0.2.0-rc.1 <0.3.0-0", false, "old upper bound 0.3.0-0 excludes the target"],
  ["0.3.0-rc.2", "^0.2.0-rc.1", false, "old 0.2 caret excludes the target"],
  ["0.3.0-rc.2", ">=0.2.0", true, "plain 0.2 floor admits the target"],
  ["0.3.0-rc.2", ">=0.0.0", true, "zero floor admits the target"],
  ["0.3.0-rc.2", "<1.0.0", true, "one-major ceiling admits the target"],
  ["0.3.0-rc.2", "0.3.0-alpha - 0.3.0", true, "hyphen from an earlier prerelease to the release"],
  ["0.3.0-rc.2", "0.3.0-rc.2 - 0.3.0-rc.2", true, "hyphen from the target to itself"],
  ["0.3.0-rc.2", "0.3.0 - 0.3.0-rc.2", true, "includePrerelease: hyphen lower bound becomes >=0.3.0-0"],
  ["0.3.0-rc.2", ">0.3.0-rc.1", true, "above the previous rc"],
  ["0.3.0-rc.2", "<0.3.0-rc.3", true, "below the next rc"],
  ["0.3.0-rc.2", "<=0.3.0-rc.1", false, "at or below the previous rc"],
  ["0.3.0-rc.2", ">=0.3.0-rc.2-0", false, "0.3.0-rc.2-0 sorts below 0.3.0-rc.2"],
  ["0.3.1-rc.1", "^0.3.0-rc.2", true, "later-line prerelease satisfies the target caret"],
  ["0.3.0-rc.10", "^0.3.0-rc.2", true, "rc.10 is numerically above rc.2"],
  ["0.3.0-rc.2.1", "^0.3.0-rc.2", true, "longer prerelease is above rc.2"],
  ["0.3.0-rc.2.0", ">0.3.0-rc.2", true, "an extra numeric identifier makes the prerelease greater"],
  ["0.3.0-rc.02", "^0.3.0-rc.2", false, "leading-zero numeric prerelease identifier is invalid"],
  ["0.3.0-0", ">=0.2.0-rc.1 <0.3.0-0", false, "zero prerelease is the excluded upper bound"],
  ["0.2.1-rc.2", ">=0.2.0-rc.1 <0.3.0-0", true, "old spec example: rc.2 inside the 0.2 window"],
  ["0.2.0-rc.1", ">=0.2.0-rc.1", true, "spec: lower bound includes its own prerelease"],
  ["0.2.0-rc.1", "<0.3.0-0", true, "spec: prerelease below an exclusive prerelease bound"],
  ["0.2.0-alpha", ">=0.2.0-rc.1", false, "alpha sorts below rc"],
  ["0.2.5", ">=0.2.0-rc.1 <0.3.0-0", true, "plain release inside a prerelease-bounded range"],
  ["1.0.0", ">1.0.0-rc.1", true, "release sorts above its own prerelease"],
  ["1.0.0-rc.1", ">1.0.0", false, "prerelease does not sort above its release"],
  ["1.2.3-rc.1", ">=1.0.0 <2.0.0", true, "prerelease participates in a plain range with includePrerelease"],
  ["1.5.0-alpha.1", "^1.0.0", true, "prerelease inside a plain caret range with includePrerelease"],
  ["2.0.0-alpha.1", "^1.0.0", false, "next-major prerelease is outside a plain caret"],
  ["1.2.4-rc.1", ">= 1.2.3", true, "prerelease above a whitespace-separated floor"],
  ["1.2.3-rc.1", ">= 1.2.3", false, "prerelease is below its own release floor"],
  ["1.2.3-rc.1", "< 2.0.0", true, "prerelease below a spaced ceiling"],
  ["1.2.3-rc.1", ">=1.0.0 < 2.0.0", true, "whitespace between comparator and operand, both sides"],
  ["0.3.0-alpha", "^0.3.0-0", true, "alpha is above the 0 prerelease floor"],
  ["0.3.0-alpha.1", "^0.3.0-0", true, "alpha.1 is above the 0 prerelease floor"],
  ["0.3.0-beta", "^0.3.0-0", true, "beta is above the 0 prerelease floor"],
  ["0.3.0-rc.1", "^0.3.0-0", true, "rc.1 is above the 0 prerelease floor"],
  ["0.3.0", "^0.3.0-0", true, "release is above the 0 prerelease floor"],
  ["0.3.1-alpha", "^0.3.0-0", true, "later patch prerelease is inside the caret"],
  ["0.4.0-alpha", "^0.3.0-0", false, "next-minor prerelease is outside the caret"],
  ["0.2.0-rc.9", "^0.3.0-0", false, "previous-minor prerelease is outside the caret"],
  ["0.3.0-0", "^0.3.0-0", true, "the zero prerelease floor itself"],
]

for (const [version, range, expected, why] of SATISFIES_CASES) {
  semver.it(`satisfies(${JSON.stringify(version)}, ${JSON.stringify(range)}) === ${expected} — ${why}`, () => {
    assert.equal(ns.satisfies(version, range), expected)
  })
}

// ---------------------------------------------------------------------------
// Empty / non-string ranges: the DSH rule and never-throw boundaries
// ---------------------------------------------------------------------------
semver.it('empty / whitespace-only ranges are invalid, not wildcards (DSH admission rule)', () => {
  for (const range of ['', ' ', '   ', '\t', '\n', '\r\n', '\u00a0', '\u3000']) {
    assert.equal(ns.validRange(range), false, `validRange(${JSON.stringify(range)}) must be false`)
    assert.equal(ns.isWildcardRange(range), false, `isWildcardRange(${JSON.stringify(range)}) must be false`)
    assert.equal(ns.satisfies('1.2.3', range), false, `satisfies('1.2.3', ${JSON.stringify(range)}) must be false`)
    assert.equal(ns.satisfies('0.3.0-rc.2', range), false, `satisfies('0.3.0-rc.2', ${JSON.stringify(range)}) must be false`)
    assert.equal(ns.maxSatisfying(['1.2.3', '2.0.0'], range), null, `maxSatisfying(..., ${JSON.stringify(range)}) must be null`)
  }
  for (const range of [null, undefined, 0, 123, true, {}, [], ['^1.2.3']]) {
    assert.equal(ns.validRange(range), false)
    assert.equal(ns.isWildcardRange(range), false)
    assert.equal(ns.satisfies('1.2.3', range), false)
    assert.equal(ns.maxSatisfying(['1.2.3'], range), null)
  }
  assert.equal(ns.validRange('*'), '*', 'the explicit wildcard still works')
  assert.equal(ns.satisfies('1.2.3', '*'), true)
  assert.equal(ns.satisfies('1.2.3-rc.1', '*'), true, 'includePrerelease makes the explicit wildcard admit prereleases')
})

semver.it('satisfies() returns false and never throws for non-string versions or junk ranges', () => {
  const versions = [null, undefined, 0, 123, 0.5, true, false, {}, [], ['1.2.3'], new String('1.2.3'), Symbol('v')]
  const ranges = ['*', '^1.0.0', '>=0.3.0-rc.2', '', '   ', null, undefined, 123, {}, [], true, new String('*')]
  for (const version of versions) {
    for (const range of ranges) {
      assert.doesNotThrow(() => ns.satisfies(version, range))
      assert.equal(ns.satisfies(version, range), false, `${String(version)} vs ${String(range)}`)
    }
  }
})

semver.it("raw node-semver would treat '' as '*', but DSH's gate is what the wrapper implements", () => {
  // Regression guard: if these wrapper checks disappear, validRange('') and
  // satisfies(v, '') silently become wildcards and empty engines.dsh passes.
  for (const empty of ['', ' ', '\t\n']) {
    assert.equal(ns.validRange(empty), false)
    assert.equal(ns.isWildcardRange(empty), false)
    assert.equal(ns.satisfies('0.3.0-rc.2', empty), false)
    assert.equal(ns.maxSatisfying(['0.3.0-rc.2', '0.4.0'], empty), null)
  }
})

// ===========================================================================
// valid(), isValid(), runtimeLine(), parse()
// ===========================================================================
// [input, valid(input), runtimeLine(input), isValid(input), why]
const VERSION_CASES = [
  ["0.3.0-rc.2", "0.3.0-rc.2", "0.3.0", true, "target runtime prerelease"],
  ["0.3.0", "0.3.0", "0.3.0", true, "target runtime release"],
  ["0.2.0", "0.2.0", "0.2.0", true, "next plugin version"],
  ["1.2.3", "1.2.3", "1.2.3", true, "plain release"],
  ["v1.2.3", "1.2.3", "1.2.3", true, "leading v is accepted and normalized away"],
  [" 1.2.3 ", "1.2.3", "1.2.3", true, "surrounding whitespace is trimmed by valid"],
  ["\t1.2.3\n", "1.2.3", "1.2.3", true, "surrounding tab and newline are trimmed by valid"],
  ["=1.2.3", null, "", false, "leading equals is NOT accepted by valid (ranges only)"],
  ["= 1.2.3", null, "", false, "equals and space is not a version"],
  ["v=1.2.3", null, "", false, "v then equals is not a version"],
  ["V1.2.3", null, "", false, "uppercase V is not a version"],
  ["1.2.3+build.5", "1.2.3", "1.2.3", true, "build metadata is parsed but dropped from valid"],
  ["1.2.3-rc.1+build.7", "1.2.3-rc.1", "1.2.3", true, "prerelease kept, build dropped from valid"],
  ["0.3.0-rc.2+build.7", "0.3.0-rc.2", "0.3.0", true, "target runtime with build metadata"],
  ["1.2.3-0", "1.2.3-0", "1.2.3", true, "numeric prerelease identifier"],
  ["1.2.3-01", null, "", false, "leading-zero numeric prerelease is invalid"],
  ["1.2.3-01a", "1.2.3-01a", "1.2.3", true, "alphanumeric prerelease identifier may start with zero"],
  ["1.2.3-alpha.01", null, "", false, "leading-zero numeric prerelease identifier after a dot is invalid"],
  ["1.2.3-alpha.0valid", "1.2.3-alpha.0valid", "1.2.3", true, "alphanumeric prerelease identifier may start with zero"],
  ["1.2.3-alpha..1", null, "", false, "empty prerelease identifier is invalid"],
  ["1.2.3-", null, "", false, "empty prerelease is invalid"],
  ["1.2.3+", null, "", false, "empty build metadata is invalid"],
  ["1.2.3--foo", "1.2.3--foo", "1.2.3", true, "double hyphen starts a legal prerelease identifier"],
  ["1.2.3-a.b-c.1", "1.2.3-a.b-c.1", "1.2.3", true, "hyphen inside an alphanumeric identifier is valid"],
  ["1.2.3.4", null, "", false, "four components are invalid"],
  ["1.2", null, "", false, "partial version is not a valid version"],
  ["1", null, "", false, "bare major is not a valid version"],
  ["01.2.3", null, "", false, "leading zero major is invalid"],
  ["1.02.3", null, "", false, "leading zero minor is invalid"],
  ["1.2.03", null, "", false, "leading zero patch is invalid"],
  ["9007199254740991.0.0", "9007199254740991.0.0", "9007199254740991.0.0", true, "MAX_SAFE_INTEGER component is valid"],
  ["9007199254740992.0.0", null, "", false, "component above MAX_SAFE_INTEGER is invalid"],
  ["", null, "", false, "empty string is not a version"],
  [" ", null, "", false, "whitespace is not a version"],
  ["not-a-version", null, "", false, "words are not versions"],
  ["latest", null, "", false, "dist-tag is not a version"],
  ["workspace:^", null, "", false, "workspace protocol is not a version"],
  ["1.2.3 || 2.0.0", null, "", false, "a range is not a version"],
  ["^1.2.3", null, "", false, "a caret range is not a version"],
]

for (const [input, validString, line, isValidExpected, why] of VERSION_CASES) {
  semver.it(`valid(${JSON.stringify(input)}) === ${JSON.stringify(validString)}, runtimeLine === ${JSON.stringify(line)}, isValid === ${isValidExpected} — ${why}`, () => {
    assert.equal(ns.valid(input), validString)
    assert.equal(ns.runtimeLine(input), line)
    assert.equal(ns.isValid(input), isValidExpected)
  })
}

semver.it("runtimeLine('0.3.0-rc.2') is the '0.3.0' release line, not '0.3' or '0.3.0-rc.2'", () => {
  assert.equal(ns.runtimeLine('0.3.0-rc.2'), '0.3.0')
  assert.equal(ns.runtimeLine('0.3.0'), '0.3.0')
  assert.equal(ns.runtimeLine('0.3.0-rc.2+build.7'), '0.3.0')
  assert.equal(ns.runtimeLine('v1.2.3'), '1.2.3')
})

semver.it('valid()/parse()/isValid()/runtimeLine() return null/false/"" for non-string input (never throw)', () => {
  const junk = [
    null,
    undefined,
    0,
    123,
    0.5,
    true,
    false,
    {},
    [],
    ['1.2.3'],
    new String('1.2.3'),
    Symbol('v'),
    () => '1.2.3',
  ]
  for (const input of junk) {
    assert.equal(ns.valid(input), null)
    assert.equal(ns.parse(input), null)
    assert.equal(ns.isValid(input), false)
    assert.equal(ns.runtimeLine(input), '')
  }
})

// ---------------------------------------------------------------------------
// parse()
// ---------------------------------------------------------------------------
semver.it('parse() splits major/minor/patch/prerelease/build and keeps version/raw', () => {
  const parsed = ns.parse('1.2.3-rc.1+build.7')
  assert.deepEqual(
    {
      major: parsed.major,
      minor: parsed.minor,
      patch: parsed.patch,
      prerelease: parsed.prerelease.map(String),
      build: parsed.build.map(String),
      version: parsed.version,
      raw: parsed.raw,
    },
    {
      major: 1,
      minor: 2,
      patch: 3,
      prerelease: ['rc', '1'],
      build: ['build', '7'],
      version: '1.2.3-rc.1',
      raw: '1.2.3-rc.1+build.7',
    },
  )
  assert.equal(typeof parsed.prerelease[1], 'number', 'numeric prerelease identifiers are numbers')
  assert.equal(typeof parsed.build[1], 'string', 'build identifiers stay strings')
})

semver.it('parse() yields empty prerelease/build arrays for a plain release', () => {
  const parsed = ns.parse('1.2.3')
  assert.equal(parsed.major, 1)
  assert.equal(parsed.minor, 2)
  assert.equal(parsed.patch, 3)
  assert.equal(parsed.prerelease.length, 0)
  assert.equal(parsed.build.length, 0)
  assert.equal(parsed.version, '1.2.3')
})

semver.it('parse() returns null for a non-version and for range-only prefixes', () => {
  for (const input of [
    'not-a-version',
    '',
    ' ',
    '=1.2.3',
    '= 1.2.3',
    'v=1.2.3',
    'V1.2.3',
    '1.2',
    '1',
    '01.2.3',
    '1.2.3-01',
    '1.2.3.4',
    'workspace:^',
    '^1.2.3',
    '1.2.3 || 2.0.0',
  ]) {
    assert.equal(ns.parse(input), null, `parse(${JSON.stringify(input)}) must be null`)
  }
})

semver.it('parse() tolerates a leading v and surrounding whitespace while preserving raw', () => {
  const tagged = ns.parse('v1.2.3')
  assert.equal(tagged.version, '1.2.3')
  assert.equal(tagged.raw, 'v1.2.3')
  const spaced = ns.parse(' 1.2.3 ')
  assert.equal(spaced.version, '1.2.3')
  assert.equal(spaced.raw, ' 1.2.3 ')
})

semver.it('parse() returns the same SemVer instance when given one', () => {
  const parsed = ns.parse('1.2.3')
  assert.equal(ns.parse(parsed), parsed)
})

// ===========================================================================
// compare() / rcompare()
// ===========================================================================
// [a, b, expected compare(a, b), why]
const COMPARE_CASES = [
  ["1.2.3", "1.2.4", -1, "patch differs"],
  ["1.2.4", "1.2.3", 1, "patch differs reversed"],
  ["1.3.0", "1.2.9", 1, "minor differs"],
  ["2.0.0", "1.9.9", 1, "major differs"],
  ["1.2.3", "1.2.3", 0, "equal"],
  ["1.2.3+abc", "1.2.3+xyz", 0, "build metadata is ignored"],
  ["v1.2.3", "1.2.3", 0, "leading v is ignored"],
  [" 1.2.3 ", "1.2.3", 0, "whitespace is ignored"],
  ["1.0.0-alpha", "1.0.0-alpha.1", -1, "shorter prerelease sorts first"],
  ["1.0.0-alpha.1", "1.0.0-alpha.beta", -1, "numeric identifier sorts below alphanumeric"],
  ["1.0.0-alpha.beta", "1.0.0-beta", -1, "alphanumeric identifiers compare lexically"],
  ["1.0.0-beta.2", "1.0.0-beta.11", -1, "numeric identifiers compare numerically"],
  ["1.0.0-beta.11", "1.0.0-rc.1", -1, "lexical compare of alphanumeric identifiers"],
  ["1.0.0-rc.1", "1.0.0", -1, "a release outranks its prerelease"],
  ["1.0.0", "1.0.0-rc.1", 1, "a release outranks its prerelease reversed"],
  ["0.3.0-rc.2", "0.3.0-rc.10", -1, "numeric prerelease identifiers compare numerically"],
  ["0.3.0-rc.2", "0.3.0", -1, "rc.2 sorts below the release"],
  ["0.3.0-rc.2", "0.3.0-rc.2.1", -1, "a longer prerelease of the same prefix sorts after"],
  ["0.3.0-0", "0.3.0-rc.2", -1, "numeric zero prerelease is the lowest on the line"],
  ["0.3.0-alpha", "0.3.0-alpha.1", -1, "alpha sorts before alpha.1"],
  ["0.3.0-alpha.1", "0.3.0-beta", -1, "alpha sorts before beta"],
  ["0.3.0-beta", "0.3.0-beta.2", -1, "beta sorts before beta.2"],
  ["0.3.0-beta.2", "0.3.0-beta.11", -1, "beta.2 sorts before beta.11"],
  ["0.3.0-beta.11", "0.3.0-rc.2", -1, "beta.11 sorts before rc.2"],
]

for (const [a, b, expected, why] of COMPARE_CASES) {
  semver.it(`compare(${JSON.stringify(a)}, ${JSON.stringify(b)}) === ${expected} and rcompare mirrors it — ${why}`, () => {
    const reversed = expected === 0 ? 0 : -expected
    assert.equal(ns.compare(a, b), expected)
    assert.equal(ns.rcompare(a, b), reversed)
    assert.equal(ns.rcompare(b, a), expected)
    assert.equal(ns.rcompare(a, b), ns.compare(b, a))
  })
}

semver.it('prerelease identifiers order per semver: alpha < alpha.1 < alpha.beta < beta < beta.2 < beta.11 < rc.1 < release', () => {
  const chain = [
    '1.0.0-alpha',
    '1.0.0-alpha.1',
    '1.0.0-alpha.beta',
    '1.0.0-beta',
    '1.0.0-beta.2',
    '1.0.0-beta.11',
    '1.0.0-rc.1',
    '1.0.0',
  ]
  for (let i = 1; i < chain.length; i += 1) {
    assert.equal(ns.compare(chain[i - 1], chain[i]), -1, `${chain[i - 1]} must sort before ${chain[i]}`)
    assert.equal(ns.compare(chain[i], chain[i - 1]), 1, `${chain[i]} must sort after ${chain[i - 1]}`)
    assert.equal(ns.rcompare(chain[i - 1], chain[i]), 1, `${chain[i]} must rcompare before ${chain[i - 1]}`)
  }
})

semver.it('compare() is 0 for equal versions and ignores build metadata', () => {
  assert.equal(ns.compare('1.2.3', '1.2.3'), 0)
  assert.equal(ns.compare('1.2.3+abc', '1.2.3+xyz'), 0)
  assert.equal(ns.compare('1.2.3-alpha+abc', '1.2.3-alpha+xyz'), 0)
})

semver.it('rcompare is the descending comparator for Array.prototype.sort', () => {
  const sorted = ['1.2.3', '2.0.0', '1.2.3-alpha', '1.2.4', '1.2.3-rc.1'].sort((a, b) => ns.rcompare(a, b))
  assert.deepEqual(sorted, ['2.0.0', '1.2.4', '1.2.3', '1.2.3-rc.1', '1.2.3-alpha'])
})

semver.it('compare() and rcompare() throw TypeError for invalid versions', () => {
  const pairs = [
    ['not-a-version', '1.2.3'],
    ['1.2.3', 'not-a-version'],
    ['1.2', '1.2.3'],
    ['=1.2.3', '1.2.3'],
    ['', '1.2.3'],
    [null, '1.2.3'],
    [123, '1.2.3'],
  ]
  for (const [a, b] of pairs) {
    assert.throws(() => ns.compare(a, b), TypeError, `compare(${String(a)}, ${String(b)}) must throw TypeError`)
    assert.throws(() => ns.rcompare(a, b), TypeError, `rcompare(${String(a)}, ${String(b)}) must throw TypeError`)
  }
})

// ===========================================================================
// validRange() — normalized string or false
// ===========================================================================
// [range, expected, why]
const VALID_RANGE_CASES = [
  ["", false, "empty range is rejected by the DSH rule (raw node-semver would normalize it to star)"],
  [" ", false, "whitespace-only range is rejected by the DSH rule (raw node-semver normalizes it to star)"],
  ["   ", false, "whitespace-only range is rejected by the DSH rule"],
  ["\t\n", false, "tab/newline-only range is rejected by the DSH rule"],
  ["*", "*", "star"],
  ["x", "*", "x wildcard"],
  ["X", "*", "uppercase X wildcard"],
  ["x.x.x", "*", "repeated wildcard"],
  ["*.*.*", "*", "repeated star wildcard"],
  [">=0.0.0", "*", "lower bound zero normalizes to star"],
  [">=0.0.0-0", ">=0.0.0-0", "prerelease lower bound zero does not normalize to star without includePrerelease"],
  [">=0.0.0 <1.0.0", "<1.0.0", "zero lower bound is dropped"],
  [">=0.0.0 || >=1.2.3", "*", "zero alternative makes the whole range star"],
  ["* || ^1.0.0", "*", "star alternative makes the whole range star"],
  ["1.x || >=0.0.0", "*", "zero alternative after an x-range makes the whole range star"],
  ["^0.3.0-rc.2 || *", "*", "star alternative after a caret"],
  ["||", "*", "empty alternatives only: node-semver normalizes to star"],
  ["|| ^1.0.0", "*", "leading empty alternative makes the range star"],
  ["^1.0.0 ||", "*", "trailing empty alternative makes the range star"],
  ["^1.0.0 || || ^2.0.0", "*", "empty alternative between two sets makes the range star"],
  ["1", ">=1.0.0 <2.0.0-0", "bare major partial"],
  ["1.2", ">=1.2.0 <1.3.0-0", "bare minor partial"],
  ["v1.2", ">=1.2.0 <1.3.0-0", "v-prefixed partial"],
  ["1.x", ">=1.0.0 <2.0.0-0", "major x-range"],
  ["1.2.x", ">=1.2.0 <1.3.0-0", "minor x-range"],
  ["0.x", "<1.0.0-0", "zero major x-range keeps the prerelease upper bound"],
  ["1.2.*", ">=1.2.0 <1.3.0-0", "asterisk patch wildcard"],
  ["1.2.3", "1.2.3", "exact version"],
  ["=1.2.3", "1.2.3", "equals"],
  ["v1.2.3", "1.2.3", "v prefix"],
  ["=v1.2.3", "1.2.3", "equals and v prefix"],
  ["= 1.2.3", "1.2.3", "equals with space"],
  ["  >=1.2.3  ", ">=1.2.3", "surrounding whitespace"],
  [">= 1.2.3", ">=1.2.3", "space after operator"],
  [">=  1.2.3", ">=1.2.3", "repeated whitespace after operator"],
  ["> =1.2.3", ">=1.2.3", "legacy comparator trim turns > =1.2.3 into >=1.2.3"],
  [">= v1.2.3", ">=1.2.3", "v prefix after operator"],
  [">=0.2.0-rc.1 <0.3.0-0", ">=0.2.0-rc.1 <0.3.0-0", "prerelease-bounded window"],
  [">=0.3.0-rc.2 <0.4.0-0", ">=0.3.0-rc.2 <0.4.0-0", "target runtime window"],
  ["^0.3.0-rc.2", ">=0.3.0-rc.2 <0.4.0-0", "target runtime caret"],
  ["^1.2.3-rc.1", ">=1.2.3-rc.1 <2.0.0-0", "caret with prerelease"],
  ["^0.0.3-beta", ">=0.0.3-beta <0.0.4-0", "zero-zero caret with prerelease"],
  ["^1.2.3+build", ">=1.2.3 <2.0.0-0", "caret with build metadata"],
  ["~4.0.5", ">=4.0.5 <4.1.0-0", "tilde full"],
  ["~4.0", ">=4.0.0 <4.1.0-0", "tilde partial minor"],
  ["~4", ">=4.0.0 <5.0.0-0", "tilde bare major"],
  ["~>1.2.3", ">=1.2.3 <1.3.0-0", "~> alias"],
  ["~> 1.2.3", ">=1.2.3 <1.3.0-0", "~> alias with space"],
  ["~ 1.2.3", ">=1.2.3 <1.3.0-0", "space after tilde"],
  ["~1.2.3-beta.2", ">=1.2.3-beta.2 <1.3.0-0", "tilde with prerelease"],
  ["^1.2.3", ">=1.2.3 <2.0.0-0", "caret"],
  ["^ 1.2.3", ">=1.2.3 <2.0.0-0", "caret with space"],
  ["1.2.3 - 2.3.4", ">=1.2.3 <=2.3.4", "hyphen full"],
  ["1.2 - 2.3", ">=1.2.0 <2.4.0-0", "hyphen partial"],
  ["1.2.3 - 2", ">=1.2.3 <3.0.0-0", "hyphen bare major upper"],
  ["v1.2.3 - v2.0.0", ">=1.2.3 <=2.0.0", "hyphen with v prefixes"],
  ["1.2.3  -  2.0.0", ">=1.2.3 <=2.0.0", "hyphen with extra spaces"],
  ["1.2.3 - 2.0.0--foo", ">=1.2.3 <=2.0.0--foo", "hyphen upper endpoint with -foo prerelease"],
  ["1.2.3 || 2.0.0", "1.2.3||2.0.0", "OR of two exact versions"],
  ["1.2.3||2.0.0", "1.2.3||2.0.0", "OR without spaces"],
  [">=1.2.3 <2.0.0 || >=3.0.0", ">=1.2.3 <2.0.0||>=3.0.0", "OR of a bounded pair and a floor"],
  ["1.2.3 - 2.0.0 || >=3.0.0", ">=1.2.3 <=2.0.0||>=3.0.0", "hyphen OR comparator"],
  ["1.2.3+build.5", "1.2.3", "exact version with build metadata"],
  ["<=1.2.3-0", "<=1.2.3-0", "less-or-equal prerelease bound"],
  ["<1.2.3-0", "<1.2.3-0", "less-than prerelease bound"],
  [">0.0.0-0", ">0.0.0-0", "greater-than zero prerelease"],
  [">=0.0.0 <0.0.0-0", "<0.0.0-0", "contradictory range normalizes to the null set"],
  ["not a range", false, "words are not ranges"],
  ["not-a-range", false, "hyphenated words are not ranges"],
  [">=banana", false, "non-version operand"],
  ["latest", false, "dist-tag is not a range"],
  [">=1.2.3, <2.0.0", false, "comma-separated comparators are invalid in node-semver"],
  [">=1.2.3 --foo", false, "space-separated --foo flag is invalid"],
  [">= 1.2.3 --foo", false, "space after operator with --foo flag is invalid"],
  ["1.2.3 --foo", false, "trailing --foo flag is invalid"],
  ["1.2.3 - 2.0.0 --foo", false, "space-separated --foo after a hyphen range is invalid"],
  ["1.2.3 - 2.0.0 - 3.0.0", false, "chained hyphen ranges are invalid"],
  [">=1.2.3 - 2.0.0", false, "comparator followed by a hyphen range is invalid"],
  ["1.2.3 -2.0.0", false, "missing space after the hyphen is invalid"],
  ["1.2.3- 2.0.0", false, "missing space before the hyphen is invalid"],
  ["> = 1.2.3", false, "split operator is invalid"],
  [">= = 1.2.3", false, "double equals is invalid"],
  [">=", false, "operator without operand"],
  ["^", false, "caret without operand"],
  ["~", false, "tilde without operand"],
  ["1.2.3 -", false, "dangling hyphen"],
  ["workspace:^", false, "workspace protocol is not a semver range"],
  ["workspace:~", false, "workspace protocol is not a semver range"],
  ["workspace:*", false, "workspace protocol is not a semver range"],
  ["workspace:^1.0.0", false, "workspace protocol with a range is not a semver range"],
  ["npm:foo@^1.0.0", false, "npm alias is not a semver range"],
  ["file:../foo", false, "file spec is not a semver range"],
  ["link:../foo", false, "link spec is not a semver range"],
  ["V1.2.3", false, "uppercase V is invalid"],
  ["v=1.2.3", false, "reversed prefixes are invalid"],
  ["1.2.3.4", false, "four components are invalid"],
  ["01.2.3", false, "leading zero major is invalid"],
  ["1.02.3", false, "leading zero minor is invalid"],
  ["1.2.03", false, "leading zero patch is invalid"],
  ["1.2.3-01", false, "leading zero numeric prerelease is invalid"],
  ["1.2.3-alpha.01", false, "leading zero numeric prerelease identifier is invalid"],
  ["1.2.3-01a", "1.2.3-01a", "alphanumeric prerelease identifier may start with a zero"],
  ["1.2.3-", false, "empty prerelease is invalid"],
  ["1.2.3+", false, "empty build metadata is invalid"],
  ["1.2.3--foo", "1.2.3--foo", "a --foo prerelease identifier is valid"],
  ["~1.2.3-alpha.01", false, "leading zero in a tilde prerelease is invalid"],
  ["~ >1.2.3", ">=1.2.3 <1.3.0-0", "legacy tilde trim reads ~ >1.2.3 as ~>1.2.3"],
  [">>1.2.3", false, "double operator is invalid"],
  ["===1.2.3", false, "triple equals is invalid"],
  ["1.2.3 || not-a-range", false, "one invalid alternative invalidates the whole range"],
  ["1.2.3 - 2.0.0 || --foo", false, "invalid second alternative invalidates the whole range"],
]

for (const [range, expected, why] of VALID_RANGE_CASES) {
  semver.it(`validRange(${JSON.stringify(range)}) === ${JSON.stringify(expected)} — ${why}`, () => {
    assert.equal(ns.validRange(range), expected)
  })
}

semver.it('validRange() returns false (never throws) for non-string input', () => {
  for (const range of [null, undefined, 0, 123, true, false, {}, [], ['*'], ['^1.0.0'], new String('*')]) {
    assert.equal(ns.validRange(range), false, `validRange(${String(range)}) must be false`)
  }
})

semver.it('validRange() is idempotent on every normalized golden range', () => {
  const normalized = [...new Set(VALID_RANGE_CASES.map(([, expected]) => expected).filter((value) => typeof value === 'string'))]
  assert.ok(normalized.length >= 30, `expected a broad normalized golden set (32 distinct normalizations), got ${normalized.length}`)
  for (const range of normalized) {
    assert.equal(ns.validRange(range), range, `validRange(${JSON.stringify(range)}) must equal its own normalization`)
  }
})

// ===========================================================================
// isWildcardRange() — GOLDEN normalization === '*', never on empty ranges
// ===========================================================================
for (const [range, normalized, why] of VALID_RANGE_CASES) {
  const expected = normalized === '*'
  semver.it(`isWildcardRange(${JSON.stringify(range)}) === ${expected} — ${why}`, () => {
    assert.equal(ns.isWildcardRange(range), expected)
  })
}

semver.it('isWildcardRange() is false for empty, whitespace-only and non-string input', () => {
  for (const range of ['', ' ', '   ', '\t\n', null, undefined, 0, 123, true, {}, [], ['*'], new String('*')]) {
    assert.equal(ns.isWildcardRange(range), false, `isWildcardRange(${String(range)}) must be false`)
  }
})

semver.it("isWildcardRange() recognizes every node-semver spelling of '*': >=0.0.0, x, X, * and OR sets with them", () => {
  for (const range of ['*', 'x', 'X', '>=0.0.0', 'x.x.x', '*.*.*', '* || ^1.0.0', '1.x || >=0.0.0', '>=0.0.0 || >=1.2.3', '^0.3.0-rc.2 || *', '||', '^1.0.0 ||']) {
    assert.equal(ns.isWildcardRange(range), true, `${JSON.stringify(range)} must be a wildcard range`)
  }
  for (const range of ['>=0.0.0-0', '>=0.0.0 <1.0.0', '1.x', '1.2.x', '^1.0.0', '1.2.3', 'not-a-range']) {
    assert.equal(ns.isWildcardRange(range), false, `${JSON.stringify(range)} must not be a wildcard range`)
  }
})

// ===========================================================================
// maxSatisfying() — prereleases participate, empty range yields null
// ===========================================================================
const MAX_LISTS = {
  mixed: ['1.2.3', '1.2.4', '1.3.0-rc.1', '1.2.4-rc.2', '2.0.0-rc.1', 'not-a-version'],
  stable: ['1.0.0', '1.2.3', '1.10.0', '2.0.0'],
  prereleaseOnly: ['1.0.0-alpha', '1.0.0-beta.2', '1.0.0-beta.11', '1.0.0-rc.1'],
  build: ['1.2.3+build.1', '1.2.3+build.2', '1.2.4'],
  empty: [],
  invalid: ['not-a-version', '1.2', 'v1.3.0'],
  unsorted: ['2.0.0', '1.0.0', '1.5.0'],
}

// [list, range, expected, why]
const MAX_SATISFYING_CASES = [
  ["mixed", "*", "2.0.0-rc.1", "any version, prerelease is the maximum"],
  ["mixed", "", null, "empty range is rejected by the DSH rule (raw node-semver would treat it as star)"],
  ["mixed", "   ", null, "whitespace range is rejected by the DSH rule (raw node-semver would treat it as star)"],
  ["mixed", "^1.2.0", "1.3.0-rc.1", "caret accepts the highest prerelease on the line"],
  ["mixed", ">=1.2.0 <2.0.0", "2.0.0-rc.1", "comparators admit prereleases, so 2.0.0-rc.1 is the maximum"],
  ["mixed", ">=2.0.0-0", "2.0.0-rc.1", "prerelease floor at 2.0.0"],
  ["mixed", "<1.2.3", null, "nothing below 1.2.3"],
  ["mixed", ">2.0.0", null, "nothing above 2.0.0"],
  ["mixed", "not a range", null, "invalid range"],
  ["mixed", "1.2.3 || not-a-range", null, "one invalid alternative invalidates the whole range"],
  ["mixed", "^1.2.0 ||", "2.0.0-rc.1", "trailing empty alternative makes the range a wildcard"],
  ["mixed", "^1.2.0 || ^2.0.0", "1.3.0-rc.1", "OR of two carets, only the first has a candidate"],
  ["stable", "*", "2.0.0", "highest stable release"],
  ["stable", "^1.0.0", "1.10.0", "highest 1.x release"],
  ["stable", "~1.2.0", "1.2.3", "highest 1.2.x release"],
  ["stable", ">=1.0.0 <2.0.0", "1.10.0", "bounded stable window"],
  ["stable", "1.x", "1.10.0", "x-range"],
  ["prereleaseOnly", "*", "1.0.0-rc.1", "highest prerelease"],
  ["prereleaseOnly", ">=1.0.0-alpha", "1.0.0-rc.1", "prerelease floor"],
  ["prereleaseOnly", "^1.0.0-alpha", "1.0.0-rc.1", "caret with prerelease floor"],
  ["prereleaseOnly", ">1.0.0-beta.2", "1.0.0-rc.1", "strict prerelease floor"],
  ["build", "*", "1.2.4", "build metadata does not change precedence"],
  ["build", "1.2.3", "1.2.3+build.1", "equal precedence keeps the first candidate"],
  ["build", ">=1.2.3", "1.2.4", "floor"],
  ["empty", "*", null, "empty list"],
  ["invalid", "*", "v1.3.0", "the leading-v candidate is valid and returned verbatim"],
  ["invalid", "^1.0.0", "v1.3.0", "the leading-v candidate is valid and returned verbatim with a range"],
  ["unsorted", "*", "2.0.0", "unsorted list"],
  ["unsorted", "<2.0.0", "1.5.0", "unsorted list with a range"],
  ["mixed", null, null, "null range"],
  ["mixed", undefined, null, "undefined range"],
  ["mixed", 123, null, "numeric range"],
]

for (const [list, range, expected, why] of MAX_SATISFYING_CASES) {
  semver.it(`maxSatisfying(${list}, ${JSON.stringify(range)}) === ${JSON.stringify(expected)} — ${why}`, () => {
    assert.equal(ns.maxSatisfying(MAX_LISTS[list], range), expected)
  })
}

semver.it('maxSatisfying() lets prereleases win when they are the highest satisfying candidate', () => {
  assert.equal(ns.maxSatisfying(['1.2.3', '1.3.0-rc.1', '1.2.9'], '^1.2.0'), '1.3.0-rc.1')
  assert.equal(ns.maxSatisfying(['1.2.3', '2.0.0-rc.1'], '*'), '2.0.0-rc.1')
  assert.equal(ns.maxSatisfying(['1.2.3', '2.0.0-rc.1'], '^1.2.0'), '1.2.3')
})

semver.it('maxSatisfying() tolerates non-array versions and ignores non-string candidates', () => {
  for (const versions of [null, undefined, '1.2.3', 123, {}, new Set(['1.2.3'])]) {
    assert.equal(ns.maxSatisfying(versions, '*'), null)
  }
  assert.equal(ns.maxSatisfying([123, null, undefined, true, {}, ['1.2.3'], 'not-a-version', '1.2.3'], '*'), '1.2.3')
})

semver.it('maxSatisfying() keeps the first of equal-precedence candidates and does not mutate the input', () => {
  const versions = ['1.2.3+build.1', '1.2.3+build.2', '1.2.2']
  const snapshot = [...versions]
  assert.equal(ns.maxSatisfying(versions, '1.2.3'), '1.2.3+build.1')
  assert.deepEqual(versions, snapshot)
})

semver.it('maxSatisfying() returns a matching candidate verbatim (leading v is preserved as supplied)', () => {
  assert.equal(ns.maxSatisfying(['v1.3.0', '1.2.4'], '^1.0.0'), 'v1.3.0')
  assert.equal(ns.maxSatisfying(['1.2.3', '1.2.4'], '>1.2.4'), null)
})

// ===========================================================================
// The ranges this plugin actually ships in package.json
// ===========================================================================
test('package.json declared ranges accept the target runtime 0.3.0-rc.4', async () => {
  const pkg = JSON.parse(readFileSync(join(PLUGIN_DIR, 'package.json'), 'utf8'))
  const dshRange = pkg.engines && pkg.engines.dsh
  assert.equal(typeof dshRange, 'string', 'engines.dsh must be a string')
  assert.notEqual(dshRange.trim(), '', 'engines.dsh must not be empty')
  assert.notEqual(ns.validRange(dshRange), false, `engines.dsh ${JSON.stringify(dshRange)} must be a valid semver range`)
  assert.equal(ns.satisfies('0.3.0-rc.4', dshRange), true, 'engines.dsh must accept the target runtime 0.3.0-rc.4')
  assert.equal(ns.satisfies('0.3.0-rc.5', dshRange), true, 'engines.dsh must accept a later 0.3.0 rc')
  assert.equal(ns.satisfies('0.3.0', dshRange), true, 'engines.dsh must accept the 0.3.0 release')
  assert.equal(ns.satisfies('0.3.1', dshRange), true, 'engines.dsh must accept later 0.3.x patches')
  assert.equal(ns.satisfies('0.4.0-rc.1', dshRange), false, 'engines.dsh must reject the next minor prerelease')
  assert.equal(ns.satisfies('0.2.1-rc.2', dshRange), false, 'engines.dsh must reject the previous 0.2 runtime')
  assert.equal(ns.isWildcardRange(dshRange), false, 'engines.dsh must stay bounded, not a wildcard')
  for (const [name, range] of Object.entries(pkg.peerDependencies ?? {})) {
    assert.equal(typeof range, 'string', `peer dependency ${name} range must be a string`)
    assert.notEqual(ns.validRange(range), false, `peer dependency ${name} has an unparseable range: ${JSON.stringify(range)}`)
  }
  assert.equal(ns.validRange(pkg.engines && pkg.engines.node) !== false, true, 'engines.node must be a parseable semver range')
})

// ===========================================================================
// Vendored node-semver provenance, license and hermetic packaging
// ===========================================================================
const VENDOR_DIR = join(HOST_DIR, 'vendor', 'semver')

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkFiles(full, out)
    else out.push(full)
  }
  return out
}

test('vendored semver is the 7.8.6 ISC build DSH resolves, packaged as CommonJS', () => {
  const pkg = JSON.parse(readFileSync(join(VENDOR_DIR, 'package.json'), 'utf8'))
  assert.equal(pkg.name, 'semver')
  assert.equal(pkg.version, '7.8.6')
  assert.equal(pkg.license, 'ISC')
  assert.equal(pkg.main, 'index.js')
  assert.equal(pkg.type, 'commonjs', 'vendor package.json must force CommonJS inside this ESM package')
  assert.equal(pkg.dshVendor && pkg.dshVendor.upstream, 'semver@7.8.6')

  const license = readFileSync(join(VENDOR_DIR, 'LICENSE'), 'utf8')
  assert.match(license, /^The ISC License/)
  assert.match(license, /Isaac Z\. Schlueter and Contributors/)
  assert.match(license, /Permission to use, copy, modify, and\/or distribute this software/)

  const notice = readFileSync(join(VENDOR_DIR, 'VENDOR.md'), 'utf8')
  assert.match(notice, /semver@7\.8\.6/)
  assert.match(notice, /ISC/)
  assert.match(notice, /app\.asar\/dsh\/node_modules\/semver/)
  assert.match(notice, /7\.8\.5/, 'provenance must warn that the Electron-owned 7.8.5 copy is not the oracle')
})

test('vendored semver contains the complete runtime tree and only relative require() calls', () => {
  assert.equal(existsSync(join(VENDOR_DIR, 'node_modules')), false, 'vendor must not carry external node_modules')
  const required = [
    'index.js',
    'LICENSE',
    'package.json',
    'VENDOR.md',
    'classes/comparator.js',
    'classes/index.js',
    'classes/range.js',
    'classes/semver.js',
    'functions/compare.js',
    'functions/parse.js',
    'functions/rcompare.js',
    'functions/satisfies.js',
    'functions/valid.js',
    'internal/constants.js',
    'internal/re.js',
    'internal/trim-comparator-whitespace.js',
    'ranges/max-satisfying.js',
    'ranges/valid.js',
  ]
  for (const rel of required) {
    const full = join(VENDOR_DIR, rel)
    assert.equal(existsSync(full), true, `vendor is missing ${rel}`)
    assert.ok(statSync(full).size > 0, `vendor/${rel} is empty`)
  }
  const jsFiles = walkFiles(VENDOR_DIR).filter((file) => file.endsWith('.js'))
  assert.ok(jsFiles.length >= 48, `expected the full 7.8.6 runtime tree (48 JS files), found ${jsFiles.length}`)
  const requireRe = /\brequire\(\s*['"]([^'"]+)['"]\s*\)/g
  for (const file of jsFiles) {
    const source = readFileSync(file, 'utf8')
    for (const match of source.matchAll(requireRe)) {
      const spec = match[1]
      const where = relative(VENDOR_DIR, file)
      assert.ok(spec.startsWith('.'), `${where} requires an external module: ${spec}`)
      const base = resolve(dirname(file), spec)
      const candidates = [base, `${base}.js`, join(base, 'index.js'), join(base, 'package.json')]
      const resolved = candidates.find((candidate) => existsSync(candidate) && statSync(candidate).isFile())
      assert.ok(resolved, `${where} requires a file that does not exist: ${spec}`)
      const rel = relative(VENDOR_DIR, resolved)
      assert.ok(rel !== '' && !rel.startsWith('..'), `${where} requires outside the vendor directory: ${spec}`)
    }
  }
})

test('vendored CJS loads via import and is the raw node-semver behind the DSH wrapper', async () => {
  const imported = await import(pathToFileURL(join(VENDOR_DIR, 'index.js')).href)
  const raw = imported.default
  assert.equal(typeof raw.satisfies, 'function')
  assert.equal(typeof raw.validRange, 'function')
  assert.equal(raw.SEMVER_SPEC_VERSION, '2.0.0')
  // Raw node-semver behavior the wrapper deliberately guards:
  assert.equal(raw.validRange(''), '*')
  assert.equal(raw.satisfies('1.2.3', ''), true)
  // Raw node-semver without includePrerelease excludes prereleases, even for '*':
  assert.equal(raw.satisfies('0.3.0-rc.2', '*'), false)
  assert.equal(raw.satisfies('0.3.0-rc.2', '0.3.x'), false)
  // ... and with DSH's option, prereleases are desugared into the range:
  assert.equal(raw.satisfies('0.3.0-rc.2', '*', { includePrerelease: true }), true)
  assert.equal(raw.satisfies('0.3.0-rc.2', '0.3.x', { includePrerelease: true }), true)
  assert.equal(raw.satisfies('0.3.0-rc.2', '^0.3.0-rc.2', { includePrerelease: true }), true)
  assert.equal(raw.validRange('^0.3.0-rc.2'), '>=0.3.0-rc.2 <0.4.0-0')
})
