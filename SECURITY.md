# Security Policy

## Supported versions

Only the latest release of bytedrift receives security fixes. Older versions are not patched; upgrade to the most recent release.

## Reporting a vulnerability

Please do not open a public issue for security problems.

Report vulnerabilities through GitHub private vulnerability reporting on this repository: go to the **Security** tab and choose **Report a vulnerability**. This keeps the report private between you and the maintainers until a fix is available.

Include:

- the bytedrift version (`bytedrift --version`) and Node.js version
- the steps or input needed to reproduce the issue
- the impact you expect

You can expect an acknowledgement within a few business days. Confirmed issues are fixed in a new release, and the advisory is published once users have had a reasonable chance to upgrade.

## Scope

bytedrift runs `git` and reads the files of the repository it is started in. With `--fix` it rewrites files in the working tree, and with `--install-hook` it writes one hook file. It makes no network calls. A `--fix` run that changes the text of a file, writes outside the repository or follows a link out of it is a security problem worth reporting. As with any git command, run it only in repositories whose git configuration you trust.
