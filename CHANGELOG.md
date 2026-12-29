# Changelog

All notable changes to this project are documented here. The format follows Keep a Changelog and the project uses Semantic Versioning.

## [1.0.0] - 2026-12-29

Initial release.

### Added

- Report changes to encoding, BOM, line endings, final newline and file mode, and new invisible characters
- Compare the working tree, the index or a commit range with its base
- `--fix` to restore the original byte conventions, with a lossless check before writing
- `--checkout` for line endings that differ only on disk
- `--json` report, `--install-hook` and a pre-commit hook definition
