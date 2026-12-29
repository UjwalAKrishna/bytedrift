/** Collects the changed files of a target and compares each with its base. */
import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  compareInvisibles,
  compareText,
  type Finding,
  type Kind,
  normaliseEols,
  type TextFinding,
} from "./compare.ts";
import {
  checkoutEol,
  checkoutMismatch,
  type EolConfig,
  type EolEntry,
  normalisesOnAdd,
} from "./eolrules.ts";
import { type FixInput, type Plan, planFix } from "./fix.ts";
import {
  type Change,
  type Conversion,
  emptyTree,
  eolConfig,
  listChanges,
  listConversions,
  listEols,
  listUntracked,
  readBlobs,
  readCheckedOut,
  type Target,
  tracksFileMode,
} from "./git.ts";
import { inspect, type TextInfo } from "./text.ts";

const SIZE_LIMIT = 10 * 1024 * 1024;

export interface ScanOptions {
  cwd: string;
  root: string;
  target: Target;
  pathspecs: readonly string[];
  skip: ReadonlySet<Kind>;
  checkout: boolean;
  legacyEncoding: string | null;
}

export interface FileDrift {
  file: string;
  findings: Finding[];
  /** Working tree only: restored bytes and the bytes they were made from. */
  restore?: { bytes: Buffer; expected: Buffer };
  /** Working tree only: whether the file should be executable. */
  executable?: boolean;
}

export interface Skipped {
  file: string;
  reason: string;
}

export interface Scan {
  compared: number;
  drifts: FileDrift[];
  skipped: Skipped[];
  /** Files whose line endings differ only on disk, when --checkout is off. */
  checkoutOnly: number;
}

const isRegular = (mode: string): boolean => mode.startsWith("100");

function readDisk(root: string, file: string): Buffer | string {
  try {
    const path = join(root, file);
    const stats = lstatSync(path);
    if (!stats.isFile()) return "not a regular file";
    if (stats.size > SIZE_LIMIT) return "larger than 10 MB";
    return readFileSync(path);
  } catch (error) {
    return error instanceof Error && "code" in error
      ? `cannot be read (${error.code})`
      : "cannot be read";
  }
}

const modeLabel = (mode: string): string =>
  ({
    "100644": "644",
    "100755": "755 (executable)",
    "120000": "symlink",
    "160000": "submodule",
  })[mode] ?? mode;

interface Context {
  options: ScanOptions;
  config: EolConfig;
  eols: ReadonlyMap<string, EolEntry>;
  fileMode: boolean;
}

function modeFinding(
  { oldMode, newMode }: Change,
  { options, fileMode }: Context,
): { finding: TextFinding & Partial<Finding>; executable?: boolean } | null {
  if (oldMode === newMode || Number(oldMode) === 0) return null;
  const finding = {
    kind: "mode" as const,
    from: modeLabel(oldMode),
    to: modeLabel(newMode),
  };
  if (options.target.kind !== "worktree") return { finding };
  if (!isRegular(oldMode) || !isRegular(newMode)) {
    const reason = "the file type changed; restore it from git";
    return { finding: { ...finding, fixable: false, reason } };
  }
  const executable = oldMode === "100755";
  if (!fileMode) {
    const reason = `the mode is only in the index here; use git update-index --chmod=${executable ? "+x" : "-x"}`;
    return { finding: { ...finding, fixable: false, reason } };
  }
  return { finding: { ...finding, fixable: true }, executable };
}

/** Adds what --fix would do to the findings of one file. */
function withPlan(findings: TextFinding[], plan: Plan): TextFinding[] {
  return findings.map((finding) => {
    if (finding.kind === "invisible") {
      return { ...finding, fixable: false, reason: "part of the text" };
    }
    return "reason" in plan
      ? { ...finding, fixable: false, reason: plan.reason }
      : { ...finding, fixable: true };
  });
}

