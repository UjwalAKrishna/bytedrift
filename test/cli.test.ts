import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { crlf, latin1, Repo, utf16 } from "./helpers.ts";

test("reports nothing for a normal edit", (t) => {
  const repo = new Repo(t);
  repo.commit({ "a.txt": "one\ntwo\n" });
  repo.write("a.txt", "one\nTWO é\n");
  const { status, stdout } = repo.run();
  assert.equal(status, 0);
  assert.equal(stdout, "✓ No hidden changes in 1 file compared\n");
});

test("reports each kind against HEAD", (t) => {
  const repo = new Repo(t);
  repo.commit({
    "bom.txt": "\ufeffa\nb\n",
    "enc.txt": latin1("caf\u00e9\nb\n"),
    "eol.txt": "a\r\nb\r\nc\r\n",
    "end.txt": "a\nb\n",
    "sub/inv.txt": "a\nb\n",
  });
  repo.write("bom.txt", "a\nB\n");
  repo.write("enc.txt", "café\nB\n");
  repo.write("eol.txt", "a\r\nB\nc\r\n");
  repo.write("end.txt", "a\nB");
  repo.write("sub/inv.txt", "a\nB\u200b\n");
  assert.deepEqual(repo.found(), [
    "bom.txt bom bom>none",
    "enc.txt encoding legacy 8-bit>utf-8",
    "end.txt final-newline newline>none",
    "eol.txt line-endings crlf>mixed",
    "sub/inv.txt invisible none>added",
  ]);
  const { status, stdout } = repo.run();
  assert.equal(status, 1);
  assert.match(stdout, /eol\.txt +line-endings +crlf +mixed \(1 of 3 lines\)/);
  assert.match(stdout, /U\+200B zero width space at 2:2/);
  assert.match(stdout, /5 hidden changes in 5 of 5 files compared/);
  assert.match(stdout, /4 can be restored with --fix/);
});

test("compares the index, a base commit and ranges", (t) => {
  const repo = new Repo(t);
  repo.commit({ "a.txt": "a\nb\n" });
  repo.commit({ "a.txt": "a\r\nb\r\n" });
  const change = ["a.txt line-endings lf>crlf"];
  assert.deepEqual(repo.found(), []);
  assert.deepEqual(repo.found("HEAD~1"), change);
  assert.deepEqual(repo.found("HEAD~1..HEAD"), change);
  assert.deepEqual(repo.found("HEAD~1.."), change);
  assert.deepEqual(repo.found("HEAD~1...HEAD"), change);
  assert.deepEqual(repo.found("--staged"), []);

  repo.write("a.txt", "a\r\nb");
  assert.deepEqual(repo.found("--staged"), []);
  repo.git("add", "a.txt");
  assert.deepEqual(repo.found("--staged"), [
    "a.txt final-newline newline>none",
  ]);
  repo.write("a.txt", "a\r\nb\r\n");
  assert.deepEqual(repo.found(), []);
  assert.equal(repo.found("--staged").length, 1);
});

test("follows a merge base, renames and path arguments", (t) => {
  const repo = new Repo(t);
  const body = "one\ntwo\nthree\nfour\nfive\nsix\n";
  repo.commit({ "old.txt": `\ufeff${body}`, "dir/x.txt": "x\n" });
  repo.git("checkout", "-q", "-b", "topic");
  repo.git("mv", "old.txt", "new.txt");
  repo.commit({ "new.txt": body, "dir/x.txt": "x" });
  repo.git("checkout", "-q", "main");
  repo.commit({ "dir/x.txt": "x\r\n" });
  const [bom] = repo.json("main...topic", "--", "new.txt", "old.txt").findings;
  assert.equal(bom?.kind, "bom");
  assert.equal(bom?.oldFile, "old.txt");
  assert.deepEqual(repo.found("main...topic", "--", "dir"), [
    "dir/x.txt final-newline newline>none",
  ]);

  // Paths are relative to the current directory, results to the root.
  repo.write("dir/x.txt", "x");
  repo.write("new-file.txt", "\u202e");
  const { stdout } = repo.run(["--json", "--", "."], {
    cwd: join(repo.dir, "dir"),
  });
  assert.deepEqual(
    JSON.parse(stdout).findings.map(({ file }: { file: string }) => file),
    ["dir/x.txt"],
  );
  const all = repo.run(["--json"], { cwd: join(repo.dir, "dir") });
  assert.equal(JSON.parse(all.stdout).findings.length, 2);
});

