<img src="assets/logo.svg" alt="" width="260">

# bytedrift

```sh
npx bytedrift
```

Shows the file changes a normal diff hides, such as an encoding, BOM or line-ending change made by a coding agent, and puts the original bytes back without losing the edit.

[![CI](https://img.shields.io/github/actions/workflow/status/UjwalAKrishna/bytedrift/ci.yml?branch=main&label=CI)](https://github.com/UjwalAKrishna/bytedrift/actions/workflows/ci.yml)
[![npm version](https://img.shields.io/npm/v/bytedrift)](https://www.npmjs.com/package/bytedrift)
[![licence: MIT](https://img.shields.io/badge/licence-MIT-green)](LICENSE)

[![bytedrift finding an encoding, BOM, line-ending and zero-width character change, then restoring the files](assets/demo.gif)](assets/demo.mp4)

Social preview image: [assets/og-preview.png](assets/og-preview.png)

## Quick start

Needs Node.js 22 or later and git. After an agent or editor has touched your files, before you commit:

```sh
npx bytedrift
```

```text
   FILE             CHANGE        WAS           NOW
 ✗ build.cmd        line-endings  crlf          mixed (1 of 16 lines)
 ✗ labels.ini       bom           bom           none
 ✗ src/Billing.pas  encoding      legacy 8-bit  utf-8
 ✗ src/Billing.pas  line-endings  crlf          lf
 ✗ src/auth.js      invisible     -             U+200B zero width space at 2:30

5 hidden changes in 4 of 4 files compared
4 can be restored with --fix
```

Put the original conventions back and keep the edits:

```sh
npx bytedrift --fix
```

Check every commit from now on:

```sh
npx bytedrift --install-hook
```

## What it reports

| Kind | Meaning | `--fix` |
| :-- | :-- | :-- |
| `encoding` | UTF-8, UTF-16 LE, UTF-16 BE or a legacy 8-bit encoding turned into another one | yes |
| `bom` | The byte order mark was added or removed | yes |
| `line-endings` | Lines moved between LF, CRLF and CR, in the whole file or part of it | yes |
| `final-newline` | The newline at the end of the file was added or removed | yes |
| `mode` | The executable bit changed, or a file became a symlink | executable bit, on Linux and macOS |
| `invisible` | New zero-width, bidirectional, control or look-alike space characters | no, they are part of the text |

It compares files with their git base, so a repository that has always used CRLF or Windows-1252 is left in peace. New files have no base, so only invisible characters are reported in them. Joiners inside emoji and in scripts that need them are not reported.

## Usage

```text
bytedrift [<base> | <a>..<b> | <a>...<b>] [flags] [-- <pathspec>...]
```

| Command | Compares |
| :-- | :-- |
| `bytedrift` | working tree with `HEAD`, including untracked files |
| `bytedrift main` | working tree with a commit |
| `bytedrift --staged` | staged changes with `HEAD` |
| `bytedrift origin/main...HEAD` | a branch with its merge base |
| `bytedrift -- src "*.cmd"` | only these paths |

| Flag | Meaning |
| :-- | :-- |
| `--staged` | Compare the index with `HEAD`, or with `<base>` |
| `--fix` | Restore the original bytes in the working tree |
| `--legacy-encoding <name>` | Encoding of legacy files, such as `windows-1252`, when `--fix` cannot work it out |
| `--checkout` | Also report files whose line endings on disk differ from what git would check out |
| `--skip <kind>` | Do not report a kind; repeatable |
| `--json` | Print the JSON report and nothing else |
| `--install-hook` | Write a `pre-commit` hook that runs `bytedrift --staged`. An existing hook is never replaced. |
| `--no-color` | Disable colour. `NO_COLOR` does the same; `FORCE_COLOR=1` forces colour. |
| `-h`, `--help` / `-v`, `--version` | Help and version |

| Exit code | Meaning |
| :-- | :-- |
| `0` | Nothing found, or everything was restored |
| `1` | Hidden changes were found, or are left after `--fix` |
| `2` | Usage or runtime error, with a message on stderr |

### JSON

```json
{
  "version": 1,
  "root": "/path/to/repo",
  "base": "<commit id>",
  "target": "working tree",
  "summary": { "compared": 4, "findings": 5, "files": 4, "fixed": 0, "refused": 0, "checkoutOnly": 0 },
  "findings": [
    {
      "file": "build.cmd",
      "kind": "line-endings",
      "from": "crlf",
      "to": "mixed",
      "detail": "1 of 16 lines",
      "fixable": true
    }
  ],
  "fixes": [],
  "skipped": []
}
```

(Excerpt: one of the five findings.) `fixable`, and `reason` when it is false, are present for the working tree only. Invisible findings have `characters` with code point, name and locations. Binary, filtered and very large files are listed in `skipped`.

## How `--fix` stays safe

- It changes encoding, BOM, line endings, the final newline and the executable bit. It never adds, removes or replaces a character of the text, so invisible characters stay for you to delete.
- It decodes the new bytes again before writing. The lines must be the same as on disk, and the file must no longer differ from its base in any reported way. Otherwise the file is left alone and the reason is printed.
- Legacy encodings are not guessed. bytedrift looks for lines nobody edited and accepts an encoding only when it turns the old bytes into exactly those lines. If none does, or several do with different results, it asks for `--legacy-encoding`.
- It refuses when an edit added a character the original encoding cannot store, and when a tool has already replaced characters with U+FFFD. Those are gone from the file; take them from git.
- In a file with mixed line endings, unchanged lines get their own ending back and new lines follow the line above.
- It never writes to binary files. Files are replaced in one step, and not at all if something else changed them in the meantime.

It works on the working tree. After fixing staged files, `git add` them again.

## Line endings and git settings

With `core.autocrlf` or a `text` attribute, git converts line endings itself. bytedrift compares files in the form git would commit, so a CRLF checkout of a file stored with LF is not a finding.

That leaves one blind spot: a tool can turn a checked-out CRLF file into LF and git will show no change at all. Batch files and some Windows tools do care. bytedrift prints a one-line note with the number of such files, `--checkout` lists them and `--checkout --fix` converts them. It is off by default because files you created yourself often look the same.

## Integrations

### pre-commit

```yaml
repos:
  - repo: https://github.com/UjwalAKrishna/bytedrift
    rev: v1.0.0
    hooks:
      - id: bytedrift
```

### CI

```yaml
      - uses: actions/checkout@v7
        with:
          fetch-depth: 0
      - uses: actions/setup-node@v7
        with:
          node-version: 24
      - run: npx --yes bytedrift@1 "origin/${{ github.base_ref }}...HEAD"
```

### Coding agents

Run `npx bytedrift --fix` after the agent has finished, or from whatever "after edit" command your agent supports. The exit code is 0 when everything was restored.

## Limitations

- "Legacy 8-bit" covers Windows, ISO 8859, KOI8 and Mac code pages and Shift_JIS, EUC-JP, GBK, Big5 and EUC-KR. A change from one legacy encoding to another is not detected, because the bytes do not say which one they are. The full list is in [src/legacy.ts](src/legacy.ts).
- A few Shift_JIS and Big5 characters have more than one byte form. An encoding fix writes the first one.
- Wrongly decoded text saved in the same encoding (`Ã§` for `ç`) is a text change. The diff shows it, bytedrift does not.
- UTF-16 without a BOM is recognised only when the text is mostly Latin letters. UTF-32 is treated as binary.
- When a file has mixed line endings and thousands of changed lines, single flipped lines are not reported and `--fix` refuses.
- Files over 10 MB, binary files, and in the working tree files with a git `filter` attribute such as Git LFS, are skipped.
- On Windows git does not track the executable bit on disk. Mode changes in the index and in commits are reported, and the message names the `git update-index` command.
- Look-alike letters, such as a Cyrillic `а`, are not reported.

## What the tests cover

`npm test` runs the CLI on real temporary git repositories. The main round-trip test damages files in every combination of five encodings, three line endings and two file ends (900 files), runs `--fix` and compares the bytes with the expected ones, with `core.autocrlf` off and on. The line-ending rules are checked against what `git add` stores and `git checkout` writes for `core.autocrlf` false, true and input. CI runs this on Ubuntu with Node.js 22, 24 and 26, and on Windows and macOS with Node.js 24. Git LFS itself, network drives and other git implementations are not tested.

## Background

Two open reports describe the problem in popular agents: [Windows-1252 files saved as UTF-8](https://github.com/anthropics/claude-code/issues/7134) and [LF lines inserted into CRLF files](https://github.com/openai/codex/issues/25048). Editors and scripts do the same.

## Website

`website/` is a static page without a build step; `wrangler.toml` configures it for Cloudflare Pages. When you change a file there, raise its `?v=` number in `website/index.html` or `website/app.js`.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) and the [code of conduct](CODE_OF_CONDUCT.md). Security reports: [SECURITY.md](SECURITY.md).

## Licence

[MIT](LICENSE)
