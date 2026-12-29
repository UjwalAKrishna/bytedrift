# Distribution plan

Work through the steps in order. Items marked "verify" depend on a third party and were not tested.

## Repository metadata

Description:

> Shows the file changes a normal diff hides (encoding, BOM, line endings, final newline, mode, invisible characters) and restores them.

Topics: `encoding`, `bom`, `line-endings`, `crlf`, `utf-8`, `unicode`, `git`, `git-hooks`, `pre-commit`, `cli`, `developer-tools`, `ai-agents`, `nodejs`, `typescript`

## 1. Release

- [ ] Check the history for anything that should not be public, then make the repository public. npm does not generate provenance for private repositories, and `release.yml` publishes with `--provenance`.
- [ ] Enable private vulnerability reporting (SECURITY.md points to it)
- [ ] `npm view bytedrift` still returns "not found" (it did on 2026-12-28)
- [ ] GitHub: create the environment `npm` and add a short-lived npm token as the secret `NPM_TOKEN` for the first publish
- [ ] Set the date in CHANGELOG.md, merge `develop` into `main` through a release pull request, tag `v1.0.0`
- [ ] In an empty git repository, run `npx bytedrift --version`
- [ ] On npmjs.com, set the trusted publisher (repository `bytedrift`, workflow `release.yml`, environment `npm`), then delete the secret and revoke the token

## 2. pre-commit

Nothing to submit. Users point at the repository and `rev: v1.0.0`.

- [ ] In a test repository, run `pre-commit try-repo https://github.com/UjwalAKrishna/bytedrift bytedrift` (not run yet)

## 3. Website

- [ ] `npx wrangler pages project create bytedrift --production-branch main`, then `npx wrangler pages deploy website --project-name bytedrift`
- [ ] Check that the address is `https://bytedrift.pages.dev`. If it is taken, replace the URL in `website/`, `package.json` and `scripts/demo/capture.mjs`, and record the demo again
- [ ] Upload `assets/og-preview.png` under Settings > General > Social preview

## 4. Where the problem is discussed

Only after the package is on npm. Read each thread first, answer the person, say that you made the tool, and post once.

- `anthropics/claude-code#7134`: Windows-1252 files saved as UTF-8
- `openai/codex#25048`: LF lines inserted into CRLF files on Windows
- The Cursor forum has threads on line endings (find current ones first)

## 5. Announce

Use `launch-pack.md`. One channel at a time, and stay around to answer.
