import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import type { Finding } from "../src/compare.ts";
import type { Skipped } from "../src/drift.ts";
import type { FixResult } from "../src/report.ts";

const CLI = fileURLToPath(new URL("../src/cli.ts", import.meta.url));

/** The developer's own git settings must not change the results. */
const ENV: NodeJS.ProcessEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !/^(GIT_|NO_COLOR$|FORCE_COLOR$)/.test(name),
  ),
);
Object.assign(ENV, {
  GIT_CONFIG_NOSYSTEM: "1",
  GIT_CONFIG_GLOBAL: join(tmpdir(), "bytedrift-no-such-config"),
  GIT_AUTHOR_NAME: "t",
  GIT_AUTHOR_EMAIL: "t@example.com",
  GIT_COMMITTER_NAME: "t",
  GIT_COMMITTER_EMAIL: "t@example.com",
});

export interface JsonReport {
  root: string;
  base: string;
  target: string;
  commit?: string;
  summary: Record<
    "compared" | "findings" | "files" | "fixed" | "refused" | "checkoutOnly",
    number
  >;
  findings: Finding[];
  fixes: FixResult[];
  skipped: Skipped[];
}

export class Repo {
  readonly dir: string;

  constructor(t: TestContext, config: Record<string, string> = {}) {
    this.dir = mkdtempSync(join(tmpdir(), "bytedrift-test-"));
    t.after(() =>
      rmSync(this.dir, { recursive: true, force: true, maxRetries: 5 }),
    );
    this.git("init", "-q", "-b", "main");
    for (const [key, value] of Object.entries({
      "core.autocrlf": "false",
      "core.safecrlf": "false",
      ...config,
    })) {
      this.git("config", key, value);
    }
  }

  /** Environment for commands that a test starts itself. */
  get env(): NodeJS.ProcessEnv {
    return ENV;
  }

  git(...args: string[]): string {
    const result = spawnSync("git", args, { cwd: this.dir, env: ENV });
    assert.equal(
      result.status,
      0,
      `git ${args.join(" ")}\n${result.stderr.toString()}`,
    );
    return result.stdout.toString();
  }

  write(file: string, content: string | Buffer): void {
    const path = join(this.dir, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, content);
  }

  read(file: string): Buffer {
    return readFileSync(join(this.dir, file));
  }

  commit(files: Record<string, string | Buffer> = {}): void {
    for (const [file, content] of Object.entries(files)) {
      this.write(file, content);
    }
    this.git("add", "-A");
    this.git("commit", "-q", "--no-verify", "-m", "c");
  }

  run(
    args: string[] = [],
    {
      cwd = this.dir,
      env = {},
    }: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
  ): { status: number | null; stdout: string; stderr: string } {
    const { status, stdout, stderr } = spawnSync(
      process.execPath,
      [CLI, ...args],
      { cwd, env: { ...ENV, ...env }, encoding: "utf8" },
    );
    return { status, stdout, stderr };
  }

  json(...args: string[]): JsonReport {
    const end = args.indexOf("--");
    const at = end === -1 ? args.length : end;
    const { status, stdout, stderr } = this.run([
      ...args.slice(0, at),
      "--json",
      ...args.slice(at),
    ]);
    assert.notEqual(status, 2, stderr);
    const report = JSON.parse(stdout) as JsonReport;
    assert.equal(status, report.findings.length > 0 ? 1 : 0);
    return report;
  }

  /** Findings as "file kind from>to", for short assertions. */
  found(...args: string[]): string[] {
    return this.json(...args).findings.map(
      ({ file, kind, from, to }) => `${file} ${kind} ${from}>${to}`,
    );
  }
}

export const latin1 = (text: string): Buffer => Buffer.from(text, "latin1");
export const utf16 = (text: string): Buffer =>
  Buffer.from(`\ufeff${text}`, "utf16le");
export const crlf = (text: string): string => text.replaceAll("\n", "\r\n");
