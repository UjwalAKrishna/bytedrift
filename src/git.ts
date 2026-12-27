/** Reads from git. Nothing in this file changes the repository. */
import { spawnSync } from "node:child_process";
import { type EolConfig, type EolEntry, parseEolConfig } from "./eolrules.ts";

const BATCH_BYTES = 64 * 1024 * 1024;
const BATCH_OBJECTS = 2000;

export interface Change {
  file: string;
  /** Set when the file was renamed. */
  oldFile?: string;
  oldMode: string;
  newMode: string;
  oldOid: string;
  newOid: string;
  status: string;
}

export type Target =
  | { kind: "worktree"; base: string }
  | { kind: "index"; base: string }
  | { kind: "commit"; base: string; commit: string };

interface RunOptions {
  cwd: string;
  input?: string;
  /** Exit codes other than 0 that are not errors. */
  allow?: readonly number[];
}

export function runGit(
  args: readonly string[],
  { cwd, input, allow = [] }: RunOptions,
): Buffer {
  const result = spawnSync("git", args, {
    cwd,
    input: input ?? "",
    maxBuffer: Number.POSITIVE_INFINITY,
    windowsHide: true,
  });
  if (result.error !== undefined) {
    const { code } = result.error as NodeJS.ErrnoException;
    throw code === "ENOENT"
      ? new Error("git was not found on PATH", { cause: result.error })
      : new Error(`Could not run git: ${result.error.message}`, {
          cause: result.error,
        });
  }
  if (result.status !== 0 && !allow.includes(result.status ?? -1)) {
    const message = result.stderr.toString("utf8").trim();
    throw new Error(
      message.replace(/^(fatal|error): /, "") ||
        `git ${args[0]} exited with code ${result.status}`,
    );
  }
  return result.stdout;
}

const text = (args: readonly string[], options: RunOptions): string =>
  runGit(args, options).toString("utf8");

export function repositoryRoot(cwd: string): string {
  const root = text(["rev-parse", "--show-toplevel"], { cwd });
  if (root === "") throw new Error("Not in a git working tree");
  return root.replace(/\r?\n$/, "");
}

export function hooksDirectory(root: string): string {
  return text(["rev-parse", "--git-path", "hooks"], { cwd: root }).trimEnd();
}

function configValue(cwd: string, key: string): string {
  return text(["config", "--get", key], { cwd, allow: [1] });
}

export function eolConfig(cwd: string): EolConfig {
  return parseEolConfig(
    configValue(cwd, "core.autocrlf"),
    configValue(cwd, "core.eol"),
    process.platform,
  );
}

export function tracksFileMode(cwd: string): boolean {
  const value = text(
    ["config", "--type=bool", "--default=true", "--get", "core.fileMode"],
    { cwd },
  );
  return value.trim() === "true";
}

function resolveCommit(cwd: string, revision: string): string {
  const found = text(
    [
      "rev-parse",
      "--verify",
      "--quiet",
      "--end-of-options",
      `${revision}^{commit}`,
    ],
    { cwd, allow: [1, 128] },
  )
    .trim()
    .replace(/^--end-of-options\s+/, "");
  if (found === "") throw new Error(`Unknown revision: ${revision}`);
  return found;
}

export function emptyTree(cwd: string): string {
  return text(["hash-object", "-t", "tree", "--stdin"], { cwd }).trim();
}

/** HEAD, or the empty tree in a repository without commits. */
function resolveHead(cwd: string): string {
  const head = text(["rev-parse", "--verify", "--quiet", "HEAD"], {
    cwd,
    allow: [1, 128],
  }).trim();
  return head === "" ? emptyTree(cwd) : head;
}

export function resolveTarget(
  cwd: string,
  revision: string | undefined,
  staged: boolean,
): Target {
  const range = revision?.match(/^(.*?)(\.{2,3})(.*)$/);
  if (range) {
    if (staged) throw new Error("--staged cannot be used with a range");
    const [, from = "", dots, to = ""] = range;
    const start = resolveCommit(cwd, from || "HEAD");
    const commit = resolveCommit(cwd, to || "HEAD");
    if (dots === "..") return { kind: "commit", base: start, commit };
    const base = text(["merge-base", start, commit], { cwd, allow: [1] });
    if (base === "") {
      throw new Error(`No common ancestor: ${revision}`);
    }
    return { kind: "commit", base: base.trim(), commit };
  }
  return {
    kind: staged ? "index" : "worktree",
    base:
      revision === undefined ? resolveHead(cwd) : resolveCommit(cwd, revision),
  };
}

function splitNul(output: string): string[] {
  const fields = output.split("\0");
  fields.pop();
  return fields;
}

export function parseRawDiff(output: string): Change[] {
  const fields = splitNul(output);
  const changes: Change[] = [];
  for (let i = 0; i < fields.length; ) {
    const header = fields[i++] ?? "";
    const [oldMode = "", newMode = "", oldOid = "", newOid = "", status = ""] =
      header.slice(1).split(" ");
    const first = fields[i++] ?? "";
    const renamed = status.startsWith("R") || status.startsWith("C");
    const file = renamed ? (fields[i++] ?? "") : first;
    changes.push({
      file,
      ...(renamed ? { oldFile: first } : {}),
      oldMode,
      newMode,
      oldOid,
      newOid,
      status: status.slice(0, 1),
    });
  }
  return changes;
}

