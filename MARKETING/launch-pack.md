# Launch pack

Post only after the repository is public and the package is on npm. Fill in every bracketed placeholder, or delete the sentence.

## Hacker News

Title:

> Show HN: Bytedrift – find encoding and line-ending changes your diff hides

First comment:

> Coding agents and editors often rewrite a whole file to change one line. If the file was Windows-1252, had a BOM or used CRLF, that can change without anyone noticing. bytedrift compares the raw bytes with the git base and reports encoding, BOM, line endings, final newline, mode and new invisible characters. `--fix` puts the original form back and keeps the edit.
>
> The part that took the most care is `--fix`. It never guesses a legacy encoding: a code page is accepted only if it reproduces the lines nobody edited. It decodes the result again before writing and refuses if a line differs. It also follows git's own rules for `core.autocrlf` and `.gitattributes`, checked in the tests against what git stores and checks out.
>
> It does not detect a change from one legacy encoding to another, or look-alike letters. It is a Node CLI without runtime dependencies.
>
> [Your own reason for building it.]

## Product Hunt

Tagline:

> See the byte changes your diff hides, and undo them

Description:

> An agent edits one line and quietly changes the file's encoding, BOM or line endings. bytedrift lists those changes against git and restores the original bytes without losing the edit. CLI and pre-commit hook, MIT licensed.

## Reddit

Read each subreddit's rules on self-promotion first.

### r/git

Title: Finding line-ending and encoding changes that git diff does not show

> With `core.autocrlf=true`, a tool can turn a checked-out CRLF file into LF and `git status` stays clean. I wrote a small CLI that compares the bytes with the base and with what git would check out. It also reports encoding, BOM, mode and invisible characters, and can restore them.
>
> [repository link]

### r/delphi and other communities with legacy code

Title: Keeping Windows-1252 sources intact when an AI tool edits them

> If a tool saves your ANSI unit as UTF-8, `npx bytedrift --fix` turns it back into the original code page and keeps the edit, or tells you why it cannot. It needs Node 22 and git.
>
> [repository link]

## X

1. One line edited, 56 lines in the diff. The agent also changed the encoding and every line ending. I built bytedrift to show that, and undo it.
2. `npx bytedrift` lists encoding, BOM, line-ending, final newline and mode changes and new invisible characters. `--fix` restores the bytes and keeps the edit. [repository link]

## Alternatives, for answering questions

- `.gitattributes` and `.editorconfig` set a rule for new saves. bytedrift needs no rule: it keeps each file the way it was.
- The `pre-commit-hooks` project has fixers for mixed line endings, BOM and final newlines that enforce one style for all files.
- `dos2unix` and `iconv` convert files when you already know what is wrong.

Do not claim that nothing else does this.