test("checks new files for invisible characters only", (t) => {
  const repo = new Repo(t);
  repo.write("first.txt", "a\r\nb\u2066");
  assert.deepEqual(repo.found(), ["first.txt invisible none>added"]);
  repo.git("add", "-A");
  assert.deepEqual(repo.found("--staged"), ["first.txt invisible none>added"]);
  repo.commit();
  repo.write(".gitignore", "ignored\n");
  repo.write("ignored", "\u200b");
  assert.deepEqual(repo.found(), []);
});

test("reports mode changes recorded in the index", (t) => {
  const repo = new Repo(t);
  repo.commit({ "run.sh": "#!/bin/sh\n" });
  repo.git("update-index", "--chmod=+x", "run.sh");
  assert.deepEqual(repo.found("--staged"), [
    "run.sh mode 644>755 (executable)",
  ]);
  repo.git("commit", "-q", "-m", "mode");
  assert.deepEqual(repo.found("HEAD~1..HEAD"), [
    "run.sh mode 644>755 (executable)",
  ]);
});

test("skips binary files and files with a git filter", (t) => {
  const repo = new Repo(t);
  repo.commit({
    "a.bin": Buffer.from([0, 1, 2, 3, 0, 0]),
    "b.big": "pointer\r\n",
    ".gitattributes": "*.big filter=none-such\n",
  });
  repo.write("a.bin", Buffer.from([0, 1, 2, 3, 0, 9]));
  repo.write("b.big", "pointer\n");
  const { findings, skipped } = repo.json();
  assert.deepEqual(findings, []);
  assert.deepEqual(skipped, [
    { file: "a.bin", reason: "binary" },
    { file: "b.big", reason: "uses a git filter" },
  ]);
});

test("does not report a CRLF checkout of an LF file", (t) => {
  for (const autocrlf of ["true", "input"]) {
    const repo = new Repo(t, { "core.autocrlf": autocrlf });
    repo.commit({ "a.txt": "a\nb\n" });
    repo.write("a.txt", "a\r\nB\r\n");
    assert.deepEqual(repo.found(), [], autocrlf);
  }
  const repo = new Repo(t);
  repo.commit({ "a.txt": "a\nb\n" });
  repo.write("a.txt", "a\r\nB\r\n");
  assert.deepEqual(repo.found(), ["a.txt line-endings lf>crlf"]);
  // With an attribute, git normalises the file even though autocrlf is off.
  repo.write(".gitattributes", "* text=auto\n");
  assert.deepEqual(repo.found(), []);
});

test("--checkout reports line endings that only differ on disk", (t) => {
  const repo = new Repo(t, { "core.autocrlf": "true" });
  repo.commit({ "a.txt": "a\nb\n", "b.txt": "a\nb\n" });
  repo.git("rm", "-q", "--cached", "-r", ".");
  repo.git("reset", "-q", "--hard");
  assert.equal(repo.read("a.txt").toString(), "a\r\nb\r\n");
  assert.equal(repo.json("--checkout").findings.length, 0);

  repo.write("a.txt", "a\r\nb\nc\r\n");
  repo.write("b.txt", "a\nb\n");
  repo.git("update-index", "-q", "--refresh", "--", "b.txt");
  const plain = repo.json();
  assert.equal(plain.findings.length, 0);
  assert.equal(plain.summary.checkoutOnly, 2);
  assert.match(repo.run().stdout, /2 files on disk with other line endings/);

  const { findings } = repo.json("--checkout");
  assert.deepEqual(
    findings.map(({ file, scope, from, to }) => [file, scope, from, to]),
    [
      ["a.txt", "checkout", "crlf", "mixed"],
      ["b.txt", "checkout", "crlf", "lf"],
    ],
  );
  assert.equal(repo.run(["--checkout", "--fix"]).status, 0);
  assert.equal(repo.read("a.txt").toString(), "a\r\nb\r\nc\r\n");
  assert.equal(repo.read("b.txt").toString(), "a\r\nb\r\n");
});

test("--skip leaves kinds out", (t) => {
  const repo = new Repo(t);
  repo.commit({ "a.txt": "a\nb\n" });
  repo.write("a.txt", "a\r\nb\u200b");
  assert.equal(repo.found().length, 3);
  assert.deepEqual(
    repo.found("--skip", "invisible", "--skip", "line-endings"),
    ["a.txt final-newline newline>none"],
  );
  repo.run(["--fix", "--skip", "line-endings"]);
  assert.equal(repo.read("a.txt").toString(), "a\r\nb\u200b\r\n");
});

