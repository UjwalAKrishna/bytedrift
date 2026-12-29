#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { parseArgs } from "node:util";
import { type Finding, KINDS, type Kind } from "./compare.ts";
import { type FileDrift, type Scan, scan } from "./drift.ts";
import { writeExecutable, writeRestored } from "./fix.ts";
import { repositoryRoot, resolveTarget } from "./git.ts";
import { installHook } from "./hook.ts";
import { canonicalLegacyName } from "./legacy.ts";
import {
  type FixResult,
  type Report,
  renderJson,
  renderText,
} from "./report.ts";

const HELP = `Usage: bytedrift [<base> | <a>..<b> | <a>...<b>] [flags] [-- <pathspec>...]

Reports the changes a normal diff hides: encoding, BOM, line endings, final
newline, file mode and invisible characters.

  (nothing)     Compare the working tree with HEAD
  <base>        Compare the working tree with a commit
  <a>..<b>      Compare two commits
  <a>...<b>     Compare a commit with the merge base

Flags:
  --staged      Compare the index with HEAD, or with <base>
  --fix         Restore the original bytes in the working tree, keeping the edit
  --legacy-encoding <name>
                Encoding of legacy files, when --fix cannot work it out
  --checkout    Also report files whose line endings on disk differ from what
                git would check out
  --skip <kind> Do not report a kind; repeatable. Kinds: encoding, bom,
                line-endings, final-newline, mode, invisible
  --json        Print a JSON report
  --install-hook
                Write a pre-commit hook that runs bytedrift --staged
  --no-color    Disable colour (also: NO_COLOR); FORCE_COLOR=1 forces it on
  -h, --help    Show this help
  -v, --version Show the version

Exit codes: 0 nothing found or everything restored, 1 hidden changes, 2 error
`;

function parseArguments(args: string[]) {
  const end = args.indexOf("--");
  const { values, positionals } = parseArgs({
    args: end === -1 ? args : args.slice(0, end),
    allowPositionals: true,
    options: {
      staged: { type: "boolean", default: false },
      fix: { type: "boolean", default: false },
      "legacy-encoding": { type: "string" },
      checkout: { type: "boolean", default: false },
      skip: { type: "string", multiple: true, default: [] },
      json: { type: "boolean", default: false },
      "install-hook": { type: "boolean", default: false },
      "no-color": { type: "boolean", default: false },
      help: { type: "boolean", short: "h", default: false },
      version: { type: "boolean", short: "v", default: false },
    },
  });
  if (positionals.length > 1) {
    throw new Error(
      `Expected one revision or range, got ${positionals.length}. Put paths after --`,
    );
  }
  const skip = new Set<Kind>();
  for (const name of values.skip) {
    const kind = KINDS.find((known) => known === name);
    if (kind === undefined) {
      throw new Error(
        `Unknown kind for --skip: ${name}. Kinds: ${KINDS.join(", ")}`,
      );
    }
    skip.add(kind);
  }
  const label = values["legacy-encoding"];
  const legacyEncoding =
    label === undefined ? null : canonicalLegacyName(label);
  if (label !== undefined && legacyEncoding === null) {
    throw new Error(`Unsupported legacy encoding: ${label}`);
  }
  const revision = positionals[0];
  if (values.fix && (values.staged || revision?.includes(".."))) {
    throw new Error(
      "--fix changes the working tree, so it takes no range and no --staged",
    );
  }
  if (values.checkout && (values.staged || revision?.includes(".."))) {
    throw new Error(
      "--checkout looks at the working tree, so it takes no range and no --staged",
    );
  }
  return {
    ...values,
    skip,
    legacyEncoding,
    revision,
    pathspecs: end === -1 ? [] : args.slice(end + 1),
  };
}