const DIFF_FLAGS = [
  "-r",
  "-z",
  "-M",
  "--raw",
  "--no-abbrev",
  "--no-relative",
  "--ignore-submodules",
];

/** Files that differ from the base. Deleted and unmerged entries are left out. */
export function listChanges(
  cwd: string,
  target: Target,
  pathspecs: readonly string[],
): Change[] {
  const command =
    target.kind === "commit"
      ? ["diff-tree", ...DIFF_FLAGS, target.base, target.commit]
      : [
          "diff-index",
          ...DIFF_FLAGS,
          ...(target.kind === "index" ? ["--cached"] : []),
          target.base,
        ];
  const output = text([...command, "--", ...pathspecs], { cwd });
  return parseRawDiff(output).filter(
    ({ status }) => status !== "D" && status !== "U",
  );
}

export function listUntracked(
  cwd: string,
  pathspecs: readonly string[],
): string[] {
  const args = ["ls-files", "-z", "--full-name", "-o", "--exclude-standard"];
  return splitNul(
    text([...args, "--", ...(pathspecs.length > 0 ? pathspecs : [":/"])], {
      cwd,
    }),
  );
}

/** Line endings and attributes of every tracked file, by path from the root. */
export function listEols(
  cwd: string,
  pathspecs: readonly string[],
): Map<string, EolEntry> {
  const args = ["ls-files", "-z", "--full-name", "--eol", "--"];
  const entries = new Map<string, EolEntry>();
  for (const field of splitNul(
    text([...args, ...(pathspecs.length > 0 ? pathspecs : [":/"])], { cwd }),
  )) {
    const tab = field.indexOf("\t");
    const match = field
      .slice(0, tab)
      .match(/^i\/(\S*)\s+w\/(\S*)\s+attr\/(.*?)\s*$/);
    if (match === null) continue;
    const [, index = "", disk = "", attributes = ""] = match;
    entries.set(field.slice(tab + 1), { index, disk, attributes });
  }
  return entries;
}

export interface Conversion {
  filter: boolean;
  encoding: boolean;
}

/** Which files go through a filter driver or have a working-tree-encoding. */
export function listConversions(
  root: string,
  files: readonly string[],
): Map<string, Conversion> {
  const conversions = new Map<string, Conversion>();
  if (files.length === 0) return conversions;
  const fields = splitNul(
    text(["check-attr", "-z", "--stdin", "filter", "working-tree-encoding"], {
      cwd: root,
      input: files.map((file) => `${file}\0`).join(""),
    }),
  );
  for (let i = 0; i + 2 < fields.length; i += 3) {
    const [file = "", attribute, value = ""] = fields.slice(i, i + 3);
    if (["unspecified", "unset", "set", ""].includes(value)) continue;
    const entry = conversions.get(file) ?? { filter: false, encoding: false };
    if (attribute === "filter") entry.filter = true;
    else entry.encoding = true;
    conversions.set(file, entry);
  }
  return conversions;
}

/** The blob as git would write it to disk at this path. */
export function readCheckedOut(
  root: string,
  oid: string,
  file: string,
): Buffer {
  return runGit(["cat-file", "--filters", `--path=${file}`, oid], {
    cwd: root,
  });
}

/**
 * Reads blobs in batches, so that git runs only a few times.
 * The value is null for blobs above the size limit.
 */
export function readBlobs(
  cwd: string,
  oids: readonly string[],
  limit: number,
): Map<string, Buffer | null> {
  const blobs = new Map<string, Buffer | null>();
  const unique = [...new Set(oids)];
  if (unique.length === 0) return blobs;
  const lines = (list: readonly string[]) => `${list.join("\n")}\n`;

  const batches: string[][] = [];
  let batch: string[] = [];
  let bytes = 0;
  const sizes = text(["cat-file", "--batch-check"], {
    cwd,
    input: lines(unique),
  });
  for (const line of sizes.trimEnd().split("\n")) {
    const [oid = "", type, size] = line.split(" ");
    if (type !== "blob") throw new Error(`Cannot read object ${oid}: ${type}`);
    if (Number(size) > limit) {
      blobs.set(oid, null);
      continue;
    }
    if (bytes + Number(size) > BATCH_BYTES || batch.length >= BATCH_OBJECTS) {
      batches.push(batch);
      batch = [];
      bytes = 0;
    }
    batch.push(oid);
    bytes += Number(size);
  }
  if (batch.length > 0) batches.push(batch);

  for (const list of batches) {
    const output = runGit(["cat-file", "--batch"], { cwd, input: lines(list) });
    let offset = 0;
    while (offset < output.length) {
      const end = output.indexOf(0x0a, offset);
      const [oid = "", , size] = output
        .toString("latin1", offset, end)
        .split(" ");
      const start = end + 1;
      blobs.set(oid, output.subarray(start, start + Number(size)));
      offset = start + Number(size) + 1;
    }
  }
  return blobs;
}