interface DiskComparison {
  file: string;
  before: { bytes: Buffer; info: TextInfo };
  disk: { bytes: Buffer; info: TextInfo };
  /** The base is already in its checked-out form (working-tree-encoding). */
  checkedOut: boolean;
}

function compareDisk(
  { file, before, disk, checkedOut }: DiskComparison,
  { options, config, eols }: Context,
): { findings: TextFinding[]; plan: Plan | null } {
  const entry = checkedOut ? undefined : eols.get(file);
  // Git never converts the original of a UTF-16 file, so its text is compared as it is.
  const normalises = (info: TextInfo): boolean =>
    entry !== undefined &&
    !before.info.encoding.startsWith("utf-16") &&
    normalisesOnAdd(entry, config, info);
  const normalised = normalises(disk.info);
  const findings = compareText(
    before.info,
    normalised ? normaliseEols(disk.info) : disk.info,
  ).filter(({ kind }) => !options.skip.has(kind));

  const mismatch =
    options.checkout && entry !== undefined && !options.skip.has("line-endings")
      ? checkoutMismatch(entry, config)
      : null;
  if (
    mismatch !== null &&
    !findings.some(({ kind }) => kind === "line-endings")
  ) {
    const { expected, actual } = mismatch;
    const finding: TextFinding & Pick<Finding, "scope"> = {
      kind: "line-endings",
      scope: "checkout",
      from: expected,
      to: actual,
    };
    findings.push(finding);
  }

  const kinds = new Set(
    findings.map(({ kind }) => kind).filter((kind) => kind !== "invisible"),
  );
  if (kinds.size === 0) return { findings, plan: null };
  const input: FixInput = {
    before,
    disk,
    kinds,
    skip: options.skip,
    normalises,
    checkoutEol: mismatch?.expected ?? null,
    legacyEncoding: options.legacyEncoding,
  };
  // A last line that gets its newline back must match the rest of the file on disk.
  if (
    entry !== undefined &&
    normalised &&
    mismatch === null &&
    disk.info.eol === "none"
  ) {
    input.checkoutEol = checkoutEol(entry, config);
  }
  return { findings, plan: planFix(input) };
}

interface Candidate {
  change: Change;
  conversion: Conversion | undefined;
}

export function scan(options: ScanOptions): Scan {
  const { cwd, root, target, pathspecs, skip } = options;
  const onDisk = target.kind === "worktree";
  const changes = listChanges(cwd, target, pathspecs);
  const context: Context = {
    options,
    config: eolConfig(cwd),
    eols: onDisk ? listEols(cwd, pathspecs) : new Map(),
    fileMode: tracksFileMode(cwd),
  };
  const result: Scan = {
    compared: 0,
    drifts: [],
    skipped: [],
    checkoutOnly: 0,
  };

  if (onDisk) {
    const listed = new Set(changes.map(({ file }) => file));
    const mismatched = [...context.eols]
      .filter(([, entry]) => checkoutMismatch(entry, context.config) !== null)
      .map(([file]) => file);
    if (options.checkout) {
      const extra = mismatched.filter((file) => !listed.has(file));
      changes.push(...checkoutCandidates(cwd, target, extra));
    } else if (!skip.has("line-endings")) {
      result.checkoutOnly = mismatched.length;
    }
  }

  const conversions = onDisk
    ? listConversions(
        root,
        changes.map(({ file }) => file),
      )
    : new Map<string, Conversion>();
  const candidates: Candidate[] = changes.map((change) => ({
    change,
    conversion: conversions.get(change.file),
  }));

  const wanted = candidates.flatMap(({ change, conversion }) => {
    if (!isRegular(change.newMode) || conversion?.filter) return [];
    return [
      ...(isRegular(change.oldMode) ? [change.oldOid] : []),
      ...(onDisk ? [] : [change.newOid]),
    ];
  });
  const blobs = readBlobs(cwd, wanted, SIZE_LIMIT);

  for (const candidate of candidates) {
    const drift = compareChange(candidate, blobs, context, result);
    if (drift.findings.length > 0) result.drifts.push(drift);
  }
  if (onDisk && !skip.has("invisible")) {
    for (const file of listUntracked(cwd, pathspecs)) {
      const bytes = readDisk(root, file);
      const info = typeof bytes === "string" ? null : inspect(bytes);
      if (info === null) continue;
      result.compared++;
      const findings = withPlan(compareInvisibles("", info), { reason: "" });
      if (findings.length > 0) {
        result.drifts.push({
          file,
          findings: findings.map((finding) => ({ file, ...finding })),
        });
      }
    }
  }
  result.drifts.sort((a, b) => (a.file < b.file ? -1 : 1));
  return result;
}

