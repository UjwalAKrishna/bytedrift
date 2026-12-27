// Runs a built CLI on a small repository: node scripts/smoke.mjs <path to cli.js>
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const cli = resolve(process.argv[2] ?? "dist/cli.js");
const cwd = mkdtempSync(join(tmpdir(), "bytedrift-smoke-"));
const run = (command, ...args) =>
  spawnSync(command, args, { cwd, encoding: "utf8" });
const git = (...args) => assert.equal(run("git", ...args).status, 0);

try {
  git("init", "-q");
  git("config", "core.autocrlf", "false");
  git("config", "user.name", "smoke");
  git("config", "user.email", "smoke@example.com");
  const file = join(cwd, "a.txt");
  writeFileSync(file, Buffer.from("caf\u00e9\r\nb\r\n", "latin1"));
  git("add", "-A");
  git("commit", "-q", "-m", "base");
  writeFileSync(file, "café\nb edited\n");

  const found = run(process.execPath, cli, "--json");
  assert.equal(found.status, 1, found.stderr);
  assert.deepEqual(
    JSON.parse(found.stdout).findings.map(({ kind }) => kind),
    ["encoding", "line-endings"],
  );
  assert.equal(run(process.execPath, cli, "--fix").status, 0);
  assert.deepEqual(
    readFileSync(file),
    Buffer.from("caf\u00e9\r\nb edited\r\n", "latin1"),
  );
  assert.equal(run(process.execPath, cli).status, 0);
  console.log(`ok: ${cli}`);
} finally {
  rmSync(cwd, { recursive: true, force: true, maxRetries: 5 });
}
