# bytedrift: product specification

## 1. Problem and scope
Coding agents and editors rewrite whole files. While they change three lines, they can also turn a Windows-1252 file into
UTF-8, drop a BOM, insert LF lines into a CRLF file or leave a zero-width character behind. A normal diff shows none of
this clearly, or drowns the three real lines in it. `bytedrift` compares files with their git base and reports only
those changes. `--fix` puts the original byte conventions back and keeps the edit.

Reported (one "kind" each):

| kind | Meaning |
| :-- | :-- |
| `encoding` | The text encoding changed: UTF-8, UTF-16 LE, UTF-16 BE, legacy 8-bit |
| `bom` | A UTF-8 or UTF-16 byte order mark was added or removed, encoding otherwise unchanged |
| `line-endings` | Lines moved between LF, CRLF and CR, including part of the file |
| `final-newline` | The newline at the end of the file was added or removed |
| `mode` | The git file mode changed (executable bit, symlink) |
| `invisible` | New invisible, bidirectional or look-alike space characters |

Out of scope: formatting, style, whitespace inside lines, mojibake inside an unchanged encoding, homoglyph letters,
scanning files that did not change, rewriting history, any network call, a GitHub Action.

## 2. Stack
TypeScript compiled with `tsc` to ESM in `dist/`. Node `>=22`, git on PATH. **No runtime dependencies.**
Dev dependencies: `typescript` (compiler), `@types/node` (types), `@biomejs/biome` (lint and format).
Tests: `node:test` on the TypeScript sources.

## 3. CLI contract
```
bytedrift [<base> | <a>..<b> | <a>...<b>] [flags] [-- <pathspec>...]
```

| Input | Compares |
| :-- | :-- |
| nothing | working tree with `HEAD` (or with the empty tree before the first commit) |
| `<base>` | working tree with that commit |
| `<a>..<b>` | commit b with commit a |
| `<a>...<b>` | commit b with the merge base of a and b |
| `--staged` | the index with `HEAD`, or with `<base>` |

| Flag | Meaning |
| :-- | :-- |
| `--fix` | Restore the original conventions in the working tree. Not valid with a range or `--staged`. |
| `--legacy-encoding <name>` | Name of the 8-bit or multi-byte encoding, when `--fix` cannot work it out |
| `--checkout` | Also report files whose line endings on disk differ from what git would check out |
| `--skip <kind>` | Do not report a kind; repeatable |
| `--json` | Print the JSON report and nothing else |
| `--install-hook` | Write a `pre-commit` hook that runs `bytedrift --staged`; refuses to replace an existing hook |
| `--no-color`, `-h`, `-v` | Usual meaning. `NO_COLOR` and `FORCE_COLOR` are honoured. |

Exit codes: `0` nothing to report (or everything was fixed), `1` findings remain, `2` usage or runtime error.

## 4. Comparison rules
- The working tree is compared in the form git would commit: when `.gitattributes` or `core.autocrlf` make git normalise
  a file, a CRLF checkout of an LF blob is not a finding. `--checkout` looks at the files on disk instead.
- Files with `working-tree-encoding` are compared with their checked-out form. Files with a `filter` attribute (Git LFS)
  are skipped in the working tree. Binary files and files over 10 MB are skipped. Skipped files are listed in the JSON.
- ASCII to UTF-8 is not an encoding change. Renamed files are compared with the old path.
- Added and untracked files have no base, so only invisible characters are reported in them.
- Zero-width joiners inside emoji and in scripts that need them are not reported.

## 5. `--fix` rules
- Changes only encoding, BOM, line endings, final newline and the executable bit. Never removes invisible characters.
- Before writing, the new bytes are decoded again. The text, ignoring line endings and the final newline, must equal the
  text on disk, and the comparison must come out clean. Otherwise the file is left alone and the reason is printed.
- Refuses on binary files, on characters the original encoding cannot store, on U+FFFD left by a lossy conversion, and
  when the legacy encoding cannot be determined from unchanged lines.
- In a file whose base has mixed line endings, unchanged lines get their own ending back.
- Writes to a temporary file in the same directory and renames it. Refuses if the file changed since it was read.

## 6. JSON (`--json`)
```json
{
  "version": 1,
  "root": "/path/to/repo",
  "base": "<commit id>",
  "target": "working tree",
  "summary": { "compared": 4, "findings": 5, "files": 4, "fixed": 0, "refused": 0, "checkoutOnly": 0 },
  "findings": [
    { "file": "src/a.pas", "kind": "encoding", "from": "legacy 8-bit", "to": "utf-8", "fixable": true }
  ],
  "fixes": [],
  "skipped": []
}
```

## 7. Tests
Unit tests for detection, conversion, alignment, line-ending rules and invisible characters. Integration tests run the
CLI on real temporary git repositories with `core.autocrlf` false, true and input, and with `.gitattributes`. Round-trip
tests change the conventions of a file, run `--fix` and require the original bytes. The line-ending rules are checked
against what `git add` stores and what `git checkout` writes. CI runs on Linux, macOS and Windows.

## 8. Delivery
npm package `bytedrift` 1.0.0, `.pre-commit-hooks.yaml`, static site in `website/`, demo media in `assets/`.