function readVersion(): string {
  const manifest: unknown = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  if (
    typeof manifest !== "object" ||
    manifest === null ||
    !("version" in manifest) ||
    typeof manifest.version !== "string"
  ) {
    throw new Error("Could not read the version from package.json");
  }
  return manifest.version;
}

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Restores one file. Returns what happened and the findings that remain. */
function fixFile(
  root: string,
  { file, findings, restore, executable }: FileDrift,
): { result: FixResult | null; left: Finding[] } {
  const path = join(root, file);
  const wanted = findings.filter(({ fixable }) => fixable);
  const refused = findings.find(
    ({ fixable, kind }) => !fixable && kind !== "invisible",
  );
  const kindsOf = (list: Finding[]) => list.map(({ kind }) => kind);
  try {
    if (restore !== undefined) {
      writeRestored(path, restore.expected, restore.bytes);
    }
    if (executable !== undefined) writeExecutable(path, executable);
  } catch (error) {
    return {
      result: {
        file,
        status: "refused",
        kinds: kindsOf(wanted),
        reason: messageOf(error),
      },
      left: findings,
    };
  }
  const left = findings.filter(({ fixable }) => !fixable);
  if (refused !== undefined) {
    return {
      result: {
        file,
        status: "refused",
        kinds: kindsOf(left.filter(({ kind }) => kind !== "invisible")),
        ...(refused.reason === undefined ? {} : { reason: refused.reason }),
      },
      left,
    };
  }
  return {
    result:
      wanted.length > 0
        ? { file, status: "fixed", kinds: kindsOf(wanted) }
        : null,
    left,
  };
}

function applyFixes(
  root: string,
  { drifts }: Scan,
): { fixes: FixResult[]; findings: Finding[] } {
  const fixes: FixResult[] = [];
  const findings: Finding[] = [];
  for (const drift of drifts) {
    const { result, left } = fixFile(root, drift);
    if (result !== null) fixes.push(result);
    findings.push(...left);
  }
  return { fixes, findings };
}

function run(args: string[]): number {
  const options = parseArguments(args);
  if (options.help) {
    process.stdout.write(HELP);
    return 0;
  }
  if (options.version) {
    process.stdout.write(`${readVersion()}\n`);
    return 0;
  }

  const cwd = process.cwd();
  const root = repositoryRoot(cwd);
  if (options["install-hook"]) {
    process.stdout.write(
      `Wrote ${relative(root, installHook(root)).replaceAll("\\", "/")}\n`,
    );
    return 0;
  }
  const target = resolveTarget(cwd, options.revision, options.staged);
  const result = scan({
    cwd,
    root,
    target,
    pathspecs: options.pathspecs,
    skip: options.skip,
    checkout: options.checkout,
    legacyEncoding: options.legacyEncoding,
  });
  const { fixes, findings } = options.fix
    ? applyFixes(root, result)
    : { fixes: [], findings: result.drifts.flatMap((drift) => drift.findings) };

  const report: Report = {
    root,
    base: target.base,
    target: target.kind,
    ...(target.kind === "commit" ? { commit: target.commit } : {}),
    compared: result.compared,
    findings,
    fixes,
    skipped: result.skipped,
    checkoutOnly: result.checkoutOnly,
  };
  if (options.json) {
    process.stdout.write(renderJson(report));
  } else {
    const { NO_COLOR, FORCE_COLOR } = process.env;
    const supportsColor = FORCE_COLOR
      ? FORCE_COLOR !== "0"
      : process.stdout.isTTY === true;
    const color = supportsColor && !NO_COLOR && !options["no-color"];
    process.stdout.write(renderText(report, { color, fix: options.fix }));
  }
  return findings.length > 0 ? 1 : 0;
}

// Setting exitCode instead of calling process.exit lets piped output finish.
try {
  process.exitCode = run(process.argv.slice(2));
} catch (error) {
  process.stderr.write(
    `bytedrift: ${messageOf(error)}\nRun "bytedrift --help" for usage.\n`,
  );
  process.exitCode = 2;
}