test("escapes control characters in file names", (t) => {
  const repo = new Repo(t);
  repo.write("a\u202eb.txt", "\u200b");
  const { stdout } = repo.run();
  assert.match(stdout, /a\\u\{202e\}b\.txt/);
  assert.ok(!stdout.includes("\u202e"));
});

test("prints colour only when asked", (t) => {
  const repo = new Repo(t);
  repo.commit({ "a.txt": "a\n" });
  repo.write("a.txt", "a");
  const sequence = "\u001b[";
  assert.ok(!repo.run().stdout.includes(sequence));
  const forced = { env: { FORCE_COLOR: "1" } };
  assert.ok(repo.run([], forced).stdout.includes(sequence));
  assert.ok(!repo.run(["--no-color"], forced).stdout.includes(sequence));
});

test("usage errors exit with 2 and a message", (t) => {
  const repo = new Repo(t);
  repo.commit({ "a.txt": "a\n" });
  const cases: [string[], RegExp][] = [
    [["nope"], /Unknown revision: nope/],
    [["--bogus"], /bogus/],
    [["a", "b"], /Put paths after --/],
    [["--skip", "nope"], /Unknown kind/],
    [["--fix", "--staged"], /--fix changes the working tree/],
    [["--fix", "HEAD..HEAD"], /--fix changes the working tree/],
    [["--checkout", "--staged"], /--checkout looks at/],
    [["--staged", "HEAD..HEAD"], /--staged cannot/],
    [["--legacy-encoding", "utf-8"], /Unsupported legacy encoding/],
  ];
  for (const [args, message] of cases) {
    const { status, stdout, stderr } = repo.run(args);
    assert.equal(status, 2, args.join(" "));
    assert.equal(stdout, "");
    assert.match(stderr, message);
  }
  const outside = repo.run([], { env: { GIT_DIR: join(repo.dir, "nowhere") } });
  assert.equal(outside.status, 2);
  assert.match(repo.run([], { env: { PATH: "", Path: "" } }).stderr, /git/);
});

test("--help and --version", (t) => {
  const repo = new Repo(t);
  assert.match(repo.run(["--help"]).stdout, /^Usage: bytedrift/);
  const manifest = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8"),
  );
  assert.equal(repo.run(["-v"]).stdout, `${manifest.version}\n`);
});

test("the installed hook stops a commit and keeps an existing hook", (t) => {
  const repo = new Repo(t);
  repo.commit({ "a.txt": "a\nb\n" });
  assert.equal(repo.run(["--install-hook"]).status, 0);
  const hook = join(repo.dir, ".git", "hooks", "pre-commit");
  assert.ok(existsSync(hook));
  const again = repo.run(["--install-hook"]);
  assert.equal(again.status, 2);
  assert.match(again.stderr, /already exists/);

  // A bytedrift command on PATH that runs the source.
  const cli = join(import.meta.dirname, "../src/cli.ts").replaceAll("\\", "/");
  const node = process.execPath.replaceAll("\\", "/");
  repo.write("bin/bytedrift", `#!/bin/sh\nexec "${node}" "${cli}" "$@"\n`);
  if (process.platform !== "win32") {
    spawnSync("chmod", ["+x", join(repo.dir, "bin/bytedrift")]);
  }
  repo.write(".git/info/exclude", "bin\n");
  const commit = () =>
    spawnSync("git", ["commit", "-q", "-m", "x"], {
      cwd: repo.dir,
      encoding: "utf8",
      env: {
        ...repo.env,
        PATH: `${join(repo.dir, "bin")}${process.platform === "win32" ? ";" : ":"}${process.env.PATH}`,
      },
    });
  repo.write("a.txt", crlf("a\nB\n"));
  repo.git("add", "a.txt");
  const blocked = commit();
  assert.equal(blocked.status, 1);
  assert.match(blocked.stdout + blocked.stderr, /line-endings/);
  repo.write("a.txt", "a\nB\n");
  repo.git("add", "a.txt");
  assert.equal(commit().status, 0);
});

test("reads UTF-16 files as text", (t) => {
  const repo = new Repo(t);
  repo.commit({ "a.rc": utf16("a\r\nb\r\n") });
  repo.write("a.rc", utf16("a\r\nB\r\n"));
  assert.deepEqual(repo.found(), []);
  repo.write("a.rc", "a\r\nB\r\n");
  assert.deepEqual(repo.found(), ["a.rc encoding utf-16le with bom>ascii"]);
});