/** Files that git sees as unchanged, described as changes so that they are compared too. */
function checkoutCandidates(
  cwd: string,
  { base }: Target,
  files: readonly string[],
): Change[] {
  if (files.length === 0) return [];
  const wanted = new Set(files);
  // Compared with the empty tree, every file of the base is an addition.
  const empty = { kind: "commit", base: emptyTree(cwd), commit: base } as const;
  return listChanges(cwd, empty, [])
    .filter(({ file }) => wanted.has(file))
    .map(({ file, newMode, newOid }) => ({
      file,
      oldMode: newMode,
      newMode,
      oldOid: newOid,
      newOid,
      status: "M",
    }));
}

function compareChange(
  { change, conversion }: Candidate,
  blobs: ReadonlyMap<string, Buffer | null>,
  context: Context,
  result: Scan,
): FileDrift {
  const { options } = context;
  const { file, oldFile } = change;
  const label = { file, ...(oldFile === undefined ? {} : { oldFile }) };
  const drift: FileDrift = { file, findings: [] };
  const add = (findings: TextFinding[]) =>
    drift.findings.push(
      ...findings.map((finding) => ({ ...label, ...finding })),
    );
  const skipFile = (reason: string): FileDrift => {
    result.skipped.push({ file, reason });
    return drift;
  };

  const mode = options.skip.has("mode") ? null : modeFinding(change, context);
  if (mode !== null) {
    add([mode.finding]);
    if (mode.executable !== undefined) drift.executable = mode.executable;
  }
  if (!isRegular(change.newMode)) return drift;
  if (conversion?.filter) return skipFile("uses a git filter");

  const { kind } = options.target;
  const current =
    kind === "worktree"
      ? readDisk(options.root, file)
      : (blobs.get(change.newOid) ?? "larger than 10 MB");
  if (typeof current === "string") return skipFile(current);
  const after = inspect(current);

  if (!isRegular(change.oldMode)) {
    if (after === null) return drift;
    result.compared++;
    const added = options.skip.has("invisible")
      ? []
      : compareInvisibles("", after);
    add(kind === "worktree" ? withPlan(added, { reason: "" }) : added);
    return drift;
  }

  let base = blobs.get(change.oldOid) ?? null;
  if (base === null) return skipFile("larger than 10 MB");
  if (conversion?.encoding) {
    base = readCheckedOut(options.root, change.oldOid, file);
  }
  const before = inspect(base);
  if (before === null || after === null) return skipFile("binary");
  result.compared++;

  if (kind !== "worktree") {
    add(
      compareText(before, after).filter(
        (finding) => !options.skip.has(finding.kind),
      ),
    );
    return drift;
  }
  const { findings, plan } = compareDisk(
    {
      file,
      before: { bytes: base, info: before },
      disk: { bytes: current, info: after },
      checkedOut: conversion?.encoding ?? false,
    },
    context,
  );
  add(withPlan(findings, plan ?? { reason: "" }));
  if (plan !== null && "bytes" in plan) {
    drift.restore = { bytes: plan.bytes, expected: current };
  }
  return drift;
}
